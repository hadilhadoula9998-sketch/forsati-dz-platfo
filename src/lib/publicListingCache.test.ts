import { afterEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { readPublicListingCache, savePublicListingCache } from './publicListingCache';

function installMemoryStorage() {
  const values = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { values.set(key, String(value)); }),
    removeItem: vi.fn((key: string) => { values.delete(key); }),
    clear: vi.fn(() => values.clear()),
  };
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('public listing cache', () => {
  it('round-trips public listing data and Firestore timestamps', () => {
    installMemoryStorage();
    const createdAt = new Timestamp(1_700_000_000, 123_000_000);
    savePublicListingCache('jobs', [{ id: 'job-1', createdAt }]);
    const restored = readPublicListingCache<Array<{ id: string; createdAt: Timestamp }>>('jobs');
    expect(restored?.[0].id).toBe('job-1');
    expect(restored?.[0].createdAt).toBeInstanceOf(Timestamp);
    expect(restored?.[0].createdAt.toMillis()).toBe(createdAt.toMillis());
  });

  it('returns null for missing and expired entries', () => {
    const storage = installMemoryStorage();
    expect(readPublicListingCache('services')).toBeNull();
    savePublicListingCache('jobs', [{ id: 'job-1' }]);
    const raw = storage.getItem('forsati:public-cache:v1:jobs');
    expect(raw).not.toBeNull();
    const envelope = JSON.parse(raw as string);
    envelope.savedAt = Date.now() - 25 * 60 * 60 * 1000;
    storage.setItem('forsati:public-cache:v1:jobs', JSON.stringify(envelope));
    expect(readPublicListingCache('jobs')).toBeNull();
  });

  it('fails safely when browser storage is unavailable', () => {
    const storage = installMemoryStorage();
    storage.setItem.mockImplementation(() => { throw new Error('storage unavailable'); });
    expect(() => savePublicListingCache('services', [{ id: 's-1' }])).not.toThrow();
  });

  it('does nothing when running without a browser window', () => {
    vi.stubGlobal('window', undefined);
    expect(() => savePublicListingCache('jobs', [{ id: 'job-1' }])).not.toThrow();
    expect(readPublicListingCache('jobs')).toBeNull();
  });
});
