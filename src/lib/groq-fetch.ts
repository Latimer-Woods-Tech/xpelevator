/**
 * Minimal Groq API client using fetch (Cloudflare Workers compatible)
 */

import { fallbackChain, isModelUnavailableError } from './model-fallback';
import { getRuntimeEnv } from './runtime-env';
import { log } from './log';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  /** Keep live conversational turns snappy on reasoning models (e.g. gpt-oss-*). */
  reasoning_effort?: 'low' | 'medium' | 'high';
}

/**
 * Groq token-usage block (OpenAI-compatible field names). Returned on every
 * non-streaming completion, and on the terminal chunk of a stream when
 * `stream_options.include_usage` is set. Persisted per reply turn (R-132, #155)
 * so per-turn LLM spend becomes a durable, queryable record.
 */
export interface GroqTokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/** Runtime guard: a value is a usable token-usage block (three finite numbers). */
export function isGroqTokenUsage(v: unknown): v is GroqTokenUsage {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.prompt_tokens === 'number' &&
    Number.isFinite(o.prompt_tokens) &&
    typeof o.completion_tokens === 'number' &&
    Number.isFinite(o.completion_tokens) &&
    typeof o.total_tokens === 'number' &&
    Number.isFinite(o.total_tokens)
  );
}

/**
 * Bounded recursive search for the FIRST usage-shaped block anywhere inside a
 * parsed streaming chunk. The canonical locations are tried first by
 * {@link pickStreamTokenUsage}; this is the last-resort net that tolerates a
 * location Groq has not used before, so a future shift of the token block
 * cannot silently null per-turn spend again (the R-132 / #155 failure mode).
 *
 * Depth is capped (Groq chunks are shallow) and the search is read-only. A
 * usage block is identified structurally by {@link isGroqTokenUsage}, so a
 * `prompt_tokens`-only partial or a `*_tokens_details` sub-object is not
 * mistaken for the real block.
 */
function deepFindTokenUsage(value: unknown, depth = 0): GroqTokenUsage | null {
  if (depth > 6 || typeof value !== 'object' || value === null) return null;
  if (isGroqTokenUsage(value)) return value;
  for (const v of Object.values(value as Record<string, unknown>)) {
    if (v && typeof v === 'object') {
      const found = deepFindTokenUsage(v, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Pull the token-usage block from a streaming chunk, tolerating every shape Groq
 * uses for it (R-132, #155).
 *
 * Groq emits the terminal usage block at the OpenAI-compatible top-level `usage`
 * (what `stream_options.include_usage` documents) OR nested under its vendor
 * `x_groq.usage` envelope — and which one carries it varies by model and has
 * shifted over time. Reading only `parsed.usage` meant a shift to the `x_groq`
 * envelope silently nulled per-turn spend with no code change and no unit-test
 * signal — exactly the regression the live scoring canary caught on 2026-10-05
 * (alert #278). PR #295 added `x_groq.usage`; the canary stayed red on the live
 * `openai/gpt-oss-*` stream, so the block is reaching NEITHER named location.
 * We therefore try the two canonical locations first (preserving their
 * precedence) and fall back to a bounded recursive scan for a usage-shaped
 * block anywhere in the chunk — robust to whatever nesting the live models use.
 *
 * @returns the usage block, or `null` when no location carries a valid one.
 */
export function pickStreamTokenUsage(parsed: unknown): GroqTokenUsage | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const o = parsed as Record<string, unknown>;
  if (isGroqTokenUsage(o.usage)) return o.usage;
  const xGroq = o.x_groq;
  if (typeof xGroq === 'object' && xGroq !== null) {
    const nested = (xGroq as Record<string, unknown>).usage;
    if (isGroqTokenUsage(nested)) return nested;
  }
  // Last resort: a location neither name covers (the live #278/#296 shape).
  return deepFindTokenUsage(o);
}

export interface ChatCompletionResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: string;
      content: string;
    };
    finish_reason: string;
  }>;
  usage?: GroqTokenUsage;
}

/**
 * A non-OK Groq HTTP response, carrying the parsed `status` + raw `body` so
 * callers (and the model-fallback ladder) can classify it without re-parsing a
 * message string. The `message` keeps the historical `Groq API error: <status>
 * - <body>` shape so existing log/grep expectations are unchanged; `status` is
 * additionally surfaced as a field (the `/api/debug/groq` diagnostic already
 * reads `error.status`).
 */
export class GroqApiError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string) {
    super(`Groq API error: ${status} - ${body}`);
    this.name = 'GroqApiError';
    this.status = status;
    this.body = body;
  }

  /** True when a DIFFERENT model might succeed (decommissioned / unknown id). */
  get isModelUnavailable(): boolean {
    return isModelUnavailableError(this.status, this.body);
  }
}

const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const CF_AI_GATEWAY_ROOT_RE =
  /^https:\/\/gateway\.ai\.cloudflare\.com\/v1\/[^/]+\/[^/]+$/i;

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Normalize a Groq base URL. When given a bare Cloudflare AI Gateway root URL
 * (`https://gateway.ai.cloudflare.com/v1/<account>/<gateway>`), append `/groq`
 * so `/chat/completions` routes to the Groq provider endpoint instead of 404ing.
 */
function normalizeGroqBaseUrl(url: string): string {
  const normalized = normalizeBaseUrl(url);
  if (CF_AI_GATEWAY_ROOT_RE.test(normalized)) {
    return `${normalized}/groq`;
  }
  return normalized;
}

export interface CrossProviderFallback {
  baseURL: string;
  apiKey: string;
  model: string;
}

export interface GroqFetchClientOptions {
  baseURL?: string;
  crossProviderFallback?: CrossProviderFallback;
}

interface CompletionTarget {
  model: string;
  baseURL: string;
  apiKey: string;
  isGroqGateway: boolean;
}

export class GroqFetchClient {
  private apiKey: string;
  private baseURL: string;
  private crossProviderFallback?: CrossProviderFallback;

  constructor(apiKey: string, options?: GroqFetchClientOptions) {
    this.apiKey = apiKey;
    const configuredBaseUrl = options?.baseURL ? normalizeGroqBaseUrl(options.baseURL) : '';
    this.baseURL = configuredBaseUrl || DEFAULT_GROQ_BASE_URL;

    if (options?.crossProviderFallback) {
      const fbUrl = normalizeBaseUrl(options.crossProviderFallback.baseURL);
      const fbKey = options.crossProviderFallback.apiKey.trim();
      const fbModel = options.crossProviderFallback.model.trim();
      if (fbUrl && fbKey && fbModel) {
        this.crossProviderFallback = { baseURL: fbUrl, apiKey: fbKey, model: fbModel };
      }
    }
  }

  private buildTargets(primaryModel: string): CompletionTarget[] {
    const isGroqGateway = /^https:\/\/gateway\.ai\.cloudflare\.com\/v1\//i.test(this.baseURL);
    const targets: CompletionTarget[] = fallbackChain(primaryModel).map((model) => ({
      model,
      baseURL: this.baseURL,
      apiKey: this.apiKey,
      isGroqGateway,
    }));

    if (this.crossProviderFallback) {
      targets.push({
        model: this.crossProviderFallback.model,
        baseURL: this.crossProviderFallback.baseURL,
        apiKey: this.crossProviderFallback.apiKey,
        isGroqGateway: false,
      });
    }

    return targets;
  }

  private async safeFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      throw error instanceof Error ? error : new Error(`Fetch failed: ${String(error)}`);
    }
  }

  private shouldFailoverGatewayStatus(status: number): boolean {
    return status === 404 || status >= 500;
  }

  private async fetchWithGatewayFailover(
    target: CompletionTarget,
    init: RequestInit,
    mode: 'completion' | 'stream',
  ): Promise<Response> {
    const primaryUrl = `${target.baseURL}/chat/completions`;
    if (!target.isGroqGateway) {
      return this.safeFetch(primaryUrl, init);
    }

    let response: Response;
    try {
      response = await this.safeFetch(primaryUrl, init);
    } catch (error) {
      log('warn', 'ai.gateway_failover', {
        model: target.model,
        mode,
        reason: 'network_error',
        error: error instanceof Error ? error.message : String(error),
      });
      return this.safeFetch(`${DEFAULT_GROQ_BASE_URL}/chat/completions`, init);
    }

    if (this.shouldFailoverGatewayStatus(response.status)) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore body cancel errors on gateway failure responses
      }
      log('warn', 'ai.gateway_failover', {
        model: target.model,
        mode,
        status: response.status,
      });
      return this.safeFetch(`${DEFAULT_GROQ_BASE_URL}/chat/completions`, init);
    }

    return response;
  }

  async chatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    const targets = this.buildTargets(request.model);
    let lastError: unknown;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      try {
        const response = await this.fetchWithGatewayFailover(
          target,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${target.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ...request, model: target.model }),
          },
          'completion',
        );

        if (!response.ok) {
          throw new GroqApiError(response.status, await response.text());
        }

        const data = (await response.json()) as ChatCompletionResponse;
        const content = data?.choices?.[0]?.message?.content;
        const isEmpty = typeof content !== 'string' || content.trim().length === 0;

        if (isEmpty && i < targets.length - 1) {
          log('warn', 'ai.empty_completion_fallback', {
            from: target.model,
            to: targets[i + 1].model,
          });
          continue;
        }

        return data;
      } catch (error) {
        lastError = error;
        const canFallback =
          error instanceof GroqApiError &&
          error.isModelUnavailable &&
          i < targets.length - 1;
        if (!canFallback) throw error;
        log('warn', 'ai.model_fallback', {
          from: target.model,
          to: targets[i + 1].model,
          status: error.status,
        });
      }
    }

    throw lastError;
  }

  /**
   * List the model ids Groq currently offers (`GET /v1/models`). Not billable:
   * no completion is made. Used by the `/api/debug/groq` diagnostic to check
   * the credential AND that the model ids the app calls are still offered (a
   * decommissioned model leaves the key valid — the #248 outage). Throws a
   * {@link GroqApiError} on a non-OK response.
   */
  async listModels(): Promise<string[]> {
    const response = await this.safeFetch(`${this.baseURL}/models`, {
      headers: { 'Authorization': `Bearer ${this.apiKey}` },
    });

    if (!response.ok) {
      throw new GroqApiError(response.status, await response.text());
    }

    const parsed = (await response.json()) as { data?: Array<{ id?: unknown }> };
    return Array.isArray(parsed?.data)
      ? parsed.data.map((m) => m?.id).filter((id): id is string => typeof id === 'string')
      : [];
  }

  /**
   * Open the streaming connection for one target, throwing a {@link GroqApiError}
   * on a non-OK response (before any byte is read, so the caller may safely try
   * a fallback model). Returns the live `Response` for the reader loop.
   */
  private async openStream(
    request: ChatCompletionRequest,
    target: CompletionTarget,
  ): Promise<Response> {
    const response = await this.fetchWithGatewayFailover(
      target,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${target.apiKey}`,
          'Content-Type': 'application/json',
        },
        // `stream_options.include_usage` asks Groq to emit a terminal chunk (empty
        // choices) carrying the token `usage` block, so per-turn spend can be
        // metered without a second billable call (R-132, #155).
        body: JSON.stringify({
          ...request,
          model: target.model,
          stream: true,
          stream_options: { include_usage: true },
        }),
      },
      'stream',
    );

    if (!response.ok) {
      throw new GroqApiError(response.status, await response.text());
    }

    if (!response.body) {
      throw new Error('Response body is null');
    }

    return response;
  }

  /**
   * Max times to (re)open a streaming completion that CONNECTS (HTTP 200) but
   * yields ZERO content before `[DONE]`. A 200-with-empty-stream is NOT a 4xx
   * the model-fallback ladder classifies ({@link isModelUnavailableError}) — it
   * is a transient Groq generation hiccup (#304). Reopening the SAME model once
   * absorbs that blip; if the model remains persistently empty (#349), the
   * client falls back to the next model in `fallbackChain(request.model)` and
   * finally to the optional cross-provider OpenAI-compatible fallback.
   */
  private static readonly MAX_STREAM_ATTEMPTS = 2;

  async* chatCompletionStream(
    request: ChatCompletionRequest,
    onUsage?: (usage: GroqTokenUsage) => void,
  ): AsyncGenerator<string> {
    // Forward the terminal token-usage block to the sink at most once across all
    // attempts — a retried empty attempt must never double-count R-132/#155 spend.
    let usageForwarded = false;
    const forwardUsage = (usage: GroqTokenUsage): void => {
      if (onUsage && !usageForwarded) {
        usageForwarded = true;
        onUsage(usage);
      }
    };

    const targets = this.buildTargets(request.model);

    for (let targetIdx = 0; targetIdx < targets.length; targetIdx++) {
      const target = targets[targetIdx];

      for (let attempt = 1; attempt <= GroqFetchClient.MAX_STREAM_ATTEMPTS; attempt++) {
        let response: Response;
        try {
          response = await this.openStream(request, target);
        } catch (error) {
          const canFallback =
            error instanceof GroqApiError &&
            error.isModelUnavailable &&
            targetIdx < targets.length - 1;
          if (!canFallback) throw error;
          log('warn', 'ai.model_fallback', {
            from: target.model,
            to: targets[targetIdx + 1].model,
            status: error.status,
          });
          break;
        }

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let yieldedContent = false;
        let pendingWhitespace = '';

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
              if (line.startsWith('data: ')) {
                const data = line.substring(6).trim();
                if (data === '[DONE]') continue;

                try {
                  const parsed = JSON.parse(data);
                  const content = parsed.choices?.[0]?.delta?.content;
                  if (typeof content === 'string' && content.length > 0) {
                    if (!yieldedContent) {
                      // Hold leading whitespace until at least one non-whitespace
                      // token arrives so an all-whitespace stream switches cleanly
                      // without leaking partial whitespace to the caller (#349).
                      if (content.trim().length === 0) {
                        pendingWhitespace += content;
                      } else {
                        yieldedContent = true;
                        if (pendingWhitespace.length > 0) {
                          yield pendingWhitespace;
                          pendingWhitespace = '';
                        }
                        yield content;
                      }
                    } else {
                      yield content;
                    }
                  }
                  // The terminal usage chunk has empty `choices` + a token block
                  // carried at top-level `usage` OR under `x_groq.usage`; surface
                  // whichever is present via the sink without disturbing the
                  // content stream (R-132, #155 — see pickStreamTokenUsage).
                  const usage = pickStreamTokenUsage(parsed);
                  if (usage) forwardUsage(usage);
                } catch {
                  // Skip unparseable lines
                }
              }
            }
          }
        } finally {
          reader.releaseLock();
        }

        // Any non-whitespace content streamed → done (a partial stream is NOT
        // retried: content was already yielded and reopening would duplicate it).
        if (yieldedContent) return;

        if (attempt < GroqFetchClient.MAX_STREAM_ATTEMPTS) {
          log('warn', 'ai.stream_empty_retry', { model: target.model, attempt });
        } else if (targetIdx < targets.length - 1) {
          log('warn', 'ai.empty_stream_fallback', {
            from: target.model,
            to: targets[targetIdx + 1].model,
          });
        }
      }
    }
  }
}

/**
 * Get a Groq client with credentials and optional gateway/fallback config
 * resolved at REQUEST time via Cloudflare runtime bindings (with `process.env`
 * fallback for local dev).
 */
export function getGroqClient(): GroqFetchClient {
  const apiKey = getRuntimeEnv('GROQ_API_KEY');

  // Reject obviously-wrong build-time placeholder injected by CI
  if (!apiKey || apiKey.startsWith('dummy-')) {
    throw new Error('GROQ_API_KEY is not available in this runtime environment');
  }

  const baseURL = getRuntimeEnv('CF_AI_GATEWAY_URL');
  const fallbackURL = getRuntimeEnv('LLM_FALLBACK_URL');
  const fallbackApiKey = getRuntimeEnv('LLM_FALLBACK_API_KEY');
  const fallbackModel = getRuntimeEnv('LLM_FALLBACK_MODEL');

  const crossProviderFallback =
    fallbackURL && fallbackApiKey && fallbackModel
      ? { baseURL: fallbackURL, apiKey: fallbackApiKey, model: fallbackModel }
      : undefined;

  // Do NOT cache as a module-level singleton: always resolve config fresh so
  // CF secret rotation takes effect without redeployment.
  return new GroqFetchClient(apiKey, {
    ...(baseURL ? { baseURL } : {}),
    ...(crossProviderFallback ? { crossProviderFallback } : {}),
  });
}
