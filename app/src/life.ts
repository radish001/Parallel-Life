import { createHash } from 'node:crypto';
import type { PGlite, Transaction } from '@electric-sql/pglite';
import { imagine, type Model } from './model.ts';
import { addEntry, LifeError, player, remember, snapshot, world } from './storage.ts';

import type { Advance, Receipt as Result, Start, Tell } from '../../shared/protocol.ts';
type Command = { kind: 'start'; input: Start } | { kind: 'tell'; input: Tell } | { kind: 'advance'; input: Advance };

async function start(tx: Transaction, input: Start, now: Date, zone: string): Promise<Result> {
  const inserted = await tx.query(`INSERT INTO player(player_id,time_zone,created_at) VALUES ($1,$2,$3)
    ON CONFLICT DO NOTHING`, [player, zone, now]);
  if (!inserted.affectedRows) throw new LifeError(409, 'already_started');
  await tx.query('INSERT INTO person VALUES ($1,0)', [player]);
  await tx.query(`INSERT INTO world(player_id,world_no,clock_real,clock_story,through_at,revision)
    VALUES ($1,0,$2,$2,$2,1)`, [player, now]);
  await addEntry(tx, '1', now, 'told', input.text);
  await remember(tx, '1', now, 0, 'profile', input.text);
  if (input.usual_place) await remember(tx, '1', now, 0, 'core.usual_place', input.usual_place);
  return { revision: '1' };
}

async function bump(tx: Transaction, expected: string, through?: Date) {
  const { rows: [row] } = await tx.query<Result>(`UPDATE world SET revision=revision+1, through_at=coalesce($3,through_at)
    WHERE player_id=$1 AND world_no=0 AND revision=$2 AND ($3::timestamptz IS NULL OR through_at <= $3)
    RETURNING revision::text`, [player, expected, through ?? null]);
  if (!row) throw new LifeError(409, 'stale_revision');
  return row.revision;
}

async function tell(tx: Transaction, input: Tell, now: Date): Promise<Result> {
  const { target_at: at, tomorrow } = await world(tx, now);
  const revision = await bump(tx, input.expected_revision);
  await addEntry(tx, revision, at, 'told', input.text);
  if (input.place) {
    const temporary = input.place.scope === 'today';
    await remember(tx, revision, at, 0, temporary ? 'state.place_today' : 'core.usual_place',
      input.place.value, temporary ? tomorrow : undefined);
  }
  if (input.update_profile) await remember(tx, revision, at, 0, 'profile', input.text);
  const person = input.person;
  if (!person) return { revision };
  let number = person.person_no;
  if (number === undefined) {
    const { rows: [added] } = await tx.query<{ person_no: number }>(`INSERT INTO person
      SELECT $1, max(person_no)+1 FROM person WHERE player_id=$1 RETURNING person_no`, [player]);
    number = added.person_no;
  } else {
    const existing = await tx.query('SELECT 1 FROM person WHERE player_id=$1 AND person_no=$2', [player, number]);
    if (!existing.rows.length) throw new LifeError(404, 'unknown_person');
  }
  await remember(tx, revision, at, number, 'profile.name', person.name);
  await remember(tx, revision, at, number, 'profile.detail', person.detail);
  return { revision, person_no: number };
}

function fingerprint(command: Command) {
  const canonical = JSON.stringify(command, (_, value) => {
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export async function execute(db: PGlite, command: Command, now: Date, zone: string, model: Model) {
  const id = command.input.request_id;
  const hash = fingerprint(command);
  async function previous(tx: Transaction): Promise<Result | undefined> {
    const { rows: [row] } = await tx.query<{ payload_fingerprint: string; result_ref: Result }>(
      'SELECT payload_fingerprint, result_ref FROM receipt WHERE player_id=$1 AND request_id=$2', [player, id]);
    if (row && row.payload_fingerprint !== hash) throw new LifeError(409, 'request_id_reused');
    return row?.result_ref;
  }

  // 生成可能很慢。读取和提交各用一个短事务，等模型时仍然允许玩家纠正资料。
  let scene: string | undefined;
  let through: Date | undefined;
  if (command.kind === 'advance') {
    const check = await db.transaction(async tx => {
      const replay = await previous(tx);
      return replay ? { replay } : { state: await snapshot(tx, now) };
    });
    if (check.replay) return check.replay;
    const before = check.state;
    if (before.revision !== command.input.expected_revision) throw new LifeError(409, 'stale_revision');
    if (before.needs_advance || before.target_at > before.through_at) through = before.target_at;
    if (before.needs_advance) {
      try { scene = await imagine(model, before.place); }
      catch { throw new LifeError(503, 'scene_unavailable'); }
    }
  }

  return db.transaction(async tx => {
    const replay = await previous(tx);
    if (replay) return replay;
    let result: Result;
    if (command.kind === 'start') result = await start(tx, command.input, now, zone);
    else if (command.kind === 'tell') result = await tell(tx, command.input, now);
    else if (through) {
      const revision = await bump(tx, command.input.expected_revision, through);
      if (scene) await addEntry(tx, revision, through, 'imagined', scene);
      result = { revision };
    } else {
      const { revision } = await world(tx, now);
      if (revision !== command.input.expected_revision) throw new LifeError(409, 'stale_revision');
      result = { revision };
    }
    await tx.query(`INSERT INTO receipt(player_id,request_id,command,payload_fingerprint,world_no,result_rev,result_ref)
      VALUES ($1,$2,$3,$4,0,$5,$6)`, [player, id, command.kind, hash, result.revision, JSON.stringify(result)]);
    return result;
  });
}
