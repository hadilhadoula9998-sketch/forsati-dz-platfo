import {
  evaluateOpportunitiesBatch,
  type CandidateMatchProfile,
  type MatchExplanation,
  type OpportunityCandidateInput,
} from './matching';

export const EMPTY_OPPORTUNITIES_MESSAGE_AR =
  'لا توجد فرص عمل أو خدمات منشورة حالياً. ستظهر نتائج التوافق تلقائياً عند توفر فرص مناسبة لملفك المهني';
export const EMPTY_OPPORTUNITIES_MESSAGE_FR =
  'Aucune offre d’emploi ni service publié pour le moment. Les résultats apparaîtront automatiquement dès qu’une opportunité correspondra à votre profil.';

export interface SmartMatchRequestInput {
  profile: CandidateMatchProfile;
  opportunities: OpportunityCandidateInput[];
  isEligibleVerified: boolean;
  getIdToken?: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

export type SmartMatchOutcome =
  | {
      status: 'empty';
      mode: 'deterministic';
      matches: [];
      error: null;
    }
  | {
      status: 'ready';
      mode: 'deterministic' | 'ai_enhanced';
      matches: MatchExplanation[];
      error: null;
    }
  | {
      status: 'error';
      mode: 'deterministic';
      matches: [];
      errorCode: string;
      errorMessageAr: string;
      errorMessageFr: string;
    };

export function isSampleListingText(title: string, companyName?: string): boolean {
  return title.includes('نموذج تجريبي') || Boolean(companyName?.includes('نموذج تجريبي'));
}

export async function requestSmartMatches(
  input: SmartMatchRequestInput
): Promise<SmartMatchOutcome> {
  const realOpportunities = input.opportunities.filter(
    (opp) => !opp.isSample && !isSampleListingText(opp.title)
  );

  if (input.isEligibleVerified && input.getIdToken) {
    const fetchImpl = input.fetchImpl ?? fetch;
    let idToken = '';
    try {
      idToken = await input.getIdToken();
    } catch {
      return {
        status: 'error',
        mode: 'deterministic',
        matches: [],
        errorCode: 'AUTH_TOKEN_FAILED',
        errorMessageAr: 'تعذّر التحقق من جلسة الحساب قبل طلب التوافق. يرجى إعادة المحاولة.',
        errorMessageFr: 'Impossible de vérifier votre session avant l’analyse. Veuillez réessayer.',
      };
    }

    let res: Response;
    try {
      res = await fetchImpl('/api/match', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          profile: input.profile,
          opportunities: realOpportunities.slice(0, 20),
          useAI: true,
        }),
      });
    } catch {
      return {
        status: 'error',
        mode: 'deterministic',
        matches: [],
        errorCode: 'NETWORK_ERROR',
        errorMessageAr: 'تعذّر الاتصال بالخادم لتحديث التوافق. تحقق من اتصال الإنترنت ثم أعد المحاولة.',
        errorMessageFr:
          'Impossible de joindre le serveur pour actualiser la compatibilité. Vérifiez votre connexion puis réessayez.',
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        mode: 'deterministic',
        matches: [],
        errorCode: `HTTP_${res.status}`,
        errorMessageAr:
          res.status === 429
            ? 'تم تجاوز حد الطلبات مؤقتاً. انتظر قليلاً ثم أعد المحاولة.'
            : 'حدث خطأ أثناء الاتصال بخدمة التوافق على الخادم. يرجى إعادة المحاولة.',
        errorMessageFr:
          res.status === 429
            ? 'Trop de requêtes temporairement. Patientez un instant puis réessayez.'
            : 'Une erreur est survenue lors de la communication avec le service de compatibilité. Veuillez réessayer.',
      };
    }

    let data: {
      mode?: 'deterministic' | 'ai_enhanced';
      hasPublishedOpportunities?: boolean;
      matches?: MatchExplanation[];
    };
    try {
      data = (await res.json()) as {
        mode?: 'deterministic' | 'ai_enhanced';
        hasPublishedOpportunities?: boolean;
        matches?: MatchExplanation[];
      };
    } catch {
      return {
        status: 'error',
        mode: 'deterministic',
        matches: [],
        errorCode: 'INVALID_SERVER_RESPONSE',
        errorMessageAr: 'استجابة غير متوقعة من الخادم أثناء تحليل التوافق. يرجى إعادة المحاولة.',
        errorMessageFr: 'Réponse serveur inattendue lors de l’analyse. Veuillez réessayer.',
      };
    }

    const realMatches = (Array.isArray(data.matches) ? data.matches : []).filter(
      (match) => !match.isSample
    );

    if (
      realOpportunities.length === 0 ||
      data.hasPublishedOpportunities === false ||
      realMatches.length === 0
    ) {
      return {
        status: 'empty',
        mode: 'deterministic',
        matches: [],
        error: null,
      };
    }

    return {
      status: 'ready',
      mode: data.mode === 'ai_enhanced' ? 'ai_enhanced' : 'deterministic',
      matches: realMatches,
      error: null,
    };
  }

  if (realOpportunities.length === 0) {
    return {
      status: 'empty',
      mode: 'deterministic',
      matches: [],
      error: null,
    };
  }

  const batch = evaluateOpportunitiesBatch(input.profile, realOpportunities.slice(0, 20));
  return {
    status: 'ready',
    mode: 'deterministic',
    matches: batch.matches,
    error: null,
  };
}
