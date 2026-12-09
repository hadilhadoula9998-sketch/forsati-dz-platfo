import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getBlob, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage, OperationType, handleFirestoreError } from './firebase';
import { CVValidationError, validateCVFile, type CVValidationErrorCode } from './fileValidation';
import type { FraudCheckResult } from './matching';
import type {
  ApplicationStatus,
  AuditLogDoc,
  CapabilityRole,
  CompanyDoc,
  ConversationDoc,
  EmploymentType,
  FavoriteDoc,
  JobApplicationDoc,
  JobDoc,
  MessageDoc,
  NotificationDoc,
  PricingModel,
  PrivateUserInfoDoc,
  ProfessionalProfileDoc,
  PublicUserDoc,
  ReportDoc,
  ReviewDoc,
  ServiceCategory,
  ServiceDoc,
  ServiceRequestDoc,
  ServiceRequestStatus,
} from '../types/marketplace';

function sortByTimestampDesc<T extends { createdAt?: { toMillis?: () => number } | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const am = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
    const bm = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
    return bm - am;
  });
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export async function checkIsAdmin(uid: string, email: string | null | undefined, emailVerified: boolean): Promise<boolean> {
  if (!uid) return false;
  if (emailVerified && email === 'hadilhadoula9998@gmail.com') return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchUserBundle(uid: string): Promise<{
  publicUser: PublicUserDoc | null;
  privateInfo: PrivateUserInfoDoc | null;
  profile: ProfessionalProfileDoc | null;
}> {
  try {
    const [pubSnap, privSnap, profSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'users', uid, 'private', 'info')),
      getDoc(doc(db, 'profiles', uid)),
    ]);
    return {
      publicUser: pubSnap.exists() ? (pubSnap.data() as PublicUserDoc) : null,
      privateInfo: privSnap.exists() ? (privSnap.data() as PrivateUserInfoDoc) : null,
      profile: profSnap.exists() ? (profSnap.data() as ProfessionalProfileDoc) : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function ensureUserInitialized(params: {
  uid: string;
  email: string;
  displayName: string;
  isAdultConfirmed: boolean;
  capabilities?: CapabilityRole[];
  wilayaCode?: string;
}): Promise<void> {
  if (params.isAdultConfirmed !== true) {
    throw new Error('ADULT_ELIGIBILITY_REQUIRED');
  }

  const userRef = doc(db, 'users', params.uid);
  const privRef = doc(db, 'users', params.uid, 'private', 'info');
  const profRef = doc(db, 'profiles', params.uid);

  try {
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      const safeName = (params.displayName || 'مستخدم فرصتي').trim().slice(0, 80) || 'مستخدم فرصتي';
      const caps: CapabilityRole[] =
        params.capabilities && params.capabilities.length > 0
          ? params.capabilities.slice(0, 5)
          : ['job_seeker', 'customer'];
      await setDoc(userRef, {
        uid: params.uid,
        displayName: safeName.length >= 2 ? safeName : `${safeName}_dz`,
        capabilities: caps,
        wilayaCode: params.wilayaCode || '16',
        commune: '',
        headline: '',
        bio: '',
        visibility: 'public',
        accountStatus: 'active',
        isAdultConfirmed: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existing.data()?.isAdultConfirmed !== true) {
      throw new Error('ADULT_ELIGIBILITY_REQUIRED');
    }

    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid: params.uid,
        email: params.email.slice(0, 200),
        phone: '',
        address: '',
        cvFileName: '',
        cvStoragePath: '',
        cvSha256: '',
        cvUrl: '',
        updatedAt: serverTimestamp(),
      });
    }

    const profSnap = await getDoc(profRef);
    if (!profSnap.exists()) {
      await setDoc(profRef, {
        uid: params.uid,
        skills: [],
        qualifications: '',
        experienceYears: 0,
        experiences: [],
        education: [],
        certificates: [],
        portfolioItems: [],
        preferredTypes: ['permanent'],
        preferredWilayas: [params.wilayaCode || '16'],
        availability: 'immediate',
        visibility: 'public',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'ADULT_ELIGIBILITY_REQUIRED') {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function updateUserAccount(
  uid: string,
  publicUpdate: {
    displayName: string;
    capabilities: CapabilityRole[];
    wilayaCode: string;
    commune: string;
    headline: string;
    bio: string;
    visibility: 'public' | 'members' | 'private';
  },
  privateUpdate: {
    email: string;
    phone: string;
    address: string;
    cvFileName: string;
    cvStoragePath?: string;
    cvSha256?: string;
    cvUrl?: string;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: publicUpdate.displayName.trim().slice(0, 80),
      capabilities: publicUpdate.capabilities.slice(0, 5),
      wilayaCode: publicUpdate.wilayaCode.slice(0, 2),
      commune: publicUpdate.commune.trim().slice(0, 80),
      headline: publicUpdate.headline.trim().slice(0, 140),
      bio: publicUpdate.bio.trim().slice(0, 1000),
      visibility: publicUpdate.visibility,
      updatedAt: serverTimestamp(),
    });

    const privPayload: Record<string, unknown> = {
      email: privateUpdate.email.trim().slice(0, 200),
      phone: privateUpdate.phone.trim().slice(0, 30),
      address: privateUpdate.address.trim().slice(0, 200),
      cvFileName: privateUpdate.cvFileName.trim().slice(0, 160),
      cvUrl: '',
      updatedAt: serverTimestamp(),
    };
    if (typeof privateUpdate.cvStoragePath === 'string') {
      privPayload.cvStoragePath = privateUpdate.cvStoragePath.trim().slice(0, 300);
    }
    if (typeof privateUpdate.cvSha256 === 'string') {
      privPayload.cvSha256 = privateUpdate.cvSha256.trim().slice(0, 64);
    }

    await updateDoc(doc(db, 'users', uid, 'private', 'info'), privPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateProfessionalProfile(
  uid: string,
  data: Omit<ProfessionalProfileDoc, 'uid' | 'updatedAt'>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'profiles', uid), {
      skills: data.skills.map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 30),
      qualifications: (data.qualifications || '').trim().slice(0, 600),
      experienceYears: Math.max(0, Math.min(60, Number(data.experienceYears || 0))),
      experiences: (data.experiences || []).slice(0, 20),
      education: (data.education || []).slice(0, 15),
      certificates: (data.certificates || []).slice(0, 20),
      portfolioItems: (data.portfolioItems || []).slice(0, 12),
      preferredTypes: (data.preferredTypes || ['permanent']).slice(0, 4),
      preferredWilayas: (data.preferredWilayas || []).slice(0, 58),
      availability: data.availability,
      visibility: data.visibility,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `profiles/${uid}`);
  }
}

export async function uploadUserCV(
  uid: string,
  file: File
): Promise<{ fileName: string; storagePath: string; sha256: string }> {
  const clientValidated = await validateCVFile(file);
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid || !currentUser.emailVerified) {
    throw new Error('AUTH_VERIFICATION_REQUIRED');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch('/api/cv/validate', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${idToken}`,
      'x-cv-filename': encodeURIComponent(file.name),
      'x-cv-mimetype': clientValidated.mimeType,
    },
    body: file,
  });

  if (!res.ok) {
    let errorCode = '';
    try {
      const errBody = (await res.json()) as { error?: string };
      errorCode = errBody.error || '';
    } catch {
      errorCode = '';
    }
    if (
      errorCode === 'EMPTY_FILE' ||
      errorCode === 'FILE_TOO_LARGE' ||
      errorCode === 'INVALID_FILE_TYPE' ||
      errorCode === 'INVALID_FILE_SIGNATURE'
    ) {
      throw new CVValidationError(errorCode as CVValidationErrorCode);
    }
    throw new Error(errorCode || `SERVER_CV_VALIDATION_FAILED:${res.status}`);
  }

  const serverValidated = (await res.json()) as {
    valid: boolean;
    cleanName: string;
    mimeType: string;
    sha256: string;
  };
  if (!serverValidated.valid || !serverValidated.cleanName) {
    throw new CVValidationError('INVALID_FILE_SIGNATURE');
  }

  const storagePath = `cvs/${uid}/${Date.now()}_${serverValidated.cleanName}`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, file, {
    contentType: serverValidated.mimeType,
    customMetadata: {
      sha256: serverValidated.sha256,
    },
  });

  return {
    fileName: serverValidated.cleanName,
    storagePath,
    sha256: serverValidated.sha256,
  };
}

export async function downloadUserCVBlob(storagePath: string): Promise<Blob> {
  if (!storagePath || !storagePath.startsWith('cvs/')) {
    throw new Error('INVALID_CV_PATH');
  }
  return getBlob(ref(storage, storagePath));
}

export async function runServerFraudCheck(input: {
  kind: 'job' | 'service';
  title: string;
  description: string;
  existingTitles: string[];
  salaryMinDzd?: number;
  salaryMaxDzd?: number;
  priceDzd?: number;
}): Promise<FraudCheckResult> {
  const res = await fetch('/api/fraud-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error(`FRAUD_CHECK_UNAVAILABLE:${res.status}`);
  }
  return (await res.json()) as FraudCheckResult;
}

// ==================== JOBS & COMPANIES ====================
export async function listActiveJobs(): Promise<JobDoc[]> {
  try {
    const q = query(collection(db, 'jobs'), where('moderationStatus', '==', 'active'), limit(60));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobDoc, 'id'>) }));
    return sortByTimestampDesc(items);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'jobs');
  }
}

export async function listEmployerJobs(uid: string): Promise<JobDoc[]> {
  try {
    const q = query(collection(db, 'jobs'), where('employerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobDoc, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'jobs');
  }
}

export async function createJobListing(input: {
  employerId: string;
  companyId?: string;
  companyName: string;
  title: string;
  description: string;
  professionCategory: string;
  employmentType: EmploymentType;
  requiredSkills: string[];
  qualifications?: string;
  wilayaCode: string;
  commune?: string;
  salaryMinDzd?: number;
  salaryMaxDzd?: number;
  salaryNegotiable?: boolean;
  deadline?: string;
}): Promise<string> {
  const id = makeSafeId('job');
  try {
    const skills = input.requiredSkills.map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 15);
    const payload: Record<string, unknown> = {
      employerId: input.employerId,
      companyName: input.companyName.trim().slice(0, 120),
      title: input.title.trim().slice(0, 140),
      description: input.description.trim().slice(0, 4000),
      professionCategory: input.professionCategory.slice(0, 60),
      employmentType: input.employmentType,
      requiredSkills: skills.length > 0 ? skills : ['مهارات مهنية'],
      qualifications: (input.qualifications || '').trim().slice(0, 600),
      wilayaCode: input.wilayaCode.slice(0, 2),
      commune: (input.commune || '').trim().slice(0, 80),
      salaryNegotiable: Boolean(input.salaryNegotiable),
      deadline: (input.deadline || '').trim().slice(0, 30),
      featuredTier: 'standard',
      status: 'open',
      moderationStatus: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.companyId) payload.companyId = input.companyId;
    if (typeof input.salaryMinDzd === 'number' && !Number.isNaN(input.salaryMinDzd)) {
      payload.salaryMinDzd = Math.max(0, input.salaryMinDzd);
    }
    if (typeof input.salaryMaxDzd === 'number' && !Number.isNaN(input.salaryMaxDzd)) {
      payload.salaryMaxDzd = Math.max(0, input.salaryMaxDzd);
    }
    await setDoc(doc(db, 'jobs', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `jobs/${id}`);
  }
}

export async function toggleJobStatus(jobId: string, status: 'open' | 'closed'): Promise<void> {
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function createOrUpdateCompany(
  ownerId: string,
  data: {
    id?: string;
    name: string;
    sector: string;
    wilayaCode: string;
    commune?: string;
    description?: string;
    website?: string;
    size?: '1-10' | '11-50' | '51-200' | '200+';
  }
): Promise<string> {
  const id = data.id || makeSafeId('comp');
  try {
    if (data.id) {
      await updateDoc(doc(db, 'companies', id), {
        name: data.name.trim().slice(0, 120),
        sector: data.sector.trim().slice(0, 80),
        wilayaCode: data.wilayaCode.slice(0, 2),
        commune: (data.commune || '').trim().slice(0, 80),
        description: (data.description || '').trim().slice(0, 1500),
        website: (data.website || '').trim().slice(0, 200),
        size: data.size || '1-10',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'companies', id), {
        ownerId,
        name: data.name.trim().slice(0, 120),
        sector: data.sector.trim().slice(0, 80),
        wilayaCode: data.wilayaCode.slice(0, 2),
        commune: (data.commune || '').trim().slice(0, 80),
        description: (data.description || '').trim().slice(0, 1500),
        website: (data.website || '').trim().slice(0, 200),
        size: data.size || '1-10',
        moderationStatus: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `companies/${id}`);
  }
}

export async function listMyCompanies(uid: string): Promise<CompanyDoc[]> {
  try {
    const q = query(collection(db, 'companies'), where('ownerId', '==', uid), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'companies');
  }
}

// ==================== APPLICATIONS ====================
export async function submitJobApplication(input: {
  job: JobDoc;
  applicantId: string;
  applicantName: string;
  coverLetter: string;
  cvSummary?: string;
}): Promise<string> {
  const appId = `${input.job.id}_${input.applicantId}`;
  try {
    const existing = await getDoc(doc(db, 'applications', appId));
    if (existing.exists()) {
      throw new Error('DUPLICATE_APPLICATION');
    }
    await setDoc(doc(db, 'applications', appId), {
      jobId: input.job.id,
      jobTitle: input.job.title.slice(0, 140),
      employerId: input.job.employerId,
      applicantId: input.applicantId,
      applicantName: input.applicantName.trim().slice(0, 80),
      coverLetter: input.coverLetter.trim().slice(0, 2000),
      cvSummary: (input.cvSummary || '').trim().slice(0, 600),
      status: 'submitted',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await createNotification({
      recipientId: input.job.employerId,
      senderId: input.applicantId,
      type: 'application',
      titleAr: `طلب توظيف جديد: ${input.job.title}`,
      titleFr: `Nouvelle candidature : ${input.job.title}`,
      bodyAr: `تقدم ${input.applicantName} بطلب لهذه الوظيفة.`,
      bodyFr: `${input.applicantName} a postulé à cette offre.`,
      linkTab: 'dashboard',
    });
    return appId;
  } catch (error) {
    if (error instanceof Error && error.message === 'DUPLICATE_APPLICATION') throw error;
    handleFirestoreError(error, OperationType.CREATE, `applications/${appId}`);
  }
}

export async function listMyApplications(uid: string): Promise<JobApplicationDoc[]> {
  try {
    const q = query(collection(db, 'applications'), where('applicantId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobApplicationDoc, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'applications');
  }
}

export async function listEmployerApplications(uid: string): Promise<JobApplicationDoc[]> {
  try {
    const q = query(collection(db, 'applications'), where('employerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobApplicationDoc, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'applications');
  }
}

export async function updateApplicationStatus(
  application: JobApplicationDoc,
  employerId: string,
  status: ApplicationStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'applications', application.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await createNotification({
      recipientId: application.applicantId,
      senderId: employerId,
      type: 'application',
      titleAr: `تحديث حالة الطلب: ${application.jobTitle}`,
      titleFr: `Mise à jour candidature : ${application.jobTitle}`,
      bodyAr: `تم تحديث حالة طلبك إلى: ${status}`,
      bodyFr: `Le statut de votre candidature est maintenant : ${status}`,
      linkTab: 'dashboard',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `applications/${application.id}`);
  }
}

// ==================== SERVICES & REQUESTS & REVIEWS ====================
export async function listActiveServices(): Promise<ServiceDoc[]> {
  try {
    const q = query(collection(db, 'services'), where('moderationStatus', '==', 'active'), limit(60));
    const snap = await getDocs(q);
    return sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceDoc, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'services');
  }
}

export async function createServiceListing(input: {
  providerId: string;
  providerName: string;
  title: string;
  description: string;
  category: ServiceCategory;
  pricingModel: PricingModel;
  priceDzd?: number;
  wilayaCode: string;
  commune?: string;
  availability: string;
  portfolioCaptions?: string[];
}): Promise<string> {
  const id = makeSafeId('svc');
  try {
    const payload: Record<string, unknown> = {
      providerId: input.providerId,
      providerName: input.providerName.trim().slice(0, 80),
      title: input.title.trim().slice(0, 140),
      description: input.description.trim().slice(0, 3000),
      category: input.category,
      pricingModel: input.pricingModel,
      wilayaCode: input.wilayaCode.slice(0, 2),
      commune: (input.commune || '').trim().slice(0, 80),
      availability: input.availability.trim().slice(0, 160),
      portfolioCaptions: (input.portfolioCaptions || []).slice(0, 6),
      promotedTier: 'standard',
      moderationStatus: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof input.priceDzd === 'number' && !Number.isNaN(input.priceDzd)) {
      payload.priceDzd = Math.max(0, input.priceDzd);
    }
    await setDoc(doc(db, 'services', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `services/${id}`);
  }
}

export async function createServiceRequest(input: {
  service: ServiceDoc;
  customerId: string;
  customerName: string;
  wilayaCode: string;
  commune?: string;
  details: string;
  preferredDate?: string;
  budgetDzd?: number;
}): Promise<string> {
  const id = makeSafeId('sreq');
  try {
    const payload: Record<string, unknown> = {
      serviceId: input.service.id,
      serviceTitle: input.service.title.slice(0, 140),
      providerId: input.service.providerId,
      customerId: input.customerId,
      customerName: input.customerName.trim().slice(0, 80),
      wilayaCode: input.wilayaCode.slice(0, 2),
      commune: (input.commune || '').trim().slice(0, 80),
      details: input.details.trim().slice(0, 1500),
      preferredDate: (input.preferredDate || '').trim().slice(0, 30),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof input.budgetDzd === 'number' && !Number.isNaN(input.budgetDzd)) {
      payload.budgetDzd = Math.max(0, input.budgetDzd);
    }
    await setDoc(doc(db, 'serviceRequests', id), payload);
    await createNotification({
      recipientId: input.service.providerId,
      senderId: input.customerId,
      type: 'service_request',
      titleAr: `طلب خدمة جديد: ${input.service.title}`,
      titleFr: `Nouvelle demande : ${input.service.title}`,
      bodyAr: `طلب ${input.customerName} خدمتك في الولاية ${input.wilayaCode}.`,
      bodyFr: `${input.customerName} a demandé votre service (wilaya ${input.wilayaCode}).`,
      linkTab: 'dashboard',
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `serviceRequests/${id}`);
  }
}

export async function listMyServiceRequests(uid: string): Promise<{
  asCustomer: ServiceRequestDoc[];
  asProvider: ServiceRequestDoc[];
}> {
  try {
    const [custSnap, provSnap] = await Promise.all([
      getDocs(query(collection(db, 'serviceRequests'), where('customerId', '==', uid), limit(50))),
      getDocs(query(collection(db, 'serviceRequests'), where('providerId', '==', uid), limit(50))),
    ]);
    return {
      asCustomer: sortByTimestampDesc(custSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceRequestDoc, 'id'>) }))),
      asProvider: sortByTimestampDesc(provSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceRequestDoc, 'id'>) }))),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'serviceRequests');
  }
}

export async function updateServiceRequestStatus(
  reqItem: ServiceRequestDoc,
  actorId: string,
  status: ServiceRequestStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'serviceRequests', reqItem.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    const recipientId = actorId === reqItem.providerId ? reqItem.customerId : reqItem.providerId;
    await createNotification({
      recipientId,
      senderId: actorId,
      type: 'service_request',
      titleAr: `تحديث طلب خدمة: ${reqItem.serviceTitle}`,
      titleFr: `Statut demande : ${reqItem.serviceTitle}`,
      bodyAr: `أصبحت حالة الطلب: ${status}`,
      bodyFr: `Le statut de la demande est maintenant : ${status}`,
      linkTab: 'dashboard',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `serviceRequests/${reqItem.id}`);
  }
}

export async function listVisibleReviews(): Promise<ReviewDoc[]> {
  try {
    const q = query(collection(db, 'reviews'), where('moderationStatus', '==', 'visible'), limit(60));
    const snap = await getDocs(q);
    return sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewDoc, 'id'>) })));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reviews');
  }
}

export async function submitVerifiedReview(input: {
  request: ServiceRequestDoc;
  authorId: string;
  authorName: string;
  rating: number;
  comment: string;
}): Promise<string> {
  const reviewId = `${input.request.id}_${input.authorId}`;
  try {
    await setDoc(doc(db, 'reviews', reviewId), {
      serviceId: input.request.serviceId,
      serviceRequestId: input.request.id,
      providerId: input.request.providerId,
      authorId: input.authorId,
      authorName: input.authorName.trim().slice(0, 80),
      rating: Math.max(1, Math.min(5, Math.round(input.rating))),
      comment: input.comment.trim().slice(0, 800),
      moderationStatus: 'visible',
      createdAt: serverTimestamp(),
    });
    return reviewId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reviews/${reviewId}`);
  }
}

// ==================== FAVORITES ====================
export async function listMyFavorites(uid: string): Promise<FavoriteDoc[]> {
  try {
    const q = query(collection(db, 'favorites'), where('userId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FavoriteDoc, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'favorites');
  }
}

export async function toggleFavorite(input: {
  userId: string;
  targetType: 'job' | 'service';
  targetId: string;
  targetTitle: string;
  currentlySaved: boolean;
}): Promise<boolean> {
  const favId = `${input.userId}_${input.targetType}_${input.targetId}`;
  try {
    if (input.currentlySaved) {
      await deleteDoc(doc(db, 'favorites', favId));
      return false;
    }
    await setDoc(doc(db, 'favorites', favId), {
      userId: input.userId,
      targetType: input.targetType,
      targetId: input.targetId,
      targetTitle: input.targetTitle.slice(0, 160),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `favorites/${favId}`);
  }
}

// ==================== MESSAGING & NOTIFICATIONS ====================
export async function startOrOpenConversation(input: {
  currentUid: string;
  currentName: string;
  otherUid: string;
  otherName: string;
  contextType: 'job' | 'service' | 'direct';
  contextId?: string;
  contextTitle?: string;
}): Promise<string> {
  if (input.currentUid === input.otherUid) {
    throw new Error('SELF_CONVERSATION');
  }
  const sortedIds = [input.currentUid, input.otherUid].sort();
  const convId = `${sortedIds[0]}_${sortedIds[1]}_${input.contextType}`.slice(0, 120);
  try {
    const existing = await getDoc(doc(db, 'conversations', convId));
    if (!existing.exists()) {
      const names =
        sortedIds[0] === input.currentUid
          ? [input.currentName.slice(0, 80), input.otherName.slice(0, 80)]
          : [input.otherName.slice(0, 80), input.currentName.slice(0, 80)];
      await setDoc(doc(db, 'conversations', convId), {
        participantIds: sortedIds,
        participantNames: names,
        contextType: input.contextType,
        contextId: (input.contextId || '').slice(0, 128),
        contextTitle: (input.contextTitle || '').slice(0, 160),
        lastMessage: '',
        unreadBy: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return convId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `conversations/${convId}`);
  }
}

export function subscribeConversations(
  uid: string,
  onData: (items: ConversationDoc[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'conversations'),
    where('participantIds', 'array-contains', uid),
    limit(30)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConversationDoc, 'id'>) }));
      list.sort((a, b) => {
        const am = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : 0;
        const bm = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : 0;
        return bm - am;
      });
      onData(list);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'conversations')
  );
}

export function subscribeMessages(
  conversationId: string,
  onData: (items: MessageDoc[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'asc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MessageDoc, 'id'>) })));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, `conversations/${conversationId}/messages`)
  );
}

export async function sendMessage(input: {
  conversation: ConversationDoc;
  senderId: string;
  senderName: string;
  body: string;
}): Promise<void> {
  const cleanBody = input.body.trim().slice(0, 2000);
  if (!cleanBody) return;
  const msgId = makeSafeId('msg');
  const otherUid = input.conversation.participantIds.find((id) => id !== input.senderId) || '';
  try {
    await setDoc(doc(db, 'conversations', input.conversation.id, 'messages', msgId), {
      senderId: input.senderId,
      senderName: input.senderName.trim().slice(0, 80),
      body: cleanBody,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'conversations', input.conversation.id), {
      lastMessage: cleanBody.slice(0, 500),
      unreadBy: otherUid ? [otherUid] : [],
      updatedAt: serverTimestamp(),
    });
    if (otherUid) {
      await createNotification({
        recipientId: otherUid,
        senderId: input.senderId,
        type: 'message',
        titleAr: `رسالة جديدة من ${input.senderName}`,
        titleFr: `Nouveau message de ${input.senderName}`,
        bodyAr: cleanBody.slice(0, 140),
        bodyFr: cleanBody.slice(0, 140),
        linkTab: 'messages',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `conversations/${input.conversation.id}/messages/${msgId}`);
  }
}

export async function markConversationRead(conversation: ConversationDoc, uid: string): Promise<void> {
  if (!conversation.unreadBy.includes(uid)) return;
  try {
    await updateDoc(doc(db, 'conversations', conversation.id), {
      unreadBy: conversation.unreadBy.filter((id) => id !== uid),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `conversations/${conversation.id}`);
  }
}

export async function createNotification(input: {
  recipientId: string;
  senderId: string;
  type: 'application' | 'service_request' | 'message' | 'moderation' | 'system';
  titleAr: string;
  titleFr: string;
  bodyAr: string;
  bodyFr: string;
  linkTab?: string;
}): Promise<void> {
  const id = makeSafeId('ntf');
  try {
    await setDoc(doc(db, 'notifications', id), {
      recipientId: input.recipientId,
      senderId: input.senderId,
      type: input.type,
      titleAr: input.titleAr.slice(0, 160),
      titleFr: input.titleFr.slice(0, 160),
      bodyAr: input.bodyAr.slice(0, 400),
      bodyFr: input.bodyFr.slice(0, 400),
      linkTab: (input.linkTab || 'dashboard').slice(0, 40),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export function subscribeNotifications(
  uid: string,
  onData: (items: NotificationDoc[]) => void
): Unsubscribe {
  const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      onData(sortByTimestampDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationDoc, 'id'>) }))));
    },
    (error) => handleFirestoreError(error, OperationType.LIST, 'notifications')
  );
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

// ==================== REPORTS & ADMIN ====================
export async function submitReport(input: {
  reporterId: string;
  targetType: 'job' | 'service' | 'user' | 'review';
  targetId: string;
  reason: 'fraud' | 'spam_duplicate' | 'abusive' | 'misleading' | 'illegal_content' | 'other';
  details: string;
}): Promise<void> {
  const id = makeSafeId('rep');
  try {
    await setDoc(doc(db, 'reports', id), {
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details.trim().slice(0, 1000),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reports/${id}`);
  }
}

export async function fetchAdminSnapshot(): Promise<{
  users: PublicUserDoc[];
  jobs: JobDoc[];
  services: ServiceDoc[];
  reports: ReportDoc[];
  reviews: ReviewDoc[];
  auditLogs: AuditLogDoc[];
}> {
  try {
    const [uSnap, jSnap, sSnap, rSnap, revSnap, aSnap] = await Promise.all([
      getDocs(query(collection(db, 'users'), limit(50))),
      getDocs(query(collection(db, 'jobs'), limit(50))),
      getDocs(query(collection(db, 'services'), limit(50))),
      getDocs(query(collection(db, 'reports'), limit(50))),
      getDocs(query(collection(db, 'reviews'), limit(50))),
      getDocs(query(collection(db, 'auditLogs'), limit(50))),
    ]);
    return {
      users: sortByTimestampDesc(uSnap.docs.map((d) => d.data() as PublicUserDoc)),
      jobs: sortByTimestampDesc(jSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobDoc, 'id'>) }))),
      services: sortByTimestampDesc(sSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceDoc, 'id'>) }))),
      reports: sortByTimestampDesc(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReportDoc, 'id'>) }))),
      reviews: sortByTimestampDesc(revSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReviewDoc, 'id'>) }))),
      auditLogs: sortByTimestampDesc(aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogDoc, 'id'>) }))),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin_snapshot');
  }
}

export async function writeAuditLog(input: {
  adminId: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
}): Promise<void> {
  const id = makeSafeId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      adminId: input.adminId,
      adminEmail: input.adminEmail.slice(0, 200),
      action: input.action.slice(0, 80),
      targetType: input.targetType.slice(0, 40),
      targetId: input.targetId.slice(0, 128),
      reason: input.reason.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${id}`);
  }
}

export async function adminModerateJob(
  adminId: string,
  adminEmail: string,
  jobId: string,
  moderationStatus: 'active' | 'flagged' | 'removed',
  reason: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      moderationStatus,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({ adminId, adminEmail, action: `job_${moderationStatus}`, targetType: 'job', targetId: jobId, reason });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function adminModerateService(
  adminId: string,
  adminEmail: string,
  serviceId: string,
  moderationStatus: 'active' | 'flagged' | 'removed',
  reason: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'services', serviceId), {
      moderationStatus,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({ adminId, adminEmail, action: `service_${moderationStatus}`, targetType: 'service', targetId: serviceId, reason });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `services/${serviceId}`);
  }
}

export async function adminToggleUserSuspension(
  adminId: string,
  adminEmail: string,
  targetUid: string,
  accountStatus: 'active' | 'suspended',
  reason: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      accountStatus,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({ adminId, adminEmail, action: `user_${accountStatus}`, targetType: 'user', targetId: targetUid, reason });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

export async function adminResolveReport(
  adminId: string,
  adminEmail: string,
  reportId: string,
  status: 'investigating' | 'resolved' | 'dismissed'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({ adminId, adminEmail, action: `report_${status}`, targetType: 'report', targetId: reportId, reason: `Updated report to ${status}` });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function adminModerateReview(
  adminId: string,
  adminEmail: string,
  reviewId: string,
  moderationStatus: 'visible' | 'hidden'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reviews', reviewId), { moderationStatus });
    await writeAuditLog({ adminId, adminEmail, action: `review_${moderationStatus}`, targetType: 'review', targetId: reviewId, reason: `Review set to ${moderationStatus}` });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reviews/${reviewId}`);
  }
}

/**
 * Explicit user-triggered sample fixture generator (<= 6 documents, strictly for testing/evaluation).
 * Never auto-runs on mount.
 */
export async function seedTestFixtures(uid: string, displayName: string): Promise<void> {
  await createJobListing({
    employerId: uid,
    companyName: `${displayName} — مكتب هندسي (نموذج تجريبي)`,
    title: 'مهندس برمجيات React & TypeScript — نموذج تجريبي',
    description: 'فرصة عمل تجريبية لاختبار تدفقات التوظيف في الجزائر العاصمة. يشمل العمل تطوير واجهات ويب ثنائية اللغة وربط قواعد البيانات السحابية.',
    professionCategory: 'tech_it',
    employmentType: 'permanent',
    requiredSkills: ['React', 'TypeScript', 'Tailwind CSS', 'Firebase'],
    qualifications: 'ليسانس أو ماستر في الإعلام الآلي أو خبرة عملية معادلة.',
    wilayaCode: '16',
    commune: 'باب الزوار',
    salaryMinDzd: 95000,
    salaryMaxDzd: 145000,
    salaryNegotiable: true,
  });

  await createJobListing({
    employerId: uid,
    companyName: 'مؤسسة طاقة الصحراء (نموذج تجريبي)',
    title: 'تقني سامي في الكهرباء الصناعية — نموذج تجريبي',
    description: 'نموذج تجريبي لعرض عمل في الصيانة الكهربائية والأنظمة الشمسية بولاية وهران مع تكوين ميداني.',
    professionCategory: 'engineering',
    employmentType: 'temporary',
    requiredSkills: ['الكهرباء الصناعية', 'الصيانة', 'الطاقة الشمسية'],
    qualifications: 'شهادة تقني سامي في الكهرباء أو الإلكترونيك.',
    wilayaCode: '31',
    commune: 'وهران',
    salaryMinDzd: 70000,
    salaryMaxDzd: 110000,
    salaryNegotiable: false,
  });

  await createServiceListing({
    providerId: uid,
    providerName: displayName,
    title: 'تركيب وصيانة الشبكات الكهربائية المنزلية — نموذج تجريبي',
    description: 'خدمة تجريبية لفحص لوحات التوزيع الكهربائية وتركيب الحماية ضد الصواعق في المنازل والمكاتب.',
    category: 'electrical',
    pricingModel: 'fixed',
    priceDzd: 6500,
    wilayaCode: '16',
    commune: 'الشراقة',
    availability: 'السبت إلى الخميس · 08:30 - 17:30',
    portfolioCaptions: ['تركيب لوحة تحكم سكنية', 'تمديد شبكة إنارة LED'],
  });

  await createServiceListing({
    providerId: uid,
    providerName: displayName,
    title: 'تصميم الهوية البصرية للمؤسسات الناشئة — نموذج تجريبي',
    description: 'خدمة تجريبية لتصميم الشعارات والملفات التعريفية باللغتين العربية والفرنسية للمشاريع الجزائرية.',
    category: 'graphic_design',
    pricingModel: 'quote',
    wilayaCode: '25',
    commune: 'قسنطينة',
    availability: 'عن بُعد عبر 58 ولاية',
    portfolioCaptions: ['هوية بصرية لمتجر محلي', 'دليل استخدام العلامة'],
  });
}
