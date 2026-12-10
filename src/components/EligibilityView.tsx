import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, LogOut, MailCheck, ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import { auth, sendEmailVerification, signOut } from '../lib/firebase';
import { ensureUserInitialized } from '../lib/marketplaceService';
import type { CapabilityRole } from '../types/marketplace';

export const EligibilityView: React.FC = () => {
  const { lang, user, publicUser, refreshUserData, refreshFavorites, setActiveTab } = useApp();
  const t = TRANSLATIONS[lang];

  const loadDraft = () => {
    try {
      const raw = sessionStorage.getItem('forsati_onboarding_draft');
      if (!raw || !user?.uid) return null;
      const parsed = JSON.parse(raw) as {
        uid?: string;
        displayName?: string;
        wilayaCode?: string;
        capabilities?: CapabilityRole[];
      };
      return parsed.uid === user.uid ? parsed : null;
    } catch {
      return null;
    }
  };
  const draft = loadDraft();

  const [displayName, setDisplayName] = useState(
    draft?.displayName || user?.displayName || user?.email?.split('@')[0] || ''
  );
  const [wilayaCode, setWilayaCode] = useState(draft?.wilayaCode || '16');
  const [selectedRoles, setSelectedRoles] = useState<CapabilityRole[]>(
    draft?.capabilities && draft.capabilities.length > 0 ? draft.capabilities : ['job_seeker', 'customer']
  );
  const [isAdult, setIsAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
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

  if (publicUser && publicUser.isAdultConfirmed === true) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <CheckCircle2 className="w-8 h-8 text-teal-600 mx-auto" />
        <h1 className="text-xl font-bold text-slate-900">
          {lang === 'ar' ? 'حسابك مفعل ومؤهل (18+)' : 'Compte activé et éligible (18+)'}
        </h1>
        <button
          type="button"
          onClick={() => setActiveTab('dashboard')}
          className="px-5 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold"
        >
          {t.nav.dashboard}
        </button>
      </div>
    );
  }

  const toggleRole = (role: CapabilityRole) => {
    setSelectedRoles((prev) =>
      prev.includes(role)
        ? prev.length > 1
          ? prev.filter((r) => r !== role)
          : prev
        : [...prev, role]
    );
  };

  const handleReloadVerification = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await user.reload();
      await refreshUserData();
      if (!auth.currentUser?.emailVerified) {
        setInfoMsg(
          lang === 'ar'
            ? 'البريد الإلكتروني لم يُؤكد بعد. يرجى النقر على الرابط في بريدك ثم المحاولة مجدداً.'
            : 'E-mail non encore vérifié. Cliquez sur le lien reçu puis réessayez.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification check failed');
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    setBusy(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      await sendEmailVerification(user);
      setInfoMsg(
        lang === 'ar'
          ? 'تم إرسال رسالة تأكيد جديدة إلى بريدك الإلكتروني.'
          : 'Un nouvel e-mail de vérification a été envoyé.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to send verification email');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    if (!isAdult) {
      setErrorMsg(
        lang === 'ar'
          ? 'يجب تأكيد الإقرار بأن عمرك 18 سنة فما فوق لتفعيل حسابك والوصول إلى خدمات التوظيف والعمل الحر.'
          : 'Vous devez confirmer avoir 18 ans ou plus pour activer votre compte et accéder aux services.'
      );
      return;
    }

    setBusy(true);
    try {
      await ensureUserInitialized({
        uid: user.uid,
        email: user.email || '',
        displayName: displayName.trim() || user.displayName || 'مستخدم فرصتي',
        isAdultConfirmed: true,
        capabilities: selectedRoles,
        wilayaCode,
      });
      try {
        sessionStorage.removeItem('forsati_onboarding_draft');
      } catch {
        // Ignore storage errors
      }
      await refreshUserData();
      await refreshFavorites();
      setActiveTab('dashboard');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Activation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto px-4 py-12 pb-24">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-bold text-slate-900">
            {lang === 'ar'
              ? 'تأكيد الأهلية القانونية واستكمال التسجيل (18+)'
              : 'Confirmation d\'éligibilité et activation (18+)'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {lang === 'ar'
              ? 'قبل التقديم للوظائف أو نشر العروض أو طلب الخدمات أو المراسلة، يجب استكمال ملفك وتأكيد استيفاء شرط السن القانوني (18 سنة فما فوق).'
              : 'Avant de postuler, publier des annonces, demander un service ou envoyer des messages, complétez votre profil et confirmez avoir 18 ans ou plus.'}
          </p>
        </div>

        {!user.emailVerified ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-bold">
                <MailCheck className="w-4 h-4" />
                <span>
                  {lang === 'ar' ? 'مطلوب تأكيد البريد الإلكتروني أولاً' : 'Vérification e-mail requise'}
                </span>
              </div>
              <p>
                {lang === 'ar'
                  ? `يرجى فتح بريدك (${user.email}) وتأكيد الحساب قبل تفعيل الأهلية.`
                  : `Veuillez ouvrir votre boîte (${user.email}) et confirmer votre adresse avant l'activation.`}
              </p>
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
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleReloadVerification}
                className="px-4 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
              >
                {lang === 'ar' ? 'تحققت من بريدي، متابعة' : 'J\'ai vérifié mon e-mail'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleResendVerification}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {lang === 'ar' ? 'إعادة إرسال رابط التفعيل' : 'Renvoyer le lien'}
              </button>
            </div>
          </div>
        ) : publicUser && publicUser.isAdultConfirmed === false ? (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs space-y-2">
            <div className="flex items-center gap-2 font-bold">
              <ShieldAlert className="w-4 h-4" />
              <span>
                {lang === 'ar' ? 'الحساب غير مؤهل (18+ غير مؤكد)' : 'Compte non éligible (18+ non confirmé)'}
              </span>
            </div>
            <p>
              {lang === 'ar'
                ? 'تم إنشاء هذا السجل دون تأكيد الأهلية. وفق قواعد الأمان الصارمة لا يمكن تعديل هذا الحقل ذاتياً؛ يرجى التواصل مع الإدارة للمراجعة.'
                : 'Ce profil ne dispose pas de confirmation de majorité. Conformément aux règles de sécurité, ce champ est verrouillé et nécessite une vérification administrative.'}
            </p>
          </div>
        ) : (
          <form onSubmit={handleCompleteOnboarding} className="space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
                {errorMsg}
              </div>
            )}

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
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200"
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
                {lang === 'ar' ? 'الأدوار المهنية' : 'Rôles professionnels'}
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

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-slate-600">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {lang === 'ar'
                    ? 'هذا إقرار ذاتي إلزامي بالسن القانوني. لا تطلب المنصة رفع وثائق هوية رسمية، ويخضع أي تصريح غير صحيح لتعليق الحساب.'
                    : 'Déclaration sur l\'honneur obligatoire. Aucune pièce d\'identité n\'est collectée ; toute fausse déclaration entraîne la suspension du compte.'}
                </span>
              </div>
              <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={isAdult}
                  onChange={(e) => setIsAdult(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600"
                />
                <span>
                  {lang === 'ar'
                    ? 'أقر صراحةً بأن عمري 18 سنة فما فوق وأوافق على شروط الاستخدام المسؤول.'
                    : 'Je confirme explicitement avoir 18 ans ou plus et j\'accepte les règles d\'utilisation.'}
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={async () => {
                  await signOut(auth);
                  setActiveTab('home');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <LogOut className="w-3.5 h-3.5" />
                {t.actions.signOut}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60"
              >
                {busy
                  ? '...'
                  : (lang === 'ar' ? 'تأكيد الأهلية وتفعيل الحساب' : 'Confirmer et activer le compte')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
