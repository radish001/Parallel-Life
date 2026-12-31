import type { Advance, Note, Receipt, Snapshot, Start, Tell, Timeline } from '../../../shared/protocol.js';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Transport = (path: string, body?: Start | Tell | Advance) => Promise<unknown>;

export function http(base: string): Transport {
  return (path, body) => new Promise((resolve, reject) => {
    const req = new XMLHttpRequest();
    req.open(body ? 'POST' : 'GET', base + path);
    req.timeout = 12000;
    if (body) req.setRequestHeader('Content-Type', 'application/json');
    req.onerror = req.ontimeout = () => reject(new ApiError(0, '连接中断，请重试。'));
    req.onload = () => {
      if (req.status === 409) return reject(new ApiError(409, '生活记录已更新，请重新查看。'));
      if (req.status !== 200) return reject(new ApiError(req.status, '暂时无法读取这段生活。'));
      try { resolve(JSON.parse(req.responseText)); }
      catch { reject(new ApiError(502, '服务返回了无效记录。')); }
    };
    req.send(body ? JSON.stringify(body) : null);
  });
}

// Request IDs only identify retries; they are not login credentials.
function requestId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, part => {
    const n = Math.floor(Math.random() * 16);
    return (part === 'x' ? n : (n & 3) | 8).toString(16);
  });
}

export class Session {
  private request: Transport;
  private pending?: { key: string; id: string };
  state: Snapshot | null = null;

  constructor(request: Transport) { this.request = request; }

  private async write(path: string, input: Omit<Start, 'request_id'> | Omit<Advance, 'request_id'> | Omit<Tell, 'request_id'>) {
    const key = JSON.stringify([path, input]);
    if (this.pending?.key !== key) this.pending = { key, id: requestId() };
    const result = await this.request(path, { ...input, request_id: this.pending.id }) as Receipt;
    this.pending = undefined;
    return result;
  }

  async visit() {
    let current: Snapshot;
    try { current = await this.request('/worlds/0/now') as Snapshot; }
    catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      this.state = null;
      return null;
    }
    if (current.needs_advance) {
      try { await this.write('/worlds/0/advance', { expected_revision: current.revision }); }
      catch (e) {
        if (e instanceof ApiError && e.status === 503) return this.state = current;
        if (!(e instanceof ApiError && e.status === 409)) throw e;
      }
      current = await this.request('/worlds/0/now') as Snapshot;
    }
    return this.state = current;
  }

  async start(text: string, usualPlace?: string) {
    await this.write('/start', { text, usual_place: usualPlace || undefined });
    return this.visit();
  }

  async tell(note: Note) {
    if (!this.state) throw new ApiError(404, '请先介绍自己。');
    await this.write('/worlds/0/tell', { ...note, expected_revision: this.state.revision });
    return this.visit();
  }

  async timeline(before?: string) {
    const cursor = before ? `?before=${encodeURIComponent(before)}` : '';
    return await this.request('/worlds/0/timeline' + cursor) as Timeline;
  }
}
