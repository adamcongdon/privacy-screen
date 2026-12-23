# privacy-screen

Local-first PII anonymization layer for AI providers. Two modes of use, same engine underneath:

| Mode | Audience | Status |
|---|---|---|
| **App** — three-pane web UI on `localhost:31338` for paste-prompt-and-send workflow against the Anthropic API | Anyone who wants a privacy gate between their prompts and the cloud | **Shipped** — installers + opt-in auto-update; text, spreadsheet, and PDF scrubbing |
| **Hook** — Claude Code hook that intercepts every prompt and tool call inside Claude Code sessions | Claude Code power users | M1-hook shipped, not yet registered |

In both modes, customer names, IPs, phone numbers, SSNs, addresses, credit cards, emails, hostnames, and credentials are replaced with stable tokens (`{CUSTOMER}`, `{IP_2}`, `{PHONE}`) before anything leaves the machine. Tokens are stored locally in SQLite. The cloud only ever sees tokens.

## Quick start — App

```bash
# One-time: make sure Claude Code is installed and logged in
claude --version    # 2.x required
claude login        # OAuth — used by the app for inference

bun install
bun run start       # builds web/dist + boots server on 127.0.0.1:31338
open http://127.0.0.1:31338
```

**No API key needed** — inference runs through your local `claude` CLI, using the same OAuth session you already have. The server refuses to start if `claude` isn't on PATH. Walk `SAFETY_CHECKLIST_APP.md` before sending real data.

## Install — desktop (double-click)

Prefer not to clone the repo? Grab a packaged installer from the [latest release](https://github.com/adamcongdon/privacy-screen/releases):

| Platform | Asset | What it does |
|---|---|---|
| **Windows** | `privacy-screen-setup-win32-x64.exe` | Double-click installer (no admin). Adds Start Menu / Desktop shortcuts that start the server and open the UI. |
| **macOS** | `privacy-screen-<version>-darwin-arm64.dmg` / `-x64.dmg` | Open the `.dmg`, drag **privacy-screen** to Applications, launch it — the UI opens automatically. |

The downloaded binaries are **self-contained**: the web UI is embedded inside the executable, so there are no extra files to place and no `bun run web:build` step. The shortcuts launch with `--open`, which boots the loopback server and opens `http://127.0.0.1:31338` in your browser. You still need the `claude` CLI installed and logged in — the installer/app warns if it isn't found.

Prefer the raw binary? The plain `privacy-screen-win32-x64.exe` / `privacy-screen-darwin-*` assets also work standalone; pass `--open` (or set `PRIVACY_SCREEN_OPEN=1`) to auto-open the browser.

> Building installers locally: `bun scripts/build-release.ts` produces the binaries and, on Windows with [Inno Setup 6](https://jrsoftware.org/isdl.php) installed, the `setup.exe`. macOS `.dmg`s are built by `installers/macos/package-macos.sh` (run on a Mac). See `installers/` and `.github/workflows/release.yml`.

## Use it from your other devices (LAN mode)

Off by default. The app normally answers only on the machine it runs on. LAN mode adds a second, HTTPS-only address that your other devices can open after signing in with a passcode.

```bash
bun run web:build
bun server/server.ts --lan-passcode          # prints a new passcode once; only its hash is kept
PRIVACY_SCREEN_LAN=1 bun server/server.ts    # https://<this machine's name>:31443
```

The packaged binary takes the same flag and setting. Run it with `--lan-passcode` first.

- **First visit:** the browser warns about the certificate, because the app made it itself. Compare the SHA-256 fingerprint with the one printed at startup, then continue.
- **Your own certificate:** put `cert.pem` and `key.pem` in `~/.privacy-screen/lan/`.
- **New passcode:** run `--lan-passcode` again. Every signed-in browser is signed out at once.
- **Only at the machine itself:** installing updates and downloading judge models.
- **What crosses your network:** the raw text you paste and the real values shown back to you, both encrypted.

| Setting | Default | Meaning |
|---|---|---|
| `PRIVACY_SCREEN_LAN` | off | `1` turns LAN mode on |
| `PRIVACY_SCREEN_LAN_PORT` | `31443` | HTTPS port |
| `PRIVACY_SCREEN_LAN_NAMES` | none | Extra host names to answer to, comma-separated |

## Quick start — Hook

`SAFETY_CHECKLIST.md` (the older one) covers the Claude Code hook flow. Hook is NOT yet registered in your `settings.json` — opt in only after the checklist passes.

## Features

User-visible capabilities, newest first. `🆕` marks the latest release; the badge auto-decays once a feature is two releases behind. Per-release detail lives in [`CHANGELOG.md`](./CHANGELOG.md).

<!-- features:start -->
<!--
  Entries are managed by .github/workflows/readme-sync.yml on every published release.
  Manual edits are fine, but keep the format below so the automation can parse it:

  - 🆕 **vX.Y.Z** — one-line user-visible blurb
  - **vX.Y.Z** — one-line user-visible blurb
-->

- 🆕 **v1.0.0** — first stable release: local-first PII scrubbing for text, spreadsheets, and PDFs, with desktop installers, opt-in auto-update, and an optional local LLM judge
- **v1.0.0-beta.53** — SSN detection (`{SSN}`, SSA-valid 3-2-4 with required separators) + labeled **⬇ Scrubbed copy** download button with an explicit blocked state when a credential is present
- **v1.0.0-beta.52** — PDF review UX: extracted text shown in the left pane, category-colored token pills + counts for file uploads, in-context judge callout, and scrubbed-PDF export (rebuilt via pdf-lib, server-side re-scrub)
- **v1.0.0-beta.50** — PDF upload + scrub: drop a `.pdf`, its text layer is extracted fully in memory and anonymized exactly like pasted text; explicit errors for scanned/image-only, corrupt, and password-protected PDFs

<!-- features:end -->

See [`CHANGELOG.md`](./CHANGELOG.md) for the full release history and [GitHub Releases](https://github.com/adamcongdon/privacy-screen/releases) for downloadable binaries.

## Auto-update

privacy-screen ships GitHub releases on two channels:

| Channel | Source branch | Cadence |
|---|---|---|
| `stable` | `main` | Cut when a tested beta is promoted with `bun scripts/promote.ts --push` |
| `beta` | `beta` | Auto-built on every push (pre-release tags) |

**Opt-in via `PRIVACY_CONFIG.yaml`:**

```yaml
update_channel: stable   # or beta — default: off (no network)
update_manifest_url: https://github.com/adamcongdon/privacy-screen/releases/latest/download/release-manifest.json
```

When enabled, the app polls the manifest URL every 4 hours while open (skipped when the tab is hidden) and surfaces a slim banner when a new version exists. Dismissing the banner remembers that exact version; a newer version brings it back. Click the banner to jump to Settings → Update where you can download and apply the new binary in one click. The app re-launches itself with the verified replacement.

**Privacy guarantees:**
- `update_channel: off` (the default) ⇒ zero outbound network for update checks.
- No telemetry — the request is anonymous, body-less, header-less.
- SHA256 verification is enforced before any binary is swapped in.
- Channel mismatches are rejected (a beta manifest won't be applied if you're on stable).

See `release-manifest.example.json` for the manifest shape and `Plans/INSTALLER.md` for the underlying install mechanics.

## What it covers

PrivacyScreen ships with deterministic regex coverage for the 8-category taxonomy used by [OpenAI's Privacy Filter](https://openai.com/index/introducing-openai-privacy-filter/) plus infrastructure-specific categories common in enterprise environments:

| Category | Example | Token | Source |
|---|---|---|---|
| Credentials (BLOCK) | `sk-ant-…`, `ghp_…`, JWT, `AKIA…`, Bearer, Azure `AccountKey=…`, PRIVATE KEY | **BLOCKED** | Custom + OpenAI `secret` |
| Sensitive KV (REDACT) | `password=…`, `api_key=…`, `secret=…` | `[REDACTED]` | Custom |
| Account number | `4111-1111-1111-1111` (Visa/MC/Amex/Discover) | `{ACCOUNT}` | OpenAI `account_number` |
| Phone | `(555) 123-4567`, `+44 20 7946 0958` | `{PHONE}` | OpenAI `private_phone` |
| SSN | `402-55-1839` (SSA-valid 3-2-4; separator required, never a bare 9-digit run) | `{SSN}` | Custom |
| Street address | `123 Main Street` (US suffix set) | `{ADDR}` | OpenAI `private_address` |
| Email | `user@customer.local` | `{EMAIL}` | OpenAI `private_email` |
| URL with path | `https://internal.acme.com/secret/123` | `{URL}` | OpenAI `private_url` |
| IPv4 / IPv6 | `10.0.5.3` | `{IP}` | Custom |
| FQDN | `server.customer.com` | `{HOST}` | Custom (allowlist for vendor infra) |
| UNC path | `\\server\share` | `{PATH}` | Custom (enterprise infra) |
| Domain user | `DOMAIN\user` | `{USER}` | Custom (enterprise infra) |
| MAC address | `aa:bb:cc:dd:ee:ff` | `{MAC}` | Custom |
| GUID | `550e8400-…` | `{GUID}` | Custom |
| Customer names | from `PRIVACY_CONFIG.yaml` | `{CUSTOMER}` | Custom |
| Corp entity heuristic | `Acme Corp`, `Contoso Inc` | **REVIEW QUEUE** (0.6 confidence) | Custom |

**Honest limits** (per OpenAI's own framing): PrivacyScreen is one layer of defense, not a blanket anonymization guarantee. It uses regex, not ML — it will miss novel name formats, regional naming conventions, multilingual text, and any pattern not enumerated above. Treat it as a high-floor first line of defense, not a ceiling. Tune through `customer_names` + the review queue.

**Optional LLM secondary validator (opt-in, default off).** A small local LLM (Qwen2.5-1.5B Q4_K_M via `llama-server`) can run as a JUDGE that reads the *already-scrubbed* text and flags PII the regex layer might have missed — multilingual names, regional address formats, novel credential patterns. The judge can only *add* items to the existing review queue; it never mutates scrub output. Runs fully local; the hook refuses any non-loopback endpoint. See `Plans/LLM_RESEARCH.md` for design, `SAFETY_CHECKLIST.md` ("LLM secondary validation") for the enable flow, and `bun cli/PrivacyScreen.ts install-judge --runtime` to start.

## PDFs

Drop a `.pdf` into the app and PrivacyScreen extracts its **text layer fully in memory** (via [unpdf](https://github.com/unjs/unpdf) — local pdf.js, no network, bytes never persisted) and scrubs it exactly like pasted text: same tokens, same review flow, same judge integration. Scanned/image-only, corrupt, and password-protected PDFs surface explicit per-file errors instead of silent empty results.

Every file chip gets a **⬇ Scrubbed copy** button. Text files download their scrubbed content directly; PDFs are rebuilt as a clean document via `POST /api/files/pdf/render` (pdf-lib) — **reflowed from scrubbed text, never by editing the original bytes**, so the exported PDF can't leak hidden content. The server re-scrubs defensively (it never trusts the client), and a credential anywhere in the document blocks the export with a visible blocked state (`BLOCK-ALWAYS`).

## Spreadsheets (xlsx / csv)

Upload a `.xlsx` or `.csv` to the app and PrivacyScreen scrubs it **column by column** instead of per cell. Each column gets one policy, chosen in the review step before any bytes leave:

| Policy | What it does | Maps to |
|---|---|---|
| A detected pattern (`Email`, `Phone`, `FQDN`, `IPv4`, …) | Tokenize every cell as that type. Headers like `Email` / `HostName` / `IP Address` auto-resolve by heuristic. | the categories in [What it covers](#what-it-covers) |
| **Skip** | Leave the column untouched — values pass through **unredacted**. | "ignore an entire column" |
| **Regex / scan each cell** | Run the normal free-text scrubber over every cell. | "parse column items individually" |
| **Custom label** | Tokenize the column as a label you name (e.g. `VM`). | per-column custom token |

**Remembered column policies.** Whatever you choose on commit is **persisted to `PRIVACY_CONFIG.yaml`** as an `xlsx.columnRules` entry, keyed by the (case-insensitive) column header. The next upload — any sheet, any future file — auto-resolves a column with that header to the saved policy without you re-choosing; the review UI marks it with a **`remembered`** badge. Re-picking a different policy for the same header overwrites the rule (last-write-wins).

```yaml
xlsx:
  autoDetect: true            # heuristic header→pattern matching (default on)
  columnRules:
    - header: HostName
      pattern: FQDN
    - header: Notes
      action: regex
    - header: InternalId        # "ignore an entire column"
      action: skip
    - header: VM
      action: custom
      label: VM
```

**Privacy:** `Skip` is the only raw-passthrough path. A persisted skip that lets a column through writes a `redaction_log` entry on every commit, so the pass-through is always auditable. As with all paths, the raw upload never touches disk — staged in memory and dropped right after the scrubbed copy is produced — and a credential anywhere in the workbook blocks the whole file (`BLOCK-ALWAYS`).

## Modes

| Mode | Behavior | When to use |
|---|---|---|
| `disabled` | No-op; hook returns immediately. | Emergency bypass without unregistering the hook. |
| `observe` | Detect + log to stderr/redaction_log; nothing blocks, nothing mutates. | **Recommended for initial rollout.** Measure false-positive rate against real PAI work. |
| `enforce` | Full block + mutation behavior. | After observe-mode soak confirms low FP rate. |

Set in `PRIVACY_CONFIG.yaml` (`mode: observe`) or per-run via env (`PRIVACY_SCREEN_MODE=observe`).

## Setup

### 1. Install

```bash
cd ~/code/privacy-screen
bun install
```

### 2. Configure

```bash
cp privacy-config.example.yaml PRIVACY_CONFIG.yaml
# Edit PRIVACY_CONFIG.yaml — add customer names, set mode: observe initially
```

### 3. Verify before registering

```bash
bun test                # Expect 730+ passing (patterns, scrubber, xlsx/PDF, hook contract, server routes, LLM judge)
bun cli/PrivacyScreen.ts scrub <<< 'Customer Acme Corp at 10.0.5.3 emailed me'
# Inspect the scrubbed output + token map; confirm it matches expectation.
```

Walk through `SAFETY_CHECKLIST.md` before adding to settings.json.

### 4. Register the hook (after safety checklist clears)

Add to your Claude Code `settings.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "bun /path/to/privacy-screen/hooks/PrivacyScreen.hook.ts", "timeout": 8 }] }
    ],
    "PreToolUse": [
      { "hooks": [{ "type": "command", "command": "bun /path/to/privacy-screen/hooks/PrivacyScreen.hook.ts", "timeout": 8 }] }
    ],
    "PostToolUse": [
      { "hooks": [{ "type": "command", "command": "bun /path/to/privacy-screen/hooks/PrivacyScreen.hook.ts", "timeout": 8 }] }
    ]
  }
}
```

## CLI

```bash
bun cli/PrivacyScreen.ts stats              # daily redaction counts
bun cli/PrivacyScreen.ts vocab list         # all known tokens
bun cli/PrivacyScreen.ts vocab list -c ip   # filter by category
bun cli/PrivacyScreen.ts vocab forget <val> # remove an entry
bun cli/PrivacyScreen.ts allowlist add <pat>          # never tokenize this
bun cli/PrivacyScreen.ts allowlist add <pat> --regex
bun cli/PrivacyScreen.ts review             # triage corp-entity review queue
echo "server at 10.0.0.1" | bun cli/PrivacyScreen.ts scrub
```

## Optional: LLM secondary validator

Adds a small local LLM as a second-line **JUDGE** that reads the *already-scrubbed* text and flags PII the regex layer missed — multilingual names, regional address formats, novel credential patterns. The judge cannot mutate scrub output; it only adds spans to the existing review queue for operator triage. Disabled by default. See `Plans/LLM_RESEARCH.md` for the design rationale and `SAFETY_CHECKLIST.md` → "LLM secondary validation (opt-in)" for the full safety review.

### Setup (GUI — recommended)

1. Install `llama-server`:
   ```bash
   brew install llama.cpp        # macOS
   # Linux / Windows: see https://github.com/ggml-org/llama.cpp
   ```
2. `bun run start` and open `http://127.0.0.1:31338`.
3. Click the **settings** button (top of the page).
4. In the **LLM judge** panel:
   - First time: click **Install qwen2.5-1.5b** to download the model (~1 GB, Apache 2.0, 29 languages). A progress bar shows live download status.
   - Once the runtime and model both show ✅, flip the **Enable judge** toggle.

No CLI, no YAML editing, no restart. The toggle takes effect on the next hook invocation.

### Setup (CLI — alternative)

```bash
# 1. Install runtime + model
brew install llama.cpp
bun cli/PrivacyScreen.ts install-judge --model qwen2.5-1.5b --allow-network

# 2. Either click "Enable judge" in the settings drawer, OR add to PRIVACY_CONFIG.yaml:
#      llm_validate:
#        enabled: true
#        model_path: /Users/<you>/.privacy-screen/models/qwen2.5-1.5b.gguf

# 3. Start the server (the judge runs inside it)
bun run start
```

For dry-run + custom destinations + SHA-256 verification, see `bun cli/PrivacyScreen.ts install-judge --help`.

### Use a model you already run in Ollama

Point the judge at any model installed in [Ollama](https://ollama.com) on the same machine:

```yaml
llm_validate:
  enabled: true
  runtime: ollama
  model: muse-glimmer:30b-mlx
```

A bigger model finds more but takes longer: about 30–50 seconds a check for a 30B model on a 36 GB M3 Pro. Checks run one at a time in the background, so scrubbing stays instant. Ollama's cloud models are refused, because they would send your text off the machine.

### What you see at runtime

Nothing user-visible during the call itself. The judge is a quiet background auditor — Claude Code receives the scrubbed input on the regex layer's normal timeline, and the judge writes its findings to the existing review queue.

The server logs one line per call to stderr:
```
[privacy-screen] judge.completed: 2 spans
```

### Where flagged spans show up

In the web UI's **Review queue** panel on `http://127.0.0.1:31338` (the same panel that already shows corp-entity heuristics), with `source_event` prefixed `judge:`. Each flagged span gets the same triage flow as regex-layer detections:

- **Confirm** → mints a permanent token, future runs auto-scrub it
- **Allowlist** → never flag this string again
- **Ignore** → one-time pass

CLI alternative: `bun cli/PrivacyScreen.ts review`.

### Disable

Either flip the **Enable judge** toggle off in the settings drawer, OR set `llm_validate.enabled: false` in `PRIVACY_CONFIG.yaml`. No restart needed — the hook reads the flag on every invocation.

### Constraints

- Requires the `bun run start` server to be up. If it's down, the hook silently skips the judge call — privacy gating still works via the regex layer.
- The hook *only* fires the judge on `PreToolUse` events that actually scrubbed something. Short or unmodified inputs are skipped.
- On M1 MacBook Air with 8 GB RAM, expect ~3–6 s per judge call (well-tolerated because it's async-out-of-band). M2/M3 closer to 1–2 s.
- The model file is ~1 GB on disk and ~1.5 GB RSS when loaded.

## Architecture

- **Layer A (UserPromptSubmit):** Detects PII → blocks with scrubbed suggestion. You copy + resubmit the clean version.
- **Layer B (PreToolUse):** Mutates tool input in-place via `hookSpecificOutput.updatedInput`. Bash/Write/WebFetch get scrubbed args. **Edit/MultiEdit/Grep/Glob pattern fields are preserved** (string-match would fail otherwise).
- **Layer C (PostToolUse):** Scans tool output. Credentials → block (exit 2). Non-credential PII → stderr warning by default (cannot rewrite the result — hook contract limit). Set `hook.block_pii_in_tool_output: true` to also **block** (exit 2) in enforce mode when PII is found — residual gap when the flag is off: warned PII can still enter model context.
- **Layer D (display reversal):** Not yet built (M3). `cli/PrivacyScreen.ts scrub` can be used for spot-check reversal.
- **Layer E (LLM judge — opt-in):** Out-of-band local LLM reads scrubbed text after Layer B fires and writes new candidate spans to the review queue. Never mutates hot-path output. See "Optional: LLM secondary validator" above.

### Skipped fields by tool

Some tool inputs MUST round-trip unmodified or the tool fails. PrivacyScreen scans them for credentials (still blocks if a secret is in there) but does NOT scrub PII out of them:

| Tool | Skipped fields |
|---|---|
| Edit, NotebookEdit | `old_string`, `new_string` |
| MultiEdit | `edits` |
| Grep, Glob | `pattern` |

Add your own via `skip_scrub_fields:` in `PRIVACY_CONFIG.yaml`.

## Verification

- **Unit + integration:** `bun test` — 730+ tests across 55 files: patterns, scrubber, vocab, config, xlsx/PDF routes, hook contract, LLM judge unit tests, install-judge CLI.
- **Hook contract:** `tests/hook-contract.test.ts` spawns the real hook binary and pipes synthetic Claude Code event payloads through stdin, verifying decision/updatedInput/exit-code shapes.
- **Hook → judge handoff:** `tests/hook-judge-handoff.test.ts` spawns the hook with a tiny Hono receiver listening on a loopback ephemeral port, verifies the POST body shape, and asserts stdout is byte-identical whether the receiver succeeds, hangs (150 ms abort), or refuses.
- **Live spot-check:** `bun cli/PrivacyScreen.ts scrub <<< 'test text'`.
- **LLM judge golden tests (opt-in, slow):** `LLM_TESTS=1 LLM_JUDGE_ENDPOINT=http://127.0.0.1:8080 bun test tests/judge-golden.test.ts` — exercises the real model end-to-end against a small set of multilingual / regional cases. Skipped silently when `LLM_TESTS` is unset.

## CI

Workflows live in [`.github/workflows/`](.github/workflows/) .

- [`ci.yml`](.github/workflows/ci.yml) — lint + test on push to ac-build / beta / main and all PRs. Also enforces two `main`-targeting rules as required status checks:
  - Only PRs **from `beta`** are allowed to target `main` (hard fail otherwise).
  - PRs to `main` require an approving review **from the repo owner** (`@adamcongdon`).
- [`release.yml`](.github/workflows/release.yml) — **beta builds** are auto-deployed when PRs land on the `beta` branch (as GitHub prereleases, with `channel: "beta"` in the manifest, and `release-manifest-beta.json` replaced on the rolling `beta-channel` prerelease). **Full stable releases** cut on pushes to `main` (regular GitHub releases with `release-manifest.json` attached as a release asset). Versions are computed from existing git tags by `scripts/compute-version.ts`. Also runs VirusTotal scans on the built platform binaries (when `VT_API_KEY` secret is set).
- [`scripts/promote.ts`](scripts/promote.ts) — guarded promotion of a **tested** beta to stable, run by the owner. Fast-forwards `main` to the chosen beta tag (default: highest) after verifying the tag has a published release and that `beta` is a superset of `main` (aborts on drift, never force-pushes); the owner's push then triggers `release.yml` to cut the stable release. Dry run by default; `--push` to promote. No stored token: only a repo admin may push to `main`.
- [`gitleaks.yml`](.github/workflows/gitleaks.yml) — git history secret scan via gitleaks, configured by [`.gitleaks.toml`](.gitleaks.toml). Catches accidentally committed credentials. Fake fixtures under `tests/` are allowlisted.
- [`semgrep.yml`](.github/workflows/semgrep.yml) — static application security testing (SAST) using Semgrep with `p/ci`, `p/security`, and `p/secrets` rule packs. Runs on push + PRs. No GitHub Advanced Security required.

Also active: CodeQL, OSV-Scanner (`fail-on-vuln`), and dependency-review (re-enabled now that the repo is public), plus a `pinned-actions` check that fails CI if any workflow references an action by tag instead of a full commit SHA. See [`.github/workflows/README.md`](.github/workflows/README.md) for the full list of workflows and branch protection requirements on `main`.

All workflows use least-privilege `permissions:` blocks. The release workflow requires `contents: write` to create releases and push manifest updates.

## Updates

PrivacyScreen ships an **opt-in** update check + explicit download/apply. There is no background phoning, no telemetry, and `update_channel: off` is the default (zero network activity for updates until you flip it in Settings).

In the web UI (open the app at http://127.0.0.1:31338 → **settings** → **Updates (opt-in)**) you choose Stable or Beta, optionally tweak the manifest URL, then:

- Click **Check now** (or let the app check on settings open).
- When a newer release for your channel is found, a **Download update** button appears.
- The server streams the platform binary, verifies its sha256 against the manifest, and stages it under `~/.privacy-screen/updates/`.
- Once verified, **Install & restart** becomes available. One click replaces the running binary (best-effort) and spawns the new version detached. The old binary is left next to it as `.old` for manual rollback.

```yaml
# PRIVACY_CONFIG.yaml
update_channel: off               # off | stable | beta. Default off.
update_manifest_url: https://github.com/adamcongdon/privacy-screen/releases/latest/download/release-manifest.json
```

### Channels & manifests (auto-published by CI)

- `stable` (most users): points at the latest release's `release-manifest.json` **asset** (`releases/latest/download/release-manifest.json`). Stable releases cut only when a tested beta is promoted to `main`.
- `beta`: set `update_channel: beta` and point the manifest at the `beta` branch:
  ```yaml
  update_channel: beta
  update_manifest_url: https://github.com/adamcongdon/privacy-screen/releases/download/beta-channel/release-manifest-beta.json
  ```
  Every time a PR lands on the `beta` branch (typically merged from your primary `ac-build` branch), it triggers an automatic beta build (GitHub prerelease + updated beta manifest). Beta versions like `1.0.0-beta.54` are computed from existing git tags (`scripts/compute-version.ts` — highest `v*-beta.N` plus one) so the update check can offer newer betas.

Branch flow:
- `ac-build` — your primary day-to-day branch.
- `beta` — the **default/integration branch**; every PR landing here auto-cuts a beta prerelease.
- `main` — **production**. Promoted by `bun scripts/promote.ts --push`, which fast-forwards `main` to a blessed beta tag (guards: the tag has a published release, and `beta` is a superset of `main`); the push then triggers the stable release. Direct PRs to `main` are restricted to `beta` as the source and require owner approval.

See `privacy-config.example.yaml` for the commented examples and [`Plans/INSTALLER.md`](Plans/INSTALLER.md) for design rationale (local-first, content-addressed, no surprises).

`GET /api/version` (and the UI) surface the check result. `GET /api/update/status`, `POST /api/update/download`, and `POST /api/update/apply` drive the download + restart flow. All actions are user-initiated.

## What's gitignored

- `*.db` / `*.db-shm` / `*.db-wal` — your vocab database contains real customer names
- `PRIVACY_CONFIG.yaml` — your personal customer name list

Never commit either. The `.example` template is safe to share.

## License

Licensed under the **Apache License, Version 2.0**. See [`LICENSE`](LICENSE) for the full text and [`NOTICE`](NOTICE) for attribution + third-party acknowledgments.

```
Copyright 2026 the privacy-screen authors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0
```

`SPDX-License-Identifier: Apache-2.0`

