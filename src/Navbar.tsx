import React, { useEffect, useState } from 'react';
import {
  Bell,
  Briefcase,
  Check,
  Code2,
  Home,
  LogOut,
  MessageSquare,
  ShieldCheck,
  Smartphone,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react';
import { useApp, type ActiveTab } from '../context/AppContext';
import { TRANSLATIONS } from '../data/i18n';
import { auth, signOut } from '../lib/firebase';
import { markNotificationRead } from '../lib/marketplaceService';
import {
  PUSH_WORKER_SCOPE,
  attachForegroundPushListener,
  enableWebPush,
  showWebPushNotification,
} from '../lib/pushNotifications';
import { enableStandardWebPush, isIOSDevice, isIOSInstalledPwa } from '../lib/standardWebPush';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAControls';

export const Navbar: React.FC = () => {
  const {
    lang,
    setLang,
    activeTab,
    setActiveTab,
    user,
    isAdmin,
    publicUser,
    notifications,
  } = useApp();
  const t = TRANSLATIONS[lang];
  const [showNotifs, setShowNotifs] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<'idle' | 'enabled' | 'denied' | 'unsupported' | 'error'>('idle');
  const [pushErrorCode, setPushErrorCode] = useState('');
  const [pushErrorDetail, setPushErrorDetail] = useState('');

  const unreadNotifs = notifications.filter((n) => !n.read).length;

  const primaryLinks: { id: ActiveTab; label: string }[] = [
    { id: 'home', label: t.nav.home },
    { id: 'jobs', label: t.nav.jobs },
    { id: 'services', label: t.nav.services },
    { id: 'matching', label: t.nav.matching },
    { id: 'messages', label: t.nav.messages },
  ];

  useEffect(() => {
    if (!user || isIOSDevice()) return;
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    navigator.serviceWorker
      .getRegistration(PUSH_WORKER_SCOPE)
      .then(async (reg) => {
        if (cancelled || !reg?.active) return;
        unsubscribe = await attachForegroundPushListener((payload) => {
          void showWebPushNotification(payload);
        });
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (unsubscribe) unsubscribe();
    };
  }, [user]);

  const handleEnablePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushStatus('idle');
    setPushErrorCode('');
    setPushErrorDetail('');

    try {
      const result = isIOSDevice()
        ? (isIOSInstalledPwa() ? await enableStandardWebPush() : 'unsupported')
        : await enableWebPush((payload) => {
            void showWebPushNotification(payload);
          });

      setPushStatus(result);
    } catch (error) {
      const code = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'PUSH_UNKNOWN_ERROR';
      const cause = error instanceof Error ? error.cause : undefined;
      console.error('[FORSATI_PUSH]', {
        code,
        errorName: error instanceof Error ? error.name : typeof error,
        causeName: cause instanceof Error ? cause.name : undefined,
        causeMessage: cause instanceof Error ? cause.message : undefined,
        secureContext: window.isSecureContext,
        serviceWorkerAvailable: 'serviceWorker' in navigator,
        pushManagerAvailable: 'PushManager' in window,
        standalone: window.matchMedia('(display-mode: standalone)').matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true,
      });
      setPushErrorCode(code);
      setPushErrorDetail(cause instanceof Error ? cause.message.slice(0, 180) : '');
      setPushStatus('error');
    } finally {
      setPushBusy(false);
    }
  };
  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('home');
  };

  return (
    <>
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 safe-top">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-600 rounded-md"
          >
            <BrandLogo className="w-8 h-8 shrink-0" />
            <span>{t.brand}</span>
          </button>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav className="hidden lg:flex items-center gap-6" aria-label="Main navigation">
            {primaryLinks.map((link) => {
              const active = activeTab === link.id;
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => setActiveTab(link.id)}
                  className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    active
                      ? 'border-teal-600 text-teal-700 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                {t.nav.dashboard}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('auth')}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
              >
                {t.actions.signIn}
              </button>
            )}
          </div>
        </div>

        {/* Secondary Workspace Toolbar (outside top bar 3-zone contract) */}
        <div className="bg-slate-50 border-t border-slate-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 overflow-x-auto">
              <button
                type="button"
                onClick={() => setLang(lang === 'ar' ? 'fr' : 'ar')}
                className="font-semibold text-slate-700 hover:text-teal-700 whitespace-nowrap shrink-0 py-1"
              >
                {t.actions.switchLang}
              </button>

              {user && (
                <>
                  <span className="text-slate-300" aria-hidden="true">|</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 ${
                      activeTab === 'profile' ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                    {publicUser?.displayName || user.displayName || t.nav.profile}
                  </button>
                </>
              )}

              {isAdmin && (
                <>
                  <span className="text-slate-300" aria-hidden="true">|</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 ${
                      activeTab === 'admin' ? 'text-teal-700 font-semibold' : 'text-slate-700 hover:text-teal-700'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
                    {t.nav.admin}
                  </button>
                </>
              )}

              <span className="text-slate-300" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setActiveTab('developer')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 ${
                  activeTab === 'developer' ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                {t.nav.developer}
              </button>

              <span className="text-slate-300" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setActiveTab('release')}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 py-1 ${
                  activeTab === 'release' ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {lang === 'ar' ? 'الجاهزية للموبايل' : 'Mobile & Release'}
              </button>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <PWAInstallButton lang={lang} />
              {user && (
                <div className="flex flex-col items-end gap-0.5">
                  <button
                    type="button"
                    onClick={handleEnablePush}
                    disabled={pushBusy || pushStatus === 'enabled'}
                    className="px-2.5 py-1.5 rounded-lg border border-teal-200 bg-white text-teal-700 hover:bg-teal-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    {pushBusy
                      ? (lang === 'ar' ? 'جارٍ التفعيل…' : 'Activation…')
                      : pushStatus === 'enabled'
                        ? (lang === 'ar' ? 'الإشعارات مفعّلة' : 'Notifications enabled')
                        : (lang === 'ar' ? 'تفعيل إشعارات الهاتف' : 'Enable push notifications')}
                  </button>
                  {pushStatus !== 'idle' && pushStatus !== 'enabled' && (
                    <span role="status" className="text-[10px] text-rose-600">
                      {pushStatus === 'denied'
                        ? (lang === 'ar' ? 'تم رفض الإذن' : 'Permission denied')
                        : pushStatus === 'unsupported'
                          ? (lang === 'ar'
                            ? (isIOSDevice()
                              ? 'على iPhone: أضف فرصتي إلى الشاشة الرئيسية وافتحه من الأيقونة؛ تتطلب الإشعارات iOS 16.4 أو أحدث.'
                              : 'غير مدعوم على هذا المتصفح')
                            : (isIOSDevice()
                              ? 'On iPhone, add Forsati to the Home Screen and open it there; push requires iOS 16.4 or later.'
                              : 'Not supported in this browser'))
                          : (lang === 'ar'
                            ? ({
                                WEB_PUSH_VAPID_KEY_NOT_CONFIGURED: 'مفتاح Web Push العام غير مضبوط في إعدادات البناء.',
                                WEB_PUSH_WORKER_MISSING: 'لم يتم العثور على عامل إشعارات الويب.',
                                WEB_PUSH_WORKER_ACTIVATION_TIMEOUT: 'تأخر تشغيل عامل إشعارات الويب؛ حدّث الصفحة وحاول مجدداً.',
                                WEB_PUSH_WORKER_REDUNDANT: 'تعذر تشغيل عامل إشعارات الويب؛ أعد تحميل التطبيق.',
                                WEB_PUSH_SUBSCRIPTION_INVALID: 'تعذر قراءة بيانات اشتراك الإشعارات من المتصفح.',
                                INVALID_WEB_PUSH_SUBSCRIPTION: 'بيانات اشتراك الإشعارات غير صالحة.',
                                WEB_PUSH_REQUEST_FAILED: 'تعذر حفظ اشتراك إشعارات iPhone.',
                                VAPID_KEY_NOT_CONFIGURED: 'مفتاح إشعارات الويب غير مضبوط في إعدادات البناء.',
                                PUSH_REQUIRES_HTTPS: 'يلزم فتح الموقع عبر اتصال HTTPS آمن.',
                                PUSH_FIREBASE_UNSUPPORTED: 'هذا المتصفح أو وضع التصفح لا يدعم Firebase Web Push.',
                                PUSH_WORKER_REGISTER_FAILED: 'تعذر تسجيل خدمة الإشعارات؛ تحقق من ملف الخدمة واتصال الموقع.',
                                PUSH_WORKER_SECURITY_ERROR: 'رفض المتصفح تسجيل الخدمة لأسباب أمنية أو بسبب نطاق الخدمة.',
                                PUSH_WORKER_NOT_ALLOWED: 'المتصفح منع تسجيل خدمة الإشعارات؛ تحقق من إعدادات الموقع.',
                                PUSH_WORKER_INVALID_STATE: 'حالة خدمة الإشعارات غير صالحة؛ أغلق الصفحة وأعد فتحها.',
                                PUSH_WORKER_INVALID_URL_OR_SCOPE: 'عنوان أو نطاق ملف خدمة الإشعارات غير صالح.',
                                PUSH_WORKER_SCRIPT_EVALUATION_FAILED: 'تعذر تشغيل ملف خدمة الإشعارات بسبب حظر السكربت أو سياسة CSP.',
                                PUSH_WORKER_TYPE_ERROR: 'رفض Chrome تسجيل ملف خدمة الإشعارات بسبب خطأ في العنوان أو الاستجابة؛ راجع التفاصيل أدناه.',
                                PUSH_WORKER_SCRIPT_UNAVAILABLE: 'ملف خدمة Firebase غير متاح أو أن الخادم أعاد صفحة HTML بدل ملف JavaScript.',
                                PUSH_WORKER_NETWORK_ERROR: 'تعذر تحميل ملف خدمة Firebase بسبب اتصال الشبكة؛ تحقق من اتصال الهاتف ثم أعد المحاولة.',
                                PUSH_OFFLINE: 'لا يوجد اتصال بالإنترنت؛ تحقق من الشبكة ثم أعد المحاولة.',
                                PUSH_WORKER_ACTIVATION_TIMEOUT: 'تأخر تشغيل خدمة الإشعارات. حدّث الصفحة وأعد المحاولة.',
                                PUSH_WORKER_MISSING: 'لم يتم العثور على خدمة الإشعارات.',
                                PUSH_FCM_TOKEN_FAILED: 'تعذر إنشاء رمز الإشعارات من Firebase.',
                                PUSH_TOKEN_REGISTRATION_FAILED: 'تم طلب الإذن لكن تعذر حفظ رمز الهاتف في الخادم.',
                                PUSH_STORAGE_UNAVAILABLE: 'خدمة حفظ رموز الإشعارات غير متاحة على الخادم.',
                                PUSH_SENDER_UNAVAILABLE: 'إعدادات إرسال Firebase غير مكتملة على الخادم.',
                                AUTH_REQUIRED: 'انتهت جلسة الدخول؛ سجّل الدخول مجدداً.',
                              } as Record<string, string>)[pushErrorCode] || `تعذر التفعيل (\u200e${pushErrorCode || 'خطأ غير معروف'}).`
                            : `Could not enable (${pushErrorCode || 'unknown error'}).`)}{pushErrorDetail && <span className="block max-w-[260px] break-words">{pushErrorDetail}</span>}
                    </span>
                  )}
                </div>
              )}

              {user && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowNotifs((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    aria-label="Notifications"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span className="tabular-nums font-semibold">{unreadNotifs}</span>
                  </button>

                  {showNotifs && (
                    <div className="absolute end-0 mt-2 w-80 max-w-[90vw] rounded-xl bg-white border border-slate-200 shadow-lg p-3 z-50 space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="font-bold text-slate-900 text-xs">
                          {lang === 'ar' ? 'الإشعارات' : 'Notifications'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowNotifs(false)}
                          className="text-slate-500 hover:text-slate-900 text-xs"
                        >
                          {t.actions.cancel}
                        </button>
                      </div>
                      {notifications.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          {t.empty.noNotifications}
                        </p>
                      ) : (
                        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                          {notifications.slice(0, 8).map((n) => (
                            <div
                              key={n.id}
                              className={`py-2.5 text-xs space-y-1 ${n.read ? 'opacity-65' : ''}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-semibold text-slate-900">
                                  {lang === 'ar' ? n.titleAr : n.titleFr}
                                </p>
                                {!n.read && (
                                  <button
                                    type="button"
                                    onClick={() => markNotificationRead(n.id)}
                                    className="text-teal-700 hover:underline shrink-0 inline-flex items-center gap-0.5"
                                    title={lang === 'ar' ? 'تحديد كمقروء' : 'Marquer lu'}
                                  >
                                    <Check className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              <p className="text-slate-600">{lang === 'ar' ? n.bodyAr : n.bodyFr}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {user && (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-rose-700 whitespace-nowrap shrink-0 py-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t.actions.signOut}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Fixed Bottom Navigation (<= 15% mobile viewport height, 44px+ hitboxes) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 min-h-[3.75rem] safe-bottom"
        aria-label="Mobile navigation"
      >
        {[
          { id: 'home' as ActiveTab, label: t.nav.home, icon: Home },
          { id: 'jobs' as ActiveTab, label: t.nav.jobs, icon: Briefcase },
          { id: 'services' as ActiveTab, label: t.nav.services, icon: Wrench },
          { id: 'matching' as ActiveTab, label: t.nav.matching, icon: Sparkles },
          { id: 'messages' as ActiveTab, label: t.nav.messages, icon: MessageSquare },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-teal-700 font-semibold' : 'text-slate-600'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate max-w-[68px]">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
};
