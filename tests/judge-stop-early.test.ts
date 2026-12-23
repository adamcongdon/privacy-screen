/** A long text must not hold the model for hours (ISA ISC-57). */
import { expect, test } from 'bun:test';
import { runJudge } from '../src/judge/judge';
import { ScrubMap } from '../src/scrub-map';
import type { LlmClient } from '../src/judge/llm-client';

const LONG = 'A plain sentence about nothing. '.repeat(1500);
const run = (client: LlmClient, signal?: AbortSignal) =>
  runJudge(LONG, new ScrubMap(), { client, timeoutMs: 1, maxTokens: 1, maxSpans: 50, minConfidence: 0.6, signal });

test('gives up after two failed chunks in a row', async () => {
  let calls = 0;
  const r = await run({ complete: async () => { calls++; throw new Error('timeout'); } });
  expect(calls).toBe(2);
  expect(r.errorReason).toContain('timeout');
});

test('one failed chunk does not end the run', async () => {
  let calls = 0;
  const r = await run({ complete: async () => { if (++calls % 2) throw new Error('blip'); return '{"suspicious_spans":[]}'; } });
  expect(calls).toBe(r.chunksTotal);
});

test('stops at once when aborted', async () => {
  const abort = new AbortController();
  let calls = 0;
  const r = await run({ complete: async () => { calls++; abort.abort(); return '{"suspicious_spans":[]}'; } }, abort.signal);
  expect(calls).toBe(1);
  expect(r.errorReason).toBe('aborted');
});
