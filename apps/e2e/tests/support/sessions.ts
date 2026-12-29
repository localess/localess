import type { APIRequestContext } from '@playwright/test';

export interface Access {
  signIn: boolean;
  role?: string | null;
  /** Status of `GET /api/app/users` for this user. */
  users?: number;
  /** What the sidebar's list of spaces (`GET /api/app/spaces/names`) offers them; `refused`: not even the list. */
  spaces?: 'some' | 'none' | 'refused';
}

/**
 * Signs in with an email and password in an HTTP client of its own (not the browser's session) and probes what that
 * user may do. The `probe` fixture gives one (with the CSRF header, no session to start with).
 */
export class SessionProbe {
  constructor(private readonly client: APIRequestContext) {}

  /** The client, signed in as the user of the last `canSignIn` / `accessOf`, for further calls as them. */
  get request(): APIRequestContext {
    return this.client;
  }

  async canSignIn(email: string, password: string): Promise<boolean> {
    await this.client.post('/api/auth/logout');
    return (await this.client.post('/api/auth/login', { data: { email, password } })).ok();
  }

  async accessOf(email: string, password: string): Promise<Access> {
    if (!(await this.canSignIn(email, password))) return { signIn: false };
    const { user } = await (await this.client.get('/api/auth/me')).json();
    // Everyone signed in gets the list: the spaces they have a role in.
    const names = await this.client.get('/api/app/spaces/names');
    return {
      signIn: true,
      role: user.role ?? null,
      users: (await this.client.get('/api/app/users')).status(),
      spaces: !names.ok() ? 'refused' : (await names.json()).length > 0 ? 'some' : 'none',
    };
  }
}
