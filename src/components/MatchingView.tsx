import React, { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS, getWilayaLabel } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import { type MatchExplanation } from '../lib/matching';
import {
  EMPTY_OPPORTUNITIES_MESSAGE_AR,
  EMPTY_OPPORTUNITIES_MESSAGE_FR,
  isSampleListingText,
  requestSmartMatches,
} from '../lib/matchingClient';

export const MatchingView: React.FC = () => {
  const {
    lang,
    user,
    profile,
    publicUser,
    jobs,
    services,
    loadingMarketplace,
    setActiveTab,
  } = useApp();
  const t = TRANSLATIONS[lang];

  const [skillsInput, setSkillsInput] = useState(profile?.skills.join(', ') || '');
  const [wilayaCode, setWilayaCode] = useState(publicUser?.wilayaCode || '16');
  const [expYears, setExpYears] = useState(profile?.experienceYears || 2);
  const [quals, setQuals] = useState(profile?.qualifications || '');
  const [availability, setAvailability] = useState(profile?.availability || 'immediate');
  const [matches, setMatches] = useState<MatchExplanation[]>([]);
  const [modeUsed, setModeUsed] = useState<'deterministic' | 'ai_enhanced'>('deterministic');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<{ ar: string; fr: string } | null>(null);

  const realJobs = jobs.filter((j) => !isSampleListingText(j.title, j.companyName));
  const realServices = services.filter((s) => !isSampleListingText(s.title));

  const isEligibleVerified =
    Boolean(user?.emailVerified) &&
    publicUser?.accountStatus === 'active' &&
    publicUser?.isAdultConfirmed === true;

  useEffect(() => {
    if (profile) {
      setSkillsInput(profile.skills.join(', '));
      setExpYears(profile.experienceYears);
      setQuals(profile.qualifications || '');
      setAvailability(profile.availability);
    }
    if (publicUser?.wilayaCode) {
      setWilayaCode(publicUser.wilayaCode);
    }
  }, [profile, publicUser]);

  const runMatching = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const candidateProfile = {
        skills: skillsInput.split(',').map((s) => s.trim()).filter(Boolean),
        qualifications: quals,
        experienceYears: Number(expYears) || 0,
        wilayaCode,
        preferredWilayas: profile?.preferredWilayas || [wilayaCode],
        preferredTypes: profile?.preferredTypes || ['permanent'],
        availability,
      };

      const opportunities = [
        ...realJobs.map((j) => ({
          id: j.id,
          kind: 'job' as const,
          title: j.title,
          category: j.professionCategory,
          employmentType: j.employmentType,
          requiredSkills: j.requiredSkills,
          qualifications: j.qualifications || '',
          wilayaCode: j.wilayaCode,
          description: j.description,
        })),
        ...realServices.map((s) => ({
          id: s.id,
          kind: 'service' as const,
          title: s.title,
          category: s.category,
          requiredSkills: [s.category, s.title],
          wilayaCode: s.wilayaCode,
          description: s.description,
        })),
      ];

      const outcome = await requestSmartMatches({
        profile: candidateProfile,
        opportunities,
        isEligibleVerified,
        getIdToken: user ? () => user.getIdToken() : undefined,
      });

      if (outcome.status === 'error') {
        setModeUsed('deterministic');
        setMatches([]);
        setErrorMessage({
          ar: outcome.errorMessageAr,
          fr: outcome.errorMessageFr,
        });
        return;
      }

      if (outcome.status === 'empty') {
        setModeUsed('deterministic');
        setMatches([]);
        return;
      }

      setModeUsed(outcome.mode);
      setMatches(outcome.matches);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (realJobs.length > 0 || realServices.length > 0) {
      runMatching();
    } else {
      setModeUsed('deterministic');
      setMatches([]);
      setErrorMessage(null);
    }
  }, [realJobs.length, realServices.length, isEligibleVerified]);

  const allItemsMap = new Map<string, { title: string; kind: 'job' | 'service'; wilayaCode: string }>();
  realJobs.forEach((j) =>
    allItemsMap.set(j.id, { title: j.title, kind: 'job', wilayaCode: j.wilayaCode })
  );
  realServices.forEach((s) =>
    allItemsMap.set(s.id, { title: s.title, kind: 'service', wilayaCode: s.wilayaCode })
  );

  const isBusy = loading || loadingMarketplace;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.nav.matching}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {lang === 'ar'
              ? 'تحليل شفاف للتوافق مع الفرص المنشورة فعلياً بناءً على مهاراتك والولاية والخبرة.'
              : 'Analyse transparente de compatibilité basée sur vos compétences, votre wilaya et votre expérience.'}
          </p>
        </div>
        <div className="text-xs text-slate-500">
          {modeUsed === 'ai_enhanced'
            ? (lang === 'ar' ? 'الوضع: تحليل ذكي مدعوم بالخادم' : 'Mode : analyse enrichie serveur')
            : (lang === 'ar' ? 'الوضع: مطابقة حسابية دقيقة' : 'Mode : correspondance déterministe')}
        </div>
      </div>

      {!isEligibleVerified && (
        <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'تُعرض النتائج الآن بالحساب المحلي. لتفعيل التحليل الخادمي المعزّز بالذكاء الاصطناعي، سجّل الدخول وأكمل الأهلية (18+).'
                : 'Mode local actif. Connectez-vous et confirmez votre éligibilité (18+) pour activer l’analyse serveur par IA.'}
            </span>
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => setActiveTab('auth')}
              className="font-semibold text-teal-700 hover:underline shrink-0"
            >
              {t.actions.signIn}
            </button>
          )}
        </div>
      )}

      {/* Criteria Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
        <div className="md:col-span-4">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            {lang === 'ar' ? 'مهاراتك (مفصولة بفاصلة)' : 'Vos compétences (séparées par virgule)'}
          </label>
          <input
            type="text"
            value={skillsInput}
            onChange={(e) => setSkillsInput(e.target.value)}
            placeholder={
              lang === 'ar'
                ? 'مثال: React, الكهرباء, المحاسبة'
                : 'Ex : React, Électricité, Comptabilité'
            }
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
          />
        </div>
        <div className="md:col-span-3">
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
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            {lang === 'ar' ? 'سنوات الخبرة' : 'Expérience (ans)'}
          </label>
          <input
            type="number"
            min={0}
            max={60}
            value={expYears}
            onChange={(e) => setExpYears(Number(e.target.value))}
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
          />
        </div>
        <div className="md:col-span-3 flex gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={runMatching}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
            {isBusy
              ? (lang === 'ar' ? 'جاري التحديث...' : 'Actualisation...')
              : (lang === 'ar' ? 'تحديث التوافق' : 'Recalculer')}
          </button>
        </div>
      </div>

      {/* Results */}
      {isBusy ? (
        <div
          role="status"
          aria-live="polite"
          className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3"
        >
          <RefreshCw className="w-6 h-6 text-teal-600 mx-auto animate-spin" />
          <p className="text-sm font-medium text-slate-700">
            {lang === 'ar'
              ? 'جاري فحص الفرص المنشورة وتحديث نتائج التوافق...'
              : 'Analyse des opportunités publiées et mise à jour de la compatibilité...'}
          </p>
        </div>
      ) : errorMessage ? (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-8 text-center space-y-4"
        >
          <AlertCircle className="w-6 h-6 text-rose-600 mx-auto" />
          <p className="text-sm font-medium text-rose-900">
            {lang === 'ar' ? errorMessage.ar : errorMessage.fr}
          </p>
          <button
            type="button"
            onClick={runMatching}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {lang === 'ar' ? 'إعادة المحاولة' : 'Réessayer'}
          </button>
        </div>
      ) : realJobs.length === 0 && realServices.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3"
        >
          <Sparkles className="w-6 h-6 text-teal-600 mx-auto" />
          <p className="text-sm text-slate-700 font-medium">
            {lang === 'ar' ? EMPTY_OPPORTUNITIES_MESSAGE_AR : EMPTY_OPPORTUNITIES_MESSAGE_FR}
          </p>
        </div>
      ) : matches.length === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3"
        >
          <Sparkles className="w-6 h-6 text-teal-600 mx-auto" />
          <p className="text-sm text-slate-700 font-medium">
            {lang === 'ar' ? EMPTY_OPPORTUNITIES_MESSAGE_AR : EMPTY_OPPORTUNITIES_MESSAGE_FR}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matches.map((m) => {
            const meta = allItemsMap.get(m.opportunityId);
            if (!meta) return null;
            return (
              <div
                key={m.opportunityId}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500">
                        {meta.kind === 'job' ? t.nav.jobs : t.nav.services} · {getWilayaLabel(meta.wilayaCode, lang)}
                      </p>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">{meta.title}</h3>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-2xl font-bold text-teal-700 font-mono-tabular">
                        {m.score}%
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {lang === 'ar' ? 'نسبة التوافق' : 'Compatibilité'}
                      </div>
                    </div>
                  </div>

                  <ul className="space-y-1 text-xs text-slate-700 list-disc list-inside">
                    {(lang === 'ar' ? m.reasonsAr : m.reasonsFr).map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    {m.matchedSkills.length > 0
                      ? `${lang === 'ar' ? 'المتطابقة:' : 'Acquises :'} ${m.matchedSkills.join(' · ')}`
                      : (lang === 'ar' ? 'لا يوجد تطابق مهارات مباشر' : 'Aucune compétence directe')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab(meta.kind === 'job' ? 'jobs' : 'services')}
                    className="font-semibold text-teal-700 hover:underline shrink-0"
                  >
                    {lang === 'ar' ? 'عرض التفاصيل' : 'Voir l\'offre'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
