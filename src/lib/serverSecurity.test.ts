import http from 'node:http';
import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../server';
import { ALLOWED_CV_MIME_TYPES, MAX_CV_SIZE_BYTES } from './fileValidation';

function makeEmulatorJwt(overrides: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      aud: 'gen-lang-client-0135957083',
      iss: 'https://securetoken.google.com/gen-lang-client-0135957083',
      sub: 'user_test_1',
      email: 'test@example.dz',
      email_verified: true,
      iat: now - 10,
      exp: now + 3600,
      ...overrides,
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

describe('Server CV validation & fraud-check HTTP endpoints', () => {
  let server: http.Server;
  let baseUrl = '';
  const prevAuthEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;

  beforeAll(async () => {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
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

  it('blocks fraudulent services and inverted salary jobs on /api/fraud-check', async () => {
    const fraudSvc = await fetch(`${baseUrl}/api/fraud-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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
});
