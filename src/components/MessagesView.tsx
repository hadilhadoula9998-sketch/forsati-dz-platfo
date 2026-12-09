import React, { useEffect, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatLocalDate } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  markConversationRead,
  sendMessage,
  subscribeConversations,
  subscribeMessages,
} from '../lib/marketplaceService';
import type { ConversationDoc, MessageDoc } from '../types/marketplace';

export const MessagesView: React.FC = () => {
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

  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [messages, setMessages] = useState<MessageDoc[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  useEffect(() => {
    if (!authReady || !user?.uid) return;
    const unsub = subscribeConversations(user.uid, (items) => {
      setConversations(items);
      if (!selectedConversationId && items.length > 0) {
        setSelectedConversationId(items[0].id);
      }
    });
    return unsub;
  }, [authReady, user?.uid]);

  const activeConv = conversations.find((c) => c.id === selectedConversationId) || null;

  useEffect(() => {
    if (!authReady || !user?.uid || !activeConv?.id) {
      setMessages([]);
      return;
    }
    markConversationRead(activeConv, user.uid);
    const unsub = subscribeMessages(activeConv.id, setMessages);
    return unsub;
  }, [authReady, user?.uid, activeConv?.id]);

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

  const getOtherParticipantName = (conv: ConversationDoc) => {
    const idx = conv.participantIds[0] === user.uid ? 1 : 0;
    return conv.participantNames[idx] || 'مستخدم';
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
      setSendError(err instanceof Error ? err.message : 'Message send failed');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24">
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[520px]">
        {/* Conversation List */}
        <div className="md:col-span-4 border-b md:border-b-0 md:border-e border-slate-200 divide-y divide-slate-100">
          <div className="p-4 bg-slate-50 font-bold text-sm text-slate-900">
            {t.nav.messages} ({conversations.length})
          </div>
          {conversations.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center">{t.empty.noMessages}</p>
          ) : (
            conversations.map((conv) => {
              const unread = conv.unreadBy.includes(user.uid);
              const active = conv.id === activeConv?.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedConversationId(conv.id)}
                  className={`w-full text-start p-4 transition-colors space-y-1 ${
                    active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-sm ${unread ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'}`}>
                      {getOtherParticipantName(conv)}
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
                    {getOtherParticipantName(activeConv)}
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
                {messages.map((msg) => {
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
                })}
              </div>

              {isSuspended && (
                <div className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {lang === 'ar'
                    ? 'حسابك موقوف مؤقتاً — المراسلة معطلة.'
                    : 'Compte suspendu — envoi de messages désactivé.'}
                </div>
              )}
              {sendError && (
                <div className="mx-3 mt-2 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {sendError}
                </div>
              )}

              <form onSubmit={handleSend} className="p-3 border-t border-slate-200 flex gap-2">
                <input
                  type="text"
                  maxLength={2000}
                  disabled={isSuspended}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={lang === 'ar' ? 'اكتب رسالتك هنا...' : 'Écrivez votre message...'}
                  className="flex-1 px-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600 disabled:bg-slate-50"
                />
                <button
                  type="submit"
                  disabled={sending || isSuspended || !draft.trim()}
                  className="px-4 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {t.actions.submit}
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
              {t.empty.noMessages}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
