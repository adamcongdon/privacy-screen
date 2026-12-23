/** The sign-in gate in front of LAN requests (ISA ISC-49 to ISC-53). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Hono } from 'hono';
import { createLanGate, lanEnv, refuseWritesOverLan, type LanGate } from '../server/lib/lan-gate';
import { keepLoopbackOffProxy } from '../src/no-proxy-loopback';
import { loadCertificate, readPasscodeHash, setNewPasscode } from '../server/lib/lan-setup';

const HOST = 'studio.local:31443';
const BASE = `https://${HOST}`;
const APP_BYTES = 'real-values-inside';

const app = new Hono();
app.use('/api/update/*', refuseWritesOverLan);
app.use('/api/judge-control/install', refuseWritesOverLan);
app.all('*', (c) => c.text(`${APP_BYTES} ${lanEnv(c)?.ip}`));

let clock = 0;
let hash: string | null;
let gate: LanGate;
beforeEach(() => {
  clock = 1_000_000;
  hash = 'h1';
  gate = createLanGate({
    app: (req, env) => app.fetch(req, env),
    hostNames: new Set(['studio.local']),
    passcodeHash: () => hash,
    verify: async (p) => p === 'abcd2345',
    now: () => clock,
  });
});

function req(path: string, init: RequestInit & { host?: string } = {}): Request {
  const headers = new Headers(init.headers);
  headers.set('host', init.host ?? HOST);
  return new Request(`${BASE}${path}`, { ...init, headers });
}
function signIn(passcode: string, ip = '10.0.0.5'): Promise<Response> {
  const body = new URLSearchParams({ passcode }).toString();
  return gate(req('/lan/sign-in', {
    method: 'POST', body,
    headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(body.length) },
  }), ip);
}
async function cookie(): Promise<string> {
  const res = await signIn('ABCD-2345');
  expect(res.status).toBe(303);
  return res.headers.get('set-cookie')!.split(';')[0]!;
}

describe('without a session', () => {
  test.each(['/', '/index.html', '/assets/app.js', '/sw.js', '/lan/sign-in', '/api', '/%61pi/vocab'])('GET %s shows only the sign-in page', async (path) => {
    const res = await gate(req(path), '10.0.0.5');
    const body = await res.text();
    expect(res.status).toBe(401);
    expect(body).toContain('name="passcode"');
    expect(body).not.toContain(APP_BYTES);
  });
  test.each(['GET', 'POST', 'DELETE'])('%s /api/vocab is a 401', async (method) => {
    const res = await gate(req('/api/vocab', { method, headers: { cookie: '__Host-ps-lan=made-up' } }), '10.0.0.5');
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(APP_BYTES);
  });
});

describe('sign-in', () => {
  test('sets a locked-down cookie that opens the app', async () => {
    const res = await signIn('abcd 2345');
    const set = res.headers.get('set-cookie')!;
    for (const flag of ['__Host-', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) expect(set).toContain(flag);
    const ok = await gate(req('/api/vocab', { headers: { cookie: set.split(';')[0]! } }), '10.0.0.7');
    expect(await ok.text()).toBe(`${APP_BYTES} 10.0.0.7`);
  });
  test('five wrong tries lock that address only, even for the right passcode, for five minutes', async () => {
    for (let i = 0; i < 5; i++) expect((await signIn('nope')).status).toBe(401);
    expect((await signIn('abcd2345')).status).toBe(429);
    expect((await signIn('abcd2345', '10.0.0.6')).status).toBe(303);
    clock += 5 * 60 * 1000 + 1;
    expect((await signIn('abcd2345')).status).toBe(303);
  });
  test('parallel guesses share the same five tries', async () => {
    const codes = await Promise.all(Array.from({ length: 20 }, () => signIn('nope').then((r) => r.status)));
    expect(codes.filter((c) => c === 401)).toHaveLength(5);
  });
  test('a session ends after seven days, and at once when the passcode changes', async () => {
    const c = await cookie();
    hash = 'h2';
    expect((await gate(req('/api/vocab', { headers: { cookie: c } }), 'x')).status).toBe(401);
    const c2 = await cookie();
    clock += 7 * 24 * 60 * 60 * 1000 + 1;
    expect((await gate(req('/api/vocab', { headers: { cookie: c2 } }), 'x')).status).toBe(401);
  });
  test('nobody can sign in when no passcode is set', async () => {
    hash = null;
    expect((await signIn('abcd2345')).status).toBe(401);
  });
  test('an oversized sign-in is refused', async () => {
    expect((await signIn(`abcd2345${' '.repeat(5000)}`)).status).toBe(401);
  });
});

describe('request origin', () => {
  test.each(['evil.example:31443', 'studio.local.evil.example', 'localhost', ''])('refuses Host %p', async (host) => {
    expect((await gate(req('/', { host }), 'x')).status).toBe(403);
  });
  test.each(['192.168.1.20:31443', '[fe80::1]:31443', 'STUDIO.local:31443'])('accepts Host %p', async (host) => {
    expect((await gate(req('/', { host }), 'x')).status).toBe(401);
  });
  test.each(['https://evil.example', 'http://studio.local:31443', 'null'])('refuses a write from origin %p even with a session', async (origin) => {
    const res = await gate(req('/api/vocab', { method: 'POST', headers: { cookie: await cookie(), origin } }), 'x');
    expect(res.status).toBe(403);
  });
});

test.each(['/api/update/download', '/api/update/apply', '/api/judge-control/install', '/api/%75pdate/download', '/api/judge-control/inst%61ll'])(
  'signed in, POST %s is still refused', async (path) => {
    const headers = { cookie: await cookie(), origin: BASE };
    expect((await gate(req(path, { method: 'POST', headers }), 'x')).status).toBe(403);
    expect((await gate(req('/api/update/status', { headers }), 'x')).status).toBe(200);
  });

test('real values are never cached, and an unparseable Host is a plain 400', async () => {
  const headers = { cookie: await cookie() };
  expect((await gate(req('/api/vocab', { headers }), 'x')).headers.get('cache-control')).toBe('no-store');
  const bad = { url: 'https://1.2.3.4:99999/', method: 'GET', headers: new Headers({ host: '1.2.3.4:99999' }) } as unknown as Request;
  expect((await gate(bad, 'x')).status).toBe(400);
});

describe('certificate', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-cert-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const cert = join(dir, 'cert.pem');
  const key = join(dir, 'key.pem');

  test('half a pair stops startup and is left untouched', () => {
    writeFileSync(key, 'their only copy');
    expect(() => loadCertificate(['studio.local'], dir)).toThrow('cert.pem is missing');
    expect(readFileSync(key, 'utf-8')).toBe('their only copy');
    expect(readdirSync(dir)).toEqual(['key.pem']);
    unlinkSync(key);
  });
  test('a certificate without a subject is used as it is', () => {
    const r = Bun.spawnSync(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert,
      '-days', '2', '-subj', '/', '-addext', 'subjectAltName=DNS:studio.local']);
    expect(r.exitCode).toBe(0);
    const before = readFileSync(cert, 'utf-8');
    expect(loadCertificate(['studio.local'], dir).cert).toBe(before);
    unlinkSync(cert);
    unlinkSync(key);
  });
  test('our own pair is made once and then reused', () => {
    const first = loadCertificate(['studio.local'], dir);
    expect(readdirSync(dir).sort()).toEqual(['cert.pem', 'key.pem']);
    if (process.platform !== 'win32') expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(loadCertificate(['studio.local'], dir).fingerprint).toBe(first.fingerprint);
  });
});

test('judge and hook requests to this machine never go through a proxy', () => {
  const env: Record<string, string | undefined> = { NO_PROXY: 'corp.example' };
  keepLoopbackOffProxy(env);
  expect(env.NO_PROXY).toBe('corp.example,127.0.0.1,localhost,::1');
  expect(env.no_proxy).toBe(env.NO_PROXY);
});

describe('stored passcode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-lan-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test('only an argon2id hash is kept, readable by the owner alone', async () => {
    const lan = join(dir, 'lan');
    const passcode = await setNewPasscode(lan);
    expect(passcode).toMatch(/^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
    expect(readdirSync(lan)).toEqual(['passcode.hash']);
    const text = readFileSync(join(lan, 'passcode.hash'), 'utf-8');
    expect(text).toStartWith('$argon2id$');
    expect(text).not.toContain(passcode.replaceAll('-', ''));
    expect(await Bun.password.verify(passcode.replaceAll('-', ''), readPasscodeHash(lan)!)).toBe(true);
    if (process.platform !== 'win32') {
      expect(statSync(join(lan, 'passcode.hash')).mode & 0o777).toBe(0o600);
      expect(statSync(lan).mode & 0o777).toBe(0o700);
    }
  });
});
