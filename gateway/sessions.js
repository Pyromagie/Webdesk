// Login sessions, kept in memory only: a restart logs everybody out.
import { randomBytes } from 'node:crypto';

export const SESSION_SECONDS = 12 * 3600;

export class Sessions {
  #sessions = new Map(); // token -> { user, expires }
  #onLastSessionEnded;

  constructor({ onLastSessionEnded }) {
    this.#onLastSessionEnded = onLastSessionEnded;
  }

  create(user) {
    const token = randomBytes(32).toString('hex');
    this.#sessions.set(token, { user, expires: Date.now() + SESSION_SECONDS * 1000 });
    return token;
  }

  find(token) {
    const session = this.#sessions.get(token);
    if (!session) return null;
    if (session.expires > Date.now()) return session;
    this.remove(token);
    return null;
  }

  remove(token) {
    const session = this.#sessions.get(token);
    if (!session) return;
    this.#sessions.delete(token);
    const stillLoggedIn = [...this.#sessions.values()].some(({ user }) => user === session.user);
    if (!stillLoggedIn) this.#onLastSessionEnded(session.user);
  }

  removeExpired() {
    for (const token of [...this.#sessions.keys()]) this.find(token);
  }
}

export const tokenFrom = (req) => /(?:^|; )wd=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];

export function sessionCookie(req, token, maxAge) {
  const isHttps = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  return `wd=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${isHttps ? '; Secure' : ''}`;
}
