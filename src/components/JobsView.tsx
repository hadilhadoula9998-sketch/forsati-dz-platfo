import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Flag,
  MapPin,
  MessageSquare,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ALGERIA_WILAYAS,
  JOB_PROFESSION_CATEGORIES,
  formatDzd,
  formatLocalDate,
  getWilayaLabel,
} from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  createJobListing,
  runServerFraudCheck,
  startOrOpenConversation,
  submitJobApplication,
  submitReport,
  toggleFavorite,
} from '../lib/marketplaceService';
import { classifyMessagingError } from '../lib/messaging';
import type { EmploymentType, JobDoc } from '../types/marketplace';

interface JobsViewProps {
  initialQuery?: string;
  initialWilaya?: string;
}

export const JobsView: React.FC<JobsViewProps> = ({ initialQuery = '', initialWilaya = '' }) => {
  const {
    lang,
    user,
    publicUser,
    profile,
    jobs,
    favorites,
    loadingMarketplace,
    refreshMarketplace,
    refreshFavorites,
    setActiveTab,
    setSelectedConversationId,
  } = useApp();
  const t = TRANSLATIONS[lang];

  const [queryText, setQueryText] = useState(initialQuery);
  const [wilayaFilter, setWilayaFilter] = useState(initialWilaya);
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [minSalaryFilter, setMinSalaryFilter] = useState<string>('');

  const [selectedJob, setSelectedJob] = useState<JobDoc | null>(null);
  const [showPostForm, setShowPostForm] = useState(false);

  // Application form
  const [coverLetter, setCoverLetter] = useState('');
  const [applyBusy, setApplyBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  // Report modal
  const [reportTarget, setReportTarget] = useState<JobDoc | null>(null);
  const [reportReason, setReportReason] = useState<'fraud' | 'spam_duplicate' | 'misleading' | 'abusive'>('fraud');
  const [reportDetails, setReportDetails] = useState('');

  // Post job form
  const [newTitle, setNewTitle] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newCat, setNewCat] = useState<string>(JOB_PROFESSION_CATEGORIES[0].id);
  const [newType, setNewType] = useState<EmploymentType>('permanent');
  const [newWilaya, setNewWilaya] = useState('16');
  const [newCommune, setNewCommune] = useState('');
  const [newSkills, setNewSkills] = useState('');
  const [newQuals, setNewQuals] = useState('');
  const [newSalaryMin, setNewSalaryMin] = useState('');
  const [newSalaryMax, setNewSalaryMax] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [postBusy, setPostBusy] = useState(false);
  const [fraudWarning, setFraudWarning] = useState<string[]>([]);

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (wilayaFilter && job.wilayaCode !== wilayaFilter) return false;
      if (typeFilter && job.employmentType !== typeFilter) return false;
      if (categoryFilter && job.professionCategory !== categoryFilter) return false;
      if (minSalaryFilter) {
        const minVal = Number(minSalaryFilter);
        if (!Number.isNaN(minVal) && (job.salaryMaxDzd || job.salaryMinDzd || 0) < minVal) {
          return false;
        }
      }
      if (queryText.trim()) {
        const q = queryText.trim().toLowerCase();
        const haystack = `${job.title} ${job.companyName} ${job.description} ${job.requiredSkills.join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, wilayaFilter, typeFilter, categoryFilter, minSalaryFilter, queryText]);

  const isEligibleUser = Boolean(
    user &&
      user.emailVerified &&
      publicUser?.isAdultConfirmed === true &&
      publicUser?.accountStatus === 'active'
  );
  const isSuspended = Boolean(user && publicUser?.accountStatus === 'suspended');

  const ensureEligibleAction = (setActionFeedback?: (msg: string) => void): boolean => {
    if (!user) {
      setActiveTab('auth');
      return false;
    }
    if (!user.emailVerified || !publicUser || publicUser.isAdultConfirmed !== true) {
      setActiveTab('eligibility');
      return false;
    }
    if (publicUser.accountStatus === 'suspended') {
      const msg =
        lang === 'ar'
          ? 'حسابك موقوف مؤقتاً من طرف الإدارة ولا يمكنك تنفيذ هذه العملية.'
          : 'Votre compte est suspendu par la modération ; cette action est bloquée.';
      setActionFeedback?.(msg);
      return false;
    }
    return true;
  };

  const isSaved = (jobId: string) =>
    favorites.some((f) => f.targetType === 'job' && f.targetId === jobId);

  const handleToggleSave = async (job: JobDoc) => {
    if (!ensureEligibleAction(setFeedback)) return;
    await toggleFavorite({
      userId: user!.uid,
      targetType: 'job',
      targetId: job.id,
      targetTitle: job.title,
      currentlySaved: isSaved(job.id),
    });
    await refreshFavorites();
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJob) return;
    if (!ensureEligibleAction(setFeedback)) return;
    setApplyBusy(true);
    setFeedback('');
    try {
      await submitJobApplication({
        job: selectedJob,
        applicantId: user!.uid,
        applicantName: publicUser?.displayName || user!.displayName || 'مترشح',
        coverLetter,
        cvSummary: profile?.qualifications || profile?.skills.join(', ') || '',
      });
      setCoverLetter('');
      setFeedback(
        lang === 'ar'
          ? 'تم إرسال طلب التوظيف بنجاح! يمكنك متابعة حالته من لوحة التحكم.'
          : 'Candidature envoyée avec succès ! Suivez son statut dans votre tableau de bord.'
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_APPLICATION') {
        setFeedback(
          lang === 'ar'
            ? 'لقد تقدمت مسبقاً لهذه الوظيفة.'
            : 'Vous avez déjà postulé à cette offre.'
        );
      } else {
        setFeedback(err instanceof Error ? err.message : 'Error');
      }
    } finally {
      setApplyBusy(false);
    }
  };

  const handleMessageEmployer = async (job: JobDoc) => {
    if (!ensureEligibleAction(setFeedback)) return;
    try {
      const convId = await startOrOpenConversation({
        currentUid: user!.uid,
        currentName: publicUser?.displayName || user!.displayName || 'مستخدم',
        otherUid: job.employerId,
        otherName: job.companyName,
        contextType: 'job',
        contextId: job.id,
        contextTitle: job.title,
      });
      setSelectedConversationId(convId);
      setActiveTab('messages');
    } catch (err) {
      setFeedback(classifyMessagingError(err, lang).message);
    }
  };

  const handlePublishJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureEligibleAction((msg) => setFraudWarning([msg]))) return;
    setPostBusy(true);
    setFraudWarning([]);
    try {
      const salaryMinNum = newSalaryMin ? Number(newSalaryMin) : undefined;
      const salaryMaxNum = newSalaryMax ? Number(newSalaryMax) : undefined;
      const fraudData = await runServerFraudCheck({
        kind: 'job',
        title: newTitle,
        description: newDesc,
        existingTitles: jobs.map((j) => j.title),
        salaryMinDzd: salaryMinNum,
        salaryMaxDzd: salaryMaxNum,
      });
      if (fraudData.blocked) {
        setFraudWarning(lang === 'ar' ? fraudData.flagsAr : fraudData.flagsFr);
        setPostBusy(false);
        return;
      }

      await createJobListing({
        employerId: user!.uid,
        companyName: newCompany,
        title: newTitle,
        description: newDesc,
        professionCategory: newCat,
        employmentType: newType,
        requiredSkills: newSkills.split(',').map((s) => s.trim()).filter(Boolean),
        qualifications: newQuals,
        wilayaCode: newWilaya,
        commune: newCommune,
        salaryMinDzd: salaryMinNum,
        salaryMaxDzd: salaryMaxNum,
        salaryNegotiable: !newSalaryMin && !newSalaryMax,
        deadline: newDeadline,
      });

      setNewTitle('');
      setNewDesc('');
      setNewSkills('');
      setShowPostForm(false);
      await refreshMarketplace();
    } catch (err) {
      setFraudWarning([err instanceof Error ? err.message : 'Error']);
    } finally {
      setPostBusy(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    if (!ensureEligibleAction(setFeedback)) return;
    await submitReport({
      reporterId: user!.uid,
      targetType: 'job',
      targetId: reportTarget.id,
      reason: reportReason,
      details: reportDetails,
    });
    setReportTarget(null);
    setReportDetails('');
  };

  const wilayaObj = ALGERIA_WILAYAS.find((w) => w.code === newWilaya);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      {/* Header & Primary Action */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.nav.jobs}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {lang === 'ar'
              ? 'عروض التوظيف الدائمة والمؤقتة والتربصات عبر 58 ولاية'
              : 'Offres CDI, CDD, temps partiel et stages à travers 58 wilayas'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!ensureEligibleAction(setFeedback)) return;
            setShowPostForm((v) => !v);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          {t.actions.postJob}
        </button>
      </div>

      {isSuspended && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          {lang === 'ar'
            ? 'حسابك موقوف مؤقتاً من طرف الإدارة — يمكنك تصفح الفرص فقط بينما تم تعطيل النشر والتقديم.'
            : 'Votre compte est suspendu — la consultation reste disponible mais la publication et les candidatures sont bloquées.'}
        </div>
      )}
      {!isEligibleUser && !isSuspended && user && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            {lang === 'ar'
              ? 'يرجى استكمال تأكيد الأهلية (18+) قبل التقديم أو نشر الوظائف.'
              : 'Complétez la confirmation d\'éligibilité (18+) avant de postuler ou publier.'}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('eligibility')}
            className="font-bold underline"
          >
            {lang === 'ar' ? 'استكمال الآن' : 'Compléter maintenant'}
          </button>
        </div>
      )}

      {/* Publish Job Form */}
      {showPostForm && (
        <form
          onSubmit={handlePublishJob}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-lg font-bold text-slate-900">{t.actions.postJob}</h2>
            <button
              type="button"
              onClick={() => setShowPostForm(false)}
              className="p-1.5 text-slate-500 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {fraudWarning.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
              {fraudWarning.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'المسمى الوظيفي' : 'Intitulé du poste'}
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'اسم الشركة / المؤسسة' : 'Entreprise / Organisme'}
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'المجال المهني' : 'Filière'}
              </label>
              <select
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {JOB_PROFESSION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {lang === 'ar' ? c.ar : c.fr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'نوع العقد' : 'Type de contrat'}
              </label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as EmploymentType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {(Object.keys(t.employmentTypes) as EmploymentType[]).map((k) => (
                  <option key={k} value={k}>
                    {t.employmentTypes[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'الولاية' : 'Wilaya'}
              </label>
              <select
                value={newWilaya}
                onChange={(e) => {
                  setNewWilaya(e.target.value);
                  setNewCommune('');
                }}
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
                {lang === 'ar' ? 'البلدية (اختياري)' : 'Commune (optionnel)'}
              </label>
              <input
                type="text"
                list="commune-list-job"
                value={newCommune}
                onChange={(e) => setNewCommune(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
              <datalist id="commune-list-job">
                {wilayaObj?.communes.map((c) => (
                  <option key={c.fr} value={lang === 'ar' ? c.ar : c.fr} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'الأجر الأدنى (دج)' : 'Salaire min (DZD)'}
              </label>
              <input
                type="number"
                min={0}
                value={newSalaryMin}
                onChange={(e) => setNewSalaryMin(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'الأجر الأقصى (دج)' : 'Salaire max (DZD)'}
              </label>
              <input
                type="number"
                min={0}
                value={newSalaryMax}
                onChange={(e) => setNewSalaryMax(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'المهارات المطلوبة (مفصولة بفاصلة)' : 'Compétences (séparées par virgule)'}
              </label>
              <input
                type="text"
                required
                placeholder="React, AutoCAD, Comptabilité..."
                value={newSkills}
                onChange={(e) => setNewSkills(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'آخر أجل للتقديم' : 'Date limite'}
              </label>
              <input
                type="date"
                value={newDeadline}
                onChange={(e) => setNewDeadline(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'المؤهلات المطلوبة' : 'Qualifications requises'}
            </label>
            <input
              type="text"
              maxLength={600}
              value={newQuals}
              onChange={(e) => setNewQuals(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'تفاصيل العرض والمهام' : 'Description du poste'}
            </label>
            <textarea
              required
              minLength={20}
              maxLength={4000}
              rows={4}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowPostForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
            >
              {t.actions.cancel}
            </button>
            <button
              type="submit"
              disabled={postBusy}
              className="px-5 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
            >
              {postBusy ? '...' : t.actions.submit}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={t.actions.search}
            className="w-full ps-9 pe-3 py-2 text-sm rounded-lg border border-slate-200"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
        >
          <option value="">{lang === 'ar' ? 'كل التخصصات' : 'Toutes les filières'}</option>
          {JOB_PROFESSION_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {lang === 'ar' ? c.ar : c.fr}
            </option>
          ))}
        </select>
        <select
          value={wilayaFilter}
          onChange={(e) => setWilayaFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
        >
          <option value="">{t.hero.allWilayas}</option>
          {ALGERIA_WILAYAS.map((w) => (
            <option key={w.code} value={w.code}>
              {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
            </option>
          ))}
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
        >
          <option value="">{lang === 'ar' ? 'كل أنواع العقود' : 'Tous les contrats'}</option>
          {(Object.keys(t.employmentTypes) as EmploymentType[]).map((k) => (
            <option key={k} value={k}>
              {t.employmentTypes[k]}
            </option>
          ))}
        </select>
        <input
          type="number"
          min={0}
          value={minSalaryFilter}
          onChange={(e) => setMinSalaryFilter(e.target.value)}
          placeholder={lang === 'ar' ? 'الحد الأدنى للأجر (دج)' : 'Salaire min (DZD)'}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
        />
      </div>

      {/* Results Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-3">
          {loadingMarketplace ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-28 rounded-2xl bg-white border border-slate-200 animate-pulse" />
              ))}
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">{t.empty.noJobs}</p>
              <button
                type="button"
                onClick={() => {
                  setQueryText('');
                  setWilayaFilter('');
                  setTypeFilter('');
                  setCategoryFilter('');
                  setMinSalaryFilter('');
                }}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                {t.actions.resetFilters}
              </button>
            </div>
          ) : (
            filteredJobs.map((job) => {
              const active = selectedJob?.id === job.id;
              const saved = isSaved(job.id);
              return (
                <div
                  key={job.id}
                  className={`bg-white border rounded-2xl p-5 transition-colors ${
                    active ? 'border-teal-600' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedJob(job);
                        setFeedback('');
                      }}
                      className="text-start flex-1 space-y-1.5"
                    >
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-700">{job.companyName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t.employmentTypes[job.employmentType]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatLocalDate(job.createdAt?.toDate ? job.createdAt.toDate() : null, lang)}</span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{job.title}</h3>
                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-teal-600" />
                          {getWilayaLabel(job.wilayaCode, lang)}
                          {job.commune ? ` (${job.commune})` : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular font-semibold text-teal-700">
                          {job.salaryMinDzd
                            ? `${formatDzd(job.salaryMinDzd, lang)}${job.salaryMaxDzd ? ` - ${formatDzd(job.salaryMaxDzd, lang)}` : ''}`
                            : formatDzd(undefined, lang)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 pt-1">
                        {job.requiredSkills.slice(0, 5).join(' · ')}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSave(job)}
                      className="p-2 rounded-lg text-slate-500 hover:text-teal-700 hover:bg-slate-50 shrink-0"
                      aria-label={t.actions.save}
                    >
                      {saved ? <BookmarkCheck className="w-5 h-5 text-teal-600" /> : <Bookmark className="w-5 h-5" />}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Job Detail & Apply Panel */}
        <div className="lg:col-span-5">
          {selectedJob ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 sticky top-32">
              <div className="space-y-1 border-b border-slate-100 pb-4">
                <p className="text-xs text-slate-500">
                  {selectedJob.companyName} · {t.employmentTypes[selectedJob.employmentType]} ·{' '}
                  {selectedJob.status === 'open'
                    ? (lang === 'ar' ? 'مفتوح' : 'Ouvert')
                    : (lang === 'ar' ? 'مغلق' : 'Fermé')}
                </p>
                <h2 className="text-xl font-bold text-slate-900">{selectedJob.title}</h2>
                <p className="text-xs text-slate-600">
                  {getWilayaLabel(selectedJob.wilayaCode, lang)}
                  {selectedJob.commune ? ` · ${selectedJob.commune}` : ''}
                  {selectedJob.deadline ? ` · ${lang === 'ar' ? 'آخر أجل:' : 'Date limite :'} ${selectedJob.deadline}` : ''}
                </p>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold text-slate-900">
                  {lang === 'ar' ? 'وصف الوظيفة' : 'Description'}
                </h3>
                <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">
                  {selectedJob.description}
                </p>
              </div>

              {selectedJob.qualifications && (
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-slate-900">
                    {lang === 'ar' ? 'المؤهلات' : 'Qualifications'}
                  </h3>
                  <p className="text-sm text-slate-700">{selectedJob.qualifications}</p>
                </div>
              )}

              <div className="space-y-1">
                <h3 className="text-xs font-bold text-slate-900">
                  {lang === 'ar' ? 'المهارات المطلوبة' : 'Compétences requises'}
                </h3>
                <p className="text-sm text-slate-700">{selectedJob.requiredSkills.join(' · ')}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleMessageEmployer(selectedJob)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  {t.actions.messageUser}
                </button>
                <button
                  type="button"
                  onClick={() => (user ? setReportTarget(selectedJob) : setActiveTab('auth'))}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:text-rose-700"
                >
                  <Flag className="w-3.5 h-3.5" />
                  {t.actions.report}
                </button>
              </div>

              {/* Application Submission */}
              {selectedJob.status === 'open' && selectedJob.employerId !== user?.uid && (
                <form onSubmit={handleApply} className="border-t border-slate-100 pt-4 space-y-3">
                  <label className="block text-xs font-bold text-slate-900">
                    {t.actions.applyNow}
                  </label>
                  <textarea
                    required
                    minLength={10}
                    maxLength={2000}
                    rows={3}
                    value={coverLetter}
                    onChange={(e) => setCoverLetter(e.target.value)}
                    placeholder={
                      lang === 'ar'
                        ? 'اكتب نبذة مختصرة عن خبرتك وسبب مناسبتك لهذا المنصب...'
                        : 'Présentez brièvement votre expérience et votre motivation...'
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                  {feedback && <p className="text-xs font-medium text-teal-700">{feedback}</p>}
                  <button
                    type="submit"
                    disabled={applyBusy}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700"
                  >
                    <Send className="w-4 h-4" />
                    {applyBusy ? '...' : t.actions.applyNow}
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              {lang === 'ar'
                ? 'اختر عرض عمل من القائمة لعرض التفاصيل والتقديم.'
                : 'Sélectionnez une offre dans la liste pour voir les détails et postuler.'}
            </div>
          )}
        </div>
      </div>

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReportSubmit}
            className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'الإبلاغ عن إعلان مشبوه' : 'Signaler une annonce'}
            </h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            >
              <option value="fraud">{lang === 'ar' ? 'احتيال أو طلب دفع مسبق' : 'Fraude / frais demandés'}</option>
              <option value="spam_duplicate">{lang === 'ar' ? 'إعلان مكرر أو مزعج' : 'Doublon / Spam'}</option>
              <option value="misleading">{lang === 'ar' ? 'معلومات مضللة' : 'Informations trompeuses'}</option>
              <option value="abusive">{lang === 'ar' ? 'محتوى مسيء' : 'Contenu abusif'}</option>
            </select>
            <textarea
              required
              minLength={5}
              maxLength={1000}
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder={lang === 'ar' ? 'اشرح سبب الإبلاغ...' : 'Détaillez le signalement...'}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold"
              >
                {t.actions.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold"
              >
                {t.actions.submit}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
