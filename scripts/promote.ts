#!/usr/bin/env bun
/**
 * Promote a tested beta to production: fast-forward `main` to the commit of a
 * beta tag, which makes release.yml cut the stable release.
 *
 * Runs on the owner's machine with the owner's own git credentials. Only a repo
 * admin may push to `main` (the "Protect main" ruleset), and a push the owner
 * makes starts release.yml normally, so no personal access token is stored in
 * the repo. This replaces the old promote-to-production workflow.
 *
 * Usage:
 *   bun scripts/promote.ts                # newest v*-beta.* tag, dry run
 *   bun scripts/promote.ts v1.2.0-beta.4  # that tag, dry run
 *   bun scripts/promote.ts --push [tag]   # really fast-forward main
 *
 * Guards (each refuses with a reason):
 *   - the tag exists and has a published GitHub release (it went through release.yml)
 *   - the tag's commit is on origin/beta
 *   - origin/main is an ancestor of it (a fast-forward; main-only work is never dropped)
 */

function run(cmd: string[], opts: { allowFail?: boolean } = {}): { ok: boolean; out: string } {
  const p = Bun.spawnSync(cmd, { stdout: 'pipe', stderr: 'pipe' });
  const out = (p.stdout.toString() + p.stderr.toString()).trim();
  if (!p.success && !opts.allowFail) {
    console.error(`✗ ${cmd.join(' ')}\n${out}`);
    process.exit(1);
  }
  return { ok: p.success, out };
}

function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

export function newestBetaTag(tags: string[]): string {
  const beta = tags.filter((t) => /^v\d+\.\d+\.\d+-beta\.\d+$/.test(t));
  const key = (t: string) => {
    const m = t.match(/^v(\d+)\.(\d+)\.(\d+)-beta\.(\d+)$/)!;
    return m.slice(1).map(Number);
  };
  beta.sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
  return beta.at(-1) ?? '';
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const push = args.includes('--push');
  let tag = args.find((a) => !a.startsWith('--')) ?? '';

  run(['git', 'fetch', '--tags', '--force', '--quiet', 'origin']);
  run(['git', 'fetch', '--quiet', 'origin', 'beta', 'main']);

  if (!tag) tag = newestBetaTag(run(['git', 'tag', '-l', 'v*-beta.*']).out.split('\n').filter(Boolean));
  if (!tag) fail('No beta tag found to promote.');
  const sha = run(['git', 'rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`], { allowFail: true });
  if (!sha.ok) fail(`Tag ${tag} does not exist.`);
  const commit = sha.out;
  console.log(`Promoting ${tag} (${commit})`);

  if (!run(['gh', 'release', 'view', tag], { allowFail: true }).ok) {
    fail(`${tag} has no GitHub release. Only promote a beta that went through release.yml.`);
  }
  if (!run(['git', 'merge-base', '--is-ancestor', commit, 'origin/beta'], { allowFail: true }).ok) {
    fail(`${commit} is not on origin/beta.`);
  }
  if (!run(['git', 'merge-base', '--is-ancestor', 'origin/main', commit], { allowFail: true }).ok) {
    const drift = run(['git', 'log', '--oneline', `${commit}..origin/main`], { allowFail: true }).out;
    fail(`main has commits the beta commit lacks. Bring them onto beta first.\n${drift}`);
  }
  console.log('✓ Guards pass: a clean fast-forward of main.');

  if (!push) {
    console.log(`Dry run. To promote for real: bun scripts/promote.ts --push ${tag}`);
    process.exit(0);
  }
  run(['git', 'push', 'origin', `${commit}:refs/heads/main`]);
  console.log(`✓ main → ${commit}. release.yml is now cutting the stable release.`);
}
