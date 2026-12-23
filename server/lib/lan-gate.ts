/**
 * The door in front of the app when LAN mode is on (ISA F9).
 *
 * The app itself trusts whoever reaches it, which is right on loopback and
 * wrong on a network: it serves the vocabulary, which maps every token back to
 * the real value. So LAN requests come in through a separate HTTPS listener,
 * and nothing behind this gate answers until a passcode has been given.
 */

import type { MiddlewareHandler } from 'hono';
import { isIP } from 'node:net';
import { MUTATING_METHODS } from './origin-policy';
import { signInPage } from './lan-sign-in-page';

/** Passed to `app.fetch` as Hono's `c.env` for requests that passed the gate. */
export interface LanEnv {
  lan: true;
  ip: string;
}

/** The LAN caller, or null when the request came in over loopback. */
export function lanEnv(c: { env: unknown }): LanEnv | null {
  const env = c.env as Partial<LanEnv> | null | undefined;
  return env?.lan === true && typeof env.ip === 'string' ? { lan: true, ip: env.ip } : null;
}

/**
 * Refuse a route's writes over the LAN: replacing the binary or starting a
 * download belongs to someone at the machine. Lives inside the router, because
 * Hono decodes `%xx` in paths and a string match outside it could be dodged.
 */
export const refuseWritesOverLan: MiddlewareHandler = async (c, next) => {
  if (lanEnv(c) && MUTATING_METHODS.has(c.req.method)) {
    return c.json({ error: 'only available on the machine running privacy-screen' }, 403);
  }
  return next();
};

export const SIGN_IN_PATH = '/lan/sign-in';
const COOKIE = '__Host-ps-lan';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 5 * 60 * 1000;
const MAX_SIGN_IN_BYTES = 1024;

export interface LanGateOptions {
  /** The app, called only for signed-in requests. */
  app: (req: Request, env: LanEnv) => Response | Promise<Response>;
  /** Lower-case host names this machine answers to. IP addresses always pass. */
  hostNames: ReadonlySet<string>;
  /** The stored passcode hash, or null when none is set. Read on every request,
   *  so setting a new passcode signs every browser out without a restart. */
  passcodeHash: () => string | null;
  verify: (passcode: string, hash: string) => Promise<boolean>;
  now?: () => number;
}

export type LanGate = (req: Request, ip: string) => Promise<Response>;

export function createLanGate(opts: LanGateOptions): LanGate {
  const now = opts.now ?? Date.now;
  const sessions = new Map<string, { expires: number; hash: string }>();
  const attempts = new Map<string, number[]>();
  // One hash check at a time: argon2id is memory-hungry by design, so parallel
  // sign-ins from the network must not be able to exhaust the host.
  let verifying: Promise<unknown> = Promise.resolve();

  const signedIn = (req: Request): boolean => {
    const hash = opts.passcodeHash();
    const token = cookieValue(req.headers.get('cookie'), COOKIE);
    const session = token ? sessions.get(token) : undefined;
    if (!token || !session) return false;
    // No readable hash: refuse, but keep the session for when it is back.
    if (hash === null) return false;
    if (session.expires > now() && session.hash === hash) return true;
    sessions.delete(token);
    return false;
  };

  const signIn = async (req: Request, ip: string): Promise<Response> => {
    const cutoff = now() - FAILURE_WINDOW_MS;
    for (const [key, times] of attempts) {
      if ((times.at(-1) ?? 0) <= cutoff) attempts.delete(key);
    }
    const recent = (attempts.get(ip) ?? []).filter((t) => t > cutoff);
    if (recent.length >= MAX_FAILURES) {
      return page(429, 'Too many tries. Wait five minutes, then try again.');
    }
    // Counted before the check, so parallel guesses can't share one free slot.
    const attempt = now();
    attempts.set(ip, [...recent, attempt]);

    const passcode = await readPasscode(req);
    const hash = opts.passcodeHash();
    let ok = false;
    if (passcode && hash) {
      const check = verifying.then(() => opts.verify(passcode, hash));
      verifying = check.catch(() => false);
      ok = await check.catch(() => false);
    }
    if (!ok || !hash) return page(401, 'That passcode is not right.');

    attempts.delete(ip);
    for (const [key, s] of sessions) if (s.expires <= now()) sessions.delete(key);
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    sessions.set(token, { expires: now() + SESSION_MS, hash });
    return new Response(null, {
      status: 303,
      headers: {
        location: '/',
        'cache-control': 'no-store',
        'set-cookie': `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_MS / 1000}; Secure; HttpOnly; SameSite=Strict`,
      },
    });
  };

  return async (req, ip) => {
    const host = req.headers.get('host') ?? '';
    // DNS rebinding: a hostile page can point its own name at this address, but
    // then its name is what arrives here. A bare IP can't be rebound.
    if (!isKnownHost(host, opts.hostNames)) return refuse(403, 'forbidden host');
    if (MUTATING_METHODS.has(req.method)) {
      const origin = req.headers.get('origin');
      if (origin !== null && origin.toLowerCase() !== `https://${host.toLowerCase()}`) {
        return refuse(403, 'cross-origin request forbidden');
      }
    }

    // A Host such as `1.2.3.4:99999` passes the check above and is still no URL.
    if (!URL.canParse(req.url)) return refuse(400, 'bad request');
    const { pathname } = new URL(req.url);
    if (pathname === SIGN_IN_PATH && req.method === 'POST') return signIn(req, ip);
    if (!signedIn(req)) {
      return pathname.startsWith('/api/') ? refuse(401, 'sign in required') : page(401, null);
    }
    if (pathname === SIGN_IN_PATH) {
      return new Response(null, { status: 303, headers: { location: '/' } });
    }
    const res = await opts.app(req, { lan: true, ip });
    // Real values must not stay behind in another device's browser cache.
    if (pathname.startsWith('/api/')) res.headers.set('cache-control', 'no-store');
    return res;
  };
}

function isKnownHost(hostHeader: string, names: ReadonlySet<string>): boolean {
  const name = hostHeader.toLowerCase().replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  return isIP(name) !== 0 || names.has(name);
}

function cookieValue(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

async function readPasscode(req: Request): Promise<string | null> {
  // Without a declared length the body could be endless; browsers always send one.
  const declared = req.headers.get('content-length');
  if (declared === null || !(Number(declared) <= MAX_SIGN_IN_BYTES)) return null;
  const form = new URLSearchParams(await req.text().catch(() => ''));
  return normalizePasscode(form.get('passcode') ?? '') || null;
}

/** Case, spaces and dashes don't matter when typing a passcode. */
export function normalizePasscode(raw: string): string {
  return raw.toLowerCase().replace(/[\s-]/g, '');
}

function refuse(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

function page(status: number, message: string | null): Response {
  return new Response(signInPage(message), {
    status,
    headers: {
      'content-type': 'text/html;charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}
