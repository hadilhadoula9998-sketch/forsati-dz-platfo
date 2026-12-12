import React, { useEffect, useState } from 'react';
import { Download, FileUp, KeyRound, Lock, Save, ShieldAlert, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  auth,
  EmailAuthProvider,
  googleProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
} from '../lib/firebase';
import {
  deleteAccountAndPersonalData,
  downloadUserCVBlob,
  replaceUserCV,
  updateProfessionalProfile,
  updateUserAccount,
  type AccountDeletionClientStage,
} from '../lib/marketplaceService';
import { CVValidationError } from '../lib/fileValidation';
import type {
  AvailabilityStatus,
  CapabilityRole,
  EmploymentType,
  VisibilityMode,
} from '../types/marketplace';

export const ProfileView: React.FC = () => {
  const { lang, user, publicUser, privateInfo, profile, refreshUserData, setActiveTab } = useApp();
  const t = TRANSLATIONS[lang];

  const [displayName, setDisplayName] = useState('');
  const [wilayaCode, setWilayaCode] = useState('16');
  const [commune, setCommune] = useState('');
  const [headline, setHeadline] = useState('');
  const [bio, setBio] = useState('');
  const [visibility, setVisibility] = useState<VisibilityMode>('public');
  const [capabilities, setCapabilities] = useState<CapabilityRole[]>(['job_seeker']);

  // Private PII
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [cvFileName, setCvFileName] = useState('');
  const [cvStoragePath, setCvStoragePath] = useState('');
  const [cvSha256, setCvSha256] = useState('');

  // Professional profile
  const [skillsText, setSkillsText] = useState('');
  const [qualifications, setQualifications] = useState('');
  const [experienceYears, setExperienceYears] = useState(0);
  const [availability, setAvailability] = useState<AvailabilityStatus>('immediate');
  const [preferredTypes, setPreferredTypes] = useState<EmploymentType[]>(['permanent']);
  const [expLine, setExpLine] = useState('');
  const [eduLine, setEduLine] = useState('');
  const [certLine, setCertLine] = useState('');
  const [portLine, setPortLine] = useState('');

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Account deletion state
  const [deleteAck, setDeleteAck] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deletingStage, setDeletingStage] = useState<AccountDeletionClientStage | null>(null);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    if (publicUser) {
      setDisplayName(publicUser.displayName || '');
      setWilayaCode(publicUser.wilayaCode || '16');
      setCommune(publicUser.commune || '');
      setHeadline(publicUser.headline || '');
      setBio(publicUser.bio || '');
      setVisibility(publicUser.visibility || 'public');
      setCapabilities(publicUser.capabilities || ['job_seeker']);
    }
    if (privateInfo) {
      setPhone(privateInfo.phone || '');
      setAddress(privateInfo.address || '');
      setCvFileName(privateInfo.cvFileName || '');
      setCvStoragePath(privateInfo.cvStoragePath || '');
      setCvSha256(privateInfo.cvSha256 || '');
    }
    if (profile) {
      setSkillsText(profile.skills.join(', '));
      setQualifications(profile.qualifications || '');
      setExperienceYears(profile.experienceYears || 0);
      setAvailability(profile.availability || 'immediate');
      setPreferredTypes(profile.preferredTypes || ['permanent']);
      setExpLine(profile.experiences?.map((e) => `${e.role} @ ${e.company} (${e.period})`).join('\n') || '');
      setEduLine(profile.education?.map((e) => `${e.degree} — ${e.institution} (${e.year})`).join('\n') || '');
      setCertLine(profile.certificates?.map((c) => `${c.title} — ${c.issuer} (${c.year})`).join('\n') || '');
      setPortLine(profile.portfolioItems?.map((p) => `${p.title}: ${p.description}`).join('\n') || '');
    }
  }, [publicUser, privateInfo, profile]);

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

  if (!user.emailVerified || !publicUser || publicUser.isAdultConfirmed !== true) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-sm text-slate-700">
          {lang === 'ar'
            ? 'يرجى استكمال تأكيد البريد الإلكتروني والأهلية القانونية (18+) قبل تعديل الملف المهني.'
            : 'Veuillez finaliser la vérification e-mail et l\'éligibilité (18+) avant de modifier votre profil.'}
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

  const toggleCapability = (role: CapabilityRole) => {
    setCapabilities((prev) =>
      prev.includes(role)
        ? prev.length > 1
          ? prev.filter((r) => r !== role)
          : prev
        : [...prev, role]
    );
  };

  const togglePreferredType = (empType: EmploymentType) => {
    setPreferredTypes((prev) =>
      prev.includes(empType) ? prev.filter((x) => x !== empType) : [...prev, empType]
    );
  };

  const handleCVUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || isSuspended) return;
    setUploading(true);
    setStatusMsg('');
    try {
      const previousPath = cvStoragePath || privateInfo?.cvStoragePath || '';
      const res = await replaceUserCV({
        uid: user.uid,
        file,
        previousStoragePath: previousPath,
      });
      setCvFileName(res.fileName);
      setCvStoragePath(res.storagePath);
      setCvSha256(res.sha256);
      await refreshUserData();
setStatusMsg(
  lang === 'ar'
    ? res.oldCvDeleted
      ? 'تم التحقق من الملف وتحديث سيرتك الذاتية بنجاح.'
      : 'تم تحديث سيرتك الذاتية، لكن تعذر تنظيف الملف القديم. يرجى إعادة المحاولة لاحقاً.'
    : res.oldCvDeleted
      ? 'Signature vérifiée et CV mis à jour avec succès.'
      : 'CV mis à jour, mais le nettoyage de l’ancien fichier a échoué. Veuillez réessayer plus tard.'
);

    } catch (err) {
      const code = err instanceof CVValidationError ? err.code : err instanceof Error ? err.message : '';
      if (code === 'INVALID_FILE_TYPE') {
        setStatusMsg(lang === 'ar' ? 'يُسمح فقط بملفات PDF أو Word.' : 'Seuls les fichiers PDF ou Word sont acceptés.');
      } else if (code === 'INVALID_FILE_SIGNATURE') {
        setStatusMsg(
          lang === 'ar'
            ? 'محتوى الملف لا يطابق صيغة PDF أو Word المطلوبة.'
            : 'Le contenu du fichier ne correspond pas au format PDF ou Word déclaré.'
        );
      } else if (code === 'EMPTY_FILE') {
        setStatusMsg(lang === 'ar' ? 'الملف فارغ ولا يمكن رفعه.' : 'Le fichier est vide.');
      } else if (code === 'FILE_TOO_LARGE') {
        setStatusMsg(lang === 'ar' ? 'الحد الأقصى لحجم الملف 5 ميغابايت.' : 'Taille maximale autorisée : 5 Mo.');
      } else {
        setStatusMsg(err instanceof Error ? err.message : 'Upload error');
      }
    } finally {
      setUploading(false);
    }
  };

  const handleCVDownload = async () => {
    if (!cvStoragePath) return;
    setStatusMsg('');
    try {
      const blob = await downloadUserCVBlob(cvStoragePath);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = cvFileName || 'cv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Download error');
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSuspended) return;
    setSaving(true);
    setStatusMsg('');
    try {
      await updateUserAccount(
        user.uid,
        {
          displayName,
          capabilities,
          wilayaCode,
          commune,
          headline,
          bio,
          visibility,
        },
        {
          email: privateInfo?.email || user.email || '',
          phone,
          address,
          cvFileName,
          cvStoragePath,
          cvSha256,
        }
      );

      await updateProfessionalProfile(user.uid, {
        skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
        qualifications,
        experienceYears,
        experiences: expLine
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => ({ role: line.slice(0, 80), company: '', period: '' })),
        education: eduLine
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => ({ degree: line.slice(0, 80), institution: '', year: '' })),
        certificates: certLine
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => ({ title: line.slice(0, 80), issuer: '', year: '' })),
        portfolioItems: portLine
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line) => ({ title: line.slice(0, 80), description: line.slice(0, 140) })),
        preferredTypes,
        preferredWilayas: [wilayaCode],
        availability,
        visibility,
      });

      await refreshUserData();
      setStatusMsg(lang === 'ar' ? 'تم حفظ الملف المهني وإعدادات الخصوصية.' : 'Profil professionnel et confidentialité enregistrés.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  const formatDeletionError = (err: unknown): string => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('DELETION_IN_PROGRESS')) {
      return lang === 'ar'
        ? 'توجد عملية حذف حساب قيد التنفيذ حالياً لهذا الحساب. يرجى الانتظار قليلاً ثم إعادة المحاولة عند الحاجة.'
        : 'Une suppression est déjà en cours pour ce compte. Veuillez patienter un instant avant de réessayer.';
    }
    if (msg.includes('STORAGE_CLEANUP_FAILED')) {
      return lang === 'ar'
        ? 'تعذر تنظيف ملفات السيرة الذاتية من التخزين السحابي حالياً، لذلك أبقينا حسابك آمناً ونشطاً. يمكنك إعادة المحاولة لاحقاً.'
        : 'Le nettoyage du CV sur le stockage a échoué ; votre compte reste actif par sécurité. Vous pouvez réessayer.';
    }
    if (
      msg.includes('FIRESTORE_CLEANUP_FAILED') ||
      msg.includes('FIRESTORE_DOCS_REMAINING') ||
      msg.includes('FIRESTORE_OWNED_DOCS_REMAINING') ||
      msg.includes('FIRESTORE_SHARED_PII_REMAINING') ||
      msg.includes('USER_DOCS_REMAINING')
    ) {
      return lang === 'ar'
        ? 'لم تكتمل إزالة جميع بيانات الحساب من قاعدة البيانات بعد، لذلك لم يتم حذف حساب الدخول. يمكنك إعادة المحاولة لإكمال التنظيف.'
        : 'Le nettoyage de vos données en base est incomplet ; votre compte de connexion reste actif pour permettre une nouvelle tentative.';
    }
    if (msg.includes('AUTH_VERIFICATION_REQUIRED')) {
      return lang === 'ar'
        ? 'يرجى التأكد من تسجيل الدخول وتفعيل البريد الإلكتروني قبل حذف الحساب.'
        : 'Veuillez vérifier votre connexion et votre adresse e-mail avant de supprimer le compte.';
    }
    return lang === 'ar'
      ? 'تعذر إتمام حذف الحساب في هذه الخطوة وما زال حسابك نشطاً. يمكنك إعادة المحاولة.'
      : 'La suppression du compte a été interrompue et votre compte reste actif. Veuillez réessayer.';
  };

  const handleDeleteError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('REAUTH_REQUIRED') || msg.includes('requires-recent-login')) {
      setNeedsReauth(true);
      setDeleteError(
        lang === 'ar'
          ? 'لأسباب أمنية، يرجى إعادة تأكيد هويتك الآن ثم الضغط على حذف الحساب.'
          : 'Pour votre sécurité, ré-authentifiez-vous maintenant avant de confirmer la suppression.'
      );
      return;
    }
    setDeleteError(formatDeletionError(err));
  };

  const getDeletingStageLabel = (): string => {
    if (deletingStage === 'preflight_storage') {
      return lang === 'ar' ? 'جاري تنظيف ملفات السيرة الذاتية...' : 'Nettoyage du CV...';
    }
    if (deletingStage === 'firestore_cleaning') {
      return lang === 'ar' ? 'جاري حذف وإخفاء بيانات الحساب...' : 'Suppression des données...';
    }
    if (deletingStage === 'auth_deleting') {
      return lang === 'ar' ? 'جاري إنهاء وحذف حساب الدخول...' : 'Suppression du compte Auth...';
    }
    return lang === 'ar' ? 'جاري حذف الحساب...' : 'Suppression...';
  };

  const handleDeleteAccount = async () => {
    setDeleteError('');
    if (!deleteAck || deletePhrase.trim().toUpperCase() !== 'DELETE') {
      setDeleteError(
        lang === 'ar'
          ? 'يرجى تأكيد الموافقة وكتابة كلمة DELETE قبل المتابعة.'
          : 'Veuillez cocher la confirmation et saisir DELETE pour continuer.'
      );
      return;
    }

    setDeletingAccount(true);
    setDeletingStage('preflight_storage');
    try {
      await deleteAccountAndPersonalData(user.uid, cvStoragePath || privateInfo?.cvStoragePath, {
        onStageChange: setDeletingStage,
      });
      await refreshUserData();
      setActiveTab('home');
    } catch (err) {
      handleDeleteError(err);
    } finally {
      setDeletingAccount(false);
      setDeletingStage(null);
    }
  };

  const handleGoogleReauthAndDelete = async () => {
    setDeleteError('');
    setDeletingAccount(true);
    setDeletingStage('preflight_storage');
    try {
      const current = auth.currentUser;
      if (!current) throw new Error('AUTH_REQUIRED');
      await reauthenticateWithPopup(current, googleProvider);
      setNeedsReauth(false);
      await deleteAccountAndPersonalData(current.uid, cvStoragePath || privateInfo?.cvStoragePath, {
        onStageChange: setDeletingStage,
      });
      await refreshUserData();
      setActiveTab('home');
    } catch (err) {
      handleDeleteError(err);
    } finally {
      setDeletingAccount(false);
      setDeletingStage(null);
    }
  };

  const handlePasswordReauthAndDelete = async () => {
    setDeleteError('');
    if (!reauthPassword) {
      setDeleteError(lang === 'ar' ? 'أدخل كلمة المرور الحالية لإعادة المصادقة.' : 'Saisissez votre mot de passe actuel.');
      return;
    }
    setDeletingAccount(true);
    setDeletingStage('preflight_storage');
    try {
      const current = auth.currentUser;
      if (!current || !current.email) throw new Error('AUTH_REQUIRED');
      const cred = EmailAuthProvider.credential(current.email, reauthPassword);
      await reauthenticateWithCredential(current, cred);
      setReauthPassword('');
      setNeedsReauth(false);
      await deleteAccountAndPersonalData(current.uid, cvStoragePath || privateInfo?.cvStoragePath, {
        onStageChange: setDeletingStage,
      });
      await refreshUserData();
      setActiveTab('home');
    } catch (err) {
      handleDeleteError(err);
    } finally {
      setDeletingAccount(false);
      setDeletingStage(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
    <form onSubmit={handleSaveAll} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.nav.profile}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {lang === 'ar'
              ? 'تُحفظ معلومات الاتصال الخاصة في مجموعة فرعية معزولة ولا تظهر للعموم.'
              : 'Vos coordonnées personnelles sont isolées dans une sous-collection privée.'}
          </p>
        </div>
        <button
          type="submit"
          disabled={saving || isSuspended}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          {saving ? '...' : t.actions.save}
        </button>
      </div>

      {isSuspended && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          {lang === 'ar'
            ? 'حسابك موقوف مؤقتاً من طرف الإدارة — يمكنك الاطلاع على بياناتك فقط وتُمنع التعديلات.'
            : 'Votre compte est suspendu — lecture seule, les modifications et téléversements sont bloqués.'}
        </div>
      )}

      {statusMsg && (
        <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-medium">
          {statusMsg}
        </div>
      )}

      {/* Public Identity & Roles */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          {lang === 'ar' ? 'الهوية المهنية والقدرات' : 'Identité professionnelle et rôles'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'الاسم المعروض' : 'Nom affiché'}
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'العنوان المهني المختصر' : 'Titre professionnel'}
            </label>
            <input
              type="text"
              maxLength={140}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'الولاية' : 'Wilaya'}
            </label>
            <select
              value={wilayaCode}
              onChange={(e) => setWilayaCode(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            >
              {ALGERIA_WILAYAS.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'إعدادات ظهور الملف الشخصي' : 'Visibilité du profil'}
            </label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as VisibilityMode)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            >
              <option value="public">{lang === 'ar' ? 'عام' : 'Public'}</option>
              <option value="members">{lang === 'ar' ? 'للمسجلين فقط' : 'Membres connectés'}</option>
              <option value="private">{lang === 'ar' ? 'خاص (أنت فقط)' : 'Privé'}</option>
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-2">
            {lang === 'ar' ? 'الأدوار النشطة في السوق' : 'Rôles actifs'}
          </span>
          <div className="flex flex-wrap gap-2">
            {(['job_seeker', 'employer', 'freelancer', 'craftsperson', 'customer'] as CapabilityRole[]).map(
              (r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => toggleCapability(r)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                    capabilities.includes(r)
                      ? 'border-teal-600 bg-teal-50 text-teal-800'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  {t.roles[r]}
                </button>
              )
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            {lang === 'ar' ? 'نبذة مهنية' : 'Biographie'}
          </label>
          <textarea
            rows={3}
            maxLength={1000}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
          />
        </div>
      </div>

      {/* Private PII Isolation */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-teal-600" />
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'ar' ? 'البيانات الخاصة والسيرة الذاتية (غير مرئية للعموم)' : 'Coordonnées privées & CV (isolés)'}
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'البريد الإلكتروني' : 'E-mail'}
            </label>
            <input
              type="email"
              disabled
              value={privateInfo?.email || user.email || ''}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-slate-50 text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'رقم الهاتف (اختياري)' : 'Téléphone'}
            </label>
            <input
              type="tel"
              maxLength={30}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'العنوان' : 'Adresse'}
            </label>
            <input
              type="text"
              maxLength={200}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'رفع السيرة الذاتية (PDF / Word · حد 5MB)' : 'Téléverser CV (PDF / Word · max 5 Mo)'}
            </label>
            <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 cursor-pointer hover:bg-slate-50 text-xs font-semibold text-slate-700">
              <FileUp className="w-4 h-4 text-teal-600" />
              <span>{uploading ? '...' : (cvFileName || (lang === 'ar' ? 'اختر ملف السيرة الذاتية' : 'Choisir un fichier'))}</span>
              <input
                type="file"
                accept=".pdf,.doc,.docx"
                disabled={isSuspended}
                onChange={handleCVUpload}
                className="hidden"
              />
            </label>
            {cvStoragePath && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <span className="font-mono-tabular">
                  {cvSha256 ? `SHA-256: ${cvSha256.slice(0, 12)}...` : cvFileName}
                </span>
                <button
                  type="button"
                  onClick={handleCVDownload}
                  className="inline-flex items-center gap-1 text-teal-700 font-semibold hover:underline"
                >
                  <Download className="w-3.5 h-3.5" />
                  {lang === 'ar' ? 'تنزيل آمن للملف' : 'Téléchargement authentifié'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Professional Experience, Education, Skills, Certificates, Portfolio */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          {lang === 'ar' ? 'الخبرات، الشهادات، والمهارات' : 'Expériences, diplômes & compétences'}
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'المهارات (مفصولة بفاصلة)' : 'Compétences (séparées par virgule)'}
            </label>
            <input
              type="text"
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'سنوات الخبرة' : 'Années d\'expérience'}
            </label>
            <input
              type="number"
              min={0}
              max={60}
              value={experienceYears}
              onChange={(e) => setExperienceYears(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'التفرغ والتوفر' : 'Disponibilité'}
            </label>
            <select
              value={availability}
              onChange={(e) => setAvailability(e.target.value as AvailabilityStatus)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            >
              <option value="immediate">{lang === 'ar' ? 'فوري' : 'Immédiate'}</option>
              <option value="two_weeks">{lang === 'ar' ? 'خلال أسبوعين' : 'Sous 2 semaines'}</option>
              <option value="one_month">{lang === 'ar' ? 'خلال شهر' : 'Sous 1 mois'}</option>
              <option value="freelance_open">{lang === 'ar' ? 'متاح للمشاريع الحرة' : 'Disponible freelance'}</option>
              <option value="unavailable">{lang === 'ar' ? 'غير متاح حالياً' : 'Indisponible'}</option>
            </select>
          </div>
          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-1.5">
              {lang === 'ar' ? 'أنواع العمل المفضلة' : 'Contrats souhaités'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(['permanent', 'temporary', 'part_time', 'internship'] as EmploymentType[]).map((et) => (
                <button
                  key={et}
                  type="button"
                  onClick={() => togglePreferredType(et)}
                  className={`px-2.5 py-1 rounded border text-xs ${
                    preferredTypes.includes(et)
                      ? 'border-teal-600 bg-teal-50 text-teal-800 font-semibold'
                      : 'border-slate-200 text-slate-600'
                  }`}
                >
                  {t.employmentTypes[et]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'الخبرات المهنية (سطر لكل خبرة)' : 'Expériences (une par ligne)'}
            </label>
            <textarea
              rows={3}
              value={expLine}
              onChange={(e) => setExpLine(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'التعليم والتكوين (سطر لكل شهادة)' : 'Formation (une par ligne)'}
            </label>
            <textarea
              rows={3}
              value={eduLine}
              onChange={(e) => setEduLine(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'الشهادات المهنية' : 'Certifications'}
            </label>
            <textarea
              rows={2}
              value={certLine}
              onChange={(e) => setCertLine(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'نماذج الأعمال (Portfolio)' : 'Portfolio / Réalisations'}
            </label>
            <textarea
              rows={2}
              value={portLine}
              onChange={(e) => setPortLine(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
        </div>
      </div>
    </form>

      {/* Danger Zone: Self-Service Account & Data Deletion */}
      <section className="bg-white border border-rose-200 rounded-2xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-rose-900">
              {lang === 'ar' ? 'حذف الحساب والبيانات الشخصية نهائياً' : 'Suppression définitive du compte et des données'}
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'ar'
                ? 'سيتم حذف حساب Firebase Authentication، بيانات الاتصال الخاصة، الملف المهني، السيرة الذاتية من Storage، المفضلات، الإشعارات، وإعلاناتك الخاصة نهائياً، مع إخفاء هويتك (الاسم، الرسائل التعريفية، وموقع البلدية) في الطلبات والتقييمات والمحادثات المشتركة حمايةً لحقوق الأطراف الأخرى وفق '
                : 'Supprime définitivement votre compte Firebase Auth, coordonnées privées (PII), profil professionnel, CV sur Storage, favoris, notifications et annonces publiées, et anonymise votre nom et contenu personnel dans les candidatures, avis et échanges partagés conformément à la '}
              <button
                type="button"
                onClick={() => setActiveTab('privacy')}
                className="font-semibold text-teal-700 hover:underline"
              >
                {t.nav.privacy}
              </button>
              .
            </p>
          </div>
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={deleteAck}
            onChange={(e) => setDeleteAck(e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-rose-600"
          />
          <span>
            {lang === 'ar'
              ? 'أفهم أن هذا الإجراء نهائي ولا يمكن التراجع عنه، وسيُحذف حسابي وملفي المهني وسيرتي الذاتية.'
              : 'Je comprends que cette action est irréversible et supprimera mon compte, mon profil et mon CV.'}
          </span>
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-7">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'اكتب DELETE للتأكيد' : 'Saisissez DELETE pour confirmer'}
            </label>
            <input
              type="text"
              value={deletePhrase}
              onChange={(e) => setDeletePhrase(e.target.value)}
              placeholder="DELETE"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
            />
          </div>
          <div className="sm:col-span-5">
            <button
              type="button"
              disabled={deletingAccount || !deleteAck || deletePhrase.trim().toUpperCase() !== 'DELETE'}
              onClick={handleDeleteAccount}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              {deletingAccount
                ? getDeletingStageLabel()
                : (lang === 'ar' ? 'حذف حسابي نهائياً' : 'Supprimer mon compte')}
            </button>
          </div>
        </div>

        {needsReauth && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
            <p className="text-xs font-semibold text-amber-900">
              {lang === 'ar'
                ? 'مطلوب تأكيد هوية حديث (إعادة مصادقة) لإتمام حذف حساب Firebase Auth:'
                : 'Ré-authentification récente requise pour finaliser la suppression :'}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {hasPasswordProvider && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                    <input
                      type="password"
                      value={reauthPassword}
                      onChange={(e) => setReauthPassword(e.target.value)}
                      placeholder={lang === 'ar' ? 'كلمة المرور الحالية' : 'Mot de passe actuel'}
                      className="ps-8 pe-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={handlePasswordReauthAndDelete}
                    className="px-3.5 py-2 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
                  >
                    {lang === 'ar' ? 'تأكيد وحذف الحساب' : 'Confirmer et supprimer'}
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleGoogleReauthAndDelete}
                className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
              >
                {lang === 'ar' ? 'إعادة المصادقة عبر Google والحذف' : 'Ré-authentifier avec Google et supprimer'}
              </button>
            </div>
          </div>
        )}

        {deleteError && (
          <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
            {deleteError}
          </div>
        )}
      </section>
    </div>
  );
};
