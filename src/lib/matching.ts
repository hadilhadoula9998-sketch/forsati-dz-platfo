export interface CandidateMatchProfile {
  skills: string[];
  qualifications: string;
  experienceYears: number;
  wilayaCode: string;
  preferredWilayas: string[];
  preferredTypes: string[];
  availability: string;
}

export interface OpportunityCandidateInput {
  id: string;
  kind: 'job' | 'service';
  title: string;
  category: string;
  employmentType?: string;
  requiredSkills: string[];
  qualifications?: string;
  wilayaCode: string;
  description: string;
}

export interface MatchExplanation {
  opportunityId: string;
  score: number;
  matchedSkills: string[];
  missingSkills: string[];
  locationMatch: boolean;
  typeMatch: boolean;
  reasonsAr: string[];
  reasonsFr: string[];
  source: 'deterministic' | 'ai_enhanced';
}

export interface FraudCheckResult {
  riskLevel: 'low' | 'medium' | 'high';
  flagsAr: string[];
  flagsFr: string[];
  isDuplicate: boolean;
  hasSuspiciousContent: boolean;
  hasInvalidCompensation: boolean;
  blocked: boolean;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^\p{L}\p{N}\s+#.-]/gu, '');
}

export function computeDeterministicMatch(
  profile: CandidateMatchProfile,
  opportunity: OpportunityCandidateInput
): MatchExplanation {
  const userSkills = profile.skills.map(normalizeToken).filter(Boolean);
  const reqSkills = opportunity.requiredSkills.map(normalizeToken).filter(Boolean);

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const rawReq of opportunity.requiredSkills) {
    const normReq = normalizeToken(rawReq);
    const found = userSkills.some(
      (s) => s === normReq || s.includes(normReq) || normReq.includes(s)
    );
    if (found) {
      matchedSkills.push(rawReq);
    } else {
      missingSkills.push(rawReq);
    }
  }

  // 1. Skills overlap (45 pts)
  const skillRatio = reqSkills.length > 0 ? matchedSkills.length / reqSkills.length : 0.4;
  const skillScore = Math.round(skillRatio * 45);

  // 2. Location match (20 pts)
  const exactWilaya = profile.wilayaCode === opportunity.wilayaCode;
  const preferredWilaya = profile.preferredWilayas.includes(opportunity.wilayaCode);
  const locationMatch = exactWilaya || preferredWilaya;
  const locationScore = exactWilaya ? 20 : preferredWilaya ? 15 : 4;

  // 3. Employment type & availability (20 pts)
  let typeMatch = true;
  let typeScore = 14;
  if (opportunity.kind === 'job' && opportunity.employmentType) {
    if (profile.preferredTypes.length > 0) {
      typeMatch = profile.preferredTypes.includes(opportunity.employmentType);
      typeScore = typeMatch ? 15 : 5;
    } else {
      typeScore = 10;
    }
  }
  const availBonus =
    profile.availability === 'immediate' || profile.availability === 'freelance_open'
      ? 5
      : profile.availability === 'unavailable'
        ? 0
        : 3;

  // 4. Qualifications & experience keyword overlap (15 pts)
  const qualWords = normalizeToken(
    `${profile.qualifications} ${profile.skills.join(' ')}`
  )
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const oppText = normalizeToken(
    `${opportunity.title} ${opportunity.qualifications ?? ''} ${opportunity.description}`
  );
  const keywordHits = qualWords.filter((w) => oppText.includes(w)).length;
  const expScore = Math.min(8, Math.round(profile.experienceYears * 1.5));
  const qualScore = Math.min(7, keywordHits * 2);

  const total = Math.max(
    5,
    Math.min(99, skillScore + locationScore + typeScore + availBonus + expScore + qualScore)
  );

  const reasonsAr: string[] = [];
  const reasonsFr: string[] = [];

  if (matchedSkills.length > 0) {
    reasonsAr.push(`تطابق ${matchedSkills.length} من أصل ${opportunity.requiredSkills.length || 1} مهارات مطلوبة: ${matchedSkills.slice(0, 4).join('، ')}`);
    reasonsFr.push(`${matchedSkills.length} sur ${opportunity.requiredSkills.length || 1} compétences correspondantes : ${matchedSkills.slice(0, 4).join(', ')}`);
  } else {
    reasonsAr.push('لا يوجد تطابق مباشر مع المهارات الأساسية المذكورة، يُنصح بتحديث قائمة المهارات.');
    reasonsFr.push('Aucune correspondance directe avec les compétences clés listées ; mettez à jour votre profil.');
  }

  if (exactWilaya) {
    reasonsAr.push('الفرصة متوفرة في نفس ولاية إقامتك.');
    reasonsFr.push('Opportunité située dans votre wilaya de résidence.');
  } else if (preferredWilaya) {
    reasonsAr.push('الولاية ضمن قائمة الولايات المفضلة لديك.');
    reasonsFr.push('Wilaya incluse dans vos préférences géographiques.');
  } else {
    reasonsAr.push('الولاية تختلف عن موقعك الحالي؛ تحقق من إمكانية التنقل أو العمل عن بُعد.');
    reasonsFr.push('Wilaya différente de votre localisation actuelle ; vérifiez la mobilité ou le télétravail.');
  }

  if (opportunity.kind === 'job' && opportunity.employmentType) {
    if (typeMatch) {
      reasonsAr.push('نوع العقد يتوافق مع تفضيلاتك المهنية.');
      reasonsFr.push('Le type de contrat correspond à vos préférences.');
    } else {
      reasonsAr.push('نوع العقد يختلف عن تفضيلاتك المسجلة.');
      reasonsFr.push('Le type de contrat diffère de vos préférences enregistrées.');
    }
  }

  return {
    opportunityId: opportunity.id,
    score: total,
    matchedSkills,
    missingSkills,
    locationMatch,
    typeMatch,
    reasonsAr,
    reasonsFr,
    source: 'deterministic',
  };
}

const SUSPICIOUS_PATTERNS = [
  /رسوم\s*(تسجيل|مسبقة|ملف)/i,
  /دفع\s*مسبق/i,
  /ccp.*مسبق/i,
  /frais.*(inscription|dossier|pr[ée]alable)/i,
  /paiement.*[aà].*avance/i,
  /western\s*union/i,
  /telegram.*argent/i,
  /crypto.*garanti/i,
  /ربح\s*سريع\s*مضمون/i,
  /argent\s*facile/i,
];

export interface ListingRiskOptions {
  kind?: 'job' | 'service';
  salaryMinDzd?: number;
  priceDzd?: number;
}

export const MAX_COMPENSATION_DZD = 5_000_000;

export function evaluateListingRisk(
  title: string,
  description: string,
  existingTitles: string[] = [],
  salaryMaxDzd?: number,
  options?: ListingRiskOptions
): FraudCheckResult {
  const flagsAr: string[] = [];
  const flagsFr: string[] = [];
  const combined = `${title} ${description}`;
  let hasSuspiciousContent = false;
  let hasInvalidCompensation = false;

  for (const rx of SUSPICIOUS_PATTERNS) {
    if (rx.test(combined)) {
      hasSuspiciousContent = true;
      flagsAr.push('يرد في النص ذكر رسوم مسبقة أو وعود ربح مشبوهة — لا تدفع أي مبلغ للتقديم.');
      flagsFr.push('Mention suspecte de frais préalables ou gains garantis — ne payez jamais pour postuler.');
      break;
    }
  }

  if (
    typeof options?.salaryMinDzd === 'number' &&
    typeof salaryMaxDzd === 'number' &&
    salaryMaxDzd < options.salaryMinDzd
  ) {
    hasInvalidCompensation = true;
    flagsAr.push('الأجر الأقصى يجب أن يكون مساوياً أو أكبر من الأجر الأدنى.');
    flagsFr.push('Le salaire maximum doit être supérieur ou égal au salaire minimum.');
  }

  if (
    (typeof options?.salaryMinDzd === 'number' && options.salaryMinDzd > MAX_COMPENSATION_DZD) ||
    (typeof salaryMaxDzd === 'number' && salaryMaxDzd > MAX_COMPENSATION_DZD)
  ) {
    hasInvalidCompensation = true;
    flagsAr.push('الأجر المصرح به مرتفع جداً مقارنة بالسوق، يرجى التحقق.');
    flagsFr.push('Rémunération anormalement élevée par rapport au marché ; vérification requise.');
  }

  if (typeof options?.priceDzd === 'number' && options.priceDzd > MAX_COMPENSATION_DZD) {
    hasInvalidCompensation = true;
    flagsAr.push('السعر المصرح به للخدمة مرتفع جداً مقارنة بالسوق، يرجى التحقق.');
    flagsFr.push('Tarif du service anormalement élevé par rapport au marché ; vérification requise.');
  }

  const normalizedTitle = normalizeToken(title);
  const isDuplicate = existingTitles.some((other) => {
    const n = normalizeToken(other);
    return n.length > 5 && normalizedTitle.length > 5 && n === normalizedTitle;
  });

  if (isDuplicate) {
    flagsAr.push('تم رصد إعلان مطابق في العنوان (احتمال تكرار).');
    flagsFr.push('Une annonce avec un titre identique existe déjà (doublon potentiel).');
  }

  const riskLevel: 'low' | 'medium' | 'high' =
    flagsAr.length >= 2 || hasSuspiciousContent ? 'high' : flagsAr.length === 1 ? 'medium' : 'low';

  const blocked = hasSuspiciousContent || hasInvalidCompensation || riskLevel === 'high';

  return {
    riskLevel,
    flagsAr,
    flagsFr,
    isDuplicate,
    hasSuspiciousContent,
    hasInvalidCompensation,
    blocked,
  };
}
