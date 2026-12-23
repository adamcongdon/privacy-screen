/**
 * Watches background judge runs until none are left.
 *
 * A large local model can take minutes on a long document, so there is no time
 * limit while the server keeps answering. Only a server that stops answering
 * ends the watch early; otherwise the "analyzing" indicator would stick.
 */

export const JUDGE_POLL_MS = 2000;
/** 30 s without an answer means the server is gone. */
export const MAX_FAILED_POLLS = 15;

export interface JudgePollerDeps<S extends { activeRequests: number }> {
  status: () => Promise<S>;
  onStatus: (status: S) => void;
  onFinished: (status: S) => void;
  onServerGone: () => void;
  every?: (fn: () => void, ms: number) => () => void;
}

const realInterval = (fn: () => void, ms: number): (() => void) => {
  const id = setInterval(fn, ms);
  return () => clearInterval(id);
};

/** Returns `start`; calling it while a watch is running does nothing. */
export function createJudgePoller<S extends { activeRequests: number }>(
  deps: JudgePollerDeps<S>,
): () => void {
  const every = deps.every ?? realInterval;
  let stop: (() => void) | null = null;

  return () => {
    if (stop) return;
    let failed = 0;
    let inFlight = false;
    const end = (then: () => void): void => {
      stop?.();
      stop = null;
      then();
    };
    stop = every(() => {
      if (inFlight) return;
      inFlight = true;
      void deps
        .status()
        .then(
          (status) => {
            failed = 0;
            deps.onStatus(status);
            if (status.activeRequests === 0) end(() => deps.onFinished(status));
          },
          () => {
            failed++;
            if (failed >= MAX_FAILED_POLLS) end(deps.onServerGone);
          },
        )
        .finally(() => {
          inFlight = false;
        });
    }, JUDGE_POLL_MS);
  };
}
