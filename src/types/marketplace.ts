import type { Timestamp } from 'firebase/firestore';

export type CapabilityRole =
  | 'job_seeker'
  | 'employer'
  | 'freelancer'
  | 'craftsperson'
  | 'customer';

export type EmploymentType = 'permanent' | 'temporary' | 'part_time' | 'internship';
export type ServiceCategory =
  | 'electrical'
  | 'plumbing'
  | 'carpentry'
  | 'construction'
  | 'cleaning'
  | 'transportation'
  | 'photography'
  | 'graphic_design'
  | 'video_editing'
  | 'programming'
  | 'marketing'
  | 'education'
  | 'maintenance'
  | 'other';

export type PricingModel = 'fixed' | 'hourly' | 'quote';
export type ApplicationStatus = 'submitted' | 'reviewing' | 'shortlisted' | 'accepted' | 'rejected';
export type ServiceRequestStatus = 'pending' | 'accepted' | 'in_progress' | 'completed' | 'cancelled';
export type AvailabilityStatus = 'immediate' | 'two_weeks' | 'one_month' | 'freelance_open' | 'unavailable';
export type VisibilityMode = 'public' | 'members' | 'private';

export interface PublicUserDoc {
  uid: string;
  displayName: string;
  capabilities: CapabilityRole[];
  wilayaCode: string;
  commune?: string;
  headline?: string;
  bio?: string;
  visibility: VisibilityMode;
  accountStatus: 'active' | 'suspended';
  isAdultConfirmed: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PrivateUserInfoDoc {
  uid: string;
  email: string;
  phone?: string;
  address?: string;
  cvFileName?: string;
  cvStoragePath?: string;
  cvSha256?: string;
  cvUrl?: string;
  updatedAt: Timestamp;
}

export interface ExperienceItem {
  role: string;
  company: string;
  period: string;
}

export interface EducationItem {
  degree: string;
  institution: string;
  year: string;
}

export interface CertificateItem {
  title: string;
  issuer: string;
  year: string;
}

export interface PortfolioItem {
  title: string;
  description: string;
  link?: string;
}

export interface ProfessionalProfileDoc {
  uid: string;
  skills: string[];
  qualifications?: string;
  experienceYears: number;
  experiences?: ExperienceItem[];
  education?: EducationItem[];
  certificates?: CertificateItem[];
  portfolioItems?: PortfolioItem[];
  preferredTypes?: EmploymentType[];
  preferredWilayas?: string[];
  availability: AvailabilityStatus;
  visibility: VisibilityMode;
  updatedAt: Timestamp;
}

export interface CompanyDoc {
  id: string;
  ownerId: string;
  name: string;
  sector: string;
  wilayaCode: string;
  commune?: string;
  description?: string;
  website?: string;
  size?: '1-10' | '11-50' | '51-200' | '200+';
  moderationStatus: 'active' | 'suspended';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface JobDoc {
  id: string;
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
  featuredTier?: 'standard' | 'featured';
  status: 'open' | 'closed';
  moderationStatus: 'active' | 'flagged' | 'removed';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface JobApplicationDoc {
  id: string;
  jobId: string;
  jobTitle: string;
  employerId: string;
  applicantId: string;
  applicantName: string;
  coverLetter: string;
  cvSummary?: string;
  status: ApplicationStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ServiceDoc {
  id: string;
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
  promotedTier?: 'standard' | 'promoted';
  moderationStatus: 'active' | 'flagged' | 'removed';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ServiceRequestDoc {
  id: string;
  serviceId: string;
  serviceTitle: string;
  providerId: string;
  customerId: string;
  customerName: string;
  wilayaCode: string;
  commune?: string;
  details: string;
  preferredDate?: string;
  budgetDzd?: number;
  status: ServiceRequestStatus;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ReviewDoc {
  id: string;
  serviceId: string;
  serviceRequestId: string;
  providerId: string;
  authorId: string;
  authorName: string;
  rating: number;
  comment: string;
  moderationStatus: 'visible' | 'hidden';
  createdAt: Timestamp;
}

export interface ConversationDoc {
  id: string;
  participantIds: string[];
  participantNames: string[];
  contextType: 'job' | 'service' | 'direct';
  contextId?: string;
  contextTitle?: string;
  lastMessage: string;
  unreadBy: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface MessageDoc {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: Timestamp;
}

export interface NotificationDoc {
  id: string;
  recipientId: string;
  senderId: string;
  type: 'application' | 'service_request' | 'message' | 'moderation' | 'system';
  contextId?: string;
  titleAr: string;
  titleFr: string;
  bodyAr: string;
  bodyFr: string;
  linkTab?: string;
  read: boolean;
  createdAt: Timestamp;
}

export interface FavoriteDoc {
  id: string;
  userId: string;
  targetType: 'job' | 'service';
  targetId: string;
  targetTitle: string;
  createdAt: Timestamp;
}

export interface ReportDoc {
  id: string;
  reporterId: string;
  targetType: 'job' | 'service' | 'user' | 'review';
  targetId: string;
  reason: 'fraud' | 'spam_duplicate' | 'abusive' | 'misleading' | 'illegal_content' | 'other';
  details: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AuditLogDoc {
  id: string;
  adminId: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  createdAt: Timestamp;
}
