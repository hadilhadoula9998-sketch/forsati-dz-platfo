import crypto from 'node:crypto';
import * as webpush from 'web-push';
import { isAllowedWebPushEndpoint, isValidWebPushKey, isValidVapidSubject } from './src/lib/webPushValidation.ts';
import fs from 'node:fs';
import net from 'node:net';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import {
  computeDeterministicMatch,
  evaluateListingRisk,
  type CandidateMatchProfile,
  type OpportunityCandidateInput,
  type MatchExplanation,
} from './src/lib/matching.ts';
import {
  CVValidationError,
  MAX_CV_SIZE_BYTES,
  validateCVBuffer,
} from './src/lib/fileValidation.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigRaw = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8')
) as {
  projectId?: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
};

const FIREBASE_PROJECT_ID = firebaseConfigRaw.projectId || 'gen-lang-client-0135957083';
const FIREBASE_API_KEY = firebaseConfigRaw.apiKey || '';
const FIRESTORE_DB_ID =
  firebaseConfigRaw.firestoreDatabaseId || 'ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7';
const FIREBASE_STORAGE_BUCKET =
  firebaseConfigRaw.storageBucket || 'gen-lang-client-0135957083.firebasestorage.app';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  authTime: number | null;
  idToken: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimitStore {
  consume(key: string, windowMs: number, maxRequests: number, now?: number): RateLimitDecision;
}

/**
 * Default per-instance sliding-window store.
 * NOTE: In multi-instance Cloud Run deployments, swap this via `createApp({ rateLimitStore })`
 * with a shared Redis/Memorystore or Firestore-backed RateLimitStore implementation.
 */
export class InMemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, { timestamps: number[] }>();

  consume(key: string, windowMs: number, maxRequests: number, now = Date.now()): RateLimitDecision {
    const cutoff = now - windowMs;
    const bucket = this.buckets.get(key) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, bucket);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);

    if (this.buckets.size > 5000) {
      for (const [k, b] of this.buckets.entries()) {
        if (b.timestamps.every((t) => t <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - bucket.timestamps.length),
      retryAfterSeconds: 0,
    };
  }
}

export interface StorageCleanupResult {
  status: 'cleaned' | 'iam_denied' | 'skipped_no_server_storage_creds' | 'partial_or_failed';
  deletedPaths: string[];
  remainingPaths: string[];
  skippedCrossUidCount: number;
  errorCode?: string;
}

export type AccountDeletionStage =
  | 'pending'
  | 'storage_in_progress'
  | 'storage_failed'
  | 'storage_completed'
  | 'firestore_in_progress'
  | 'firestore_failed'
  | 'firestore_completed'
  | 'auth_deletion_in_progress'
  | 'completed';

export type FirestoreVerificationCredentialMode =
  | 'service_account_oauth'
  | 'emulator_owner'
  | 'user_id_token_scoped_fallback';

export interface AccountDeletionRecord {
  deletionId: string;
  uid: string;
  stage: AccountDeletionStage;
  storageStatus?: StorageCleanupResult['status'];
  storageVerifiedBy?: 'server' | 'client_fallback_non_prod';
  storageDeletedCount: number;
  storageRemainingCount: number;
  firestoreVerified: boolean;
  firestoreVerificationCredential?: FirestoreVerificationCredentialMode;
  authDeleted: boolean;
  reportsRetentionStatus?: ReportsRetentionResult['status'];
  reportsRetentionAnonymizedCount?: number;
  reportsRetentionPurgedCount?: number;
  reportsRetentionErrorCode?: string;
  errorCode?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
}

/**
 * UID-scoped deletion lifecycle state & concurrency lock store.
 * Stores strictly non-PII operational metadata (deletionId, uid, stage, counts, error codes, timestamps).
 */
export interface AccountDeletionStore {
  readonly persistenceMode: 'firestore_server' | 'in_memory_non_persistent';
  readonly isPersistent: boolean;
  readonly isDistributed: boolean;
  get(deletionId: string): Promise<AccountDeletionRecord | undefined>;
  getLatestForUid(uid: string): Promise<AccountDeletionRecord | undefined>;
  upsert(record: AccountDeletionRecord): Promise<void>;
  acquireUidLock(uid: string, ownerToken: string, ttlMs?: number): Promise<boolean>;
  releaseUidLock(uid: string, ownerToken: string): Promise<void>;
  cleanupExpiredCompleted(nowMs?: number): Promise<number>;
  listPendingReportsRetention?(limit?: number): Promise<AccountDeletionRecord[]>;
}

const COMPLETED_RECORD_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_DELETION_LOCK_TTL_MS = 2 * 60 * 1000;

/**
 * Process-local non-persistent fallback store used only when server-side Firestore IAM
 * credentials are unavailable (e.g., local dev without emulator or Starter Tier without SA IAM).
 * Explicit flags `isPersistent = false` and `isDistributed = false` prevent false durability claims.
 */
export class InMemoryAccountDeletionStore implements AccountDeletionStore {
  readonly persistenceMode = 'in_memory_non_persistent' as const;
  readonly isPersistent = false;
  readonly isDistributed = false;

  private records = new Map<string, AccountDeletionRecord>();
  private latestByUid = new Map<string, string>();
  private locks = new Map<string, { ownerToken: string; expiresAtMs: number }>();

  async get(deletionId: string): Promise<AccountDeletionRecord | undefined> {
    const rec = this.records.get(deletionId);
    return rec ? { ...rec } : undefined;
  }

  async getLatestForUid(uid: string): Promise<AccountDeletionRecord | undefined> {
    const latestId = this.latestByUid.get(uid);
    if (!latestId) return undefined;
    return this.get(latestId);
  }

  async upsert(record: AccountDeletionRecord): Promise<void> {
    this.records.set(record.deletionId, { ...record });
    this.latestByUid.set(record.uid, record.deletionId);
    if (this.records.size > 1000) {
      await this.cleanupExpiredCompleted();
    }
    if (this.records.size > 5000) {
      for (const [id, entry] of this.records.entries()) {
        if (entry.stage === 'completed') {
          this.records.delete(id);
          if (this.latestByUid.get(entry.uid) === id) {
            this.latestByUid.delete(entry.uid);
          }
        }
        if (this.records.size <= 4000) break;
      }
    }
  }

  async acquireUidLock(
    uid: string,
    ownerToken: string,
    ttlMs = DEFAULT_DELETION_LOCK_TTL_MS
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(uid);
    if (existing && existing.ownerToken !== ownerToken && existing.expiresAtMs > now) {
      return false;
    }
    this.locks.set(uid, { ownerToken, expiresAtMs: now + ttlMs });
    return true;
  }

  async releaseUidLock(uid: string, ownerToken: string): Promise<void> {
    const existing = this.locks.get(uid);
    if (existing && existing.ownerToken === ownerToken) {
      this.locks.delete(uid);
    }
  }

  async cleanupExpiredCompleted(nowMs = Date.now()): Promise<number> {
    let removed = 0;
    for (const [id, entry] of this.records.entries()) {
      if (
        entry.stage === 'completed' &&
        entry.expiresAt &&
        entry.reportsRetentionStatus !== 'partial_or_failed' &&
        entry.reportsRetentionStatus !== 'iam_denied'
      ) {
        const expMs = Date.parse(entry.expiresAt);
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          this.records.delete(id);
          if (this.latestByUid.get(entry.uid) === id) {
            this.latestByUid.delete(entry.uid);
          }
          removed += 1;
        }
      }
    }
    return removed;
  }

  async listPendingReportsRetention(limit = 50): Promise<AccountDeletionRecord[]> {
    const out: AccountDeletionRecord[] = [];
    for (const entry of this.records.values()) {
      if (
        entry.stage === 'completed' &&
        entry.authDeleted &&
        entry.reportsRetentionStatus !== 'completed'
      ) {
        out.push({ ...entry });
        if (out.length >= limit) break;
      }
    }
    return out;
  }
}

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreFieldValue[] };
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreFieldValue>;
  updateTime?: string;
}

function readFsString(fields: Record<string, FirestoreFieldValue> | undefined, key: string): string {
  return fields?.[key]?.stringValue ?? '';
}

function readFsNumber(fields: Record<string, FirestoreFieldValue> | undefined, key: string): number {
  const raw = fields?.[key];
  if (!raw) return 0;
  if (raw.integerValue !== undefined) return Number(raw.integerValue) || 0;
  if (raw.doubleValue !== undefined) return Number(raw.doubleValue) || 0;
  return 0;
}

function readFsBool(fields: Record<string, FirestoreFieldValue> | undefined, key: string): boolean {
  return fields?.[key]?.booleanValue === true;
}

function readFsStringArray(fields: Record<string, FirestoreFieldValue> | undefined, key: string): string[] {
  const values = fields?.[key]?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values.map((v) => v.stringValue ?? '');
}

/**
 * Persistent & multi-instance Cloud Run store backed by server-only Firestore collections
 * (`accountDeletionJobs/{deletionId}` and `accountDeletionLocks/{uid}`), both explicitly
 * locked with `allow read, write: if false;` in `firestore.rules`.
 */
export class FirestoreServerAccountDeletionStore implements AccountDeletionStore {
  readonly persistenceMode = 'firestore_server' as const;
  readonly isPersistent = true;
  readonly isDistributed = true;

  private fetchImpl: typeof fetch;
  private baseEndpoint: string;
  private accessTokenProvider: () => Promise<string>;

  constructor(options: {
    fetchImpl?: typeof fetch;
    emulatorHost?: string;
    accessToken?: string;
    accessTokenProvider?: () => Promise<string>;
  } = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    const emuHost = options.emulatorHost ?? process.env.FIRESTORE_EMULATOR_HOST?.trim();
    this.baseEndpoint = emuHost ? `http://${emuHost}` : 'https://firestore.googleapis.com';
    if (options.accessTokenProvider) {
      this.accessTokenProvider = options.accessTokenProvider;
    } else if (options.accessToken) {
      const staticToken = options.accessToken;
      this.accessTokenProvider = async () => staticToken;
    } else if (emuHost) {
      this.accessTokenProvider = async () => 'owner';
    } else {
      this.accessTokenProvider = async () => getServerServiceAccountAccessToken(this.fetchImpl);
    }
  }

  private docUrl(relativePath: string): string {
    return `${this.baseEndpoint}/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents/${relativePath}`;
  }

  private docsRootUrl(): string {
    return `${this.baseEndpoint}/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    const token = await this.accessTokenProvider();
    if (!token) {
      throw new Error('FIRESTORE_SERVER_STORE_UNAVAILABLE');
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  }

  private decodeRecord(doc: FirestoreRestDoc): AccountDeletionRecord | undefined {
    const f = doc.fields;
    if (!f) return undefined;
    const deletionId = readFsString(f, 'deletionId');
    const uid = readFsString(f, 'uid');
    const stage = readFsString(f, 'stage') as AccountDeletionStage;
    if (!deletionId || !uid || !stage) return undefined;
    const storageStatusRaw = readFsString(f, 'storageStatus');
    const storageVerifiedByRaw = readFsString(f, 'storageVerifiedBy');
    const fsCredentialRaw = readFsString(f, 'firestoreVerificationCredential');
    const reportsRetentionStatusRaw = readFsString(f, 'reportsRetentionStatus');
    const reportsRetentionErrorCode = readFsString(f, 'reportsRetentionErrorCode');
    const errorCode = readFsString(f, 'errorCode');
    const expiresAt = readFsString(f, 'expiresAt');
    return {
      deletionId,
      uid,
      stage,
      ...(storageStatusRaw ? { storageStatus: storageStatusRaw as StorageCleanupResult['status'] } : {}),
      ...(storageVerifiedByRaw
        ? { storageVerifiedBy: storageVerifiedByRaw as 'server' | 'client_fallback_non_prod' }
        : {}),
      storageDeletedCount: readFsNumber(f, 'storageDeletedCount'),
      storageRemainingCount: readFsNumber(f, 'storageRemainingCount'),
      firestoreVerified: readFsBool(f, 'firestoreVerified'),
      ...(fsCredentialRaw
        ? { firestoreVerificationCredential: fsCredentialRaw as FirestoreVerificationCredentialMode }
        : {}),
      authDeleted: readFsBool(f, 'authDeleted'),
      ...(reportsRetentionStatusRaw
        ? { reportsRetentionStatus: reportsRetentionStatusRaw as ReportsRetentionResult['status'] }
        : {}),
      ...(f.reportsRetentionAnonymizedCount !== undefined
        ? { reportsRetentionAnonymizedCount: readFsNumber(f, 'reportsRetentionAnonymizedCount') }
        : {}),
      ...(f.reportsRetentionPurgedCount !== undefined
        ? { reportsRetentionPurgedCount: readFsNumber(f, 'reportsRetentionPurgedCount') }
        : {}),
      ...(reportsRetentionErrorCode ? { reportsRetentionErrorCode } : {}),
      ...(errorCode ? { errorCode } : {}),
      createdAt: readFsString(f, 'createdAt'),
      updatedAt: readFsString(f, 'updatedAt'),
      ...(expiresAt ? { expiresAt } : {}),
    };
  }

  async get(deletionId: string): Promise<AccountDeletionRecord | undefined> {
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(deletionId)) return undefined;
    const headers = await this.authHeaders();
    const resp = await this.fetchImpl(this.docUrl(`accountDeletionJobs/${encodeURIComponent(deletionId)}`), {
      headers,
    });
    if (resp.status === 404) return undefined;
    if (!resp.ok) {
      throw new Error(`DELETION_STORE_READ_HTTP_${resp.status}`);
    }
    const json = (await resp.json()) as FirestoreRestDoc;
    return this.decodeRecord(json);
  }

  async getLatestForUid(uid: string): Promise<AccountDeletionRecord | undefined> {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return undefined;
    const headers = await this.authHeaders();
    const lockResp = await this.fetchImpl(this.docUrl(`accountDeletionLocks/${encodeURIComponent(uid)}`), {
      headers,
    });
    if (lockResp.status === 404) return undefined;
    if (!lockResp.ok) {
      throw new Error(`DELETION_LOCK_READ_HTTP_${lockResp.status}`);
    }
    const lockDoc = (await lockResp.json()) as FirestoreRestDoc;
    const latestDeletionId = readFsString(lockDoc.fields, 'latestDeletionId');
    if (!latestDeletionId) return undefined;
    return this.get(latestDeletionId);
  }

  async upsert(record: AccountDeletionRecord): Promise<void> {
    const headers = await this.authHeaders();
    const fields: Record<string, FirestoreFieldValue> = {
      deletionId: { stringValue: record.deletionId },
      uid: { stringValue: record.uid },
      stage: { stringValue: record.stage },
      storageDeletedCount: { integerValue: String(record.storageDeletedCount) },
      storageRemainingCount: { integerValue: String(record.storageRemainingCount) },
      firestoreVerified: { booleanValue: record.firestoreVerified },
      authDeleted: { booleanValue: record.authDeleted },
      createdAt: { stringValue: record.createdAt },
      updatedAt: { stringValue: record.updatedAt },
    };
    if (record.storageStatus) fields.storageStatus = { stringValue: record.storageStatus };
    if (record.storageVerifiedBy) fields.storageVerifiedBy = { stringValue: record.storageVerifiedBy };
    if (record.firestoreVerificationCredential) {
      fields.firestoreVerificationCredential = { stringValue: record.firestoreVerificationCredential };
    }
    if (record.reportsRetentionStatus) {
      fields.reportsRetentionStatus = { stringValue: record.reportsRetentionStatus };
    }
    if (record.reportsRetentionAnonymizedCount !== undefined) {
      fields.reportsRetentionAnonymizedCount = {
        integerValue: String(record.reportsRetentionAnonymizedCount),
      };
    }
    if (record.reportsRetentionPurgedCount !== undefined) {
      fields.reportsRetentionPurgedCount = {
        integerValue: String(record.reportsRetentionPurgedCount),
      };
    }
    if (record.reportsRetentionErrorCode) {
      fields.reportsRetentionErrorCode = { stringValue: record.reportsRetentionErrorCode };
    }
    if (record.errorCode) fields.errorCode = { stringValue: record.errorCode };
    if (record.expiresAt) fields.expiresAt = { stringValue: record.expiresAt };

    const jobResp = await this.fetchImpl(
      this.docUrl(`accountDeletionJobs/${encodeURIComponent(record.deletionId)}`),
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ fields }),
      }
    );
    if (!jobResp.ok) {
      throw new Error(`DELETION_STORE_WRITE_HTTP_${jobResp.status}`);
    }

    const indexResp = await this.fetchImpl(
      `${this.docUrl(`accountDeletionLocks/${encodeURIComponent(record.uid)}`)}?updateMask.fieldPaths=uid&updateMask.fieldPaths=latestDeletionId&updateMask.fieldPaths=updatedAt`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: {
            uid: { stringValue: record.uid },
            latestDeletionId: { stringValue: record.deletionId },
            updatedAt: { stringValue: record.updatedAt },
          },
        }),
      }
    );
    if (!indexResp.ok) {
      throw new Error(`DELETION_INDEX_WRITE_HTTP_${indexResp.status}`);
    }
  }

  async acquireUidLock(
    uid: string,
    ownerToken: string,
    ttlMs = DEFAULT_DELETION_LOCK_TTL_MS
  ): Promise<boolean> {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return false;
    const headers = await this.authHeaders();
    const lockPath = `accountDeletionLocks/${encodeURIComponent(uid)}`;
    const now = Date.now();
    const lockExpiresAt = new Date(now + ttlMs).toISOString();

    const getResp = await this.fetchImpl(this.docUrl(lockPath), { headers });
    if (getResp.status === 404) {
      const createResp = await this.fetchImpl(
        `${this.docUrl(lockPath)}?currentDocument.exists=false`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            fields: {
              uid: { stringValue: uid },
              lockToken: { stringValue: ownerToken },
              lockExpiresAt: { stringValue: lockExpiresAt },
              updatedAt: { stringValue: new Date(now).toISOString() },
            },
          }),
        }
      );
      if (createResp.ok) return true;
      if (createResp.status === 409 || createResp.status === 412) return false;
      throw new Error(`DELETION_LOCK_CREATE_HTTP_${createResp.status}`);
    }

    if (!getResp.ok) {
      throw new Error(`DELETION_LOCK_GET_HTTP_${getResp.status}`);
    }

    const existingDoc = (await getResp.json()) as FirestoreRestDoc;
    const activeToken = readFsString(existingDoc.fields, 'lockToken');
    const activeExpiresMs = Date.parse(readFsString(existingDoc.fields, 'lockExpiresAt'));
    if (activeToken && activeToken !== ownerToken && Number.isFinite(activeExpiresMs) && activeExpiresMs > now) {
      return false;
    }

    const updatePrecondition = existingDoc.updateTime
      ? `&currentDocument.updateTime=${encodeURIComponent(existingDoc.updateTime)}`
      : '';
    const patchResp = await this.fetchImpl(
      `${this.docUrl(lockPath)}?updateMask.fieldPaths=lockToken&updateMask.fieldPaths=lockExpiresAt&updateMask.fieldPaths=updatedAt${updatePrecondition}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          fields: {
            lockToken: { stringValue: ownerToken },
            lockExpiresAt: { stringValue: lockExpiresAt },
            updatedAt: { stringValue: new Date(now).toISOString() },
          },
        }),
      }
    );
    if (patchResp.ok) return true;
    if (patchResp.status === 409 || patchResp.status === 412) return false;
    throw new Error(`DELETION_LOCK_PATCH_HTTP_${patchResp.status}`);
  }

  async releaseUidLock(uid: string, ownerToken: string): Promise<void> {
    try {
      const headers = await this.authHeaders();
      const lockPath = `accountDeletionLocks/${encodeURIComponent(uid)}`;
      const getResp = await this.fetchImpl(this.docUrl(lockPath), { headers });
      if (!getResp.ok) return;
      const doc = (await getResp.json()) as FirestoreRestDoc;
      if (readFsString(doc.fields, 'lockToken') !== ownerToken) return;
      const updatePrecondition = doc.updateTime
        ? `&currentDocument.updateTime=${encodeURIComponent(doc.updateTime)}`
        : '';
      await this.fetchImpl(
        `${this.docUrl(lockPath)}?updateMask.fieldPaths=lockToken&updateMask.fieldPaths=lockExpiresAt${updatePrecondition}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            fields: {
              lockToken: { stringValue: '' },
              lockExpiresAt: { stringValue: '' },
            },
          }),
        }
      );
    } catch {
      // Lock naturally expires after DEFAULT_DELETION_LOCK_TTL_MS even if release call fails
    }
  }

  async cleanupExpiredCompleted(nowMs = Date.now()): Promise<number> {
    try {
      const headers = await this.authHeaders();
      const nowIso = new Date(nowMs).toISOString();
      const qResp = await this.fetchImpl(`${this.docsRootUrl()}:runQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'accountDeletionJobs' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'expiresAt' },
                op: 'LESS_THAN_OR_EQUAL',
                value: { stringValue: nowIso },
              },
            },
            limit: 100,
          },
        }),
      });
      if (!qResp.ok) return 0;
      const rows = (await qResp.json()) as Array<{ document?: FirestoreRestDoc }>;
      let removed = 0;
      for (const row of rows) {
        const doc = row.document;
        if (!doc?.name) continue;
        if (readFsString(doc.fields, 'stage') !== 'completed') continue;
        const retentionStatus = readFsString(doc.fields, 'reportsRetentionStatus');
        if (retentionStatus === 'partial_or_failed' || retentionStatus === 'iam_denied') {
          continue;
        }
        const expMs = Date.parse(readFsString(doc.fields, 'expiresAt'));
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          const delResp = await this.fetchImpl(`${this.baseEndpoint}/v1/${doc.name}`, {
            method: 'DELETE',
            headers,
          });
          if (delResp.ok || delResp.status === 404) {
            removed += 1;
          }
        }
      }
      return removed;
    } catch {
      return 0;
    }
  }

  async listPendingReportsRetention(limit = 50): Promise<AccountDeletionRecord[]> {
    try {
      const headers = await this.authHeaders();
      const qResp = await this.fetchImpl(`${this.docsRootUrl()}:runQuery`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'accountDeletionJobs' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'stage' },
                op: 'EQUAL',
                value: { stringValue: 'completed' },
              },
            },
            limit: Math.max(limit * 2, 100),
          },
        }),
      });
      if (!qResp.ok) return [];
      const rows = (await qResp.json()) as Array<{ document?: FirestoreRestDoc }>;
      const pending: AccountDeletionRecord[] = [];
      for (const row of rows) {
        if (!row.document) continue;
        const rec = this.decodeRecord(row.document);
        if (rec && rec.authDeleted && rec.reportsRetentionStatus !== 'completed') {
          pending.push(rec);
          if (pending.length >= limit) break;
        }
      }
      return pending;
    } catch {
      return [];
    }
  }
}

let cachedSaOAuthToken: { cacheKey: string; token: string; expiresAtMs: number } | null = null;

async function getMetadataAccessToken(fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const metaResp = await fetchImpl(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(2000),
      }
    );
    if (!metaResp.ok) return '';
    const tokenJson = (await metaResp.json()) as { access_token?: string };
    return tokenJson.access_token || '';
  } catch {
    return '';
  }
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Narrowly scoped FCM OAuth credentials, separate from Firestore credentials.
 */
export async function getServerFcmAccessToken(
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
): Promise<string> {
  const rawJson = env.FIREBASE_FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) return '';
  try {
    const creds = JSON.parse(rawJson) as { client_email?: string; private_key?: string; token_uri?: string };
    const clientEmail = creds.client_email?.trim() || '';
    const privateKey = creds.private_key?.replace(/\\n/g, '\n') || '';
    const tokenUri = creds.token_uri?.trim() || 'https://oauth2.googleapis.com/token';
    if (!clientEmail || !privateKey) return '';
    const scope = 'https://www.googleapis.com/auth/firebase.messaging';
    const cacheKey = `fcm:${clientEmail}:${tokenUri}:${scope}`;
    if (cachedSaOAuthToken && cachedSaOAuthToken.cacheKey === cacheKey && Date.now() < cachedSaOAuthToken.expiresAtMs) return cachedSaOAuthToken.token;
    const nowSec = Math.floor(Date.now() / 1000);
    const headerSeg = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSeg = toBase64Url(JSON.stringify({ iss: clientEmail, scope, aud: tokenUri, iat: nowSec, exp: nowSec + 3600 }));
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${headerSeg}.${claimSeg}`);
    signer.end();
    const assertion = `${headerSeg}.${claimSeg}.${toBase64Url(signer.sign(privateKey))}`;
    const tokenResp = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(4000),
    });
    if (!tokenResp.ok) return '';
    const tokData = await tokenResp.json() as { access_token?: string; expires_in?: number };
    if (!tokData.access_token) return '';
    cachedSaOAuthToken = {
      cacheKey,
      token: tokData.access_token,
      expiresAtMs: Date.now() + Math.max(60, Number(tokData.expires_in || 3600) - 60) * 1000,
    };
    return tokData.access_token;
  } catch {
    return '';
  }
}

/**
 * Resolves a server-side Google OAuth2 access token either from an explicit
 * `FIREBASE_SERVICE_ACCOUNT_JSON` environment secret (for Render/external hosts)
 * or from the GCP instance metadata server when running on Cloud Run (`K_SERVICE`).
 */
export async function getServerServiceAccountAccessToken(
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
): Promise<string> {
  const rawJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const creds = JSON.parse(rawJson) as {
        client_email?: string;
        private_key?: string;
        token_uri?: string;
      };
      const clientEmail = creds.client_email?.trim() || '';
      const privateKey = creds.private_key?.replace(/\\n/g, '\n') || '';
      const tokenUri = creds.token_uri?.trim() || 'https://oauth2.googleapis.com/token';
      if (clientEmail && privateKey) {
        const cacheKey = `${clientEmail}:${tokenUri}`;
        if (
          cachedSaOAuthToken &&
          cachedSaOAuthToken.cacheKey === cacheKey &&
          Date.now() < cachedSaOAuthToken.expiresAtMs
        ) {
          return cachedSaOAuthToken.token;
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const headerSeg = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
        const claimSeg = toBase64Url(
          JSON.stringify({
            iss: clientEmail,
            scope:
              'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_write',
            aud: tokenUri,
            iat: nowSec,
            exp: nowSec + 3600,
          })
        );
        const signer = crypto.createSign('RSA-SHA256');
        signer.update(`${headerSeg}.${claimSeg}`);
        signer.end();
        const sigSeg = toBase64Url(signer.sign(privateKey));
        const assertion = `${headerSeg}.${claimSeg}.${sigSeg}`;

        const tokenResp = await fetchImpl(tokenUri, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
          }).toString(),
          signal: AbortSignal.timeout(4000),
        });
        if (tokenResp.ok) {
          const tokData = (await tokenResp.json()) as { access_token?: string; expires_in?: number };
          const accessToken = tokData.access_token || '';
          if (accessToken) {
            const ttlMs = Math.max(60, Number(tokData.expires_in || 3600) - 60) * 1000;
            cachedSaOAuthToken = {
              cacheKey,
              token: accessToken,
              expiresAtMs: Date.now() + ttlMs,
            };
            return accessToken;
          }
        }
      }
    } catch {
      // Never leak key parsing details; fall through cleanly
    }
  }

  if (env.K_SERVICE?.trim()) {
    return getMetadataAccessToken(fetchImpl);
  }
  return '';
}

/**
 * Automatically uses FirestoreServerAccountDeletionStore when Cloud Run SA IAM is available,
 * and falls back transparently to InMemoryAccountDeletionStore (updating persistence flags)
 * only if GCP metadata credentials or Firestore IAM permissions are absent (e.g. Starter Tier).
 */
export class ResilientAccountDeletionStore implements AccountDeletionStore {
  private primary: FirestoreServerAccountDeletionStore;
  private fallback = new InMemoryAccountDeletionStore();
  private useFallback = false;

  constructor(primary: FirestoreServerAccountDeletionStore = new FirestoreServerAccountDeletionStore()) {
    this.primary = primary;
  }

  get persistenceMode(): 'firestore_server' | 'in_memory_non_persistent' {
    return this.useFallback ? this.fallback.persistenceMode : this.primary.persistenceMode;
  }

  get isPersistent(): boolean {
    return !this.useFallback;
  }

  get isDistributed(): boolean {
    return !this.useFallback;
  }

  private isUnavailableOrDenied(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : '';
    return (
      msg.includes('FIRESTORE_SERVER_STORE_UNAVAILABLE') ||
      msg.includes('_HTTP_401') ||
      msg.includes('_HTTP_403')
    );
  }

  private async runWithFallback<T>(
    primaryOp: () => Promise<T>,
    fallbackOp: () => Promise<T>
  ): Promise<T> {
    if (this.useFallback) return fallbackOp();
    try {
      return await primaryOp();
    } catch (err) {
      if (this.isUnavailableOrDenied(err)) {
        this.useFallback = true;
        return fallbackOp();
      }
      throw err;
    }
  }

  get(deletionId: string): Promise<AccountDeletionRecord | undefined> {
    return this.runWithFallback(
      () => this.primary.get(deletionId),
      () => this.fallback.get(deletionId)
    );
  }

  getLatestForUid(uid: string): Promise<AccountDeletionRecord | undefined> {
    return this.runWithFallback(
      () => this.primary.getLatestForUid(uid),
      () => this.fallback.getLatestForUid(uid)
    );
  }

  upsert(record: AccountDeletionRecord): Promise<void> {
    return this.runWithFallback(
      () => this.primary.upsert(record),
      () => this.fallback.upsert(record)
    );
  }

  acquireUidLock(uid: string, ownerToken: string, ttlMs?: number): Promise<boolean> {
    return this.runWithFallback(
      () => this.primary.acquireUidLock(uid, ownerToken, ttlMs),
      () => this.fallback.acquireUidLock(uid, ownerToken, ttlMs)
    );
  }

  releaseUidLock(uid: string, ownerToken: string): Promise<void> {
    return this.runWithFallback(
      () => this.primary.releaseUidLock(uid, ownerToken),
      () => this.fallback.releaseUidLock(uid, ownerToken)
    );
  }

  cleanupExpiredCompleted(nowMs?: number): Promise<number> {
    return this.runWithFallback(
      () => this.primary.cleanupExpiredCompleted(nowMs),
      () => this.fallback.cleanupExpiredCompleted(nowMs)
    );
  }

  listPendingReportsRetention(limit?: number): Promise<AccountDeletionRecord[]> {
    return this.runWithFallback(
      () => this.primary.listPendingReportsRetention(limit),
      () => this.fallback.listPendingReportsRetention(limit)
    );
  }
}

export type FirestoreCleanupVerificationResult =
  | {
      ok: true;
      verifiedPaths: string[];
      credentialMode: FirestoreVerificationCredentialMode;
    }
  | {
      ok: false;
      status: number;
      errorCode: string;
      remainingPaths: string[];
      credentialMode?: FirestoreVerificationCredentialMode;
    };

export type AuthAccountDeleteHandler = (
  authUser: VerifiedAuthUser
) => Promise<{ ok: true } | { ok: false; status: number; error: string }>;

export type EligibilityVerifier = (
  authUser: VerifiedAuthUser
) => Promise<{ ok: true } | { ok: false; status: number; error: string }>;

export type StorageCleanupHandler = (uid: string) => Promise<StorageCleanupResult>;

export interface ReportsRetentionResult {
  status: 'completed' | 'skipped_no_sa_creds' | 'iam_denied' | 'partial_or_failed';
  credentialMode: 'service_account_oauth' | 'emulator_owner' | 'none';
  anonymizedCount: number;
  purgedExpiredCount: number;
  errorCode?: string;
}

export type ReportsRetentionHandler = (uid: string) => Promise<ReportsRetentionResult>;

export interface CreateAppOptions {
  rateLimitStore?: RateLimitStore;
  preAuthIpMaxRequests?: number;
  trustedProxyHops?: number;
  verifyEligibility?: EligibilityVerifier;
  storageCleanup?: StorageCleanupHandler;
  accountDeletionStore?: AccountDeletionStore;
  verifyFirestoreCleanup?: (authUser: VerifiedAuthUser) => Promise<FirestoreCleanupVerificationResult>;
  deleteAuthAccount?: AuthAccountDeleteHandler;
  runReportsRetention?: ReportsRetentionHandler;
  requirePersistentDeletionStore?: boolean;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://ais-dev-yxmdzoerfj4uyv2dfopog4-705462256777.europe-west3.run.app',
  'https://ais-pre-yxmdzoerfj4uyv2dfopog4-705462256777.europe-west3.run.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://localhost',
  'capacitor://localhost',
];

function getAllowedOrigins(): Set<string> {
  const configured = [
    process.env.APP_URL || '',
    process.env.RENDER_EXTERNAL_URL || '',
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ]
    .map((v) => v.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

export function isProductionRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') return true;
  if (env.VITEST === 'true' || env.NODE_ENV === 'test') return false;
  return Boolean(
    env.K_SERVICE?.trim() || env.RENDER?.trim() || env.RENDER_EXTERNAL_URL?.trim()
  );
}

export function resolveTrustedProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUSTED_PROXY_HOPS?.trim();
  if (raw !== undefined && raw !== '') {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return Math.min(5, parsed);
    }
  }
  return env.K_SERVICE?.trim() || env.RENDER?.trim() || env.RENDER_EXTERNAL_URL?.trim() ? 1 : 0;
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (trimmed.startsWith('::ffff:')) {
    trimmed = trimmed.slice(7);
  }
  return net.isIP(trimmed) ? trimmed : '';
}

function isTrustedProxyPeer(ip: string): boolean {
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith('100.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 64 && second <= 127) return true;
  }
  const lower = ip.toLowerCase();
  return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
}

export function resolveClientIp(
  req: {
    headers: Request['headers'];
    socket?: { remoteAddress?: string };
    ip?: string;
  },
  trustedProxyHops: number
): string {
  const remoteIp = normalizeIp(req.socket?.remoteAddress) || normalizeIp(req.ip);
  if (trustedProxyHops <= 0 || !isTrustedProxyPeer(remoteIp)) {
    return remoteIp || 'unknown';
  }

  const forwardedHeader = req.headers['x-forwarded-for'];
  const headerStr = Array.isArray(forwardedHeader)
    ? forwardedHeader.join(',')
    : typeof forwardedHeader === 'string'
      ? forwardedHeader
      : '';

  if (!headerStr) {
    return remoteIp || 'unknown';
  }

  const chain = headerStr
    .split(',')
    .map((part) => normalizeIp(part))
    .filter(Boolean);

  if (chain.length === 0) {
    return remoteIp || 'unknown';
  }

  const idx = Math.max(0, chain.length - trustedProxyHops);
  return chain[idx] || remoteIp || 'unknown';
}

function createRateLimiter(options: {
  store: RateLimitStore;
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  useAuthUid?: boolean;
  trustedProxyHops: number;
}) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const identity =
      options.useAuthUid && req.authUser?.uid
        ? `uid:${req.authUser.uid}`
        : `ip:${resolveClientIp(req, options.trustedProxyHops)}`;
    const key = `${options.keyPrefix}:${identity}`;
    const decision = options.store.consume(key, options.windowMs, options.maxRequests);

    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        retryAfterSeconds: decision.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

// Per-user Gemini quota guard to prevent API exhaustion or cost runaway
const GEMINI_HOURLY_USER_LIMIT = 8;
const GEMINI_DAILY_USER_LIMIT = 24;
const GEMINI_DAILY_GLOBAL_LIMIT = 250;
const geminiUserUsage = new Map<string, { hourly: number[]; daily: number[] }>();
let geminiGlobalDailyTimestamps: number[] = [];

function consumeGeminiQuota(uid: string): boolean {
  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;
  const oneDayAgo = now - 24 * 60 * 60 * 1000;

  geminiGlobalDailyTimestamps = geminiGlobalDailyTimestamps.filter((t) => t > oneDayAgo);
  if (geminiGlobalDailyTimestamps.length >= GEMINI_DAILY_GLOBAL_LIMIT) {
    return false;
  }

  const record = geminiUserUsage.get(uid) || { hourly: [], daily: [] };
  record.hourly = record.hourly.filter((t) => t > oneHourAgo);
  record.daily = record.daily.filter((t) => t > oneDayAgo);

  if (record.hourly.length >= GEMINI_HOURLY_USER_LIMIT || record.daily.length >= GEMINI_DAILY_USER_LIMIT) {
    geminiUserUsage.set(uid, record);
    return false;
  }

  record.hourly.push(now);
  record.daily.push(now);
  geminiUserUsage.set(uid, record);
  geminiGlobalDailyTimestamps.push(now);
  return true;
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`CERT_FETCH_FAILED:${resp.status}`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + Math.max(60, maxAgeSeconds) * 1000;
  return cachedCerts;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4);
    const json = Buffer.from(padded, 'base64').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function verifyFirebaseBearerToken(req: Request): Promise<
  | ({ ok: true } & VerifiedAuthUser)
  | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_FORMAT' };
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadB64);

  if (!header || !payload) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_PAYLOAD' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    payload.email_verified !== true
  ) {
    return { ok: false, status: 401, error: 'INVALID_OR_UNVERIFIED_TOKEN' };
  }

  // Strictly extract auth_time; NEVER fall back to iat so fresh-session checks cannot be bypassed
  const authTime =
    typeof payload.auth_time === 'number' && Number.isFinite(payload.auth_time) && payload.auth_time > 0
      ? payload.auth_time
      : null;

  if (!isProductionRuntime() && process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim() && header.alg === 'none') {
    return {
      ok: true,
      uid: payload.sub,
      email: String(payload.email || ''),
      authTime,
      idToken: token,
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_SIGNATURE_ALG' };
  }

  let certs: Record<string, string>;
  try {
    certs = await fetchGooglePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await fetchGooglePublicCerts(true);
    }
  } catch {
    return { ok: false, status: 503, error: 'AUTH_VERIFICATION_UNAVAILABLE' };
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    return { ok: false, status: 401, error: 'UNKNOWN_TOKEN_KEY' };
  }

  const sigPadded = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(sigPadded, 'base64'));
  if (!signatureValid) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN_SIGNATURE' };
  }

  return {
    ok: true,
    uid: payload.sub,
    email: String(payload.email || ''),
    authTime,
    idToken: token,
  };
}

export async function verifyFirestoreEligibility(
  authUser: VerifiedAuthUser,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const emulatorHost = env.FIRESTORE_EMULATOR_HOST?.trim();
  const baseEndpoint = emulatorHost
    ? `http://${emulatorHost}`
    : 'https://firestore.googleapis.com';
  const url = `${baseEndpoint}/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents/users/${encodeURIComponent(authUser.uid)}`;

  try {
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${authUser.idToken}`,
      },
    });
    if (resp.status === 404) {
      return { ok: false, status: 403, error: 'ADULT_ELIGIBILITY_REQUIRED' };
    }
    if (!resp.ok) {
      return { ok: false, status: 403, error: 'ELIGIBILITY_CHECK_FAILED' };
    }
    const docData = (await resp.json()) as {
      fields?: {
        accountStatus?: { stringValue?: string };
        isAdultConfirmed?: { booleanValue?: boolean };
      };
    };
    const accountStatus = docData.fields?.accountStatus?.stringValue;
    const isAdultConfirmed = docData.fields?.isAdultConfirmed?.booleanValue;
    if (accountStatus === 'suspended') {
      return { ok: false, status: 403, error: 'ACCOUNT_SUSPENDED' };
    }
    if (isAdultConfirmed !== true) {
      return { ok: false, status: 403, error: 'ADULT_ELIGIBILITY_REQUIRED' };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503, error: 'ELIGIBILITY_SERVICE_UNAVAILABLE' };
  }
}

export async function cleanupUserCvStorageObjects(
  uid: string,
  options: {
    bucket?: string;
    fetchImpl?: typeof fetch;
    storageEmulatorHost?: string;
    accessToken?: string;
  } = {}
): Promise<StorageCleanupResult> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error('INVALID_UID_FOR_STORAGE_CLEANUP');
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const bucket = options.bucket || FIREBASE_STORAGE_BUCKET;
  const prefix = `cvs/${uid}/`;
  const emulatorHost =
    options.storageEmulatorHost ?? process.env.FIREBASE_STORAGE_EMULATOR_HOST?.trim();

  let baseUrl = '';
  const authHeaders: Record<string, string> = {};

  if (emulatorHost) {
    baseUrl = `http://${emulatorHost}/storage/v1/b/${encodeURIComponent(bucket)}/o`;
  } else {
    let token = options.accessToken || '';
    if (!token) {
      token = await getServerServiceAccountAccessToken(fetchImpl);
    }
    if (!token) {
      return {
        status: 'skipped_no_server_storage_creds',
        deletedPaths: [],
        remainingPaths: [],
        skippedCrossUidCount: 0,
        errorCode: 'STORAGE_CREDENTIALS_UNAVAILABLE',
      };
    }
    baseUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o`;
    authHeaders.Authorization = `Bearer ${token}`;
  }

  const deletedPaths: string[] = [];
  let skippedCrossUidCount = 0;

  try {
    let pageToken = '';
    do {
      const listUrl = `${baseUrl}?prefix=${encodeURIComponent(prefix)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const listResp = await fetchImpl(listUrl, { headers: authHeaders });
      if (listResp.status === 404) {
        return { status: 'cleaned', deletedPaths, remainingPaths: [], skippedCrossUidCount };
      }
      if (listResp.status === 401 || listResp.status === 403) {
        return {
          status: 'iam_denied',
          deletedPaths,
          remainingPaths: [],
          skippedCrossUidCount,
          errorCode: 'STORAGE_IAM_DENIED',
        };
      }
      if (!listResp.ok) {
        return {
          status: 'partial_or_failed',
          deletedPaths,
          remainingPaths: [],
          skippedCrossUidCount,
          errorCode: `LIST_HTTP_${listResp.status}`,
        };
      }
      const listData = (await listResp.json()) as {
        items?: Array<{ name?: string }>;
        nextPageToken?: string;
      };
      const items = Array.isArray(listData.items) ? listData.items : [];
      for (const item of items) {
        const objectName = typeof item?.name === 'string' ? item.name : '';
        if (!objectName.startsWith(prefix)) {
          skippedCrossUidCount += 1;
          continue;
        }
        const delResp = await fetchImpl(`${baseUrl}/${encodeURIComponent(objectName)}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        if (delResp.ok || delResp.status === 404) {
          deletedPaths.push(objectName);
        } else if (delResp.status === 401 || delResp.status === 403) {
          return {
            status: 'iam_denied',
            deletedPaths,
            remainingPaths: [objectName],
            skippedCrossUidCount,
            errorCode: 'STORAGE_IAM_DENIED',
          };
        } else {
          return {
            status: 'partial_or_failed',
            deletedPaths,
            remainingPaths: [objectName],
            skippedCrossUidCount,
            errorCode: `DELETE_HTTP_${delResp.status}`,
          };
        }
      }
      pageToken = listData.nextPageToken || '';
    } while (pageToken);

    // Post-delete prefix emptiness verification to guarantee no owner CV objects remain
    const verifyResp = await fetchImpl(`${baseUrl}?prefix=${encodeURIComponent(prefix)}`, {
      headers: authHeaders,
    });
    if (verifyResp.status === 404) {
      return {
        status: 'cleaned',
        deletedPaths,
        remainingPaths: [],
        skippedCrossUidCount,
      };
    }
    if (verifyResp.status === 401 || verifyResp.status === 403) {
      return {
        status: 'iam_denied',
        deletedPaths,
        remainingPaths: [],
        skippedCrossUidCount,
        errorCode: 'STORAGE_IAM_DENIED',
      };
    }
    if (!verifyResp.ok) {
      return {
        status: 'partial_or_failed',
        deletedPaths,
        remainingPaths: [],
        skippedCrossUidCount,
        errorCode: `VERIFY_HTTP_${verifyResp.status}`,
      };
    }

    const verifyData = (await verifyResp.json()) as {
      items?: Array<{ name?: string }>;
    };
    const remainingPaths = (Array.isArray(verifyData.items) ? verifyData.items : [])
      .map((item) => (typeof item?.name === 'string' ? item.name : ''))
      .filter((name) => name.startsWith(prefix));

    if (remainingPaths.length > 0) {
      return {
        status: 'partial_or_failed',
        deletedPaths,
        remainingPaths,
        skippedCrossUidCount,
        errorCode: 'STORAGE_FILES_REMAINING',
      };
    }

    return {
      status: 'cleaned',
      deletedPaths,
      remainingPaths: [],
      skippedCrossUidCount,
    };
  } catch {
    return {
      status: 'partial_or_failed',
      deletedPaths,
      remainingPaths: [],
      skippedCrossUidCount,
      errorCode: 'STORAGE_CLEANUP_UNAVAILABLE',
    };
  }
}

const SERVER_REDACTED_ACCOUNT_NAME = 'حساب محذوف / Compte supprimé';
const SERVER_REDACTED_REVIEW_AUTHOR = 'مستخدم محذوف / Utilisateur supprimé';
const SERVER_REDACTED_COVER_LETTER = '[تم حذف المحتوى بعد إغلاق الحساب / Contenu supprimé]';

function extractDocIdFromResourceName(name: string | undefined): string {
  if (!name) return '';
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

async function runFirestoreCleanupVerificationPass(params: {
  uid: string;
  bearerToken: string;
  credentialMode: FirestoreVerificationCredentialMode;
  docsBase: string;
  fetchImpl: typeof fetch;
}): Promise<FirestoreCleanupVerificationResult> {
  const { uid, bearerToken, credentialMode, docsBase, fetchImpl } = params;
  const isPrivilegedServerCredential =
    credentialMode === 'service_account_oauth' || credentialMode === 'emulator_owner';
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${bearerToken}`,
  };

  const docPaths = [
    `users/${encodeURIComponent(uid)}`,
    `users/${encodeURIComponent(uid)}/private/info`,
    `profiles/${encodeURIComponent(uid)}`,
  ];

  const remainingPaths: string[] = [];
  const verifiedPaths: string[] = [];

  // 1. Primary personal/private/profile documents MUST return exact 404
  for (const relPath of docPaths) {
    const resp = await fetchImpl(`${docsBase}/${relPath}`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (resp.status === 404) {
      verifiedPaths.push(relPath);
      continue;
    }
    if (resp.ok) {
      remainingPaths.push(relPath);
      continue;
    }
    return {
      ok: false,
      status: 502,
      errorCode: `FIRESTORE_VERIFY_HTTP_${resp.status}`,
      remainingPaths,
      credentialMode,
    };
  }

  // Ensure no leftover documents exist under users/{uid}/private subcollection
  const privateListResp = await fetchImpl(
    `${docsBase}/users/${encodeURIComponent(uid)}/private?pageSize=20`,
    { headers: { Authorization: `Bearer ${bearerToken}` } }
  );
  if (privateListResp.status === 200) {
    const listPayload = (await privateListResp.json()) as { documents?: FirestoreRestDoc[] };
    const extraPrivateDocs = Array.isArray(listPayload.documents) ? listPayload.documents : [];
    for (const privDoc of extraPrivateDocs) {
      const privId = extractDocIdFromResourceName(privDoc.name);
      if (privId) {
        remainingPaths.push(`users/${uid}/private/${privId}`);
      }
    }
  } else if (privateListResp.status !== 404) {
    return {
      ok: false,
      status: 502,
      errorCode: `FIRESTORE_VERIFY_HTTP_${privateListResp.status}`,
      remainingPaths,
      credentialMode,
    };
  }

  if (remainingPaths.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'FIRESTORE_DOCS_REMAINING',
      remainingPaths,
      credentialMode,
    };
  }

  const runPaginatedQuery = async (
    parentUrl: string,
    collectionId: string,
    fieldPath: string,
    op: 'EQUAL' | 'ARRAY_CONTAINS',
    options: { pageSize?: number; maxPages?: number; allDescendants?: boolean } = {}
  ): Promise<
    | { ok: true; docs: FirestoreRestDoc[] }
    | { ok: false; status: number; errorCode: string }
  > => {
    const pageSize = options.pageSize ?? 200;
    const maxPages = options.maxPages ?? 50;
    const allDescendants = options.allDescendants === true;
    const allDocs: FirestoreRestDoc[] = [];
    let cursorName: string | null = null;

    for (let page = 0; page < maxPages; page += 1) {
      const structuredQuery: Record<string, unknown> = {
        from: [allDescendants ? { collectionId, allDescendants: true } : { collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op,
            value: { stringValue: uid },
          },
        },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: pageSize,
      };
      if (cursorName) {
        structuredQuery.startAt = {
          values: [{ referenceValue: cursorName }],
          before: false,
        };
      }

      const resp = await fetchImpl(`${parentUrl}:runQuery`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ structuredQuery }),
      });
      if (!resp.ok) {
        return {
          ok: false,
          status: 502,
          errorCode: `FIRESTORE_QUERY_HTTP_${resp.status}_${collectionId.toUpperCase()}`,
        };
      }
      const rows = (await resp.json()) as Array<{ document?: FirestoreRestDoc }>;
      const pageDocs = rows
        .map((row) => row.document)
        .filter((d): d is FirestoreRestDoc => Boolean(d && d.name));

      allDocs.push(...pageDocs);
      if (pageDocs.length < pageSize) {
        return { ok: true, docs: allDocs };
      }

      const lastDocName = pageDocs[pageDocs.length - 1]?.name || '';
      if (!lastDocName || lastDocName === cursorName) {
        return {
          ok: false,
          status: 502,
          errorCode: `FIRESTORE_PAGINATION_STALLED_${collectionId.toUpperCase()}`,
        };
      }
      cursorName = lastDocName;
    }

    return {
      ok: false,
      status: 502,
      errorCode: `FIRESTORE_QUERY_LIMIT_EXCEEDED_${collectionId.toUpperCase()}`,
    };
  };

  // 2. Owned collections must be completely empty for this UID
  const ownedChecks: Array<[string, string]> = [
    ['favorites', 'userId'],
    ['notifications', 'recipientId'],
    ['jobs', 'employerId'],
    ['services', 'providerId'],
    ['companies', 'ownerId'],
  ];

  for (const [col, field] of ownedChecks) {
    const qRes = await runPaginatedQuery(docsBase, col, field, 'EQUAL', { pageSize: 5, maxPages: 1 });
    if (!qRes.ok) {
      return {
        ok: false,
        status: qRes.status,
        errorCode: qRes.errorCode,
        remainingPaths,
        credentialMode,
      };
    }
    if (qRes.docs.length > 0) {
      for (const d of qRes.docs) {
        remainingPaths.push(`${col}/${extractDocIdFromResourceName(d.name)}`);
      }
    } else {
      verifiedPaths.push(`${col}:empty`);
    }
  }

  if (remainingPaths.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'FIRESTORE_OWNED_DOCS_REMAINING',
      remainingPaths,
      credentialMode,
    };
  }

  // 3. Shared collections (paginated) must retain counterparty records while uid's PII is strictly redacted
  const appsRes = await runPaginatedQuery(docsBase, 'applications', 'applicantId', 'EQUAL');
  if (!appsRes.ok) {
    return { ok: false, status: appsRes.status, errorCode: appsRes.errorCode, remainingPaths, credentialMode };
  }
  for (const d of appsRes.docs) {
    const applicantName = readFsString(d.fields, 'applicantName');
    const coverLetter = readFsString(d.fields, 'coverLetter');
    const cvSummary = readFsString(d.fields, 'cvSummary');
    if (
      applicantName !== SERVER_REDACTED_ACCOUNT_NAME ||
      coverLetter !== SERVER_REDACTED_COVER_LETTER ||
      cvSummary !== ''
    ) {
      remainingPaths.push(`applications/${extractDocIdFromResourceName(d.name)}`);
    }
  }
  verifiedPaths.push('applications:anonymized');

  const reqsRes = await runPaginatedQuery(docsBase, 'serviceRequests', 'customerId', 'EQUAL');
  if (!reqsRes.ok) {
    return { ok: false, status: reqsRes.status, errorCode: reqsRes.errorCode, remainingPaths, credentialMode };
  }
  for (const d of reqsRes.docs) {
    const customerName = readFsString(d.fields, 'customerName');
    const commune = readFsString(d.fields, 'commune');
    if (customerName !== SERVER_REDACTED_ACCOUNT_NAME || commune !== '') {
      remainingPaths.push(`serviceRequests/${extractDocIdFromResourceName(d.name)}`);
    }
  }
  verifiedPaths.push('serviceRequests:anonymized');

  const revRes = await runPaginatedQuery(docsBase, 'reviews', 'authorId', 'EQUAL');
  if (!revRes.ok) {
    return { ok: false, status: revRes.status, errorCode: revRes.errorCode, remainingPaths, credentialMode };
  }
  for (const d of revRes.docs) {
    if (readFsString(d.fields, 'authorName') !== SERVER_REDACTED_REVIEW_AUTHOR) {
      remainingPaths.push(`reviews/${extractDocIdFromResourceName(d.name)}`);
    }
  }
  verifiedPaths.push('reviews:anonymized');

  const convRes = await runPaginatedQuery(docsBase, 'conversations', 'participantIds', 'ARRAY_CONTAINS');
  if (!convRes.ok) {
    return { ok: false, status: convRes.status, errorCode: convRes.errorCode, remainingPaths, credentialMode };
  }
  const checkedMessageNames = new Set<string>();
  for (const conv of convRes.docs) {
    const convId = extractDocIdFromResourceName(conv.name);
    const participantIds = readFsStringArray(conv.fields, 'participantIds');
    const participantNames = readFsStringArray(conv.fields, 'participantNames');
    const unreadBy = readFsStringArray(conv.fields, 'unreadBy');
    const ownIdx = participantIds.indexOf(uid);

    if (
      ownIdx < 0 ||
      participantNames.length !== 2 ||
      participantNames[ownIdx] !== SERVER_REDACTED_ACCOUNT_NAME ||
      unreadBy.includes(uid)
    ) {
      remainingPaths.push(`conversations/${convId}`);
    }

    const msgRes = await runPaginatedQuery(
      `${docsBase}/conversations/${encodeURIComponent(convId)}`,
      'messages',
      'senderId',
      'EQUAL'
    );
    if (!msgRes.ok) {
      return { ok: false, status: msgRes.status, errorCode: msgRes.errorCode, remainingPaths, credentialMode };
    }
    for (const msg of msgRes.docs) {
      if (msg.name) checkedMessageNames.add(msg.name);
      if (readFsString(msg.fields, 'senderName') !== SERVER_REDACTED_ACCOUNT_NAME) {
        remainingPaths.push(`conversations/${convId}/messages/${extractDocIdFromResourceName(msg.name)}`);
      }
    }
  }

  // With privileged Service Account or Emulator Owner credentials, also verify nested messages via collectionGroup
  // so orphaned or cross-conversation message docs cannot escape per-conversation queries.
  if (isPrivilegedServerCredential) {
    const groupMsgRes = await runPaginatedQuery(
      docsBase,
      'messages',
      'senderId',
      'EQUAL',
      { allDescendants: true }
    );
    if (!groupMsgRes.ok) {
      return {
        ok: false,
        status: groupMsgRes.status,
        errorCode: groupMsgRes.errorCode,
        remainingPaths,
        credentialMode,
      };
    }
    for (const msg of groupMsgRes.docs) {
      if (msg.name && checkedMessageNames.has(msg.name)) continue;
      if (readFsString(msg.fields, 'senderName') !== SERVER_REDACTED_ACCOUNT_NAME) {
        const relMatch = msg.name?.match(/\/documents\/(.+)$/);
        remainingPaths.push(relMatch ? relMatch[1] : `messages/${extractDocIdFromResourceName(msg.name)}`);
      }
    }
  }

  verifiedPaths.push('conversations_and_messages:anonymized');

  if (remainingPaths.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'FIRESTORE_SHARED_PII_REMAINING',
      remainingPaths,
      credentialMode,
    };
  }

  return { ok: true, verifiedPaths, credentialMode };
}

/**
 * Independently verifies Firestore account cleanup prior to Firebase Auth deletion.
 *
 * Credential selection order:
 * 1. Firestore Emulator (`FIRESTORE_EMULATOR_HOST`) -> `Bearer owner` (`emulator_owner`).
 * 2. Cloud Run / explicit Service Account OAuth token -> `Bearer <SA access token>` (`service_account_oauth`),
 *    providing full paginated + subcollection + collectionGroup inspection independent of client rules.
 * 3. Scoped fallback using the caller's Firebase ID token (`user_id_token_scoped_fallback`) ONLY when
 *    SA credentials are unavailable or Starter Tier lacks `roles/datastore.viewer` and `requireServiceAccount`
 *    is not forced. Client security rules remain intact and 401/403 denials fail closed.
 */
export async function verifyUserFirestoreCleanup(
  authUser: VerifiedAuthUser,
  env: NodeJS.ProcessEnv = process.env,
  options: {
    fetchImpl?: typeof fetch;
    accessToken?: string;
    accessTokenProvider?: () => Promise<string>;
    requireServiceAccount?: boolean;
  } = {}
): Promise<FirestoreCleanupVerificationResult> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(authUser.uid)) {
    return {
      ok: false,
      status: 400,
      errorCode: 'INVALID_UID_FOR_FIRESTORE_VERIFY',
      remainingPaths: [],
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const emulatorHost = env.FIRESTORE_EMULATOR_HOST?.trim();
  const baseEndpoint = emulatorHost
    ? `http://${emulatorHost}`
    : 'https://firestore.googleapis.com';
  const docsBase = `${baseEndpoint}/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;
  const requireSa =
    options.requireServiceAccount === true || env.REQUIRE_SA_FIRESTORE_VERIFY === 'true';

  try {
    if (emulatorHost) {
      return await runFirestoreCleanupVerificationPass({
        uid: authUser.uid,
        bearerToken: 'owner',
        credentialMode: 'emulator_owner',
        docsBase,
        fetchImpl,
      });
    }

    let saToken = options.accessToken?.trim() || '';
    if (!saToken && options.accessTokenProvider) {
      saToken = (await options.accessTokenProvider())?.trim() || '';
    } else if (!saToken) {
      saToken = (await getServerServiceAccountAccessToken(fetchImpl, env))?.trim() || '';
    }

    if (saToken) {
      const saResult = await runFirestoreCleanupVerificationPass({
        uid: authUser.uid,
        bearerToken: saToken,
        credentialMode: 'service_account_oauth',
        docsBase,
        fetchImpl,
      });

      const isSaPermDenied =
        !saResult.ok &&
        (saResult.errorCode.includes('_HTTP_401') || saResult.errorCode.includes('_HTTP_403'));

      if (!isSaPermDenied) {
        return saResult;
      }

      if (requireSa) {
        return {
          ok: false,
          status: 502,
          errorCode: 'FIRESTORE_SA_PERMISSION_DENIED',
          remainingPaths: [],
          credentialMode: 'service_account_oauth',
        };
      }
    } else if (requireSa) {
      return {
        ok: false,
        status: 503,
        errorCode: 'FIRESTORE_SA_CREDENTIALS_UNAVAILABLE',
        remainingPaths: [],
      };
    }

    return await runFirestoreCleanupVerificationPass({
      uid: authUser.uid,
      bearerToken: authUser.idToken,
      credentialMode: 'user_id_token_scoped_fallback',
      docsBase,
      fetchImpl,
    });
  } catch {
    return {
      ok: false,
      status: 503,
      errorCode: 'FIRESTORE_VERIFY_UNAVAILABLE',
      remainingPaths: [],
    };
  }
}

const DEFAULT_REPORTS_RETENTION_TTL_DAYS = 180;

/**
 * Server-side moderation reports anonymization & TTL purge job.
 * Runs exclusively with privileged credentials (`service_account_oauth` or `emulator_owner`)
 * because `firestore.rules` intentionally forbids non-admin users from deleting `reports`.
 *
 * - Anonymizes `reporterId` -> `'deleted_account'` and sets `retentionExpiresAt` (now + 180d)
 *   for closed accounts while keeping fraud/abuse evidence (`reason`, `details`, `targetId`, `status`).
 * - Purges expired reports ONLY when `status` is `'resolved'` or `'dismissed'` and
 *   `retentionExpiresAt <= nowIso`. Open/investigating reports are never purged by TTL.
 */
export async function runReportsRetentionJob(
  params: {
    uid?: string;
    nowMs?: number;
    retentionTtlDays?: number;
  } = {},
  env: NodeJS.ProcessEnv = process.env,
  options: {
    fetchImpl?: typeof fetch;
    accessToken?: string;
    accessTokenProvider?: () => Promise<string>;
  } = {}
): Promise<ReportsRetentionResult> {
  if (params.uid && !/^[a-zA-Z0-9_-]{1,128}$/.test(params.uid)) {
    return {
      status: 'partial_or_failed',
      credentialMode: 'none',
      anonymizedCount: 0,
      purgedExpiredCount: 0,
      errorCode: 'INVALID_UID_FOR_REPORTS_RETENTION',
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const emulatorHost = env.FIRESTORE_EMULATOR_HOST?.trim();
  const baseEndpoint = emulatorHost ? `http://${emulatorHost}` : 'https://firestore.googleapis.com';
  const docsBase = `${baseEndpoint}/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;

  let credentialMode: ReportsRetentionResult['credentialMode'] = 'none';
  let bearerToken = '';

  if (emulatorHost) {
    credentialMode = 'emulator_owner';
    bearerToken = 'owner';
  } else {
    bearerToken = options.accessToken?.trim() || '';
    if (!bearerToken && options.accessTokenProvider) {
      bearerToken = (await options.accessTokenProvider())?.trim() || '';
    } else if (!bearerToken) {
      bearerToken = (await getServerServiceAccountAccessToken(fetchImpl, env))?.trim() || '';
    }
    if (bearerToken) {
      credentialMode = 'service_account_oauth';
    }
  }

  if (!bearerToken || credentialMode === 'none') {
    return {
      status: 'skipped_no_sa_creds',
      credentialMode: 'none',
      anonymizedCount: 0,
      purgedExpiredCount: 0,
      errorCode: 'REPORTS_RETENTION_SA_CREDENTIALS_UNAVAILABLE',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlDays = Math.max(1, params.retentionTtlDays ?? DEFAULT_REPORTS_RETENTION_TTL_DAYS);
  const retentionExpiresIso = new Date(nowMs + ttlDays * 24 * 60 * 60 * 1000).toISOString();
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${bearerToken}`,
  };

  let anonymizedCount = 0;
  let purgedExpiredCount = 0;

  try {
    // Pass 1: Collect all closed-account reports via cursor pagination before patching reporterId
    if (params.uid) {
      const toAnonymizeIds: string[] = [];
      let cursorName: string | null = null;
      const pageSize = 200;
      for (let page = 0; page < 50; page += 1) {
        const structuredQuery: Record<string, unknown> = {
          from: [{ collectionId: 'reports' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'reporterId' },
              op: 'EQUAL',
              value: { stringValue: params.uid },
            },
          },
          orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
          limit: pageSize,
        };
        if (cursorName) {
          structuredQuery.startAt = {
            values: [{ referenceValue: cursorName }],
            before: false,
          };
        }

        const qResp = await fetchImpl(`${docsBase}:runQuery`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ structuredQuery }),
        });
        if (qResp.status === 401 || qResp.status === 403) {
          return {
            status: 'iam_denied',
            credentialMode,
            anonymizedCount,
            purgedExpiredCount,
            errorCode: `REPORTS_RETENTION_QUERY_HTTP_${qResp.status}`,
          };
        }
        if (!qResp.ok) {
          return {
            status: 'partial_or_failed',
            credentialMode,
            anonymizedCount,
            purgedExpiredCount,
            errorCode: `REPORTS_RETENTION_QUERY_HTTP_${qResp.status}`,
          };
        }

        const rows = (await qResp.json()) as Array<{ document?: FirestoreRestDoc }>;
        const pageDocs = rows
          .map((row) => row.document)
          .filter((d): d is FirestoreRestDoc => Boolean(d && d.name));

        for (const doc of pageDocs) {
          const reportId = extractDocIdFromResourceName(doc.name);
          if (reportId) {
            toAnonymizeIds.push(reportId);
          }
        }

        if (pageDocs.length < pageSize) break;
        const lastDocName = pageDocs[pageDocs.length - 1]?.name || '';
        if (!lastDocName || lastDocName === cursorName) break;
        cursorName = lastDocName;
      }

      for (const reportId of toAnonymizeIds) {
        const patchUrl =
          `${docsBase}/reports/${encodeURIComponent(reportId)}` +
          '?updateMask.fieldPaths=reporterId' +
          '&updateMask.fieldPaths=reporterAnonymized' +
          '&updateMask.fieldPaths=retentionExpiresAt' +
          '&updateMask.fieldPaths=updatedAt';
        const patchResp = await fetchImpl(patchUrl, {
          method: 'PATCH',
          headers: authHeaders,
          body: JSON.stringify({
            fields: {
              reporterId: { stringValue: 'deleted_account' },
              reporterAnonymized: { booleanValue: true },
              retentionExpiresAt: { stringValue: retentionExpiresIso },
              updatedAt: { timestampValue: nowIso },
            },
          }),
        });
        if (patchResp.status === 401 || patchResp.status === 403) {
          return {
            status: 'iam_denied',
            credentialMode,
            anonymizedCount,
            purgedExpiredCount,
            errorCode: `REPORTS_RETENTION_PATCH_HTTP_${patchResp.status}`,
          };
        }
        if (!patchResp.ok && patchResp.status !== 404) {
          return {
            status: 'partial_or_failed',
            credentialMode,
            anonymizedCount,
            purgedExpiredCount,
            errorCode: `REPORTS_RETENTION_PATCH_HTTP_${patchResp.status}`,
          };
        }
        if (patchResp.ok) {
          anonymizedCount += 1;
        }
      }
    }

    // Pass 2: Collect expired terminal reports via cursor pagination, then purge only resolved/dismissed ones
    const toPurgeIds: string[] = [];
    let purgeCursor: string | null = null;
    const purgePageSize = 100;
    for (let page = 0; page < 20; page += 1) {
      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId: 'reports' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'retentionExpiresAt' },
            op: 'LESS_THAN_OR_EQUAL',
            value: { stringValue: nowIso },
          },
        },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: purgePageSize,
      };
      if (purgeCursor) {
        structuredQuery.startAt = {
          values: [{ referenceValue: purgeCursor }],
          before: false,
        };
      }

      const expResp = await fetchImpl(`${docsBase}:runQuery`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ structuredQuery }),
      });
      if (expResp.status === 401 || expResp.status === 403) {
        return {
          status: 'iam_denied',
          credentialMode,
          anonymizedCount,
          purgedExpiredCount,
          errorCode: `REPORTS_PURGE_QUERY_HTTP_${expResp.status}`,
        };
      }
      if (!expResp.ok) {
        return {
          status: 'partial_or_failed',
          credentialMode,
          anonymizedCount,
          purgedExpiredCount,
          errorCode: `REPORTS_PURGE_QUERY_HTTP_${expResp.status}`,
        };
      }

      const rows = (await expResp.json()) as Array<{ document?: FirestoreRestDoc }>;
      const pageDocs = rows
        .map((row) => row.document)
        .filter((d): d is FirestoreRestDoc => Boolean(d && d.name));

      for (const doc of pageDocs) {
        const status = readFsString(doc.fields, 'status');
        const expiresAtStr = readFsString(doc.fields, 'retentionExpiresAt');
        const expiresAtMs = Date.parse(expiresAtStr);
        if (
          (status !== 'resolved' && status !== 'dismissed') ||
          !Number.isFinite(expiresAtMs) ||
          expiresAtMs > nowMs
        ) {
          continue;
        }
        const reportId = extractDocIdFromResourceName(doc.name);
        if (reportId) {
          toPurgeIds.push(reportId);
        }
      }

      if (pageDocs.length < purgePageSize) break;
      const lastDocName = pageDocs[pageDocs.length - 1]?.name || '';
      if (!lastDocName || lastDocName === purgeCursor) break;
      purgeCursor = lastDocName;
    }

    for (const reportId of toPurgeIds) {
      const delResp = await fetchImpl(`${docsBase}/reports/${encodeURIComponent(reportId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${bearerToken}` },
      });
      if (delResp.status === 401 || delResp.status === 403) {
        return {
          status: 'iam_denied',
          credentialMode,
          anonymizedCount,
          purgedExpiredCount,
          errorCode: `REPORTS_PURGE_DELETE_HTTP_${delResp.status}`,
        };
      }
      if (delResp.ok) {
        purgedExpiredCount += 1;
      }
    }

    return {
      status: 'completed',
      credentialMode,
      anonymizedCount,
      purgedExpiredCount,
    };
  } catch {
    return {
      status: 'partial_or_failed',
      credentialMode,
      anonymizedCount,
      purgedExpiredCount,
      errorCode: 'REPORTS_RETENTION_UNAVAILABLE',
    };
  }
}

export async function deleteFirebaseAuthAccount(
  authUser: VerifiedAuthUser,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const emulatorHost = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (!FIREBASE_API_KEY && !emulatorHost) {
    return { ok: false, status: 503, error: 'AUTH_DELETE_MISCONFIGURED' };
  }

  const deleteUrl = emulatorHost
    ? `http://${emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(FIREBASE_API_KEY || 'emulator-key')}`
    : `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(FIREBASE_API_KEY)}`;

  try {
    const resp = await fetch(deleteUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: authUser.idToken }),
    });

    if (!resp.ok) {
      const errPayload = (await resp.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const msg = errPayload.error?.message || 'AUTH_DELETE_FAILED';
      if (msg.includes('CREDENTIAL_TOO_OLD_LOGIN_AGAIN')) {
        return { ok: false, status: 403, error: 'REAUTH_REQUIRED' };
      }
      return {
        ok: false,
        status: resp.status >= 400 && resp.status < 500 ? resp.status : 502,
        error: msg,
      };
    }

    return { ok: true };
  } catch {
    return { ok: false, status: 503, error: 'AUTH_DELETE_UNAVAILABLE' };
  }
}

const MAX_REAUTH_AGE_SECONDS = 15 * 60;

function validateAccountDeleteRequest(
  authUser: VerifiedAuthUser,
  body: { confirm?: string; targetUid?: string; deletionId?: string } | undefined
): { ok: true } | { ok: false; status: number; error: string } {
  if (body?.targetUid && body.targetUid !== authUser.uid) {
    return { ok: false, status: 403, error: 'FORBIDDEN_TARGET_USER' };
  }
  if (body?.confirm !== 'DELETE') {
    return { ok: false, status: 400, error: 'DELETE_CONFIRMATION_REQUIRED' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    authUser.authTime === null ||
    authUser.authTime > nowSec + 300 ||
    nowSec - authUser.authTime > MAX_REAUTH_AGE_SECONDS
  ) {
    return { ok: false, status: 403, error: 'REAUTH_REQUIRED' };
  }
  return { ok: true };
}

function logDeletionStage(deletionId: string, stage: AccountDeletionStage, errorCode?: string): void {
  // Structured non-PII lifecycle telemetry only: never log email, phone, token, or CV content
  console.info(
    JSON.stringify({
      event: 'account_deletion_stage',
      deletionId,
      stage,
      ...(errorCode ? { errorCode } : {}),
    })
  );
}

function logReportsRetentionStage(deletionId: string, result: ReportsRetentionResult): void {
  // Structured non-PII monitoring telemetry so retention failures are never silent
  const payload = JSON.stringify({
    event: 'reports_retention_stage',
    deletionId,
    status: result.status,
    credentialMode: result.credentialMode,
    anonymizedCount: result.anonymizedCount,
    purgedExpiredCount: result.purgedExpiredCount,
    ...(result.errorCode ? { errorCode: result.errorCode } : {}),
  });
  if (result.status === 'iam_denied' || result.status === 'partial_or_failed') {
    console.warn(payload);
  } else {
    console.info(payload);
  }
}

export async function retryPendingReportsRetention(
  deletionStore: AccountDeletionStore,
  retentionRunner: ReportsRetentionHandler = (uid) => runReportsRetentionJob({ uid }),
  options: { deletionIds?: string[]; limit?: number } = {}
): Promise<{
  attempted: number;
  completed: number;
  failed: number;
  results: Array<{ deletionId: string; retention: ReportsRetentionResult }>;
}> {
  const candidates: AccountDeletionRecord[] = [];
  if (Array.isArray(options.deletionIds) && options.deletionIds.length > 0) {
    for (const id of options.deletionIds) {
      const rec = await deletionStore.get(id);
      if (rec && rec.stage === 'completed' && rec.authDeleted && rec.reportsRetentionStatus !== 'completed') {
        candidates.push(rec);
      }
    }
  } else if (deletionStore.listPendingReportsRetention) {
    candidates.push(...(await deletionStore.listPendingReportsRetention(options.limit ?? 50)));
  }

  let completed = 0;
  let failed = 0;
  const results: Array<{ deletionId: string; retention: ReportsRetentionResult }> = [];

  for (const rec of candidates) {
    const retention = await retentionRunner(rec.uid).catch(
      (): ReportsRetentionResult => ({
        status: 'partial_or_failed',
        credentialMode: 'none',
        anonymizedCount: 0,
        purgedExpiredCount: 0,
        errorCode: 'REPORTS_RETENTION_UNAVAILABLE',
      })
    );
    logReportsRetentionStage(rec.deletionId, retention);
    const updated: AccountDeletionRecord = {
      ...rec,
      reportsRetentionStatus: retention.status,
      reportsRetentionAnonymizedCount:
        (rec.reportsRetentionAnonymizedCount ?? 0) + retention.anonymizedCount,
      reportsRetentionPurgedCount:
        (rec.reportsRetentionPurgedCount ?? 0) + retention.purgedExpiredCount,
      reportsRetentionErrorCode: retention.status === 'completed' ? undefined : retention.errorCode,
      updatedAt: new Date().toISOString(),
    };
    await deletionStore.upsert(updated);
    if (retention.status === 'completed') {
      completed += 1;
    } else {
      failed += 1;
    }
    results.push({ deletionId: rec.deletionId, retention });
  }

  return {
    attempted: candidates.length,
    completed,
    failed,
    results,
  };
}

async function requireVerifiedFirebaseUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authResult = await verifyFirebaseBearerToken(req);
  if (!authResult.ok) {
    res.status(authResult.status).json({ error: authResult.error });
    return;
  }
  req.authUser = {
    uid: authResult.uid,
    email: authResult.email,
    authTime: authResult.authTime,
    idToken: authResult.idToken,
  };
  next();
}

const geminiApiKey = process.env.GEMINI_API_KEY?.trim() || '';
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export function createApp(options: CreateAppOptions = {}): Express {
  const expressApp = express();
  const rateLimitStore = options.rateLimitStore ?? new InMemoryRateLimitStore();
  const trustedProxyHops =
    typeof options.trustedProxyHops === 'number'
      ? Math.max(0, Math.min(5, Math.floor(options.trustedProxyHops)))
      : resolveTrustedProxyHops();
  const eligibilityVerifier =
    options.verifyEligibility ?? ((authUser: VerifiedAuthUser) => verifyFirestoreEligibility(authUser));
  const storageCleanup =
    options.storageCleanup ?? ((uid: string) => cleanupUserCvStorageObjects(uid));
  const deletionStore: AccountDeletionStore =
    options.accountDeletionStore ??
    (process.env.FIRESTORE_EMULATOR_HOST?.trim()
      ? new FirestoreServerAccountDeletionStore()
      : (process.env.K_SERVICE?.trim() || process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) &&
          !process.env.VITEST
        ? new ResilientAccountDeletionStore()
        : new InMemoryAccountDeletionStore());
  const firestoreCleanupVerifier =
    options.verifyFirestoreCleanup ??
    ((authUser: VerifiedAuthUser) => verifyUserFirestoreCleanup(authUser));
  const authDeleteHandler =
    options.deleteAuthAccount ??
    ((authUser: VerifiedAuthUser) => deleteFirebaseAuthAccount(authUser));
  const reportsRetentionHandler: ReportsRetentionHandler =
    options.runReportsRetention ?? ((uid: string) => runReportsRetentionJob({ uid }));
  const requirePersistentDeletionStore =
    options.requirePersistentDeletionStore === true ||
    process.env.REQUIRE_SA_FIRESTORE_VERIFY === 'true';

  const isDurableClosureVerified = (
    credentialMode?: FirestoreVerificationCredentialMode
  ): boolean =>
    deletionStore.isPersistent &&
    credentialMode !== undefined &&
    credentialMode !== 'user_id_token_scoped_fallback';

  expressApp.disable('x-powered-by');
  if (trustedProxyHops > 0) {
    expressApp.set('trust proxy', trustedProxyHops);
  }
  expressApp.use(express.json({ limit: '512kb' }));

  const requireEligibleFirebaseUser = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const authUser = req.authUser;
    if (!authUser) {
      res.status(401).json({ error: 'AUTH_REQUIRED' });
      return;
    }
    const elig = await eligibilityVerifier(authUser);
    if (!elig.ok) {
      res.status(elig.status).json({ error: elig.error });
      return;
    }
    next();
  };

  // CORS allowlist + Security headers for iframe-compatible operation
  expressApp.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = getAllowedOrigins();
    if (origin) {
      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, x-cv-filename, x-cv-mimetype'
        );
      } else if (req.path.startsWith('/api/')) {
        res.status(403).json({ error: 'CORS_ORIGIN_FORBIDDEN' });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://apis.google.com https://*.google.com https://www.gstatic.com",
        "worker-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.firebasestorage.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://apis.google.com wss://*.firebaseio.com",
        "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
        "frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
        "object-src 'none'",
        "base-uri 'self'",
      ].join('; ')
    );

    if (
      process.env.NODE_ENV === 'production' &&
      (req.secure || req.headers['x-forwarded-proto'] === 'https')
    ) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Explicitly block archive/source/dotfile leakage via static middleware
    if (/(\.zip$|^\/?backups\/|^\/?\.env|^\/?\.git)/i.test(req.path)) {
      res.status(404).end();
      return;
    }

    next();
  });

  const preAuthIpRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: options.preAuthIpMaxRequests ?? 60,
    keyPrefix: 'pre_auth_ip',
    useAuthUid: false,
    trustedProxyHops,
  });

  const matchRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: 25,
    keyPrefix: 'match',
    useAuthUid: true,
    trustedProxyHops,
  });

  const fraudRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: 25,
    keyPrefix: 'fraud',
    useAuthUid: true,
    trustedProxyHops,
  });

  const cvRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: 20,
    keyPrefix: 'cv',
    useAuthUid: true,
    trustedProxyHops,
  });

  const pushTokenRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: 30,
    keyPrefix: 'push_token',
    useAuthUid: true,
    trustedProxyHops,
  });

  const deleteAccountRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 15 * 60_000,
    maxRequests: 10,
    keyPrefix: 'acct_delete',
    useAuthUid: false,
    trustedProxyHops,
  });


  const webPushSubscriptionDocumentUrl = (uid: string, subscriptionId: string) =>
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/webPushSubscriptions/${encodeURIComponent(uid)}/subscriptions/${encodeURIComponent(subscriptionId)}`;



  const pushTokenDocumentUrl = (uid: string, tokenId: string) =>
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/pushTokens/${encodeURIComponent(uid)}/tokens/${encodeURIComponent(tokenId)}`;

  expressApp.post(
    '/api/push/register',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    pushTokenRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const platform = req.body?.platform;
      if (!uid) {
        res.status(401).json({ error: 'AUTH_REQUIRED' });
        return;
      }
      if (!token || token.length > 4096 || !['web', 'android', 'ios'].includes(platform)) {
        res.status(400).json({ error: 'INVALID_PUSH_TOKEN' });
        return;
      }

      const tokenId = crypto.createHash('sha256').update(token).digest('hex');
      try {
        const accessToken = await getServerServiceAccountAccessToken();
        if (!accessToken) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const documentUrl = pushTokenDocumentUrl(uid, tokenId);
        const documentBody = {
          fields: {
            token: { stringValue: token },
            platform: { stringValue: platform },
            updatedAt: { timestampValue: new Date().toISOString() },
          },
        };
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        };
        const createUrl = `${documentUrl.slice(0, documentUrl.lastIndexOf('/'))}?documentId=${encodeURIComponent(tokenId)}`;
        const createResponse = await fetch(createUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(documentBody),
          signal: AbortSignal.timeout(8000),
        });
        if (createResponse.ok) {
          res.status(201).json({ success: true });
          return;
        }
        if (createResponse.status !== 409) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const updateUrl = `${documentUrl}?updateMask.fieldPaths=token&updateMask.fieldPaths=platform&updateMask.fieldPaths=updatedAt`;
        const updateResponse = await fetch(updateUrl, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(documentBody),
          signal: AbortSignal.timeout(8000),
        });
        if (!updateResponse.ok) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        res.json({ success: true });
      } catch {
        res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
      }
    }
  );

  expressApp.post(
    '/api/push/unregister',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    pushTokenRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid;
      const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (!uid) {
        res.status(401).json({ error: 'AUTH_REQUIRED' });
        return;
      }
      if (!token || token.length > 4096) {
        res.status(400).json({ error: 'INVALID_PUSH_TOKEN' });
        return;
      }
      const tokenId = crypto.createHash('sha256').update(token).digest('hex');
      try {
        const accessToken = await getServerServiceAccountAccessToken();
        if (!accessToken) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const response = await fetch(pushTokenDocumentUrl(uid, tokenId), {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok && response.status !== 404) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        res.json({ success: true });
      } catch {
        res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
      }
    }
  );


  // Standard Web Push subscriptions are stored separately from FCM registration tokens.
  expressApp.post(
    '/api/push/web/register',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    pushTokenRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid || '';
      const subscription = req.body?.subscription as {
        endpoint?: unknown;
        expirationTime?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      } | undefined;
      const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint.trim() : '';
      const p256dh = subscription?.keys?.p256dh;
      const authSecret = subscription?.keys?.auth;
      if (!uid || !endpoint || endpoint.length > 2048 || !isAllowedWebPushEndpoint(endpoint) ||
          !isValidWebPushKey(p256dh, 65) || !isValidWebPushKey(authSecret, 16)) {
        res.status(400).json({ error: 'INVALID_WEB_PUSH_SUBSCRIPTION' });
        return;
      }
      const expirationTime = typeof subscription?.expirationTime === 'number' &&
        Number.isFinite(subscription.expirationTime) ? subscription.expirationTime : null;
      const subscriptionId = crypto.createHash('sha256').update(endpoint).digest('hex');
      try {
        const accessToken = await getServerServiceAccountAccessToken();
        if (!accessToken) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const documentUrl = webPushSubscriptionDocumentUrl(uid, subscriptionId);
        const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };
        const body = { fields: {
          endpoint: { stringValue: endpoint },
          p256dh: { stringValue: p256dh },
          auth: { stringValue: authSecret },
          expirationTime: expirationTime === null ? { nullValue: null } : { integerValue: String(expirationTime) },
          updatedAt: { timestampValue: new Date().toISOString() },
        } };
        const createUrl = `${documentUrl.slice(0, documentUrl.lastIndexOf('/'))}?documentId=${encodeURIComponent(subscriptionId)}`;
        const created = await fetch(createUrl, {
          method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        if (created.ok) {
          res.status(201).json({ success: true });
          return;
        }
        if (created.status !== 409) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const updated = await fetch(`${documentUrl}?updateMask.fieldPaths=endpoint&updateMask.fieldPaths=p256dh&updateMask.fieldPaths=auth&updateMask.fieldPaths=expirationTime&updateMask.fieldPaths=updatedAt`, {
          method: 'PATCH', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        if (!updated.ok) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        res.json({ success: true });
      } catch {
        res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
      }
    }
  );

  expressApp.post(
    '/api/push/web/unregister',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    pushTokenRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.authUser?.uid || '';
      const endpoint = typeof req.body?.subscription?.endpoint === 'string'
        ? req.body.subscription.endpoint.trim() : '';
      if (!uid || !endpoint || endpoint.length > 2048 || !isAllowedWebPushEndpoint(endpoint)) {
        res.status(400).json({ error: 'INVALID_WEB_PUSH_SUBSCRIPTION' });
        return;
      }
      const subscriptionId = crypto.createHash('sha256').update(endpoint).digest('hex');
      try {
        const accessToken = await getServerServiceAccountAccessToken();
        if (!accessToken) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const response = await fetch(webPushSubscriptionDocumentUrl(uid, subscriptionId), {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok && response.status !== 404) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        res.json({ success: true });
      } catch {
        res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
      }
    }
  );

  const pushSendRateLimiter = createRateLimiter({
    store: rateLimitStore,
    windowMs: 60_000,
    maxRequests: 10,
    keyPrefix: 'push_send',
    useAuthUid: true,
    trustedProxyHops,
  });

  // Send only from an already-created, rules-authorized notification owned by the caller.
  // Push payloads intentionally omit message text and personal details.
  expressApp.post(
    '/api/push/send',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    pushSendRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const senderId = req.authUser?.uid || '';
      const notificationId =
        typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';
      if (!senderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(notificationId)) {
        res.status(400).json({ error: 'INVALID_NOTIFICATION' });
        return;
      }

      try {
        const firestoreAccessToken = await getServerServiceAccountAccessToken();
        if (!firestoreAccessToken) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const firestoreHeaders = { Authorization: `Bearer ${firestoreAccessToken}` };
        const notificationUrl =
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/notifications/${encodeURIComponent(notificationId)}`;
        const notificationResponse = await fetch(notificationUrl, {
          headers: firestoreHeaders,
          signal: AbortSignal.timeout(8000),
        });
        if (notificationResponse.status === 404) {
          res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
          return;
        }
        if (!notificationResponse.ok) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const notificationDoc = await notificationResponse.json() as {
          fields?: Record<string, { stringValue?: string }>;
        };
        const fields = notificationDoc.fields || {};
        const recipientId = fields.recipientId?.stringValue || '';
        const storedSenderId = fields.senderId?.stringValue || '';
        const type = fields.type?.stringValue || '';
        const allowedTypes = ['application', 'service_request', 'message', 'moderation', 'system'];
        if (
          storedSenderId !== senderId ||
          !recipientId ||
          recipientId === senderId ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(recipientId) ||
          !allowedTypes.includes(type)
        ) {
          res.status(403).json({ error: 'NOTIFICATION_NOT_AUTHORIZED' });
          return;
        }

        // Durable per-notification dispatch lease. A completed dispatch is never sent again;
        // an abandoned lease can be reclaimed after expiry. FCM itself is not exactly-once.
        const dispatchUrl =
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/pushDispatches/${encodeURIComponent(notificationId)}`;
        // 20 minutes covers both FCM and Web Push batches (up to 100 endpoints).
        const leaseUntil = new Date(Date.now() + 1_200_000).toISOString();
        const dispatchFields = {
          senderId: { stringValue: senderId },
          recipientId: { stringValue: recipientId },
          state: { stringValue: 'processing' },
          leaseUntil: { timestampValue: leaseUntil },
          updatedAt: { timestampValue: new Date().toISOString() },
        };
        let dispatchUpdateTime = '';
        const createDispatch = await fetch(
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/pushDispatches?documentId=${encodeURIComponent(notificationId)}`,
          {
            method: 'POST',
            headers: { ...firestoreHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: dispatchFields }),
            signal: AbortSignal.timeout(8000),
          }
        );
        if (createDispatch.ok) {
          const created = await createDispatch.json() as { updateTime?: string };
          dispatchUpdateTime = created.updateTime || '';
        } else if (createDispatch.status === 409) {
          const existingResponse = await fetch(dispatchUrl, {
            headers: firestoreHeaders,
            signal: AbortSignal.timeout(8000),
          });
          if (!existingResponse.ok) {
            res.status(503).json({ error: 'PUSH_DISPATCH_STATE_UNAVAILABLE' });
            return;
          }
          const existing = await existingResponse.json() as {
            updateTime?: string;
            fields?: Record<string, { stringValue?: string; timestampValue?: string }>;
          };
          const existingFields = existing.fields || {};
          if (existingFields.senderId?.stringValue !== senderId ||
              existingFields.recipientId?.stringValue !== recipientId) {
            res.status(409).json({ error: 'PUSH_DISPATCH_CONFLICT' });
            return;
          }
          if (existingFields.state?.stringValue === 'completed') {
            res.json({ success: true, alreadyProcessed: true, sent: 0, failed: 0 });
            return;
          }
          const currentLease = Date.parse(existingFields.leaseUntil?.timestampValue || '');
          if (existingFields.state?.stringValue === 'processing' &&
              Number.isFinite(currentLease) && currentLease > Date.now()) {
            res.status(202).json({ success: true, alreadyProcessing: true });
            return;
          }
          if (!existing.updateTime) {
            res.status(503).json({ error: 'PUSH_DISPATCH_STATE_UNAVAILABLE' });
            return;
          }
          const reclaimParams = new URLSearchParams();
          reclaimParams.set('updateMask.fieldPaths', 'state');
          reclaimParams.append('updateMask.fieldPaths', 'leaseUntil');
          reclaimParams.append('updateMask.fieldPaths', 'updatedAt');
          reclaimParams.set('currentDocument.updateTime', existing.updateTime);
          const reclaimResponse = await fetch(`${dispatchUrl}?${reclaimParams.toString()}`, {
            method: 'PATCH',
            headers: { ...firestoreHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fields: {
              state: { stringValue: 'processing' },
              leaseUntil: { timestampValue: leaseUntil },
              updatedAt: { timestampValue: new Date().toISOString() },
            } }),
            signal: AbortSignal.timeout(8000),
          });
          if (reclaimResponse.status === 409 || reclaimResponse.status === 412) {
            res.status(202).json({ success: true, alreadyProcessing: true });
            return;
          }
          if (!reclaimResponse.ok) {
            res.status(503).json({ error: 'PUSH_DISPATCH_CLAIM_FAILED' });
            return;
          }
          const reclaimed = await reclaimResponse.json() as { updateTime?: string };
          dispatchUpdateTime = reclaimed.updateTime || '';
        } else {
          res.status(503).json({ error: 'PUSH_DISPATCH_CLAIM_FAILED' });
          return;
        }
        if (!dispatchUpdateTime) {
          res.status(503).json({ error: 'PUSH_DISPATCH_CLAIM_FAILED' });
          return;
        }

        const tokensUrl =
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/pushTokens/${encodeURIComponent(recipientId)}/tokens?pageSize=50`;
        const tokensResponse = await fetch(tokensUrl, {
          headers: firestoreHeaders,
          signal: AbortSignal.timeout(8000),
        });
        if (!tokensResponse.ok && tokensResponse.status !== 404) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const tokenPayload = tokensResponse.ok
          ? await tokensResponse.json() as {
              documents?: Array<{ name?: string; fields?: Record<string, { stringValue?: string }> }>;
            }
          : {};
        const tokenDocs = (tokenPayload.documents || []).slice(0, 50);
        const titleByType: Record<string, string> = {
          application: 'تحديث جديد بخصوص طلب توظيف',
          service_request: 'تحديث جديد بخصوص طلب خدمة',
          message: 'لديك رسالة جديدة',
          moderation: 'لديك إشعار من إدارة فرصتي',
          system: 'إشعار جديد من فرصتي',
        };
        const webSubscriptionsUrl =
          `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIRESTORE_DB_ID)}/documents/webPushSubscriptions/${encodeURIComponent(recipientId)}/subscriptions?pageSize=50`;
        const webSubscriptionsResponse = await fetch(webSubscriptionsUrl, {
          headers: firestoreHeaders, redirect: 'error', signal: AbortSignal.timeout(8000),
        });
        if (!webSubscriptionsResponse.ok && webSubscriptionsResponse.status !== 404) {
          res.status(503).json({ error: 'PUSH_STORAGE_UNAVAILABLE' });
          return;
        }
        const webSubscriptionsPayload = webSubscriptionsResponse.ok
          ? await webSubscriptionsResponse.json() as {
              documents?: Array<{ name?: string; fields?: Record<string, { stringValue?: string }> }>;
            }
          : {};
        const webSubscriptionDocs = (webSubscriptionsPayload.documents || []).slice(0, 50);
        let fcmHeaders: Record<string, string> | null = null;
        if (tokenDocs.length > 0) {
          const fcmAccessToken = await getServerFcmAccessToken();
          if (!fcmAccessToken) {
            res.status(503).json({ error: 'PUSH_SENDER_UNAVAILABLE' });
            return;
          }
          fcmHeaders = { Authorization: `Bearer ${fcmAccessToken}`, 'Content-Type': 'application/json' };
        }
        let sent = 0;
        let failed = 0;
        for (const tokenDoc of tokenDocs) {
          const token = tokenDoc.fields?.token?.stringValue || '';
          if (!token || token.length > 4096) {
            failed += 1;
            continue;
          }
          const fcmResponse = await fetch(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/messages:send`,
            {
              method: 'POST',
              headers: fcmHeaders!,
              body: JSON.stringify({
                message: {
                  token,
                  notification: { title: titleByType[type], body: 'افتح تطبيق فرصتي للاطلاع على التفاصيل.' },
                  data: { notificationId, type },
                  android: { priority: 'high' },
                  webpush: { headers: { Urgency: 'high' } },
                },
              }),
              signal: AbortSignal.timeout(8000),
            }
          );
          if (fcmResponse.ok) {
            sent += 1;
          } else {
            failed += 1;
            const fcmError = await fcmResponse.clone().json().catch(() => null) as {
              error?: { details?: Array<{ '@type'?: string; errorCode?: string }> };
            } | null;
            const isConfirmedUnregistered = fcmResponse.status === 404 &&
              fcmError?.error?.details?.some((detail) =>
                detail['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' &&
                detail.errorCode === 'UNREGISTERED'
              ) === true;
            if (isConfirmedUnregistered) {
              const docName = tokenDoc.name || '';
              if (docName.startsWith('projects/')) {
                await fetch(`https://firestore.googleapis.com/v1/${docName}`, {
                  method: 'DELETE',
                  headers: firestoreHeaders,
                  signal: AbortSignal.timeout(5000),
                }).catch(() => undefined);
              }
            }
          }
        }

        if (webSubscriptionDocs.length > 0) {
          const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim() || '';
          const clientPublicKey = process.env.VITE_WEB_PUSH_VAPID_PUBLIC_KEY?.trim() || '';
          const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim() || '';
          const subject = process.env.WEB_PUSH_VAPID_SUBJECT?.trim() || '';
          const validVapidPublicKey = isValidWebPushKey(publicKey, 65);
          const validVapidPrivateKey = isValidWebPushKey(privateKey, 32);
          if (!validVapidPublicKey || publicKey !== clientPublicKey ||
              !validVapidPrivateKey || !isValidVapidSubject(subject)) {
            failed += webSubscriptionDocs.length;
          } else {
            try {
              webpush.setVapidDetails(subject, publicKey, privateKey);
              for (const subscriptionDoc of webSubscriptionDocs) {
                const fields = subscriptionDoc.fields || {};
                const endpoint = fields.endpoint?.stringValue || '';
                const p256dh = fields.p256dh?.stringValue || '';
                const authSecret = fields.auth?.stringValue || '';
                if (!isAllowedWebPushEndpoint(endpoint) ||
                    !isValidWebPushKey(p256dh, 65) || !isValidWebPushKey(authSecret, 16)) {
                  failed += 1;
                  continue;
                }
                try {
                  await webpush.sendNotification({
                    endpoint,
                    keys: { p256dh, auth: authSecret },
                  }, JSON.stringify({
                    title: titleByType[type],
                    body: 'افتح فرصتي للاطلاع على التفاصيل.',
                    url: '/',
                    tag: notificationId,
                  }), { TTL: 60 * 60, urgency: 'high' });
                  sent += 1;
                } catch (error) {
                  const statusCode = (error as { statusCode?: number }).statusCode;
                  failed += 1;
                  if (statusCode === 404 || statusCode === 410) {
                    const docName = subscriptionDoc.name || '';
                    if (docName.startsWith('projects/')) {
                      await fetch(`https://firestore.googleapis.com/v1/${docName}`, {
                        method: 'DELETE', headers: firestoreHeaders, redirect: 'error',
                        signal: AbortSignal.timeout(5000),
                      }).catch(() => undefined);
                    }
                  }
                }
              }
            } catch {
              failed += webSubscriptionDocs.length;
            }
          }
        }

        const finalState = failed === 0 ? 'completed' : 'retryable';
        const finishParams = new URLSearchParams();
        finishParams.set('updateMask.fieldPaths', 'state');
        finishParams.append('updateMask.fieldPaths', 'sent');
        finishParams.append('updateMask.fieldPaths', 'failed');
        finishParams.append('updateMask.fieldPaths', 'leaseUntil');
        finishParams.append('updateMask.fieldPaths', 'updatedAt');
        finishParams.set('currentDocument.updateTime', dispatchUpdateTime);
        const finishResponse = await fetch(`${dispatchUrl}?${finishParams.toString()}`, {
          method: 'PATCH',
          headers: { ...firestoreHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: {
            state: { stringValue: finalState },
            sent: { integerValue: String(sent) },
            failed: { integerValue: String(failed) },
            leaseUntil: { timestampValue: new Date().toISOString() },
            updatedAt: { timestampValue: new Date().toISOString() },
          } }),
          signal: AbortSignal.timeout(8000),
        });
        if (!finishResponse.ok) {
          res.status(503).json({ error: 'PUSH_DISPATCH_FINALIZE_FAILED', sent, failed });
          return;
        }
        res.json({ success: true, sent, failed, retryable: failed > 0 });
      } catch {
        res.status(503).json({ error: 'PUSH_SEND_FAILED' });
      }
    }
  );

  expressApp.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'FORSATI DZ API',
      aiMatchingEnabled: Boolean(ai),
    });
  });

  expressApp.post(
    '/api/match',
    preAuthIpRateLimiter,
    requireVerifiedFirebaseUser,
    requireEligibleFirebaseUser,
    matchRateLimiter,
  async (req: AuthenticatedRequest, res) => {
    try {
      const authUser = req.authUser!;
      const body = req.body as {
        profile?: CandidateMatchProfile;
        opportunities?: OpportunityCandidateInput[];
        useAI?: boolean;
      };

      if (!body?.profile || !Array.isArray(body?.opportunities)) {
        res.status(400).json({ error: 'Invalid profile or opportunities payload.' });
        return;
      }

      const profile: CandidateMatchProfile = {
        skills: Array.isArray(body.profile.skills) ? body.profile.skills.slice(0, 30).map(String) : [],
        qualifications: String(body.profile.qualifications || '').slice(0, 600),
        experienceYears: Math.max(0, Math.min(60, Number(body.profile.experienceYears || 0))),
        wilayaCode: String(body.profile.wilayaCode || '16').slice(0, 2),
        preferredWilayas: Array.isArray(body.profile.preferredWilayas)
          ? body.profile.preferredWilayas.slice(0, 58).map(String)
          : [],
        preferredTypes: Array.isArray(body.profile.preferredTypes)
          ? body.profile.preferredTypes.slice(0, 4).map(String)
          : [],
        availability: String(body.profile.availability || 'immediate').slice(0, 32),
      };

      const opportunities: OpportunityCandidateInput[] = body.opportunities
        .slice(0, 20)
        .map((item) => ({
          id: String(item.id || '').slice(0, 128),
          kind: (item.kind === 'service' ? 'service' : 'job') as 'job' | 'service',
          title: String(item.title || '').slice(0, 140),
          category: String(item.category || '').slice(0, 60),
          employmentType: item.employmentType ? String(item.employmentType).slice(0, 32) : undefined,
          requiredSkills: Array.isArray(item.requiredSkills)
            ? item.requiredSkills.slice(0, 15).map(String)
            : [],
          qualifications: item.qualifications ? String(item.qualifications).slice(0, 600) : '',
          wilayaCode: String(item.wilayaCode || '16').slice(0, 2),
          description: String(item.description || '').slice(0, 1000),
          isSample: Boolean(item.isSample),
        }))
        .filter((item) => item.id.length > 0 && item.title.length > 0);

      const deterministicResults: MatchExplanation[] = opportunities.map((opp) =>
        computeDeterministicMatch(profile, opp)
      );
      const hasPublishedOpportunities = opportunities.some((opp) => !opp.isSample);
      const containsSampleData = opportunities.some((opp) => Boolean(opp.isSample));

      if (!ai || body.useAI === false || opportunities.length === 0 || !hasPublishedOpportunities) {
        deterministicResults.sort((a, b) => b.score - a.score);
        res.json({
          mode: 'deterministic',
          hasPublishedOpportunities,
          containsSampleData,
          matches: deterministicResults,
        });
        return;
      }

      if (!consumeGeminiQuota(authUser.uid)) {
        deterministicResults.sort((a, b) => b.score - a.score);
        res.json({
          mode: 'deterministic',
          aiQuotaLimited: true,
          hasPublishedOpportunities,
          containsSampleData,
          matches: deterministicResults,
        });
        return;
      }

      try {
        const prompt = JSON.stringify({
          instruction:
            'Evaluate career and service compatibility in the Algerian labor market. Return truthful scores (0-99) and concise bilingual reasons in Arabic and French based strictly on provided profile and opportunity data. Never invent approvals or new vacancies.',
          profile,
          opportunities: opportunities.map((o, idx) => ({
            id: o.id,
            title: o.title,
            category: o.category,
            employmentType: o.employmentType,
            requiredSkills: o.requiredSkills,
            wilayaCode: o.wilayaCode,
            baselineScore: deterministicResults[idx].score,
          })),
        });

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction:
              'You are an objective Algerian labor-market matching assistant for FORSATI DZ. Score compatibility strictly from skills, qualifications, experience, wilaya location, and contract type. Do not invent employers or approvals.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  opportunityId: { type: Type.STRING },
                  score: { type: Type.INTEGER },
                  reasonAr: { type: Type.STRING },
                  reasonFr: { type: Type.STRING },
                },
                required: ['opportunityId', 'score', 'reasonAr', 'reasonFr'],
              },
            },
          },
        });

        const rawText = (response.text ?? '[]').trim();
        const parsed = JSON.parse(rawText) as Array<{
          opportunityId: string;
          score: number;
          reasonAr: string;
          reasonFr: string;
        }>;

        const aiMap = new Map(parsed.map((p) => [p.opportunityId, p]));
        const merged: MatchExplanation[] = deterministicResults.map((base) => {
          const enhancement = aiMap.get(base.opportunityId);
          if (!enhancement) return base;
          const clampedScore = Math.max(5, Math.min(99, Math.round(Number(enhancement.score) || base.score)));
          return {
            ...base,
            score: clampedScore,
            reasonsAr: [enhancement.reasonAr, ...base.reasonsAr].slice(0, 3),
            reasonsFr: [enhancement.reasonFr, ...base.reasonsFr].slice(0, 3),
            source: 'ai_enhanced',
          };
        });

        merged.sort((a, b) => b.score - a.score);
        res.json({
          mode: 'ai_enhanced',
          hasPublishedOpportunities,
          containsSampleData,
          matches: merged,
        });
      } catch {
        deterministicResults.sort((a, b) => b.score - a.score);
        res.json({
          mode: 'deterministic',
          hasPublishedOpportunities,
          containsSampleData,
          matches: deterministicResults,
        });
      }
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Matching error',
      });
    }
  }
);

expressApp.post(
  '/api/cv/validate',
  preAuthIpRateLimiter,
  requireVerifiedFirebaseUser,
  requireEligibleFirebaseUser,
  cvRateLimiter,
  express.raw({ type: 'application/octet-stream', limit: MAX_CV_SIZE_BYTES + 1024 }),
  (req, res) => {
    const rawHeaderName = req.headers['x-cv-filename'];
    const rawHeaderMime = req.headers['x-cv-mimetype'];
    const rawName = typeof rawHeaderName === 'string' ? rawHeaderName : '';
    const mimeType = typeof rawHeaderMime === 'string' ? rawHeaderMime.trim() : '';

    let fileName = '';
    try {
      fileName = decodeURIComponent(rawName);
    } catch {
      res.status(400).json({ error: 'INVALID_FILE_TYPE' });
      return;
    }

    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: 'EMPTY_FILE' });
      return;
    }

    const bytes = new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.byteLength);
    try {
      const validated = validateCVBuffer({
        name: fileName,
        mimeType,
        bytes,
      });
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      res.json({
        valid: true,
        cleanName: validated.cleanName,
        extension: validated.extension,
        mimeType: validated.mimeType,
        size: validated.size,
        sha256,
      });
    } catch (err) {
      if (err instanceof CVValidationError) {
        res.status(err.code === 'FILE_TOO_LARGE' ? 413 : 400).json({ error: err.code });
        return;
      }
      res.status(400).json({ error: 'INVALID_FILE_SIGNATURE' });
    }
  }
);
expressApp.post(
  '/api/cv/upload',
  preAuthIpRateLimiter,
  requireVerifiedFirebaseUser,
  requireEligibleFirebaseUser,
  cvRateLimiter,
  express.raw({
    type: 'application/octet-stream',
    limit: MAX_CV_SIZE_BYTES + 1024,
  }),
  async (req: AuthenticatedRequest, res: Response) => {
    const rawName = req.headers['x-cv-filename'];
    const rawMime = req.headers['x-cv-mimetype'];

    let fileName = '';

    try {
      fileName = decodeURIComponent(
        typeof rawName === 'string' ? rawName : ''
      );
    } catch {
      res.status(400).json({ error: 'INVALID_FILE_TYPE' });
      return;
    }

    const mimeType =
      typeof rawMime === 'string' ? rawMime.trim() : '';

    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'EMPTY_FILE' });
      return;
    }

    const authUser = req.authUser;

    if (!authUser?.uid) {
      res.status(401).json({ error: 'AUTH_REQUIRED' });
      return;
    }

    const bytes = new Uint8Array(
      req.body.buffer,
      req.body.byteOffset,
      req.body.byteLength
    );

    let validated: ReturnType<typeof validateCVBuffer>;

    try {
      validated = validateCVBuffer({
        name: fileName,
        mimeType,
        bytes,
      });
    } catch (err) {
      if (err instanceof CVValidationError) {
        res
          .status(err.code === 'FILE_TOO_LARGE' ? 413 : 400)
          .json({ error: err.code });
        return;
      }

      res.status(400).json({
        error: 'INVALID_FILE_SIGNATURE',
      });
      return;
    }

    const sha256 = crypto
      .createHash('sha256')
      .update(bytes)
      .digest('hex');

    const storagePath =
      `cvs/${authUser.uid}/${Date.now()}_${crypto.randomUUID()}_${validated.cleanName}`;

    const emulatorHost =
      process.env.FIREBASE_STORAGE_EMULATOR_HOST?.trim();

    try {
      const token = emulatorHost
        ? 'owner'
        : await getServerServiceAccountAccessToken();

      if (!token) {
        res.status(503).json({
          error: 'STORAGE_CREDENTIALS_UNAVAILABLE',
        });
        return;
      }

      const baseUrl = emulatorHost
        ? `http://${emulatorHost}`
        : 'https://storage.googleapis.com';

      const uploadUrl =
        `${baseUrl}/upload/storage/v1/b/${encodeURIComponent(FIREBASE_STORAGE_BUCKET)}/o` +
        `?uploadType=media&name=${encodeURIComponent(storagePath)}`;

      const uploadBody = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(uploadBody).set(bytes);

      const uploadResponse = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': validated.mimeType,
        },
        body: uploadBody,
        signal: AbortSignal.timeout(30000),
      });

      if (!uploadResponse.ok) {
        if (
          uploadResponse.status === 401 ||
          uploadResponse.status === 403
        ) {
          res.status(503).json({
            error: 'STORAGE_IAM_DENIED',
          });
          return;
        }

        res.status(502).json({
          error: 'STORAGE_UPLOAD_FAILED',
        });
        return;
      }

      res.status(201).json({
        success: true,
        fileName: validated.cleanName,
        storagePath,
        sha256,
      });
    } catch {
      res.status(503).json({
        error: 'STORAGE_SERVICE_UNAVAILABLE',
      });
    }
  }
);
expressApp.post(
  '/api/fraud-check',
  preAuthIpRateLimiter,
  requireVerifiedFirebaseUser,
  requireEligibleFirebaseUser,
  fraudRateLimiter,
  (req, res) => {
    const body = req.body as {
      kind?: 'job' | 'service';
      title?: string;
      description?: string;
      existingTitles?: string[];
      salaryMinDzd?: number;
      salaryMaxDzd?: number;
      priceDzd?: number;
    };
    if (typeof body?.title !== 'string' || typeof body?.description !== 'string') {
      res.status(400).json({ error: 'Invalid input' });
      return;
    }
    const result = evaluateListingRisk(
      body.title.slice(0, 140),
      body.description.slice(0, 4000),
      Array.isArray(body.existingTitles) ? body.existingTitles.slice(0, 50).map(String) : [],
      typeof body.salaryMaxDzd === 'number' && !Number.isNaN(body.salaryMaxDzd) ? body.salaryMaxDzd : undefined,
      {
        kind: body.kind === 'service' ? 'service' : 'job',
        salaryMinDzd:
          typeof body.salaryMinDzd === 'number' && !Number.isNaN(body.salaryMinDzd)
            ? body.salaryMinDzd
            : undefined,
        priceDzd:
          typeof body.priceDzd === 'number' && !Number.isNaN(body.priceDzd) ? body.priceDzd : undefined,
      }
    );
    res.json(result);
  }
);

  /**
   * Resolves or creates a UID-scoped deletion lifecycle record so retries after partial failure
   * resume safely from the last completed stage and cross-UID deletionId tampering returns 403.
   */
  const resolveDeletionRecord = async (
    uid: string,
    requestedDeletionId?: string
  ): Promise<
    | { ok: true; record: AccountDeletionRecord }
    | { ok: false; status: number; error: string }
  > => {
    const cleanId =
      typeof requestedDeletionId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(requestedDeletionId)
        ? requestedDeletionId
        : '';

    if (requestedDeletionId && !cleanId) {
      return { ok: false, status: 400, error: 'INVALID_DELETION_ID' };
    }

    if (cleanId) {
      const existing = await deletionStore.get(cleanId);
      if (existing) {
        if (existing.uid !== uid) {
          return { ok: false, status: 403, error: 'FORBIDDEN_TARGET_USER' };
        }
        return { ok: true, record: existing };
      }
      const nowIso = new Date().toISOString();
      const created: AccountDeletionRecord = {
        deletionId: cleanId,
        uid,
        stage: 'pending',
        storageDeletedCount: 0,
        storageRemainingCount: 0,
        firestoreVerified: false,
        authDeleted: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await deletionStore.upsert(created);
      return { ok: true, record: created };
    }

    const latest = await deletionStore.getLatestForUid(uid);
    if (latest && latest.stage !== 'completed') {
      return { ok: true, record: latest };
    }

    const nowIso = new Date().toISOString();
    const created: AccountDeletionRecord = {
      deletionId: `del_${crypto.randomUUID()}`,
      uid,
      stage: 'pending',
      storageDeletedCount: 0,
      storageRemainingCount: 0,
      firestoreVerified: false,
      authDeleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await deletionStore.upsert(created);
    return { ok: true, record: created };
  };

  const hasCompletedStorageStage = (stage: AccountDeletionStage): boolean =>
    stage === 'storage_completed' ||
    stage === 'firestore_in_progress' ||
    stage === 'firestore_failed' ||
    stage === 'firestore_completed' ||
    stage === 'auth_deletion_in_progress' ||
    stage === 'completed';

  const hasCompletedFirestoreStage = (stage: AccountDeletionStage): boolean =>
    stage === 'firestore_completed' ||
    stage === 'auth_deletion_in_progress' ||
    stage === 'completed';
  const runServerStorageCleanupStage = async (
    record: AccountDeletionRecord,
    uid: string
  ): Promise<
    | {
        ok: true;
        record: AccountDeletionRecord;
        storageCleanup: StorageCleanupResult;
        storageVerifiedBy: 'server' | 'client_fallback_non_prod';
        skippedAlreadyCompleted?: boolean;
      }
    | { ok: false; record: AccountDeletionRecord; storageCleanup: StorageCleanupResult }
  > => {
    if (hasCompletedStorageStage(record.stage)) {
      return {
        ok: true,
        record,
        storageCleanup: {
          status: record.storageStatus ?? 'cleaned',
          deletedPaths: [],
          remainingPaths: [],
          skippedCrossUidCount: 0,
        },
        storageVerifiedBy: record.storageVerifiedBy ?? 'server',
        skippedAlreadyCompleted: true,
      };
    }

    const cleaningRecord: AccountDeletionRecord = {
      ...record,
      stage: 'storage_in_progress',
      errorCode: undefined,
      updatedAt: new Date().toISOString(),
    };
    await deletionStore.upsert(cleaningRecord);
    logDeletionStage(cleaningRecord.deletionId, 'storage_in_progress');

    const storageResult = await storageCleanup(uid);
    const hasRemaining = Array.isArray(storageResult.remainingPaths) && storageResult.remainingPaths.length > 0;
    const isProduction = isProductionRuntime();
    const storageExplicitlyDisabled = process.env.FIREBASE_STORAGE_ENABLED === 'false';

    const failed =
      storageResult.status === 'iam_denied' ||
      storageResult.status === 'partial_or_failed' ||
      hasRemaining ||
      (storageResult.status === 'skipped_no_server_storage_creds' &&
        isProduction &&
        !storageExplicitlyDisabled);

    if (failed) {
      const errorCode =
        storageResult.errorCode ||
        (storageResult.status === 'iam_denied' ? 'STORAGE_IAM_DENIED' : 'STORAGE_CLEANUP_FAILED');
      const failedRecord: AccountDeletionRecord = {
        ...cleaningRecord,
        stage: 'storage_failed',
        storageStatus: storageResult.status,
        storageDeletedCount: storageResult.deletedPaths.length,
        storageRemainingCount: storageResult.remainingPaths?.length ?? 0,
        errorCode,
        updatedAt: new Date().toISOString(),
      };
      await deletionStore.upsert(failedRecord);
      logDeletionStage(failedRecord.deletionId, 'storage_failed', errorCode);
      return { ok: false, record: failedRecord, storageCleanup: storageResult };
    }

    const storageVerifiedBy =
      storageResult.status === 'skipped_no_server_storage_creds'
        ? 'client_fallback_non_prod'
        : 'server';

    const verifiedRecord: AccountDeletionRecord = {
      ...cleaningRecord,
      stage: 'storage_completed',
      storageStatus: storageResult.status,
      storageVerifiedBy,
      storageDeletedCount: storageResult.deletedPaths.length,
      storageRemainingCount: 0,
      errorCode: undefined,
      updatedAt: new Date().toISOString(),
    };
    await deletionStore.upsert(verifiedRecord);
    logDeletionStage(verifiedRecord.deletionId, 'storage_completed');
    return {
      ok: true,
      record: verifiedRecord,
      storageCleanup: storageResult,
      storageVerifiedBy,
    };
  };

  expressApp.post(
    '/api/account/delete/preflight',
    deleteAccountRateLimiter,
    requireVerifiedFirebaseUser,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const body = req.body as { confirm?: string; targetUid?: string; deletionId?: string } | undefined;
      const check = validateAccountDeleteRequest(authUser, body);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const lockToken = crypto.randomUUID();
      let lockAcquired = false;
      try {
        lockAcquired = await deletionStore.acquireUidLock(authUser.uid, lockToken);
        if (requirePersistentDeletionStore && !deletionStore.isPersistent) {
          res.status(503).json({
            error: 'PERSISTENT_DELETION_STORE_REQUIRED',
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: false,
            isDistributed: false,
            authDeleted: false,
            retryable: true,
          });
          return;
        }
        if (!lockAcquired) {
          res.status(409).json({
            error: 'DELETION_IN_PROGRESS',
            retryable: true,
            authDeleted: false,
          });
          return;
        }

        const resolved = await resolveDeletionRecord(authUser.uid, body?.deletionId);
        if (requirePersistentDeletionStore && !deletionStore.isPersistent) {
          res.status(503).json({
            error: 'PERSISTENT_DELETION_STORE_REQUIRED',
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: false,
            isDistributed: false,
            authDeleted: false,
            retryable: true,
          });
          return;
        }
        if (!resolved.ok) {
          res.status(resolved.status).json({ error: resolved.error });
          return;
        }

        const storageStage = await runServerStorageCleanupStage(resolved.record, authUser.uid);
        if (!storageStage.ok) {
          res.status(502).json({
            error: 'STORAGE_CLEANUP_FAILED',
            code: storageStage.record.errorCode || 'STORAGE_CLEANUP_FAILED',
            deletionId: storageStage.record.deletionId,
            stage: storageStage.record.stage,
            persistenceMode: deletionStore.persistenceMode,
            authDeleted: false,
            retryable: true,
            storageCleanup: storageStage.storageCleanup,
          });
          return;
        }

        res.json({
          authorized: true,
          uid: authUser.uid,
          deletionId: storageStage.record.deletionId,
          stage: storageStage.record.stage,
          storageVerifiedBy: storageStage.storageVerifiedBy,
          resumedFromPreviousStage: Boolean(storageStage.skippedAlreadyCompleted),
          persistenceMode: deletionStore.persistenceMode,
          storageCleanup: storageStage.storageCleanup,
          maxReauthAgeSeconds: MAX_REAUTH_AGE_SECONDS,
        });
      } catch {
        res.status(503).json({
          error: 'DELETION_STORE_UNAVAILABLE',
          authDeleted: false,
          retryable: true,
        });
      } finally {
        if (lockAcquired) {
          await deletionStore.releaseUidLock(authUser.uid, lockToken);
        }
      }
    }
  );

  expressApp.post(
    '/api/account/delete',
    deleteAccountRateLimiter,
    requireVerifiedFirebaseUser,
    async (req: AuthenticatedRequest, res) => {
      const authUser = req.authUser!;
      const body = req.body as
        | {
            confirm?: string;
            targetUid?: string;
            deletionId?: string;
          }
        | undefined;
      const check = validateAccountDeleteRequest(authUser, body);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }

      const lockToken = crypto.randomUUID();
      let lockAcquired = false;

      try {
        lockAcquired = await deletionStore.acquireUidLock(authUser.uid, lockToken);
        if (requirePersistentDeletionStore && !deletionStore.isPersistent) {
          res.status(503).json({
            error: 'PERSISTENT_DELETION_STORE_REQUIRED',
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: false,
            isDistributed: false,
            authDeleted: false,
            retryable: true,
          });
          return;
        }
        if (!lockAcquired) {
          res.status(409).json({
            error: 'DELETION_IN_PROGRESS',
            retryable: true,
            authDeleted: false,
          });
          return;
        }

        const resolved = await resolveDeletionRecord(authUser.uid, body?.deletionId);
        if (requirePersistentDeletionStore && !deletionStore.isPersistent) {
          res.status(503).json({
            error: 'PERSISTENT_DELETION_STORE_REQUIRED',
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: false,
            isDistributed: false,
            authDeleted: false,
            retryable: true,
          });
          return;
        }
        if (!resolved.ok) {
          res.status(resolved.status).json({ error: resolved.error });
          return;
        }

        // Idempotent completion short-circuit if Auth was already finalized on an earlier attempt
        if (resolved.record.stage === 'completed' && resolved.record.authDeleted) {
          let currentRecord = resolved.record;
          let reportsRetention: ReportsRetentionResult;

          if (currentRecord.reportsRetentionStatus !== 'completed') {
            reportsRetention = await reportsRetentionHandler(authUser.uid).catch(
              (): ReportsRetentionResult => ({
                status: 'partial_or_failed',
                credentialMode: 'none',
                anonymizedCount: 0,
                purgedExpiredCount: 0,
                errorCode: 'REPORTS_RETENTION_UNAVAILABLE',
              })
            );
            logReportsRetentionStage(currentRecord.deletionId, reportsRetention);
            currentRecord = {
              ...currentRecord,
              reportsRetentionStatus: reportsRetention.status,
              reportsRetentionAnonymizedCount:
                (currentRecord.reportsRetentionAnonymizedCount ?? 0) +
                reportsRetention.anonymizedCount,
              reportsRetentionPurgedCount:
                (currentRecord.reportsRetentionPurgedCount ?? 0) +
                reportsRetention.purgedExpiredCount,
              reportsRetentionErrorCode:
                reportsRetention.status === 'completed' ? undefined : reportsRetention.errorCode,
              updatedAt: new Date().toISOString(),
            };
            await deletionStore.upsert(currentRecord);
          } else {
            reportsRetention = {
              status: 'completed',
              credentialMode:
                currentRecord.firestoreVerificationCredential === 'emulator_owner'
                  ? 'emulator_owner'
                  : currentRecord.firestoreVerificationCredential === 'service_account_oauth'
                    ? 'service_account_oauth'
                    : 'none',
              anonymizedCount: currentRecord.reportsRetentionAnonymizedCount ?? 0,
              purgedExpiredCount: currentRecord.reportsRetentionPurgedCount ?? 0,
            };
          }

          res.json({
            deleted: true,
            uid: authUser.uid,
            deletionId: currentRecord.deletionId,
            stage: currentRecord.stage,
            authDeleted: true,
            firestoreVerified: true,
            firestoreVerificationCredential: currentRecord.firestoreVerificationCredential,
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: deletionStore.isPersistent,
            isDistributed: deletionStore.isDistributed,
            durableClosureVerified: isDurableClosureVerified(
              currentRecord.firestoreVerificationCredential
            ),
            ...(deletionStore.isPersistent
              ? {}
              : { nonPersistentWarning: 'NON_PERSISTENT_MEMORY_STORE_USED' }),
            reportsRetention,
          });
          return;
        }

        // Stage 1: Verify/complete server-side Storage cleanup BEFORE Firestore/Auth (resumable if storage_completed)
        const storageStage = await runServerStorageCleanupStage(resolved.record, authUser.uid);
        if (!storageStage.ok) {
          res.status(502).json({
            error: 'STORAGE_CLEANUP_FAILED',
            code: storageStage.record.errorCode || 'STORAGE_CLEANUP_FAILED',
            deletionId: storageStage.record.deletionId,
            stage: storageStage.record.stage,
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: deletionStore.isPersistent,
            isDistributed: deletionStore.isDistributed,
            authDeleted: false,
            retryable: true,
            storageCleanup: storageStage.storageCleanup,
          });
          return;
        }

        // Stage 2: Independent server-side Firestore verification (NEVER trusts any client boolean flag)
        let verifiedFsRecord: AccountDeletionRecord;
        if (hasCompletedFirestoreStage(storageStage.record.stage) && storageStage.record.firestoreVerified) {
          verifiedFsRecord = storageStage.record;
        } else {
          const cleaningFsRecord: AccountDeletionRecord = {
            ...storageStage.record,
            stage: 'firestore_in_progress',
            errorCode: undefined,
            updatedAt: new Date().toISOString(),
          };
          await deletionStore.upsert(cleaningFsRecord);
          logDeletionStage(cleaningFsRecord.deletionId, 'firestore_in_progress');

          const fsVerify = await firestoreCleanupVerifier(authUser);
          if (!fsVerify.ok) {
            const failedFsRecord: AccountDeletionRecord = {
              ...cleaningFsRecord,
              stage: 'firestore_failed',
              firestoreVerified: false,
              ...(fsVerify.credentialMode
                ? { firestoreVerificationCredential: fsVerify.credentialMode }
                : {}),
              errorCode: fsVerify.errorCode,
              updatedAt: new Date().toISOString(),
            };
            await deletionStore.upsert(failedFsRecord);
            logDeletionStage(failedFsRecord.deletionId, 'firestore_failed', fsVerify.errorCode);
            res.status(fsVerify.status).json({
              error: 'FIRESTORE_CLEANUP_FAILED',
              code: fsVerify.errorCode,
              remainingPaths: fsVerify.remainingPaths,
              deletionId: failedFsRecord.deletionId,
              stage: failedFsRecord.stage,
              firestoreVerificationCredential: fsVerify.credentialMode,
              persistenceMode: deletionStore.persistenceMode,
              isPersistent: deletionStore.isPersistent,
              isDistributed: deletionStore.isDistributed,
              authDeleted: false,
              retryable: true,
            });
            return;
          }

          verifiedFsRecord = {
            ...cleaningFsRecord,
            stage: 'firestore_completed',
            firestoreVerified: true,
            firestoreVerificationCredential: fsVerify.credentialMode,
            errorCode: undefined,
            updatedAt: new Date().toISOString(),
          };
          await deletionStore.upsert(verifiedFsRecord);
          logDeletionStage(verifiedFsRecord.deletionId, 'firestore_completed');
        }

        // Stage 3 (STRICTLY FINAL): Delete Firebase Authentication account ONLY after Storage + Firestore verified
        const authDeletingRecord: AccountDeletionRecord = {
          ...verifiedFsRecord,
          stage: 'auth_deletion_in_progress',
          updatedAt: new Date().toISOString(),
        };
        await deletionStore.upsert(authDeletingRecord);
        logDeletionStage(authDeletingRecord.deletionId, 'auth_deletion_in_progress');

        if (requirePersistentDeletionStore && !deletionStore.isPersistent) {
          res.status(503).json({
            error: 'PERSISTENT_DELETION_STORE_REQUIRED',
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: false,
            isDistributed: false,
            authDeleted: false,
            retryable: true,
          });
          return;
        }

        const authRes = await authDeleteHandler(authUser);
        if (!authRes.ok) {
          const revertToVerified: AccountDeletionRecord = {
            ...authDeletingRecord,
            stage: 'firestore_completed',
            authDeleted: false,
            errorCode: authRes.error,
            updatedAt: new Date().toISOString(),
          };
          await deletionStore.upsert(revertToVerified);
          logDeletionStage(revertToVerified.deletionId, 'firestore_completed', authRes.error);
          res.status(authRes.status).json({
            error: authRes.error,
            deletionId: revertToVerified.deletionId,
            stage: revertToVerified.stage,
            firestoreVerificationCredential: revertToVerified.firestoreVerificationCredential,
            persistenceMode: deletionStore.persistenceMode,
            isPersistent: deletionStore.isPersistent,
            isDistributed: deletionStore.isDistributed,
            durableClosureVerified: isDurableClosureVerified(
              revertToVerified.firestoreVerificationCredential
            ),
            authDeleted: false,
            retryable: authRes.error !== 'REAUTH_REQUIRED',
          });
          return;
        }

        const nowMs = Date.now();
        const completedRecord: AccountDeletionRecord = {
          ...authDeletingRecord,
          stage: 'completed',
          authDeleted: true,
          errorCode: undefined,
          updatedAt: new Date(nowMs).toISOString(),
          expiresAt: new Date(nowMs + COMPLETED_RECORD_TTL_MS).toISOString(),
        };
        await deletionStore.upsert(completedRecord);
        logDeletionStage(completedRecord.deletionId, 'completed');
        await deletionStore.cleanupExpiredCompleted(nowMs);

        const reportsRetention = await reportsRetentionHandler(authUser.uid).catch(
          (): ReportsRetentionResult => ({
            status: 'partial_or_failed',
            credentialMode: 'none',
            anonymizedCount: 0,
            purgedExpiredCount: 0,
            errorCode: 'REPORTS_RETENTION_UNAVAILABLE',
          })
        );
        logReportsRetentionStage(completedRecord.deletionId, reportsRetention);

        const recordWithRetention: AccountDeletionRecord = {
          ...completedRecord,
          reportsRetentionStatus: reportsRetention.status,
          reportsRetentionAnonymizedCount: reportsRetention.anonymizedCount,
          reportsRetentionPurgedCount: reportsRetention.purgedExpiredCount,
          reportsRetentionErrorCode:
            reportsRetention.status === 'completed' ? undefined : reportsRetention.errorCode,
          updatedAt: new Date().toISOString(),
        };
        await deletionStore.upsert(recordWithRetention);

        res.json({
          deleted: true,
          uid: authUser.uid,
          deletionId: recordWithRetention.deletionId,
          stage: recordWithRetention.stage,
          authDeleted: true,
          firestoreVerified: true,
          firestoreVerificationCredential: recordWithRetention.firestoreVerificationCredential,
          persistenceMode: deletionStore.persistenceMode,
          isPersistent: deletionStore.isPersistent,
          isDistributed: deletionStore.isDistributed,
          durableClosureVerified: isDurableClosureVerified(
            recordWithRetention.firestoreVerificationCredential
          ),
          ...(deletionStore.isPersistent
            ? {}
            : { nonPersistentWarning: 'NON_PERSISTENT_MEMORY_STORE_USED' }),
          reportsRetention,
          storageCleanup: storageStage.storageCleanup,
        });
      } catch {
        res.status(503).json({
          error: 'ACCOUNT_DELETE_SERVICE_UNAVAILABLE',
          authDeleted: false,
          retryable: true,
        });
      } finally {
        if (lockAcquired) {
          await deletionStore.releaseUidLock(authUser.uid, lockToken);
        }
      }
    }
  );

  const resolvePushWorkerFile = (reqPath: string): { filePath: string; allowedScope?: string } | null => {
    const workerSpec: { relativePath: string; allowedScope?: string } | null =
      reqPath === '/firebase-messaging-sw.js'
        ? { relativePath: 'firebase-messaging-sw.js' }
        : reqPath === '/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'
          ? {
              relativePath: path.join('firebase-cloud-messaging-push-scope', 'firebase-messaging-sw.js'),
              allowedScope: '/firebase-cloud-messaging-push-scope/',
            }
          : reqPath === '/web-push-scope/web-push-sw.js'
            ? {
                relativePath: path.join('web-push-scope', 'web-push-sw.js'),
                allowedScope: '/web-push-scope/',
              }
            : null;
    if (!workerSpec) return null;

    const candidates = isProductionRuntime()
      ? [
          path.resolve(__dirname, 'dist', workerSpec.relativePath),
          path.resolve(__dirname, 'public', workerSpec.relativePath),
        ]
      : [
          path.resolve(__dirname, 'public', workerSpec.relativePath),
          path.resolve(__dirname, 'dist', workerSpec.relativePath),
        ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return { filePath: candidate, allowedScope: workerSpec.allowedScope };
      }
    }
    return null;
  };

  expressApp.get(
    [
      '/firebase-messaging-sw.js',
      '/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js',
      '/web-push-scope/web-push-sw.js',
    ],
    (req: Request, res: Response) => {
      const resolved = resolvePushWorkerFile(req.path);
      if (!resolved) {
        res.status(404).json({ error: 'SERVICE_WORKER_NOT_FOUND' });
        return;
      }
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      if (resolved.allowedScope) {
        res.setHeader('Service-Worker-Allowed', resolved.allowedScope);
      }
      res.sendFile(resolved.filePath);
    }
  );

  expressApp.get(
    ['/firebase-cloud-messaging-push-scope/*', '/web-push-scope/*'],
    (_req: Request, res: Response) => {
      res.status(404).json({ error: 'PUSH_SCOPE_ASSET_NOT_FOUND' });
    }
  );

  expressApp.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      res.status(413).json({ error: 'FILE_TOO_LARGE' });
      return;
    }
    next(err);
  });

  return expressApp;
}

export function shouldBypassSpaFallback(reqPath: string): boolean {
  if (
    reqPath.startsWith('/api/') ||
    reqPath.startsWith('/firebase-cloud-messaging-push-scope/') ||
    reqPath.startsWith('/web-push-scope/')
  ) {
    return true;
  }
  if (/^\/(?:firebase-messaging-sw|sw|registerSW|workbox-[^/]+)\.js$/i.test(reqPath)) {
    return true;
  }
  return /\.(?:js|mjs|cjs|css|map|json|webmanifest|png|jpg|jpeg|webp|svg|ico|woff2?|txt|xml)$/i.test(
    reqPath
  );
}

export function attachProductionStaticHandlers(targetApp: Express, distDir: string): void {
  targetApp.use(
    express.static(distDir, {
      dotfiles: 'deny',
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith(`${path.sep}firebase-messaging-sw.js`) ||
          filePath.endsWith(`${path.sep}web-push-sw.js`) ||
          filePath.endsWith(`${path.sep}sw.js`)
        ) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          if (filePath.includes(`${path.sep}firebase-cloud-messaging-push-scope${path.sep}`)) {
            res.setHeader('Service-Worker-Allowed', '/firebase-cloud-messaging-push-scope/');
          } else if (filePath.includes(`${path.sep}web-push-scope${path.sep}`)) {
            res.setHeader('Service-Worker-Allowed', '/web-push-scope/');
          }
        }
      },
    })
  );
  targetApp.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'API_ROUTE_NOT_FOUND' });
      return;
    }
    if (shouldBypassSpaFallback(req.path)) {
      res.status(404).json({ error: 'ASSET_NOT_FOUND' });
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

export const app = createApp();

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    // Prevent Vite SPA middleware from rewriting missing SW/static asset requests to index.html
    app.use((req, _res, next) => {
      if (req.method === 'GET' && shouldBypassSpaFallback(req.path)) {
        req.headers.accept = req.path.endsWith('.webmanifest')
          ? 'application/manifest+json'
          : 'application/javascript';
      }
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use((req, res, next) => {
      if (req.method === 'GET' && shouldBypassSpaFallback(req.path)) {
        res.status(404).json({ error: 'ASSET_NOT_FOUND' });
        return;
      }
      next();
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    attachProductionStaticHandlers(app, distDir);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`FORSATI DZ server listening on http://0.0.0.0:${port}`);
  });
}

if (!process.env.VITEST) {
  startServer();
}
