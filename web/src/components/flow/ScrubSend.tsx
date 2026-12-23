/**
 * Flow screen 1 — Scrub & Send. Ported from
 * `design_handoff_flow_redesign/reference/flow-app.jsx` (`ScrubScreen`), wired to
 * the REAL store/API rather than the prototype's local regex engine + seed data.
 *
 * Reused logic (do not reinvent):
 *   - debounced live-scrub trigger     → from components/Composer.tsx (200ms)
 *   - scrubbed-run splitting (token RE) → from components/PreviewPane.tsx
 *   - real/wire deanonymize view        → from components/ResponseStream.tsx + lib/deanon.ts
 *
 * Store surface this binds to (verified against store.ts):
 *   composerText / setComposerText, refreshScrub, scrubbed, tokens,
 *   hasCredentials, credentialSnippets, isStreaming, assistantStreaming,
 *   messages, streamError, send, abortSend, showRawTokens / setShowRawTokens,
 *   resetConversation, tokenUnion.
 *
 * Screening mode (Observe / Enforce / Disabled): the canonical `mode` lives in
 * PRIVACY_CONFIG.yaml and IS surfaced + persisted through /api/settings (GET
 * returns it; POST writes it via patchScreeningMode). It is mirrored into the
 * Zustand store (store.mode / store.setMode) so this screen and the Settings
 * radio group share ONE source of truth; store.setMode persists via
 * api.saveSettings({ mode }) and re-runs refreshScrub. The segmented control
 * here writes store.setMode and shows the TRUE mode (including Disabled — no
 * coerce-to-Observe). #84 option A: Disabled = emergency bypass — raw text
 * passes through (no tokens), matching the hook early-return; Send requires
 * confirm. Credentials block Observe/Enforce only (not Disabled).
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Fragment,
} from 'react';
import { useContextMenu } from '../../lib/useContextMenu';
import { Segmented } from '../ui/Segmented';
import { FileDropZone } from '../FileDropZone';
import { HtmlRenderedView } from '../HtmlRenderedView';
import {
  FileText,
  Shield,
  ShieldAlert,
  ArrowRight,
  AlertTriangle,
  Copy,
  Check,
  X,
  Send,
  Eye,
  ScanLine,
  Sparkles,
  Plus,
  Lock,
  CheckCircle2,
  Code2,
} from 'lucide-react';
import { useStore } from '../../store';
import { getCategoryInlineStyles, getCategoryHue } from '../../lib/colors';
import { categoryLabel } from '../../lib/categories';
import { deanonymize, type TokenLike } from '../../lib/deanon';
import { getPayloadKind, pickPrimaryHtmlFile } from '../../lib/payloadKind';
import type { Token } from '../../api';
import type { PreviewMode, ScreenMode } from '../../store';
import { YOUR_DEVICE } from '../../lib/place';
import { tokenizeForRender, mergeTokenSources, type Run } from '../../lib/tokens';

const DEBOUNCE_MS = 200; // matches Composer.tsx

/** A `.ps-pill` token chip. Category is carried by the token TEXT (WCAG 1.4.1);
 * color is redundant reinforcement only. */
function Pill({ run }: { run: Extract<Run, { type: 'token' }> }): JSX.Element {
  const cat = run.meta?.category ?? 'unknown';
  const hue = getCategoryHue(cat);
  const real = run.meta?.realValue;
  return (
    <span
      className="ps-pill"
      style={{ ['--cat' as string]: hue }}
      title={real ? `${categoryLabel(cat)}: ${real}` : `${categoryLabel(cat)} (unrecognized token)`}
    >
      {run.raw}
    </span>
  );
}

/** A footer category summary pill (with the dot variant). */
function CatPill({ cat }: { cat: string }): JSX.Element {
  const hue = getCategoryHue(cat);
  return (
    <span className="ps-pill" style={{ ['--cat' as string]: hue }}>
      <span className="ps-pilldot" aria-hidden="true" />
      {categoryLabel(cat)}
    </span>
  );
}

/** Inline red "blocked" credential chip — rendered in the scrubbed body when a
 * credential is present (the real value is never shown). */
function BlockedChip(): JSX.Element {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-px align-baseline text-[0.86em] font-semibold"
      style={{
        background: 'var(--danger-bg)',
        color: 'var(--danger)',
        borderColor: 'var(--danger-border)',
      }}
    >
      <AlertTriangle size={12} aria-hidden="true" /> blocked
    </span>
  );
}

function unionToList(map: Map<string, Token>): TokenLike[] {
  const out: TokenLike[] = [];
  for (const [, v] of map) out.push({ token: v.token, realValue: v.realValue });
  return out;
}

/** The deanonymized / wire reply view. Splits the (tokenized) assistant text into
 * runs; in WIRE view renders `{TOKEN}` pills, in REAL view renders each real value
 * underlined dotted in its category color with `title="sent as {TOKEN}"`. */
function ReplyView({
  text,
  tokens,
  showWire,
  streaming,
}: {
  text: string;
  tokens: Token[];
  showWire: boolean;
  streaming: boolean;
}): JSX.Element {
  const runs = useMemo(() => tokenizeForRender(text, tokens), [text, tokens]);
  return (
    <>
      {runs.map((r, i) => {
        if (r.type === 'text') return <Fragment key={i}>{r.text}</Fragment>;
        if (showWire) return <Pill key={i} run={r} />;
        const cat = r.meta?.category ?? 'unknown';
        const real = r.meta?.realValue ?? r.raw;
        return (
          <span
            key={i}
            title={`sent as ${r.raw}`}
            style={{
              borderBottom: `1.5px dotted ${getCategoryHue(cat)}`,
              paddingBottom: 1,
            }}
          >
            {real}
          </span>
        );
      })}
      {streaming && <span style={{ color: 'var(--acc)' }}>▍</span>}
    </>
  );
}

export function ScrubSend({ mode }: { mode: ScreenMode }): JSX.Element {
  const composerText = useStore((s) => s.composerText);
  const setComposerText = useStore((s) => s.setComposerText);
  const files = useStore((s) => s.files);
  const refreshScrub = useStore((s) => s.refreshScrub);
  const scrubbed = useStore((s) => s.scrubbed);
  const tokens = useStore((s) => s.tokens);
  const hasCredentials = useStore((s) => s.hasCredentials);
  const credentialSnippets = useStore((s) => s.credentialSnippets);
  const send = useStore((s) => s.send);
  const abortSend = useStore((s) => s.abortSend);
  const isStreaming = useStore((s) => s.isStreaming);
  const assistantStreaming = useStore((s) => s.assistantStreaming);
  const messages = useStore((s) => s.messages);
  const streamError = useStore((s) => s.streamError);
  const showRawTokens = useStore((s) => s.showRawTokens);
  const setShowRawTokens = useStore((s) => s.setShowRawTokens);
  const resetConversation = useStore((s) => s.resetConversation);
  const tokenUnion = useStore((s) => s.tokenUnion);
  const pushToast = useStore((s) => s.pushToast);
  // #185: surface judge findings in-context. reviewItems is the live pending
  // queue; isJudging is true while the LLM judge is analyzing an upload.
  const reviewItems = useStore((s) => s.reviewItems);
  const isJudging = useStore((s) => s.isJudging);
  const setRoute = useStore((s) => s.setRoute);
  // #83: surface in-flight + failed scrub state. Previously the store set these
  // but no component read them, so a stale/failed scrub showed under a green
  // "Safe to send" header and Copy copied the stale text.
  const isScrubbing = useStore((s) => s.isScrubbing);
  const scrubError = useStore((s) => s.scrubError);
  // Source/rendered preview toggle — restored after the Flow redesign orphaned
  // HtmlRenderedView. The store owns previewMode; App.tsx auto-defaults it from
  // payload kind (html-dominant ⇒ rendered) and this control is the user
  // override (setPreviewMode flips previewModeUserOverrode so the auto-default
  // stops fighting). See store.ts + App.tsx.
  const previewMode = useStore((s) => s.previewMode);
  const setPreviewMode = useStore((s) => s.setPreviewMode);

  // For right-click TokenizeMenu (handoff addendum feature 1 + 3 "New category").
  const openCtxMenu = useContextMenu((s) => s.openMenu);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  // Local phase machine: compose → streaming → done. Derived from store
  // streaming + whether a reply exists; editing input returns to compose.
  const lastAssistant = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]!.role === 'assistant') return messages[i]!.content_tokens;
    }
    return '';
  }, [messages]);

  const phase: 'compose' | 'streaming' | 'done' = isStreaming
    ? 'streaming'
    : lastAssistant || streamError
      ? 'done'
      : 'compose';

  // Editing the input while a reply is shown returns to compose (clears the
  // conversation so the right panel swaps back to the scrub view).
  const prevTextRef = useRef(composerText);
  useEffect(() => {
    if (prevTextRef.current !== composerText) {
      prevTextRef.current = composerText;
      if (!isStreaming && (lastAssistant || streamError)) {
        resetConversation();
      }
    }
  }, [composerText, isStreaming, lastAssistant, streamError, resetConversation]);

  // #84 option A: Disabled = true emergency bypass (raw passthrough). Credentials
  // block Observe/Enforce only — store.send() skips scrub + credential gate when
  // disabled. Confirm-before-Send is the safety valve for the bypass path.
  const disabled = mode === 'disabled';
  const blocked = !disabled && hasCredentials;
  // #83: a scrub that is in-flight or failed means the preview is NOT a
  // trustworthy "safe" representation. Reflect that in the header + controls so
  // the user never sees "Safe to send" over stale/failed scrub output and can't
  // Copy/Send it. scrubFailed takes precedence; scrubbing is the interim state.
  // Disabled mode never scrubs, so previewUntrustworthy stays false there.
  const scrubFailed = !disabled && scrubError !== null && !blocked;
  const scrubbing = !disabled && isScrubbing && !blocked;
  // Copy/Send must be disabled until a fresh successful scrub exists (or raw
  // passthrough preview when Disabled).
  const previewUntrustworthy = scrubbing || scrubFailed;
  // "Empty" must mirror store.buildPayload: a file contributes content only when
  // it has `scrubbed` text and no `error` (errored files are skipped). So the
  // payload is empty iff the composer is blank AND every attached file is either
  // errored or has no scrubbed content. This lets a files-only payload enable
  // Send + show the preview, while an errored-only attachment stays disabled.
  const empty =
    !composerText.trim() && files.every((f) => f.error || !f.scrubbed);

  // ── Live scrub (debounced, ported from Composer.tsx) ───────────────────────
  // Observe/Enforce: tokenized preview + credential detection via /api/scrub.
  // Disabled (#84): refreshScrub is a raw passthrough (no API). Skipped while
  // streaming. Also re-runs when `mode` flips so Disabled↔active is live.
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (isStreaming) return;
    timerRef.current = setTimeout(() => {
      void refreshScrub();
    }, DEBOUNCE_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [composerText, refreshScrub, isStreaming, mode]);

  // Preview tokens = current-turn scrub tokens ∪ every attached file's tokens.
  // A file-only upload re-scrubs to an EMPTY token list (the payload is already
  // tokenized, so /api/scrub finds no new PII). Without folding in each file
  // chip's own tokens the preview would render bare {TOKEN} text with no
  // category color and the footer would read "No sensitive values detected"
  // over a fully-scrubbed document (#185). Disabled mode is raw passthrough —
  // no tokens, no protected count — so it keeps the empty list.
  const previewTokens = useMemo(() => {
    if (disabled) return tokens;
    const fileTokens = files.flatMap((f) => (!f.error && f.tokens ? f.tokens : []));
    return mergeTokenSources(tokens, fileTokens);
  }, [tokens, files, disabled]);

  const runs = useMemo(() => {
    // Tokenized preview when screening; raw passthrough text when Disabled.
    return tokenizeForRender(scrubbed, previewTokens);
  }, [scrubbed, previewTokens]);

  const categories = useMemo(() => {
    const seen: string[] = [];
    for (const t of previewTokens) {
      if (!seen.includes(t.category)) seen.push(t.category);
    }
    return seen;
  }, [previewTokens]);

  // Left-pane readout for file uploads: the extracted (pre-scrub) text of every
  // attached file. The composer <textarea> only holds typed input, so without
  // this a PDF/file-only upload leaves the "Your text" pane blank with nothing
  // to read or review (#185). Shown read-only when the composer is empty.
  const fileText = useMemo(() => {
    const parts: string[] = [];
    for (const f of files) {
      if (f.error || typeof f.original !== 'string' || f.original.length === 0) continue;
      parts.push(files.length > 1 ? `--- ${f.name} ---\n${f.original}` : f.original);
    }
    return parts.join('\n\n');
  }, [files]);
  const showFileText = !composerText.trim() && fileText.length > 0;

  const credCount = credentialSnippets.length;
  const protectedCount = previewTokens.length;

  const replyTokens = useMemo(() => {
    // Merge via shared utility (current + cross-session union) so deanon resolves
    // tokens minted on prior turns. Single impl for #92.
    return mergeTokenSources(tokens, tokenUnion);
  }, [tokens, tokenUnion]);

  // ── Source / rendered HTML preview (ported from PreviewPane.tsx) ────────────
  // Only an actual HTML file's scrubbed content is renderable — the combined
  // tokenized stream is never fed to the iframe. Mirrors PreviewPane gating:
  // the toggle is only meaningful when there's a primary HTML file with scrubbed
  // content (payloadKind is html-dominant or mixed). When unavailable we pin the
  // effective mode to 'source' so a stale 'rendered' pick can't blank the panel.
  const payloadKind = useMemo(
    () => getPayloadKind({ composerText, files }),
    [composerText, files],
  );
  const primaryHtmlFile = useMemo(() => pickPrimaryHtmlFile(files), [files]);
  const canRenderHtml =
    payloadKind !== 'text' && !!primaryHtmlFile?.scrubbed && !empty;
  const effectivePreviewMode: PreviewMode = canRenderHtml ? previewMode : 'source';
  const otherFileCount = files.filter(
    (f) => !f.error && f !== primaryHtmlFile,
  ).length;
  // Merge current-turn tokens with the cross-session union so the iframe can
  // resolve realValues for tokens minted on prior turns (same as replyTokens).
  const renderedTokens = useMemo(
    () => mergeTokenSources(tokens, tokenUnion),
    [tokens, tokenUnion],
  );

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  const onCopy = useCallback(() => {
    if (!scrubbed) return;
    navigator.clipboard?.writeText(scrubbed).then(
      () => {
        setCopied(true);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 2000);
        pushToast('success', disabled ? 'Raw text copied (screening disabled)' : 'Scrubbed text copied');
      },
      (err) => pushToast('error', `Copy failed: ${err instanceof Error ? err.message : String(err)}`),
    );
  }, [scrubbed, pushToast, disabled]);

  const onSend = useCallback(() => {
    if (blocked || empty || isStreaming || previewUntrustworthy) return;
    // #84 option A: confirm-before-Send while disabled (raw leaves the machine).
    if (disabled) {
      const ok = globalThis.confirm(
        'Screening is DISABLED — emergency bypass.\n\n' +
          'Your text will leave this machine unmodified (no tokens, no redaction). ' +
          'This matches the Claude Code hook no-op.\n\n' +
          'Send raw text to Claude anyway?',
      );
      if (!ok) return;
    }
    void send();
  }, [blocked, empty, isStreaming, previewUntrustworthy, disabled, send]);

  const onNewMessage = useCallback(() => {
    resetConversation();
    setComposerText('');
  }, [resetConversation, setComposerText]);

  const replyDisplay = phase === 'streaming' ? assistantStreaming : lastAssistant;

  return (
    <div className="flex h-full min-h-0 flex-col" style={{ padding: '8px 0 0' }}>
      {/* two-panel + seam row */}
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* ── LEFT: input ─────────────────────────────────────────────────── */}
        <section className="ps-panel flex min-w-0 flex-1 flex-col">
          <div
            className="flex items-center justify-between gap-2 px-4 py-3"
            style={{ borderBottom: '1px solid var(--border)' }}
          >
            <span className="flex items-center gap-2">
              <FileText size={15} className="text-text-faint" aria-hidden="true" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-text-dim">
                Your text — stays on {YOUR_DEVICE}
              </span>
            </span>
            {!empty && (
              <button
                type="button"
                onClick={() => setComposerText('')}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-text-dim hover:bg-surface-2 hover:text-text"
              >
                <X size={13} aria-hidden="true" /> Clear
              </button>
            )}
          </div>
          {showFileText ? (
            // Read-only extracted-text view for file-only uploads (#185). The
            // scrubbed/tokenized version renders in the right panel; this is the
            // pre-scrub source so the upload is actually reviewable. Typing (or
            // clearing the files) swaps back to the editable composer.
            <div
              className="ps-mono min-h-0 flex-1 overflow-auto"
              aria-label="Extracted file text (read-only)"
              style={{
                padding: 16,
                fontSize: 12.5,
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                color: 'var(--text-dim)',
              }}
            >
              {fileText}
            </div>
          ) : (
            <textarea
              ref={taRef}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onContextMenu={(e) => {
                const ta = taRef.current;
                if (!ta) return;
                const sel = composerText.slice(ta.selectionStart, ta.selectionEnd).trim();
                if (!sel) return; // empty selection → let native menu
                e.preventDefault();
                openCtxMenu(e.clientX, e.clientY, sel);
              }}
              spellCheck={false}
              autoComplete="off"
              aria-label="Text to scrub"
              placeholder="Paste or type text containing sensitive data…"
              className="ps-mono min-h-0 flex-1"
              style={{
                padding: 16,
                fontSize: 12.5,
                lineHeight: 1.7,
                border: 0,
                background: 'transparent',
                color: 'var(--text-dim)',
                resize: 'none',
              }}
            />
          )}
          {/* Drag-and-drop / browse file scrubbing — restored after the Flow
              redesign dropped the old Composer's FileDropZone. Reads/writes the
              same store surface (files / addFiles / removeFile); the scrubbed
              file content is folded into buildPayload so the preview + Send pick
              it up. xlsx/csv drops route through the XlsxColumnReview modal
              (mounted in App.tsx). */}
          <div className="px-4 pb-3 pt-1">
            <FileDropZone />
          </div>
        </section>

        {/* ── SEAM ─────────────────────────────────────────────────────────── */}
        <div className="flex w-[56px] flex-none items-center justify-center" aria-hidden="true">
          <div
            className="grid h-[38px] w-[38px] place-items-center rounded-full"
            style={{
              background: blocked ? 'var(--danger)' : 'var(--acc)',
              boxShadow: '0 4px 14px var(--acc-tint)',
            }}
          >
            {blocked ? (
              <AlertTriangle size={20} color="#fff" strokeWidth={2} />
            ) : (
              <ArrowRight size={20} color="var(--acc-ink)" strokeWidth={2} />
            )}
          </div>
        </div>

        {/* ── RIGHT: scrubbed output / reply ───────────────────────────────── */}
        <section
          className="ps-panel flex min-w-0 flex-1 flex-col"
          style={{ borderColor: blocked ? 'var(--danger-border)' : 'var(--acc-line)' }}
        >
          {phase === 'compose' ? (
            <>
              <div
                className="flex items-center justify-between gap-2 px-4 py-3"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <span className="flex items-center gap-2" role={scrubFailed ? 'alert' : undefined}>
                  {blocked || scrubFailed ? (
                    <ShieldAlert size={15} color="var(--danger)" aria-hidden="true" />
                  ) : (
                    <Shield size={15} color={scrubbing ? 'var(--text-dim)' : 'var(--acc)'} aria-hidden="true" />
                  )}
                  <span
                    className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                    style={{
                      color: blocked || scrubFailed
                        ? 'var(--danger)'
                        : scrubbing
                          ? 'var(--text-dim)'
                          : 'var(--acc)',
                    }}
                  >
                    {/* #83/#84: credential block > scrub failed > scrubbing > disabled passthrough > safe */}
                    {blocked
                      ? 'Cannot send'
                      : scrubFailed
                        ? 'Scrub failed'
                        : scrubbing
                          ? 'Scrubbing…'
                          : disabled
                            ? 'Passthrough — not scrubbed'
                            : 'Safe to send'}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {/* Source vs rendered-HTML toggle — only shown when there is an
                      HTML file with scrubbed content to render (mirrors the old
                      PreviewPane gating). Bound to the store; this is the user
                      override over App.tsx's payload-kind auto-default. */}
                  {canRenderHtml && (
                    <Segmented<PreviewMode>
                      label="Preview mode"
                      value={effectivePreviewMode}
                      onChange={setPreviewMode}
                      options={[
                        { value: 'source', label: 'Source', icon: <Code2 size={12} aria-hidden="true" /> },
                        { value: 'rendered', label: 'Rendered', icon: <Eye size={12} aria-hidden="true" /> },
                      ]}
                    />
                  )}
                  <button
                    type="button"
                    onClick={onCopy}
                    disabled={!scrubbed || previewUntrustworthy}
                    aria-label="Copy scrubbed text"
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-text-dim enabled:hover:bg-surface-2 enabled:hover:text-text disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {blocked && (
                <div
                  className="flex items-center gap-2"
                  style={{
                    margin: 12,
                    marginBottom: 0,
                    padding: '9px 12px',
                    borderRadius: 9,
                    background: 'var(--danger-bg)',
                    border: '1px solid var(--danger-border)',
                  }}
                  role="alert"
                >
                  <ShieldAlert size={15} color="var(--danger)" aria-hidden="true" />
                  <span style={{ fontSize: 12, color: 'var(--danger)', fontWeight: 600 }}>
                    Credential detected — remove it to send. Credentials are never tokenized.
                  </span>
                </div>
              )}

              {/* #185: the LLM judge runs on uploads and files its findings to
                  the Review queue on a different page. Surface that in-context so
                  a document upload doesn't silently hide suggestions elsewhere. */}
              {files.length > 0 && (isJudging || reviewItems.length > 0) && (
                <div
                  className="mx-3 mt-3 flex items-center gap-2.5 rounded-[9px] px-3 py-2"
                  style={{ background: 'var(--acc-tint)', border: '1px solid var(--acc-line)' }}
                  role={reviewItems.length > 0 ? undefined : 'status'}
                >
                  <Sparkles size={15} color="var(--acc)" aria-hidden="true" />
                  {isJudging && reviewItems.length === 0 ? (
                    <span className="text-[12px] font-medium text-acc">
                      The judge is analyzing this document…
                    </span>
                  ) : (
                    <>
                      <span className="flex-1 text-[12px] font-medium text-acc">
                        The judge flagged {reviewItems.length} item
                        {reviewItems.length === 1 ? '' : 's'} to review
                        {isJudging ? ' (still analyzing…)' : ''} — on the Review page.
                      </span>
                      <button
                        type="button"
                        onClick={() => setRoute('review')}
                        className="flex flex-none items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold"
                        style={{ background: 'var(--acc)', color: 'var(--acc-ink)' }}
                      >
                        Review <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>
              )}

              {effectivePreviewMode === 'rendered' && primaryHtmlFile?.scrubbed ? (
                <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-3">
                  {payloadKind === 'mixed' && (
                    <p className="text-[10.5px] text-text-faint">
                      Rendering{' '}
                      <span className="ps-mono text-text-dim">{primaryHtmlFile.name}</span>
                      {otherFileCount > 0 &&
                        ` · ${otherFileCount} other file${otherFileCount === 1 ? '' : 's'} in source`}
                    </p>
                  )}
                  <div className="min-h-0 flex-1">
                    <HtmlRenderedView
                      html={primaryHtmlFile.scrubbed}
                      tokens={renderedTokens}
                    />
                  </div>
                </div>
              ) : (
                <div
                  className="ps-mono min-h-0 flex-1 overflow-auto"
                  style={{
                    padding: 16,
                    fontSize: 12.5,
                    lineHeight: 2,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: 'var(--text)',
                  }}
                >
                  {empty ? (
                    <span className="text-text-faint">Tokens will appear here as you type.</span>
                  ) : (
                    <>
                      {runs.map((r, i) =>
                        r.type === 'text' ? (
                          <Fragment key={i}>{r.text}</Fragment>
                        ) : (
                          <Pill key={i} run={r} />
                        ),
                      )}
                      {/* Inline credential "blocked" chips appended so the user sees
                          each detected credential without exposing its real value. */}
                      {blocked &&
                        credentialSnippets.map((_, i) => (
                          <Fragment key={`cred-${i}`}>
                            {' '}
                            <BlockedChip />
                          </Fragment>
                        ))}
                    </>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className="flex items-center justify-between gap-2 px-4 py-3"
                style={{ borderBottom: '1px solid var(--border)' }}
              >
                <span className="flex items-center gap-2">
                  <Sparkles size={15} color="var(--acc)" aria-hidden="true" />
                  <span
                    className="text-[11px] font-semibold uppercase tracking-[0.06em]"
                    style={{ color: 'var(--acc)' }}
                  >
                    {phase === 'streaming' ? 'Claude · replying…' : 'Claude'}
                  </span>
                </span>
                <Segmented<'real' | 'wire'>
                  label="Reply view"
                  value={showRawTokens ? 'wire' : 'real'}
                  onChange={(v) => setShowRawTokens(v === 'wire')}
                  options={[
                    { value: 'real', label: 'Real', icon: <Eye size={12} aria-hidden="true" /> },
                    { value: 'wire', label: 'Wire', icon: <ScanLine size={12} aria-hidden="true" /> },
                  ]}
                />
              </div>
              <div
                className="ps-mono min-h-0 flex-1 overflow-auto"
                style={{
                  padding: 16,
                  fontSize: 12.5,
                  lineHeight: 1.9,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  color: 'var(--text)',
                }}
              >
                <ReplyView
                  text={replyDisplay}
                  tokens={replyTokens}
                  showWire={showRawTokens}
                  streaming={phase === 'streaming'}
                />
                {streamError && (
                  <div
                    className="mt-3 flex items-start gap-2 rounded-md p-2 text-xs"
                    style={{
                      border: '1px solid var(--danger-border)',
                      background: 'var(--danger-bg)',
                      color: 'var(--danger)',
                    }}
                    role="alert"
                  >
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="font-mono">{streamError}</span>
                  </div>
                )}
              </div>
              <div
                className="flex items-center gap-2 px-4 py-2.5 text-[11px] text-text-faint"
                style={{ borderTop: '1px solid var(--border)' }}
              >
                <Lock size={12} aria-hidden="true" />
                {showRawTokens
                  ? 'Wire view — exact bytes sent to Claude — only tokens.'
                  : 'Real view — deanonymized for you. Claude only ever saw the tokens.'}
              </div>
            </>
          )}
        </section>
      </div>

      {/* ── FOOTER ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-4" style={{ padding: '14px 2px 4px' }}>
        <div className="flex min-h-[30px] flex-wrap items-center gap-2.5">
          {protectedCount > 0 ? (
            <>
              <span className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-text">
                <CheckCircle2 size={15} color="var(--ok)" aria-hidden="true" />
                {protectedCount} item{protectedCount === 1 ? '' : 's'} protected
              </span>
              <span
                aria-hidden="true"
                className="self-center"
                style={{ width: 1, height: 16, background: 'var(--border-2)' }}
              />
              {categories.slice(0, 5).map((c) => (
                <CatPill key={c} cat={c} />
              ))}
              {credCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    background: 'var(--danger-bg)',
                    color: 'var(--danger)',
                    borderColor: 'var(--danger-border)',
                  }}
                >
                  <AlertTriangle size={11} aria-hidden="true" /> {credCount} credential
                  {credCount === 1 ? '' : 's'}
                </span>
              )}
            </>
          ) : (
            <span className="text-[12px] text-text-faint">
              {disabled
                ? 'Screening disabled — emergency bypass; text passes through untouched.'
                : 'No sensitive values detected yet.'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {phase === 'done' ? (
            <button
              type="button"
              onClick={onNewMessage}
              className="flex items-center gap-1.5 rounded-lg px-[18px] font-medium text-acc"
              style={{ height: 42, background: 'var(--acc-tint)' }}
            >
              <Plus size={15} aria-hidden="true" /> New message
            </button>
          ) : phase === 'streaming' ? (
            <button
              type="button"
              onClick={abortSend}
              aria-label="Stop streaming"
              className="flex items-center gap-1.5 rounded-lg border border-border px-[18px] font-medium text-text-dim hover:bg-surface-2 hover:text-text"
              style={{ height: 42 }}
            >
              <X size={15} aria-hidden="true" /> Stop
            </button>
          ) : (
            <>
              <span
                className="max-w-[150px] text-right text-[11.5px] leading-tight text-text-faint"
              >
                {blocked
                  ? 'Send disabled while a credential is present.'
                  : disabled
                    ? 'Raw text will leave this device.'
                    : `Tokens stay on ${YOUR_DEVICE}.`}
              </span>
              <button
                type="button"
                disabled={blocked || empty || previewUntrustworthy}
                onClick={onSend}
                className="flex items-center gap-1.5 rounded-lg px-5 text-[14px] font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  height: 42,
                  background: disabled ? 'var(--danger)' : 'var(--acc)',
                  color: disabled ? '#fff' : 'var(--acc-ink)',
                }}
                title={
                  blocked
                    ? 'Send disabled — credential present'
                    : empty
                      ? 'Nothing to send'
                      : disabled
                        ? 'Send raw text (screening disabled) — confirm required'
                        : 'Send scrubbed text to Claude'
                }
              >
                <Send size={16} aria-hidden="true" /> {disabled ? 'Send raw' : 'Send to Claude'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Header-right controls for the Scrub route: a claude-ready status chip + the
 * Observe/Enforce/Disabled screening-mode segmented control (#84: true Disabled
 * state — no coerce-to-Observe). Exported so App composes it into Shell
 * `headerRight`. */
export function ScrubHeaderRight({
  mode,
  setMode,
}: {
  mode: ScreenMode;
  setMode: (m: ScreenMode) => void;
}): JSX.Element {
  const found = useStore((s) => s.settings?.claude_code.found);
  const version = useStore((s) => s.settings?.claude_code.version);
  return (
    <>
      <span
        className="flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1 text-[12px] font-medium"
        style={{ color: found ? 'var(--ok)' : 'var(--danger)' }}
        title={found ? `Claude Code ${version ?? ''} ready` : 'Claude Code not found'}
      >
        {found ? (
          <Check size={14} color="var(--ok)" aria-hidden="true" />
        ) : (
          <AlertTriangle size={14} color="var(--danger)" aria-hidden="true" />
        )}
        {found ? 'claude ready' : 'claude missing'}
      </span>
      <Segmented<ScreenMode>
        label="Screening mode"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'observe', label: 'Observe' },
          { value: 'enforce', label: 'Enforce' },
          { value: 'disabled', label: 'Disabled' },
        ]}
      />
    </>
  );
}

export type { ScreenMode };
