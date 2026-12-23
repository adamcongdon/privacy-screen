/**
 * Keep requests to this machine off any HTTP proxy. With HTTP_PROXY set and no
 * matching NO_PROXY, `fetch('http://127.0.0.1…')` goes to the proxy, so judge
 * text and token maps would leave the machine despite the loopback checks.
 * Call once at startup.
 */
export function keepLoopbackOffProxy(env: Record<string, string | undefined> = process.env): void {
  const current = [env.NO_PROXY, env.no_proxy].filter(Boolean).join(',');
  const value = [...new Set([...current.split(',').map((s) => s.trim()).filter(Boolean), '127.0.0.1', 'localhost', '::1'])].join(',');
  env.NO_PROXY = value;
  env.no_proxy = value;
}
