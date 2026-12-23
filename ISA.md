---
project: privacy-screen
task: "Project ISA — privacy-screen"
phase: climbing
progress: 20/62
started: 2026-10-05T00:00:00-04:00
updated: 2026-12-23T09:40:00-05:00
---

# privacy-screen

<!-- Seed-generated draft (2026-10-05) from README, FEATURE_MAP, CHANGELOG, tests/, workflows, and the last 30 commits. Review required before this is authoritative. -->

## Problem

People paste customer names, IPs, hostnames, credentials, and other PII into cloud AI tools because there is no gate between the prompt and the provider. Existing filters run in the cloud (so the data has already left) or are ML-only and opaque. There is no local, auditable layer that tokenizes sensitive values before anything leaves the machine and works across pasted text, spreadsheets, PDFs, and Claude Code sessions.

## Vision

**Who it's for:** first, technical pre- and post-sales engineers (built for the author and SEs/CS at Veeam) who handle customer logs, configs, and reports and want AI help without leaking customer data. Beyond that, anyone who wants to anonymize a document before sending it to AI.

**The moment:** an SE drops in a customer log bundle or health-check report and gets two things at once. First, they *know* nothing leaked: they can see exactly what will leave the machine, with every sensitive value already a token, before they hit send. Second, the answer that comes back is as useful as if they had sent the raw document. They aren't trading usefulness for privacy.

## Out of Scope

- Blanket anonymization guarantees. This is a high-floor first layer, not a ceiling; it will miss novel name formats and anything not enumerated.
- Cloud-side or hosted scrubbing. Nothing is scrubbed off-machine.
- Telemetry of any kind.
- OCR of scanned or image-only PDFs (they error explicitly instead).
- The family privacy browser extension (Family Photo Guardian). It is a sibling effort with its own plan in `Plans/FAMILY_PHOTO_GUARDIAN.md`, not part of this product's done condition.

## Principles

- **Nothing raw ever leaves the machine.** Every byte that goes to a provider has been scrubbed on-device first. When usability and this rule conflict, the rule wins and usability gets solved another way. A miss is a bug, never a tradeoff. In opt-in LAN mode "the machine" is the owner's own host plus the browser they signed in with, and the link between the two is encrypted.

## Constraints

- Runtime is Bun + TypeScript; server on Hono, UI on React + Vite + Tailwind.
- The plain-HTTP listener binds loopback only (`127.0.0.1:31338`). The one way onto a network is LAN mode (F9): off by default, HTTPS only, behind a passcode.
- Credentials always BLOCK; they are never tokenized and sent.
- Raw uploads never touch disk: staged in memory and dropped after the scrubbed copy is produced.
- The LLM judge is opt-in, local-only, refuses non-loopback endpoints, and can only add to the review queue. It never mutates scrub output.
- Auto-update is off by default (zero outbound network). When on, SHA-256 is verified before any binary swap and channel mismatches are rejected.
- Inference runs through the user's local `claude` CLI OAuth session; no API key is stored.
- Branch flow: `ac-build` → `beta` (auto beta prerelease) → `main` only via the guarded `scripts/promote.ts` (owner-run; no stored token). PRs to `main` must come from `beta` with owner approval.
- Workflow actions are pinned to full commit SHAs.
- Apache-2.0; `PRIVACY_CONFIG.yaml` and `*.db` are never committed.

## Goal

privacy-screen is a local-first PII gate that anyone can install with one double-click and trust: every supported input (text, xlsx/csv, PDF, Claude Code tool calls) is tokenized on-device before reaching an AI provider, credentials never leave, and the full test suite plus CI security gates stay green on every supported platform.

## Features

### F0 · Cross-cutting
Why: the trust promise. One leak or one unexplained network call breaks the product, whatever else works.

- [ ] ISC-1: `bun test tests/` passes with 0 failures on a checkout whose path contains a space (e.g. `/Volumes/My Drive/...`).
- [ ] ISC-2: `bun run lint` (tsc --noEmit) exits 0.
- [x] ISC-3: The plain-HTTP listener binds `127.0.0.1` only; `PRIVACY_SCREEN_BIND_ANY=1` stops startup with a message pointing at LAN mode.
- [ ] ISC-4: Every credential category in the README table produces BLOCK on `/api/scrub`, `/api/files` (text, xlsx, PDF), and the hook. Nothing is tokenized and passed through.
- [ ] ISC-5: Origin policy rejects cross-origin POSTs and DNS-rebinding Host headers.
- [ ] ISC-6: Anti: with `update_channel: off` and judge disabled, a full scrub + review session makes zero outbound connections apart from the user-initiated `/api/send`.
- [ ] ISC-7: Anti: no uploaded file's raw bytes are written to disk during upload, scrub, or export.
- [ ] ISC-8: CI on `beta` is green for ci, gitleaks, semgrep, CodeQL, and OSV-Scanner.

### F1 · Scrub engine
Why: deterministic, explainable detection is the floor everything else stands on.

- [ ] ISC-9: [SPLIT — see ISC-9.1, ISC-9.2]
- [ ] ISC-9.1: Every category in the README "What it covers" table has a passing positive-detection test.
- [ ] ISC-9.2: Every category in the README "What it covers" table has a passing negative (no false match) test.
- [ ] ISC-10: The same raw value maps to the same token across calls within one vocab DB.
- [ ] ISC-11: SSN detection never matches a bare 9-digit run without separators.
- [ ] ISC-12: Allowlisted values are never tokenized.

### F2 · App — paste, scrub, send
Why: the main path for anyone who isn't a Claude Code power user.

- [ ] ISC-13: A fresh packaged binary launched with `--open` serves the UI at `127.0.0.1:31338` and `GET /api/health` returns `{ ok, version }`.
- [x] ISC-56: Text the user sends is judged even when the next draft follows at once.
- [x] ISC-57: Switching the judge off stops the run in progress.
- [x] ISC-58: When only one of `cert.pem` and `key.pem` exists, startup stops with that file untouched.
- [x] ISC-59: When a LAN session ends, the text being written stays on the page. (browser check, 2026-12-23)
- [x] ISC-55: An answer whose first words take longer than 10 seconds still arrives.
- [ ] ISC-14: Pasted text with PII shows tokenized output in the UI before send, and the payload `/api/send` passes to `claude` contains no raw value from the scrub map.
- [ ] ISC-25: Antecedent: before send, the UI shows the exact outbound payload with every token visibly marked, so the user can confirm what leaves without reading the raw input.
- [ ] ISC-26: On a golden set of SE tasks (log triage, health-check summary, config review), answers from the scrubbed input are judged at least as useful as answers from the raw input on ≥90% of cases.

### F3 · Files — spreadsheets and PDFs
Why: real customer data shows up as attachments, not just prose.

- [ ] ISC-15: [SPLIT — see ISC-15.1, ISC-15.2]
- [ ] ISC-15.1: An xlsx column policy chosen at commit is written to `PRIVACY_CONFIG.yaml` as an `xlsx.columnRules` entry.
- [ ] ISC-15.2: A later upload with a matching header (case-insensitive) auto-resolves to the saved policy.
- [ ] ISC-16: Every `Skip` pass-through writes a `redaction_log` entry.
- [ ] ISC-31: A `Skip` column is scanned with the full free-text scrubber before commit; any detected credential blocks the file, and any detected PII lists the hits for the user to confirm before the column can pass raw.
- [ ] ISC-32: Anti: a remembered `Skip` rule never sends a column raw without that scan running on the current file.
- [ ] ISC-17: A scrubbed-PDF export contains no string from the original scrub map, and is rebuilt from scrubbed text rather than edited bytes.
- [ ] ISC-18: Scanned, corrupt, and password-protected PDFs each return a distinct explicit error.

### F4 · Claude Code hook
Why: the same engine guarding agent sessions, where the data flows without a human reviewing each send.

- [ ] ISC-19: The hook contract tests pass for UserPromptSubmit, PreToolUse, and PostToolUse (block / updatedInput / exit-code shapes).
- [ ] ISC-33: An observe-mode soak of 14 consecutive days on real Claude Code work logs fewer than 1 false positive per day on average (from `redaction_log`).
- [ ] ISC-34: Hook mode has zero misses on the PII golden test set.
- [ ] ISC-35: The README marks the hook as recommended only after the soak and golden set pass. (after: ISC-33, ISC-34)
- [ ] ISC-20: Edit/MultiEdit/NotebookEdit/Grep/Glob skipped fields round-trip byte-identical while still being credential-scanned.

### F5 · Optional LLM judge
Why: catches what regex misses without ever being trusted to rewrite output.

- [ ] ISC-36: The default judge model is non-Chinese-origin, Apache/MIT licensed, matches or beats Qwen2.5-1.5B recall on the judge golden set, and runs under ~2 GB RSS on an 8 GB Mac.
- [ ] ISC-37: [SPLIT — see ISC-37.1, ISC-37.2]
- [ ] ISC-37.1: The judge settings panel offers only the model tiers this machine's detected RAM and GPU/accelerator can run.
- [ ] ISC-37.2: Exactly one offered tier is marked recommended.
- [ ] ISC-38: Each higher tier beats the tier below it on judge golden-set recall; a tier that doesn't is not offered.
- [ ] ISC-39: Anti: no model is downloaded or swapped without the user clicking to install it.
- [ ] ISC-21: Hook stdout is byte-identical whether the judge succeeds, hangs past its abort, or refuses.
- [x] ISC-40: With `runtime: ollama` and a `model`, the judge runs on that already-installed Ollama model with no GGUF `model_path`.
- [x] ISC-41: Anti: an Ollama cloud model (a `:cloud` or `-cloud` tag) is never sent text, because Ollama forwards it off the machine.
- [x] ISC-42: The settings page names the Ollama judge model in use and offers no GGUF download for it. (browser capture of Settings, 2026-12-23)
- [x] ISC-43: Background judge runs execute one at a time, and a waiting live-preview run is replaced by a newer preview, so typing never piles up calls on a slow model.
- [x] ISC-44: The judge golden set passes on `muse-glimmer:30b-mlx`. (6/6 on Ollama 0.40, 2026-12-23)
- [x] ISC-45: The "judge is analyzing" indicator stays up until the judge finishes, past 60 seconds.

### F6 · Distribution and update
Why: a privacy tool nobody can install doesn't protect anybody.

- [ ] ISC-22: Each release publishes a Windows setup.exe, macOS arm64 + x64 DMGs, and a manifest whose SHA-256 values match the assets.
- [ ] ISC-23: Applying a downloaded update whose SHA-256 doesn't match the manifest is refused and leaves the running binary in place.

### F8 · Answer rehydration (Layer D)
Why: an answer that reads `{CUSTOMER}` and `{IP_2}` makes the user do the swap in their head. Swapping the real values back in locally is what makes the scrubbed answer as useful as a raw one.

- [ ] ISC-27: In the app, every token in the model's answer that exists in the local scrub map is shown with its original value, and the swap happens entirely on-device.
- [ ] ISC-28: The user can switch the answer between the real-value and tokenized views.
- [ ] ISC-29: Anti: a follow-up turn never sends rehydrated values to the provider; the next payload is re-scrubbed and contains no raw value from the scrub map.
- [ ] ISC-30: A token the model invented or mangled (not in the scrub map) is left visibly as-is, never guessed.

### F9 · LAN mode (opt-in)
Why: one strong machine with a good local model can serve the owner's other devices, without a tailnet and without handing the real-name dictionary to everyone on the network.

- [x] ISC-46: Without `PRIVACY_SCREEN_LAN=1` the server opens no socket beyond loopback.
- [x] ISC-47: The LAN listener speaks HTTPS only; plain HTTP to its port gets no app response.
- [x] ISC-48: With LAN mode on and no passcode set, startup stops with the command that sets one.
- [x] ISC-49: Without a signed-in session, a LAN request gets only the sign-in page or a 401, for every path.
- [x] ISC-50: Five wrong passcodes from one address within five minutes lock that address out of signing in.
- [x] ISC-51: The passcode is stored only as an argon2id hash, in a file only the owner can read.
- [x] ISC-52: A LAN request with an unknown host name in `Host`, or a write from another origin, is refused.
- [x] ISC-53: Anti: updating the app or downloading a judge model is never possible over the LAN.
- [ ] ISC-54: From another machine on the LAN, a browser signs in, scrubs a sample and streams an answer.

### F7 · Docs truth
Why: on a public repo the README is the product's promise. A dead link there reads as an abandoned project.

- [ ] ISC-24: Every repo-relative path the README links to exists (currently `Plans/INSTALLER.md` and `Plans/LLM_RESEARCH.md` do not).

## Not yet specified

- fog: Judge tiers. Which models fill each tier (e.g. ~1.5B / ~7B / ~14B+), and where do the RAM/GPU cutoffs sit? Graduates when candidates are benchmarked against the golden set.

## Test Strategy

| isc | type | check | threshold | tool | anchors_to |
|-----|------|-------|-----------|------|------------|
| ISC-1 | bash | `bun test tests/` from a checkout path with a space | 0 fail | bun | tests/ |
| ISC-2 | bash | `bun run lint` | exit 0 | tsc | tsconfig.json |
| ISC-3 | bun-test | start server with `PRIVACY_SCREEN_BIND_ANY=1` | non-zero exit, names LAN mode | `bun test tests/lan-mode.test.ts` | tests/lan-mode.test.ts |
| ISC-4 | bun-test | credential fixtures through scrub, files, hook | BLOCK on all | bun | tests/no-residual-pii.test.ts |
| ISC-5 | bun-test | origin-policy suite | pass | bun | tests/origin-policy.test.ts |
| ISC-6 | bash | scrub session under a network monitor (lsof / Little Snitch log) | 0 outbound | lsof | server/ |
| ISC-7 | bash | upload xlsx + PDF, `fs_usage`/find newer files in temp + data dirs | no raw bytes | fs_usage | server/routes |
| ISC-8 | bash | `gh run list --branch beta` latest per workflow | all success | gh | .github/workflows |
| ISC-9 | bun-test | patterns suite | pass | bun | tests/patterns.test.ts |
| ISC-10 | bun-test | vocab stability | pass | bun | tests/vocab.test.ts |
| ISC-11 | bun-test | SSN negative cases | pass | bun | tests/patterns.test.ts |
| ISC-12 | bun-test | allowlist case | pass | bun | tests/scrubber.test.ts |
| ISC-13 | screenshot | launch packaged binary, open UI | UI renders, health ok | Interceptor | dist/ |
| ISC-14 | bun-test | send payload vs scrub map | no raw value | bun | tests/send-system-prompt.test.ts |
| ISC-25 | screenshot | paste PII sample, open pre-send view | every token marked, no raw value | Interceptor | web/src |
| ISC-26 | eval | paired raw vs scrubbed answers, rubric judge | ≥90% at parity | Evals | tests/ |
| ISC-27 | bun-test | answer with known tokens → render | all mapped tokens show originals | bun | web/src |
| ISC-28 | screenshot | toggle view on a rehydrated answer | both views render | Interceptor | web/src |
| ISC-29 | bun-test | follow-up payload vs scrub map | no raw value | bun | server/routes |
| ISC-30 | bun-test | answer with unknown `{FOO_9}` | left verbatim | bun | web/src |
| ISC-31 | bun-test | Skip column seeded with IP + credential | PII listed, credential BLOCK | bun | tests/files-route-xlsx.test.ts |
| ISC-32 | bun-test | remembered Skip + PII in new file | scan runs, confirm required | bun | tests/files-route-xlsx.test.ts |
| ISC-33 | manual | 14-day `redaction_log` FP review | <1 FP/day avg | cli stats | hooks/ |
| ISC-34 | bun-test | golden PII set through hook | 0 misses | bun | tests/hook-contract.test.ts |
| ISC-35 | bash | grep README hook status vs ISC-33/34 state | consistent | bash | README.md |
| ISC-36 | eval | golden set recall + RSS + license check | ≥ Qwen recall, <2 GB | Evals | tests/judge-golden.test.ts |
| ISC-37 | bun-test | mocked 8/16/32 GB + GPU specs → offered tiers | matches tier table | bun | server/routes |
| ISC-38 | eval | golden recall per tier | strictly increasing | Evals | tests/judge-golden.test.ts |
| ISC-39 | bun-test | tier recommendation with no click | 0 downloads | bun | tests/install-judge.test.ts |
| ISC-15 | bun-test | columnRules persistence | pass | bun | tests/files-route-xlsx.test.ts |
| ISC-16 | bun-test | skip → redaction_log | pass | bun | tests/xlsx-scrubber.test.ts |
| ISC-17 | bun-test | exported PDF text vs scrub map | no raw value | bun | tests/files-route-pdf-render.test.ts |
| ISC-18 | bun-test | three bad-PDF fixtures | distinct errors | bun | tests/files-route-pdf.test.ts |
| ISC-19 | bun-test | hook contract suite | pass | bun | tests/hook-contract.test.ts |
| ISC-20 | bun-test | skipped-field round trip | byte-identical | bun | tests/hook-contract.test.ts |
| ISC-21 | bun-test | judge handoff suite | byte-identical stdout | bun | tests/hook-judge-handoff.test.ts |
| ISC-22 | bash | `gh release view` assets + sha256 compare to manifest | all match | gh | .github/workflows/release.yml |
| ISC-23 | bun-test | bad-sha apply | refused, binary unchanged | bun | tests/update-install-fetch.test.ts |
| ISC-40 | bun-test | ollama runtime, no model_path → client sends `model` | request carries model + JSON schema | `bun test tests/llm-ollama.test.ts` | tests/llm-ollama.test.ts |
| ISC-41 | bun-test | cloud tag through config and client | refused, 0 fetches | `bun test tests/llm-ollama.test.ts` | tests/llm-ollama.test.ts |
| ISC-42 | manual | settings page with ollama runtime | model named, no Install button | Interceptor | web/src/components/flow/SettingsPage.tsx |
| ISC-43 | bun-test | three previews and two uploads against a held client | 1 at a time; stale preview dropped; uploads kept | `bun test tests/judge-queue.test.ts` | tests/judge-queue.test.ts |
| ISC-44 | bash | six multilingual, address, credential and control cases | 6/6 | `LLM_TESTS=1 LLM_JUDGE_ENDPOINT=http://127.0.0.1:11434 LLM_JUDGE_MODEL=muse-glimmer:30b-mlx bun test tests/judge-golden.test.ts` | tests/judge-golden.test.ts |
| ISC-45 | bun-test | poller with activeRequests > 0 for 90 s, then a dead server | stays up, then clears | `bun test tests/judge-poller.test.ts` | tests/judge-poller.test.ts |
| ISC-46 | bun-test | start server without the flag, connect on a LAN address | refused | `bun test tests/lan-mode.test.ts` | tests/lan-mode.test.ts |
| ISC-47 | bun-test | plain HTTP to the LAN port | no app response | `bun test tests/lan-mode.test.ts` | tests/lan-mode.test.ts |
| ISC-48 | bun-test | LAN flag on, no passcode file | non-zero exit, message | `bun test tests/lan-mode.test.ts` | tests/lan-mode.test.ts |
| ISC-49 | bun-test | every app route and static path without a cookie | 401 or sign-in page, no app bytes | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-50 | bun-test | six sign-ins from one address | sixth is 429 even with the right passcode | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-51 | bun-test | stored file after set | argon2id hash, mode 0600, no passcode text | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-52 | bun-test | foreign Host and foreign Origin | 403 | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-53 | bun-test | signed-in POST to update and install routes | 403 | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-54 | manual | browser on a second machine against the hosted app | signed in, scrubbed, answered | Interceptor | server/lib/lan-gate.ts |
| ISC-56 | bun-test | draft running, final text queued, sent, next draft queued | sent text judged | `bun test tests/judge-queue.test.ts` | tests/judge-queue.test.ts |
| ISC-57 | bun-test | queue cleared with one run active | active run aborted | `bun test tests/judge-queue.test.ts` | tests/judge-queue.test.ts |
| ISC-58 | bun-test | LAN folder holding only `key.pem` | throws, file unchanged | `bun test tests/lan-gate.test.ts` | tests/lan-gate.test.ts |
| ISC-59 | manual | passcode changed while a draft is open in a browser | sign-in notice shown, draft intact | Interceptor | web/src/App.tsx |
| ISC-55 | bun-test | stand-in `claude` silent for 12 s, through `/api/send` | answer text received | `bun test tests/lan-mode.test.ts` | tests/lan-mode.test.ts |
| ISC-24 | bash | extract README relative links, `test -e` each | 0 missing | bash | README.md |

## Decisions

- 2026-10-05: Seed-generated draft. ISC-1..24 seeded from README, FEATURE_MAP, tests/, and workflows. Run the ISA Interview workflow on this file to fill Principles, refine Vision and Goal, and audit claims.
- 2026-10-05: Pre-seed probe run on a local checkout (branch `docs/verify-app` @ 7b61678): `bun run lint` clean; `bun test` 678 pass / 42 fail / 6 skip. All 42 failures are subprocess-spawn suites (hook contract, judge handoff, auto-approve, cli scrub, llm-process). Root cause: tests build paths from `new URL(...).pathname` without decoding, so a checkout path with a space arrives as `%20` (ENOENT). Running the hook and CLI directly works. This is a test-harness bug, not a product bug. That's why ISC-1 names a space in the path.
- 2026-10-05: refined: Layer D (answer rehydration) moved from Out of Scope into scope as F8, per the principal. Driver: the Vision's "answer as useful as raw" pillar. Confirmed no reversal code exists today.
- 2026-10-05: refined: xlsx `Skip` keeps raw pass-through but must clear a PII/credential scan with explicit user confirmation first (ISC-31, ISC-32). Reconciles Skip with the "nothing raw leaves" principle; principal chose warn-first over keep or drop.
- 2026-10-05: Family Photo Guardian stays a separate project with its own repo and ISA; never a privacy-screen feature (principal).
- 2026-10-05: Hook-recommendation bar set by principal: 14-day observe soak, <1 FP/day, 0 golden-set misses (ISC-33..35). Hook fog graduated.
- 2026-10-05: Judge bar set (ISC-36) and spec-scaled tiers added (ISC-37..39) per principal: better hardware gets bigger, more accurate judge models, always opt-in to download.
- 2026-10-05: refined: split bundled ISC-9, ISC-15, ISC-37 into .1/.2 children per Splitting Test (ISAGate advisory). Parents kept as tombstones for ID stability.
- 2026-10-05: ISC-1 fix opened as PR #226 (751 pass / 0 fail locally). ISC-1 stays open until #226 merges to `beta` and CI is green there.
- 2026-12-17: ISC-8 OSV leg: overrides semver ^7.8.6, ws ^8.23.0, unzipper ^0.12.5 (root) and semver, ws (relay). glob GHSA-c6wh ignored to 2027-03-17: glob 14 breaks archiver-utils, and archiver runs only in exceljs's streaming writer, which src/xlsx-scrubber.ts never uses. braces GHSA-vfj7 renewed: withdrawn upstream. Local osv-scanner: no issues. Suite unchanged at 696 pass / 42 fail, the same 42 as before the change (ISC-1, PR #226).
- 2026-12-17: Owner removed the automatic Claude Code Review workflow (`claude-code-review.yml`) from CI (PR #237). It was never part of ISC-8's required set and never a required status check. `claude.yml` and `claude-triage.yml` stay. The hook-contract tests sometimes time out at 5 s on CI runners, a flake that blocked the 12-17 beta release run; tracked separately, and it bears on ISC-8 and ISC-1.
- 2026-12-17: No personal access token in the release path (owner's call; PROMOTE_TOKEN was never set, so every beta release since 2026-11-20 failed at publish). Three changes: (1) release.yml publishes with GITHUB_TOKEN and starts readme-sync by workflow_dispatch, which GitHub always allows; (2) the beta manifest moves from an auto-merged PR into the ruleset-protected beta branch to an asset on a rolling `beta-channel` prerelease, and the app maps the old raw-branch URL to it on load (LEGACY_MANIFEST_URLS); (3) promotion is `scripts/promote.ts`, run by the owner, because only an admin may push to main. Found along the way: the update check refused every redirect, but GitHub release-download URLs always 302, so stable update checks never succeeded; it now follows hops only between GitHub release hosts. Transition owed: after the first beta-channel cut, the raw `release-manifest-beta.json` on beta gets one manual update so installed betas without the URL mapping find the new build.
- 2026-12-17: Miss (mine): the unzipper ^0.12.5 override from the OSV fix (#236) added a run-time `require('@aws-sdk/client-s3')`, and the release build's `bun build --compile` could not resolve it (release run 50157333113, build job). PR CI never compiled, so every PR check passed. Fix: `COMPILE_EXTERNALS` in scripts/build-release.ts keeps it out of the binary (only unzipper's S3 open uses it, which the app never calls), and ci.yml now runs `build-release.ts --check-compile` on every PR. That check is the one that would have caught it.
- 2026-12-17: CI flake (ISC-8, ISC-1): hook tests on GitHub's Linux runners sometimes hung to bun's 5 s timeout (3 of 5 runs on 12-17, a different test each time; never on macOS, not under bun 1.3.8 locally either, 300-spawn stress: max 59 ms). Every hang went through the same spawn pattern: `proc.stdin.write` + `await proc.stdin.end()`, then stdout read to EOF before stderr. All seven such sites now use `tests/helpers/spawn-with-input.ts`: stdin given as a Blob (input and EOF in one step), stdout and stderr read together, a 4 s kill deadline that names where it stuck, and a log line for any spawn over 1.5 s. Root cause not proven on Linux; judged by repeated CI runs on the PR.
- 2026-12-23 (ERR-20261223-140519-2027; ISC-40 to ISC-55): Owner asked to host the app on his own Mac with its local Muse Glimmer model and reach it over the LAN without a tailnet. Decision: keep loopback exactly as it was and add a second, off-by-default listener (F9) rather than widening the first. HTTPS, because raw text crosses the network and browsers disable the clipboard button on plain-HTTP pages. Passcode, because the app serves the real-value dictionary. Answers still go through the `claude` CLI, which only sees tokens; the local model is the judge (F5).
- 2026-12-23: `PRIVACY_SCREEN_BIND_ANY` removed (ISC-3 now refuses it). It opened every address over plain HTTP with only a `Host` header check, which any client can fake, so anyone on the network could read the vocabulary. That contradicted ISC-3's own words since the ISA was seeded.
- 2026-12-23: Proven against the real thing: Ollama 0.40 with `muse-glimmer:30b-mlx` honours strict `json_schema` on `/v1/chat/completions` when `reasoning_effort` is `none`, rejects a request with no `model`, and took 32-50 s for six findings on a 36 GB M3 Pro that was already swapping. Six findings used 255 of the default 256 tokens, so the ollama runtime defaults to 1024 tokens and 120 s. That speed is why ISC-43 and ISC-45 exist: the preview starts a judge run on every pause in typing, and the indicator gave up at 60 s.
- 2026-12-23: Found while building F9: Bun closes a connection that is silent for 10 s, so an answer that started slowly was cut off, on loopback too. Both listeners now use Bun's maximum of 255 s (ISC-55).
- 2026-12-23: Routes closed to the LAN (ISC-53) are refused inside the Hono router, because Hono decodes `%xx` in paths: a string match in front of it let `/api/%75pdate/download` through in a probe.
- 2026-12-23: Discuss round not run before this change; the owner said "let's build it and host it". The ladder and absence review this older ISA lacks stay owed.
- 2026-12-23 (ERR-20261223-140519-2027): The judge asks Ollama for low reasoning, not none (ISC-44). With none, the golden set scored 4/6: the Arabic name and the vendor token came back as an empty list 3 times out of 3; with low, both were found 3 out of 3 and the set passed 6/6. Default budget raised from 1024 to 2048 tokens to cover the reasoning. This replaces the "when reasoning_effort is none" setting noted above.
- 2026-12-23 (ERR-20261223-140519-2027): Privacy wording in the UI now changes over the LAN, where the browser and the host both hold real values, so "never leave this machine" would be false.
- 2026-12-23 (ERR-20261223-140519-2027; ISC-56 to ISC-59): The max-effort review of the first commit found 15 problems; 14 are fixed here. Bun's development mode answered `/bun:info` before the gate, so the LAN listener turns it off. The first judge queue had no limit, dropped sent text as if it were a draft, and kept running after the judge was switched off; it now puts the page first, keeps the newest 20 hook runs and reads the config when a run starts. A model counts as local only when Ollama names its weights format. Requests to loopback skip any HTTP proxy, in the server and the hook. Not fixed here: an ignored judge finding comes back on the next run (ERR-20261223-143016-8e49); it predates this change and concerns the review queue, not LAN mode or the model. The `[::1]` refusal and the ten-file limit also predate it.

## Status

acceptance: pass 2026-12-23 desktop width, fresh reviewer against the service on the MacBook; captures 01 to 06 are kept outside this public repo

- Phone width failed: sign-in works, the Scrub page does not. The app has only ever been laid out for desktop.
- "Safe to send" does not wait for the judge or for open review items. This was so before LAN mode and is not changed here (ERR-20261223-144248-c5fc).
- The code review of 4a19df2..278af6d stays recorded as blocked. The principal answered "y" to its waiver, but the tool did not register the answer.

## Learning

- **conjectured:** all 42 local test failures came from one cause, URL-encoded paths (`%20`) in spawned subprocesses.
  **refuted by:** after the `fileURLToPath` fix, one failure remained: `server-smoke` timed out because another local process already held its hardcoded port 31339.
  **learned:** "green on this machine" depends on the environment as well as the code. Fixed ports and encoded paths both break it, and only on the machines that happen to collide.
  **criterion now:** ISC-1 covers any developer machine: the suite must not depend on the checkout path or on a specific free port. PR #226 fixes both and adds a guard test.

