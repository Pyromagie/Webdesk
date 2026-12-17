// Slows down password guessing: after 5 attempts an address has to wait, longer each time.
const FREE_ATTEMPTS = 5;
const WAIT_MS = 30_000;
const MAX_WAIT_MS = 10 * 60_000;
const FORGET_MS = 60 * 60_000;

/** One IPv6 connection usually owns a whole /64 network, so that counts as one address. */
export function networkOf(ip) {
  if (!ip.includes(':') || ip.startsWith('::ffff:')) return ip;
  const [head, tail = []] = ip.split('::').map((part) => (part ? part.split(':') : []));
  const zeros = Array(Math.max(0, 8 - head.length - tail.length)).fill('0');
  return [...head, ...zeros, ...tail].slice(0, 4).join(':');
}

export class LoginLimiter {
  #attempts = new Map(); // network -> { count, blockedUntil, last }

  /** Counts an attempt. Returns false if the address has to wait. */
  tryLogin(ip, now = Date.now()) {
    const key = networkOf(ip);
    const entry = this.#attempts.get(key) ?? { count: 0, blockedUntil: 0 };
    if (entry.blockedUntil > now) return false;
    entry.count++;
    entry.last = now;
    if (entry.count >= FREE_ATTEMPTS) {
      entry.blockedUntil = now + Math.min(MAX_WAIT_MS, WAIT_MS * (entry.count - FREE_ATTEMPTS + 1));
    }
    this.#attempts.set(key, entry);
    return true;
  }

  succeeded(ip) {
    this.#attempts.delete(networkOf(ip));
  }

  removeExpired(now = Date.now()) {
    for (const [key, entry] of this.#attempts) if (entry.last + FORGET_MS < now) this.#attempts.delete(key);
  }
}
