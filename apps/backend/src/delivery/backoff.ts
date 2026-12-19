export interface BackoffConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  jitterRatio: number;
}

/**
 * Exponential backoff with bounded symmetric jitter, capped at maxDelayMs.
 * Attempt 1 -> baseDelayMs, Attempt 2 -> 2x, Attempt 3 -> 4x, ... capped at maxDelayMs.
 */
export function computeBackoffDelayMs(
  failedAttemptsCount: number,
  config: BackoffConfig,
  randomFn: () => number = Math.random
): number {
  const exponent = Math.max(0, failedAttemptsCount - 1);
  const uncapped = config.baseDelayMs * Math.pow(2, exponent);
  const capped = Math.min(uncapped, config.maxDelayMs);

  if (config.jitterRatio <= 0 || capped === 0) {
    return Math.round(capped);
  }

  const jitterSpan = capped * config.jitterRatio;
  const offset = (randomFn() * 2 - 1) * jitterSpan;
  return Math.max(10, Math.round(capped + offset));
}
