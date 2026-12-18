import { Timestamp } from 'firebase/firestore';

const CACHE_VERSION = 1;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_PREFIX = 'forsati:public-cache:v1:';

type CacheEnvelope<T> = {
  version: number;
  savedAt: number;
  data: T;
};

function encode(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item instanceof Timestamp) {
      return { __forsatiTimestamp: [item.seconds, item.nanoseconds] };
    }
    return item;
  });
}

function decode<T>(raw: string): T {
  return JSON.parse(raw, (_key, item) => {
    if (
      item &&
      typeof item === 'object' &&
      Array.isArray(item.__forsatiTimestamp) &&
      item.__forsatiTimestamp.length === 2 &&
      Number.isInteger(item.__forsatiTimestamp[0]) &&
      Number.isInteger(item.__forsatiTimestamp[1])
    ) {
      return new Timestamp(item.__forsatiTimestamp[0], item.__forsatiTimestamp[1]);
    }
    return item;
  }) as T;
}

/**
 * Best-effort cache for anonymous/public marketplace listings only.
 * Never use this helper for account, profile, CV, conversation, or notification data.
 */
export function savePublicListingCache<T>(key: 'jobs' | 'services', data: T): void {
  if (typeof window === 'undefined') return;
  try {
    const envelope: CacheEnvelope<T> = {
      version: CACHE_VERSION,
      savedAt: Date.now(),
      data,
    };
    window.localStorage.setItem(CACHE_PREFIX + key, encode(envelope));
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
    const envelope = decode<CacheEnvelope<T>>(raw);
    if (
      envelope.version !== CACHE_VERSION ||
      !Number.isFinite(envelope.savedAt) ||
      now - envelope.savedAt < 0 ||
      now - envelope.savedAt > CACHE_TTL_MS
    ) {
      window.localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return envelope.data;
  } catch {
    try {
      window.localStorage.removeItem(CACHE_PREFIX + key);
    } catch {
      // Ignore unavailable storage.
    }
    return null;
  }
}
