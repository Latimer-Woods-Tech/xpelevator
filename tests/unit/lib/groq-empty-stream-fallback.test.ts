/**
 * Unit tests for #349 empty-stream fallback, CF AI Gateway baseURL override,
 * and cross-provider OpenAI-compatible fallback in src/lib/groq-fetch.ts.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { logMock } = vi.hoisted(() => ({
  logMock: vi.fn(),
}));

vi.mock('@/lib/log', () => ({
  log: logMock,
}));

import { GroqFetchClient, getGroqClient } from '@/lib/groq-fetch';
import type { GroqTokenUsage } from '@/lib/groq-fetch';

function sseResponse(events: Array<unknown>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(enc.encode(`data: ${JSON.stringify(evt)}\n\n`));
      }
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

function emptyStream(): Response {
  return sseResponse([{ choices: [{ delta: { content: '' } }] }]);
}

function whitespaceStream(): Response {
  return sseResponse([
    { choices: [{ delta: { content: '   ' } }] },
    { choices: [{ delta: { content: '\n\n' } }] },
  ]);
}

function completionResponse(content: string, model = 'test'): Response {
  return new Response(
    JSON.stringify({
      id: 'cmpl-test',
      object: 'chat.completion',
      created: 0,
      model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function modelOfCall(mock: ReturnType<typeof vi.fn>, idx: number): string {
  return JSON.parse(mock.mock.calls[idx][1].body).model;
}

const ORIGINAL_ENV = { ...process.env };
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  process.env.GROQ_API_KEY = 'gsk_test_unit_key';
  delete process.env.CF_AI_GATEWAY_URL;
  delete process.env.LLM_FALLBACK_URL;
  delete process.env.LLM_FALLBACK_API_KEY;
  delete process.env.LLM_FALLBACK_MODEL;
  logMock.mockReset();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  Object.keys(process.env).forEach((k) => {
    if (!(k in ORIGINAL_ENV)) delete process.env[k];
  });
  Object.assign(process.env, ORIGINAL_ENV);
  vi.unstubAllGlobals();
});

describe('chatCompletionStream — #349 empty-stream model fallback', () => {
  it('falls back from openai/gpt-oss-120b to openai/gpt-oss-20b on HTTP 200 empty stream and yields tokens + usage', async () => {
    const usage: GroqTokenUsage = { prompt_tokens: 15, completion_tokens: 6, total_tokens: 21 };

    fetchMock
      .mockResolvedValueOnce(emptyStream()) // 120b attempt 1
      .mockResolvedValueOnce(emptyStream()) // 120b attempt 2 (single-model retry)
      .mockResolvedValueOnce(
        sseResponse([
          { choices: [{ delta: { content: 'Hello' } }] },
          { choices: [{ delta: { content: ' there' } }] },
          { choices: [], usage },
        ]),
      );

    const client = new GroqFetchClient('gsk_test_unit_key');
    const chunks: string[] = [];
    const capturedUsage: GroqTokenUsage[] = [];

    for await (const chunk of client.chatCompletionStream(
      { model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi' }] },
      (u) => capturedUsage.push(u),
    )) {
      chunks.push(chunk);
    }

    expect(chunks.join('')).toBe('Hello there');
    expect(capturedUsage).toEqual([usage]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(modelOfCall(fetchMock, 0)).toBe('openai/gpt-oss-120b');
    expect(modelOfCall(fetchMock, 1)).toBe('openai/gpt-oss-120b');
    expect(modelOfCall(fetchMock, 2)).toBe('openai/gpt-oss-20b');
    expect(logMock).toHaveBeenCalledWith('warn', 'ai.empty_stream_fallback', {
      from: 'openai/gpt-oss-120b',
      to: 'openai/gpt-oss-20b',
    });
  });

  it('treats whitespace-only stream deltas as empty and never yields partial whitespace before switching', async () => {
    fetchMock
      .mockResolvedValueOnce(whitespaceStream())
      .mockResolvedValueOnce(whitespaceStream())
      .mockResolvedValueOnce(
        sseResponse([{ choices: [{ delta: { content: 'Clean fallback' } }] }]),
      );

    const client = new GroqFetchClient('gsk_test_unit_key');
    const chunks: string[] = [];
    for await (const chunk of client.chatCompletionStream({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks.join('')).toBe('Clean fallback');
    expect(modelOfCall(fetchMock, 2)).toBe('openai/gpt-oss-20b');
  });
});

describe('chatCompletion — non-streaming empty-content fallback', () => {
  it('falls back to the next model when HTTP 200 returns empty or whitespace-only content', async () => {
    fetchMock
      .mockResolvedValueOnce(completionResponse('   \n\t ', 'openai/gpt-oss-120b'))
      .mockResolvedValueOnce(completionResponse('Recovered non-stream', 'openai/gpt-oss-20b'));

    const client = new GroqFetchClient('gsk_test_unit_key');
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Recovered non-stream');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(modelOfCall(fetchMock, 0)).toBe('openai/gpt-oss-120b');
    expect(modelOfCall(fetchMock, 1)).toBe('openai/gpt-oss-20b');
  });
});

describe('CF_AI_GATEWAY_URL baseURL override', () => {
  it('overrides baseURL from getGroqClient() and trims trailing slashes', async () => {
    process.env.CF_AI_GATEWAY_URL = 'https://gateway.ai.cloudflare.com/v1/acct/gw/groq///';
    fetchMock.mockResolvedValueOnce(completionResponse('via gateway'));

    const client = getGroqClient();
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('via gateway');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://gateway.ai.cloudflare.com/v1/acct/gw/groq/chat/completions',
    );
  });

  it('supports baseURL passed directly into GroqFetchClient constructor', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-120b' }] }), { status: 200 }),
    );

    const client = new GroqFetchClient('gsk_test_unit_key', {
      baseURL: 'https://gateway.ai.cloudflare.com/v1/acct/gw/groq/',
    });
    const models = await client.listModels();

    expect(models).toEqual(['openai/gpt-oss-120b']);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://gateway.ai.cloudflare.com/v1/acct/gw/groq/models',
    );
  });
});

describe('Cross-provider OpenAI-compatible fallback', () => {
  it('triggers when all Groq chain models return empty streams', async () => {
    process.env.LLM_FALLBACK_URL = 'https://api.openai.com/v1/';
    process.env.LLM_FALLBACK_API_KEY = 'sk-fallback-secret';
    process.env.LLM_FALLBACK_MODEL = 'gpt-4o-mini';

    const usage: GroqTokenUsage = { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 };

    fetchMock
      .mockResolvedValueOnce(emptyStream()) // 120b attempt 1
      .mockResolvedValueOnce(emptyStream()) // 120b attempt 2
      .mockResolvedValueOnce(emptyStream()) // 20b attempt 1
      .mockResolvedValueOnce(emptyStream()) // 20b attempt 2
      .mockResolvedValueOnce(
        sseResponse([
          { choices: [{ delta: { content: 'Cross-provider response' } }] },
          { choices: [], usage },
        ]),
      );

    const client = getGroqClient();
    const chunks: string[] = [];
    const capturedUsage: GroqTokenUsage[] = [];

    for await (const chunk of client.chatCompletionStream(
      { model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hi' }] },
      (u) => capturedUsage.push(u),
    )) {
      chunks.push(chunk);
    }

    expect(chunks.join('')).toBe('Cross-provider response');
    expect(capturedUsage).toEqual([usage]);
    expect(fetchMock).toHaveBeenCalledTimes(5);

    const [fallbackUrl, fallbackInit] = fetchMock.mock.calls[4];
    expect(fallbackUrl).toBe('https://api.openai.com/v1/chat/completions');
    expect(fallbackInit.headers.Authorization).toBe('Bearer sk-fallback-secret');
    expect(JSON.parse(fallbackInit.body).model).toBe('gpt-4o-mini');
    expect(logMock).toHaveBeenCalledWith('warn', 'ai.empty_stream_fallback', {
      from: 'openai/gpt-oss-20b',
      to: 'gpt-4o-mini',
    });
  });

  it('triggers in non-streaming chatCompletion when all Groq chain models return empty content', async () => {
    process.env.LLM_FALLBACK_URL = 'https://api.openai.com/v1';
    process.env.LLM_FALLBACK_API_KEY = 'sk-fallback-secret';
    process.env.LLM_FALLBACK_MODEL = 'gpt-4o-mini';

    fetchMock
      .mockResolvedValueOnce(completionResponse('', 'openai/gpt-oss-120b'))
      .mockResolvedValueOnce(completionResponse('   ', 'openai/gpt-oss-20b'))
      .mockResolvedValueOnce(completionResponse('Cross-provider ok', 'gpt-4o-mini'));

    const client = getGroqClient();
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Cross-provider ok');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('appends /groq automatically when CF_AI_GATEWAY_URL is a bare Cloudflare AI Gateway root URL', async () => {
    process.env.CF_AI_GATEWAY_URL = 'https://gateway.ai.cloudflare.com/v1/acct123/prime-self/';
    fetchMock.mockResolvedValueOnce(completionResponse('Live via gateway', 'openai/gpt-oss-20b'));

    const client = getGroqClient();
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Live via gateway');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://gateway.ai.cloudflare.com/v1/acct123/prime-self/groq/chat/completions',
    );
  });

  it('does not double-append /groq when CF_AI_GATEWAY_URL already includes /groq', async () => {
    process.env.CF_AI_GATEWAY_URL = 'https://gateway.ai.cloudflare.com/v1/acct123/prime-self/groq/';
    fetchMock.mockResolvedValueOnce(completionResponse('Live via gateway', 'openai/gpt-oss-20b'));

    const client = getGroqClient();
    await client.chatCompletion({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://gateway.ai.cloudflare.com/v1/acct123/prime-self/groq/chat/completions',
    );
  });
});

describe('Direct-Groq failover behind Cloudflare AI Gateway', () => {
  const GATEWAY_BASE = 'https://gateway.ai.cloudflare.com/v1/acct123/prime-self/groq';
  const DIRECT_URL = 'https://api.groq.com/openai/v1/chat/completions';

  it('fails over to direct Groq on gateway HTTP 404 for non-streaming chatCompletion', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockResolvedValueOnce(completionResponse('Direct recovery 404', 'openai/gpt-oss-20b'));

    const client = new GroqFetchClient('gsk_test_unit_key', { baseURL: GATEWAY_BASE });
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Direct recovery 404');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(`${GATEWAY_BASE}/chat/completions`);
    expect(fetchMock.mock.calls[1][0]).toBe(DIRECT_URL);
    expect(modelOfCall(fetchMock, 0)).toBe('openai/gpt-oss-20b');
    expect(modelOfCall(fetchMock, 1)).toBe('openai/gpt-oss-20b');
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'ai.gateway_failover',
      expect.objectContaining({
        model: 'openai/gpt-oss-20b',
        mode: 'completion',
        status: 404,
      }),
    );
  });

  it('fails over to direct Groq on gateway HTTP 502 for non-streaming chatCompletion', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }))
      .mockResolvedValueOnce(completionResponse('Direct recovery 502', 'openai/gpt-oss-20b'));

    const client = new GroqFetchClient('gsk_test_unit_key', { baseURL: GATEWAY_BASE });
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Direct recovery 502');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(`${GATEWAY_BASE}/chat/completions`);
    expect(fetchMock.mock.calls[1][0]).toBe(DIRECT_URL);
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'ai.gateway_failover',
      expect.objectContaining({
        model: 'openai/gpt-oss-20b',
        mode: 'completion',
        status: 502,
      }),
    );
  });

  it('fails over to direct Groq on gateway network error for non-streaming chatCompletion', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(completionResponse('Direct recovery net', 'openai/gpt-oss-20b'));

    const client = new GroqFetchClient('gsk_test_unit_key', { baseURL: GATEWAY_BASE });
    const res = await client.chatCompletion({
      model: 'openai/gpt-oss-20b',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0].message.content).toBe('Direct recovery net');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe(DIRECT_URL);
    expect(logMock).toHaveBeenCalledWith(
      'warn',
      'ai.gateway_failover',
      expect.objectContaining({
        model: 'openai/gpt-oss-20b',
        mode: 'completion',
        reason: 'network_error',
      }),
    );
  });

  it('fails over to direct Groq on gateway HTTP 404 and 502 for chatCompletionStream', async () => {
    for (const status of [404, 502]) {
      fetchMock.mockReset();
      logMock.mockReset();

      fetchMock
        .mockResolvedValueOnce(new Response(`Gateway ${status}`, { status }))
        .mockResolvedValueOnce(
          sseResponse([
            { choices: [{ delta: { content: `Stream ${status}` } }] },
          ]),
        );

      const client = new GroqFetchClient('gsk_test_unit_key', { baseURL: GATEWAY_BASE });
      const chunks: string[] = [];
      for await (const chunk of client.chatCompletionStream({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: 'hi' }],
      })) {
        chunks.push(chunk);
      }

      expect(chunks.join('')).toBe(`Stream ${status}`);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[0][0]).toBe(`${GATEWAY_BASE}/chat/completions`);
      expect(fetchMock.mock.calls[1][0]).toBe(DIRECT_URL);
      expect(logMock).toHaveBeenCalledWith(
        'warn',
        'ai.gateway_failover',
        expect.objectContaining({
          model: 'openai/gpt-oss-20b',
          mode: 'stream',
          status,
        }),
      );
    }
  });

  it('does NOT fail over a custom non-Cloudflare proxy URL to direct Groq', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Proxy 502', { status: 502 }));

    const client = new GroqFetchClient('gsk_test_unit_key', {
      baseURL: 'https://custom-proxy.internal.example/v1',
    });

    await expect(
      client.chatCompletion({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toThrow(/502/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://custom-proxy.internal.example/v1/chat/completions',
    );
  });
});
