import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from './src/http.ts';

const dataDir = await mkdtemp(join(tmpdir(), 'parallel-life-demo-'));
let time = '2026-12-29T09:00:00+08:00';
const open = () => buildApp({ dataDir, clock: () => new Date(time) });
let app = await open();

async function send(action: string, input?: object) {
  const url = action === 'start' ? '/start' : `/worlds/0/${action}`;
  const payload = input && { request_id: randomUUID(), ...input };
  const res = await app.inject({ method: input ? 'POST' : 'GET', url, payload });
  if (res.statusCode !== 200) throw Error(`${url}: ${res.body}`);
  return res.json();
}

async function visit(label: string) {
  let state = await send('now');
  if (state.needs_advance) {
    await send('advance', { expected_revision: state.revision });
    state = await send('now');
  }
  console.log(`${label}（版本 ${state.revision}）｜画面：${state.scene.body}`);
  return state.revision;
}

try {
  const intro = '我在书店工作，喜欢录下好听的声音。';
  console.log(`周二 09:00｜我：${intro}`);
  await send('start', { text: intro, usual_place: '书店' });
  const revision = await visit('周二 09:00');
  time = '2026-12-29T09:05:00+08:00';
  const text = '今天调休，在家。';
  console.log(`周二 09:05｜我：${text}`);
  await send('tell', { expected_revision: revision, text, place: { scope: 'today', value: '家' } });
  await visit('周二 09:05');
  await app.close();
  time = '2026-12-29T18:00:00+08:00';
  app = await open();
  await visit('周二 18:00 重开');
  time = '2026-12-30T10:00:00+08:00';
  await visit('周三 10:00');
  console.log('翻一翻（从早到晚）');
  for (const event of (await send('timeline')).items.reverse()) {
    console.log(`${event.seq} ${event.source === 'told' ? '亲述' : '想象'}｜${event.body}`);
  }
} finally {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}
