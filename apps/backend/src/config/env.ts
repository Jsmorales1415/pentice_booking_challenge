import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultDataFile = path.resolve(currentDir, '../../data/store.json');

export interface AppConfig {
  port: number;
  dataFilePath: string;
  storageLatencyMs: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  retryJitterRatio: number;
  stalledAfterAttempts: number;
  deliveryTimeoutMs: number;
  defaultGuestLatencyMs: number;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: parseNumber(process.env.PORT, 3000),
    dataFilePath: process.env.DATA_FILE_PATH || defaultDataFile,
    storageLatencyMs: parseNumber(process.env.STORAGE_LATENCY_MS, 0),
    retryBaseDelayMs: parseNumber(process.env.RETRY_BASE_DELAY_MS, 1000),
    retryMaxDelayMs: parseNumber(process.env.RETRY_MAX_DELAY_MS, 15000),
    retryJitterRatio: parseNumber(process.env.RETRY_JITTER_RATIO, 0.2),
    stalledAfterAttempts: parseNumber(process.env.STALLED_AFTER_ATTEMPTS, 5),
    deliveryTimeoutMs: parseNumber(process.env.DELIVERY_TIMEOUT_MS, 2500),
    defaultGuestLatencyMs: parseNumber(process.env.DEFAULT_GUEST_LATENCY_MS, 120),
    ...overrides,
  };
}
