import { simulate } from './trial.js';

// 独立虚构沙盘，固定一场对话和一个请求编号；不接入用户存档。
export const player = '21439117-981b-401c-a32a-b03579a44a53';
const request = '51d86ed0-ccf2-4abd-89fd-fbb50cc8aa86';
const start = '2026-12-23T19:20:00+08:00';
const end = '2026-12-23T19:25:00+08:00';

export async function prepare(db) {
  await db.transaction(async tx => {
    await tx.query(`INSERT INTO parallel_life.player (player_id,time_zone) VALUES ($1,'Asia/Shanghai')`, [player]);
    await tx.query(`INSERT INTO parallel_life.person VALUES ($1,0),($1,1)`, [player]);
    await tx.query(`INSERT INTO parallel_life.world
      (player_id,world_no,clock_real,clock_story,through_at) VALUES ($1,0,$2,$2,$2)`, [player,start]);
    await tx.query(`INSERT INTO parallel_life.world
      (player_id,world_no,parent_no,fork_at,parent_cap,fork_order,change_kind,hypothesis,
       clock_real,clock_story,through_at,revision)
      VALUES ($1,1,0,'2023-12-01T10:00:00+08:00',0,0,'outcome','两人在南京结婚。',$2,$2,$2,2)`, [player,start]);
    const profiles = [
      ['你是陈屿，做软件开发，做决定前总喜欢先算一遍。',
        '今天下午杭州团队邀请你下月去带三个人的小组。你没答应，也没和林夏说。你悄悄查过末班车，周五回到家要快十一点。'],
      ['你是林夏，在学校做老师，习惯先听完再说。',
        '今天午休时，班里最不爱说话的孩子第一次来找你借书。你想把这个班带到毕业，还没跟陈屿提起。']
    ];
    for (const [id, [profile, brief]] of profiles.entries()) {
      await tx.query(`INSERT INTO parallel_life.life_event (player_id,world_no,seq,source,happened_at,body)
        VALUES ($1,1,$2,'assumed',$3,'人物起始设定')`, [player,id+1,start]);
      await tx.query(`INSERT INTO parallel_life.memory
        VALUES ($1,1,$2,$3,$3,'profile',$4,NULL,$5), ($1,1,$2,$3,$3,'brief',$4,$6,$7)`,
      [player,id+1,id,start,JSON.stringify(profile),end,JSON.stringify(brief)]);
    }
    await tx.query(`INSERT INTO parallel_life.memory VALUES ($1,1,1,0,0,'todo.offer',$2,NULL,$3)`,
      [player,start,JSON.stringify('12 月 25 日周五前回复杭州团队的工作邀约。')]);
  });
}

// 只约束个人记忆的序列化长度，不是整个请求的 token 预算。
export const contextLimit = 1600;

export async function readContext(db, world, actor, at) {
  // 先确定本人的可见版本，再按原线和原事件取公开台词。不能用子线的同号事件代替。
  const { rows } = await db.query(`WITH visible AS (
      SELECT * FROM parallel_life.memory_as_of($1,$2,$3,$4) WHERE subject_no=$3
    ), selected AS (
      SELECT *, 0 AS priority FROM visible WHERE slot IN ('profile','brief')
        OR slot LIKE 'plan.%' OR slot LIKE 'todo.%' OR slot LIKE 'state.%'
      UNION ALL
      SELECT *, 1 FROM visible WHERE slot='talk.offer' AND value='true'::jsonb
        AND known_at > $4::timestamptz - interval '48 hours'
      UNION ALL
      (SELECT *, 2 FROM visible WHERE slot LIKE 'recent.%' AND value='true'::jsonb
        AND known_at > $4::timestamptz - interval '48 hours'
        ORDER BY known_at DESC, origin_world DESC, origin_seq DESC, slot LIMIT 2)
    )
    SELECT s.slot, s.source, s.known_at, s.value, s.priority, e.body
    FROM selected s LEFT JOIN parallel_life.life_event e ON s.priority > 0
      AND e.player_id=$1 AND e.world_no=s.origin_world AND e.seq=s.origin_seq
    ORDER BY s.priority, s.known_at DESC, s.origin_world DESC, s.origin_seq DESC, s.slot`,
  [player,world,actor,at]);
  const context = [];
  let size = 2;
  for (const { priority, body, ...item } of rows) {
    if (item.slot === 'talk.offer') item.value = JSON.parse(body).lines;
    if (item.slot.startsWith('recent.')) item.value = body;
    const cost = Array.from(JSON.stringify(item)).length + (context.length ? 1 : 0);
    if (size + cost > contextLimit) {
      if (priority === 0) throw new Error('必要记忆超出预算，停止推演，不能静默丢弃承诺。');
      continue;
    }
    context.push(item);
    size += cost;
  }
  return context;
}

export async function readScene(db) {
  const { rows } = await db.query(`SELECT e.body FROM parallel_life.receipt r
    JOIN parallel_life.life_event e ON (e.player_id,e.world_no,e.seq)=(r.player_id,r.world_no,r.result_rev)
    WHERE r.player_id=$1 AND r.world_no=1 AND r.request_id=$2`, [player,request]);
  return rows.length ? JSON.parse(rows[0].body) : null;
}

export async function advance(db, model) {
  const saved = await readScene(db);
  if (saved) return saved;
  const memories = [];
  for (const id of [0, 1]) {
    const context = await readContext(db, 1, id, start);
    if (!context.some(r => r.slot === 'profile')) throw new Error('角色记忆不完整。');
    memories.push(context);
  }
  const { publicScene, privatePlans } = await simulate(memories, model);
  return db.transaction(async tx => {
    const existing = await readScene(tx);
    if (existing) return existing;
    const changed = await tx.query(`UPDATE parallel_life.world SET revision=3, through_at=$2
      WHERE player_id=$1 AND world_no=1 AND revision=2 AND through_at=$3 RETURNING revision`, [player,end,start]);
    if (!changed.rows.length) throw new Error('版本已变化，放弃这次推演。');
    await tx.query(`INSERT INTO parallel_life.life_event (player_id,world_no,seq,source,happened_at,body)
      VALUES ($1,1,3,'simulated',$2,$3)`, [player,end,JSON.stringify(publicScene)]);
    for (const [id, plan] of privatePlans.entries()) {
      await tx.query(`INSERT INTO parallel_life.memory
        VALUES ($1,1,3,$2,$2,'plan.offer',$3,NULL,$4), ($1,1,3,$2,$2,'talk.offer',$3,NULL,'true')`,
      [player,id,end,JSON.stringify(plan)]);
    }
    await tx.query(`INSERT INTO parallel_life.receipt (player_id,request_id,command,payload_fingerprint,world_no,result_rev)
      VALUES ($1,$2,'advance','offer-v1',1,3)`, [player,request]);
    return publicScene;
  });
}
