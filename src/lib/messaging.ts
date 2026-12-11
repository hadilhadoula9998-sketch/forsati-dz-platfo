import type { Lang } from '../data/i18n';
import type { ConversationDoc } from '../types/marketplace';

export type MessagingErrorKind = 'permission' | 'network' | 'validation' | 'unknown';

export interface ClassifiedMessagingError {
  kind: MessagingErrorKind;
  message: string;
}

/**
 * Ensures participant or sender display names satisfy Firestore rules (2..80 chars).
 */
export function normalizeMessagingName(name: string | null | undefined, fallback = 'مستخدم'): string {
  const safeFallback = fallback.trim().length >= 2 ? fallback.trim().slice(0, 80) : 'مستخدم';
  const cleaned = (name || '').trim().slice(0, 80);
  return cleaned.length >= 2 ? cleaned : safeFallback;
}

/**
 * Validates both participant IDs and returns a deterministic conversation ID.
 */
export function buildConversationId(
  currentUid: string,
  otherUid: string,
  contextType: 'job' | 'service' | 'direct'
): string {
  const uidA = (currentUid || '').trim();
  const uidB = (otherUid || '').trim();
  if (!uidA || !uidB) {
    throw new Error('INVALID_PARTICIPANTS');
  }
  if (uidA === uidB) {
    throw new Error('SELF_CONVERSATION');
  }
  const sortedIds = [uidA, uidB].sort();
  return `${sortedIds[0]}_${sortedIds[1]}_${contextType}`.slice(0, 120);
}

/**
 * Enforces client-side participant boundary before reading, subscribing, updating, or sending.
 */
export function assertConversationParticipant(
  conversation: Pick<ConversationDoc, 'id' | 'participantIds'> | null | undefined,
  uid: string | null | undefined
): void {
  const cleanUid = (uid || '').trim();
  if (
    !cleanUid ||
    !conversation ||
    !Array.isArray(conversation.participantIds) ||
    !conversation.participantIds.includes(cleanUid)
  ) {
    throw new Error('UNAUTHORIZED_CONVERSATION_ACCESS');
  }
}

/**
 * Normalizes and validates outgoing message text (1..2000 chars after trim).
 */
export function validateMessageBody(body: string): string {
  const cleanBody = (body || '').trim().slice(0, 2000);
  if (!cleanBody) {
    throw new Error('EMPTY_MESSAGE');
  }
  return cleanBody;
}

export function getOtherParticipantName(conversation: ConversationDoc, currentUid: string): string {
  const idx = conversation.participantIds[0] === currentUid ? 1 : 0;
  return conversation.participantNames[idx] || 'مستخدم';
}

export function resolveSelectedConversation(
  conversations: ConversationDoc[],
  selectedConversationId: string | null
): ConversationDoc | null {
  if (conversations.length === 0) return null;
  if (selectedConversationId) {
    const matched = conversations.find((c) => c.id === selectedConversationId);
    if (matched) return matched;
  }
  return conversations[0];
}

function extractRawErrorText(error: unknown): string {
  const code = (error as { code?: string })?.code;
  const raw = error instanceof Error ? error.message : String(error || '');
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) {
        return `${code || ''} ${parsed.error}`.trim();
      }
    } catch {
      // Fallback to raw message
    }
  }
  return `${code || ''} ${raw}`.trim();
}

export function classifyMessagingError(error: unknown, lang: Lang): ClassifiedMessagingError {
  const text = extractRawErrorText(error);
  const lower = text.toLowerCase();

  if (text.includes('SELF_CONVERSATION')) {
    return {
      kind: 'validation',
      message:
        lang === 'ar'
          ? 'لا يمكنك فتح محادثة مع نفسك.'
          : 'Vous ne pouvez pas démarrer une conversation avec vous-même.',
    };
  }

  if (text.includes('EMPTY_MESSAGE')) {
    return {
      kind: 'validation',
      message:
        lang === 'ar'
          ? 'يرجى كتابة نص الرسالة قبل الإرسال.'
          : 'Veuillez saisir un message avant l\'envoi.',
    };
  }

  if (
    text.includes('UNAUTHORIZED_CONVERSATION_ACCESS') ||
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    return {
      kind: 'permission',
      message:
        lang === 'ar'
          ? 'ليست لديك صلاحية الوصول إلى هذه المحادثة أو إرسال رسائل فيها.'
          : 'Vous n\'êtes pas autorisé à consulter ou envoyer des messages dans cette conversation.',
    };
  }

  if (
    lower.includes('unavailable') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('failed to fetch') ||
    lower.includes('timeout') ||
    lower.includes('aborted')
  ) {
    return {
      kind: 'network',
      message:
        lang === 'ar'
          ? 'تعذّر الاتصال بالخادم حالياً. تحقق من اتصال الإنترنت وحاول مجدداً.'
          : 'Connexion au serveur impossible pour le moment. Vérifiez votre réseau et réessayez.',
    };
  }

  return {
    kind: 'unknown',
    message:
      lang === 'ar'
        ? 'حدث خطأ غير متوقع أثناء معالجة الرسالة. يرجى المحاولة مرة أخرى.'
        : 'Une erreur est survenue lors du traitement du message. Veuillez réessayer.',
  };
}
