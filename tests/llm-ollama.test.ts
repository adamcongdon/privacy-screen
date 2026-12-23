/** Ollama as a judge runtime (ISA ISC-40, ISC-41). */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadConfig, type LlmValidateConfig } from '../src/config';
import { checkOllamaModel, isOllamaCloudTag } from '../src/judge/ollama';
import { configureLlmProcess, getLlmClient, getLlmProcessState } from '../server/lib/llm-process';

const cfg = (o: Partial<LlmValidateConfig> = {}): LlmValidateConfig => ({
  enabled: true, model_path: null, runtime: 'ollama', model: 'glimmer:30b',
  endpoint: null, max_tokens: 1024, timeout_ms: 1000, min_confidence: 0.6, ...o,
});

type Call = { url: string; body: Record<string, unknown> };
function fakeOllama(show: unknown, showStatus = 200): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];
  const impl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return String(url).endsWith('/api/show')
      ? Response.json(show, { status: showStatus })
      : Response.json({ choices: [{ message: { content: '{"suspicious_spans":[]}' } }] });
  };
  return { calls, fetch: impl as unknown as typeof fetch };
}

afterEach(() => configureLlmProcess());

describe('ollama judge runtime', () => {
  test('runs on the named model with no GGUF path and no subprocess', async () => {
    const o = fakeOllama({ capabilities: ['completion'] });
    configureLlmProcess({ fetchImpl: o.fetch, spawn: () => { throw new Error('must not spawn'); } });
    const client = await getLlmClient(cfg());
    await client!.complete({ system: 's', user: 'u', maxTokens: 9, timeoutMs: 1000 });
    const chat = o.calls.at(-1)!;
    expect(chat.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(chat.body.model).toBe('glimmer:30b');
    expect(chat.body.reasoning_effort).toBe('low');
    expect((chat.body.response_format as { type: string }).type).toBe('json_schema');
  });

  test('a changed model name takes effect on the next call', async () => {
    const o = fakeOllama({});
    configureLlmProcess({ fetchImpl: o.fetch });
    await getLlmClient(cfg());
    const client = await getLlmClient(cfg({ model: 'other:7b' }));
    await client!.complete({ system: 's', user: 'u', maxTokens: 9, timeoutMs: 1000 });
    expect(o.calls.at(-1)!.body.model).toBe('other:7b');
  });

  test('a missing model fails, then recovers once it is installed', async () => {
    configureLlmProcess({ fetchImpl: fakeOllama({ error: 'not found' }, 404).fetch });
    expect(await getLlmClient(cfg())).toBeNull();
    expect(getLlmProcessState()).toEqual({ kind: 'failed', reason: 'model_not_installed' });
  });

  test.each(['gpt-oss:120b-cloud', 'kimi-k2.5:cloud', 'x:CLOUD'])('refuses cloud tag %s without a request', async (model) => {
    const o = fakeOllama({});
    configureLlmProcess({ fetchImpl: o.fetch });
    expect(isOllamaCloudTag(model)).toBe(true);
    expect(await getLlmClient(cfg({ model }))).toBeNull();
    expect(o.calls).toHaveLength(0);
  });

  test('refuses a cloud model copied to a local-looking name, sending no text', async () => {
    const o = fakeOllama({ remote_host: 'https://ollama.com:443', remote_model: 'gpt-oss:120b' });
    configureLlmProcess({ fetchImpl: o.fetch });
    expect(await getLlmClient(cfg({ model: 'innocent:latest' }))).toBeNull();
    expect(o.calls.map((c) => c.url)).toEqual(['http://127.0.0.1:11434/api/show']);
  });

  test('refuses an Ollama that is not on this machine', async () => {
    const o = fakeOllama({});
    expect(await checkOllamaModel('http://192.168.1.9:11434', 'm', o.fetch)).toEqual({ ok: false, reason: 'endpoint_not_loopback' });
    expect(o.calls).toHaveLength(0);
  });

  test('config: ollama gets budgets a large model needs, and explicit values win', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-ollama-'));
    try {
      const path = join(dir, 'c.yaml');
      writeFileSync(path, 'llm_validate:\n  runtime: ollama\n  model: glimmer:30b\n  max_tokens: 700\n');
      expect(loadConfig(path).llm_validate).toMatchObject({
        runtime: 'ollama', model: 'glimmer:30b', endpoint: 'http://127.0.0.1:11434', timeout_ms: 120_000, max_tokens: 700,
      });
      // Switching the shipped example over to Ollama must not keep llama-server's limits.
      const example = readFileSync(new URL('../privacy-config.example.yaml', import.meta.url), 'utf-8');
      writeFileSync(path, example.replace('runtime: llama-server', 'runtime: ollama'));
      expect(loadConfig(path).llm_validate).toMatchObject({ runtime: 'ollama', timeout_ms: 120_000, max_tokens: 2048 });
      writeFileSync(path, example);
      expect(loadConfig(path).llm_validate).toMatchObject({ timeout_ms: 2500, max_tokens: 256 });
      writeFileSync(path, 'llm_validate:\n  enabled: true\n');
      expect(loadConfig(path).llm_validate).toMatchObject({ runtime: 'llama-server', endpoint: null, timeout_ms: 2500, max_tokens: 256 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
