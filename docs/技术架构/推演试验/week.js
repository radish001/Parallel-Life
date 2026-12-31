import { advance, player, readContext } from './store.js';
import { fixture, names } from './trial.js';

const at = time => `2026-12-${time}:00+08:00`;

// 对照组故意不说期限。以下都是预设情节，不让模型替试验决定谁知道什么。
function kitchen(input) {
  if (input.stage === 'start') return { plan: '想独立带项目', say: '杭州有个组问我愿不愿意过去带。我还没回。' };
  if (input.stage === 'decide' && input.actor === 0) return { say: '想。就是不知道能不能先试一个月。', choice: 'open' };
  return fixture(input);
}

export async function seedWeek(db) {
  await advance(db, kitchen);
  await db.transaction(async tx => {
    const record = async (time, actor, body, changes, world = 1) => {
      const date = at(time);
      const { rows: [{ revision }] } = await tx.query(`UPDATE parallel_life.world
        SET revision=revision+1, through_at=$3 WHERE player_id=$1 AND world_no=$2 RETURNING revision`,
      [player,world,date]);
      await tx.query(`INSERT INTO parallel_life.life_event (player_id,world_no,seq,source,happened_at,body)
        VALUES ($1,$2,$3,$4,$5,$6)`, [player,world,revision,world === 1 ? 'simulated' : 'assumed',date,body]);
      for (const [slot, value] of Object.entries(changes)) {
        await tx.query(`INSERT INTO parallel_life.memory VALUES ($1,$2,$3,$4,$4,$5,$6,NULL,$7)`,
          [player,world,revision,actor,slot,date,value === null ? null : JSON.stringify(value)]);
      }
      return revision;
    };

    await record('23T20:10', 1, '林夏接到学生家长的电话。', { 'todo.book': '答应周二把开了线的书补好，带回班里。' });
    const forkOrder = await record('24T08:00', 1, '上班路上买了杯热豆浆。', { 'recent.breakfast': true });
    await record('24T18:30', 0, '陈屿发出了回信，还没有告诉林夏。', { 'todo.offer': null, 'state.offer': '已回信谢绝杭州的邀请。' });
    await record('25T16:00', 1, '放学后擦掉黑板上的值日表。', { 'recent.class': true });
    await record('26T10:00', 1, '阳台上的毛巾晾干了。', { 'recent.home': true });
    await record('27T15:00', 1, '路过文具店，买了一卷白线。', { 'recent.shop': true });
    await record('28T17:00', 1, '把教室里最后一扇窗关上了。', { 'recent.class': true });
    await record('28T21:00', 1, '把针线盒收进抽屉。', { 'recent.home': true });
    await record('29T09:00', 1, '把修好的书递给了那个孩子。', { 'todo.book': null, 'recent.class': true });

    // 看完周二，再从上周四早晨分叉。父线已有回信，分叉点还没有。
    await tx.query(`INSERT INTO parallel_life.world
      (player_id,world_no,parent_no,fork_at,parent_cap,fork_order,change_kind,hypothesis,clock_real,clock_story,through_at)
      SELECT player_id,2,1,$2,revision,$3,'action','先问能否延期。',through_at,$2,$2
      FROM parallel_life.world WHERE player_id=$1 AND world_no=1`, [player,at('24T08:00'),forkOrder]);
    await record('24T20:00', 0, '陈屿发出一封询问信。', { 'state.offer': '已申请延期，尚未获准。' }, 2);
  });
}

export async function showWeek(db) {
  await seedWeek(db);
  console.log('十二月的厨房 · 七天记忆回放（离线固定样例，以下是各自视角）');
  for (const [time, world, actor] of [
    ['24T08:00',1,1], ['24T20:00',1,0], ['24T20:00',2,0], ['26T10:00',1,1], ['29T08:00',1,1], ['29T09:00',1,1]
  ]) {
    const context = await readContext(db, world, actor, at(time));
    console.log(`\n00${world} · 12-${time.replace('T',' ')} · ${names[actor]}（个人记忆 ${Array.from(JSON.stringify(context)).length} 字符）`);
    for (const { slot, value } of context) {
      if (slot === 'profile') continue;
      if (slot === 'talk.offer') console.log(`听过的对话：${value.map(line => line.text).join(' / ')}`);
      else console.log(`${{todo:'待办',plan:'心愿',state:'近况',recent:'日常'}[slot.split('.')[0]]}：${value}`);
    }
  }
}
