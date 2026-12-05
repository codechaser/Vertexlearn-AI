import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';

type SmokeCase = {
  name: string;
  run: (client: GoogleGenAI) => Promise<number | undefined>;
};

type ResponseWithHttpStatus = {
  sdkHttpResponse?: { responseInternal?: { status?: number } };
};

function responseStatus(response: ResponseWithHttpStatus): number | undefined {
  const status = response.sdkHttpResponse?.responseInternal?.status;
  return Number.isInteger(status) && status! >= 100 && status! <= 599 ? status : undefined;
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const value = 'status' in error ? Number(error.status)
    : 'statusCode' in error ? Number(error.statusCode)
      : NaN;
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : undefined;
}

function safeError(error: unknown): string {
  // Read the SDK error only to match known provider categories. Never print its
  // original message because SDK errors may contain request metadata.
  const message = (error instanceof Error ? error.message : '').toLowerCase();
  const code = error && typeof error === 'object' && 'status' in error
    ? String(error.status).toUpperCase()
    : '';

  if (message.includes('user location is not supported') || code === 'FAILED_PRECONDITION') {
    return 'FAILED_PRECONDITION: User location is not supported for the API use.';
  }
  if (message.includes('api_key_invalid') || message.includes('api key not valid')) {
    return 'API_KEY_INVALID: Google rejected the configured API key.';
  }
  if (message.includes('resource_exhausted') || message.includes('quota')) {
    return 'RESOURCE_EXHAUSTED: Provider quota or rate limit reached.';
  }
  if (message.includes('permission_denied')) {
    return 'PERMISSION_DENIED: Provider rejected API permissions.';
  }
  if (message.includes('invalid_argument')) {
    return 'INVALID_ARGUMENT: Provider rejected the request parameters.';
  }

  const status = statusOf(error);
  return status ? `Provider request failed with HTTP ${status}; details redacted.`
    : 'Provider request failed; details redacted.';
}

async function main() {
  if (!env.GEMINI_API_KEY) {
    console.error('Gemini smoke test cannot run: GEMINI_API_KEY is missing from the loaded backend environment.');
    process.exitCode = 1;
    return;
  }

  let lastHttpStatus: number | undefined;
  const client = new GoogleGenAI({
    apiKey: env.GEMINI_API_KEY,
    httpOptions: {
      timeout: 30_000,
      retryOptions: { attempts: 1 },
      fetch: async (input, init) => {
        const response = await globalThis.fetch(input, init);
        lastHttpStatus = response.status;
        return response;
      },
    },
  });

  const cases: SmokeCase[] = [
    {
      name: 'Gemini text generation',
      run: async ai => {
        const response = await ai.models.generateContent({
          model: env.GEMINI_CHAT_MODEL,
          contents: 'Reply with a short greeting.',
          config: { maxOutputTokens: 32, automaticContinuation: false },
        });
        if (!response.text?.trim()) throw new Error('SMOKE_EMPTY_RESPONSE');
        return responseStatus(response) ?? lastHttpStatus;
      },
    },
    {
      name: 'Gemini query embedding',
      run: async ai => {
        const response = await ai.models.embedContent({
          model: env.GEMINI_EMBEDDING_MODEL,
          contents: 'How do React components organize a user interface?',
          config: {
            taskType: 'RETRIEVAL_QUERY',
            outputDimensionality: env.AI_EMBEDDING_DIMENSIONS,
          },
        });
        const values = response.embeddings?.[0]?.values;
        if (!values || values.length !== env.AI_EMBEDDING_DIMENSIONS) {
          throw new Error('SMOKE_INVALID_EMBEDDING');
        }
        return responseStatus(response) ?? lastHttpStatus;
      },
    },
    {
      name: 'Gemini document embedding',
      run: async ai => {
        const response = await ai.models.embedContent({
          model: env.GEMINI_EMBEDDING_MODEL,
          contents: 'React components are reusable units of UI. They accept inputs called props and return elements that describe what appears on screen.',
          config: {
            taskType: 'RETRIEVAL_DOCUMENT',
            outputDimensionality: env.AI_EMBEDDING_DIMENSIONS,
          },
        });
        const values = response.embeddings?.[0]?.values;
        if (!values || values.length !== env.AI_EMBEDDING_DIMENSIONS) {
          throw new Error('SMOKE_INVALID_EMBEDDING');
        }
        return responseStatus(response) ?? lastHttpStatus;
      },
    },
  ];

  let failures = 0;
  for (const test of cases) {
    lastHttpStatus = undefined;
    try {
      const status = await test.run(client);
      console.log(`PASS ${test.name}: ${status ? `HTTP ${status}` : 'HTTP success'}; response validated.`);
    } catch (error) {
      failures++;
      const status = statusOf(error) ?? lastHttpStatus;
      const detail = error instanceof Error && error.message === 'SMOKE_EMPTY_RESPONSE'
        ? 'Gemini returned no text.'
        : error instanceof Error && error.message === 'SMOKE_INVALID_EMBEDDING'
          ? 'Embedding response was missing or had an unexpected dimension.'
          : safeError(error);
      console.error(`FAIL ${test.name}: ${status ? `HTTP ${status}` : 'no HTTP status'}; ${detail}`);
    }
  }

  console.log(`Gemini smoke tests: ${cases.length - failures}/${cases.length} passed.`);
  if (failures) process.exitCode = 1;
}

main().catch(() => {
  // Keep unexpected errors and their potentially sensitive metadata out of logs.
  console.error('Gemini smoke test stopped before completion; details redacted.');
  process.exitCode = 1;
});
