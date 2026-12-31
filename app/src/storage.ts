import { readFile } from 'node:fs/promises';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Entry as WireEntry, Person } from '../../shared/protocol.ts';

// 仅供回环地址上的单人虚构存档使用，不能作为线上身份。
export const player = '7705b53c-0436-42e5-b654-0502aaba0e40';

export async function openStore(dataDir?: string) {
  const db = new PGlite(dataDir);
  try {
    const { rows: [schema] } = await db.query<{ present: boolean; version: string | null }>(`
      SELECT to_regnamespace('parallel_life') IS NOT NULL AS present,
      obj_description(to_regnamespace('parallel_life'), 'pg_namespace') AS version`);
    if (!schema.present) {
      await db.exec(await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
    } else if (schema.version !== 'parallel-life:1') {
      throw new Error('Unknown save version. Use a new directory or migrate the existing save.');
    }
    await db.exec('SET search_path = parallel_life, pg_catalog');
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

export class LifeError extends Error {
  statusCode: number;
  constructor(status: number, code: string) {
    super(code);
    this.statusCode = status;
  }
}

type World = { revision: string; through_at: Date; target_at: Date; midnight: Date; tomorrow: Date };
export async function world(tx: Transaction, now: Date) {
  // 亲述可以先于补算写入。系统时钟回拨时也不能早于已接受的记录。
  const { rows: [row] } = await tx.query<World>(`WITH current_world AS (
      SELECT revision::text, through_at, time_zone,
        greatest($2::timestamptz, through_at, (SELECT max(happened_at) FROM life_event
          WHERE player_id=$1 AND world_no=0)) AS target_at
      FROM world JOIN player USING (player_id) WHERE player_id=$1 AND world_no=0
    ) SELECT revision, through_at, target_at,
      (target_at AT TIME ZONE time_zone)::date::timestamp AT TIME ZONE time_zone AS midnight,
      ((target_at AT TIME ZONE time_zone)::date + 1)::timestamp AT TIME ZONE time_zone AS tomorrow
    FROM current_world`, [player, now]);
  if (!row) throw new LifeError(404, 'not_started');
  return row;
}

type Entry = Omit<WireEntry, 'happened_at'> & { happened_at: Date };
type Fact = { subject_no: number; slot: string; value: string; seq: string };

export async function snapshot(tx: Transaction, now: Date) {
  const { revision, through_at, target_at, midnight } = await world(tx, now);
  // 000 只取已提交的亲述，包含游标以后刚补的资料。分支必须另走 memory_as_of。
  const { rows } = await tx.query<Fact>(`SELECT DISTINCT ON (subject_no, slot)
      subject_no, slot, value, event_seq::text AS seq FROM memory m JOIN life_event e
      ON (e.player_id,e.world_no,e.seq)=(m.player_id,m.world_no,m.event_seq)
    WHERE m.player_id=$1 AND m.world_no=0 AND holder_no=0 AND e.source='told'
      AND e.happened_at <= m.known_at AND m.known_at <= $2 AND (valid_until IS NULL OR valid_until > $2)
    ORDER BY subject_no, slot, known_at DESC, event_seq DESC`, [player, target_at]);
  const people = new Map<number, Person>();
  const self = new Map<string, Fact>();
  for (const fact of rows) {
    const { subject_no, slot, value } = fact;
    if (!subject_no) { self.set(slot, fact); continue; }
    const person = people.get(subject_no) ?? { person_no: subject_no, name: '', detail: '' };
    if (slot === 'profile.name') person.name = value;
    if (slot === 'profile.detail') person.detail = value;
    people.set(subject_no, person);
  }
  const place = self.get('state.place_today') ?? self.get('core.usual_place');
  const { rows: [scene] } = await tx.query<Entry>(`SELECT seq::text AS seq, source, body, happened_at
    FROM life_event e WHERE player_id=$1 AND world_no=0 AND source='imagined' AND happened_at <= $2
    ORDER BY happened_at DESC, e.seq DESC LIMIT 1`, [player, through_at]);
  const needs_advance = !scene || scene.happened_at < midnight || BigInt(place?.seq ?? 0) > BigInt(scene.seq);
  return { revision, through_at, target_at, profile: self.get('profile')?.value, place: place?.value ?? null,
    people: [...people.values()], scene: scene ?? null, needs_advance };
}

export async function timeline(tx: Transaction, limit: number, before?: string) {
  const { rows: [row] } = await tx.query(`SELECT 1 FROM world WHERE player_id=$1 AND world_no=0`, [player]);
  if (!row) throw new LifeError(404, 'not_started');
  // 用上一页最后一条记录找出时间与序号，避免同一时刻的多条亲述被跳过。
  const { rows } = await tx.query<Entry>(`SELECT e.seq::text AS seq, e.source, e.body, e.happened_at
    FROM life_event e WHERE e.player_id=$1 AND e.world_no=0 AND e.happened_at IS NOT NULL
      AND ($2::bigint IS NULL OR (e.happened_at, e.seq) < (SELECT happened_at, seq FROM life_event
        WHERE player_id=$1 AND world_no=0 AND seq=$2))
    ORDER BY e.happened_at DESC, e.seq DESC LIMIT $3`, [player, before ?? null, limit + 1]);
  const items = rows.slice(0, limit);
  return { items, next_before: rows.length > limit ? items.at(-1)!.seq : null };
}

export async function addEntry(tx: Transaction, revision: string, at: Date, source: Entry['source'], body: string) {
  await tx.query(`INSERT INTO life_event (player_id,world_no,seq,source,happened_at,recorded_at,body)
    VALUES ($1,0,$2,$3,$4,$4,$5)`, [player, revision, source, at, body]);
}

export async function remember(tx: Transaction, revision: string, at: Date, subject: number,
  slot: string, value: string, until?: Date) {
  await tx.query(`INSERT INTO memory (player_id,world_no,event_seq,holder_no,subject_no,slot,known_at,valid_until,value)
    VALUES ($1,0,$2,0,$3,$4,$5,$6,$7)`, [player, revision, subject, slot, at, until ?? null, JSON.stringify(value)]);
}
