import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../app/src/http.ts';
import { ApiError, Session, type Transport } from '../client/assets/scripts/Session.ts';
import { preview } from './dev.ts';

test('客户端从空存档进入 000，另一个入口能接续，过期写入不能覆盖新资料', async t => {
  let day = '2026-12-29T10:00:00+08:00';
  const app = await buildApp({ clock: () => new Date(day) });
  t.after(() => app.close());
  const request: Transport = async (url, payload) => {
    const res = await app.inject({ url, method: payload ? 'POST' : 'GET', payload });
    if (res.statusCode !== 200) throw new ApiError(res.statusCode, res.json().error);
    return res.json();
  };
  const first = new Session(request), second = new Session(request);
  assert.equal(await first.visit(), null);
  const initial = await first.start('在书店上班。', '书店');
  assert.equal(initial?.scene?.source, 'imagined');
  assert.deepEqual(await second.visit(), initial);
  await first.tell({ text: '调休。', place: { scope: 'today', value: '家' } });
  await assert.rejects(second.tell({ text: '旧草稿' }), { status: 409 });
  assert.equal((await second.visit())?.place, '家');
  const updated = await second.tell({ text: '家人喜欢听戏。', person: { name: '家人', detail: '喜欢听戏' } });
  assert.equal(updated?.people[0].name, '家人');
  day = '2026-12-30T10:00:00+08:00';
  assert.equal((await first.visit())?.place, '书店');
  assert.deepEqual((await second.timeline()).items.map(e => e.source), ['imagined','told','imagined','told','imagined','told']);
});

test('发送中断后保留请求号，确认成功后新的同文记录使用新编号', async () => {
  const ids: string[] = [];
  const session = new Session(async (_path, body) => {
    if (!body) return { revision: '2', needs_advance: false };
    ids.push(body.request_id);
    if (ids.length === 1) throw new ApiError(0, '断开');
    return { revision: '2' };
  });
  await session.visit();
  await assert.rejects(session.tell({ text: '下雨了。' }));
  await session.tell({ text: '下雨了。' });
  await session.tell({ text: '下雨了。' });
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[1], ids[2]);
});

test('只提供联调静态文件，Creator 预览能访问，但其他来源和存档路径不能访问', async t => {
  const app = await buildApp({ creatorPreview: true });
  t.after(() => app.close());
  preview(app);
  for (const path of ['/', '/style.css', '/preview/main.js', '/assets/scripts/Session.js', '/icons/menu.svg']) {
    assert.equal((await app.inject(path)).statusCode, 200, path);
  }
  for (const path of ['/app/data/PG_VERSION', '/app/src/server.ts', '/package.json']) {
    assert.equal((await app.inject(path)).statusCode, 404);
  }
  const origin = 'http://localhost:7456';
  const preflight = await app.inject({ method: 'OPTIONS', url: '/start', headers: { origin } });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], origin);
  const blocked = await app.inject({ url: '/worlds/0/now', headers: { origin: 'https://invalid.example' } });
  assert.equal(blocked.statusCode, 403);
});
