/** The "judge is analyzing" indicator (ISA ISC-45). */
import { expect, test } from 'bun:test';
import { createJudgePoller, JUDGE_POLL_MS, MAX_FAILED_POLLS } from '../web/src/lib/judgePoller';

function harness(status: () => Promise<{ activeRequests: number }>) {
  const log: string[] = [];
  let tick: (() => void) | null = null;
  const start = createJudgePoller({
    status,
    onStatus: () => {},
    onFinished: () => log.push('finished'),
    onServerGone: () => log.push('gone'),
    every: (fn) => { tick = fn; return () => { tick = null; }; },
  });
  const step = async () => { tick?.(); await Bun.sleep(0); };
  return { log, start, step, running: () => tick !== null };
}

test('keeps watching past 60 s while the judge is busy, then finishes', async () => {
  let active = 1;
  const h = harness(async () => ({ activeRequests: active }));
  h.start();
  for (let i = 0; i < 90_000 / JUDGE_POLL_MS; i++) await h.step();
  expect(h.running()).toBe(true);
  expect(h.log).toEqual([]);
  active = 0;
  await h.step();
  expect(h.log).toEqual(['finished']);
  expect(h.running()).toBe(false);
});

test('gives up when the server stops answering, and can start again', async () => {
  const h = harness(async () => { throw new Error('down'); });
  h.start();
  for (let i = 0; i < MAX_FAILED_POLLS; i++) await h.step();
  expect(h.log).toEqual(['gone']);
  h.start();
  expect(h.running()).toBe(true);
});
