import React, { useEffect, useState } from 'react';
import { KeyRound, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import { isNativeMobileRuntime, isStandalonePWA } from '../hooks/useMobileBridge';
import {
  auth,
  createUserWithEmailAndPassword,
  getRedirectResult,
  googleProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
} from '../lib/firebase';
import { fetchUserBundle } from '../lib/marketplaceService';
import type { CapabilityRole } from '../types/marketplace';

export const AuthView: React.FC = () => {
  const { lang, setActiveTab, refreshUserData, refreshFavorites } = useApp();
  const t = TRANSLATIONS[lang];

  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [wilayaCode, setWilayaCode] = useState('16');
  const [selectedRoles, setSelectedRoles] = useState<CapabilityRole[]>(['job_seeker', 'customer']);
  const [isAdult, setIsAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then(async (cred) => {
        if (!active || !cred?.user) return;
        const bundle = await fetchUserBundle(cred.user.uid);
        await refreshUserData();
        await refreshFavorites();
        if (!bundle.publicUser || bundle.publicUser.isAdultConfirmed !== true) {
          setActiveTab('eligibility');
        } else {
          setActiveTab('dashboard');
        }
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Redirect sign-in failed');
        }
      });
    return () => {
      active = false;
    };
  }, [refreshFavorites, refreshUserData, setActiveTab]);

  const toggleRole = (role: CapabilityRole) => {
    setSelectedRoles((prev) =>
      prev.includes(role)
        ? prev.length > 1
          ? prev.filter((r) => r !== role)
          : prev
        : [...prev, role]
    );
  };

  const handleGoogleAuth = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      if (isNativeMobileRuntime() || isStandalonePWA()) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      const cred = await signInWithPopup(auth, googleProvider);
      const bundle = await fetchUserBundle(cred.user.uid);
      await refreshUserData();
      await refreshFavorites();
      if (!bundle.publicUser || bundle.publicUser.isAdultConfirmed !== true) {
        setActiveTab('eligibility');
      } else {
        setActiveTab('dashboard');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim());
        setInfoMsg(
          lang === 'ar'
            ? 'تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.'
            : 'Un lien de réinitialisation a été envoyé à votre adresse e-mail.'
        );
      } else if (mode === 'register') {
        if (!isAdult) {
          setErrorMsg(
            lang === 'ar'
              ? 'يجب تأكيد أن عمرك 18 سنة فما فوق للتسجيل.'
              : 'Vous devez confirmer avoir 18 ans ou plus.'
          );
          setBusy(false);
          return;
        }
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const cleanDisplayName = displayName.trim().slice(0, 80);
        if (cleanDisplayName.length >= 2) {
          await updateProfile(cred.user, { displayName: cleanDisplayName }).catch(() => undefined);
        }
        try {
          sessionStorage.setItem(
            'forsati_onboarding_draft',
            JSON.stringify({
              uid: cred.user.uid,
              displayName: cleanDisplayName,
              wilayaCode,
              capabilities: selectedRoles,
            })
          );
        } catch {
          // Ignore storage quota errors
        }
        await sendEmailVerification(cred.user);
        setInfoMsg(
          lang === 'ar'
            ? 'تم إنشاء الحساب وإرسال رسالة تأكيد البريد الإلكتروني. بعد تأكيد بريدك، قم بتسجيل الدخول لاستكمال تأكيد الأهلية (18+) وتفعيل ملفك.'
            : 'Compte créé et e-mail de vérification envoyé. Après confirmation de votre e-mail, connectez-vous pour finaliser l\'activation (18+).'
        );
      } else {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        await refreshUserData();
        await refreshFavorites();
        if (!cred.user.emailVerified) {
          setActiveTab('eligibility');
          return;
        }
        const bundle = await fetchUserBundle(cred.user.uid);
        if (!bundle.publicUser || bundle.publicUser.isAdultConfirmed !== true) {
          setActiveTab('eligibility');
        } else {
          setActiveTab('dashboard');
        }
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      if (code === 'auth/email-already-in-use') {
        setErrorMsg(
          lang === 'ar'
            ? 'هذا البريد الإلكتروني لديه حساب بالفعل. اختر «تسجيل الدخول» بدلاً من «حساب جديد»، أو استخدم «نسيت كلمة المرور» إذا لم تتذكرها.'
            : 'Cette adresse e-mail possède déjà un compte. Choisissez « Connexion » au lieu de « Inscription », ou utilisez « Mot de passe oublié ».'
        );
      } else if (msg.includes('operation-not-allowed')) {
        setErrorMsg(
          lang === 'ar'
            ? 'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل في إعدادات Firebase Console حالياً. يرجى تفعيله من لوحة Firebase أو استخدام الدخول السريع عبر Google أدناه.'
            : 'La connexion e-mail/mot de passe n\'est pas encore activée dans la console Firebase. Activez-la ou utilisez la connexion Google ci-dessous.'
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-12 pb-24">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900">
            {mode === 'login'
              ? (lang === 'ar' ? 'تسجيل الدخول إلى فرصتي DZ' : 'Connexion à FORSATI DZ')
              : mode === 'register'
                ? (lang === 'ar' ? 'إنشاء حساب مهني جديد' : 'Créer un compte professionnel')
                : (lang === 'ar' ? 'استعادة كلمة المرور' : 'Réinitialiser le mot de passe')}
          </h1>
          <p className="text-sm text-slate-600">
            {lang === 'ar'
              ? 'مخصص للبالغين 18 سنة فما فوق في الجزائر.'
              : 'Réservé aux adultes de 18 ans et plus.'}
          </p>
        </div>

        {/* Google Sign-In Primary Flow */}
        <button
          type="button"
          disabled={busy}
          onClick={handleGoogleAuth}
          className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-60"
        >
          <ShieldCheck className="w-4 h-4 text-teal-400" />
          <span>
            {lang === 'ar' ? 'المتابعة باستخدام حساب Google' : 'Continuer avec Google'}
          </span>
        </button>

        <div className="flex items-center gap-3 text-xs text-slate-400">
          <div className="flex-1 h-px bg-slate-200" />
          <span>{lang === 'ar' ? 'أو بالبريد الإلكتروني' : 'ou par e-mail'}</span>
          <div className="flex-1 h-px bg-slate-200" />
        </div>

        {/* Mode Switch */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
              mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {t.actions.signIn}
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
              mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {lang === 'ar' ? 'حساب جديد' : 'Inscription'}
          </button>
          <button
            type="button"
            onClick={() => setMode('reset')}
            className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors ${
              mode === 'reset' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {lang === 'ar' ? 'نسيت كلمة المرور' : 'Mot de passe'}
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
            {errorMsg}
          </div>
        )}
        {infoMsg && (
          <div className="p-3 rounded-lg border border-teal-200 bg-teal-50 text-teal-900 text-xs">
            {infoMsg}
          </div>
        )}

        <form onSubmit={handleEmailAuth} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {lang === 'ar' ? 'الاسم الكامل / اسم المؤسسة' : 'Nom complet / Entreprise'}
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {lang === 'ar' ? 'الولاية' : 'Wilaya'}
                </label>
                <select
                  value={wilayaCode}
                  onChange={(e) => setWilayaCode(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 bg-white"
                >
                  {ALGERIA_WILAYAS.map((w) => (
                    <option key={w.code} value={w.code}>
                      {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-2">
                  {lang === 'ar' ? 'الأدوار المهنية (يمكن اختيار أكثر من دور)' : 'Rôles professionnels (choix multiple)'}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(['job_seeker', 'employer', 'freelancer', 'craftsperson', 'customer'] as CapabilityRole[]).map(
                    (role) => {
                      const active = selectedRoles.includes(role);
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => toggleRole(role)}
                          className={`px-3 py-2 rounded-lg border text-xs font-medium text-start transition-colors ${
                            active
                              ? 'border-teal-600 bg-teal-50 text-teal-800'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {t.roles[role]}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'البريد الإلكتروني' : 'Adresse e-mail'}
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full ps-9 pe-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600"
              />
            </div>
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'كلمة المرور' : 'Mot de passe'}
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full ps-9 pe-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>
          )}

          {mode === 'register' && (
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                required
                checked={isAdult}
                onChange={(e) => setIsAdult(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600"
              />
              <span>
                {lang === 'ar'
                  ? 'أقر أن عمري 18 سنة فما فوق (إقرار ذاتي إلزامي) وأوافق على استخدام المنصة بمسؤولية.'
                  : 'Je confirme avoir 18 ans ou plus (déclaration obligatoire) et m\'engage à utiliser la plateforme de manière responsable.'}
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 transition-colors disabled:opacity-60"
          >
            {mode === 'register' && <UserPlus className="w-4 h-4" />}
            <span>
              {busy
                ? (lang === 'ar' ? 'جاري المعالجة...' : 'Traitement...')
                : mode === 'login'
                  ? t.actions.signIn
                  : mode === 'register'
                    ? (lang === 'ar' ? 'إنشاء الحساب' : 'Créer le compte')
                    : (lang === 'ar' ? 'إرسال رابط الاستعادة' : 'Envoyer le lien')}
            </span>
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-500">
          <button type="button" onClick={() => setActiveTab('privacy')} className="hover:text-teal-700 hover:underline">
            {t.nav.privacy}
          </button>
          <button type="button" onClick={() => setActiveTab('terms')} className="hover:text-teal-700 hover:underline">
            {t.nav.terms}
          </button>
          <button type="button" onClick={() => setActiveTab('support')} className="hover:text-teal-700 hover:underline">
            {t.nav.support}
          </button>
        </div>
      </div>
    </div>
  );
};
