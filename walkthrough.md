# Security Summary

This walkthrough summarizes the security hardening, credential boundaries, dependency remediation, durable retention monitoring, and automated verification executed for **FORSATI DZ** through Phase 21.5.

## Issues Resolved

1. **Account Deletion Lifecycle Sequencing & Anti-Spoofing (`server.ts`, `src/lib/marketplaceService.ts`)**
   - Enforced strict server-side execution sequence `Storage cleanup -> Firestore cleanup verification -> Firebase Auth deletion -> Reports anonymization & TTL purge`, backed by a persistent Firestore job/lock store (`FirestoreServerAccountDeletionStore` targeting server-only `accountDeletionJobs` and `accountDeletionLocks`) wrapped by `ResilientAccountDeletionStore`.
   - Removed client bypass risk: `/api/account/delete` never trusts client boolean flags and rejects cross-UID `deletionId` / `targetUid` reuse with HTTP `403 FORBIDDEN_TARGET_USER`.
   - Added strict production persistence enforcement (`requirePersistentDeletionStore` / `REQUIRE_SA_FIRESTORE_VERIFY=true`) returning HTTP `503 PERSISTENT_DELETION_STORE_REQUIRED` with `authDeleted: false` whenever non-persistent fallback would otherwise be used, and added truthful `durableClosureVerified` and `nonPersistentWarning` response fields.

2. **Server-Side Independent Firestore Cleanup Verification (`verifyUserFirestoreCleanup`)**
   - Prioritizes Firestore Emulator owner credentials (`emulator_owner`) or Cloud Run Service Account OAuth tokens (`service_account_oauth`) via the compute metadata server.
   - Executes paginated `:runQuery` sweeps (`limit: 200`, `__name__` cursor pagination, stall detection), inspects `users/{uid}/private` subcollection leftovers, and runs `collectionGroup` `messages` inspection (`allDescendants: true`) when operating with privileged SA/Emulator credentials.
   - Fails closed on HTTP `401`/`403`/`5xx` rather than treating authorization errors as deleted (`404`) absence.

3. **Moderation Reports Anonymization & Durable Retention Retry (`runReportsRetentionJob`, `retryPendingReportsRetention`)**
   - Preserves `firestore.rules` immutability (`allow delete` restricted to `isAdmin()`) so users cannot delete moderation reports against themselves or others, while executing privileged SA-authenticated `reports` anonymization (`reporterId -> "deleted_account"`, `reporterAnonymized: true`, 180-day `retentionExpiresAt`) on closed accounts and purging expired reports only when `status` is `resolved` or `dismissed`.
   - Persists `reportsRetentionStatus`, counts, and `reportsRetentionErrorCode` onto `AccountDeletionRecord`, emits non-silent `console.warn` telemetry on `iam_denied`/`partial_or_failed`, blocks premature TTL deletion of pending retention jobs, retries automatically on idempotent `/api/account/delete`, and exposes `retryPendingReportsRetention` for scheduled sweeps.

4. **Transitive Dependency Vulnerability Remediation (`package.json`, `bun.lock`)**
   - Upgraded `firebase` from `13.4.0` to `13.5.0`, upgrading transitive `@grpc/grpc-js` from `1.9.16` to `1.14.7` and eliminating all High (`GHSA-m9gg-hp2v-232j`) and Low (`GHSA-f596-whhp-79r4`) advisories. Remaining 4 moderate advisories are strictly build-time (`glob@11.1.0`, `minimatch@10.2.6` under `vite-plugin-pwa > workbox-build@7.4.1`) with zero runtime bundle exposure.

## Safeguards Verified

- **Firebase Auth & Eligibility:** All `/api/*` endpoints verify Firebase ID token issuer, audience, expiry, `email_verified == true`, and RSA signature (or explicit non-prod Emulator mode), plus `isAdultConfirmed == true` and `accountStatus == 'active'` against Firestore.
- **Rules Hardening (`firestore.rules`, `storage.rules`):** Zero `.skip`/`.only`/`.todo`; `accountDeletionJobs` and `accountDeletionLocks` locked with `allow read, write: if false;`; `auditLogs` immutable (`update`/`delete: false`); `reports` restricted from non-admin update/delete; CVs isolated at `cvs/{uid}/{fileName}` with magic-byte + SHA-256 verification and `allow list: if false;`.
- **Source & Runtime Leak Prevention:** `public/FORSATI-DZ-FULL-SOURCE.zip` removed and Express explicitly returns `404` on `.zip`, `/backups/`, `/.env`, and `/.git` paths; zero `VITE_*` secrets, zero `dangerouslySetInnerHTML`/`innerHTML`/`document.write`, and strict CORS origin allowlisting.

---

## PoC Verification

### 1. Account Deletion Spoof Bypass & Ordering Blocked
- **Trigger:** Authenticated `POST /api/account/delete` passing spoofed payload `{ confirm: "DELETE", firestoreCleanupConfirmed: true, cleanupBypass: true, remainingPaths: [] }` while `users/{uid}` or nested orphan `messages` still contain unredacted PII.
- **Verified Behavior:** Server executes `cleanupUserCvStorageObjects` then `verifyUserFirestoreCleanup`; returns HTTP `409 FIRESTORE_CLEANUP_FAILED` with `authDeleted: false`, exact `remainingPaths`, and `deleteFirebaseAuthAccount` invoke count `0`.

### 2. Strict Persistence Mode Enforcement
- **Trigger:** Authenticated `POST /api/account/delete` with `requirePersistentDeletionStore: true` (or `REQUIRE_SA_FIRESTORE_VERIFY=true`) when `FirestoreServerAccountDeletionStore` has no metadata OAuth token and `ResilientAccountDeletionStore` falls back to `in_memory_non_persistent`.
- **Verified Behavior:** Request terminates before Auth deletion with HTTP `503 PERSISTENT_DELETION_STORE_REQUIRED`, `persistenceMode: "in_memory_non_persistent"`, `isPersistent: false`, and `authDeleted: false`.

### 3. Moderation Reports Anonymization & Selective TTL Purge
- **Trigger:** `runReportsRetentionJob({ uid: "closed_reporter_uid", nowMs, retentionTtlDays: 180 })` over 205 user reports (`>200` page size), an expired `resolved` report, and an expired `open` report using SA OAuth token (`Bearer sa-retention-token`).
- **Verified Behavior:** Paginates all 205 reports across cursor boundaries, scrubs `reporterId -> "deleted_account"` while keeping `details`/`reason`/`status` intact, purges only the expired `resolved` report, preserves the expired `open` report and unrelated users' reports, and skips gracefully (`skipped_no_sa_creds`) or fails closed (`iam_denied`) when SA credentials/IAM are absent.

### 4. Production Cloud Runtime & Storage Bucket Probes (Read-Only)
- **Trigger:** Read-only metadata identity + Firestore REST probe from Cloud Run service `ais-dev-yxmdzoerfj4uyv2dfopog4` (`ais-sandbox@ais-europe-west3-4c7524cbea4a4.iam.gserviceaccount.com`) and Storage JSON API metadata check on `gen-lang-client-0135957083.firebasestorage.app`.
- **Observed Result:** Firestore SA probe returned HTTP `403 PERMISSION_DENIED` (confirming `roles/datastore.user` is not yet granted), Firebase Storage Management API returned HTTP `403 SERVICE_DISABLED` (`firebasestorage.googleapis.com`), and GCS bucket checks on `gen-lang-client-0135957083.firebasestorage.app` and `.appspot.com` returned HTTP `404` (`The specified bucket does not exist.`), preventing premature enabling of `REQUIRE_SA_FIRESTORE_VERIFY=true` until GCP IAM/Storage provisioning completes.
