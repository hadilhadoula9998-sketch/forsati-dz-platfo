/**
 * Security rules specification test cases for FORSATI DZ (Dirty Dozen Adversarial Suite).
 * Compatible with @firebase/rules-unit-testing when run against Firebase Local Emulator Suite.
 */
export interface RuleTestCase {
  id: string;
  title: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOWED';
  rationale: string;
}

export const DIRTY_DOZEN_TESTS: RuleTestCase[] = [
  {
    id: 'DD-01',
    title: 'Privilege Escalation via /admins self-write',
    collectionPath: '/admins/attacker_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'Non-admin authenticated user cannot write to /admins.',
  },
  {
    id: 'DD-02',
    title: 'Privilege Escalation via user capabilities',
    collectionPath: '/users/attacker_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'capabilities.hasOnly restricts roles to non-admin professional capabilities.',
  },
  {
    id: 'DD-03',
    title: 'Cross-User PII Isolation Read',
    collectionPath: '/users/victim_uid/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    rationale: 'PII subcollection strictly checks isOwner(userId) || isAdmin().',
  },
  {
    id: 'DD-04',
    title: 'Email Spoof with email_verified = false',
    collectionPath: '/auditLogs/log_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'isAdmin() requires request.auth.token.email_verified == true.',
  },
  {
    id: 'DD-05',
    title: 'Shadow Field Injection on Job Update',
    collectionPath: '/jobs/job_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'affectedKeys().hasOnly excludes featuredTier and moderationStatus.',
  },
  {
    id: 'DD-06',
    title: 'Employer Identity Spoofing on Job Creation',
    collectionPath: '/jobs/job_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'incoming().employerId == request.auth.uid enforced on create.',
  },
  {
    id: 'DD-07',
    title: 'Applicant Self-Approving Application',
    collectionPath: '/applications/job_1_applicant',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only employerId (or admin) can update application status.',
  },
  {
    id: 'DD-08',
    title: 'Orphaned Application to Missing Job',
    collectionPath: '/applications/nonexistent_applicant',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'exists() and get() verify parent job exists, is open, and active.',
  },
  {
    id: 'DD-09',
    title: 'Unverified Review without Completed Service Request',
    collectionPath: '/reviews/req_pending_user',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'get() verifies referenced serviceRequest has status == completed.',
  },
  {
    id: 'DD-10',
    title: 'Unauthorized Conversation Message List',
    collectionPath: '/conversations/conv_ab/messages',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    rationale: 'Master Gate checks request.auth.uid in parent conversation participantIds.',
  },
  {
    id: 'DD-11',
    title: 'Terminal State Reversal on Completed Service Request',
    collectionPath: '/serviceRequests/req_completed',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    rationale: 'Updates blocked once status reaches completed or cancelled.',
  },
  {
    id: 'DD-12',
    title: 'Client Timestamp Forgery',
    collectionPath: '/services/svc_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    rationale: 'createdAt and updatedAt must strictly equal request.time.',
  },
];
