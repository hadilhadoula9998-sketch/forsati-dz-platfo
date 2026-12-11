import { describe, expect, it } from 'vitest';
import {
  computeDeterministicMatch,
  evaluateListingRisk,
  evaluateOpportunitiesBatch,
  type CandidateMatchProfile,
  type OpportunityCandidateInput,
} from './matching';

describe('Listing fraud and compensation validation (Jobs & Services)', () => {
  it('flags and blocks advance-fee fraud keywords in job listings', () => {
    const res = evaluateListingRisk(
      'فرصة عمل فورية',
      'يرجى دفع رسوم تسجيل مسبقة عبر CCP قبل المقابلة.',
      [],
      65000,
      { kind: 'job', salaryMinDzd: 45000 }
    );
    expect(res.hasSuspiciousContent).toBe(true);
    expect(res.blocked).toBe(true);
    expect(res.riskLevel).toBe('high');
  });

  it('flags and blocks advance-payment fraud keywords in service listings consistently', () => {
    const res = evaluateListingRisk(
      'Dépannage électrique express',
      'Paiement à l\'avance obligatoire via Western Union avant déplacement.',
      [],
      undefined,
      { kind: 'service', priceDzd: 4000 }
    );
    expect(res.hasSuspiciousContent).toBe(true);
    expect(res.blocked).toBe(true);
    expect(res.riskLevel).toBe('high');
  });

  it('blocks jobs where salaryMaxDzd is below salaryMinDzd', () => {
    const res = evaluateListingRisk(
      'مهندس تطوير ويب',
      'وظيفة بدوام كامل في الجزائر العاصمة لتطوير تطبيقات الويب.',
      [],
      70000,
      { kind: 'job', salaryMinDzd: 110000 }
    );
    expect(res.hasInvalidCompensation).toBe(true);
    expect(res.blocked).toBe(true);
  });

  it('blocks abnormally high compensation for both jobs and services', () => {
    const svcRes = evaluateListingRisk(
      'تصميم شعار احترافي',
      'تصميم هوية بصرية كاملة للشركات الناشئة.',
      [],
      undefined,
      { kind: 'service', priceDzd: 7500000 }
    );
    expect(svcRes.hasInvalidCompensation).toBe(true);
    expect(svcRes.blocked).toBe(true);
  });

  it('allows legitimate job and service listings without false blocks', () => {
    const jobRes = evaluateListingRisk(
      'مهندس برمجيات React & TypeScript',
      'تطوير واجهات ثنائية اللغة وربط قواعد البيانات السحابية في الجزائر العاصمة.',
      [],
      140000,
      { kind: 'job', salaryMinDzd: 95000 }
    );
    expect(jobRes.blocked).toBe(false);
    expect(jobRes.riskLevel).toBe('low');

    const svcRes = evaluateListingRisk(
      'صيانة الكهرباء المنزلية',
      'فحص لوحات التوزيع الكهربائية وتركيب الحماية ضد الصواعق بولاية وهران.',
      [],
      undefined,
      { kind: 'service', priceDzd: 5500 }
    );
    expect(svcRes.blocked).toBe(false);
    expect(svcRes.riskLevel).toBe('low');
  });
});

// ==================== ISOLATED TEST-ONLY MOCK FIXTURES (NEVER WRITTEN TO FIRESTORE) ====================

const MOCK_JOBS: OpportunityCandidateInput[] = [
  {
    id: 'mock_job_fullstack_16',
    kind: 'job',
    title: 'مهندس برمجيات React & TypeScript',
    category: 'tech_it',
    employmentType: 'permanent',
    requiredSkills: ['React', 'TypeScript', 'Node.js'],
    qualifications: 'ماستر إعلام آلي وهندسة البرمجيات',
    wilayaCode: '16',
    description: 'تطوير واجهات ويب حديثة وخدمات برمجية في الجزائر العاصمة.',
    isSample: true,
  },
  {
    id: 'mock_job_electrical_31',
    kind: 'job',
    title: 'تقني كهرباء صناعية وصيانة',
    category: 'engineering',
    employmentType: 'temporary',
    requiredSkills: ['الكهرباء الصناعية', 'الصيانة', 'الطاقة الشمسية'],
    qualifications: 'شهادة تقني سامي في الكهرباء',
    wilayaCode: '31',
    description: 'تركيب وصيانة التجهيزات الكهربائية والأنظمة الشمسية في وهران.',
    isSample: true,
  },
];

const MOCK_SERVICES: OpportunityCandidateInput[] = [
  {
    id: 'mock_svc_electrical_16',
    kind: 'service',
    title: 'تركيب لوحات الكهرباء المنزلية',
    category: 'electrical',
    requiredSkills: ['الكهرباء المنزلية', 'الصيانة', 'الحماية الكهربائية'],
    wilayaCode: '16',
    description: 'خدمة فحص وصيانة التمديدات الكهربائية في الجزائر العاصمة.',
    isSample: true,
  },
  {
    id: 'mock_svc_design_25',
    kind: 'service',
    title: 'تصميم الهوية البصرية والشعارات',
    category: 'graphic_design',
    requiredSkills: ['Photoshop', 'Illustrator', 'تصميم الشعارات'],
    wilayaCode: '25',
    description: 'تصميم هوية بصرية متكاملة للمؤسسات الناشئة في قسنطينة وعن بُعد.',
    isSample: true,
  },
];

const MOCK_PROFILES: Record<string, CandidateMatchProfile> = {
  fullMatchDev: {
    skills: ['React', 'TypeScript', 'Node.js'],
    qualifications: 'ماستر إعلام آلي وهندسة البرمجيات React TypeScript',
    experienceYears: 5,
    wilayaCode: '16',
    preferredWilayas: ['16', '09'],
    preferredTypes: ['permanent'],
    availability: 'immediate',
  },
  partialMatchTech: {
    skills: ['React', 'Figma'],
    qualifications: 'إجازة في التصميم وتطوير الواجهات',
    experienceYears: 1,
    wilayaCode: '09',
    preferredWilayas: ['16'],
    preferredTypes: ['temporary'],
    availability: 'within_month',
  },
  noMatchChef: {
    skills: ['الطبخ التقليدي', 'الحلويات', 'C'],
    qualifications: 'دبلوم فنون الطبخ الفندقي',
    experienceYears: 0,
    wilayaCode: '25',
    preferredWilayas: ['25'],
    preferredTypes: ['internship'],
    availability: 'unavailable',
  },
  emptySkillsUser: {
    skills: [],
    qualifications: '',
    experienceYears: 2,
    wilayaCode: '16',
    preferredWilayas: ['16'],
    preferredTypes: ['permanent'],
    availability: 'immediate',
  },
};

describe('Smart Matching internal QA (isolated Mock Data, empty DB, edge cases)', () => {
  it('scores full skill, wilaya, contract type, and experience match accurately with clear reasons', () => {
    const res = computeDeterministicMatch(MOCK_PROFILES.fullMatchDev, MOCK_JOBS[0]);
    expect(res.score).toBeGreaterThanOrEqual(85);
    expect(res.score).toBeLessThanOrEqual(99);
    expect(res.matchedSkills).toEqual(['React', 'TypeScript', 'Node.js']);
    expect(res.missingSkills).toEqual([]);
    expect(res.locationMatch).toBe(true);
    expect(res.typeMatch).toBe(true);
    expect(res.reasonsAr.some((r) => r.includes('تطابق 3 من أصل 3 مهارات مطلوبة'))).toBe(true);
    expect(res.reasonsAr.some((r) => r.includes('نفس ولاية إقامتك'))).toBe(true);
    expect(res.reasonsAr.some((r) => r.includes('نوع العقد يتوافق'))).toBe(true);
    expect(res.reasonsFr.length).toBeGreaterThanOrEqual(3);
  });

  it('orders full match > partial match > no match across mock jobs and services', () => {
    const full = computeDeterministicMatch(MOCK_PROFILES.fullMatchDev, MOCK_JOBS[0]);
    const partial = computeDeterministicMatch(MOCK_PROFILES.partialMatchTech, MOCK_JOBS[0]);
    const none = computeDeterministicMatch(MOCK_PROFILES.noMatchChef, MOCK_JOBS[0]);

    expect(full.score).toBeGreaterThan(partial.score);
    expect(partial.score).toBeGreaterThan(none.score);

    expect(partial.matchedSkills).toEqual(['React']);
    expect(partial.missingSkills).toEqual(['TypeScript', 'Node.js']);
    expect(partial.locationMatch).toBe(true); // '16' is in preferredWilayas of partialMatchTech
    expect(partial.typeMatch).toBe(false);
    expect(partial.reasonsAr.some((r) => r.includes('الولايات المفضلة'))).toBe(true);

    // Service ranking using evaluateOpportunitiesBatch for electrical service vs unrelated design service
    const techProfile: CandidateMatchProfile = {
      skills: ['الكهرباء المنزلية', 'الصيانة'],
      qualifications: 'شهادة كهرباء',
      experienceYears: 4,
      wilayaCode: '16',
      preferredWilayas: ['16'],
      preferredTypes: ['permanent'],
      availability: 'immediate',
    };
    const svcBatch = evaluateOpportunitiesBatch(techProfile, [...MOCK_JOBS, ...MOCK_SERVICES]);
    expect(svcBatch.matches[0].opportunityId).toBe('mock_svc_electrical_16');
    expect(svcBatch.matches[0].score).toBeGreaterThan(svcBatch.matches[svcBatch.matches.length - 1].score);
  });

  it('prevents false positive matches on unrelated skills, single-letter skills, and empty required skills', () => {
    // 'noMatchChef' includes single-letter skill 'C' which must NOT substring-match 'React' or 'TypeScript'
    const noMatch = computeDeterministicMatch(MOCK_PROFILES.noMatchChef, MOCK_JOBS[0]);
    expect(noMatch.matchedSkills).toEqual([]);
    expect(noMatch.missingSkills).toEqual(['React', 'TypeScript', 'Node.js']);
    expect(noMatch.locationMatch).toBe(false);
    expect(noMatch.typeMatch).toBe(false);
    expect(noMatch.score).toBeLessThan(20);
    expect(noMatch.reasonsAr.some((r) => r.includes('لا يوجد تطابق مباشر'))).toBe(true);

    // Single-letter skill exact match still works when required skill is literally 'C'
    const exactOneCharJob: OpportunityCandidateInput = {
      ...MOCK_JOBS[0],
      id: 'mock_c_exact',
      requiredSkills: ['C', '   ', '...'],
      isSample: true,
    };
    const oneCharRes = computeDeterministicMatch(MOCK_PROFILES.noMatchChef, exactOneCharJob);
    expect(oneCharRes.matchedSkills).toEqual(['C']);
    expect(oneCharRes.missingSkills).toEqual([]); // blank/punctuation-only tokens filtered cleanly
  });

  it('handles zero published opportunities safely without inventing any results', () => {
    const emptyBatch = evaluateOpportunitiesBatch(MOCK_PROFILES.fullMatchDev, []);
    expect(emptyBatch.matches).toEqual([]);
    expect(emptyBatch.hasPublishedOpportunities).toBe(false);
    expect(emptyBatch.containsSampleData).toBe(false);
  });

  it('handles user profile with zero entered skills transparently without awarding phantom skill score', () => {
    const resWithReqs = computeDeterministicMatch(MOCK_PROFILES.emptySkillsUser, MOCK_JOBS[0]);
    const resWithMatchingSkills = computeDeterministicMatch(MOCK_PROFILES.fullMatchDev, MOCK_JOBS[0]);

    expect(resWithReqs.matchedSkills).toEqual([]);
    expect(resWithReqs.missingSkills).toEqual(['React', 'TypeScript', 'Node.js']);
    expect(resWithReqs.reasonsAr.some((r) => r.includes('لم تُدخل أي مهارات بعد'))).toBe(true);
    expect(resWithReqs.reasonsFr.some((r) => r.includes('Aucune compétence saisie'))).toBe(true);
    expect(resWithReqs.score).toBeLessThan(resWithMatchingSkills.score);

    // Even when a listing itself has no requiredSkills, empty user skills must earn 0/45 skill points
    const emptyReqsListing: OpportunityCandidateInput = {
      id: 'mock_empty_reqs',
      kind: 'service',
      title: 'خدمة عامة',
      category: 'general',
      requiredSkills: [],
      wilayaCode: '16',
      description: 'مساعدة عامة',
      isSample: true,
    };
    const withEmptyUser = computeDeterministicMatch(MOCK_PROFILES.emptySkillsUser, emptyReqsListing);
    const withOneSkillUser = computeDeterministicMatch(
      { ...MOCK_PROFILES.emptySkillsUser, skills: ['النجارة'] },
      emptyReqsListing
    );
    expect(withEmptyUser.score).toBeLessThan(withOneSkillUser.score);
  });

  it('keeps sample/mock results explicitly labeled and isolated from real published opportunities', () => {
    const sampleOnlyBatch = evaluateOpportunitiesBatch(MOCK_PROFILES.fullMatchDev, [
      ...MOCK_JOBS,
      ...MOCK_SERVICES,
    ]);
    expect(sampleOnlyBatch.containsSampleData).toBe(true);
    expect(sampleOnlyBatch.hasPublishedOpportunities).toBe(false);
    expect(sampleOnlyBatch.matches.every((m) => m.isSample === true)).toBe(true);
    expect(
      sampleOnlyBatch.matches.every((m) =>
        m.reasonsAr.some((r) => r.includes('بيانات اختبار تجريبية وليست فرصة حقيقية'))
      )
    ).toBe(true);

    const realOpportunity: OpportunityCandidateInput = {
      id: 'real_opp_1',
      kind: 'job',
      title: 'مطور React حقيقي',
      category: 'tech_it',
      employmentType: 'permanent',
      requiredSkills: ['React'],
      wilayaCode: '16',
      description: 'عرض عمل حقيقي منشور.',
    };
    const mixedBatch = evaluateOpportunitiesBatch(MOCK_PROFILES.fullMatchDev, [
      ...MOCK_JOBS,
      realOpportunity,
    ]);
    expect(mixedBatch.hasPublishedOpportunities).toBe(true);
    expect(mixedBatch.containsSampleData).toBe(true);
    expect(mixedBatch.matches.find((m) => m.opportunityId === 'real_opp_1')?.isSample).toBeUndefined();
    expect(mixedBatch.matches.find((m) => m.opportunityId === 'mock_job_fullstack_16')?.isSample).toBe(
      true
    );
  });
});
