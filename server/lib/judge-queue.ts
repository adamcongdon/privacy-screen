/**
 * Background judge runs, one at a time.
 *
 * A large local model needs tens of seconds per run, and three sources feed it:
 * the web page's live preview and sent text, uploads, and the Claude Code hook.
 * Started all at once they pile up on the model until every run times out, so
 * they wait here:
 *
 *   - What someone at the web page is waiting for goes first, the hook last.
 *   - Only a page's newest preview matters: a newer one drops the older one,
 *     stopping it if it is already running. Text that was sent is always judged.
 *   - Hook runs come in faster than a slow model can take them, so only the
 *     newest MAX_WAITING_HOOK_RUNS wait.
 */

export type JudgePriority = 'page' | 'upload' | 'hook';

export interface JudgeJob {
  /** Same text, same id. A text already waiting or running is not queued twice. */
  id: string;
  priority: JudgePriority;
  /** A newer job with the same key drops this one. null = always runs. */
  replaceKey: string | null;
  /** Resolves true when the text was fully judged. */
  run: (signal: AbortSignal) => Promise<boolean>;
}

const ORDER: Record<JudgePriority, number> = { page: 0, upload: 1, hook: 2 };
export const MAX_WAITING_HOOK_RUNS = 20;
const REMEMBERED_RUNS = 100;

let waiting: JudgeJob[] = [];
let running: { job: JudgeJob; abort: AbortController } | null = null;
/** Ids of texts fully judged lately, oldest first. */
let judged: string[] = [];
let lastRunFailed = false;

/** Runs in progress or waiting that the web page asked for. The UI polls this until it reaches 0. */
export function getActiveJudgeRequests(): number {
  return [...(running ? [running.job] : []), ...waiting].filter((j) => j.priority !== 'hook').length;
}

/** Did the newest finished run for the web page end without judging its text? */
export function lastJudgeRunFailed(): boolean {
  return lastRunFailed;
}

export function enqueueJudgeRun(job: JudgeJob): void {
  if (job.replaceKey !== null) {
    waiting = waiting.filter((j) => j.replaceKey !== job.replaceKey || j.id === job.id);
    if (running?.job.replaceKey === job.replaceKey && running.job.id !== job.id) running.abort.abort();
  }
  const live = running && !running.abort.signal.aborted ? [running.job] : [];
  const same = [...live, ...waiting].find((j) => j.id === job.id);
  if (same) {
    // Sent text that is still queued as a preview must not be dropped any more.
    if (job.replaceKey === null) same.replaceKey = null;
    if (ORDER[job.priority] < ORDER[same.priority]) same.priority = job.priority;
    return;
  }
  waiting.push(job);
  const hookRuns = waiting.filter((j) => j.priority === 'hook');
  if (hookRuns.length > MAX_WAITING_HOOK_RUNS) waiting.splice(waiting.indexOf(hookRuns[0]!), 1);
  if (!running) void drain();
}

export function wasJudgedLately(id: string): boolean {
  return judged.includes(id);
}

/** Drop everything waiting and stop the run in progress. For switching the judge off. */
export function clearJudgeQueue(): void {
  waiting = [];
  judged = [];
  lastRunFailed = false;
  running?.abort.abort();
}

function takeNext(): JudgeJob | undefined {
  const next = waiting.reduce<JudgeJob | undefined>(
    (best, j) => (best && ORDER[best.priority] <= ORDER[j.priority] ? best : j),
    undefined,
  );
  if (next) waiting.splice(waiting.indexOf(next), 1);
  return next;
}

async function drain(): Promise<void> {
  for (let job = takeNext(); job; job = takeNext()) {
    const abort = new AbortController();
    running = { job, abort };
    let done = false;
    try {
      done = await job.run(abort.signal);
    } catch (err) {
      process.stderr.write(
        `[privacy-screen] judge.failed: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
    running = null;
    if (done) judged = [...judged.filter((id) => id !== job.id), job.id].slice(-REMEMBERED_RUNS);
    if (!abort.signal.aborted && job.priority !== 'hook') lastRunFailed = !done;
  }
}
