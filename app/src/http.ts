import Fastify from 'fastify';
import { execute } from './life.ts';
import type { Advance, Start, Tell } from '../../shared/protocol.ts';
import { sample, type Model } from './model.ts';
import { LifeError, openStore, snapshot, timeline } from './storage.ts';

export type Options = { dataDir?: string; clock?: () => Date; timeZone?: string; model?: Model; creatorPreview?: boolean };
const text = (maxLength: number) => ({ type: 'string', maxLength, pattern: '\\S', not: { pattern: '\\u0000' } });
const object = (required: string[], properties: object) => ({ type: 'object', required, properties, additionalProperties: false });
const request_id = { type: 'string', format: 'uuid' };
const revision = { type: 'string', pattern: '^(0|[1-9][0-9]{0,18})$' };
const versioned = { request_id, expected_revision: revision };
const required = Object.keys(versioned);
const startBody = object(['request_id', 'text'], { request_id, text: text(2000), usual_place: text(80) });
const tellBody = object([...required, 'text'], {
  ...versioned, text: text(2000), update_profile: { type: 'boolean' },
  place: object(['scope', 'value'], { scope: { type: 'string', enum: ['today', 'usual'] }, value: text(80) }),
  person: object(['name', 'detail'], {
    person_no: { type: 'integer', minimum: 1, maximum: 2147483647 }, name: text(80), detail: text(1000),
  }),
});
const page = object([], { limit: { type: 'string', pattern: '^([1-9]|[1-4][0-9]|50)$' }, before: revision });

function checkSequence(seq?: string) {
  if (seq && BigInt(seq) > 9223372036854775807n) throw new LifeError(400, 'invalid_sequence');
}

export async function buildApp({ dataDir, clock = () => new Date(), timeZone = 'Asia/Shanghai', model = sample, creatorPreview = false }: Options = {}) {
  const db = await openStore(dataDir);
  const app = Fastify({ bodyLimit: 32_768, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  app.addHook('onClose', async () => { await db.close(); });
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers;
    const editor = creatorPreview && (origin === 'http://localhost:7456' || origin === 'http://127.0.0.1:7456');
    if (!host || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (origin && origin !== `http://${host}` && !editor)) {
      throw new LifeError(403, 'local_only');
    }
    if (editor) {
      reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Content-Type').header('Access-Control-Allow-Methods', 'GET, POST');
    }
    reply.header('Cache-Control', 'no-store');
  });
  if (creatorPreview) app.options('/*', async (_req, reply) => reply.code(204).send());
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof LifeError) return reply.code(error.statusCode).send({ error: error.message });
    const code = error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (code >= 400 && code < 500) return reply.code(code).send({ error: 'invalid_request' });
    return reply.code(500).send({ error: 'storage_error' });
  });
  app.post<{ Body: Start }>('/start', { schema: { body: startBody } }, req =>
    execute(db, { kind: 'start', input: req.body }, clock(), timeZone, model));
  app.get('/worlds/0/now', { schema: { querystring: object([], {}) } }, () =>
    db.transaction(tx => snapshot(tx, clock())));
  app.post<{ Body: Tell }>('/worlds/0/tell', { schema: { body: tellBody } }, req => {
    checkSequence(req.body.expected_revision);
    if (req.body.person && (req.body.place || req.body.update_profile)) throw new LifeError(400, 'ambiguous_subject');
    return execute(db, { kind: 'tell', input: req.body }, clock(), timeZone, model);
  });
  app.post<{ Body: Advance }>('/worlds/0/advance', { schema: { body: object(required, versioned) } }, req => {
    checkSequence(req.body.expected_revision);
    return execute(db, { kind: 'advance', input: req.body }, clock(), timeZone, model);
  });
  app.get<{ Querystring: { limit?: string; before?: string } }>('/worlds/0/timeline', { schema: { querystring: page } }, req => {
    checkSequence(req.query.before);
    return db.transaction(tx => timeline(tx, Number(req.query.limit ?? 20), req.query.before));
  });
  return app;
}
