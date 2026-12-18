import { afterEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import { readPublicListingCache, savePublicListingCache } from './publicListingCache';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('public listing cache', () => {
  it('round-trips public listing data and Firestore timestamps', () => {
    const createdAt = new Timestamp(1_700_000_000, 123_000_000);
    savePublicListingCache('jobs', [{ id: 'job-1', createdAt }]);
    const restored = readPublicListingCache<Array<{ id: string; createdAt: Timestamp }>>('jobs');
    expect(restored?.[0].id).toBe('job-1');
    expect(restored?.[0].createdAt).toBeInstanceOf(Timestamp);
    expect(restored?.[0].createdAt.toMillis()).toBe(createdAt.toMillis());
  });

  it('returns null for missing and expired entries', () => {
    expect(readPublicListingCache('services')).toBeNull();
    savePublicListingCache('jobs', [{ id: 'job-1' }]);
    const raw = localStorage.getItem('forsati:public-cache:v1:jobs');
    expect(raw).not.toBeNull();
    const envelope = JSON.parse(raw as string);
    envelope.savedAt = Date.now() - 25 * 60 * 60 * 1000;
    localStorage.setItem('forsati:public-cache:v1:jobs', JSON.stringify(envelope));
    expect(readPublicListingCache('jobs')).toBeNull();
  });

  it('fails safely when browser storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    expect(() => savePublicListingCache('services', [{ id: 's-1' }])).not.toThrow();
  });
});
