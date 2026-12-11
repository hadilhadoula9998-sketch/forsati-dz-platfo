import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatLocalDate } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  markConversationRead,
  sendMessage,
  subscribeConversations,
  subscribeMessages,
} from '../lib/marketplaceService';
import {
  classifyMessagingError,
  getOtherParticipantName,
  resolveSelectedConversation,
} from '../lib/messaging';
import type { ConversationDoc, MessageDoc } from '../types/marketplace';

export interface MessagesViewProps {
  initialConversations?: ConversationDoc[];
  initialMessages?: MessageDoc[];
  initialConversationsError?: string;
  initialMessagesError?: string;
  initialSendError?: string;
  initialLoadingConversations?: boolean;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  initialConversations = [],
  initialMessages = [],
  initialConversationsError = '',
  initialMessagesError = '',
  initialSendError = '',
  initialLoadingConversations = false,
}) => {
  const {
    lang,
    authReady,
    user,
    publicUser,
    selectedConversationId,
    setSelectedConversationId,
    setActiveTab,
  } = useApp();
  const t = TRANSLATIONS[lang];

  const [conversations, setConversations] = useState<ConversationDoc[]>(initialConversations);
  const [messages, setMessages] = useState<MessageDoc[]>(initialMessages);
  const [loadingConversations, setLoadingConversations] = useState(initialLoadingConversations);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [conversationsError, setConversationsError] = useState(initialConversationsError);
  const [messagesError, setMessagesError] = useState(initialMessagesError);
  const [retryNonce, setRetryNonce] = useState(0);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(initialSendError);

  useEffect(() => {
    if (!authReady || !user?.uid) return;
    setLoadingConversations(true);
    setConversationsError('');
    const unsub = subscribeConversations(
      user.uid,
      (items) => {
        setConversations(items);
        setLoadingConversations(false);
        setConversationsError('');
      },
      (err) => {
        setLoadingConversations(false);
        setConversationsError(classifyMessagingError(err, lang).message);
      }
    );
    return unsub;
  }, [authReady, user?.uid, retryNonce, lang]);

  const activeConv = resolveSelectedConversation(conversations, selectedConversationId);

  useEffect(() => {
    if (activeConv && activeConv.id !== selectedConversationId) {
      setSelectedConversationId(activeConv.id);
    }
  }, [activeConv?.id, selectedConversationId, setSelectedConversationId]);

  useEffect(() => {
    if (!authReady || !user?.uid || !activeConv?.id) {
      setMessages([]);
      setLoadingMessages(false);
      setMessagesError('');
      return;
    }
    setLoadingMessages(true);
    setMessagesError('');
    markConversationRead(activeConv, user.uid).catch((err) => {
      console.warn('Failed to mark conversation read:', err);
    });
    const unsub = subscribeMessages(
      activeConv.id,
      (items) => {
        setMessages(items);
        setLoadingMessages(false);
        setMessagesError('');
      },
      (err) => {
        setLoadingMessages(false);
        setMessagesError(classifyMessagingError(err, lang).message);
      },
      user.uid,
      activeConv.participantIds
    );
    return unsub;
  }, [authReady, user?.uid, activeConv?.id, retryNonce, lang]);

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <MessageSquare className="w-8 h-8 text-teal-600 mx-auto" />
        <p className="text-sm text-slate-600">{t.empty.signInRequired}</p>
        <button
          type="button"
          onClick={() => setActiveTab('auth')}
          className="px-5 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
        >
          {t.actions.signIn}
        </button>
      </div>
    );
  }

  if (!user.emailVerified || !publicUser || publicUser.isAdultConfirmed !== true) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <MessageSquare className="w-8 h-8 text-teal-600 mx-auto" />
        <p className="text-sm text-slate-700">
          {lang === 'ar'
            ? 'يرجى استكمال تأكيد البريد الإلكتروني والأهلية القانونية (18+) قبل استخدام الرسائل.'
            : 'Veuillez finaliser la vérification e-mail et l\'éligibilité (18+) pour accéder à la messagerie.'}
        </p>
        <button
          type="button"
          onClick={() => setActiveTab('eligibility')}
          className="px-5 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold"
        >
          {lang === 'ar' ? 'استكمال تأكيد الأهلية' : 'Compléter l\'activation'}
        </button>
      </div>
    );
  }

  const isSuspended = publicUser.accountStatus === 'suspended';

  const handleSelectConversation = (convId: string) => {
    setSendError('');
    setMessagesError('');
    setSelectedConversationId(convId);
  };

  const handleRetrySubscriptions = () => {
    setConversationsError('');
    setMessagesError('');
    setRetryNonce((n) => n + 1);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !draft.trim()) return;
    if (isSuspended) {
      setSendError(
        lang === 'ar'
          ? 'حسابك موقوف مؤقتاً من طرف الإدارة ولا يمكنك إرسال الرسائل.'
          : 'Votre compte est suspendu ; l\'envoi de messages est bloqué.'
      );
      return;
    }
    setSending(true);
    setSendError('');
    try {
      await sendMessage({
        conversation: activeConv,
        senderId: user.uid,
        senderName: publicUser?.displayName || user.displayName || 'مستخدم',
        body: draft,
      });
      setDraft('');
    } catch (err) {
      setSendError(classifyMessagingError(err, lang).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24">
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[520px]">
        {/* Conversation List */}
        <div className="md:col-span-4 border-b md:border-b-0 md:border-e border-slate-200 divide-y divide-slate-100">
          <div className="p-4 bg-slate-50 font-bold text-sm text-slate-900 flex items-center justify-between gap-2">
            <span>
              {t.nav.messages} ({conversations.length})
            </span>
            {loadingConversations && <Loader2 className="w-4 h-4 text-teal-600 animate-spin" />}
          </div>
          {conversationsError ? (
            <div role="alert" className="p-5 text-center space-y-3 bg-rose-50/70">
              <AlertCircle className="w-5 h-5 text-rose-600 mx-auto" />
              <p className="text-xs text-rose-800">{conversationsError}</p>
              <button
                type="button"
                onClick={handleRetrySubscriptions}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {lang === 'ar' ? 'إعادة المحاولة' : 'Réessayer'}
              </button>
            </div>
          ) : loadingConversations && conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 text-teal-600 animate-spin" />
              <span>{lang === 'ar' ? 'جاري تحميل المحادثات...' : 'Chargement des conversations...'}</span>
            </div>
          ) : conversations.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">{t.empty.noMessages}</p>
          ) : (
            conversations.map((conv) => {
              const unread = conv.unreadBy.includes(user.uid);
              const active = conv.id === activeConv?.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => handleSelectConversation(conv.id)}
                  className={`w-full text-start p-4 transition-colors space-y-1 ${
                    active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm ${unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'}`}>
                      {getOtherParticipantName(conv, user.uid)}
                    </span>
                    {unread && (
                      <span className="text-[11px] font-bold text-teal-700">
                        {lang === 'ar' ? 'جديد' : 'Nouveau'}
                      </span>
                    )}
                  </div>
                  {conv.contextTitle && (
                    <p className="text-[11px] text-teal-700 truncate">{conv.contextTitle}</p>
                  )}
                  <p className="text-xs text-slate-500 truncate">
                    {conv.lastMessage || (lang === 'ar' ? 'ابدأ المحادثة...' : 'Démarrer...')}
                  </p>
                </button>
              );
            })
          )}
        </div>

        {/* Active Chat Thread */}
        <div className="md:col-span-8 flex flex-col">
          {activeConv ? (
            <>
              <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/60">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {getOtherParticipantName(activeConv, user.uid)}
                  </h2>
                  {activeConv.contextTitle && (
                    <p className="text-xs text-slate-500">{activeConv.contextTitle}</p>
                  )}
                </div>
                <span className="text-xs text-slate-500">
                  {activeConv.contextType === 'job'
                    ? t.nav.jobs
                    : activeConv.contextType === 'service'
                      ? t.nav.services
                      : (lang === 'ar' ? 'مباشر' : 'Direct')}
                </span>
              </div>

              <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[380px]">
                {messagesError ? (
                  <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-center space-y-2">
                    <p className="text-xs text-rose-800">{messagesError}</p>
                    <button
                      type="button"
                      onClick={handleRetrySubscriptions}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {lang === 'ar' ? 'إعادة المحاولة' : 'Réessayer'}
                    </button>
                  </div>
                ) : loadingMessages && messages.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 text-teal-600 animate-spin" />
                    <span>{lang === 'ar' ? 'جاري تحميل الرسائل...' : 'Chargement des messages...'}</span>
                  </div>
                ) : messages.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    {lang === 'ar' ? 'لا توجد رسائل بعد في هذه المحادثة.' : 'Aucun message dans cette conversation pour le moment.'}
                  </p>
                ) : (
                  messages.map((msg) => {
                    const mine = msg.senderId === user.uid;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm ${
                            mine
                              ? 'bg-teal-600 text-white'
                              : 'bg-slate-100 text-slate-900'
                          }`}
                        >
                          <p className="whitespace-pre-line">{msg.body}</p>
                        </div>
                        <span className="text-[11px] text-slate-400 mt-1 px-1">
                          {msg.senderName} · {formatLocalDate(msg.createdAt?.toDate ? msg.createdAt.toDate() : null, lang)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {isSuspended && (
                <div className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {lang === 'ar'
                    ? 'حسابك موقوف مؤقتاً — المراسلة معطلة.'
                    : 'Compte suspendu — envoi de messages désactivé.'}
                </div>
              )}
              {sendError && (
                <div role="alert" className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {sendError}
                </div>
              )}

              <form onSubmit={handleSend} className="p-3 border-t border-slate-200 flex gap-2">
                <input
                  type="text"
                  maxLength={2000}
                  disabled={isSuspended}
                  value={draft}
                  onChange={(e) => {
                    if (sendError) setSendError('');
                    setDraft(e.target.value);
                  }}
                  placeholder={lang === 'ar' ? 'اكتب رسالتك هنا...' : 'Écrivez votre message...'}
                  className="flex-1 px-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600 disabled:bg-slate-50"
                />
                <button
                  type="submit"
                  disabled={sending || isSuspended || !draft.trim()}
                  className="px-4 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sending ? (lang === 'ar' ? 'جاري الإرسال...' : 'Envoi...') : t.actions.submit}
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
              {conversationsError ? conversationsError : t.empty.noMessages}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

