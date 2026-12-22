// The only way this backend talks to the Anthropic API. Built per call from the
// effective platform key (it can change at runtime in Platform admin), with a
// 30 second timeout and ONE retry (the SDK retries 408/409/429/5xx and
// connection errors, honouring retry-after, with exponential backoff).
//
// Under NODE_ENV=test nothing leaves the process: a spec must install a fake
// fetch with useAnthropicFetchForTests(), otherwise the call fails as a network
// error. No test ever reaches the real API, and no real key exists in tests.

import Anthropic from '@anthropic-ai/sdk';
import { assertOutboundAllowed } from '../../common/outbound-guard';

export const ANTHROPIC_TIMEOUT_MS = 30_000;
export const ANTHROPIC_MAX_RETRIES = 1;

type FetchLike = typeof fetch;
let testFetch: FetchLike | null = null;

export function useAnthropicFetchForTests(fn: FetchLike | null): void {
  testFetch = fn;
}

export class AnthropicUnavailableInTestsError extends Error {
  constructor() {
    super(
      'Anthropic calls are disabled under NODE_ENV=test without a fake fetch',
    );
  }
}

export function anthropicClient(apiKey: string): Anthropic {
  const isTest = process.env.NODE_ENV === 'test';
  if (isTest && !testFetch) throw new AnthropicUnavailableInTestsError();
  if (!isTest) assertOutboundAllowed('anthropic');
  return new Anthropic({
    apiKey,
    // Never pick up ANTHROPIC_BASE_URL or an auth token from the environment:
    // the request goes to the public API with the platform key, nothing else.
    baseURL: 'https://api.anthropic.com',
    authToken: null,
    timeout: ANTHROPIC_TIMEOUT_MS,
    maxRetries: ANTHROPIC_MAX_RETRIES,
    ...(isTest && testFetch ? { fetch: testFetch } : {}),
  });
}
