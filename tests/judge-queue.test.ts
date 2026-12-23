/** Background judge runs go one at a time; stale previews are dropped (ISA ISC-43, ISC-56, ISC-57). */
import { afterEach, expect, test } from 'bun:test';
import {
  clearJudgeQueue, enqueueJudgeRun, getActiveJudgeRequests, lastJudgeRunFailed, MAX_WAITING_HOOK_RUNS, wasJudgedLately,
  type JudgePriority,
} from '../server/lib/judge-queue';

let ran: string[] = [];
let live = 0;
let peak = 0;
let release: () => void = () => {};

/** 'slow' jobs run until released or aborted. */
function add(id: string, priority: JudgePriority = 'page', replaceKey: string | null = null, slow = false, result = true): void {
  enqueueJudgeRun({
    id, priority, replaceKey,
    run: async (signal) => {
      peak = Math.max(peak, ++live);
      ran.push(id);
      if (slow) {
        await new Promise<void>((resolve) => {
          release = resolve;
          signal.addEventListener('abort', () => resolve());
        });
      }
      live--;
      if (id === 'throws') throw new Error('one failed run must not stop the rest');
      return result && !signal.aborted;
    },
  });
}
const settle = async () => { for (let i = 0; i < 100; i++) await Bun.sleep(0); };

afterEach(async () => {
  clearJudgeQueue();
  await settle();
  ran = [];
  peak = 0;
});

test('one at a time; the page goes before uploads, uploads before the hook', async () => {
  add('first', 'upload', null, true);
  add('hook', 'hook');
  add('upload', 'upload');
  add('throws', 'upload');
  add('page', 'page', 'p');
  expect(getActiveJudgeRequests()).toBe(4); // the hook's run is not the page's business
  release();
  await settle();
  expect(ran).toEqual(['first', 'page', 'upload', 'throws', 'hook']);
  expect(peak).toBe(1);
  expect(getActiveJudgeRequests()).toBe(0);
});

test('a newer preview stops the one running, and only its own', async () => {
  add('draft 1', 'page', 'device-a', true);
  add('other device', 'page', 'device-b');
  add('draft 2', 'page', 'device-a');
  add('draft 3', 'page', 'device-a');
  await settle();
  expect(ran).toEqual(['draft 1', 'other device', 'draft 3']);
  expect(wasJudgedLately('draft 1')).toBe(false);
  expect(wasJudgedLately('draft 3')).toBe(true);
});

test('sent text is judged even when the next draft follows at once', async () => {
  add('draft', 'page', 'p', true);
  add('final', 'page', 'p');
  add('final', 'page', null); // Send
  add('next message', 'page', 'p');
  await settle();
  expect(ran).toEqual(['draft', 'final', 'next message']);
});

test('going back to an earlier draft judges it again after its run was stopped', async () => {
  add('a', 'page', 'p', true);
  add('b', 'page', 'p');
  add('a', 'page', 'p');
  await settle();
  expect(ran).toEqual(['a', 'a']);
});

test('hook runs that a slow model cannot keep up with are dropped, oldest first', async () => {
  add('busy', 'upload', null, true);
  for (let i = 1; i <= MAX_WAITING_HOOK_RUNS + 5; i++) add(`hook ${i}`, 'hook');
  release();
  await settle();
  expect(ran).toHaveLength(1 + MAX_WAITING_HOOK_RUNS);
  expect(ran[1]).toBe('hook 6');
});

test('switching the judge off stops the run in progress and drops the rest', async () => {
  add('a', 'upload', null, true);
  add('b', 'upload');
  clearJudgeQueue();
  await settle();
  expect(ran).toEqual(['a']);
  expect(getActiveJudgeRequests()).toBe(0);
});

test('reports when the newest run could not judge its text', async () => {
  add('fails', 'page', 'p', false, false);
  await settle();
  expect(lastJudgeRunFailed()).toBe(true);
  add('works', 'page', 'p');
  await settle();
  expect(lastJudgeRunFailed()).toBe(false);
});
