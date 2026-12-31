import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { prepare, advance, readScene } from './store.js';
import { fixture, liveModel, labels } from './trial.js';
import { showWeek } from './week.js';

async function showScene(db, live) {
  const model = live ? liveModel() : fixture;
  console.log(`001 · 十二月的厨房 · ${live ? '模型试跑' : '离线固定样例'}`);
  await advance(db, model);
  const scene = await readScene(db);
  if (!scene) throw new Error('找不到已提交的推演记录。');
  console.log(`\n${scene.shared}\n`);
  for (const {name,text} of scene.lines) console.log(`${name}：“${text}”`);
  console.log(`\n${labels[scene.status]}`);
  console.log(`留下的一句话：“${scene.lines[scene.focus-1].text}”`);
  console.log(`下次回看：${{morning:'明早', evening:'明晚', none:'暂不安排'}[scene.revisit]}`);
}

const db = new PGlite();
try {
  await db.exec(await readFile(new URL('../../../app/sql/schema.sql', import.meta.url), 'utf8'));
  await prepare(db);
  if (process.argv.includes('--week')) await showWeek(db);
  else await showScene(db, process.argv.includes('--live'));
} catch (error) {
  console.error(error.message, error.cause?.code || '');
  process.exitCode = 1;
} finally {
  await db.close();
}
