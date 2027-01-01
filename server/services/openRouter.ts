import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from '../db/index.js';

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenRouterCallOptions {
  apiKey: string;
  model: string;
  messages: OpenRouterMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export interface OpenRouterResult {
  content: string;
  model: string;
  finishReason: string | null;
}

export const DEFAULT_OPENROUTER_MAX_TOKENS = 4096;
export const MIN_OPENROUTER_MAX_TOKENS = 512;
export const MAX_OPENROUTER_MAX_TOKENS = 32768;

export class OpenRouterTokenLimitError extends Error {
  readonly code = 'token_limit' as const;
  readonly maxTokens: number;

  constructor(maxTokens: number, message?: string) {
    super(
      message ??
        `The model hit the max output token limit (${maxTokens} tokens) before finishing its reply. Ask a parent to increase Max Output Tokens in Parent Dashboard -> Settings.`
    );
    this.name = 'OpenRouterTokenLimitError';
    this.maxTokens = maxTokens;
  }
}

export function clampOpenRouterMaxTokens(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_OPENROUTER_MAX_TOKENS;
  return Math.min(MAX_OPENROUTER_MAX_TOKENS, Math.max(MIN_OPENROUTER_MAX_TOKENS, Math.round(value)));
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export function getOpenRouterConfig(db: DatabaseSync): {
  apiKey: string;
  model: string;
  maxTokens: number;
  maxReviewTurns: number;
} {
  const apiKey = (getSetting(db, 'openrouter_api_key') || process.env.OPENROUTER_API_KEY || '').trim();
  const model = (
    getSetting(db, 'openrouter_model') ||
    process.env.OPENROUTER_MODEL ||
    'anthropic/claude-sonnet-4'
  ).trim();
  const rawMaxTokens = Number.parseInt(
    getSetting(db, 'openrouter_max_tokens') ||
      process.env.OPENROUTER_MAX_TOKENS ||
      String(DEFAULT_OPENROUTER_MAX_TOKENS),
    10
  );
  const maxTokens = clampOpenRouterMaxTokens(rawMaxTokens);
  const rawTurns = Number.parseInt(getSetting(db, 'max_review_turns') || '8', 10);
  const maxReviewTurns = Number.isFinite(rawTurns) ? Math.min(20, Math.max(3, rawTurns)) : 8;
  return { apiKey, model, maxTokens, maxReviewTurns };
}

export async function callOpenRouter(options: OpenRouterCallOptions): Promise<OpenRouterResult> {
  if (!options.apiKey) {
    throw new Error(
      'OpenRouter API key is not configured. Please ask a parent to add it in /parent Settings.'
    );
  }

  const effectiveMaxTokens = options.maxTokens ?? DEFAULT_OPENROUTER_MAX_TOKENS;

  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
    temperature: options.temperature ?? 0.5,
    max_tokens: effectiveMaxTokens
  };

  if (options.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const makeRequest = async (payload: Record<string, unknown>) =>
    fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://localhost:3000',
        'X-Title': 'Astronomy Learning Studio'
      },
      body: JSON.stringify(payload)
    });

  let response = await makeRequest(body);

  // Some OpenRouter models reject response_format: json_object — retry cleanly without it
  if (!response.ok && options.jsonMode && response.status === 400) {
    const fallbackBody = { ...body };
    delete fallbackBody.response_format;
    response = await makeRequest(fallbackBody);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    let message = `OpenRouter returned HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(errorText) as { error?: { message?: string } };
      if (parsed.error?.message) {
        message = `OpenRouter error: ${parsed.error.message}`;
      }
    } catch {
      if (errorText) message = `${message}: ${errorText.slice(0, 200)}`;
    }
    throw new Error(message);
  }

  const data = (await response.json()) as {
    model?: string;
    choices?: { finish_reason?: string | null; message?: { content?: string | null } }[];
  };
  const choice = data.choices?.[0];
  const finishReason = choice?.finish_reason ?? null;
  const content = choice?.message?.content?.trim();
  if (!content) {
    if (finishReason === 'length') {
      throw new OpenRouterTokenLimitError(effectiveMaxTokens);
    }
    throw new Error('OpenRouter returned an empty response.');
  }

  return {
    content,
    model: data.model || options.model,
    finishReason
  };
}

export async function testOpenRouterConnection(
  apiKey: string,
  model: string
): Promise<{ ok: boolean; model: string; reply: string }> {
  const result = await callOpenRouter({
    apiKey,
    model,
    messages: [
      { role: 'system', content: 'Respond with the single word: Ready' },
      { role: 'user', content: 'Connection check.' }
    ],
    temperature: 0,
    maxTokens: 20,
    jsonMode: false
  });
  return { ok: true, model: result.model, reply: result.content };
}
