/** Background judge runs go one at a time; stale previews are dropped (ISA ISC-43). */
import { expect, test } from 'bun:test';
import { enqueueJudgeRun, getActiveJudgeRequests } from '../server/lib/judge-queue';

test('one at a time, newest preview wins, uploads always run', async () => {
  const ran: string[] = [];
  let live = 0;
  let peak = 0;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const job = (name: string) => async () => {
    peak = Math.max(peak, ++live);
    ran.push(name);
    if (name === 'preview-1') await held;
    live--;
    if (name === 'upload-a') throw new Error('one failed run must not stop the rest');
  };
  enqueueJudgeRun(job('preview-1'), 'p');
  enqueueJudgeRun(job('preview-2'), 'p');
  enqueueJudgeRun(job('upload-a'));
  enqueueJudgeRun(job('upload-b'));
  enqueueJudgeRun(job('preview-3'), 'p');
  enqueueJudgeRun(job('other-device'), 'q');
  expect(getActiveJudgeRequests()).toBe(5);
  release();
  while (getActiveJudgeRequests() > 0) await Bun.sleep(1);
  expect(ran).toEqual(['preview-1', 'upload-a', 'upload-b', 'preview-3', 'other-device']);
  expect(peak).toBe(1);
});
