import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import {
  attachProductionStaticHandlers,
  cleanupUserCvStorageObjects,
  createApp,
  FirestoreServerAccountDeletionStore,
  getServerServiceAccountAccessToken,
  getServerFcmAccessToken,
  InMemoryAccountDeletionStore,
  isProductionRuntime,
  ResilientAccountDeletionStore,
  resolveClientIp,
  resolveTrustedProxyHops,
  retryPendingReportsRetention,
  runReportsRetentionJob,
  shouldBypassSpaFallback,
  verifyFirestoreEligibility,
  verifyUserFirestoreCleanup,
} from '../../server';
import { ALLOWED_CV_MIME_TYPES, MAX_CV_SIZE_BYTES } from './fileValidation';
import {
  anonymizeSharedUserRecords,
  deleteAccountAndPersonalData,
  deleteAllUserQueryDocs,
  REDACTED_ACCOUNT_NAME,
  REDACTED_COVER_LETTER,
  REDACTED_REVIEW_AUTHOR,
  replaceUserCV,
  type AccountDeletionClientStage,
  type CursorCollectionAdapter,
  type CursorCollectionDoc,
} from './marketplaceService';

function makeEmulatorJwt(overrides: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const rawPayload: Record<string, unknown> = {
    aud: 'gen-lang-client-0135957083',
    iss: 'https://securetoken.google.com/gen-lang-client-0135957083',
    sub: 'user_test_1',
    email: 'test@example.dz',
    email_verified: true,
    auth_time: now - 10,
    iat: now - 10,
    exp: now + 3600,
    ...overrides,
  };
  for (const [key, val] of Object.entries(rawPayload)) {
    if (val === undefined) {
      delete rawPayload[key];
    }
  }
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(rawPayload)).toString('base64url');
  return `${header}.${payload}.`;
}

describe('Server CV validation, Auth, Rate Limiting, Headers & Account Deletion HTTP endpoints', () => {
  let server: http.Server;
  let baseUrl = '';
  const prevAuthEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;

  beforeAll(async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    const testApp = createApp({
      verifyEligibility: async () => ({ ok: true }),
    });
    await new Promise<void>((resolve) => {
      server = testApp.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    if (prevAuthEmulator === undefined) {
      delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
    } else {
      process.env.FIREBASE_AUTH_EMULATOR_HOST = prevAuthEmulator;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('rejects unauthenticated and unverified requests to /api/cv/validate', async () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%FORSATI-DZ\n');
    const unauthRes = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-cv-filename': 'cv.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: pdfBytes,
    });
    expect(unauthRes.status).toBe(401);

    const unverifiedToken = makeEmulatorJwt({ email_verified: false });
    const unverifiedRes = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${unverifiedToken}`,
        'x-cv-filename': 'cv.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: pdfBytes,
    });
    expect(unverifiedRes.status).toBe(401);
  });

  it('validates real PDF signature on /api/cv/validate and returns sanitized name + SHA-256', async () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.7\n%FORSATI-DZ\nResume body');
    const expectedSha = crypto.createHash('sha256').update(pdfBytes).digest('hex');
    const token = makeEmulatorJwt();

    const res = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
        'x-cv-filename': encodeURIComponent('../../Mon CV (2026).pdf'),
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: pdfBytes,
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      valid: boolean;
      cleanName: string;
      extension: string;
      sha256: string;
    };
    expect(data.valid).toBe(true);
    expect(data.cleanName).toBe('Mon_CV__2026.pdf');
    expect(data.extension).toBe('pdf');
    expect(data.sha256).toBe(expectedSha);
  });

  it('rejects spoofed MIME/signature, empty body, and >5MB files on /api/cv/validate', async () => {
    const token = makeEmulatorJwt();

    const spoofRes = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
        'x-cv-filename': 'fake.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: new TextEncoder().encode('<html><body>not a pdf</body></html>'),
    });
    expect(spoofRes.status).toBe(400);
    expect(((await spoofRes.json()) as { error: string }).error).toBe('INVALID_FILE_SIGNATURE');

    const emptyRes = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
        'x-cv-filename': 'empty.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: new Uint8Array(0),
    });
    expect(emptyRes.status).toBe(400);
    expect(((await emptyRes.json()) as { error: string }).error).toBe('EMPTY_FILE');

    const oversized = new Uint8Array(MAX_CV_SIZE_BYTES + 2048);
    oversized.set(new TextEncoder().encode('%PDF-1.7\n'), 0);
    const largeRes = await fetch(`${baseUrl}/api/cv/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${token}`,
        'x-cv-filename': 'huge.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: oversized,
    });
    expect(largeRes.status).toBe(413);
    expect(((await largeRes.json()) as { error: string }).error).toBe('FILE_TOO_LARGE');
  });

it('uploads CV through the Storage emulator and handles IAM denial', async () => {
  const previousHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:9199';

  const realFetch = globalThis.fetch;
  let storageStatus = 200;
  const storageCalls: Array<{ url: string; init?: RequestInit }> = [];

  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);

    if (url.includes('/upload/storage/v1/')) {
      storageCalls.push({ url, init });
      return new Response('{}', { status: storageStatus });
    }

    return realFetch(input, init);
  });

  try {
    const token = makeEmulatorJwt({ sub: 'cv_upload_test_user' });
    const pdfBytes = new TextEncoder().encode('%PDF-1.7\nFORSATI TEST');

    const headers = {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${token}`,
      'x-cv-filename': 'test-cv.pdf',
      'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
    };

    const unauth = await realFetch(`${baseUrl}/api/cv/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-cv-filename': 'test-cv.pdf',
        'x-cv-mimetype': ALLOWED_CV_MIME_TYPES.pdf,
      },
      body: pdfBytes,
    });
    expect(unauth.status).toBe(401);

    const invalid = await realFetch(`${baseUrl}/api/cv/upload`, {
      method: 'POST',
      headers,
      body: new TextEncoder().encode('not a PDF'),
    });
    expect(invalid.status).toBe(400);
    expect(storageCalls).toHaveLength(0);

    const success = await realFetch(`${baseUrl}/api/cv/upload`, {
      method: 'POST',
      headers,
      body: pdfBytes,
    });

    expect(success.status).toBe(201);

    const result = await success.json() as {
      success: boolean;
      fileName: string;
      storagePath: string;
      sha256: string;
    };

    expect(result.success).toBe(true);
    expect(result.fileName).toBe('test-cv.pdf');
    expect(result.storagePath).toMatch(/^cvs\/cv_upload_test_user\//);
    expect(result.sha256).toBe(
      crypto.createHash('sha256').update(pdfBytes).digest('hex')
    );

    expect(storageCalls).toHaveLength(1);
    expect(storageCalls[0].url).toContain('/upload/storage/v1/');
    expect(storageCalls[0].url).toContain('uploadType=media');
    expect((storageCalls[0].init?.headers as Record<string, string>).Authorization)
      .toBe('Bearer owner');

    storageStatus = 403;

    const denied = await realFetch(`${baseUrl}/api/cv/upload`, {
      method: 'POST',
      headers,
      body: pdfBytes,
    });

    expect(denied.status).toBe(503);
    expect(await denied.json()).toEqual({
      error: 'STORAGE_IAM_DENIED',
    });
  } finally {
    fetchSpy.mockRestore();

    if (previousHost === undefined) {
      delete process.env.FIREBASE_STORAGE_EMULATOR_HOST;
    } else {
      process.env.FIREBASE_STORAGE_EMULATOR_HOST = previousHost;
    }
  }
});

  it('requires verified Firebase auth and blocks fraudulent/invalid listings on /api/fraud-check', async () => {
    const unauthFraud = await fetch(`${baseUrl}/api/fraud-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'service',
        title: 'خدمة مضمونة',
        description: 'مطلوب دفع مسبق عبر CCP قبل البدء.',
      }),
    });
    expect(unauthFraud.status).toBe(401);

    const token = makeEmulatorJwt();
    const fraudSvc = await fetch(`${baseUrl}/api/fraud-check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        kind: 'service',
        title: 'خدمة مضمونة',
        description: 'مطلوب دفع مسبق عبر CCP قبل البدء.',
      }),
    });
    expect(fraudSvc.status).toBe(200);
    const fraudData = (await fraudSvc.json()) as { blocked: boolean; hasSuspiciousContent: boolean };
    expect(fraudData.blocked).toBe(true);
    expect(fraudData.hasSuspiciousContent).toBe(true);

    const badSalaryJob = await fetch(`${baseUrl}/api/fraud-check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        kind: 'job',
        title: 'مطور ويب',
        description: 'فرصة عمل بدوام كامل في وهران مع عقد رسمي.',
        salaryMinDzd: 100000,
        salaryMaxDzd: 60000,
      }),
    });
    expect(badSalaryJob.status).toBe(200);
    const salaryData = (await badSalaryJob.json()) as {
      blocked: boolean;
      hasInvalidCompensation: boolean;
    };
    expect(salaryData.blocked).toBe(true);
    expect(salaryData.hasInvalidCompensation).toBe(true);
  });

  it('requires verified auth on /api/match and computes deterministic scores when authorized', async () => {
    const payload = {
      profile: {
        skills: ['React', 'TypeScript'],
        qualifications: 'Licence informatique',
        experienceYears: 3,
        wilayaCode: '16',
        preferredWilayas: ['16'],
        preferredTypes: ['permanent'],
        availability: 'immediate',
      },
      opportunities: [
        {
          id: 'job_1',
          kind: 'job',
          title: 'Développeur React TypeScript',
          category: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React', 'TypeScript'],
          wilayaCode: '16',
          description: 'Poste CDI à Alger.',
        },
      ],
      useAI: false,
    };

    const unauthMatch = await fetch(`${baseUrl}/api/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(unauthMatch.status).toBe(401);

    const token = makeEmulatorJwt({ sub: 'match_tester_1' });
    const authMatch = await fetch(`${baseUrl}/api/match`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    expect(authMatch.status).toBe(200);
    const matchJson = (await authMatch.json()) as {
      mode: string;
      hasPublishedOpportunities: boolean;
      containsSampleData: boolean;
      matches: Array<{ opportunityId: string; score: number; isSample?: boolean; reasonsAr: string[] }>;
    };
    expect(matchJson.mode).toBe('deterministic');
    expect(matchJson.hasPublishedOpportunities).toBe(true);
    expect(matchJson.containsSampleData).toBe(false);
    expect(matchJson.matches[0]?.opportunityId).toBe('job_1');
    expect(matchJson.matches[0]?.score).toBeGreaterThan(70);

    // Empty published opportunities -> empty matches, no fabricated results
    const emptyMatchRes = await fetch(`${baseUrl}/api/match`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        profile: payload.profile,
        opportunities: [],
        useAI: true,
      }),
    });
    expect(emptyMatchRes.status).toBe(200);
    const emptyMatchJson = (await emptyMatchRes.json()) as {
      mode: string;
      hasPublishedOpportunities: boolean;
      containsSampleData: boolean;
      matches: unknown[];
    };
    expect(emptyMatchJson.mode).toBe('deterministic');
    expect(emptyMatchJson.hasPublishedOpportunities).toBe(false);
    expect(emptyMatchJson.containsSampleData).toBe(false);
    expect(emptyMatchJson.matches).toEqual([]);

    // Sample-only payload with zero user skills -> deterministic only, clearly labeled isSample, no real opportunities claimed
    const sampleNoSkillsRes = await fetch(`${baseUrl}/api/match`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        profile: { ...payload.profile, skills: [] },
        opportunities: [{ ...payload.opportunities[0], id: 'mock_http_1', isSample: true }],
        useAI: true,
      }),
    });
    expect(sampleNoSkillsRes.status).toBe(200);
    const sampleNoSkillsJson = (await sampleNoSkillsRes.json()) as {
      mode: string;
      hasPublishedOpportunities: boolean;
      containsSampleData: boolean;
      matches: Array<{ opportunityId: string; isSample?: boolean; reasonsAr: string[] }>;
    };
    expect(sampleNoSkillsJson.mode).toBe('deterministic');
    expect(sampleNoSkillsJson.hasPublishedOpportunities).toBe(false);
    expect(sampleNoSkillsJson.containsSampleData).toBe(true);
    expect(sampleNoSkillsJson.matches[0]?.isSample).toBe(true);
    expect(
      sampleNoSkillsJson.matches[0]?.reasonsAr.some((r) => r.includes('بيانات اختبار تجريبية'))
    ).toBe(true);
    expect(
      sampleNoSkillsJson.matches[0]?.reasonsAr.some((r) => r.includes('لم تُدخل أي مهارات بعد'))
    ).toBe(true);
  });

  it('enforces CSP/security headers, CORS origin allowlist, and blocks source/zip archive paths', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(healthRes.headers.get('content-security-policy')).toContain("object-src 'none'");

    const badOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    expect(badOriginRes.status).toBe(403);

    const zipLeakRes = await fetch(`${baseUrl}/FORSATI-DZ-FULL-SOURCE.zip`);
    expect(zipLeakRes.status).toBe(404);
  });

  it('guards /api/account/delete with auth, confirmation, self-only check, and fresh re-authentication', async () => {
    const unauthDel = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(unauthDel.status).toBe(401);

    const freshToken = makeEmulatorJwt({ sub: 'delete_user_1' });
    const crossUserDel = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ confirm: 'DELETE', targetUid: 'victim_uid' }),
    });
    expect(crossUserDel.status).toBe(403);
    expect(((await crossUserDel.json()) as { error: string }).error).toBe('FORBIDDEN_TARGET_USER');

    const missingConfirm = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ confirm: 'NO' }),
    });
    expect(missingConfirm.status).toBe(400);

    const staleAuthTime = Math.floor(Date.now() / 1000) - 3600;
    const staleToken = makeEmulatorJwt({ sub: 'delete_user_1', auth_time: staleAuthTime });
    const staleDel = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staleToken}`,
      },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(staleDel.status).toBe(403);
    expect(((await staleDel.json()) as { error: string }).error).toBe('REAUTH_REQUIRED');
  });

  it('enforces per-user rate limiting on sensitive API routes (429)', async () => {
    const token = makeEmulatorJwt({ sub: 'rate_limit_burst_uid' });
    let lastStatus = 200;
    for (let i = 0; i < 27; i += 1) {
      const res = await fetch(`${baseUrl}/api/fraud-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          kind: 'job',
          title: 'عرض عمل تقني',
          description: 'عرض عمل عادي لاختبار حد الطلبات.',
        }),
      });
      lastStatus = res.status;
      if (lastStatus === 429) break;
    }
    expect(lastStatus).toBe(429);
  });

  it('requires valid auth_time without iat fallback on /api/account/delete and /api/account/delete/preflight', async () => {
    const tokenWithoutAuthTime = makeEmulatorJwt({
      sub: 'strict_reauth_uid',
      auth_time: undefined,
      iat: Math.floor(Date.now() / 1000) - 5,
    });

    const preflightMissing = await fetch(`${baseUrl}/api/account/delete/preflight`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenWithoutAuthTime}`,
      },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(preflightMissing.status).toBe(403);
    expect(((await preflightMissing.json()) as { error: string }).error).toBe('REAUTH_REQUIRED');

    const deleteMissing = await fetch(`${baseUrl}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenWithoutAuthTime}`,
      },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(deleteMissing.status).toBe(403);
    expect(((await deleteMissing.json()) as { error: string }).error).toBe('REAUTH_REQUIRED');

    const freshToken = makeEmulatorJwt({ sub: 'strict_reauth_uid' });
    const preflightCross = await fetch(`${baseUrl}/api/account/delete/preflight`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ confirm: 'DELETE', targetUid: 'other_user_uid' }),
    });
    expect(preflightCross.status).toBe(403);
    expect(((await preflightCross.json()) as { error: string }).error).toBe('FORBIDDEN_TARGET_USER');

    const preflightOk = await fetch(`${baseUrl}/api/account/delete/preflight`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freshToken}`,
      },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(preflightOk.status).toBe(200);
    const okData = (await preflightOk.json()) as { authorized: boolean; uid: string };
    expect(okData.authorized).toBe(true);
    expect(okData.uid).toBe('strict_reauth_uid');
  });

  it('cleans only owner cvs/{uid}/ Storage objects, verifies empty prefix post-delete, flags 403 IAM & remaining files, and blocks invalid UIDs', async () => {
    const deleteCalls: string[] = [];
    const ownerObjects = new Set([
      'cvs/alice_123/1700_old.pdf',
      'cvs/alice_123/1800_already_gone.pdf',
    ]);
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!init?.method || init.method === 'GET') {
        const items = [
          ...Array.from(ownerObjects).map((name) => ({ name })),
          { name: 'cvs/bob_victim/stolen.pdf' },
        ];
        return new Response(JSON.stringify({ items }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init.method === 'DELETE') {
        deleteCalls.push(url);
        if (url.includes('1700_old.pdf')) {
          ownerObjects.delete('cvs/alice_123/1700_old.pdf');
          return new Response(null, { status: 204 });
        }
        if (url.includes('already_gone')) {
          ownerObjects.delete('cvs/alice_123/1800_already_gone.pdf');
          return new Response(null, { status: 404 });
        }
        return new Response(null, { status: 204 });
      }
      return new Response('', { status: 500 });
    };

    const result = await cleanupUserCvStorageObjects('alice_123', {
      storageEmulatorHost: '127.0.0.1:9199',
      bucket: 'demo-bucket',
      fetchImpl: mockFetch,
    });

    expect(result.status).toBe('cleaned');
    expect(result.deletedPaths).toEqual([
      'cvs/alice_123/1700_old.pdf',
      'cvs/alice_123/1800_already_gone.pdf',
    ]);
    expect(result.remainingPaths).toEqual([]);
    expect(result.skippedCrossUidCount).toBe(1);
    expect(deleteCalls.every((u) => !u.includes('bob_victim'))).toBe(true);

    // 403 IAM denied classification
    const iamDeniedResult = await cleanupUserCvStorageObjects('alice_123', {
      storageEmulatorHost: '127.0.0.1:9199',
      bucket: 'demo-bucket',
      fetchImpl: async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
    });
    expect(iamDeniedResult.status).toBe('iam_denied');
    expect(iamDeniedResult.errorCode).toBe('STORAGE_IAM_DENIED');

    // Post-delete prefix still non-empty -> partial_or_failed
    const stuckResult = await cleanupUserCvStorageObjects('alice_123', {
      storageEmulatorHost: '127.0.0.1:9199',
      bucket: 'demo-bucket',
      fetchImpl: async (_input, init) => {
        if (!init?.method || init.method === 'GET') {
          return new Response(
            JSON.stringify({ items: [{ name: 'cvs/alice_123/stuck.pdf' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(null, { status: 204 });
      },
    });
    expect(stuckResult.status).toBe('partial_or_failed');
    expect(stuckResult.errorCode).toBe('STORAGE_FILES_REMAINING');
    expect(stuckResult.remainingPaths).toEqual(['cvs/alice_123/stuck.pdf']);

    await expect(
      cleanupUserCvStorageObjects('../evil_uid', { storageEmulatorHost: '127.0.0.1:9199' })
    ).rejects.toThrow('INVALID_UID_FOR_STORAGE_CLEANUP');
  });

  it('replaceUserCV deletes old CV only after upload and Firestore commit succeed, preserving files on failures', async () => {
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'new_cv.pdf', {
      type: 'application/pdf',
    });

    const deletedPaths: string[] = [];
    const committed: string[] = [];
    const okRes = await replaceUserCV(
      {
        uid: 'cv_user_1',
        file,
        previousStoragePath: 'cvs/cv_user_1/100_old.pdf',
      },
      {
        uploadCV: async () => ({
          fileName: 'new_cv.pdf',
          storagePath: 'cvs/cv_user_1/200_new_cv.pdf',
          sha256: 'a'.repeat(64),
        }),
        updatePrivateCvDoc: async (_uid, payload) => {
          committed.push(payload.cvStoragePath);
        },
        deleteStoragePath: async (p) => {
          deletedPaths.push(p);
        },
      }
    );
    expect(okRes.oldCvDeleted).toBe(true);
    expect(committed).toEqual(['cvs/cv_user_1/200_new_cv.pdf']);
    expect(deletedPaths).toEqual(['cvs/cv_user_1/100_old.pdf']);

    const failedUploadDeletes: string[] = [];
    let failedUploadCommits = 0;
    await expect(
      replaceUserCV(
        {
          uid: 'cv_user_1',
          file,
          previousStoragePath: 'cvs/cv_user_1/100_old.pdf',
        },
        {
          uploadCV: async () => {
            throw new Error('UPLOAD_NETWORK_ERROR');
          },
          updatePrivateCvDoc: async () => {
            failedUploadCommits += 1;
          },
          deleteStoragePath: async (p) => {
            failedUploadDeletes.push(p);
          },
        }
      )
    ).rejects.toThrow('UPLOAD_NETWORK_ERROR');
    expect(failedUploadCommits).toBe(0);
    expect(failedUploadDeletes).toEqual([]);

    const firestoreFailDeletes: string[] = [];
    await expect(
      replaceUserCV(
        {
          uid: 'cv_user_1',
          file,
          previousStoragePath: 'cvs/cv_user_1/100_old.pdf',
        },
        {
          uploadCV: async () => ({
            fileName: 'new_cv.pdf',
            storagePath: 'cvs/cv_user_1/300_new_cv.pdf',
            sha256: 'b'.repeat(64),
          }),
          updatePrivateCvDoc: async () => {
            throw new Error('FIRESTORE_WRITE_FAILED');
          },
          deleteStoragePath: async (p) => {
            firestoreFailDeletes.push(p);
          },
        }
      )
    ).rejects.toThrow('FIRESTORE_WRITE_FAILED');
    // Neither the previous CV nor the newly uploaded CV may be deleted when Firestore update fails
    expect(firestoreFailDeletes).toEqual([]);

    const missingOldRes = await replaceUserCV(
      {
        uid: 'cv_user_1',
        file,
        previousStoragePath: 'cvs/cv_user_1/100_missing.pdf',
      },
      {
        uploadCV: async () => ({
          fileName: 'new_cv.pdf',
          storagePath: 'cvs/cv_user_1/400_new_cv.pdf',
          sha256: 'c'.repeat(64),
        }),
        updatePrivateCvDoc: async () => {},
        deleteStoragePath: async () => {
          throw { code: 'storage/object-not-found' };
        },
      }
    );
    expect(missingOldRes.oldCvDeleted).toBe(false);
    expect(missingOldRes.storagePath).toBe('cvs/cv_user_1/400_new_cv.pdf');
  });

  it('deleteAllUserQueryDocs deletes >100 documents via paginated batches and blocks cross-user records', async () => {
    let store = Array.from({ length: 250 }, (_, idx) => ({
      id: `job_${idx}`,
      data: { employerId: 'bulk_uid', title: `Job ${idx}` },
    }));
    const batchSizes: number[] = [];

    const summary = await deleteAllUserQueryDocs('jobs', 'employerId', 'bulk_uid', {
      fetchPage: async (maxResults) => store.filter((d) => d.data.employerId === 'bulk_uid').slice(0, maxResults),
      deleteBatch: async (docs) => {
        batchSizes.push(docs.length);
        const ids = new Set(docs.map((d) => d.id));
        store = store.filter((d) => !ids.has(d.id));
      },
    });

    expect(summary.deletedCount).toBe(250);
    expect(batchSizes).toEqual([200, 50]);
    expect(store).toHaveLength(0);

    await expect(
      deleteAllUserQueryDocs('jobs', 'employerId', 'bulk_uid', {
        fetchPage: async () => [{ id: 'foreign_doc', data: { employerId: 'victim_uid' } }],
        deleteBatch: async () => {},
      })
    ).rejects.toThrow('CROSS_USER_DELETE_GUARD');
  });

  it('anonymizeSharedUserRecords scrubs PII in applications, requests, reviews, conversations, and messages', async () => {
    function makeAdapter(docs: Array<{ id: string; data: Record<string, unknown> }>): {
      adapter: CursorCollectionAdapter;
      docs: Array<{ id: string; data: Record<string, unknown> }>;
    } {
      const state = docs.map((d) => ({ id: d.id, data: { ...d.data } }));
      const adapter: CursorCollectionAdapter = {
        async fetchPage(cursor, maxResults) {
          const start = typeof cursor === 'number' ? cursor : 0;
          const slice: CursorCollectionDoc[] = state.slice(start, start + maxResults).map((d) => ({
            id: d.id,
            data: d.data,
            ref: d.id,
          }));
          return {
            docs: slice,
            nextCursor: start + slice.length < state.length ? start + slice.length : null,
          };
        },
        async commitUpdates(updates) {
          for (const u of updates) {
            const target = state.find((x) => x.id === u.ref);
            if (target) {
              Object.assign(target.data, u.patch);
            }
          }
        },
      };
      return { adapter, docs: state };
    }

    const apps = makeAdapter([
      {
        id: 'app_1',
        data: {
          applicantId: 'closing_uid',
          applicantName: 'Karim Benali',
          coverLetter: 'Real private cover letter with phone 0555112233.',
          cvSummary: '5 years TypeScript at Algiers',
        },
      },
    ]);
    const reqs = makeAdapter([
      {
        id: 'req_1',
        data: {
          customerId: 'closing_uid',
          customerName: 'Karim Benali',
          commune: 'Bab Ezzouar',
        },
      },
    ]);
    const reviews = makeAdapter([
      {
        id: 'rev_1',
        data: {
          authorId: 'closing_uid',
          authorName: 'Karim Benali',
          rating: 5,
          comment: 'Great electrician',
        },
      },
    ]);
    const convs = makeAdapter([
      {
        id: 'conv_1',
        data: {
          participantIds: ['closing_uid', 'partner_uid'],
          participantNames: ['Karim Benali', 'Partner Name'],
          unreadBy: ['closing_uid', 'partner_uid'],
        },
      },
    ]);
    const msgs = makeAdapter([
      {
        id: 'msg_1',
        data: {
          senderId: 'closing_uid',
          senderName: 'Karim Benali',
          body: 'Bonjour',
        },
      },
      {
        id: 'msg_2',
        data: {
          senderId: 'partner_uid',
          senderName: 'Partner Name',
          body: 'Salam',
        },
      },
    ]);

    const res = await anonymizeSharedUserRecords('closing_uid', {
      applications: apps.adapter,
      serviceRequests: reqs.adapter,
      reviews: reviews.adapter,
      conversations: convs.adapter,
      messagesForConversation: () => msgs.adapter,
      nowValue: () => 'SERVER_TIME',
    });

    expect(res).toEqual({
      applicationsUpdated: 1,
      serviceRequestsUpdated: 1,
      reviewsUpdated: 1,
      conversationsUpdated: 1,
      messagesUpdated: 1,
    });
    expect(apps.docs[0].data.applicantName).toBe(REDACTED_ACCOUNT_NAME);
    expect(apps.docs[0].data.coverLetter).toBe(REDACTED_COVER_LETTER);
    expect(apps.docs[0].data.cvSummary).toBe('');
    expect(reqs.docs[0].data.customerName).toBe(REDACTED_ACCOUNT_NAME);
    expect(reqs.docs[0].data.commune).toBe('');
    expect(reviews.docs[0].data.authorName).toBe(REDACTED_REVIEW_AUTHOR);
    expect(reviews.docs[0].data.comment).toBe('Great electrician');
    expect(convs.docs[0].data.participantNames).toEqual([REDACTED_ACCOUNT_NAME, 'Partner Name']);
    expect(convs.docs[0].data.unreadBy).toEqual(['partner_uid']);
    expect(msgs.docs[0].data.senderName).toBe(REDACTED_ACCOUNT_NAME);
    expect(msgs.docs[1].data.senderName).toBe('Partner Name');
  });

  it('enforces pre-auth IP rate limiting BEFORE JWT/Firestore eligibility verification', async () => {
    let eligibilityCalls = 0;
    const isolatedApp = createApp({
      preAuthIpMaxRequests: 3,
      verifyEligibility: async () => {
        eligibilityCalls += 1;
        return { ok: true };
      },
    });
    const isolatedServer = await new Promise<http.Server>((resolve) => {
      const s = isolatedApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = isolatedServer.address();
      const url = `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : 0}`;
      const statuses: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await fetch(`${url}/api/match`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile: {}, opportunities: [] }),
        });
        statuses.push(res.status);
      }
      expect(statuses).toEqual([401, 401, 401, 429]);
      expect(eligibilityCalls).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) => {
        isolatedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('ignores spoofed X-Forwarded-For headers when trust proxy is disabled or peer is untrusted', () => {
    expect(
      resolveClientIp(
        {
          headers: { 'x-forwarded-for': '203.0.113.99' },
          socket: { remoteAddress: '127.0.0.1' },
        },
        0
      )
    ).toBe('127.0.0.1');

    expect(
      resolveClientIp(
        {
          headers: { 'x-forwarded-for': '203.0.113.99, 198.51.100.20' },
          socket: { remoteAddress: '10.0.0.5' },
        },
        1
      )
    ).toBe('198.51.100.20');

    expect(
      resolveClientIp(
        {
          headers: { 'x-forwarded-for': '203.0.113.99' },
          socket: { remoteAddress: '198.51.100.77' },
        },
        1
      )
    ).toBe('198.51.100.77');
  });

  it('fails closed when VITEST is set in production or without explicit test-harness opt-in', async () => {
    expect(
      isProductionRuntime({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)
    ).toBe(true);
    expect(
      isProductionRuntime({ K_SERVICE: 'forsati-dz-prod' } as NodeJS.ProcessEnv)
    ).toBe(true);
    expect(
      isProductionRuntime({ NODE_ENV: 'production', VITEST: 'true' } as NodeJS.ProcessEnv)
    ).toBe(true);

    const authUser = {
      uid: 'uid_1',
      email: 'u@example.dz',
      authTime: Math.floor(Date.now() / 1000),
      idToken: 'fake-token',
    };

    // Even when VITEST='true' is set, verifyFirestoreEligibility must NEVER bypass Firestore
    const closedResult = await verifyFirestoreEligibility(authUser, {
      NODE_ENV: 'test',
      VITEST: 'true',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    } as NodeJS.ProcessEnv);
    expect(closedResult.ok).toBe(false);

    // Production must also reject alg: 'none' bearer tokens even if FIREBASE_AUTH_EMULATOR_HOST is set
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const prodApp = createApp();
    const prodServer = await new Promise<http.Server>((resolve) => {
      const s = prodApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = prodServer.address();
      const url = `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : 0}`;
      const res = await fetch(`${url}/api/fraud-check`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeEmulatorJwt()}`,
        },
        body: JSON.stringify({ kind: 'job', title: 'Test', description: 'Test description 123456' }),
      });
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: string }).error).toBe('INVALID_TOKEN_SIGNATURE_ALG');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve, reject) => {
        prodServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('blocks Auth delete when Storage IAM fails (403) and recovers cleanly on idempotent retry', async () => {
    const deletionStore = new InMemoryAccountDeletionStore();
    let storageShouldFail = true;
    let authDeleteCalls = 0;

    const stagedApp = createApp({
      accountDeletionStore: deletionStore,
      storageCleanup: async (uid) => {
        if (storageShouldFail) {
          return {
            status: 'iam_denied',
            deletedPaths: [],
            remainingPaths: [`cvs/${uid}/cv.pdf`],
            skippedCrossUidCount: 0,
            errorCode: 'STORAGE_IAM_DENIED',
          };
        }
        return {
          status: 'cleaned',
          deletedPaths: [`cvs/${uid}/cv.pdf`],
          remainingPaths: [],
          skippedCrossUidCount: 0,
        };
      },
      verifyFirestoreCleanup: async (u) => ({
        ok: true,
        verifiedPaths: [`users/${u.uid}`, `users/${u.uid}/private/info`, `profiles/${u.uid}`],
        credentialMode: 'service_account_oauth',
      }),
      deleteAuthAccount: async () => {
        authDeleteCalls += 1;
        return { ok: true };
      },
    });

    const stagedServer = await new Promise<http.Server>((resolve) => {
      const s = stagedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = stagedServer.address();
      const url = `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : 0}`;
      const token = makeEmulatorJwt({ sub: 'iam_retry_uid' });

      const preflightFail = await fetch(`${url}/api/account/delete/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(preflightFail.status).toBe(502);
      const failJson = (await preflightFail.json()) as {
        error: string;
        code: string;
        stage: string;
        authDeleted: boolean;
        retryable: boolean;
        deletionId: string;
      };
      expect(failJson.error).toBe('STORAGE_CLEANUP_FAILED');
      expect(failJson.code).toBe('STORAGE_IAM_DENIED');
      expect(failJson.stage).toBe('storage_failed');
      expect(failJson.authDeleted).toBe(false);
      expect(failJson.retryable).toBe(true);
      expect(failJson.deletionId).toBeTruthy();

      // Direct call to /api/account/delete while Storage fails MUST also block Auth delete
      const directFail = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          deletionId: failJson.deletionId,
          firestoreCleanupConfirmed: true,
        }),
      });
      expect(directFail.status).toBe(502);
      expect(authDeleteCalls).toBe(0);

      // Recovery retry with the SAME deletionId succeeds cleanly
      storageShouldFail = false;
      const preflightRetry = await fetch(`${url}/api/account/delete/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: failJson.deletionId }),
      });
      expect(preflightRetry.status).toBe(200);
      const retryPrefJson = (await preflightRetry.json()) as { deletionId: string; stage: string };
      expect(retryPrefJson.deletionId).toBe(failJson.deletionId);
      expect(retryPrefJson.stage).toBe('storage_completed');

      const finalOk = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          deletionId: failJson.deletionId,
        }),
      });
      expect(finalOk.status).toBe(200);
      const okJson = (await finalOk.json()) as {
        deleted: boolean;
        stage: string;
        authDeleted: boolean;
        firestoreVerified: boolean;
      };
      expect(okJson.deleted).toBe(true);
      expect(okJson.stage).toBe('completed');
      expect(okJson.authDeleted).toBe(true);
      expect(okJson.firestoreVerified).toBe(true);
      expect(authDeleteCalls).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => {
        stagedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('blocks Auth delete when Firestore cleanup fails or documents remain, and executes Storage -> Firestore -> Auth strictly in order', async () => {
    const events: string[] = [];
    let docsRemain = true;
    let authDeleteCalls = 0;
    const deletionStore = new InMemoryAccountDeletionStore();

    const stagedApp = createApp({
      accountDeletionStore: deletionStore,
      storageCleanup: async (uid) => {
        events.push(`storage:${uid}`);
        return {
          status: 'cleaned',
          deletedPaths: [`cvs/${uid}/cv.pdf`],
          remainingPaths: [],
          skippedCrossUidCount: 0,
        };
      },
      verifyFirestoreCleanup: async (u) => {
        events.push(`firestore:${u.uid}`);
        if (docsRemain) {
          return {
            ok: false,
            status: 409,
            errorCode: 'FIRESTORE_DOCS_REMAINING',
            remainingPaths: [`users/${u.uid}`],
          };
        }
        return {
          ok: true,
          verifiedPaths: [`users/${u.uid}`, `users/${u.uid}/private/info`, `profiles/${u.uid}`],
          credentialMode: 'service_account_oauth',
        };
      },
      deleteAuthAccount: async (u) => {
        events.push(`auth:${u.uid}`);
        authDeleteCalls += 1;
        return { ok: true };
      },
    });

    const stagedServer = await new Promise<http.Server>((resolve) => {
      const s = stagedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = stagedServer.address();
      const url = `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : 0}`;
      const ownerToken = makeEmulatorJwt({ sub: 'order_owner_1' });
      const attackerToken = makeEmulatorJwt({ sub: 'attacker_uid_2' });

      // Even if client sends firestoreCleanupConfirmed: true, remaining Firestore docs block Auth delete
      const spoofConfirmRes = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', firestoreCleanupConfirmed: true }),
      });
      expect(spoofConfirmRes.status).toBe(409);
      const spoofJson = (await spoofConfirmRes.json()) as {
        error: string;
        code: string;
        deletionId: string;
        stage: string;
        authDeleted: boolean;
      };
      expect(spoofJson.error).toBe('FIRESTORE_CLEANUP_FAILED');
      expect(spoofJson.code).toBe('FIRESTORE_DOCS_REMAINING');
      expect(spoofJson.stage).toBe('firestore_failed');
      expect(spoofJson.authDeleted).toBe(false);
      expect(authDeleteCalls).toBe(0);

      const ownerRec = await deletionStore.getLatestForUid('order_owner_1');
      expect(ownerRec?.deletionId).toBe(spoofJson.deletionId);

      // Cross-UID attempt reusing another user's deletionId is rejected with 403
      const crossIdRes = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${attackerToken}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          deletionId: ownerRec!.deletionId,
        }),
      });
      expect(crossIdRes.status).toBe(403);
      expect(((await crossIdRes.json()) as { error: string }).error).toBe('FORBIDDEN_TARGET_USER');

      // Firestore remaining documents blocks Auth delete
      const remainingRes = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          deletionId: ownerRec!.deletionId,
        }),
      });
      expect(remainingRes.status).toBe(409);
      const remJson = (await remainingRes.json()) as {
        error: string;
        stage: string;
        authDeleted: boolean;
        remainingPaths: string[];
      };
      expect(remJson.error).toBe('FIRESTORE_CLEANUP_FAILED');
      expect(remJson.stage).toBe('firestore_failed');
      expect(remJson.authDeleted).toBe(false);
      expect(remJson.remainingPaths).toEqual(['users/order_owner_1']);
      expect(authDeleteCalls).toBe(0);

      // Once Firestore cleanup finishes, retry resumes from storage_completed without re-running storageCleanup
      events.length = 0;
      docsRemain = false;
      const finalRes = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          deletionId: ownerRec!.deletionId,
        }),
      });
      expect(finalRes.status).toBe(200);
      expect(events).toEqual([
        'firestore:order_owner_1',
        'auth:order_owner_1',
      ]);
      expect(authDeleteCalls).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => {
        stagedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('deleteAccountAndPersonalData aborts before Firestore if preflight Storage fails and aborts before /api/account/delete if Firestore fails', async () => {
    const uid = 'client_orch_uid';
    const session = {
      uid,
      emailVerified: true,
      token: 'mock-jwt',
      authTimeMs: Date.now() - 5000,
    };

    // Case 1: Storage preflight fails -> Firestore and Auth delete MUST NOT run
    let firestoreCalls = 0;
    let finalDeleteCalls = 0;
    await expect(
      deleteAccountAndPersonalData(uid, 'cvs/client_orch_uid/resume.pdf', {
        getSession: async () => session,
        fetchImpl: async (input) => {
          const path = typeof input === 'string' ? input : input.toString();
          if (path.includes('/preflight')) {
            return new Response(
              JSON.stringify({ error: 'STORAGE_CLEANUP_FAILED', authDeleted: false }),
              { status: 502, headers: { 'Content-Type': 'application/json' } }
            );
          }
          finalDeleteCalls += 1;
          return new Response(JSON.stringify({ deleted: true }), { status: 200 });
        },
        deleteOwnedCollections: async () => {
          firestoreCalls += 1;
        },
        anonymizeShared: async () => {
          firestoreCalls += 1;
          return {
            applicationsUpdated: 0,
            serviceRequestsUpdated: 0,
            reviewsUpdated: 0,
            conversationsUpdated: 0,
            messagesUpdated: 0,
          };
        },
        deletePrimaryDocs: async () => {
          firestoreCalls += 1;
        },
      })
    ).rejects.toThrow('STORAGE_CLEANUP_FAILED');
    expect(firestoreCalls).toBe(0);
    expect(finalDeleteCalls).toBe(0);

    // Case 2: Firestore fails -> /api/account/delete MUST NOT run
    await expect(
      deleteAccountAndPersonalData(uid, 'cvs/client_orch_uid/resume.pdf', {
        getSession: async () => session,
        fetchImpl: async (input) => {
          const path = typeof input === 'string' ? input : input.toString();
          if (path.includes('/preflight')) {
            return new Response(
              JSON.stringify({
                authorized: true,
                deletionId: 'del_case_2',
                storageVerifiedBy: 'server',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          finalDeleteCalls += 1;
          return new Response(JSON.stringify({ deleted: true }), { status: 200 });
        },
        deleteOwnedCollections: async () => {
          throw new Error('FIRESTORE_TRANSIENT_FAILURE');
        },
        anonymizeShared: async () => {
          throw new Error('SHOULD_NOT_REACH');
        },
        deletePrimaryDocs: async () => {},
      })
    ).rejects.toThrow('FIRESTORE_TRANSIENT_FAILURE');
    expect(finalDeleteCalls).toBe(0);

    // Case 3: Full success executes in strict stage sequence
    const stageHistory: AccountDeletionClientStage[] = [];
    const callOrder: string[] = [];
    const finalBodies: Array<Record<string, unknown>> = [];
    const res = await deleteAccountAndPersonalData(uid, 'cvs/client_orch_uid/resume.pdf', {
      getSession: async () => session,
      onStageChange: (stage) => stageHistory.push(stage),
      fetchImpl: async (input, init) => {
        const path = typeof input === 'string' ? input : input.toString();
        if (path.includes('/preflight')) {
          callOrder.push('preflight_storage');
          return new Response(
            JSON.stringify({
              authorized: true,
              deletionId: 'del_case_3_ok',
              storageVerifiedBy: 'server',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        callOrder.push('final_auth_delete');
        finalBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify({ deleted: true, deletionId: 'del_case_3_ok', stage: 'completed' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      deleteOwnedCollections: async () => {
        callOrder.push('delete_owned');
      },
      anonymizeShared: async () => {
        callOrder.push('anonymize_shared');
        return {
          applicationsUpdated: 1,
          serviceRequestsUpdated: 0,
          reviewsUpdated: 0,
          conversationsUpdated: 1,
          messagesUpdated: 1,
        };
      },
      deletePrimaryDocs: async () => {
        callOrder.push('delete_primary_docs');
      },
      clearLocalSessionAndSignOut: async () => {
        callOrder.push('sign_out');
      },
    });

    expect(res).toEqual({ deletionId: 'del_case_3_ok', stage: 'completed' });
    expect(stageHistory).toEqual([
      'preflight_storage',
      'firestore_cleaning',
      'auth_deleting',
      'completed',
    ]);
    expect(callOrder).toEqual([
      'preflight_storage',
      'delete_owned',
      'anonymize_shared',
      'delete_primary_docs',
      'final_auth_delete',
      'sign_out',
    ]);
    expect(finalBodies[0]).toEqual({
      confirm: 'DELETE',
      deletionId: 'del_case_3_ok',
    });
  });

  it('fails closed in production when server Storage credentials are unavailable, never calling Auth delete', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let authDeleteCalls = 0;

    const prodFailClosedApp = createApp({
      storageCleanup: async () => ({
        status: 'skipped_no_server_storage_creds',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
        errorCode: 'STORAGE_CREDENTIALS_UNAVAILABLE',
      }),
      verifyFirestoreCleanup: async (u) => ({
        ok: true,
        verifiedPaths: [`users/${u.uid}`],
        credentialMode: 'service_account_oauth',
      }),
      deleteAuthAccount: async () => {
        authDeleteCalls += 1;
        return { ok: true };
      },
    });

    // Directly test production check via verify/storage stage behavior using an authorized request
    const prodServer = await new Promise<http.Server>((resolve) => {
      const s = prodFailClosedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      // With VITEST=true unset, isProductionRuntime returns true under NODE_ENV=production
      expect(isProductionRuntime({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(true);
      const addr = prodServer.address();
      const url = `http://127.0.0.1:${addr && typeof addr === 'object' ? addr.port : 0}`;
      // Even if a request reaches preflight/delete with emulator disabled in prod, Auth is never deleted
      const res = await fetch(`${url}/api/account/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeEmulatorJwt({ sub: 'prod_uid_1' })}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(res.status).toBe(401);
      expect(authDeleteCalls).toBe(0);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve, reject) => {
        prodServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('verifyUserFirestoreCleanup independently enforces primary 404, 5 owned collections empty, and shared PII anonymization without harming counterparty records', async () => {
    const authUser = {
      uid: 'fs_verify_uid',
      email: 'verify@example.dz',
      authTime: Math.floor(Date.now() / 1000),
      idToken: makeEmulatorJwt({ sub: 'fs_verify_uid' }),
    };

    const mockDb = {
      primaryDocs: new Set<string>([
        'users/fs_verify_uid',
        'users/fs_verify_uid/private/info',
        'profiles/fs_verify_uid',
      ]),
      owned: {
        favorites: [{ id: 'fav_1', userId: 'fs_verify_uid' }],
        notifications: [] as Array<{ id: string }>,
        jobs: [{ id: 'job_1', employerId: 'fs_verify_uid' }],
        services: [] as Array<{ id: string }>,
        companies: [] as Array<{ id: string }>,
      },
      applications: [
        {
          id: 'app_1',
          applicantId: 'fs_verify_uid',
          employerId: 'counterparty_emp',
          applicantName: 'Real Private Name',
          coverLetter: 'Private letter',
          cvSummary: 'Private CV summary',
          status: 'accepted',
        },
      ],
      serviceRequests: [
        {
          id: 'req_1',
          customerId: 'fs_verify_uid',
          providerId: 'counterparty_prov',
          customerName: 'Real Private Name',
          commune: 'Hydra',
          details: 'Install lighting',
        },
      ],
      reviews: [
        {
          id: 'rev_1',
          authorId: 'fs_verify_uid',
          authorName: 'Real Private Name',
          rating: 5,
          comment: 'Excellent punctual technician.',
        },
      ],
      conversations: [
        {
          id: 'conv_1',
          participantIds: ['fs_verify_uid', 'counterparty_emp'],
          participantNames: ['Real Private Name', 'Counterparty Company'],
          unreadBy: ['fs_verify_uid', 'counterparty_emp'],
        },
      ],
      messages: [
        {
          id: 'm1',
          convId: 'conv_1',
          senderId: 'fs_verify_uid',
          senderName: 'Real Private Name',
          body: 'Hello',
        },
        {
          id: 'm2',
          convId: 'conv_1',
          senderId: 'counterparty_emp',
          senderName: 'Counterparty Company',
          body: 'Welcome',
        },
      ],
    };

    const strVal = (v: string) => ({ stringValue: v });
    const mockFetch: typeof fetch = async (input, init) => {
      const urlObj = new URL(typeof input === 'string' ? input : input.toString());
      if (!init?.method || init.method === 'GET') {
        const match = urlObj.pathname.match(/\/documents\/(.+)$/);
        const rel = match ? decodeURIComponent(match[1]) : '';
        if (mockDb.primaryDocs.has(rel)) {
          return new Response(JSON.stringify({ name: `projects/p/databases/d/documents/${rel}`, fields: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }

      if (urlObj.pathname.endsWith(':runQuery') && init.method === 'POST') {
        const q = JSON.parse(String(init.body || '{}')) as {
          structuredQuery: {
            from: Array<{ collectionId: string; allDescendants?: boolean }>;
            where: { fieldFilter: { field: { fieldPath: string }; value: { stringValue: string } } };
          };
        };
        const col = q.structuredQuery.from[0].collectionId;
        const targetUid = q.structuredQuery.where.fieldFilter.value.stringValue;
        const rows: Array<{ document: { name: string; fields: Record<string, unknown> } }> = [];

        if (col === 'favorites' || col === 'notifications' || col === 'jobs' || col === 'services' || col === 'companies') {
          for (const item of mockDb.owned[col]) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/${col}/${item.id}`,
                fields: {},
              },
            });
          }
        } else if (col === 'applications') {
          for (const a of mockDb.applications.filter((x) => x.applicantId === targetUid)) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/applications/${a.id}`,
                fields: {
                  applicantName: strVal(a.applicantName),
                  coverLetter: strVal(a.coverLetter),
                  cvSummary: strVal(a.cvSummary),
                },
              },
            });
          }
        } else if (col === 'serviceRequests') {
          for (const r of mockDb.serviceRequests.filter((x) => x.customerId === targetUid)) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/serviceRequests/${r.id}`,
                fields: {
                  customerName: strVal(r.customerName),
                  commune: strVal(r.commune),
                },
              },
            });
          }
        } else if (col === 'reviews') {
          for (const rv of mockDb.reviews.filter((x) => x.authorId === targetUid)) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/reviews/${rv.id}`,
                fields: {
                  authorName: strVal(rv.authorName),
                },
              },
            });
          }
        } else if (col === 'conversations') {
          for (const c of mockDb.conversations.filter((x) => x.participantIds.includes(targetUid))) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/conversations/${c.id}`,
                fields: {
                  participantIds: { arrayValue: { values: c.participantIds.map(strVal) } },
                  participantNames: { arrayValue: { values: c.participantNames.map(strVal) } },
                  unreadBy: { arrayValue: { values: c.unreadBy.map(strVal) } },
                },
              },
            });
          }
        } else if (col === 'messages') {
          for (const m of mockDb.messages.filter((x) => x.senderId === targetUid)) {
            rows.push({
              document: {
                name: `projects/p/databases/d/documents/conversations/${m.convId}/messages/${m.id}`,
                fields: {
                  senderName: strVal(m.senderName),
                },
              },
            });
          }
        }

        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('', { status: 404 });
    };

    // 1. Primary docs remaining -> blocked with 409 FIRESTORE_DOCS_REMAINING
    const primaryFail = await verifyUserFirestoreCleanup(authUser, process.env, { fetchImpl: mockFetch });
    expect(primaryFail.ok).toBe(false);
    if (!primaryFail.ok) {
      expect(primaryFail.status).toBe(409);
      expect(primaryFail.errorCode).toBe('FIRESTORE_DOCS_REMAINING');
      expect(primaryFail.remainingPaths).toContain('users/fs_verify_uid');
    }

    // 2. Primary docs removed, owned docs remaining -> blocked with 409 FIRESTORE_OWNED_DOCS_REMAINING
    mockDb.primaryDocs.clear();
    const ownedFail = await verifyUserFirestoreCleanup(authUser, process.env, { fetchImpl: mockFetch });
    expect(ownedFail.ok).toBe(false);
    if (!ownedFail.ok) {
      expect(ownedFail.status).toBe(409);
      expect(ownedFail.errorCode).toBe('FIRESTORE_OWNED_DOCS_REMAINING');
      expect(ownedFail.remainingPaths).toEqual(['favorites/fav_1', 'jobs/job_1']);
    }

    // 3. Owned collections emptied, unredacted shared PII -> blocked with 409 FIRESTORE_SHARED_PII_REMAINING
    mockDb.owned.favorites = [];
    mockDb.owned.jobs = [];
    const sharedFail = await verifyUserFirestoreCleanup(authUser, process.env, { fetchImpl: mockFetch });
    expect(sharedFail.ok).toBe(false);
    if (!sharedFail.ok) {
      expect(sharedFail.status).toBe(409);
      expect(sharedFail.errorCode).toBe('FIRESTORE_SHARED_PII_REMAINING');
      expect(sharedFail.remainingPaths).toContain('applications/app_1');
      expect(sharedFail.remainingPaths).toContain('conversations/conv_1');
      expect(sharedFail.remainingPaths).toContain('conversations/conv_1/messages/m1');
    }

    // 4. Shared PII redacted while counterparty names/messages/review ratings stay intact -> passes verification
    mockDb.applications[0].applicantName = REDACTED_ACCOUNT_NAME;
    mockDb.applications[0].coverLetter = REDACTED_COVER_LETTER;
    mockDb.applications[0].cvSummary = '';
    mockDb.serviceRequests[0].customerName = REDACTED_ACCOUNT_NAME;
    mockDb.serviceRequests[0].commune = '';
    mockDb.reviews[0].authorName = REDACTED_REVIEW_AUTHOR;
    mockDb.conversations[0].participantNames = [REDACTED_ACCOUNT_NAME, 'Counterparty Company'];
    mockDb.conversations[0].unreadBy = ['counterparty_emp'];
    mockDb.messages[0].senderName = REDACTED_ACCOUNT_NAME;

    const passRes = await verifyUserFirestoreCleanup(authUser, process.env, { fetchImpl: mockFetch });
    expect(passRes.ok).toBe(true);
    expect(mockDb.conversations[0].participantNames[1]).toBe('Counterparty Company');
    expect(mockDb.messages[1].senderName).toBe('Counterparty Company');
    expect(mockDb.reviews[0].rating).toBe(5);
    expect(mockDb.reviews[0].comment).toBe('Excellent punctual technician.');
  });

  it('FirestoreServerAccountDeletionStore persists stages across separate server instances, resumes safely, enforces distributed locks (409), rejects cross-UID tampering (403), and purges expired TTL records', async () => {
    interface StoredFsDoc {
      fields: Record<string, Record<string, unknown>>;
      updateTime: string;
    }
    const backingStore = new Map<string, StoredFsDoc>();
    let revCounter = 1;

    const simFirestoreFetch: typeof fetch = async (input, init) => {
      const urlObj = new URL(typeof input === 'string' ? input : input.toString());
      const method = init?.method || 'GET';

      if (urlObj.pathname.endsWith(':runQuery') && method === 'POST') {
        const q = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery?: {
            where?: { fieldFilter?: { field?: { fieldPath?: string }; op?: string; value?: { stringValue?: string } } };
          };
        };
        const filterField = q.structuredQuery?.where?.fieldFilter?.field?.fieldPath;
        const filterVal = q.structuredQuery?.where?.fieldFilter?.value?.stringValue || '';
        const rows: Array<{ document: { name: string; fields: Record<string, unknown> } }> = [];
        for (const [docPath, docVal] of backingStore.entries()) {
          if (!docPath.startsWith('accountDeletionJobs/')) continue;
          if (filterField === 'expiresAt') {
            const exp = docVal.fields.expiresAt?.stringValue as string | undefined;
            if (!exp || exp > filterVal) continue;
          } else if ((docVal.fields.stage?.stringValue as string | undefined) !== 'completed') {
            continue;
          }
          rows.push({
            document: {
              name: `projects/gen-lang-client-0135957083/databases/ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7/documents/${docPath}`,
              fields: docVal.fields,
            },
          });
        }
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const relMatch = urlObj.pathname.match(/\/documents\/(.+)$/);
      const relPath = relMatch ? decodeURIComponent(relMatch[1]) : '';
      if (!relPath) return new Response('', { status: 404 });

      if (method === 'GET') {
        const found = backingStore.get(relPath);
        if (!found) return new Response('', { status: 404 });
        return new Response(JSON.stringify({ name: relPath, ...found }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'PATCH') {
        const existsPrecond = urlObj.searchParams.get('currentDocument.exists');
        const updateTimePrecond = urlObj.searchParams.get('currentDocument.updateTime');
        const existing = backingStore.get(relPath);

        if (existsPrecond === 'false' && existing) {
          return new Response('', { status: 409 });
        }
        if (updateTimePrecond && (!existing || existing.updateTime !== updateTimePrecond)) {
          return new Response('', { status: 409 });
        }

        const payload = JSON.parse(String(init?.body || '{}')) as {
          fields?: Record<string, Record<string, unknown>>;
        };
        const maskPaths = urlObj.searchParams.getAll('updateMask.fieldPaths');
        const nextFields = existing && maskPaths.length > 0 ? { ...existing.fields } : {};
        for (const [k, v] of Object.entries(payload.fields || {})) {
          nextFields[k] = v;
        }
        revCounter += 1;
        const saved: StoredFsDoc = {
          fields: nextFields,
          updateTime: `2026-12-09T00:00:0${revCounter}.000000Z`,
        };
        backingStore.set(relPath, saved);
        return new Response(JSON.stringify({ name: relPath, ...saved }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (method === 'DELETE') {
        backingStore.delete(relPath);
        return new Response(null, { status: 204 });
      }

      return new Response('', { status: 500 });
    };

    const storeInstanceA = new FirestoreServerAccountDeletionStore({
      fetchImpl: simFirestoreFetch,
      accessToken: 'sa-server-token',
    });
    const storeInstanceB = new FirestoreServerAccountDeletionStore({
      fetchImpl: simFirestoreFetch,
      accessToken: 'sa-server-token',
    });
    expect(storeInstanceA.persistenceMode).toBe('firestore_server');
    expect(storeInstanceA.isPersistent).toBe(true);
    expect(storeInstanceA.isDistributed).toBe(true);

    let storageRuns = 0;
    let fsVerifyRuns = 0;
    let authDeleteRuns = 0;
    let allowFsPass = false;
    let allowAuthPass = false;

    const appA = createApp({
      accountDeletionStore: storeInstanceA,
      storageCleanup: async (uid) => {
        storageRuns += 1;
        return { status: 'cleaned', deletedPaths: [`cvs/${uid}/cv.pdf`], remainingPaths: [], skippedCrossUidCount: 0 };
      },
      verifyFirestoreCleanup: async (u) => {
        fsVerifyRuns += 1;
        return allowFsPass
          ? { ok: true, verifiedPaths: [`users/${u.uid}`], credentialMode: 'service_account_oauth' }
          : { ok: false, status: 409, errorCode: 'FIRESTORE_OWNED_DOCS_REMAINING', remainingPaths: ['jobs/j1'] };
      },
      deleteAuthAccount: async () => {
        authDeleteRuns += 1;
        return allowAuthPass ? { ok: true } : { ok: false, status: 502, error: 'TRANSIENT_AUTH_ERR' };
      },
    });

    // Separate server instance backed by the SAME Firestore store simulates restart / 2nd Cloud Run replica
    const appB = createApp({
      accountDeletionStore: storeInstanceB,
      storageCleanup: async (uid) => {
        storageRuns += 1;
        return { status: 'cleaned', deletedPaths: [`cvs/${uid}/cv.pdf`], remainingPaths: [], skippedCrossUidCount: 0 };
      },
      verifyFirestoreCleanup: async (u) => {
        fsVerifyRuns += 1;
        return allowFsPass
          ? { ok: true, verifiedPaths: [`users/${u.uid}`], credentialMode: 'service_account_oauth' }
          : { ok: false, status: 409, errorCode: 'FIRESTORE_OWNED_DOCS_REMAINING', remainingPaths: ['jobs/j1'] };
      },
      deleteAuthAccount: async () => {
        authDeleteRuns += 1;
        return allowAuthPass ? { ok: true } : { ok: false, status: 502, error: 'TRANSIENT_AUTH_ERR' };
      },
    });

    const serverA = await new Promise<http.Server>((resolve) => {
      const s = appA.listen(0, '127.0.0.1', () => resolve(s));
    });
    const serverB = await new Promise<http.Server>((resolve) => {
      const s = appB.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const portA = (serverA.address() as { port: number }).port;
      const portB = (serverB.address() as { port: number }).port;
      const urlA = `http://127.0.0.1:${portA}`;
      const urlB = `http://127.0.0.1:${portB}`;
      const ownerToken = makeEmulatorJwt({ sub: 'cloudrun_uid_1' });
      const attackerToken = makeEmulatorJwt({ sub: 'cloudrun_attacker' });

      // Step 1 on Instance A: preflight completes Storage -> state stored in Firestore
      const preRes = await fetch(`${urlA}/api/account/delete/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(preRes.status).toBe(200);
      const preJson = (await preRes.json()) as {
        deletionId: string;
        stage: string;
        persistenceMode: string;
      };
      expect(preJson.stage).toBe('storage_completed');
      expect(preJson.persistenceMode).toBe('firestore_server');
      expect(storageRuns).toBe(1);

      // Step 2 on Instance B: cross-UID tampering with Instance A's deletionId is rejected (403)
      const crossRes = await fetch(`${urlB}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${attackerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: preJson.deletionId }),
      });
      expect(crossRes.status).toBe(403);
      expect(((await crossRes.json()) as { error: string }).error).toBe('FORBIDDEN_TARGET_USER');

      // Step 3 on Instance B: retry fails at Firestore verification without re-running Storage cleanup
      const fsFailRes = await fetch(`${urlB}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: preJson.deletionId }),
      });
      expect(fsFailRes.status).toBe(409);
      expect(storageRuns).toBe(1);
      expect(fsVerifyRuns).toBe(1);
      expect(authDeleteRuns).toBe(0);

      // Step 4 on Instance B: Firestore now passes, Auth fails transiently -> reverts to firestore_completed
      allowFsPass = true;
      const authFailRes = await fetch(`${urlB}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: preJson.deletionId }),
      });
      expect(authFailRes.status).toBe(502);
      const authFailJson = (await authFailRes.json()) as { stage: string; authDeleted: boolean };
      expect(authFailJson.stage).toBe('firestore_completed');
      expect(authFailJson.authDeleted).toBe(false);
      expect(storageRuns).toBe(1);
      expect(fsVerifyRuns).toBe(2);
      expect(authDeleteRuns).toBe(1);

      // Concurrent lock held across instances blocks competing deletion attempt with 409 DELETION_IN_PROGRESS
      const lockAcquired = await storeInstanceA.acquireUidLock('cloudrun_uid_1', 'worker_lock_holder', 30_000);
      expect(lockAcquired).toBe(true);
      const lockedRes = await fetch(`${urlB}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: preJson.deletionId }),
      });
      expect(lockedRes.status).toBe(409);
      expect(((await lockedRes.json()) as { error: string }).error).toBe('DELETION_IN_PROGRESS');
      await storeInstanceA.releaseUidLock('cloudrun_uid_1', 'worker_lock_holder');

      // Step 5 on Instance A: final retry resumes directly from firestore_completed -> executes Auth delete ONLY
      allowAuthPass = true;
      const okRes = await fetch(`${urlA}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: preJson.deletionId }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        deleted: boolean;
        stage: string;
        authDeleted: boolean;
        persistenceMode: string;
      };
      expect(okJson.deleted).toBe(true);
      expect(okJson.stage).toBe('completed');
      expect(okJson.authDeleted).toBe(true);
      expect(okJson.persistenceMode).toBe('firestore_server');
      expect(storageRuns).toBe(1);
      expect(fsVerifyRuns).toBe(2);
      expect(authDeleteRuns).toBe(2);

      // Step 6: Expired 30-day completed record is purged while recent records stay intact
      await storeInstanceA.upsert({
        deletionId: 'del_expired_old_job',
        uid: 'old_uid_expired',
        stage: 'completed',
        storageDeletedCount: 1,
        storageRemainingCount: 0,
        firestoreVerified: true,
        authDeleted: true,
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
        expiresAt: '2025-02-01T00:00:00.000Z',
      });
      const purgedCount = await storeInstanceB.cleanupExpiredCompleted(Date.now());
      expect(purgedCount).toBe(1);
      expect(await storeInstanceA.get('del_expired_old_job')).toBeUndefined();
      expect(await storeInstanceA.get(preJson.deletionId)).toBeDefined();
    } finally {
      await Promise.all([
        new Promise<void>((resolve, reject) => serverA.close((err) => (err ? reject(err) : resolve()))),
        new Promise<void>((resolve, reject) => serverB.close((err) => (err ? reject(err) : resolve()))),
      ]);
    }
  });

  it('ResilientAccountDeletionStore reports non-persistent fallback truthfully when metadata credentials or Firestore IAM are unavailable', async () => {
    const store = new ResilientAccountDeletionStore(
      new FirestoreServerAccountDeletionStore({
        accessTokenProvider: async () => '',
      })
    );
    expect(store.persistenceMode).toBe('firestore_server');

    const acquired = await store.acquireUidLock('starter_tier_uid', 'tok_1');
    expect(acquired).toBe(true);
    expect(store.persistenceMode).toBe('in_memory_non_persistent');
    expect(store.isPersistent).toBe(false);
    expect(store.isDistributed).toBe(false);

    const competing = await store.acquireUidLock('starter_tier_uid', 'tok_2');
    expect(competing).toBe(false);
    await store.releaseUidLock('starter_tier_uid', 'tok_1');
  });

  it('verifyUserFirestoreCleanup uses Cloud Run SA OAuth token (never user ID token), paginates >200 docs, catches subcollection & collectionGroup orphans, preserves other users, and blocks client spoofing', async () => {
    const authUser = {
      uid: 'sa_verify_uid',
      email: 'sa-verify@example.dz',
      authTime: Math.floor(Date.now() / 1000),
      idToken: makeEmulatorJwt({ sub: 'sa_verify_uid' }),
    };

    const strVal = (v: string) => ({ stringValue: v });
    const observedAuthHeaders: string[] = [];
    const seenCollectionGroupMessages: boolean[] = [];

    // 205 applications belonging to sa_verify_uid (page 2 #205 has unredacted PII) + 1 unrelated user's app
    const applications: Array<{ id: string; applicantId: string; applicantName: string; coverLetter: string; cvSummary: string }> =
      Array.from({ length: 205 }, (_, idx) => {
        const num = String(idx + 1).padStart(4, '0');
        const isLastUnredacted = idx === 204;
        return {
          id: `app_${num}`,
          applicantId: 'sa_verify_uid',
          applicantName: isLastUnredacted ? 'Unredacted Page2 User' : REDACTED_ACCOUNT_NAME,
          coverLetter: isLastUnredacted ? 'Leak on page 2' : REDACTED_COVER_LETTER,
          cvSummary: isLastUnredacted ? 'Private summary' : '',
        };
      });
    applications.push({
      id: 'app_other_user',
      applicantId: 'unrelated_other_uid',
      applicantName: 'Other Intact User',
      coverLetter: 'Untouched cover letter',
      cvSummary: 'Untouched CV',
    });

    let includeExtraPrivateDoc = true;
    let includeOrphanMessage = true;

    const saMockFetch: typeof fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.startsWith('http://metadata.google.internal/')) {
        return new Response(JSON.stringify({ access_token: 'cloud-run-sa-oauth-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const headers = (init?.headers || {}) as Record<string, string>;
      if (headers.Authorization) {
        observedAuthHeaders.push(headers.Authorization);
      }

      const urlObj = new URL(urlStr);
      if (!init?.method || init.method === 'GET') {
        const match = urlObj.pathname.match(/\/documents\/(.+)$/);
        const rel = match ? decodeURIComponent(match[1]) : '';
        if (rel === 'users/sa_verify_uid/private' && includeExtraPrivateDoc) {
          return new Response(
            JSON.stringify({
              documents: [{ name: 'projects/p/databases/d/documents/users/sa_verify_uid/private/backup_cv', fields: {} }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }

      if (urlObj.pathname.endsWith(':runQuery') && init.method === 'POST') {
        const q = JSON.parse(String(init.body || '{}')) as {
          structuredQuery: {
            from: Array<{ collectionId: string; allDescendants?: boolean }>;
            where: { fieldFilter: { value: { stringValue: string } } };
            startAt?: { values?: Array<{ referenceValue?: string }> };
            limit?: number;
          };
        };
        const col = q.structuredQuery.from[0].collectionId;
        const allDescendants = q.structuredQuery.from[0].allDescendants === true;
        const targetUid = q.structuredQuery.where.fieldFilter.value.stringValue;
        const cursorName = q.structuredQuery.startAt?.values?.[0]?.referenceValue || '';
        const limit = q.structuredQuery.limit ?? 200;

        let matched: Array<{ name: string; fields: Record<string, unknown> }> = [];
        if (col === 'applications') {
          matched = applications
            .filter((a) => a.applicantId === targetUid)
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((a) => ({
              name: `projects/p/databases/d/documents/applications/${a.id}`,
              fields: {
                applicantName: strVal(a.applicantName),
                coverLetter: strVal(a.coverLetter),
                cvSummary: strVal(a.cvSummary),
              },
            }));
        } else if (col === 'messages' && allDescendants) {
          seenCollectionGroupMessages.push(true);
          if (includeOrphanMessage && targetUid === 'sa_verify_uid') {
            matched = [
              {
                name: 'projects/p/databases/d/documents/conversations/foreign_conv_99/messages/orphan_m',
                fields: { senderName: strVal('Leaked Orphan Sender') },
              },
            ];
          }
        }

        if (cursorName) {
          const cursorIdx = matched.findIndex((d) => d.name === cursorName);
          matched = cursorIdx >= 0 ? matched.slice(cursorIdx + 1) : [];
        }
        const page = matched.slice(0, limit).map((document) => ({ document }));
        return new Response(JSON.stringify(page), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('', { status: 404 });
    };

    const saEnv = { ...process.env, K_SERVICE: 'forsati-dz-prod' } as NodeJS.ProcessEnv;
    delete saEnv.FIRESTORE_EMULATOR_HOST;

    // 1. Extra undocumented doc inside users/{uid}/private blocks deletion even when /private/info is 404
    const extraPrivFail = await verifyUserFirestoreCleanup(authUser, saEnv, { fetchImpl: saMockFetch });
    expect(extraPrivFail.ok).toBe(false);
    expect(extraPrivFail.credentialMode).toBe('service_account_oauth');
    if (!extraPrivFail.ok) {
      expect(extraPrivFail.errorCode).toBe('FIRESTORE_DOCS_REMAINING');
      expect(extraPrivFail.remainingPaths).toContain('users/sa_verify_uid/private/backup_cv');
    }
    expect(observedAuthHeaders.every((h) => h === 'Bearer cloud-run-sa-oauth-token')).toBe(true);
    expect(observedAuthHeaders.some((h) => h.includes(authUser.idToken))).toBe(false);

    // 2. Page-2 unredacted application (#205 > 200 limit) blocks deletion while unrelated user app stays untouched
    includeExtraPrivateDoc = false;
    const page2Fail = await verifyUserFirestoreCleanup(authUser, saEnv, { fetchImpl: saMockFetch });
    expect(page2Fail.ok).toBe(false);
    if (!page2Fail.ok) {
      expect(page2Fail.errorCode).toBe('FIRESTORE_SHARED_PII_REMAINING');
      expect(page2Fail.remainingPaths).toEqual([
        'applications/app_0205',
        'conversations/foreign_conv_99/messages/orphan_m',
      ]);
    }

    // 3. Redacting #205 reveals orphaned nested message caught by collectionGroup messages (allDescendants: true)
    applications[204].applicantName = REDACTED_ACCOUNT_NAME;
    applications[204].coverLetter = REDACTED_COVER_LETTER;
    applications[204].cvSummary = '';
    const orphanFail = await verifyUserFirestoreCleanup(authUser, saEnv, { fetchImpl: saMockFetch });
    expect(seenCollectionGroupMessages.length).toBeGreaterThan(0);
    expect(orphanFail.ok).toBe(false);
    if (!orphanFail.ok) {
      expect(orphanFail.errorCode).toBe('FIRESTORE_SHARED_PII_REMAINING');
      expect(orphanFail.remainingPaths).toContain('conversations/foreign_conv_99/messages/orphan_m');
    }

    // 4. Clearing orphan message allows verification with SA credential; HTTP route cannot be spoofed by client payload
    let blockedAuthDeleteCalls = 0;
    includeOrphanMessage = true;
    const spoofBlockedApp = createApp({
      storageCleanup: async () => ({
        status: 'cleaned',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
      }),
      verifyFirestoreCleanup: (u) => verifyUserFirestoreCleanup(u, saEnv, { fetchImpl: saMockFetch }),
      deleteAuthAccount: async () => {
        blockedAuthDeleteCalls += 1;
        return { ok: true };
      },
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = spoofBlockedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as { port: number }).port;
      const token = makeEmulatorJwt({ sub: 'sa_verify_uid' });

      const spoofRes = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          confirm: 'DELETE',
          firestoreCleanupConfirmed: true,
          cleanupBypass: true,
          remainingPaths: [],
        }),
      });
      expect(spoofRes.status).toBe(409);
      const spoofJson = (await spoofRes.json()) as {
        error: string;
        authDeleted: boolean;
        firestoreVerificationCredential: string;
      };
      expect(spoofJson.error).toBe('FIRESTORE_CLEANUP_FAILED');
      expect(spoofJson.authDeleted).toBe(false);
      expect(spoofJson.firestoreVerificationCredential).toBe('service_account_oauth');
      expect(blockedAuthDeleteCalls).toBe(0);

      // Once orphan message is actually scrubbed, verification + Auth deletion succeed and unrelated user doc stays intact
      includeOrphanMessage = false;
      const okRes = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        deleted: boolean;
        firestoreVerificationCredential: string;
      };
      expect(okJson.deleted).toBe(true);
      expect(okJson.firestoreVerificationCredential).toBe('service_account_oauth');
      expect(blockedAuthDeleteCalls).toBe(1);
      expect(applications[205].applicantName).toBe('Other Intact User');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('verifyUserFirestoreCleanup fails closed on 401/403/5xx, enforces requireServiceAccount strictly, and truthfully marks Starter-Tier fallback', async () => {
    const authUser = {
      uid: 'fail_closed_uid',
      email: 'failclosed@example.dz',
      authTime: Math.floor(Date.now() / 1000),
      idToken: makeEmulatorJwt({ sub: 'fail_closed_uid' }),
    };

    const nonEmulatorEnv = { ...process.env } as NodeJS.ProcessEnv;
    delete nonEmulatorEnv.FIRESTORE_EMULATOR_HOST;
    delete nonEmulatorEnv.K_SERVICE;

    // 1. Missing SA credentials with requireServiceAccount: true fails closed (503)
    const missingSa = await verifyUserFirestoreCleanup(authUser, nonEmulatorEnv, {
      requireServiceAccount: true,
      accessTokenProvider: async () => '',
    });
    expect(missingSa.ok).toBe(false);
    if (!missingSa.ok) {
      expect(missingSa.status).toBe(503);
      expect(missingSa.errorCode).toBe('FIRESTORE_SA_CREDENTIALS_UNAVAILABLE');
    }

    // 2. HTTP 403 or 500 on primary doc / subcollection NEVER gets treated as verified 404 absence
    const status403Fetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/private?pageSize=20')) {
        return new Response('', { status: 403 });
      }
      return new Response('', { status: 404 });
    };
    const priv403 = await verifyUserFirestoreCleanup(authUser, nonEmulatorEnv, {
      fetchImpl: status403Fetch,
      accessToken: 'sa-tok',
      requireServiceAccount: true,
    });
    expect(priv403.ok).toBe(false);
    if (!priv403.ok) {
      expect(priv403.status).toBe(502);
      expect(priv403.errorCode).toBe('FIRESTORE_SA_PERMISSION_DENIED');
    }

    const status500Fetch: typeof fetch = async () => new Response('', { status: 500 });
    const err500 = await verifyUserFirestoreCleanup(authUser, nonEmulatorEnv, {
      fetchImpl: status500Fetch,
      accessToken: 'sa-tok',
      requireServiceAccount: true,
    });
    expect(err500.ok).toBe(false);
    if (!err500.ok) {
      expect(err500.status).toBe(502);
      expect(err500.errorCode).toBe('FIRESTORE_VERIFY_HTTP_500');
    }

    // 3. Starter-tier fallback: SA receives 403, fallback explicitly reports user_id_token_scoped_fallback (never SA)
    const starterFallbackFetch: typeof fetch = async (input, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      if (headers.Authorization === 'Bearer sa-denied-token') {
        return new Response('', { status: 403 });
      }
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith(':runQuery')) {
        const q = JSON.parse(String(init?.body || '{}')) as {
          structuredQuery: { from: Array<{ allDescendants?: boolean }> };
        };
        if (q.structuredQuery.from[0].allDescendants) {
          throw new Error('collectionGroup should not execute in user_id_token_scoped_fallback mode');
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    };

    const starterRes = await verifyUserFirestoreCleanup(authUser, nonEmulatorEnv, {
      fetchImpl: starterFallbackFetch,
      accessToken: 'sa-denied-token',
      requireServiceAccount: false,
    });
    expect(starterRes.ok).toBe(true);
    expect(starterRes.credentialMode).toBe('user_id_token_scoped_fallback');
  });

  it('/api/account/delete reports honest non-persistent flags when ResilientAccountDeletionStore falls back to memory', async () => {
    const store = new ResilientAccountDeletionStore(
      new FirestoreServerAccountDeletionStore({
        accessTokenProvider: async () => '',
      })
    );
    const appFallback = createApp({
      accountDeletionStore: store,
      storageCleanup: async () => ({
        status: 'cleaned',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
      }),
      verifyFirestoreCleanup: async () => ({
        ok: true,
        verifiedPaths: ['users/mem_fallback_uid'],
        credentialMode: 'user_id_token_scoped_fallback',
      }),
      deleteAuthAccount: async () => ({ ok: true }),
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = appFallback.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as { port: number }).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeEmulatorJwt({ sub: 'mem_fallback_uid' })}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        deleted: boolean;
        persistenceMode: string;
        isPersistent: boolean;
        isDistributed: boolean;
        firestoreVerificationCredential: string;
      };
      expect(json.deleted).toBe(true);
      expect(json.persistenceMode).toBe('in_memory_non_persistent');
      expect(json.isPersistent).toBe(false);
      expect(json.isDistributed).toBe(false);
      expect(json.firestoreVerificationCredential).toBe('user_id_token_scoped_fallback');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('requirePersistentDeletionStore rejects non-persistent memory fallback (503, authDeleted: false) and marks durableClosureVerified honestly', async () => {
    // 1. Strict mode refuses completion when ResilientAccountDeletionStore falls back to in_memory_non_persistent
    const fallbackStore = new ResilientAccountDeletionStore(
      new FirestoreServerAccountDeletionStore({
        accessTokenProvider: async () => '',
      })
    );
    let strictAuthDeleteCalls = 0;
    const strictApp = createApp({
      accountDeletionStore: fallbackStore,
      requirePersistentDeletionStore: true,
      storageCleanup: async () => ({
        status: 'cleaned',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
      }),
      verifyFirestoreCleanup: async () => ({
        ok: true,
        verifiedPaths: ['users/strict_uid'],
        credentialMode: 'service_account_oauth',
      }),
      deleteAuthAccount: async () => {
        strictAuthDeleteCalls += 1;
        return { ok: true };
      },
    });
    const strictServer = await new Promise<http.Server>((resolve) => {
      const s = strictApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (strictServer.address() as { port: number }).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeEmulatorJwt({ sub: 'strict_uid' })}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(res.status).toBe(503);
      const errJson = (await res.json()) as {
        error: string;
        persistenceMode: string;
        isPersistent: boolean;
        authDeleted: boolean;
      };
      expect(errJson.error).toBe('PERSISTENT_DELETION_STORE_REQUIRED');
      expect(errJson.persistenceMode).toBe('in_memory_non_persistent');
      expect(errJson.isPersistent).toBe(false);
      expect(errJson.authDeleted).toBe(false);
      expect(strictAuthDeleteCalls).toBe(0);
    } finally {
      await new Promise<void>((resolve, reject) => strictServer.close((err) => (err ? reject(err) : resolve())));
    }

    // 2. Non-strict mode marks durableClosureVerified=true ONLY when persistent store AND privileged FS verify both hold
    const mockFirestoreStore = new InMemoryAccountDeletionStore();
    const durableVerifiedApp = createApp({
      accountDeletionStore: {
        persistenceMode: 'firestore_server',
        isPersistent: true,
        isDistributed: true,
        get: (id) => mockFirestoreStore.get(id),
        getLatestForUid: (u) => mockFirestoreStore.getLatestForUid(u),
        upsert: (r) => mockFirestoreStore.upsert(r),
        acquireUidLock: (u, t, ttl) => mockFirestoreStore.acquireUidLock(u, t, ttl),
        releaseUidLock: (u, t) => mockFirestoreStore.releaseUidLock(u, t),
        cleanupExpiredCompleted: (m) => mockFirestoreStore.cleanupExpiredCompleted(m),
      },
      storageCleanup: async () => ({
        status: 'cleaned',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
      }),
      verifyFirestoreCleanup: async () => ({
        ok: true,
        verifiedPaths: ['users/durable_uid'],
        credentialMode: 'service_account_oauth',
      }),
      deleteAuthAccount: async () => ({ ok: true }),
      runReportsRetention: async () => ({
        status: 'completed',
        credentialMode: 'service_account_oauth',
        anonymizedCount: 2,
        purgedExpiredCount: 1,
      }),
    });

    const durableServer = await new Promise<http.Server>((resolve) => {
      const s = durableVerifiedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (durableServer.address() as { port: number }).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${makeEmulatorJwt({ sub: 'durable_uid' })}`,
        },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(res.status).toBe(200);
      const okJson = (await res.json()) as {
        deleted: boolean;
        durableClosureVerified: boolean;
        reportsRetention: { status: string; anonymizedCount: number; purgedExpiredCount: number };
      };
      expect(okJson.deleted).toBe(true);
      expect(okJson.durableClosureVerified).toBe(true);
      expect(okJson.reportsRetention.status).toBe('completed');
      expect(okJson.reportsRetention.anonymizedCount).toBe(2);
      expect(okJson.reportsRetention.purgedExpiredCount).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) => durableServer.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('runReportsRetentionJob anonymizes reporterId with SA pagination (>200), preserves evidence, and purges only expired resolved/dismissed reports', async () => {
    const nonEmulatorEnv = { ...process.env } as NodeJS.ProcessEnv;
    delete nonEmulatorEnv.FIRESTORE_EMULATOR_HOST;
    delete nonEmulatorEnv.K_SERVICE;

    // 1. Without SA credentials -> skips gracefully without touching client auth
    const noSa = await runReportsRetentionJob({ uid: 'closed_reporter_uid' }, nonEmulatorEnv, {
      accessTokenProvider: async () => '',
    });
    expect(noSa.status).toBe('skipped_no_sa_creds');
    expect(noSa.credentialMode).toBe('none');

    // 2. With SA OAuth token: paginates 205 open/closed reports, preserves moderation evidence,
    //    and purges ONLY expired `resolved`/`dismissed` reports while keeping expired `open` reports
    const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
    const reportsDb: Array<{
      id: string;
      reporterId: string;
      targetId: string;
      reason: string;
      details: string;
      status: 'open' | 'investigating' | 'resolved' | 'dismissed';
      reporterAnonymized?: boolean;
      retentionExpiresAt?: string;
    }> = [
      ...Array.from({ length: 205 }, (_, idx) => ({
        id: `rep_${String(idx + 1).padStart(4, '0')}`,
        reporterId: 'closed_reporter_uid',
        targetId: `job_${idx + 1}`,
        reason: 'fraud',
        details: 'Moderation fraud evidence must remain intact',
        status: (idx === 0 ? 'open' : 'resolved') as 'open' | 'resolved',
      })),
      {
        id: 'rep_expired_resolved',
        reporterId: 'deleted_account',
        targetId: 'job_old_1',
        reason: 'fraud',
        details: 'Old resolved case',
        status: 'resolved',
        reporterAnonymized: true,
        retentionExpiresAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'rep_expired_open',
        reporterId: 'deleted_account',
        targetId: 'job_active_open',
        reason: 'fraud',
        details: 'Still under active investigation',
        status: 'open',
        reporterAnonymized: true,
        retentionExpiresAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'rep_active_other_user',
        reporterId: 'intact_reporter_uid',
        targetId: 'job_999',
        reason: 'spam_duplicate',
        details: 'Unrelated active user report',
        status: 'open',
      },
    ];

    const observedTokens: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const urlObj = new URL(typeof input === 'string' ? input : input.toString());
      const headers = (init?.headers || {}) as Record<string, string>;
      if (headers.Authorization) {
        observedTokens.push(headers.Authorization);
      }

      if (urlObj.pathname.endsWith(':runQuery') && init?.method === 'POST') {
        const q = JSON.parse(String(init.body || '{}')) as {
          structuredQuery: {
            where: { fieldFilter: { field: { fieldPath: string }; op: string; value: { stringValue: string } } };
            startAt?: { values?: Array<{ referenceValue?: string }> };
            limit?: number;
          };
        };
        const field = q.structuredQuery.where.fieldFilter.field.fieldPath;
        const val = q.structuredQuery.where.fieldFilter.value.stringValue;
        const cursorName = q.structuredQuery.startAt?.values?.[0]?.referenceValue || '';
        const limit = q.structuredQuery.limit ?? 200;

        let matched = reportsDb
          .filter((r) => {
            if (field === 'reporterId') return r.reporterId === val;
            if (field === 'retentionExpiresAt') {
              return Boolean(r.retentionExpiresAt && r.retentionExpiresAt <= val);
            }
            return false;
          })
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((r) => ({
            name: `projects/p/databases/d/documents/reports/${r.id}`,
            fields: {
              reporterId: { stringValue: r.reporterId },
              status: { stringValue: r.status },
              ...(r.retentionExpiresAt ? { retentionExpiresAt: { stringValue: r.retentionExpiresAt } } : {}),
            },
          }));

        if (cursorName) {
          const idx = matched.findIndex((d) => d.name === cursorName);
          matched = idx >= 0 ? matched.slice(idx + 1) : [];
        }
        return new Response(
          JSON.stringify(matched.slice(0, limit).map((document) => ({ document }))),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (init?.method === 'PATCH') {
        const id = decodeURIComponent(urlObj.pathname.split('/').pop() || '');
        const rec = reportsDb.find((r) => r.id === id);
        if (!rec) return new Response('', { status: 404 });
        const payload = JSON.parse(String(init.body || '{}')) as {
          fields: {
            reporterId?: { stringValue?: string };
            reporterAnonymized?: { booleanValue?: boolean };
            retentionExpiresAt?: { stringValue?: string };
          };
        };
        if (payload.fields.reporterId?.stringValue) rec.reporterId = payload.fields.reporterId.stringValue;
        if (payload.fields.reporterAnonymized?.booleanValue !== undefined) {
          rec.reporterAnonymized = payload.fields.reporterAnonymized.booleanValue;
        }
        if (payload.fields.retentionExpiresAt?.stringValue) {
          rec.retentionExpiresAt = payload.fields.retentionExpiresAt.stringValue;
        }
        return new Response(JSON.stringify({ name: urlObj.pathname }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (init?.method === 'DELETE') {
        const id = decodeURIComponent(urlObj.pathname.split('/').pop() || '');
        const idx = reportsDb.findIndex((r) => r.id === id);
        if (idx < 0) return new Response('', { status: 404 });
        reportsDb.splice(idx, 1);
        return new Response('{}', { status: 200 });
      }

      return new Response('', { status: 404 });
    };

    const saRes = await runReportsRetentionJob(
      { uid: 'closed_reporter_uid', nowMs, retentionTtlDays: 180 },
      nonEmulatorEnv,
      { fetchImpl: mockFetch, accessToken: 'sa-retention-token' }
    );
    expect(saRes.status).toBe('completed');
    expect(saRes.credentialMode).toBe('service_account_oauth');
    expect(saRes.anonymizedCount).toBe(205);
    expect(saRes.purgedExpiredCount).toBe(1);
    expect(observedTokens.every((t) => t === 'Bearer sa-retention-token')).toBe(true);

    // Report #205 on page 2 anonymized while evidence details remain intact
    const page2Report = reportsDb.find((r) => r.id === 'rep_0205');
    expect(page2Report?.reporterId).toBe('deleted_account');
    expect(page2Report?.reporterAnonymized).toBe(true);
    expect(page2Report?.details).toBe('Moderation fraud evidence must remain intact');

    // Expired resolved report purged, expired open report preserved, unrelated user untouched
    expect(reportsDb.some((r) => r.id === 'rep_expired_resolved')).toBe(false);
    expect(reportsDb.some((r) => r.id === 'rep_expired_open')).toBe(true);
    expect(reportsDb.find((r) => r.id === 'rep_active_other_user')?.reporterId).toBe('intact_reporter_uid');

    // 3. IAM 403 denied returns explicit iam_denied status cleanly
    const iamDeniedRes = await runReportsRetentionJob(
      { uid: 'closed_reporter_uid' },
      nonEmulatorEnv,
      {
        fetchImpl: async () => new Response('', { status: 403 }),
        accessToken: 'sa-denied-token',
      }
    );
    expect(iamDeniedRes.status).toBe('iam_denied');
  });

  it('persists reportsRetention failure on AccountDeletionRecord, emits structured warning telemetry, retries safely via idempotent delete and retryPendingReportsRetention, and verifies Developer contact links', async () => {
    const deletionStore = new InMemoryAccountDeletionStore();
    let shouldFailRetention = true;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const app = createApp({
      accountDeletionStore: deletionStore,
      storageCleanup: async () => ({
        status: 'cleaned',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
      }),
      verifyFirestoreCleanup: async (u) => ({
        ok: true,
        verifiedPaths: [`users/${u.uid}`],
        credentialMode: 'service_account_oauth',
      }),
      deleteAuthAccount: async () => ({ ok: true }),
      runReportsRetention: async () => {
        if (shouldFailRetention) {
          return {
            status: 'partial_or_failed',
            credentialMode: 'service_account_oauth',
            anonymizedCount: 0,
            purgedExpiredCount: 0,
            errorCode: 'REPORTS_RETENTION_QUERY_HTTP_503',
          };
        }
        return {
          status: 'completed',
          credentialMode: 'service_account_oauth',
          anonymizedCount: 3,
          purgedExpiredCount: 1,
        };
      },
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as { port: number }).port;
      const token = makeEmulatorJwt({ sub: 'retention_retry_uid' });

      const firstRes = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(firstRes.status).toBe(200);
      const firstJson = (await firstRes.json()) as {
        deletionId: string;
        reportsRetention: { status: string; errorCode?: string };
      };
      expect(firstJson.reportsRetention.status).toBe('partial_or_failed');
      expect(firstJson.reportsRetention.errorCode).toBe('REPORTS_RETENTION_QUERY_HTTP_503');

      // Persisted on store + structured non-PII warning emitted
      const storedAfterFail = await deletionStore.get(firstJson.deletionId);
      expect(storedAfterFail?.reportsRetentionStatus).toBe('partial_or_failed');
      expect(storedAfterFail?.reportsRetentionErrorCode).toBe('REPORTS_RETENTION_QUERY_HTTP_503');
      expect(warnSpy).toHaveBeenCalled();
      expect(warnSpy.mock.calls.some((args) => String(args[0]).includes('"reports_retention_stage"'))).toBe(true);

      // Pending retention records are NOT purged prematurely even past expiresAt
      await deletionStore.upsert({
        ...storedAfterFail!,
        expiresAt: '2025-01-01T00:00:00.000Z',
      });
      const purgedWhilePending = await deletionStore.cleanupExpiredCompleted(Date.now());
      expect(purgedWhilePending).toBe(0);
      expect(await deletionStore.listPendingReportsRetention()).toHaveLength(1);

      // Idempotent retry on /api/account/delete with same deletionId completes retention & persists
      shouldFailRetention = false;
      const retryRes = await fetch(`http://127.0.0.1:${port}/api/account/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: firstJson.deletionId }),
      });
      expect(retryRes.status).toBe(200);
      const retryJson = (await retryRes.json()) as {
        reportsRetention: { status: string; anonymizedCount: number; purgedExpiredCount: number };
      };
      expect(retryJson.reportsRetention.status).toBe('completed');
      expect(retryJson.reportsRetention.anonymizedCount).toBe(3);

      const storedAfterRetry = await deletionStore.get(firstJson.deletionId);
      expect(storedAfterRetry?.reportsRetentionStatus).toBe('completed');
      expect(storedAfterRetry?.reportsRetentionErrorCode).toBeUndefined();
      expect(await deletionStore.listPendingReportsRetention()).toHaveLength(0);

      // Batch retryPendingReportsRetention helper processes pending iam_denied records cleanly
      await deletionStore.upsert({
        deletionId: 'del_batch_pending_1',
        uid: 'batch_pending_uid',
        stage: 'completed',
        storageDeletedCount: 0,
        storageRemainingCount: 0,
        firestoreVerified: true,
        authDeleted: true,
        reportsRetentionStatus: 'iam_denied',
        reportsRetentionErrorCode: 'REPORTS_RETENTION_QUERY_HTTP_403',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      const batchSummary = await retryPendingReportsRetention(deletionStore, async () => ({
        status: 'completed',
        credentialMode: 'service_account_oauth',
        anonymizedCount: 4,
        purgedExpiredCount: 2,
      }));
      expect(batchSummary.attempted).toBe(1);
      expect(batchSummary.completed).toBe(1);
      expect(batchSummary.failed).toBe(0);
      expect((await deletionStore.get('del_batch_pending_1'))?.reportsRetentionStatus).toBe('completed');
    } finally {
      warnSpy.mockRestore();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }

    // Verify DeveloperView and HomeView contain exact required developer links and zero deprecated link
    const rootDir = path.resolve(__dirname, '../..');
    for (const rel of ['src/components/DeveloperView.tsx', 'src/components/HomeView.tsx']) {
      const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
      expect(content).toContain('https://wa.me/213656948372');
      expect(content).toContain('+213656948372');
      expect(content).toContain('https://www.facebook.com/share/1Gv79keEoU/?mibextid=wwXIfr');
      expect(content).toContain('rel="noopener noreferrer"');
      expect(content).not.toContain('1AFhUuD8hc');
    }
  });


  it('prevents concurrent and repeated FCM dispatch for one notification using a durable lease', async () => {
    const previousFirestoreCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const previousFcmCredentials = process.env.FIREBASE_FCM_SERVICE_ACCOUNT_JSON;
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: 'push-test-firestore@gen-lang-client-0135957083.iam.gserviceaccount.com',
      private_key: privateKeyPem,
      token_uri: 'https://oauth2.mock.local/firestore-token',
    });
    process.env.FIREBASE_FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: 'push-test-fcm@gen-lang-client-0135957083.iam.gserviceaccount.com',
      private_key: privateKeyPem,
      token_uri: 'https://oauth2.mock.local/fcm-token',
    });

    const realFetch = globalThis.fetch;
    let dispatchExists = false;
    let dispatchState = 'processing';
    let tokenListCalls = 0;
    let signalTokenListStarted!: () => void;
    const tokenListStarted = new Promise<void>((resolve) => { signalTokenListStarted = resolve; });
    let releaseTokenList!: () => void;
    const tokenListGate = new Promise<void>((resolve) => { releaseTokenList = resolve; });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = String(init?.method || 'GET').toUpperCase();

      if (url.startsWith('https://oauth2.mock.local/')) {
        const params = new URLSearchParams(String(init?.body || ''));
        const assertion = params.get('assertion') || '';
        const claims = JSON.parse(
          Buffer.from(assertion.split('.')[1] || '', 'base64url').toString('utf8')
        ) as { iss?: string };
        return new Response(JSON.stringify({
          access_token: `mock-access-${claims.iss || 'unknown'}`,
          expires_in: 3600,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/documents/notifications/push_idempotency_test')) {
        return new Response(JSON.stringify({ fields: {
          senderId: { stringValue: 'push_sender_test' },
          recipientId: { stringValue: 'push_recipient_test' },
          type: { stringValue: 'system' },
        } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/documents/pushDispatches?documentId=push_idempotency_test') && method === 'POST') {
        if (!dispatchExists) {
          dispatchExists = true;
          dispatchState = 'processing';
          return new Response(JSON.stringify({ updateTime: '2026-12-15T10:00:00.000000Z' }), {
            status: 200, headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('', { status: 409 });
      }

      if (url.includes('/documents/pushDispatches/push_idempotency_test') && method === 'GET') {
        return new Response(JSON.stringify({
          updateTime: '2026-12-15T10:00:00.000000Z',
          fields: {
            senderId: { stringValue: 'push_sender_test' },
            recipientId: { stringValue: 'push_recipient_test' },
            state: { stringValue: dispatchState },
            leaseUntil: { timestampValue: new Date(Date.now() + 300_000).toISOString() },
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }

      if (url.includes('/documents/webPushSubscriptions/push_recipient_test/subscriptions')) {
        return new Response(JSON.stringify({ documents: [] }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/documents/pushTokens/push_recipient_test/tokens')) {
        tokenListCalls += 1;
        signalTokenListStarted();
        await tokenListGate;
        return new Response(JSON.stringify({ documents: [] }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/documents/pushDispatches/push_idempotency_test') && method === 'PATCH') {
        dispatchState = 'completed';
        return new Response(JSON.stringify({ updateTime: '2026-12-15T10:01:00.000000Z' }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }

      return realFetch(input, init);
    });

    const auth = makeEmulatorJwt({ sub: 'push_sender_test' });
    const request = () => realFetch(`${baseUrl}/api/push/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth}`,
      },
      body: JSON.stringify({ notificationId: 'push_idempotency_test' }),
    });

    try {
      const firstRequest = request();
      await tokenListStarted;
      const concurrentResponse = await request();
      expect(concurrentResponse.status).toBe(202);
      expect(await concurrentResponse.json()).toEqual({ success: true, alreadyProcessing: true });

      releaseTokenList();
      const firstResponse = await firstRequest;
      expect(firstResponse.status).toBe(200);
      expect(await firstResponse.json()).toEqual({
        success: true, sent: 0, failed: 0, retryable: false,
      });

      const duplicateResponse = await request();
      expect(duplicateResponse.status).toBe(200);
      expect(await duplicateResponse.json()).toEqual({
        success: true, alreadyProcessed: true, sent: 0, failed: 0,
      });
      expect(tokenListCalls).toBe(1);
      expect(dispatchState).toBe('completed');
    } finally {
      releaseTokenList();
      fetchSpy.mockRestore();
      if (previousFirestoreCredentials === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = previousFirestoreCredentials;
      if (previousFcmCredentials === undefined) delete process.env.FIREBASE_FCM_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_FCM_SERVICE_ACCOUNT_JSON = previousFcmCredentials;
    }
  });

  it('supports Render Free runtime detection, proxy hops, RENDER_EXTERNAL_URL CORS, FIREBASE_STORAGE_ENABLED=false, and FIREBASE_SERVICE_ACCOUNT_JSON OAuth exchange', async () => {
    // 1. Render environment detection & trusted proxy hop resolution
    expect(isProductionRuntime({ RENDER: 'true' } as NodeJS.ProcessEnv)).toBe(true);
    expect(
      isProductionRuntime({ RENDER_EXTERNAL_URL: 'https://forsati-dz.onrender.com' } as NodeJS.ProcessEnv)
    ).toBe(true);
    expect(resolveTrustedProxyHops({ RENDER: 'true' } as NodeJS.ProcessEnv)).toBe(1);
    expect(
      resolveTrustedProxyHops({ RENDER_EXTERNAL_URL: 'https://forsati-dz.onrender.com' } as NodeJS.ProcessEnv)
    ).toBe(1);

    // 2. Generate ephemeral RSA keypair once for RS256 ID token + SA JWT assertion tests
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const rsHeader = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'render-test-kid' })
    ).toString('base64url');
    const rsPayload = Buffer.from(
      JSON.stringify({
        aud: 'gen-lang-client-0135957083',
        iss: 'https://securetoken.google.com/gen-lang-client-0135957083',
        sub: 'render_free_uid',
        email: 'render-test@example.dz',
        email_verified: true,
        auth_time: nowSec - 5,
        iat: nowSec - 5,
        exp: nowSec + 3600,
      })
    ).toString('base64url');
    const rsSigner = crypto.createSign('RSA-SHA256');
    rsSigner.update(`${rsHeader}.${rsPayload}`);
    rsSigner.end();
    const rsToken = `${rsHeader}.${rsPayload}.${rsSigner.sign(privateKey).toString('base64url')}`;

    const realFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
        return new Response(JSON.stringify({ 'render-test-kid': publicKey }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
        });
      }
      return realFetch(input, init);
    });

    const prevRenderUrl = process.env.RENDER_EXTERNAL_URL;
    const prevStorageEnabled = process.env.FIREBASE_STORAGE_ENABLED;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.RENDER_EXTERNAL_URL = 'https://forsati-dz.onrender.com';
    process.env.FIREBASE_STORAGE_ENABLED = 'false';
    process.env.NODE_ENV = 'production';

    let authDeleteCalls = 0;
    const renderApp = createApp({
      accountDeletionStore: new InMemoryAccountDeletionStore(),
      storageCleanup: async () => ({
        status: 'skipped_no_server_storage_creds',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
        errorCode: 'STORAGE_CREDENTIALS_UNAVAILABLE',
      }),
      verifyFirestoreCleanup: async (u) => ({
        ok: true,
        verifiedPaths: [`users/${u.uid}`],
        credentialMode: 'user_id_token_scoped_fallback',
      }),
      deleteAuthAccount: async () => {
        authDeleteCalls += 1;
        return { ok: true };
      },
    });

    const renderServer = await new Promise<http.Server>((resolve) => {
      const s = renderApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (renderServer.address() as { port: number }).port;
      const healthAllowed = await realFetch(`http://127.0.0.1:${port}/api/health`, {
        headers: { Origin: 'https://forsati-dz.onrender.com' },
      });
      expect(healthAllowed.status).toBe(200);
      expect(healthAllowed.headers.get('access-control-allow-origin')).toBe(
        'https://forsati-dz.onrender.com'
      );

      const healthDenied = await realFetch(`http://127.0.0.1:${port}/api/health`, {
        headers: { Origin: 'https://evil-phish.example' },
      });
      expect(healthDenied.status).toBe(403);

      // 3a. With FIREBASE_STORAGE_ENABLED=false under NODE_ENV=production, preflight skips Storage (200)
      const preRes = await realFetch(`http://127.0.0.1:${port}/api/account/delete/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rsToken}` },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      expect(preRes.status).toBe(200);
      const preJson = (await preRes.json()) as {
        authorized: boolean;
        stage: string;
        storageVerifiedBy: string;
      };
      expect(preJson.authorized).toBe(true);
      expect(preJson.stage).toBe('storage_completed');
      expect(preJson.storageVerifiedBy).toBe('client_fallback_non_prod');
      expect(authDeleteCalls).toBe(0);

      // 3b. When FIREBASE_STORAGE_ENABLED is unset in production, a fresh deletionId still fails closed (502)
      delete process.env.FIREBASE_STORAGE_ENABLED;
      const strictRes = await realFetch(`http://127.0.0.1:${port}/api/account/delete/preflight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rsToken}` },
        body: JSON.stringify({ confirm: 'DELETE', deletionId: 'del_render_strict_check' }),
      });
      expect(strictRes.status).toBe(502);
      expect(authDeleteCalls).toBe(0);
    } finally {
      fetchSpy.mockRestore();
      if (prevRenderUrl === undefined) delete process.env.RENDER_EXTERNAL_URL;
      else process.env.RENDER_EXTERNAL_URL = prevRenderUrl;
      if (prevStorageEnabled === undefined) delete process.env.FIREBASE_STORAGE_ENABLED;
      else process.env.FIREBASE_STORAGE_ENABLED = prevStorageEnabled;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve, reject) => renderServer.close((err) => (err ? reject(err) : resolve())));
    }

    // 4. FIREBASE_SERVICE_ACCOUNT_JSON signs RS256 JWT assertion and exchanges for OAuth access token
    const observedGrants: Array<{ grantType: string; jwtParts: number; iss: string }> = [];
    const mockOAuthFetch: typeof fetch = async (_input, init) => {
      const params = new URLSearchParams(String(init?.body || ''));
      const assertion = params.get('assertion') || '';
      const parts = assertion.split('.');
      const claims = JSON.parse(Buffer.from(parts[1] || '', 'base64url').toString('utf8')) as {
        iss?: string;
      };
      observedGrants.push({
        grantType: params.get('grant_type') || '',
        jwtParts: parts.length,
        iss: claims.iss || '',
      });
      return new Response(JSON.stringify({ access_token: 'mock-sa-oauth-access-token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const saToken = await getServerServiceAccountAccessToken(mockOAuthFetch, {
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        client_email: 'render-test-sa@gen-lang-client-0135957083.iam.gserviceaccount.com',
        private_key: privateKey,
        token_uri: 'https://oauth2.mock.local/token',
      }),
    } as NodeJS.ProcessEnv);

    expect(saToken).toBe('mock-sa-oauth-access-token');

    // Dedicated FCM credentials mint a token with only the Firebase Messaging scope.
    const fcmGrants: Array<{ iss: string; scope: string }> = [];
    const fcmMockFetch: typeof fetch = async (_input, init) => {
      const params = new URLSearchParams(String(init?.body || ''));
      const assertion = params.get('assertion') || '';
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1] || '', 'base64url').toString('utf8')) as {
        iss?: string; scope?: string;
      };
      fcmGrants.push({ iss: claims.iss || '', scope: claims.scope || '' });
      return new Response(JSON.stringify({ access_token: 'mock-fcm-access-token', expires_in: 3600 }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    };
    const fcmToken = await getServerFcmAccessToken(fcmMockFetch, {
      FIREBASE_FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({
        client_email: 'forsati-fcm-sender@gen-lang-client-0135957083.iam.gserviceaccount.com',
        private_key: privateKey,
        token_uri: 'https://oauth2.mock.local/fcm-token',
      }),
    } as NodeJS.ProcessEnv);
    expect(fcmToken).toBe('mock-fcm-access-token');
    expect(fcmGrants).toEqual([{
      iss: 'forsati-fcm-sender@gen-lang-client-0135957083.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    }]);
    expect(await getServerFcmAccessToken(fcmMockFetch, {} as NodeJS.ProcessEnv)).toBe('');

    expect(observedGrants).toEqual([
      {
        grantType: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        jwtParts: 3,
        iss: 'render-test-sa@gen-lang-client-0135957083.iam.gserviceaccount.com',
      },
    ]);
  });

  it('serves FCM and Web Push Service Workers as JavaScript with CSP gstatic support and guards SPA fallback', async () => {
    for (const [swPath, expectedScope] of [
      ['/firebase-messaging-sw.js', null],
      ['/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js', '/firebase-cloud-messaging-push-scope/'],
      ['/web-push-scope/web-push-sw.js', '/web-push-scope/'],
    ] as const) {
      const res = await fetch(`${baseUrl}${swPath}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('application/javascript');
      expect(res.headers.get('cache-control')).toContain('no-cache');
      if (expectedScope) {
        expect(res.headers.get('service-worker-allowed')).toBe(expectedScope);
      }
      const csp = res.headers.get('content-security-policy') || '';
      expect(csp).toContain('https://www.gstatic.com');
      expect(csp).toContain("worker-src 'self'");
      const body = await res.text();
      expect(body).not.toContain('<!doctype html>');
    }

    const missingScopeRes = await fetch(`${baseUrl}/firebase-cloud-messaging-push-scope/missing.js`);
    expect(missingScopeRes.status).toBe(404);
    expect(missingScopeRes.headers.get('content-type')).toContain('application/json');

    expect(shouldBypassSpaFallback('/firebase-messaging-sw.js')).toBe(true);
    expect(shouldBypassSpaFallback('/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js')).toBe(true);
    expect(shouldBypassSpaFallback('/web-push-scope/web-push-sw.js')).toBe(true);
    expect(shouldBypassSpaFallback('/sw.js')).toBe(true);
    expect(shouldBypassSpaFallback('/workbox-abc123.js')).toBe(true);
    expect(shouldBypassSpaFallback('/jobs')).toBe(false);

    const tempDist = fs.mkdtempSync(path.join(os.tmpdir(), 'forsati-prod-sw-'));
    fs.mkdirSync(path.join(tempDist, 'firebase-cloud-messaging-push-scope'), { recursive: true });
    fs.mkdirSync(path.join(tempDist, 'web-push-scope'), { recursive: true });
    fs.writeFileSync(path.join(tempDist, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
    fs.writeFileSync(path.join(tempDist, 'firebase-cloud-messaging-push-scope', 'firebase-messaging-sw.js'), '// fcm');
    fs.writeFileSync(path.join(tempDist, 'web-push-scope', 'web-push-sw.js'), '// webpush');

    const prodApp = express();
    attachProductionStaticHandlers(prodApp, tempDist);
    const prodServer = await new Promise<http.Server>((resolve) => {
      const s = prodApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (prodServer.address() as { port: number }).port;
      const prodFcm = await fetch(`http://127.0.0.1:${port}/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js`);
      expect(prodFcm.status).toBe(200);
      expect(prodFcm.headers.get('content-type')).toContain('application/javascript');
      expect(prodFcm.headers.get('service-worker-allowed')).toBe('/firebase-cloud-messaging-push-scope/');

      const prodMissing = await fetch(`http://127.0.0.1:${port}/workbox-missing.js`);
      expect(prodMissing.status).toBe(404);
      expect(prodMissing.headers.get('content-type')).toContain('application/json');

      const prodSpa = await fetch(`http://127.0.0.1:${port}/jobs`);
      expect(prodSpa.status).toBe(200);
      expect(prodSpa.headers.get('content-type')).toContain('text/html');
    } finally {
      await new Promise<void>((resolve, reject) => prodServer.close((err) => (err ? reject(err) : resolve())));
      fs.rmSync(tempDist, { recursive: true, force: true });
    }
  });
});





