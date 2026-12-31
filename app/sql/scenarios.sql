-- 先执行 schema.sql。例子完全虚构；断言失败即报错，成功也回滚样例数据。
BEGIN;
SET LOCAL search_path = parallel_life, pg_catalog;
SET LOCAL TIME ZONE 'Asia/Shanghai';
DO $$
DECLARE
    p constant uuid := 'c01dcafe-0000-4000-8000-000000000001';
    other_player constant uuid := 'c01dcafe-0000-4000-8000-000000000002';
    request constant uuid := 'c01dcafe-0000-4000-8000-000000000003';
    today constant timestamptz := '2026-12-29 12:00';
    fork_time constant timestamptz := '2016-06-17 08:09';
    monday constant timestamptz := '2016-06-20 07:20';
    keys text[];
BEGIN
    INSERT INTO player (player_id, time_zone) VALUES (p,'Asia/Shanghai'), (other_player,'UTC');
    INSERT INTO person VALUES (p,0), (p,1), (other_player,0), (other_player,2);
    INSERT INTO world (player_id,world_no,clock_real,clock_story,through_at,revision)
        VALUES (p,0,today,today,'2026-12-30 12:00',7), (other_player,0,today,today,today,0);
    INSERT INTO life_event (player_id,world_no,seq,source,happened_at,time_label,body) VALUES
        (p,0,1,'told','2012-06-01',NULL,'从小就舍不得删录音。'),
        (p,0,2,'told','2012-06-30 09:00',NULL,'那年填了生物专业。'),
        (p,0,3,'told','2026-01-01',NULL,'平时在书店上班。'),
        (p,0,4,'told','2026-12-29',NULL,'今天调休，在家。'),
        (p,0,5,'imagined','2012-06-02',NULL,'画面里的他录了一段门铃。'),
        (p,0,6,'told',NULL,'中学时','只记得是某个夏天。'),
        (p,0,7,'imagined','2026-12-29 10:00',NULL,'过时的书店场景。');
    INSERT INTO memory VALUES
        (p,0,1,0,0,'habit','2012-06-01',NULL,'"留录音"'),
        (p,0,2,0,0,'major','2012-06-30 09:00',NULL,'"生物"'),
        (p,0,3,0,0,'place','2026-01-01',NULL,'"书店"'),
        (p,0,4,0,0,'place','2026-12-29','2026-12-30','"家"'),
        (p,0,5,0,0,'bell','2012-06-02',NULL,'true'),
        (p,0,7,0,0,'place','2026-12-29 10:00',NULL,'"书店"');

    IF (SELECT value FROM memory_as_of(p,0,0,today) WHERE slot='place') IS DISTINCT FROM '"家"'::jsonb
       OR (SELECT value FROM memory_as_of(p,0,0,'2026-12-30') WHERE slot='place') IS DISTINCT FROM '"书店"'::jsonb
       THEN RAISE EXCEPTION '当天例外没有覆盖惯例和想象，或次日零点未失效'; END IF;

    -- A 从填志愿前分出；B 回到 A 的周五早上；C 再从 B 分出。
    INSERT INTO world (player_id,world_no,parent_no,fork_at,parent_cap,fork_order,change_kind,
                       hypothesis,clock_real,clock_story,rate,through_at,revision) VALUES
        (p,1,0,'2012-06-30 09:00',7,1,'action','改填计算机。',today,monday,7,monday,5),
        (p,2,1,fork_time,5,2,'action','答应把地图放进相册。',today,monday,7,monday,1),
        (p,3,2,'2016-06-18',1,1,'outcome','地图最终印进相册。',today,monday,1,monday,0);
    INSERT INTO life_event (player_id,world_no,seq,source,happened_at,body) VALUES
        (p,1,1,'assumed','2012-06-30 09:00','改填计算机。'),
        (p,1,2,'simulated','2016-06-16 19:00','阿远邀请我把地图印进相册。'),
        (p,1,3,'simulated',fork_time,'同一刻，手机又响了一下。'),
        (p,1,4,'simulated','2016-06-17 08:10','我拒绝了。'),
        (p,1,5,'simulated','2016-06-17 19:00','录到了筷子的声音。'),
        (p,2,1,'assumed','2016-06-17 08:10','我答应了。');
    INSERT INTO memory VALUES
        (p,1,1,0,0,'major','2012-06-30 09:00',NULL,'"计算机"'),
        (p,1,2,0,1,'invitation','2016-06-16 19:00',NULL,'true'),
        (p,1,2,1,1,'private_plan','2016-06-16 19:00',NULL,'"留一本相册"'),
        (p,1,2,0,1,'learned_later','2016-06-19',NULL,'"阿远留了一本相册"'),
        (p,1,3,0,0,'ring',fork_time,NULL,'true'),
        (p,1,4,0,0,'reply','2016-06-17 08:10',NULL,'"拒绝"'),
        (p,1,5,0,0,'recording','2016-06-17 19:00',NULL,'"筷子"'),
        (p,2,1,0,0,'reply','2016-06-17 08:10',NULL,'"答应"');

    -- 000 事后补写一件分叉前的事，原文可以保留，但不自动改变已经创建的分支。
    UPDATE world SET revision=8 WHERE player_id=p AND world_no=0;
    INSERT INTO life_event (player_id,world_no,seq,source,happened_at,body)
        VALUES (p,0,8,'told','2012-06-03','后来想起当时还有一架旧相机。');
    INSERT INTO memory VALUES (p,0,8,0,0,'camera','2012-06-03',NULL,'true');
    SELECT array_agg(slot ORDER BY slot) INTO keys FROM memory_as_of(p,2,0,fork_time);
    IF keys IS DISTINCT FROM ARRAY['habit','invitation','major']
       THEN RAISE EXCEPTION 'B 线分叉瞬间继承错误：%',keys; END IF;
    SELECT array_agg(slot ORDER BY slot) INTO keys FROM memory_as_of(p,3,0,monday);
    IF keys IS DISTINCT FROM ARRAY['habit','invitation','major','reply']
       THEN RAISE EXCEPTION 'C 线混入其他人的想法、将来才知道的事、补记或想象：%',keys; END IF;
    IF (SELECT value FROM memory_as_of(p,1,0,monday) WHERE slot='reply') IS DISTINCT FROM '"拒绝"'::jsonb
       OR (SELECT value FROM memory_as_of(p,3,0,monday) WHERE slot='reply') IS DISTINCT FROM '"答应"'::jsonb
       OR (SELECT value FROM memory_as_of(p,3,0,monday) WHERE slot='major') IS DISTINCT FROM '"计算机"'::jsonb
       OR (SELECT value FROM memory_as_of(p,0,0,today) WHERE slot='major') IS DISTINCT FROM '"生物"'::jsonb
       THEN RAISE EXCEPTION '原线或新线被改写'; END IF;
    IF EXISTS (SELECT FROM memory_as_of(other_player,0,0,today))
       OR EXISTS (SELECT FROM memory_as_of(p,3,0,today))
       THEN RAISE EXCEPTION '跨玩家读取或越过已推进时间'; END IF;

    BEGIN
        INSERT INTO memory VALUES (p,0,8,2,0,'camera','2012-06-03',NULL,'true');
        RAISE EXCEPTION '接受了另一玩家的人物';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE world SET rate=7 WHERE player_id=p AND world_no=0;
        RAISE EXCEPTION '000 不应加速';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        INSERT INTO world (player_id,world_no,parent_no,fork_at,parent_cap,fork_order,change_kind,
                           hypothesis,clock_real,clock_story,through_at)
            VALUES (p,4,0,fork_time,7,7,'action','过期预览。',today,fork_time,fork_time);
        RAISE EXCEPTION '原线有新补记，旧预览却创建成功';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        INSERT INTO world (player_id,world_no,parent_no,fork_at,parent_cap,fork_order,change_kind,
                           hypothesis,clock_real,clock_story,through_at)
            VALUES (p,4,2,'2016-06-16',1,1,'action','早于 B 诞生。',today,monday,monday);
        RAISE EXCEPTION '新分支早于父线诞生';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE world SET parent_cap=8 WHERE player_id=p AND world_no=1;
        RAISE EXCEPTION '已创建的分支不应事后改动边界';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        INSERT INTO life_event (player_id,world_no,seq,source,happened_at,body)
            VALUES (p,0,9,'simulated',today,'分支内容写进了现实。');
        RAISE EXCEPTION '错误来源被接受';
    EXCEPTION WHEN check_violation THEN NULL; END;

    -- 两次尝试都从版本 8 出发，只有前一次能提交。这里模拟顺序重试，不是并发压测。
    UPDATE world SET revision=9 WHERE player_id=p AND world_no=0 AND revision=8;
    IF NOT FOUND THEN RAISE EXCEPTION '首次提交失败'; END IF;
    INSERT INTO life_event (player_id,world_no,seq,source,happened_at,body)
        VALUES (p,0,9,'told',today,'其实没有相机。');
    INSERT INTO memory VALUES (p,0,9,0,0,'camera',today,NULL,NULL);
    IF EXISTS (SELECT FROM memory_as_of(p,0,0,today) WHERE slot='camera')
       THEN RAISE EXCEPTION '撤销后旧值复活'; END IF;
    INSERT INTO receipt (player_id,request_id,command,payload_fingerprint,world_no,result_rev)
        VALUES (p,request,'tell','sample',0,9);
    UPDATE world SET revision=10 WHERE player_id=p AND world_no=0 AND revision=8;
    IF FOUND THEN RAISE EXCEPTION '接受了过期推演'; END IF;
    BEGIN
        INSERT INTO receipt (player_id,request_id,command,payload_fingerprint,world_no,result_rev)
            VALUES (p,request,'tell','sample',0,9);
        RAISE EXCEPTION '重复请求被接受';
    EXCEPTION WHEN unique_violation THEN NULL; END;

    -- 现实人物是资料的对象，不需要成为另一个知情者。
    INSERT INTO person VALUES (p,3);
    UPDATE world SET revision=11 WHERE player_id=p AND world_no=0;
    INSERT INTO life_event (player_id,world_no,seq,source,happened_at,body) VALUES
        (p,0,10,'told',today,'妈妈喜欢听越剧。'),
        (p,0,11,'told','2026-12-30 09:00','妈妈最近更爱听评弹。');
    INSERT INTO memory VALUES
        (p,0,10,0,3,'profile.relation',today,NULL,'"妈妈"'),
        (p,0,10,0,3,'profile.preference',today,NULL,'"越剧"'),
        (p,0,11,0,3,'profile.preference','2026-12-30 09:00',NULL,'"评弹"');
    IF (SELECT value FROM memory_as_of(p,0,0,today) WHERE subject_no=3 AND slot='profile.preference') IS DISTINCT FROM '"越剧"'::jsonb
       OR (SELECT value FROM memory_as_of(p,0,0,'2026-12-30 12:00') WHERE subject_no=3 AND slot='profile.preference') IS DISTINCT FROM '"评弹"'::jsonb
       OR (SELECT value FROM memory_as_of(p,0,0,'2026-12-30 12:00') WHERE subject_no=3 AND slot='profile.relation') IS DISTINCT FROM '"妈妈"'::jsonb
       OR EXISTS (SELECT FROM memory_as_of(p,0,3,'2026-12-30 12:00'))
       THEN RAISE EXCEPTION '现实人物资料版本错误，或被当作对方的独立记忆'; END IF;
END;
$$;
ROLLBACK;
