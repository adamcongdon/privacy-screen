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

const LOOKUP_TIMEOUT_MS = 2_000;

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
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (res.status === 404) return { ok: false, reason: 'model_not_installed' };
    if (!res.ok) return { ok: false, reason: 'ollama_unreachable' };
    info = await res.json();
  } catch {
    return { ok: false, reason: 'ollama_unreachable' };
  }
  // A cloud model copied to a local-looking name still carries its remote host.
  const remote = info as { remote_host?: unknown; remote_model?: unknown } | null;
  if (remote?.remote_host || remote?.remote_model) return { ok: false, reason: 'cloud_model' };
  return { ok: true };
}
