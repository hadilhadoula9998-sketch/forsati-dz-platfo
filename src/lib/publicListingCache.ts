import { Timestamp } from 'firebase/firestore';

const CACHE_VERSION = 1;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = 'forsati:public-cache:v1:';

type CacheEnvelope<T> = {
  version: number;
  savedAt: number;
  data: T;
};

function prepareForStorage(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return { __forsatiTimestamp: [value.seconds, value.nanoseconds] };
  }
  if (Array.isArray(value)) return value.map(prepareForStorage);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, prepareForStorage(item)])
    );
  }
  return value;
}

function restoreFromStorage(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(restoreFromStorage);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const stamp = record.__forsatiTimestamp;
    if (
      Array.isArray(stamp) &&
      stamp.length === 2 &&
      Number.isInteger(stamp[0]) &&
      Number.isInteger(stamp[1])
    ) {
      return new Timestamp(stamp[0] as number, stamp[1] as number);
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [key, restoreFromStorage(item)])
    );
  }
  return value;
}

/**
 * Best-effort cache for anonymous/public marketplace listings only.
 * Never use this helper for account, profile, CV, conversation, or notification data.
 */
export function savePublicListingCache<T>(key: 'jobs' | 'services', data: T): void {
  if (typeof window === 'undefined') return;
  try {
    const envelope: CacheEnvelope<unknown> = {
      version: CACHE_VERSION,
      savedAt: Date.now(),
      data: prepareForStorage(data),
    };
    window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(envelope));
  } catch {
    // Storage may be disabled, full, or unavailable in private browsing.
  }
}

export function readPublicListingCache<T>(
  key: 'jobs' | 'services',
  now = Date.now()
): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const envelope = JSON.parse(raw) as CacheEnvelope<unknown>;
    if (
      envelope.version !== CACHE_VERSION ||
      !Number.isFinite(envelope.savedAt) ||
      now - envelope.savedAt < 0 ||
      now - envelope.savedAt > CACHE_TTL_MS
    ) {
      window.localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return restoreFromStorage(envelope.data) as T;
  } catch {
    try {
      window.localStorage.removeItem(CACHE_PREFIX + key);
    } catch {
      // Ignore unavailable storage.
    }
    return null;
  }
}
