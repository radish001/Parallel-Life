-- 《如果也有后来》技术试验 0.2。仅在空白 PostgreSQL 测试库执行一次。
BEGIN;
CREATE SCHEMA parallel_life;
COMMENT ON SCHEMA parallel_life IS 'parallel-life:1';
SET LOCAL search_path = parallel_life, pg_catalog;

CREATE TABLE player (
    player_id uuid PRIMARY KEY,
    time_zone text NOT NULL CHECK (btrim(time_zone) <> ''),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 0 是本人。这里只存身份，不把今天的姓名、职业或关系带回过去。
CREATE TABLE person (
    player_id uuid NOT NULL REFERENCES player,
    person_no integer NOT NULL CHECK (person_no >= 0),
    PRIMARY KEY (player_id, person_no)
);

CREATE TABLE world (
    player_id uuid NOT NULL REFERENCES player,
    world_no integer NOT NULL CHECK (world_no >= 0),
    parent_no integer,
    fork_at timestamptz,
    parent_cap bigint,
    fork_order bigint,
    change_kind text,
    hypothesis text,
    clock_real timestamptz NOT NULL,
    clock_story timestamptz NOT NULL,
    rate numeric NOT NULL DEFAULT 1 CHECK (rate >= 1 AND rate < 'Infinity'::numeric),
    through_at timestamptz NOT NULL,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
    PRIMARY KEY (player_id, world_no),
    FOREIGN KEY (player_id, parent_no) REFERENCES world,
    CHECK (clock_story <= clock_real),
    CHECK (
        (world_no = 0 AND parent_no IS NULL AND fork_at IS NULL
         AND parent_cap IS NULL AND fork_order IS NULL AND change_kind IS NULL
         AND hypothesis IS NULL AND rate = 1 AND clock_real = clock_story)
        OR
        (world_no > 0 AND parent_no IS NOT NULL AND parent_no < world_no
         AND fork_at IS NOT NULL AND fork_at <= clock_story AND fork_at <= through_at
         AND parent_cap IS NOT NULL AND fork_order IS NOT NULL
         AND fork_order BETWEEN 0 AND parent_cap
         AND change_kind IS NOT NULL AND change_kind IN ('action', 'outcome')
         AND hypothesis IS NOT NULL AND btrim(hypothesis) <> '')
    )
);

-- 预览后父线有变化就让客户端重新确认。只在最终提交的短事务中锁定父线。
CREATE FUNCTION guard_fork() RETURNS trigger
LANGUAGE plpgsql SET search_path = parallel_life, pg_catalog AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'a world origin cannot be edited' USING ERRCODE = '23514';
    END IF;
    IF NEW.parent_no IS NOT NULL THEN
        PERFORM 1 FROM world p
        WHERE p.player_id = NEW.player_id AND p.world_no = NEW.parent_no
          AND p.revision = NEW.parent_cap AND NEW.fork_at <= p.through_at
          AND (p.fork_at IS NULL OR NEW.fork_at >= p.fork_at)
        FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'invalid or stale fork preview' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER world_origin BEFORE INSERT OR UPDATE OF player_id, world_no, parent_no,
    fork_at, parent_cap, fork_order, change_kind, hypothesis ON world
    FOR EACH ROW EXECUTE FUNCTION guard_fork();

-- seq 是本线写入序号，不是故事日期。历史补记也只能领取新序号。
CREATE TABLE life_event (
    player_id uuid NOT NULL,
    world_no integer NOT NULL,
    seq bigint NOT NULL CHECK (seq > 0),
    source text NOT NULL,
    happened_at timestamptz,
    time_label text,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    body text NOT NULL CHECK (btrim(body) <> ''),
    PRIMARY KEY (player_id, world_no, seq),
    FOREIGN KEY (player_id, world_no) REFERENCES world,
    CHECK ((world_no = 0 AND source IN ('told', 'imagined'))
        OR (world_no > 0 AND source IN ('assumed', 'simulated'))),
    CHECK (happened_at IS NOT NULL OR
        (source = 'told' AND time_label IS NOT NULL AND btrim(time_label) <> ''))
);
-- 日期不明的回忆单列。按事件编号回查走主键，无须扫描时间索引。
CREATE INDEX event_timeline ON life_event (player_id, world_no, happened_at, seq)
    WHERE happened_at IS NOT NULL;

-- 一人所知不等于全员所知。一个事件可以产生多个独立、可追溯的认知。
CREATE TABLE memory (
    player_id uuid NOT NULL,
    world_no integer NOT NULL,
    event_seq bigint NOT NULL,
    holder_no integer NOT NULL,
    subject_no integer NOT NULL,
    slot text NOT NULL CHECK (btrim(slot) <> ''),
    known_at timestamptz NOT NULL,
    valid_until timestamptz,
    value jsonb,
    PRIMARY KEY (player_id, world_no, event_seq, holder_no, subject_no, slot),
    FOREIGN KEY (player_id, world_no, event_seq) REFERENCES life_event,
    FOREIGN KEY (player_id, holder_no) REFERENCES person,
    FOREIGN KEY (player_id, subject_no) REFERENCES person,
    CHECK (valid_until IS NULL OR valid_until > known_at),
    CHECK (value IS NULL OR value <> 'null'::jsonb)
);
CREATE INDEX actor_memory ON memory (player_id, world_no, holder_no, known_at DESC);

-- 只记录已成功的命令，和事件、游标一起提交。result_ref 不重复保存玩家原话。
CREATE TABLE receipt (
    player_id uuid NOT NULL,
    request_id uuid NOT NULL,
    command text NOT NULL CHECK (command IN ('start', 'tell', 'advance', 'fork', 'speed')),
    payload_fingerprint text NOT NULL,
    world_no integer NOT NULL,
    result_rev bigint NOT NULL CHECK (result_rev >= 0),
    result_ref jsonb NOT NULL DEFAULT '{}',
    PRIMARY KEY (player_id, request_id),
    FOREIGN KEY (player_id, world_no) REFERENCES world
);

-- 每层只从直接父线继承，读取祖先时继续遵守当初分叉的边界。
-- 入口调用前由服务校验请求时间位于这条线已推进的区间内。
CREATE FUNCTION memory_as_of(p_player uuid, p_world integer, p_holder integer, p_at timestamptz)
RETURNS TABLE (subject_no integer, slot text, value jsonb, origin_world integer,
               origin_seq bigint, source text, known_at timestamptz)
LANGUAGE sql STABLE SET search_path = parallel_life, pg_catalog AS $$
    WITH RECURSIVE lineage AS (
        SELECT w.world_no, w.parent_no, w.fork_at, w.parent_cap, w.fork_order,
               w.revision AS cap, p_at AS cutoff, w.revision AS same_time_limit
        FROM world w
        WHERE w.player_id = p_player AND w.world_no = p_world
          AND (w.fork_at IS NULL OR w.fork_at <= p_at) AND p_at <= w.through_at
        UNION ALL
        SELECT parent.world_no, parent.parent_no, parent.fork_at, parent.parent_cap, parent.fork_order,
               child.parent_cap, child.fork_at, child.fork_order
        FROM lineage child JOIN world parent
          ON parent.player_id = p_player AND parent.world_no = child.parent_no
    ), ranked AS (
        SELECT DISTINCT ON (m.subject_no, m.slot)
               m.subject_no, m.slot, m.value, m.world_no, m.event_seq, e.source, m.known_at
        FROM lineage l JOIN memory m ON m.player_id = p_player AND m.world_no = l.world_no
        -- 固定为每条记忆回查一件事，避免刚批量补记、统计信息尚未更新时重复扫描整条线。
        JOIN LATERAL (
            SELECT ev.source, ev.happened_at FROM life_event ev
            WHERE ev.player_id = m.player_id AND ev.world_no = m.world_no AND ev.seq = m.event_seq
            LIMIT 1
        ) e ON true
        WHERE m.holder_no = p_holder AND m.event_seq <= l.cap
          AND e.happened_at <= m.known_at
          AND (m.known_at, m.event_seq) <= (l.cutoff, l.same_time_limit)
          AND (m.valid_until IS NULL OR m.valid_until > p_at)
          AND (p_world = 0 OR e.source <> 'imagined')
        ORDER BY m.subject_no, m.slot, (e.source = 'imagined'), m.known_at DESC,
                 m.world_no DESC, m.event_seq DESC
    )
    -- SQL NULL 表示撤销：先选当前版本，再移除，避免旧值复活。
    SELECT * FROM ranked WHERE value IS NOT NULL;
$$;
COMMIT;
