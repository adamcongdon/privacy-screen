/**
 * Ollama as a judge runtime.
 *
 * Ollama serves the same OpenAI-compatible endpoint as llama-server, so the
 * judge reuses `LlamaServerClient` with a model name. What differs is that
 * Ollama can also front *cloud* models: the request goes to loopback, and
 * Ollama forwards it to its own servers. A loopback check alone would miss
 * that, so every judge run asks Ollama where the model runs first.
 */

import { isLoopbackEndpoint } from './llm-client';

export const OLLAMA_DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';

/** Long enough for an Ollama that is busy loading another model. */
const LOOKUP_TIMEOUT_MS = 10_000;

/** `name:cloud` or `name:120b-cloud` — a tag that runs on Ollama's servers. */
export function isOllamaCloudTag(model: string): boolean {
  return /[:-]cloud$/i.test(model.trim());
}

export type OllamaModelCheck =
  | { ok: true }
  | { ok: false; reason: 'endpoint_not_loopback' | 'cloud_model' | 'ollama_unreachable' | 'model_not_installed' };

/**
 * Is `model` installed on this machine's Ollama, and does it run here?
 * Sends only the model name. Never throws.
 */
export async function checkOllamaModel(
  endpoint: string,
  model: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = LOOKUP_TIMEOUT_MS,
): Promise<OllamaModelCheck> {
  if (!isLoopbackEndpoint(endpoint)) return { ok: false, reason: 'endpoint_not_loopback' };
  if (isOllamaCloudTag(model)) return { ok: false, reason: 'cloud_model' };

  let res: Response;
  let info: unknown;
  try {
    res = await fetchImpl(`${endpoint.replace(/\/+$/, '')}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 404) return { ok: false, reason: 'model_not_installed' };
    if (!res.ok) return { ok: false, reason: 'ollama_unreachable' };
    info = await res.json();
  } catch {
    return { ok: false, reason: 'ollama_unreachable' };
  }
  // A cloud model copied to a local-looking name still carries its remote host.
  // Anything that doesn't name a weights format on disk is refused as well: an
  // answer we can't read is no proof that the text would stay here.
  const m = info as { remote_host?: unknown; remote_model?: unknown; details?: { format?: unknown } } | null;
  const local = typeof m?.details?.format === 'string' && m.details.format !== '';
  if (m?.remote_host || m?.remote_model || !local) return { ok: false, reason: 'cloud_model' };
  return { ok: true };
}
