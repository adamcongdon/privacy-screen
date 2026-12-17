/**
 * Spawn a process with all of its stdin given up front, and collect its output.
 *
 * Why (life-tasks #1537): the hook tests used to `proc.stdin.write()` then
 * `await proc.stdin.end()` and read stdout to EOF before stderr. On GitHub's
 * Linux runners a random hook test hung until bun's 5 s test timeout. Passing
 * stdin as a Blob hands the child its whole input plus EOF in one step,
 * reading stdout and stderr together removes any pipe-buffer deadlock, and the
 * deadline turns a hang into an error that says where it stuck.
 */
export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function spawnWithInput(
  argv: string[],
  input: string,
  env: Record<string, string | undefined>,
  timeoutMs = 4000,
): Promise<SpawnResult> {
  const started = Date.now();
  const proc = Bun.spawn(argv, {
    stdin: new Blob([input]),
    stdout: 'pipe',
    stderr: 'pipe',
    env,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill('SIGKILL');
  }, timeoutMs);
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (timedOut) {
      throw new Error(
        `${argv.join(' ')} did not exit within ${timeoutMs} ms ` +
          `(input ${input.length} B; stdout ${stdout.length} B; stderr: ${stderr.slice(0, 400) || '(empty)'})`,
      );
    }
    const ms = Date.now() - started;
    if (ms > 1500) process.stderr.write(`[spawnWithInput] slow spawn: ${ms} ms for ${argv.join(' ')}\n`);
    return { exitCode, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
}
