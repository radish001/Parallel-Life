import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { simulate, fixture, consensus, outputFormat } from './trial.js';
import { prepare, advance, readScene, readContext, player, contextLimit } from './store.js';
import { seedWeek } from './week.js';

const actors = ['A 独有的记忆', 'B 独有的记忆'];

async function sandbox(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../../../app/sql/schema.sql', import.meta.url), 'utf8'));
  await prepare(db);
  return db;
}

test('起初互不读档，发言按先后传递，导演只收到公开材料', async () => {
  const calls = [];
  const result = await simulate(actors, async input => {
    calls.push(structuredClone(input));
    return fixture(input);
  });
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.slice(0, 2).map(c => c.lines), [[], []]);
  assert.deepEqual(calls.slice(2).map(c => c.lines.length), [1, 2, 3, 4]);
  for (const input of calls) {
    const body = JSON.stringify(input);
    for (const [id, memory] of actors.entries()) {
      assert.equal(body.includes(memory), input.actor === id);
    }
    if (input.actor !== 1) assert(!body.includes(result.privatePlans[1]));
    if (input.actor !== 0) assert(!body.includes(result.privatePlans[0]));
  }
  assert.equal(result.publicScene.status, 'open');
  assert(!JSON.stringify(result.publicScene).includes(result.privatePlans[1]));
});

test('只有两人都明确选了同一方案才算共同意向', () => {
  assert.equal(consensus('move', 'stay'), 'open');
  assert.equal(consensus('trial', 'open'), 'open');
  assert.equal(consensus('trial', 'trial'), 'trial');
  assert.equal(consensus('invalid', 'invalid'), 'open');
});

test('发言不超 70 字，按字符计数，空白和多行返回无效', async () => {
  const withLine = say => simulate(actors, input => input.stage === 'reply' ? { say } : fixture(input));
  await withLine('好'.repeat(70));
  for (const bad of ['好'.repeat(71), '   ', '我去。\n你也去。']) {
    await assert.rejects(withLine(bad), /格式/);
  }
});

test('导演不得越权宣布结局，参与者不能伪造角色或动作', async () => {
  for (const stage of ['direct', 'reply']) {
    await assert.rejects(simulate(actors, input => input.stage === stage
      ? { ...fixture(input), status: 'move' } : fixture(input)), /格式/);
  }
});

test('每一步都要求独立的严格格式，拒绝准备阶段提前发言以及导演附加解释', async () => {
  for (const stage of ['start', 'prepare', 'reply', 'decide', 'direct']) {
    const { strict, schema } = outputFormat(stage).json_schema;
    assert.equal(strict, true);
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(fixture({stage})));
    assert.deepEqual(Object.keys(schema.properties), schema.required);
  }
  for (const [stage, extra] of [['prepare', {say:'额外发言'}], ['direct', {quote:'原话', reason:'解释'}]]) {
    await assert.rejects(simulate(actors, input => input.stage === stage
      ? { ...fixture(input), ...extra } : fixture(input)), /格式/);
  }
});

test('001 只保存一次，重读不调用模型；未说出口的打算不进公共回看或 000', async t => {
  const db = await sandbox(t);
  const first = await advance(db, fixture);
  const again = await advance(db, () => { throw Error('不应该调用'); });
  assert.deepEqual(first, again);
  assert.deepEqual(first, await readScene(db));
  assert.equal(first.lines.length, 4);
  const { rows } = await db.query(`SELECT world_no, source, body FROM parallel_life.life_event WHERE source='simulated'`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].world_no, 1);
  assert(!rows[0].body.includes('想独立带项目'));
  const { rows: plans } = await db.query(`SELECT holder_no, subject_no, value FROM parallel_life.memory WHERE slot='plan.offer' ORDER BY holder_no`);
  assert.deepEqual(plans.map(p => [p.holder_no, p.subject_no]), [[0,0],[1,1]]);
  assert.equal(plans[0].value, '想独立带项目');
});

test('听到“储蓄计划”只留下发言记录，不把它写进任何人的既有设定或财务事实', async t => {
  const db = await sandbox(t);
  const view = async id => (await db.query(`SELECT subject_no, slot, source, value
    FROM parallel_life.memory_as_of($1, 1, $2, (SELECT through_at FROM parallel_life.world
      WHERE player_id=$1 AND world_no=1)) ORDER BY slot`,
    [player, id])).rows;
  const before = [await view(0), await view(1)];
  const invented = '我也在算这边的储蓄计划。';
  await advance(db, input => input.stage === 'decide' && input.actor === 0
    ? { say: invented, choice: 'open' } : fixture(input));
  for (const id of [0, 1]) {
    const rows = await view(id);
    assert.deepEqual(rows.filter(r => r.source === 'assumed'), before[id].filter(r => r.slot !== 'brief'));
    const talk = rows.find(r => r.slot === 'talk.offer');
    assert.equal(talk.source, 'simulated');
    assert.equal(talk.value, true);
    assert(!JSON.stringify(rows).includes('储蓄计划'));
    const context = await readContext(db, 1, id, '2026-12-23T19:25:00+08:00');
    assert.deepEqual(context.find(r => r.slot === 'talk.offer').value[2], { name: '陈屿', text: invented });
    assert(!JSON.stringify(context.filter(r => r.slot !== 'talk.offer')).includes('储蓄计划'));
  }
});

test('七天后日常淡出，承诺直到履行才消失，回看仍能找回原话', async t => {
  const db = await sandbox(t);
  await seedWeek(db);
  const lin = at => readContext(db, 1, 1, `2026-12-${at}+08:00`);
  const breakfast = await lin('24T08:00');
  assert.match(JSON.stringify(breakfast), /豆浆/);
  assert(!JSON.stringify(breakfast).includes('周五前'));
  assert(!JSON.stringify(breakfast).includes('想独立带项目'));
  assert(!breakfast.some(r => r.slot === 'brief'));
  assert((await lin('25T19:24')).some(r => r.slot === 'talk.offer'));
  assert(!(await lin('25T19:25')).some(r => r.slot === 'talk.offer'));
  const morning = await lin('29T08:00');
  assert.deepEqual(morning.filter(r => r.slot.startsWith('recent.')).map(r => r.slot), ['recent.home', 'recent.class']);
  assert.match(JSON.stringify(morning), /补好/);
  assert.doesNotMatch(JSON.stringify(morning), /豆浆|周五前|谢绝|杭州/);
  assert(!(await lin('29T09:00')).some(r => r.slot === 'todo.book'));
  assert((await lin('24T08:00')).some(r => r.slot === 'todo.book'));
  assert.equal((await readScene(db)).lines.length, 4);
});

test('从回信前分出 002，共用昨晚的对话，不继承原线的答复或对方的心事', async t => {
  const db = await sandbox(t);
  await seedWeek(db);
  const at = '2026-12-24T20:00:00+08:00';
  const original = await readContext(db, 1, 0, at);
  const branch = await readContext(db, 2, 0, at);
  const lin = await readContext(db, 2, 1, at);
  assert.match(JSON.stringify(original), /谢绝/);
  assert(!original.some(r => r.slot === 'todo.offer'));
  assert.match(JSON.stringify(branch), /周五前/);
  assert.match(JSON.stringify(branch), /延期/);
  assert.doesNotMatch(JSON.stringify(branch), /谢绝|补好/);
  assert.doesNotMatch(JSON.stringify(lin), /周五前|延期|谢绝/);
  for (const context of [original, branch, lin]) {
    assert.deepEqual(context.find(r => r.slot === 'talk.offer').value, (await readScene(db)).lines);
  }
  assert.deepEqual(await readContext(db, 0, 1, '2026-12-23T19:20:00+08:00'), []);
  const { rows } = await db.query(`SELECT world_no, event_seq, value FROM parallel_life.memory WHERE slot='talk.offer'`);
  assert.deepEqual(rows, Array(2).fill({world_no: 1, event_seq: 3, value: true}));
});

test('补记一万条旧日常，不改变第七天的个人记忆包', async t => {
  const db = await sandbox(t);
  await seedWeek(db);
  const recall = () => readContext(db, 1, 1, '2026-12-29T08:00:00+08:00');
  const before = await recall();
  const added = await db.query(`WITH bumped AS (
      UPDATE parallel_life.world SET revision=revision+10000 WHERE player_id=$1 AND world_no=1 RETURNING revision
    ), history AS (
      INSERT INTO parallel_life.life_event (player_id,world_no,seq,source,happened_at,body)
      SELECT $1,1,revision-n,'simulated',timestamptz '2026-12-20 08:00+08' - n * interval '1 hour', '过去的早餐 ' || n
      FROM bumped, generate_series(0,9999) n RETURNING seq,happened_at
    ) INSERT INTO parallel_life.memory SELECT $1,1,seq,1,1,'recent.breakfast',happened_at,NULL,'true' FROM history`,
  [player]);
  assert.equal(added.affectedRows, 10000);
  const start = performance.now();
  const after = await recall();
  const ms = performance.now() - start;
  assert.deepEqual(after, before);
  t.diagnostic(`增加 10000 个事件和 10000 条记忆后，个人记忆仍为 ${Array.from(JSON.stringify(after)).length} 字符，单次读取 ${ms.toFixed(1)} ms。`);
});

test('篇幅不够时先舍去普通日常，连必要记忆都放不下则停止', async t => {
  const db = await sandbox(t);
  await seedWeek(db);
  const recall = () => readContext(db, 1, 1, '2026-12-29T09:00:00+08:00');
  const append = async slot => db.query(`WITH bumped AS (
      UPDATE parallel_life.world SET revision=revision+1 WHERE player_id=$1 AND world_no=1 RETURNING revision,through_at
    ), event AS (
      INSERT INTO parallel_life.life_event (player_id,world_no,seq,source,happened_at,body)
      SELECT $1,1,revision,'simulated',through_at,repeat('很',$3) FROM bumped RETURNING seq,happened_at,body
    ) INSERT INTO parallel_life.memory SELECT $1,1,seq,1,1,$2,happened_at,NULL,
      CASE WHEN $2='recent.long' THEN 'true'::jsonb ELSE to_jsonb(body) END FROM event`, [player,slot,contextLimit]);
  await append('recent.long');
  const context = await recall();
  assert(Array.from(JSON.stringify(context)).length <= contextLimit);
  assert(!context.some(r => r.slot === 'recent.long'));
  assert(context.some(r => r.slot === 'profile'));
  await append('todo.long');
  await assert.rejects(recall(), /必要记忆超出预算/);
});

test('中断或版本过期不提交半场对话', async t => {
  const db = await sandbox(t);
  await assert.rejects(advance(db, input => {
    if (input.stage === 'direct') throw Error('超时');
    return fixture(input);
  }), /超时/);
  assert.equal(await readScene(db), null);
  await assert.rejects(advance(db, async input => {
    if (input.stage === 'direct') await db.exec('UPDATE parallel_life.world SET revision=revision+1 WHERE world_no=1');
    return fixture(input);
  }), /版本/);
  assert.equal(await readScene(db), null);
});
