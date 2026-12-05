import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { HttpError } from '../utils/http';

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
type TestProviders = {
  embed?: (text: string, taskType: EmbeddingTaskType) => Promise<number[]>;
  chat?: (system: string, prompt: string, maxTokens: number) => Promise<string>;
};

const gemini = env.GEMINI_API_KEY
  ? new GoogleGenAI({
    apiKey: env.GEMINI_API_KEY,
    httpOptions: {
      timeout: 30_000,
      // Disable the SDK's multi-attempt default so quota/rate-limit responses
      // are surfaced immediately and retry policy remains bounded here.
      retryOptions: { attempts: 1 },
    },
  })
  : null;

export const GEMINI_EMBEDDING_SPACE = `${env.GEMINI_EMBEDDING_MODEL}:${env.AI_EMBEDDING_DIMENSIONS}`;
let testProviders: TestProviders | undefined;

export function setTestProviders(providers: TestProviders | undefined) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Provider mocks are allowed only in automated tests');
  testProviders = providers;
}

export const aiAvailability = () => {
  const configured = !!gemini;
  const chat = env.AI_CHAT_ENABLED && configured;
  return {
    chat,
    embeddings: configured,
    provider: 'gemini',
    chatModel: env.GEMINI_CHAT_MODEL,
    embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    embeddingDimensions: env.AI_EMBEDDING_DIMENSIONS,
    embeddingSpace: GEMINI_EMBEDDING_SPACE,
    message: !env.AI_CHAT_ENABLED
      ? 'AI chat is disabled by configuration.'
      : !configured
        ? 'Gemini is not configured. Set GEMINI_API_KEY on the backend.'
        : undefined,
  };
};

export async function embedText(text: string): Promise<number[]> {
  return (await embedTexts([text], 'RETRIEVAL_QUERY'))[0];
}

export async function embedTexts(texts: string[], taskType: EmbeddingTaskType = 'RETRIEVAL_DOCUMENT'): Promise<number[][]> {
  if (!texts.length) return [];
  if (testProviders?.embed) {
    try {
      const vectors = await Promise.all(texts.map(text => retryTransient(() => testProviders!.embed!(text, taskType))));
      return vectors.map(normalizeEmbedding);
    } catch (error) {
      throw providerError(error, 'embedding');
    }
  }
  if (!gemini) throw new HttpError(503, 'Gemini embeddings are unavailable: configure GEMINI_API_KEY on the server.');
  try {
    const response = await retryTransient(() => gemini.models.embedContent({
      model: env.GEMINI_EMBEDDING_MODEL,
      contents: texts.map(text => text.slice(0, 8000)),
      config: {
        taskType,
        outputDimensionality: env.AI_EMBEDDING_DIMENSIONS,
      },
    }));
    const vectors = response.embeddings?.map(embedding => embedding.values || []) || [];
    if (vectors.length !== texts.length) throw new Error('Gemini embedding count did not match request');
    return vectors.map(normalizeEmbedding);
  } catch (error) {
    throw providerError(error, 'embedding');
  }
}

export async function generateText(system: string, prompt: string, maxTokens = 1800): Promise<string> {
  if (!env.AI_CHAT_ENABLED) throw new HttpError(503, 'AI chat is disabled by configuration.');
  if (testProviders?.chat) {
    try {
      return await retryTransient(() => testProviders!.chat!(system, prompt, maxTokens));
    } catch (error) {
      throw providerError(error, 'chat');
    }
  }
  if (!gemini) throw new HttpError(503, 'Gemini chat is unavailable: configure GEMINI_API_KEY on the server.');
  try {
    const response = await retryTransient(() => gemini.models.generateContent({
      model: env.GEMINI_CHAT_MODEL,
      contents: prompt,
      config: {
        systemInstruction: system,
        maxOutputTokens: maxTokens,
        automaticContinuation: false,
      },
    }));
    const answer = response.text?.trim();
    if (!answer) throw new HttpError(502, 'Gemini returned no text for this request. Try rephrasing it.');
    return answer.slice(0, 12_000);
  } catch (error) {
    throw providerError(error, 'chat');
  }
}

function normalizeEmbedding(input: number[]): number[] {
  if (input.length !== env.AI_EMBEDDING_DIMENSIONS || input.some(value => !Number.isFinite(value))) {
    throw new HttpError(502, 'Gemini returned an embedding with an unexpected dimension. Check GEMINI_EMBEDDING_MODEL and AI_EMBEDDING_DIMENSIONS.');
  }
  let squareSum = 0;
  for (const value of input) squareSum += value * value;
  const magnitude = Math.sqrt(squareSum);
  if (!magnitude) throw new HttpError(502, 'Gemini returned an empty embedding vector.');
  // gemini-embedding-001 requires manual normalization when truncated below 3072.
  return input.map(value => value / magnitude);
}

function statusOf(error: unknown): number {
  if (!error || typeof error !== 'object' || !('status' in error)) return 0;
  const status = Number((error as { status: unknown }).status);
  return Number.isFinite(status) ? status : 0;
}

function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).toLowerCase();
}

function isTransient(error: unknown): boolean {
  if (error instanceof HttpError) return false;
  const status = statusOf(error);
  const message = messageOf(error);
  if (status === 408 || status >= 500) return true;
  return !status && /timeout|timed out|abort|fetch failed|econnreset|econnrefused|eai_again|network error/i.test(message);
}

async function retryTransient<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!isTransient(error)) throw error;
    await new Promise(resolve => setTimeout(resolve, 350));
    return request();
  }
}

function safeProviderDetail(error: unknown): string {
  const message = messageOf(error);
  if (/user location is not supported for the api use/.test(message)) {
    return 'FAILED_PRECONDITION: User location is not supported for the API use.';
  }
  if (/api_key_invalid|api key (is )?not valid|invalid api key|api key invalid/.test(message)) {
    return 'API_KEY_INVALID: Google rejected the configured key.';
  }
  if (/resource_exhausted|quota|rate.?limit|daily limit/.test(message)) {
    return 'RESOURCE_EXHAUSTED: Provider quota or rate limit reached.';
  }
  if (/permission_denied/.test(message)) return 'PERMISSION_DENIED: Provider denied this request.';
  if (/invalid_argument/.test(message)) return 'INVALID_ARGUMENT: Provider rejected request parameters.';
  const status = statusOf(error);
  return status ? `HTTP ${status}: provider details redacted.` : 'Provider details redacted.';
}

function providerError(error: unknown, feature: 'chat' | 'embedding'): HttpError {
  if (error instanceof HttpError) return error;
  const status = statusOf(error);
  const message = messageOf(error);
  let category: string;
  let result: HttpError;
  if (/user location is not supported for the api use/.test(message)) {
    category = 'location-restriction';
    result = new HttpError(503, 'Google blocked this Gemini request based on the backend network location. Check the provider-visible outbound IP classification or contact the hosting provider and Google.');
  } else if (/api_key_invalid|api key (is )?not valid|invalid api key|api key invalid/.test(message)) {
    category = 'invalid-key';
    result = new HttpError(503, 'Gemini rejected the configured API key. Check GEMINI_API_KEY in the backend environment.');
  } else if (status === 429 || /resource_exhausted|insufficient_quota|credit_balance_exhausted|quota|credit balance|rate.?limit|requests per minute|daily limit/.test(message)) {
    category = 'quota-or-rate-limit';
    result = new HttpError(503, 'Gemini free-tier quota or rate limit reached. Check current Google AI Studio usage and retry when available.');
  } else if (status === 401 || status === 403 || /permission_denied/.test(message)) {
    category = 'credentials-or-permissions';
    result = new HttpError(503, 'Gemini rejected the configured key or its permissions. Check the key and API access in Google AI Studio.');
  } else if (status === 404 || /model.*not found|not supported for generatecontent|not supported for embedcontent/.test(message)) {
    category = 'model-unavailable';
    result = new HttpError(503, `The configured Gemini ${feature} model is unavailable to this API key. Check the model setting.`);
  } else if (status === 408 || /timeout|timed out|abort/.test(message)) {
    category = 'timeout';
    result = new HttpError(504, 'Gemini took too long to respond. Please try again.');
  } else if (status >= 500 || /fetch failed|econnreset|econnrefused|eai_again|network error/.test(message)) {
    category = 'provider-outage';
    result = new HttpError(503, 'Gemini is temporarily unavailable. Please try again shortly.');
  } else {
    category = 'request-failed';
    result = new HttpError(502, `Gemini could not complete this ${feature} request. Check the request and provider configuration.`);
  }
  // Never log raw upstream messages, prompts, keys, or request bodies.
  console.error('Gemini request failed', { feature, status: status || undefined, category, detail: safeProviderDetail(error) });
  return result;
}
