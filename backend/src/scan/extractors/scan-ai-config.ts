// Platform settings for the AI document reader. All are managed platform keys
// (Platform admin > Settings, "AI document reading"), read ONLY through
// platformEnv(); every one has a safe default so an unset value never breaks
// a scan. The API key has no default: without it the AI reader is skipped and
// the basic scanner runs.

import { platformEnv } from '../../platform-config/platform-config.store';

export const DEFAULT_SCAN_AI_MODEL = 'claude-haiku-5-5';
// Claude Haiku 5.5 list prices, USD per million tokens, for prompts up to 100K
// tokens (a scan prompt is far below that). Editable because prices change.
export const DEFAULT_INPUT_USD_PER_MTOK = 0.1;
export const DEFAULT_OUTPUT_USD_PER_MTOK = 0.5;
export const DEFAULT_MONTHLY_LIMIT = 100;
export const DEFAULT_MAX_PAGES = 5;
export const MAX_PAGES_CEILING = 20;
// Long edge of an image sent to the AI reader. Claude Haiku 5.5 reads up to
// 2,576 px natively (vision docs, high-resolution tier); 2,048 keeps small
// print legible on a phone photo of a long receipt while holding the cost at
// about 4,000 image tokens.
export const AI_IMAGE_LONG_EDGE = 2048;

export const MODEL_ID_RE = /^claude-[a-z0-9][a-z0-9.-]{0,60}$/;

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = platformEnv(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

export interface ScanAiConfig {
  apiKey: string | undefined;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  defaultMonthlyLimit: number;
  maxPages: number;
}

export function scanAiConfig(): ScanAiConfig {
  const model = platformEnv('SCAN_AI_MODEL');
  return {
    apiKey: platformEnv('ANTHROPIC_API_KEY'),
    model: model && MODEL_ID_RE.test(model) ? model : DEFAULT_SCAN_AI_MODEL,
    inputUsdPerMTok: num(
      'SCAN_AI_INPUT_USD_PER_MTOK',
      DEFAULT_INPUT_USD_PER_MTOK,
      0,
      1000,
    ),
    outputUsdPerMTok: num(
      'SCAN_AI_OUTPUT_USD_PER_MTOK',
      DEFAULT_OUTPUT_USD_PER_MTOK,
      0,
      1000,
    ),
    defaultMonthlyLimit: Math.floor(
      num('SCAN_AI_MONTHLY_LIMIT_DEFAULT', DEFAULT_MONTHLY_LIMIT, 0, 100000),
    ),
    maxPages: Math.floor(
      num('SCAN_AI_MAX_PAGES', DEFAULT_MAX_PAGES, 1, MAX_PAGES_CEILING),
    ),
  };
}

export function estimateCostUsd(
  inputTokens: number,
  outputTokens: number,
  cfg: Pick<ScanAiConfig, 'inputUsdPerMTok' | 'outputUsdPerMTok'>,
): number {
  const usd =
    (inputTokens * cfg.inputUsdPerMTok + outputTokens * cfg.outputUsdPerMTok) /
    1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}
