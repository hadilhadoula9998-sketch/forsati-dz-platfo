import fs from 'node:fs';
import path from 'node:path';
import firebase from 'firebase/compat/app';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'demo-forsati-dz-rules';
const BOOTSTRAPPED_ADMIN_EMAIL = 'hadilhadoula9998@gmail.com';
const MAX_BYTES = 5 * 1024 * 1024;

interface FirebaseConfigManifest {
  firestore?: Array<{ database?: string; rules?: string }>;
  storage?: Array<{ bucket?: string; target?: string; rules?: string }>;
}

interface AppletFirebaseConfig {
  firestoreDatabaseId: string;
}

function readRuleFile(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

function resolveRulesAndVerifyNamedDbAlignment(): {
  firestoreRulesPath: string;
  storageRulesPath: string;
  namedDatabaseId: string;
} {
  const firebaseJson = JSON.parse(readRuleFile('firebase.json')) as FirebaseConfigManifest;
  const appletConfig = JSON.parse(readRuleFile('firebase-applet-config.json')) as AppletFirebaseConfig;
  const firestoreEntry = firebaseJson.firestore?.[0];
  const storageEntry = firebaseJson.storage?.[0];

  if (!firestoreEntry?.rules || !firestoreEntry.database) {
    throw new Error('firebase.json must define firestore[0].database and firestore[0].rules');
  }
  if (firestoreEntry.database !== appletConfig.firestoreDatabaseId) {
    throw new Error(
      `Named database mismatch: firebase.json (${firestoreEntry.database}) != firebase-applet-config.json (${appletConfig.firestoreDatabaseId})`
    );
  }
  if (!storageEntry?.rules) {
    throw new Error('firebase.json must define storage[0].rules');
  }

  return {
    firestoreRulesPath: firestoreEntry.rules,
    storageRulesPath: storageEntry.rules,
    namedDatabaseId: firestoreEntry.database,
  };
}

function makePdfSample(sizeBytes = 128): Uint8Array {
  const bytes = new Uint8Array(sizeBytes);
  const magic = new TextEncoder().encode('%PDF-1.7\n');
  bytes.set(magic, 0);
  return bytes;
}

function putStorageBytes(
  storage: firebase.storage.Storage,
  objectPath: string,
  data: Uint8Array,
  metadata: firebase.storage.UploadMetadata
): Promise<firebase.storage.UploadTaskSnapshot> {
  return Promise.resolve(storage.ref(objectPath).put(data, metadata));
}

async function seedUserDoc(
  db: firebase.firestore.Firestore,
  uid: string,
  options: {
    displayName?: string;
    accountStatus?: 'active' | 'suspended';
    isAdultConfirmed?: boolean;
  } = {}
): Promise<void> {
  await db.collection('users').doc(uid).set({
    uid,
    displayName: options.displayName || `User ${uid}`,
    capabilities: ['job_seeker', 'employer', 'freelancer', 'craftsperson', 'customer'],
    wilayaCode: '16',
    visibility: 'public',
    accountStatus: options.accountStatus ?? 'active',
    isAdultConfirmed: options.isAdultConfirmed ?? true,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

describe('FORSATI DZ Firebase Storage & Firestore Security Rules (Emulator Suite)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const { firestoreRulesPath, storageRulesPath } = resolveRulesAndVerifyNamedDbAlignment();

    // LIMITATION: @firebase/rules-unit-testing@6.0.0 uses firebase/compat/firestore (no databaseId
    // parameter) and hardcodes `/databases/(default)/documents` in clearFirestore(). It executes
    // `firestoreRulesPath` (identical to the production named DB `ai-studio-bcb98932-fcc8-4c6a-b3c7-a6baf9318da7`
    // verified by tests/firestore.named-db.equivalence.test.ts) on the emulator's `(default)` instance.
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readRuleFile(firestoreRulesPath),
      },
      storage: {
        rules: readRuleFile(storageRulesPath),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.clearStorage();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  describe('Cloud Storage Rules (cvs/{userId}/{fileName})', () => {
    it('denies unauthenticated read and upload to cvs/{userId}/{fileName}', async () => {
      const unauth = testEnv.unauthenticatedContext().storage();
      await assertFails(
        putStorageBytes(unauth, 'cvs/user_alice/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
      await assertFails(unauth.ref('cvs/user_alice/cv.pdf').getDownloadURL());
    });

    it('denies authenticated users whose email is not verified', async () => {
      const unverified = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: false,
        })
        .storage();
      await assertFails(
        putStorageBytes(unverified, 'cvs/user_alice/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
    });

    it('allows verified owner to upload, read, and delete PDF, DOC, and DOCX CVs under 5 MB', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();

      const pdfPath = 'cvs/user_alice/170000_cv.pdf';
      await assertSucceeds(
        putStorageBytes(aliceStorage, pdfPath, makePdfSample(1024), {
          contentType: 'application/pdf',
        })
      );
      await assertSucceeds(aliceStorage.ref(pdfPath).getDownloadURL());
      await assertSucceeds(aliceStorage.ref(pdfPath).delete());

      await assertSucceeds(
        putStorageBytes(
          aliceStorage,
          'cvs/user_alice/170001_cv.doc',
          new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
          { contentType: 'application/msword' }
        )
      );

      await assertSucceeds(
        putStorageBytes(
          aliceStorage,
          'cvs/user_alice/170002_cv.docx',
          new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
          {
            contentType:
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          }
        )
      );
    });

    it('denies cross-user read, upload, overwrite, and delete on another user CV folder', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();
      await assertSucceeds(
        putStorageBytes(aliceStorage, 'cvs/user_alice/resume.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );

      const bobStorage = testEnv
        .authenticatedContext('user_bob', {
          email: 'bob@example.dz',
          email_verified: true,
        })
        .storage();

      await assertFails(bobStorage.ref('cvs/user_alice/resume.pdf').getDownloadURL());
      await assertFails(
        putStorageBytes(bobStorage, 'cvs/user_alice/malicious.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
      await assertFails(bobStorage.ref('cvs/user_alice/resume.pdf').delete());
    });

    it('denies invalid MIME types, mismatched extensions, and empty or oversized (> 5 MB) files', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();

      await assertFails(
        putStorageBytes(
          aliceStorage,
          'cvs/user_alice/photo.png',
          new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
          { contentType: 'image/png' }
        )
      );

      await assertFails(
        putStorageBytes(
          aliceStorage,
          'cvs/user_alice/xss.html',
          new TextEncoder().encode('<html/>'),
          { contentType: 'text/html' }
        )
      );

      // Mismatch between PDF MIME type and .docx filename
      await assertFails(
        putStorageBytes(aliceStorage, 'cvs/user_alice/fake.docx', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );

      // Empty file (0 bytes)
      await assertFails(
        putStorageBytes(aliceStorage, 'cvs/user_alice/empty.pdf', new Uint8Array(0), {
          contentType: 'application/pdf',
        })
      );

      // Oversized file (5 MB + 1 byte)
      await assertFails(
        putStorageBytes(
          aliceStorage,
          'cvs/user_alice/too_big.pdf',
          makePdfSample(MAX_BYTES + 1),
          { contentType: 'application/pdf' }
        )
      );
    });

    it('grants narrowly scoped read-only access to trusted server-verified admins and rejects client metadata spoofs', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();
      await assertSucceeds(
        putStorageBytes(aliceStorage, 'cvs/user_alice/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );

      // Unverified email matching admin email must be denied
      const unverifiedAdminSpoof = testEnv
        .authenticatedContext('spoof_uid', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: false,
        })
        .storage();
      await assertFails(unverifiedAdminSpoof.ref('cvs/user_alice/cv.pdf').getDownloadURL());

      // Client-controlled customMetadata { admin: 'true' } does NOT confer admin rights
      const attackerStorage = testEnv
        .authenticatedContext('attacker_uid', {
          email: 'attacker@example.dz',
          email_verified: true,
        })
        .storage();
      await assertSucceeds(
        putStorageBytes(attackerStorage, 'cvs/attacker_uid/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
          customMetadata: { admin: 'true', role: 'administrator' },
        })
      );
      await assertFails(attackerStorage.ref('cvs/user_alice/cv.pdf').getDownloadURL());

      // Verified bootstrapped admin can READ user CV, but CANNOT overwrite or delete it
      const bootstrappedAdmin = testEnv
        .authenticatedContext('boot_admin', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: true,
        })
        .storage();
      await assertSucceeds(bootstrappedAdmin.ref('cvs/user_alice/cv.pdf').getDownloadURL());
      await assertFails(
        putStorageBytes(bootstrappedAdmin, 'cvs/user_alice/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
      await assertFails(bootstrappedAdmin.ref('cvs/user_alice/cv.pdf').delete());

      // Verified admin with server-signed Firebase Auth custom claim (admin: true) can READ
      const customClaimAdmin = testEnv
        .authenticatedContext('claim_admin', {
          email: 'moderator@forsati.dz',
          email_verified: true,
          admin: true,
        })
        .storage();
      await assertSucceeds(customClaimAdmin.ref('cvs/user_alice/cv.pdf').getDownloadURL());
      await assertFails(customClaimAdmin.ref('cvs/user_alice/cv.pdf').delete());
    });

    it('denies all other Storage paths by default including nested paths under cvs/', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();

      await assertFails(
        putStorageBytes(aliceStorage, 'avatars/user_alice/avatar.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
      await assertFails(
        putStorageBytes(aliceStorage, 'cvs/user_alice/nested/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
      await assertFails(
        putStorageBytes(aliceStorage, 'public/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );
    });

    it('denies directory and bucket list operations even for verified owners and admins', async () => {
      const aliceStorage = testEnv
        .authenticatedContext('user_alice', {
          email: 'alice@example.dz',
          email_verified: true,
        })
        .storage();
      await assertSucceeds(
        putStorageBytes(aliceStorage, 'cvs/user_alice/cv.pdf', makePdfSample(), {
          contentType: 'application/pdf',
        })
      );

      await assertFails(aliceStorage.ref('cvs/user_alice').listAll());
      await assertFails(aliceStorage.ref('cvs').listAll());

      const bootstrappedAdmin = testEnv
        .authenticatedContext('boot_admin', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: true,
        })
        .storage();
      await assertFails(bootstrappedAdmin.ref('cvs/user_alice').listAll());
    });
  });

  describe('Cloud Firestore Rules (Core Dirty Dozen & Owner Checks)', () => {
    it('prevents privilege escalation via /admins and user capabilities, and enforces PII isolation', async () => {
      const attackerDb = testEnv
        .authenticatedContext('attacker_uid', {
          email: 'attacker@example.dz',
          email_verified: true,
        })
        .firestore();

      await assertFails(
        attackerDb.collection('admins').doc('attacker_uid').set({
          uid: 'attacker_uid',
          email: 'attacker@example.dz',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      const bootstrappedAdminDb = testEnv
        .authenticatedContext('boot_admin_uid', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: true,
        })
        .firestore();

      // The admin document UID must match its document ID.
      await assertFails(
        bootstrappedAdminDb.collection('admins').doc('admin_doc_mismatch').set({
          uid: 'different_admin_uid',
          email: 'admin@example.dz',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        bootstrappedAdminDb.collection('admins').doc('matching_admin_uid').set({
          uid: 'matching_admin_uid',
          email: 'admin@example.dz',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        attackerDb.collection('users').doc('attacker_uid').set({
          uid: 'attacker_uid',
          displayName: 'Attacker',
          capabilities: ['admin'],
          wilayaCode: '16',
          visibility: 'public',
          accountStatus: 'active',
          isAdultConfirmed: true,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('users').doc('victim_uid').collection('private').doc('info').set({
          uid: 'victim_uid',
          email: 'victim@example.dz',
          phone: '0550000000',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      await assertFails(
        attackerDb.collection('users').doc('victim_uid').collection('private').doc('info').get()
      );

      const victimDb = testEnv
        .authenticatedContext('victim_uid', {
          email: 'victim@example.dz',
          email_verified: true,
        })
        .firestore();
      await assertSucceeds(
        victimDb.collection('users').doc('victim_uid').collection('private').doc('info').get()
      );
    });

    it('blocks job employer spoofing, shadow field injection, and applicant self-approval', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await seedUserDoc(ctx.firestore(), 'employer_1', { displayName: 'Atlas Tech HR' });
        await seedUserDoc(ctx.firestore(), 'applicant_1', { displayName: 'Karim B.' });
      });

      const employerDb = testEnv
        .authenticatedContext('employer_1', {
          email: 'hr@company.dz',
          email_verified: true,
        })
        .firestore();

      const applicantDb = testEnv
        .authenticatedContext('applicant_1', {
          email: 'dev@example.dz',
          email_verified: true,
        })
        .firestore();

      await assertFails(
        applicantDb.collection('jobs').doc('job_spoof').set({
          employerId: 'employer_1',
          companyName: 'Fake Co',
          title: 'Senior Engineer',
          description: 'Full stack TypeScript and Firebase role in Algiers.',
          professionCategory: 'IT',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertSucceeds(
        employerDb.collection('jobs').doc('job_1').set({
          employerId: 'employer_1',
          companyName: 'Atlas Tech',
          title: 'Senior Engineer',
          description: 'Full stack TypeScript and Firebase role in Algiers.',
          professionCategory: 'IT',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        employerDb.collection('jobs').doc('job_1').update({
          featuredTier: 'featured',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertSucceeds(
        applicantDb.collection('applications').doc('job_1_applicant_1').set({
          jobId: 'job_1',
          jobTitle: 'Senior Engineer',
          employerId: 'employer_1',
          applicantId: 'applicant_1',
          applicantName: 'Karim B.',
          coverLetter: 'Motivated developer with 5 years of production experience.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        applicantDb.collection('applications').doc('job_1_applicant_1').update({
          status: 'accepted',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertSucceeds(
        employerDb.collection('applications').doc('job_1_applicant_1').update({
          status: 'shortlisted',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-04: rejects unverified admin email spoofs and non-admin privilege claims on Firestore', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await ctx.firestore().collection('users').doc('victim_uid').collection('private').doc('info').set({
          uid: 'victim_uid',
          email: 'victim@example.dz',
          phone: '0550000000',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const unverifiedAdminSpoof = testEnv
        .authenticatedContext('spoof_admin_uid', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: false,
        })
        .firestore();

      await assertFails(
        unverifiedAdminSpoof.collection('auditLogs').doc('log_spoof').set({
          adminId: 'spoof_admin_uid',
          adminEmail: BOOTSTRAPPED_ADMIN_EMAIL,
          action: 'suspend_user',
          targetType: 'user',
          targetId: 'victim_uid',
          reason: 'Attempted spoof without verified email',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        unverifiedAdminSpoof.collection('users').doc('victim_uid').collection('private').doc('info').get()
      );

      // Verified ordinary user cannot spoof admin privileges via custom claims or auditLogs
      const ordinaryUserDb = testEnv
        .authenticatedContext('ordinary_uid', {
          email: 'ordinary@example.dz',
          email_verified: true,
          admin: true,
        })
        .firestore();
      await assertFails(
        ordinaryUserDb.collection('auditLogs').doc('log_claim_spoof').set({
          adminId: 'ordinary_uid',
          adminEmail: 'ordinary@example.dz',
          action: 'suspend_user',
          targetType: 'user',
          targetId: 'victim_uid',
          reason: 'Attempted access via auth claim without /admins doc',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Verified bootstrapped admin is permitted to write valid auditLogs and read private PII
      const verifiedAdminDb = testEnv
        .authenticatedContext('boot_admin_uid', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: true,
        })
        .firestore();
      await assertSucceeds(
        verifiedAdminDb.collection('auditLogs').doc('log_valid').set({
          adminId: 'boot_admin_uid',
          adminEmail: BOOTSTRAPPED_ADMIN_EMAIL,
          action: 'review_account',
          targetType: 'user',
          targetId: 'victim_uid',
          reason: 'Authorized administrative verification',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-08: rejects orphaned applications to nonexistent or closed jobs and allows valid open jobs', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'employer_1', { displayName: 'Atlas Tech HR' });
        await seedUserDoc(db, 'applicant_1', { displayName: 'Karim B.' });
        await db.collection('jobs').doc('job_closed').set({
          employerId: 'employer_1',
          companyName: 'Atlas Tech',
          title: 'Closed Engineer Role',
          description: 'Closed role for verification testing in Algiers.',
          professionCategory: 'IT',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'closed',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('jobs').doc('job_open').set({
          employerId: 'employer_1',
          companyName: 'Atlas Tech',
          title: 'Open Engineer Role',
          description: 'Active open role for verification testing in Algiers.',
          professionCategory: 'IT',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const applicantDb = testEnv
        .authenticatedContext('applicant_1', {
          email: 'dev@example.dz',
          email_verified: true,
        })
        .firestore();

      await assertFails(
        applicantDb.collection('applications').doc('nonexistent_job_applicant_1').set({
          jobId: 'nonexistent_job',
          jobTitle: 'Ghost Role',
          employerId: 'employer_1',
          applicantId: 'applicant_1',
          applicantName: 'Karim B.',
          coverLetter: 'Valid cover letter text for orphaned job test.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        applicantDb.collection('applications').doc('job_closed_applicant_1').set({
          jobId: 'job_closed',
          jobTitle: 'Closed Engineer Role',
          employerId: 'employer_1',
          applicantId: 'applicant_1',
          applicantName: 'Karim B.',
          coverLetter: 'Valid cover letter text for closed job test.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertSucceeds(
        applicantDb.collection('applications').doc('job_open_applicant_1').set({
          jobId: 'job_open',
          jobTitle: 'Open Engineer Role',
          employerId: 'employer_1',
          applicantId: 'applicant_1',
          applicantName: 'Karim B.',
          coverLetter: 'Valid cover letter text for open job test.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-09: rejects reviews without a completed customer-owned serviceRequest', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'customer_1', { displayName: 'Nabil K.' });
        await seedUserDoc(db, 'outsider_1', { displayName: 'Outsider' });
        await db.collection('serviceRequests').doc('req_pending').set({
          serviceId: 'svc_1',
          serviceTitle: 'Plumbing Repair',
          providerId: 'provider_1',
          customerId: 'customer_1',
          customerName: 'Nabil K.',
          wilayaCode: '16',
          details: 'Inspect and fix bathroom pipe leak in Kouba.',
          status: 'pending',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('serviceRequests').doc('req_completed').set({
          serviceId: 'svc_1',
          serviceTitle: 'Plumbing Repair',
          providerId: 'provider_1',
          customerId: 'customer_1',
          customerName: 'Nabil K.',
          wilayaCode: '16',
          details: 'Inspect and fix bathroom pipe leak in Kouba.',
          status: 'completed',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const customerDb = testEnv
        .authenticatedContext('customer_1', {
          email: 'customer@example.dz',
          email_verified: true,
        })
        .firestore();

      const outsiderDb = testEnv
        .authenticatedContext('outsider_1', {
          email: 'outsider@example.dz',
          email_verified: true,
        })
        .firestore();

      // Missing serviceRequest
      await assertFails(
        customerDb.collection('reviews').doc('req_missing_customer_1').set({
          serviceId: 'svc_1',
          serviceRequestId: 'req_missing',
          providerId: 'provider_1',
          authorId: 'customer_1',
          authorName: 'Nabil K.',
          rating: 5,
          comment: 'Attempted review for nonexistent service request.',
          moderationStatus: 'visible',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Non-completed (pending) serviceRequest
      await assertFails(
        customerDb.collection('reviews').doc('req_pending_customer_1').set({
          serviceId: 'svc_1',
          serviceRequestId: 'req_pending',
          providerId: 'provider_1',
          authorId: 'customer_1',
          authorName: 'Nabil K.',
          rating: 5,
          comment: 'Attempted review before service request completion.',
          moderationStatus: 'visible',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Outsider attempting to review another customer's completed request
      await assertFails(
        outsiderDb.collection('reviews').doc('req_completed_outsider_1').set({
          serviceId: 'svc_1',
          serviceRequestId: 'req_completed',
          providerId: 'provider_1',
          authorId: 'outsider_1',
          authorName: 'Outsider',
          rating: 1,
          comment: 'Attempted fake review on someone else request.',
          moderationStatus: 'visible',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Valid completed request owned by customer_1
      await assertSucceeds(
        customerDb.collection('reviews').doc('req_completed_customer_1').set({
          serviceId: 'svc_1',
          serviceRequestId: 'req_completed',
          providerId: 'provider_1',
          authorId: 'customer_1',
          authorName: 'Nabil K.',
          rating: 5,
          comment: 'Excellent and punctual plumbing service in Algiers.',
          moderationStatus: 'visible',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-10: blocks unauthorized users from listing, reading, or writing another conversation messages', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'user_b', { displayName: 'User B' });
        await seedUserDoc(db, 'user_c', { displayName: 'User C' });
        await db.collection('conversations').doc('conv_ab').set({
          participantIds: ['user_a', 'user_b'],
          participantNames: ['User A', 'User B'],
          contextType: 'direct',
          lastMessage: 'Salam, available?',
          unreadBy: ['user_b'],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('conversations').doc('conv_ab').collection('messages').doc('msg_1').set({
          senderId: 'user_a',
          senderName: 'User A',
          body: 'Salam, available tomorrow?',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const outsiderDb = testEnv
        .authenticatedContext('user_c', {
          email: 'outsider@example.dz',
          email_verified: true,
        })
        .firestore();
      const participantDb = testEnv
        .authenticatedContext('user_b', {
          email: 'userb@example.dz',
          email_verified: true,
        })
        .firestore();

      await assertFails(unauthDb.collection('conversations').doc('conv_ab').collection('messages').get());
      await assertFails(outsiderDb.collection('conversations').doc('conv_ab').get());
      await assertFails(outsiderDb.collection('conversations').doc('conv_ab').collection('messages').get());
      await assertFails(outsiderDb.collection('conversations').doc('conv_ab').collection('messages').doc('msg_1').get());
      await assertFails(
        outsiderDb.collection('conversations').doc('conv_ab').collection('messages').doc('msg_spoof').set({
          senderId: 'user_c',
          senderName: 'User C',
          body: 'Unauthorized injection',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertSucceeds(participantDb.collection('conversations').doc('conv_ab').get());
      await assertSucceeds(participantDb.collection('conversations').doc('conv_ab').collection('messages').get());
      await assertSucceeds(participantDb.collection('conversations').doc('conv_ab').collection('messages').doc('msg_1').get());
      await assertSucceeds(
        participantDb.collection('conversations').doc('conv_ab').collection('messages').doc('msg_2').set({
          senderId: 'user_b',
          senderName: 'User B',
          body: 'Oui, disponible demain matin.',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-11: prevents reopening completed/cancelled serviceRequests and enforces valid state transitions', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'customer_1', { displayName: 'Samir M.' });
        await seedUserDoc(db, 'provider_1', { displayName: 'Amine Elec' });
        const baseRequest = {
          serviceId: 'svc_1',
          serviceTitle: 'Electrical Wiring',
          providerId: 'provider_1',
          customerId: 'customer_1',
          customerName: 'Samir M.',
          wilayaCode: '16',
          details: 'Replace circuit breaker panel in Hydra apartment.',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        };
        await db.collection('serviceRequests').doc('req_completed').set({
          ...baseRequest,
          status: 'completed',
        });
        await db.collection('serviceRequests').doc('req_cancelled').set({
          ...baseRequest,
          status: 'cancelled',
        });
        await db.collection('serviceRequests').doc('req_accepted').set({
          ...baseRequest,
          status: 'accepted',
        });
      });

      const customerDb = testEnv
        .authenticatedContext('customer_1', {
          email: 'customer@example.dz',
          email_verified: true,
        })
        .firestore();
      const providerDb = testEnv
        .authenticatedContext('provider_1', {
          email: 'provider@example.dz',
          email_verified: true,
        })
        .firestore();

      // Terminal completed request cannot be reopened or reversed
      await assertFails(
        customerDb.collection('serviceRequests').doc('req_completed').update({
          status: 'pending',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      // Security invariant (firestore.rules:526): !(existing().status in ['completed', 'cancelled'])
      // Even a customer cancelling their own request is blocked once status is terminal ('completed').
      await assertFails(
        customerDb.collection('serviceRequests').doc('req_completed').update({
          status: 'cancelled',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        providerDb.collection('serviceRequests').doc('req_completed').update({
          status: 'in_progress',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        customerDb.collection('serviceRequests').doc('req_cancelled').update({
          status: 'pending',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Accepted request cannot revert back to pending
      await assertFails(
        providerDb.collection('serviceRequests').doc('req_accepted').update({
          status: 'pending',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Provider can transition accepted -> completed
      await assertSucceeds(
        providerDb.collection('serviceRequests').doc('req_accepted').update({
          status: 'completed',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('DD-12: rejects forged client timestamps on create and update, requiring request.time', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await seedUserDoc(ctx.firestore(), 'provider_1', { displayName: 'Amine Elec' });
      });

      const providerDb = testEnv
        .authenticatedContext('provider_1', {
          email: 'provider@example.dz',
          email_verified: true,
        })
        .firestore();

      const forgedPast = firebase.firestore.Timestamp.fromMillis(Date.now() - 86_400_000);
      const forgedFuture = firebase.firestore.Timestamp.fromMillis(Date.now() + 86_400_000);

      const baseService = {
        providerId: 'provider_1',
        providerName: 'Amine Elec',
        title: 'Installation électrique certifiée',
        description: 'Installation et maintenance électrique résidentielle à Alger.',
        category: 'electrical',
        pricingModel: 'quote',
        wilayaCode: '16',
        availability: 'Dimanche au Jeudi',
        moderationStatus: 'active',
      };

      await assertFails(
        providerDb.collection('services').doc('svc_forged_past').set({
          ...baseService,
          createdAt: forgedPast,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        providerDb.collection('services').doc('svc_forged_future').set({
          ...baseService,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: forgedFuture,
        })
      );

      await assertSucceeds(
        providerDb.collection('services').doc('svc_valid').set({
          ...baseService,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        providerDb.collection('services').doc('svc_valid').update({
          availability: 'Tous les jours',
          updatedAt: forgedPast,
        })
      );

      // Security invariant (firestore.rules:486 & 492): createdAt is immutable after creation;
      // using a distinct deterministic timestamp guarantees diff(existing()).affectedKeys() flags createdAt.
      await assertFails(
        providerDb.collection('services').doc('svc_valid').update({
          createdAt: forgedPast,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });
  });

  describe('Phase A, C & D Regression Tests (Eligibility, Suspension, Fraud & CV Path Isolation)', () => {
    it('Phase A: blocks unauthenticated, missing-profile (first-time OAuth), and unconfirmed users while allowing eligible users and public browsing', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'employer_uid', {
          displayName: 'Atlas Employer',
          isAdultConfirmed: true,
          accountStatus: 'active',
        });
        await seedUserDoc(db, 'unconfirmed_uid', {
          displayName: 'Unconfirmed User',
          isAdultConfirmed: false,
        });
        await seedUserDoc(db, 'eligible_uid', {
          displayName: 'Eligible Adult User',
          isAdultConfirmed: true,
          accountStatus: 'active',
        });
        await db.collection('jobs').doc('public_job').set({
          employerId: 'employer_uid',
          companyName: 'Atlas Tech',
          title: 'Public Active Job',
          description: 'Publicly visible engineering role in Algiers for testing.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const missingProfileDb = testEnv
        .authenticatedContext('oauth_new_uid', {
          email: 'oauth_new@example.dz',
          email_verified: true,
        })
        .firestore();
      const unconfirmedDb = testEnv
        .authenticatedContext('unconfirmed_uid', {
          email: 'unconfirmed@example.dz',
          email_verified: true,
        })
        .firestore();
      const eligibleDb = testEnv
        .authenticatedContext('eligible_uid', {
          email: 'eligible@example.dz',
          email_verified: true,
        })
        .firestore();

      // Safe public browsing remains open to unauthenticated visitors
      await assertSucceeds(unauthDb.collection('jobs').doc('public_job').get());

      // Unauthenticated user cannot write
      await assertFails(
        unauthDb.collection('profiles').doc('oauth_new_uid').set({
          uid: 'oauth_new_uid',
          skills: [],
          experienceYears: 0,
          availability: 'immediate',
          visibility: 'public',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Server-only deletion state & lock collections remain strictly locked against all client access
      await assertFails(unauthDb.collection('accountDeletionJobs').doc('del_probe').get());
      await assertFails(eligibleDb.collection('accountDeletionJobs').doc('del_eligible').get());
      await assertFails(
        eligibleDb.collection('accountDeletionJobs').doc('del_eligible').set({
          deletionId: 'del_eligible',
          uid: 'eligible_uid',
          stage: 'completed',
        })
      );
      await assertFails(eligibleDb.collection('accountDeletionLocks').doc('eligible_uid').get());
      await assertFails(
        eligibleDb.collection('accountDeletionLocks').doc('eligible_uid').set({
          uid: 'eligible_uid',
          lockToken: 'spoof',
        })
      );

      // Missing-profile Google OAuth first-time user prior to adult confirmation is blocked from marketplace ops
      await assertFails(
        missingProfileDb.collection('jobs').doc('job_no_profile').set({
          employerId: 'oauth_new_uid',
          companyName: 'New Co',
          title: 'Unconfirmed Job',
          description: 'Should fail without user eligibility doc created first.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        missingProfileDb.collection('applications').doc('public_job_oauth_new_uid').set({
          jobId: 'public_job',
          jobTitle: 'Public Active Job',
          employerId: 'employer_uid',
          applicantId: 'oauth_new_uid',
          applicantName: 'New OAuth',
          coverLetter: 'Attempted application before confirming adult eligibility.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Cannot create user doc with isAdultConfirmed: false or accountStatus: suspended
      await assertFails(
        missingProfileDb.collection('users').doc('oauth_new_uid').set({
          uid: 'oauth_new_uid',
          displayName: 'OAuth User',
          capabilities: ['job_seeker'],
          wilayaCode: '16',
          visibility: 'public',
          accountStatus: 'active',
          isAdultConfirmed: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Unconfirmed user cannot perform marketplace operations or self-upgrade isAdultConfirmed
      await assertFails(
        unconfirmedDb.collection('users').doc('unconfirmed_uid').update({
          isAdultConfirmed: true,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        unconfirmedDb.collection('services').doc('svc_unconfirmed').set({
          providerId: 'unconfirmed_uid',
          providerName: 'Unconfirmed',
          title: 'Electrical Service',
          description: 'Should fail when isAdultConfirmed is false in user document.',
          category: 'electrical',
          pricingModel: 'quote',
          wilayaCode: '16',
          availability: 'All week',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Eligible user cannot change protected accountStatus or isAdultConfirmed via profile update
      await assertFails(
        eligibleDb.collection('users').doc('eligible_uid').update({
          accountStatus: 'suspended',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        eligibleDb.collection('users').doc('eligible_uid').update({
          isAdultConfirmed: false,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Eligible user succeeds in onboarding a new verified adult user doc and applying to public_job
      await assertSucceeds(
        missingProfileDb.collection('users').doc('oauth_new_uid').set({
          uid: 'oauth_new_uid',
          displayName: 'OAuth Adult',
          capabilities: ['job_seeker'],
          wilayaCode: '16',
          visibility: 'public',
          accountStatus: 'active',
          isAdultConfirmed: true,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        eligibleDb.collection('applications').doc('public_job_eligible_uid').set({
          jobId: 'public_job',
          jobTitle: 'Public Active Job',
          employerId: 'employer_uid',
          applicantId: 'eligible_uid',
          applicantName: 'Eligible Adult User',
          coverLetter: 'Confirmed adult candidate applying to an open active role.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('Phase C: enforces suspended account blocks across all protected writes while preserving public reads and admin moderation', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'suspended_uid', {
          displayName: 'Suspended User',
          accountStatus: 'suspended',
          isAdultConfirmed: true,
        });
        await seedUserDoc(db, 'active_uid', {
          displayName: 'Active User',
          accountStatus: 'active',
          isAdultConfirmed: true,
        });
        await db.collection('jobs').doc('job_s1').set({
          employerId: 'suspended_uid',
          companyName: 'Old Co',
          title: 'Existing Active Job',
          description: 'Already published job before suspension occurred.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('jobs').doc('job_a1').set({
          employerId: 'active_uid',
          companyName: 'Active Co',
          title: 'Open Job for Application Test',
          description: 'Valid open job used to verify suspended user cannot apply.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('services').doc('svc_active').set({
          providerId: 'active_uid',
          providerName: 'Active User',
          title: 'Valid Electrical Service',
          description: 'Active service used to test suspended user serviceRequest blocking.',
          category: 'electrical',
          pricingModel: 'quote',
          wilayaCode: '16',
          availability: 'All week',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('conversations').doc('conv_sa').set({
          participantIds: ['active_uid', 'suspended_uid'],
          participantNames: ['Active User', 'Suspended User'],
          contextType: 'direct',
          lastMessage: 'Hello',
          unreadBy: [],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const suspendedDb = testEnv
        .authenticatedContext('suspended_uid', {
          email: 'suspended@example.dz',
          email_verified: true,
        })
        .firestore();

      // Suspended user is blocked across jobs, services, applications, requests, messages, favorites, reports, notifications
      await assertFails(
        suspendedDb.collection('jobs').doc('job_s2').set({
          employerId: 'suspended_uid',
          companyName: 'Blocked Co',
          title: 'Blocked Job',
          description: 'Suspended accounts must not create new jobs.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('jobs').doc('job_s1').update({
          status: 'closed',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('services').doc('svc_s1').set({
          providerId: 'suspended_uid',
          providerName: 'Suspended User',
          title: 'Blocked Service',
          description: 'Suspended accounts must not publish new service listings.',
          category: 'electrical',
          pricingModel: 'quote',
          wilayaCode: '16',
          availability: 'All week',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('applications').doc('job_a1_suspended_uid').set({
          jobId: 'job_a1',
          jobTitle: 'Open Job for Application Test',
          employerId: 'active_uid',
          applicantId: 'suspended_uid',
          applicantName: 'Suspended User',
          coverLetter: 'Attempted job application by suspended user.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('serviceRequests').doc('sreq_s1').set({
          serviceId: 'svc_active',
          serviceTitle: 'Service',
          providerId: 'active_uid',
          customerId: 'suspended_uid',
          customerName: 'Suspended User',
          wilayaCode: '16',
          details: 'Attempted service request while suspended.',
          status: 'pending',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('conversations').doc('conv_sa').collection('messages').doc('msg_s1').set({
          senderId: 'suspended_uid',
          senderName: 'Suspended User',
          body: 'Blocked message while suspended.',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('favorites').doc('suspended_uid_job_job_a1').set({
          userId: 'suspended_uid',
          targetType: 'job',
          targetId: 'job_a1',
          targetTitle: 'Open Job',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('reports').doc('rep_s1').set({
          reporterId: 'suspended_uid',
          targetType: 'job',
          targetId: 'job_a1',
          reason: 'fraud',
          details: 'Attempted report while suspended.',
          status: 'open',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      await assertFails(
        suspendedDb.collection('conversations').doc('conv_new_s').set({
          participantIds: ['active_uid', 'suspended_uid'],
          participantNames: ['Active User', 'Suspended User'],
          contextType: 'direct',
          lastMessage: '',
          unreadBy: [],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('notifications').doc('ntf_s1').set({
          recipientId: 'active_uid',
          senderId: 'suspended_uid',
          type: 'message',
          titleAr: 'اختبار',
          titleFr: 'Test',
          bodyAr: 'محتوى محظور',
          bodyFr: 'Contenu bloqué',
          read: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('profiles').doc('suspended_uid').set({
          uid: 'suspended_uid',
          skills: ['TypeScript'],
          experienceYears: 2,
          availability: 'immediate',
          visibility: 'public',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        suspendedDb.collection('users').doc('suspended_uid').update({
          displayName: 'Updated Suspended',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Suspended user still cannot self-reactivate
      await assertFails(
        suspendedDb.collection('users').doc('suspended_uid').update({
          accountStatus: 'active',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Public reads remain available
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertSucceeds(unauthDb.collection('jobs').doc('job_a1').get());

      // Admin can still moderate and reinstate
      const adminDb = testEnv
        .authenticatedContext('boot_admin', {
          email: BOOTSTRAPPED_ADMIN_EMAIL,
          email_verified: true,
        })
        .firestore();
      await assertSucceeds(
        adminDb.collection('users').doc('suspended_uid').update({
          accountStatus: 'active',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('Phase D: enforces Firestore fraud-pattern checks on jobs/services, salary range checks, and strict CV path format', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await seedUserDoc(ctx.firestore(), 'eligible_uid', { displayName: 'Eligible User' });
      });

      const eligibleDb = testEnv
        .authenticatedContext('eligible_uid', {
          email: 'eligible@example.dz',
          email_verified: true,
        })
        .firestore();

      // Fraud pattern blocked on job
      await assertFails(
        eligibleDb.collection('jobs').doc('job_fraud').set({
          employerId: 'eligible_uid',
          companyName: 'Scam Co',
          title: 'عمل من المنزل',
          description: 'ارسل رسوم تسجيل مسبقة عبر Western Union للبدء فوراً.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['Typing'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Invalid salary range (salaryMaxDzd < salaryMinDzd) blocked on job
      await assertFails(
        eligibleDb.collection('jobs').doc('job_bad_salary').set({
          employerId: 'eligible_uid',
          companyName: 'Real Co',
          title: 'Engineer Role',
          description: 'Legitimate software engineering role in Algiers.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          salaryMinDzd: 120000,
          salaryMaxDzd: 80000,
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Fraud pattern blocked on service too
      await assertFails(
        eligibleDb.collection('services').doc('svc_fraud').set({
          providerId: 'eligible_uid',
          providerName: 'Scam Provider',
          title: 'Service rapide',
          description: 'Paiement à l\'avance obligatoire avant visite technique.',
          category: 'electrical',
          pricingModel: 'quote',
          wilayaCode: '16',
          availability: 'Every day',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Private user info rejects cross-user cvStoragePath and accepts owner-scoped path + sha256
      await assertFails(
        eligibleDb.collection('users').doc('eligible_uid').collection('private').doc('info').set({
          uid: 'eligible_uid',
          email: 'eligible@example.dz',
          cvFileName: 'cv.pdf',
          cvStoragePath: 'cvs/other_user/stolen.pdf',
          cvSha256: 'a'.repeat(64),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        eligibleDb.collection('users').doc('eligible_uid').collection('private').doc('info').set({
          uid: 'eligible_uid',
          email: 'eligible@example.dz',
          cvFileName: 'cv.pdf',
          cvStoragePath: 'cvs/eligible_uid/1700000_cv.pdf',
          cvSha256: 'a'.repeat(64),
          cvUrl: '',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
    });

    it('Phase E: restricts notifications to linked contexts, enforces 5M DZD limit, and allows owner self-deletion', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'owner_uid', { displayName: 'Owner Account' });
        await seedUserDoc(db, 'other_uid', { displayName: 'Other User' });
        await seedUserDoc(db, 'stranger_uid', { displayName: 'Stranger User' });
        await db.collection('users').doc('owner_uid').collection('private').doc('info').set({
          uid: 'owner_uid',
          email: 'owner@example.dz',
          phone: '0550112233',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('profiles').doc('owner_uid').set({
          uid: 'owner_uid',
          skills: ['React'],
          experienceYears: 3,
          availability: 'immediate',
          visibility: 'public',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('jobs').doc('job_owner_1').set({
          employerId: 'owner_uid',
          companyName: 'Owner Co',
          title: 'Owner Software Role',
          description: 'Legitimate job posting by owner account for Phase E test.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('applications').doc('job_owner_1_other_uid').set({
          jobId: 'job_owner_1',
          jobTitle: 'Owner Software Role',
          employerId: 'owner_uid',
          applicantId: 'other_uid',
          applicantName: 'Other User',
          coverLetter: 'Valid application connecting other_uid and owner_uid.',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('conversations').doc('conv_owner_other').set({
          participantIds: ['other_uid', 'owner_uid'],
          participantNames: ['Other User', 'Owner Account'],
          contextType: 'direct',
          lastMessage: 'Bonjour',
          unreadBy: [],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const ownerDb = testEnv
        .authenticatedContext('owner_uid', { email: 'owner@example.dz', email_verified: true })
        .firestore();
      const otherDb = testEnv
        .authenticatedContext('other_uid', { email: 'other@example.dz', email_verified: true })
        .firestore();
      const strangerDb = testEnv
        .authenticatedContext('stranger_uid', { email: 'stranger@example.dz', email_verified: true })
        .firestore();

      // Unrelated stranger cannot spam notifications or spoof system type
      await assertFails(
        strangerDb.collection('notifications').doc('ntf_spam').set({
          recipientId: 'owner_uid',
          senderId: 'stranger_uid',
          type: 'application',
          contextId: 'job_owner_1_other_uid',
          titleAr: 'Spam',
          titleFr: 'Spam',
          bodyAr: 'Spam',
          bodyFr: 'Spam',
          read: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        otherDb.collection('notifications').doc('ntf_sys_spoof').set({
          recipientId: 'owner_uid',
          senderId: 'other_uid',
          type: 'system',
          contextId: 'job_owner_1_other_uid',
          titleAr: 'System',
          titleFr: 'System',
          bodyAr: 'System',
          bodyFr: 'System',
          read: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Linked applicant and conversation participant succeed with matching contextId
      await assertSucceeds(
        otherDb.collection('notifications').doc('ntf_valid_app').set({
          recipientId: 'owner_uid',
          senderId: 'other_uid',
          type: 'application',
          contextId: 'job_owner_1_other_uid',
          titleAr: 'طلب توظيف',
          titleFr: 'Candidature',
          bodyAr: 'تم التقديم',
          bodyFr: 'Candidature envoyée',
          read: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        otherDb.collection('notifications').doc('ntf_valid_msg').set({
          recipientId: 'owner_uid',
          senderId: 'other_uid',
          type: 'message',
          contextId: 'conv_owner_other',
          titleAr: 'رسالة جديدة',
          titleFr: 'Nouveau message',
          bodyAr: 'مرحبا',
          bodyFr: 'Bonjour',
          read: false,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Enforce 5,000,000 DZD unified ceiling
      await assertFails(
        ownerDb.collection('jobs').doc('job_too_high_salary').set({
          employerId: 'owner_uid',
          companyName: 'Owner Co',
          title: 'Unrealistic Salary Job',
          description: 'Salary over 5M DZD must be rejected by Firestore rules.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['React'],
          wilayaCode: '16',
          salaryMinDzd: 6000000,
          salaryMaxDzd: 7000000,
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Cross-user account deletion stays denied
      await assertFails(strangerDb.collection('users').doc('owner_uid').delete());
      await assertFails(strangerDb.collection('users').doc('owner_uid').collection('private').doc('info').delete());

      // Owner self-service account deletion succeeds cleanly
      await assertSucceeds(ownerDb.collection('notifications').doc('ntf_valid_app').delete());
      await assertSucceeds(ownerDb.collection('jobs').doc('job_owner_1').delete());
      await assertSucceeds(ownerDb.collection('profiles').doc('owner_uid').delete());
      await assertSucceeds(ownerDb.collection('users').doc('owner_uid').collection('private').doc('info').delete());
      await assertSucceeds(ownerDb.collection('users').doc('owner_uid').delete());
    });

    it('Phase F: allows owner self-anonymization of shared PII on account closure while blocking outsiders and field tampering', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'alice_uid', { displayName: 'Alice Benali' });
        await seedUserDoc(db, 'bob_uid', { displayName: 'Bob Employer' });
        await seedUserDoc(db, 'outsider_uid', { displayName: 'Outsider' });

        await db.collection('jobs').doc('job_bob').set({
          employerId: 'bob_uid',
          companyName: 'Bob Tech',
          title: 'Backend Engineer',
          description: 'Node and Firebase engineer position in Algiers.',
          professionCategory: 'tech_it',
          employmentType: 'permanent',
          requiredSkills: ['TypeScript'],
          wilayaCode: '16',
          status: 'open',
          moderationStatus: 'active',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });

        await db.collection('applications').doc('job_bob_alice_uid').set({
          jobId: 'job_bob',
          jobTitle: 'Backend Engineer',
          employerId: 'bob_uid',
          applicantId: 'alice_uid',
          applicantName: 'Alice Benali',
          coverLetter: 'Please call me at 0555001122 regarding this position.',
          cvSummary: 'Alice CV summary',
          status: 'submitted',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });

        await db.collection('serviceRequests').doc('req_alice').set({
          serviceId: 'svc_bob',
          serviceTitle: 'Home Networking',
          providerId: 'bob_uid',
          customerId: 'alice_uid',
          customerName: 'Alice Benali',
          wilayaCode: '16',
          commune: 'Hydra',
          details: 'Install fiber router and cabling in apartment.',
          status: 'completed',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });

        await db.collection('reviews').doc('req_alice_alice_uid').set({
          serviceId: 'svc_bob',
          serviceRequestId: 'req_alice',
          providerId: 'bob_uid',
          authorId: 'alice_uid',
          authorName: 'Alice Benali',
          rating: 5,
          comment: 'Clean and reliable installation.',
          moderationStatus: 'visible',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        });

        await db.collection('conversations').doc('conv_alice_bob').set({
          participantIds: ['alice_uid', 'bob_uid'],
          participantNames: ['Alice Benali', 'Bob Employer'],
          contextType: 'direct',
          lastMessage: 'Merci',
          unreadBy: ['alice_uid', 'bob_uid'],
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });

        await db.collection('conversations').doc('conv_alice_bob').collection('messages').doc('msg_alice_1').set({
          senderId: 'alice_uid',
          senderName: 'Alice Benali',
          body: 'Voici mon adresse email privee.',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const aliceDb = testEnv
        .authenticatedContext('alice_uid', { email: 'alice@example.dz', email_verified: true })
        .firestore();
      const outsiderDb = testEnv
        .authenticatedContext('outsider_uid', { email: 'outsider@example.dz', email_verified: true })
        .firestore();

      const REDACTED = 'حساب محذوف / Compte supprimé';
      const REDACTED_LETTER = '[تم حذف المحتوى بعد إغلاق الحساب / Contenu supprimé]';
      const REDACTED_REVIEW = 'مستخدم محذوف / Utilisateur supprimé';

      // Outsiders cannot anonymize Alice's shared documents
      await assertFails(
        outsiderDb.collection('applications').doc('job_bob_alice_uid').update({
          applicantName: REDACTED,
          coverLetter: REDACTED_LETTER,
          cvSummary: '',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        outsiderDb.collection('reviews').doc('req_alice_alice_uid').update({
          authorName: REDACTED_REVIEW,
        })
      );

      // Applicant cannot abuse self-anonymization to change application status or fake arbitrary text
      await assertFails(
        aliceDb.collection('applications').doc('job_bob_alice_uid').update({
          applicantName: REDACTED,
          coverLetter: REDACTED_LETTER,
          cvSummary: '',
          status: 'accepted',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );

      // Participant cannot overwrite the partner's name or review rating/comment
      await assertFails(
        aliceDb.collection('conversations').doc('conv_alice_bob').update({
          participantNames: [REDACTED, 'Hacked Partner'],
          unreadBy: ['bob_uid'],
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(
        aliceDb.collection('reviews').doc('req_alice_alice_uid').update({
          authorName: REDACTED_REVIEW,
          rating: 1,
        })
      );

      // Legitimate self-anonymization succeeds across all 5 shared collections
      await assertSucceeds(
        aliceDb.collection('applications').doc('job_bob_alice_uid').update({
          applicantName: REDACTED,
          coverLetter: REDACTED_LETTER,
          cvSummary: '',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        aliceDb.collection('serviceRequests').doc('req_alice').update({
          customerName: REDACTED,
          commune: '',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        aliceDb.collection('reviews').doc('req_alice_alice_uid').update({
          authorName: REDACTED_REVIEW,
        })
      );
      await assertSucceeds(
        aliceDb.collection('conversations').doc('conv_alice_bob').update({
          participantNames: [REDACTED, 'Bob Employer'],
          unreadBy: ['bob_uid'],
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(
        aliceDb.collection('conversations').doc('conv_alice_bob').collection('messages').doc('msg_alice_1').update({
          senderName: REDACTED,
        })
      );
    });
  });

  describe('Phase G: Server-only collections, auditLogs immutability & reports RBAC', () => {
    it('Phase G: locks down accountDeletionJobs, accountDeletionLocks, auditLogs immutability, and blocks non-admin report tampering', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await seedUserDoc(db, 'reporter_uid', { displayName: 'Reporter Karim' });
        await seedUserDoc(db, 'other_user_uid', { displayName: 'Other User' });
        await db.collection('accountDeletionJobs').doc('job_locked_1').set({
          deletionId: 'job_locked_1',
          uid: 'reporter_uid',
          stage: 'completed',
        });
        await db.collection('webPushSubscriptions').doc('reporter_uid').collection('subscriptions').doc('websub_locked_1').set({
          endpoint: 'https://web.push.apple.com/example',
          p256dh: 'test-public-key',
          auth: 'test-auth-secret',
        });
        await db.collection('pushDispatches').doc('dispatch_locked_1').set({
          senderId: 'reporter_uid',
          recipientId: 'other_user_uid',
          state: 'completed',
          sent: 1,
          failed: 0,
        });
        await db.collection('accountDeletionLocks').doc('reporter_uid').set({
          uid: 'reporter_uid',
          ownerToken: 'srv_lock',
        });
        await db.collection('reports').doc('rep_other_1').set({
          reporterId: 'other_user_uid',
          targetType: 'job',
          targetId: 'job_123',
          reason: 'fraud',
          details: 'Requested advance payment via CCP before interview.',
          status: 'open',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        await db.collection('auditLogs').doc('audit_immutable_1').set({
          adminId: 'boot_admin_uid',
          adminEmail: BOOTSTRAPPED_ADMIN_EMAIL,
          action: 'hide_job',
          targetType: 'job',
          targetId: 'job_123',
          reason: 'Verified scam listing',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
      });

      const reporterDb = testEnv
        .authenticatedContext('reporter_uid', { email: 'reporter@example.dz', email_verified: true })
        .firestore();
      const adminDb = testEnv
        .authenticatedContext('boot_admin_uid', { email: BOOTSTRAPPED_ADMIN_EMAIL, email_verified: true })
        .firestore();

      // Even authenticated owner OR bootstrapped admin cannot read/write server-only deletion state/locks
      await assertFails(reporterDb.collection('accountDeletionJobs').doc('job_locked_1').get());
      await assertFails(
        reporterDb.collection('accountDeletionJobs').doc('spoof_job').set({
          deletionId: 'spoof_job',
          uid: 'reporter_uid',
          stage: 'completed',
        })
      );
      await assertFails(adminDb.collection('accountDeletionJobs').doc('job_locked_1').get());
      await assertFails(adminDb.collection('accountDeletionJobs').doc('job_locked_1').delete());
      await assertFails(reporterDb.collection('accountDeletionLocks').doc('reporter_uid').get());
      await assertFails(adminDb.collection('accountDeletionLocks').doc('reporter_uid').delete());
      // Web Push endpoint/key material is server-only, even to owners and admins.
      await assertFails(reporterDb.collection('webPushSubscriptions').doc('reporter_uid').collection('subscriptions').doc('websub_locked_1').get());
      await assertFails(reporterDb.collection('webPushSubscriptions').doc('reporter_uid').collection('subscriptions').doc('spoof_websub').set({ endpoint: 'https://web.push.apple.com/attacker' }));
      await assertFails(adminDb.collection('webPushSubscriptions').doc('reporter_uid').collection('subscriptions').doc('websub_locked_1').get());
      await assertFails(adminDb.collection('webPushSubscriptions').doc('reporter_uid').collection('subscriptions').doc('websub_locked_1').delete());
      // Push dispatch state is private even to authenticated users and the bootstrapped admin.
      await assertFails(reporterDb.collection('pushDispatches').doc('dispatch_locked_1').get());
      await assertFails(reporterDb.collection('pushDispatches').doc('spoof_dispatch').set({
        senderId: 'reporter_uid',
        recipientId: 'other_user_uid',
        state: 'completed',
      }));
      await assertFails(adminDb.collection('pushDispatches').doc('dispatch_locked_1').get());
      await assertFails(adminDb.collection('pushDispatches').doc('dispatch_locked_1').delete());


      // Reporter can create & read own report, but cannot read another user's report, update status, or delete any report
      await assertSucceeds(
        reporterDb.collection('reports').doc('rep_own_1').set({
          reporterId: 'reporter_uid',
          targetType: 'service',
          targetId: 'svc_99',
          reason: 'misleading',
          details: 'Advertised price does not match requested service quote.',
          status: 'open',
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(reporterDb.collection('reports').doc('rep_own_1').get());
      await assertFails(reporterDb.collection('reports').doc('rep_other_1').get());
      await assertFails(
        reporterDb.collection('reports').doc('rep_own_1').update({
          status: 'resolved',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertFails(reporterDb.collection('reports').doc('rep_own_1').delete());

      // Admin can resolve & delete reports, but cannot mutate or delete immutable auditLogs
      await assertSucceeds(
        adminDb.collection('reports').doc('rep_own_1').update({
          status: 'resolved',
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        })
      );
      await assertSucceeds(adminDb.collection('reports').doc('rep_own_1').delete());
      await assertFails(
        adminDb.collection('auditLogs').doc('audit_immutable_1').update({
          reason: 'Tampered audit reason',
        })
      );
      await assertFails(adminDb.collection('auditLogs').doc('audit_immutable_1').delete());
    });
  });
});

