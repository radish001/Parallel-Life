import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildApp, type Options } from '../src/http.ts';

const tuesday = '2026-12-29T10:00:00+08:00';
const start = () => ({ request_id: randomUUID(), text: '我在书店上班。', usual_place: '书店' });
const write = (revision: string) => ({ request_id: randomUUID(), expected_revision: revision });
const today = () => ({ ...write('1'), text: '今天调休，在家。', place: { scope: 'today', value: '家' } });

async function setup(t: TestContext, options: Options = {}) {
  let time = tuesday;
  const open = () => buildApp({ clock: () => new Date(time), ...options });
  let app = await open();
  t.after(() => app.close());
  async function request(path: string, payload?: object, status = 200) {
    const url = path === 'start' ? '/start' : `/worlds/0/${path}`;
    const result = await app.inject({ method: payload ? 'POST' : 'GET', url, payload });
    assert.equal(result.statusCode, status, `${path}: ${result.body}`);
    return result.json();
  }
  return { request, at(value: string) { time = value; },
    async reopen() { await app.close(); app = await open(); } };
}

test('周二调休，重开保留当天例外；上海零点恢复惯例，不篡改周二的片段', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'life-test-'));
  try {
    const { request, at, reopen } = await setup(t, { dataDir });
    await request('now', undefined, 404);
    const initial = start();
    assert.equal((await request('start', initial)).revision, '1');
    const note = today();
    await request('tell', note);
    at('2026-12-29T13:00:00+08:00');
    const move = write('2');
    const saved = await request('advance', move);
    const before = await request('now');
    assert.equal(before.place, '家');
    assert.equal(before.scene.source, 'imagined');
    assert.match(before.scene.body, /家/);
    await reopen();
    assert.deepEqual(await request('now'), before);
    assert.deepEqual(await request('advance', move), saved);
    assert.equal((await request('start', initial)).revision, '1');
    assert.equal((await request('tell', note)).revision, '2');
    await request('tell', { ...note, text: '改了原话' }, 409);
    await request('start', start(), 409);
    at('2026-12-29T23:59:59+08:00');
    assert.equal((await request('now')).place, '家');
    at('2026-12-30T00:00:00+08:00');
    const pending = await request('now');
    assert.equal(pending.place, '书店');
    assert.deepEqual(pending.scene, before.scene);
    assert.equal(pending.needs_advance, true);
    await request('advance', write(pending.revision));
    assert.match((await request('now')).scene.body, /书店/);
    const events = (await request('timeline')).items;
    assert.deepEqual(events.map((e: { source: string }) => e.source), ['imagined', 'imagined', 'told', 'told']);
    assert.equal(events[2].body, note.text);
  } finally {
    t.after(() => rm(dataDir, { recursive: true, force: true }));
  }
});

test('一句话即可开始；玩家能纠正身边的人，日常不会自动建档或修改人格', async t => {
  const { request } = await setup(t);
  await request('start', { request_id: randomUUID(), text: '我是程序员。' });
  const sparse = await request('now');
  assert.equal(sparse.place, null);
  assert.equal(sparse.profile, '我是程序员。');
  assert.deepEqual(sparse.people, []);
  await request('tell', { ...write('1'), text: '和同事吃了午饭。' });
  const mom = { name: '妈妈', detail: '喜欢越剧' };
  const add = { ...write('2'), text: '妈妈喜欢越剧。', person: mom };
  const first = await request('tell', add);
  assert.equal(first.person_no, 1);
  assert.equal((await request('tell', { person: mom, text: add.text, expected_revision: '2', request_id: add.request_id })).person_no, 1);
  await request('tell', { ...write('3'), text: '不认识的人', person: { ...mom, person_no: 2 } }, 404);
  const person = { ...mom, person_no: 1, detail: '更爱听评弹' };
  await request('tell', { ...write('3'), text: '妈妈现在更爱听评弹。', person });
  await request('advance', write('4'));
  const snapshot = await request('now');
  assert.deepEqual(snapshot.people, [person]);
  assert.equal(snapshot.profile, sparse.profile);
  assert.equal(snapshot.place, null);
  const page = await request('timeline?limit=2');
  assert.deepEqual(page.items.map((e: { seq: string }) => e.seq), ['5', '4']);
  assert.deepEqual((await request(`timeline?before=${page.next_before}`)).items.map((e: { seq: string }) => e.seq), ['3', '2', '1']);
});

test('校验请求、版本、写入权限；失败不留下半条日记', async t => {
  const { request } = await setup(t);
  for (const extra of [{ text: '  ' }, { text: 'a\0b' }, { text: 7 }, { player_id: 'another' }, { request_id: 'bad' }]) {
    await request('start', { ...start(), ...extra }, 400);
  }
  await request('start', start());
  for (const extra of [{ source: 'imagined' }, { clock: tuesday }, { expected_revision: 1 },
    { place: { scope: 'permanent', value: '家' } }, { person: { name: '某人', detail: '茶', holder_no: 4 } }]) {
    await request('tell', { ...write('1'), text: '测试', ...extra }, 400);
  }
  await request('advance', write('0'), 409);
  await request('timeline?limit=0', undefined, 400);
  assert.equal((await request('timeline')).items.length, 1);
});

test('当天改地点立即更新，切换长期地点不覆盖今天；按存档时区处理夏令时', async t => {
  const { request, at } = await setup(t, { timeZone: 'America/New_York' });
  at('2026-03-08T00:10:00-05:00');
  await request('start', start());
  await request('advance', write('1'));
  await request('tell', { ...today(), ...write('2') });
  assert.equal((await request('now')).needs_advance, true);
  await request('advance', write('3'));
  await request('tell', { ...write('4'), text: '以后在办公室上班。', place: { scope: 'usual', value: '办公室' } });
  at('2026-03-08T23:59:59-04:00');
  const evening = await request('now');
  assert.equal(evening.place, '家');
  assert.equal(evening.needs_advance, false);
  assert.match(evening.scene.body, /家/);
  at('2026-03-09T00:00:00-04:00');
  assert.equal((await request('now')).place, '办公室');
});

test('同号并发重试复用回执，只有一条想象片段落库', async t => {
  const { request } = await setup(t);
  await request('start', start());
  const move = write('1');
  const results = await Promise.all([request('advance', move), request('advance', move)]);
  assert.deepEqual(results, [{ revision: '2' }, { revision: '2' }]);
  assert.equal((await request('timeline')).items.length, 2);
});

test('两个不同请求同时推进同一天，过期的一方重读胜出的画面', async t => {
  const app = await buildApp({ clock: () => new Date(tuesday) });
  t.after(() => app.close());
  await app.inject({ method: 'POST', url: '/start', payload: start() });
  const advance = () => app.inject({ method: 'POST', url: '/worlds/0/advance', payload: write('1') });
  const responses = await Promise.all([advance(), advance()]);
  assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 409]);
  const now = (await app.inject('/worlds/0/now')).json();
  assert.equal(now.revision, '2');
  assert.equal(now.scene.seq, '2');
  assert.equal(now.needs_advance, false);
});

test('失败保留游标和旧画面；同号可以重试，同一日重复打开不重复生成', async t => {
  let calls = 0;
  const { request, at } = await setup(t, { model: async () => {
    calls++;
    if (calls === 2) throw Error('temporary');
    if (calls === 3) return { action: 'pause', person: '私自建档' };
    return { action: 'pause' };
  } });
  await request('start', start());
  await request('advance', write('1'));
  const before = await request('now');
  at('2027-01-05T10:00:00+08:00');
  const next = write('2');
  await request('advance', next, 503);
  await request('advance', next, 503);
  const failed = await request('now');
  assert.equal(failed.through_at, before.through_at);
  assert.deepEqual(failed.scene, before.scene);
  const saved = await request('advance', next);
  assert.equal(saved.revision, '3');
  assert.deepEqual(await request('advance', next), saved);
  await request('advance', write('3'));
  at('2027-01-05T10:05:00+08:00');
  await request('advance', write((await request('now')).revision));
  assert.equal(calls, 4);
  assert.equal((await request('timeline')).items.length, 3);
});

test('生成期间玩家纠正了地点，旧结果不能写回', { timeout: 15000 }, async t => {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const { request } = await setup(t, { model: async () => {
    started.resolve(); await resume.promise; return { action: 'pause' };
  } });
  await request('start', start());
  const pending = request('advance', write('1'), 409);
  await started.promise;
  try { await request('tell', today()); } finally { resume.resolve(); }
  await pending;
  const now = await request('now');
  assert.equal(now.revision, '2');
  assert.equal(now.place, '家');
  assert.equal(now.scene, null);
});
