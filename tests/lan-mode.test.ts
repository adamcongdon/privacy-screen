/**
 * LAN mode end to end: the real server, its real certificate and sockets
 * (ISA ISC-3, ISC-46 to ISC-49, ISC-55).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../server/server.ts', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'ps-lanmode-'));
const bin = join(root, 'bin');
const procs: Array<ReturnType<typeof Bun.spawn>> = [];

function freePort(): number {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const { port } = probe;
  probe.stop(true);
  return port!;
}

function env(name: string, extra: Record<string, string> = {}): Record<string, string> {
  const config = join(root, `${name}.yaml`);
  writeFileSync(config, `mode: enforce\ndb_path: ${JSON.stringify(join(root, `${name}.db`))}\n`);
  return {
    ...(process.env as Record<string, string>),
    HOME: root,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    PRIVACY_SCREEN_CONFIG: config,
    PRIVACY_SCREEN_SKIP_CLAUDE_CHECK: '1',
    PRIVACY_SCREEN_LAN_DIR: join(root, name),
    ...extra,
  };
}
const run = (args: string[], e: Record<string, string>) => {
  const p = Bun.spawn([process.execPath, SERVER, ...args], { env: e, stdout: 'pipe', stderr: 'pipe' });
  procs.push(p);
  return p;
};
async function up(port: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false)) return;
    await Bun.sleep(50);
  }
  throw new Error('server did not start');
}
/** A client that accepts the self-signed certificate, as a person does once in the browser. */
const lanFetch = (url: string, init: RequestInit = {}) =>
  fetch(url, { redirect: 'manual', ...init, tls: { rejectUnauthorized: false } } as RequestInit);

beforeAll(() => {
  // Stands in for the `claude` CLI: silent for 12 s, then answers.
  mkdirSync(bin, { recursive: true });
  const script = join(bin, 'claude');
  writeFileSync(script, `#!/bin/sh
cat > /dev/null
sleep 12
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"late answer"}]}}'
echo '{"type":"result","is_error":false,"usage":{}}'
`);
  chmodSync(script, 0o755);
});
afterAll(async () => {
  for (const p of procs) p.kill();
  await Promise.all(procs.map((p) => p.exited));
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('LAN mode', () => {
  test('PRIVACY_SCREEN_BIND_ANY stops startup and points at LAN mode', async () => {
    const p = run([], env('bindany', { PRIVACY_SCREEN_BIND_ANY: '1', PRIVACY_SCREEN_PORT: String(freePort()) }));
    expect(await p.exited).not.toBe(0);
    expect(await new Response(p.stderr).text()).toContain('PRIVACY_SCREEN_LAN=1');
  }, 15_000);

  test('LAN mode without a passcode stops startup and says how to set one', async () => {
    const p = run([], env('nopass', { PRIVACY_SCREEN_LAN: '1', PRIVACY_SCREEN_PORT: String(freePort()) }));
    expect(await p.exited).not.toBe(0);
    expect(await new Response(p.stderr).text()).toContain('--lan-passcode');
  }, 15_000);

  test('without the flag, the LAN port stays closed', async () => {
    const [port, lanPort] = [freePort(), freePort()];
    run([], env('off', { PRIVACY_SCREEN_PORT: String(port), PRIVACY_SCREEN_LAN_PORT: String(lanPort) }));
    await up(port);
    expect(await lanFetch(`https://127.0.0.1:${lanPort}/`).then(() => 'open', () => 'closed')).toBe('closed');
  }, 20_000);

  test('HTTPS only, sign-in first, then the app, and slow answers survive', async () => {
    const [port, lanPort] = [freePort(), freePort()];
    const e = env('on', { PRIVACY_SCREEN_LAN: '1', PRIVACY_SCREEN_PORT: String(port), PRIVACY_SCREEN_LAN_PORT: String(lanPort) });
    const out = await new Response(run(['--lan-passcode'], e).stdout).text();
    const passcode = /passcode: (\S+)/.exec(out)![1]!;
    run([], e);
    await up(port);
    const base = `https://127.0.0.1:${lanPort}`;

    const plain = await fetch(`http://127.0.0.1:${lanPort}/api/health`).then((r) => r.text(), () => '');
    expect(plain).not.toContain('version');
    expect((await lanFetch(`${base}/api/vocab`)).status).toBe(401);
    // Bun's development mode answers this one itself, before the gate.
    expect((await lanFetch(`${base}/bun:info`)).status).toBe(401);
    const odd = await (await lanFetch(`${base}/`, { headers: { host: '1.2.3.4:99999' } })).text();
    expect(odd.length).toBeLessThan(500);
    expect(odd).not.toContain('lan-gate');
    expect(await (await lanFetch(base)).text()).toContain('name="passcode"');

    const signedIn = await lanFetch(`${base}/lan/sign-in`, {
      method: 'POST', headers: { origin: base }, body: new URLSearchParams({ passcode }),
    });
    expect(signedIn.status).toBe(303);
    const headers = {
      cookie: signedIn.headers.get('set-cookie')!.split(';')[0]!, origin: base, 'content-type': 'application/json',
    };
    const scrub = await lanFetch(`${base}/api/scrub`, {
      method: 'POST', headers, body: JSON.stringify({ text: 'mail pat@customer.test from 10.4.5.6' }),
    });
    expect(((await scrub.json()) as { scrubbed: string }).scrubbed).toMatch(/\{EMAIL.*\{IP/);
    expect((await lanFetch(`${base}/api/update/apply`, { method: 'POST', headers })).status).toBe(403);

    const answer = await lanFetch(`${base}/api/send`, {
      method: 'POST', headers, body: JSON.stringify({ messages: [{ role: 'user', content: 'hello there' }] }),
    });
    expect(await answer.text()).toContain('late answer');
  }, 40_000);
});
