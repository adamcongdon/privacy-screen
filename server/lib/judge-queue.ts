/**
 * Background judge runs, one at a time.
 *
 * The live preview starts a judge run on every pause in typing. A large local
 * model needs tens of seconds per run, so without a queue those runs stack up
 * on the model until they all time out. Runs wait their turn here, and a
 * waiting run that shares a `replaceKey` with a newer one is dropped: only the
 * newest preview is worth judging. Uploads carry no key and always run.
 */

interface Job {
  replaceKey: string | null;
  run: () => Promise<void>;
}

let waiting: Job[] = [];
let running = false;

/** Runs in progress plus runs waiting. The UI polls this until it reaches 0. */
export function getActiveJudgeRequests(): number {
  return waiting.length + (running ? 1 : 0);
}

export function enqueueJudgeRun(run: () => Promise<void>, replaceKey: string | null = null): void {
  if (replaceKey !== null) waiting = waiting.filter((j) => j.replaceKey !== replaceKey);
  waiting.push({ replaceKey, run });
  if (!running) void drain();
}

async function drain(): Promise<void> {
  running = true;
  try {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      try {
        await job.run();
      } catch (err) {
        process.stderr.write(
          `[privacy-screen] judge.failed: ${err instanceof Error ? err.message : String(err)}\n`,
        );
      }
    }
  } finally {
    running = false;
  }
}
