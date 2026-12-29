import { createHash } from 'node:crypto';

/** What an HTTP answer is compared by: the status, the headers websites depend on, and the body (binary: its hash). */
export interface Answer {
  status: number;
  type: string | null;
  language: string | null;
  cache: string | null;
  body: unknown;
}

/** A signed-in user of one server, by plain HTTP: only what every 5.x release answers in the same way. */
export class Client {
  private readonly base: string;
  private cookie = '';

  constructor(base: string) {
    this.base = base;
  }

  /** The session, to go on with after the upgrade. */
  get session(): string {
    return this.cookie;
  }

  withSession(cookie: string): this {
    this.cookie = cookie;
    return this;
  }

  async signIn(email: string, password: string): Promise<boolean> {
    this.cookie = '';
    const response = await this.request('POST', '/api/auth/login', { email, password });
    this.cookie = response.headers
      .getSetCookie()
      .map(it => it.split(';')[0])
      .join('; ');
    return response.ok;
  }

  get<T>(path: string): Promise<T> {
    return this.send<T>('GET', path);
  }

  async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.request(method, path, body);
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async status(path: string): Promise<number> {
    return (await this.request('GET', path)).status;
  }

  async upload<T>(path: string, name: string, type: string, content: Buffer<ArrayBuffer>, parentId = ''): Promise<T> {
    const form = new FormData();
    // Before the file: the server reads the parts as the stream goes by.
    form.set('parentId', parentId);
    form.set('file', new Blob([content], { type }), name);
    const response = await fetch(this.base + path, { method: 'POST', headers: this.headers(), body: form });
    if (!response.ok) throw new Error(`POST ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  }

  /** Every item of a paged list, 100 at a time. */
  async all<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 0; ; page++) {
      const answer = await this.get<{ items: T[]; total: number }>(`${path}${path.includes('?') ? '&' : '?'}page=${page}&size=100`);
      items.push(...answer.items);
      if (!answer.items.length || items.length >= answer.total) return items;
    }
  }

  /** An answer of the public APIs, as a website or the CLI gets it: no session. */
  async answer(path: string, bearer?: string): Promise<Answer> {
    const response = await fetch(this.base + path, { headers: bearer ? { authorization: `Bearer ${bearer}` } : {} });
    const content = Buffer.from(await response.arrayBuffer());
    const type = response.headers.get('content-type');
    return {
      status: response.status,
      type,
      language: response.headers.get('content-language'),
      cache: response.headers.get('cache-control'),
      body: type?.startsWith('application/json')
        ? JSON.parse(content.toString('utf8'))
        : `${content.length} bytes, sha256 ${createHash('sha256').update(content).digest('hex')}`,
    };
  }

  private request(method: string, path: string, body?: unknown): Promise<Response> {
    return fetch(this.base + path, {
      method,
      headers: { ...this.headers(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  private headers(): Record<string, string> {
    return { 'x-requested-with': 'XMLHttpRequest', ...(this.cookie ? { cookie: this.cookie } : {}) };
  }
}
