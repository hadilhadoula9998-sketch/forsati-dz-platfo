# FORSATI DZ Security Specification

## 1. Data Invariants
1. No user can grant themselves `admin` privileges via `/users/{userId}` or `/admins/{adminId}`. Only the bootstrapped admin (`hadilhadoula9998@gmail.com` with verified email) or an existing admin in `/admins` can manage admin records.
2. PII (`email`, `phone`, `address`, `cvUrl`) is strictly isolated in `/users/{userId}/private/info` and readable/writable only by the owner (`request.auth.uid == userId`) or an administrator.
3. Suspended users (`accountStatus == 'suspended'`) cannot publish new jobs, services, applications, or service requests.
4. Job applications use deterministic ID `{jobId}_{applicantId}`, verify the referenced `/jobs/{jobId}` exists and is open, and block employers from applying to their own job or spoofing `applicantId`.
5. Only the job's `employerId` (or admin) can transition `applications/{applicationId}.status`; applicants cannot approve their own applications.
6. Verified reviews require `exists(/serviceRequests/{serviceRequestId})` with `status == 'completed'` and `authorId == customerId` and `serviceId` matching.
7. Conversations and their `/messages` subcollection are strictly isolated to the 2 authorized `participantIds` via Master Gate `get()`.
8. Every `allow list` rule enforces `resource.data` filtering or bounded parent ownership—never blanket `isSignedIn()`.
9. Every `create` and `update` enforces strict `hasAll` / `hasOnly`, `affectedKeys().hasOnly(...)`, `isValidId()`, type/length checks, and `request.time` server timestamp integrity.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Privilege Escalation**: Non-admin user creates `/admins/{uid}` or sets `capabilities: ['admin']` in `/users/{uid}`.
2. **PII Scraping**: User B reads `/users/{userA}/private/info`.
3. **Email Spoof Admin**: Unverified email token (`email_verified: false`) claiming admin email attempts admin write.
4. **Shadow Field Injection**: User updates `/jobs/{jobId}` injecting `moderationStatus: 'active'` or `featuredTier: 'featured'` via shadow field.
5. **Identity Spoofing**: User B creates `/jobs/{jobId}` with `employerId: userA`.
6. **Duplicate / Self-Approved Application**: Applicant updates `applications/{id}` setting `status: 'accepted'`.
7. **Orphaned Application**: User creates `/applications/fake_uid` pointing to non-existent `jobId`.
8. **Fake Review Injection**: User creates `/reviews/{id}` without a `completed` `/serviceRequests/{requestId}`.
9. **Conversation Eavesdropping**: User C reads or lists `/conversations/{convId}/messages` when not in `participantIds`.
10. **Terminal State Bypass**: Customer updates a `completed` serviceRequest back to `pending`.
11. **Denial-of-Wallet String Poisoning**: Attacker writes a 50KB string to `title` or a 500-char document ID.
12. **Client Timestamp Tampering**: Attacker sends a forged past/future `createdAt` instead of `request.time`.
