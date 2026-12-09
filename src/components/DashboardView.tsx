import React, { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Star } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS, formatDzd, formatLocalDate, getWilayaLabel } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  createOrUpdateCompany,
  listEmployerApplications,
  listEmployerJobs,
  listMyApplications,
  listMyCompanies,
  listMyServiceRequests,
  submitVerifiedReview,
  toggleFavorite,
  toggleJobStatus,
  updateApplicationStatus,
  updateServiceRequestStatus,
} from '../lib/marketplaceService';
import type {
  ApplicationStatus,
  CompanyDoc,
  JobApplicationDoc,
  JobDoc,
  ServiceRequestDoc,
  ServiceRequestStatus,
} from '../types/marketplace';

export const DashboardView: React.FC = () => {
  const {
    lang,
    authReady,
    user,
    publicUser,
    favorites,
    refreshFavorites,
    refreshMarketplace,
    setActiveTab,
  } = useApp();
  const t = TRANSLATIONS[lang];

  const [section, setSection] = useState<'candidate' | 'employer' | 'services' | 'saved'>('candidate');
  const [myApps, setMyApps] = useState<JobApplicationDoc[]>([]);
  const [employerJobs, setEmployerJobs] = useState<JobDoc[]>([]);
  const [employerApps, setEmployerApps] = useState<JobApplicationDoc[]>([]);
  const [companies, setCompanies] = useState<CompanyDoc[]>([]);
  const [customerReqs, setCustomerReqs] = useState<ServiceRequestDoc[]>([]);
  const [providerReqs, setProviderReqs] = useState<ServiceRequestDoc[]>([]);
  const [loading, setLoading] = useState(false);

  // Company form
  const [compName, setCompName] = useState('');
  const [compSector, setCompSector] = useState('');
  const [compWilaya, setCompWilaya] = useState('16');
  const [compSize, setCompSize] = useState<'1-10' | '11-50' | '51-200' | '200+'>('1-10');

  // Review modal
  const [reviewReq, setReviewReq] = useState<ServiceRequestDoc | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');

  const loadDashboard = async () => {
    if (!user?.uid) return;
    setLoading(true);
    try {
      const [apps, eJobs, eApps, comps, sReqs] = await Promise.all([
        listMyApplications(user.uid),
        listEmployerJobs(user.uid),
        listEmployerApplications(user.uid),
        listMyCompanies(user.uid),
        listMyServiceRequests(user.uid),
      ]);
      setMyApps(apps);
      setEmployerJobs(eJobs);
      setEmployerApps(eApps);
      setCompanies(comps);
      setCustomerReqs(sReqs.asCustomer);
      setProviderReqs(sReqs.asProvider);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authReady && user?.uid) {
      loadDashboard();
    }
  }, [authReady, user?.uid]);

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
            ? 'يجب استكمال تأكيد البريد الإلكتروني والأهلية القانونية (18+) قبل استخدام لوحة التحكم.'
            : 'Veuillez finaliser la vérification e-mail et l\'éligibilité (18+) pour accéder au tableau de bord.'}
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

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    await createOrUpdateCompany(user.uid, {
      name: compName,
      sector: compSector,
      wilayaCode: compWilaya,
      size: compSize,
    });
    setCompName('');
    setCompSector('');
    await loadDashboard();
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewReq) return;
    try {
      await submitVerifiedReview({
        request: reviewReq,
        authorId: user.uid,
        authorName: publicUser?.displayName || user.displayName || 'زبون',
        rating,
        comment,
      });
      setReviewReq(null);
      setComment('');
      setReviewMsg(lang === 'ar' ? 'تم نشر تقييمك الموثق بنجاح.' : 'Votre avis vérifié a été publié.');
    } catch (err) {
      setReviewMsg(err instanceof Error ? err.message : 'Error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.nav.dashboard}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {publicUser?.displayName || user.displayName} ·{' '}
            {publicUser?.capabilities.map((c) => t.roles[c]).join(' / ')}
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl">
          {[
            { id: 'candidate', label: lang === 'ar' ? 'ترشحاتي' : 'Mes candidatures' },
            { id: 'employer', label: lang === 'ar' ? 'بوابة الشركة' : 'Espace employeur' },
            { id: 'services', label: lang === 'ar' ? 'طلبات الخدمات' : 'Demandes services' },
            { id: 'saved', label: lang === 'ar' ? 'المحفوظات' : 'Favoris' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id as typeof section)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                section === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-2xl divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{myApps.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'طلبات التوظيف المرسلة' : 'Candidatures envoyées'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">{employerApps.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'مرشحون لعروضك' : 'Candidats reçus'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-slate-900 tabular-nums">
            {customerReqs.length + providerReqs.length}
          </div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'طلبات الخدمات النشطة' : 'Demandes de service'}</div>
        </div>
        <div className="p-4">
          <div className="text-xl font-bold text-teal-700 tabular-nums">{favorites.length}</div>
          <div className="text-xs text-slate-500">{lang === 'ar' ? 'العناصر المحفوظة' : 'Éléments enregistrés'}</div>
        </div>
      </div>

      {isSuspended && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          {lang === 'ar'
            ? 'حسابك موقوف مؤقتاً من طرف الإدارة — تتوفر صلاحية العرض فقط وتُمنع التعديلات أو الردود.'
            : 'Compte suspendu par la modération — consultation seule, toute modification est bloquée.'}
        </div>
      )}

      {reviewMsg && (
        <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs font-medium">
          {reviewMsg}
        </div>
      )}

      {loading ? (
        <div className="h-40 rounded-2xl bg-white border border-slate-200 animate-pulse" />
      ) : (
        <>
          {section === 'candidate' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-bold text-slate-900">
                {lang === 'ar' ? 'تتبع طلبات التوظيف' : 'Suivi des candidatures'}
              </h2>
              {myApps.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  {lang === 'ar' ? 'لم تتقدم لأي وظيفة بعد.' : 'Aucune candidature pour le moment.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {myApps.map((app) => (
                    <div key={app.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{app.jobTitle}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {formatLocalDate(app.createdAt?.toDate ? app.createdAt.toDate() : null, lang)}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-teal-700">
                        {t.appStatuses[app.status]}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'employer' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-teal-600" />
                  {lang === 'ar' ? 'ملف الشركة / المؤسسة' : 'Profil entreprise'}
                </h2>
                <form onSubmit={handleSaveCompany} className="space-y-3">
                  <input
                    type="text"
                    required
                    placeholder={lang === 'ar' ? 'اسم الشركة' : 'Nom de l\'entreprise'}
                    value={compName}
                    onChange={(e) => setCompName(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                  <input
                    type="text"
                    required
                    placeholder={lang === 'ar' ? 'القطاع (مثال: تكنولوجيا، بناء)' : 'Secteur d\'activité'}
                    value={compSector}
                    onChange={(e) => setCompSector(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={compWilaya}
                      onChange={(e) => setCompWilaya(e.target.value)}
                      className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
                    >
                      {ALGERIA_WILAYAS.map((w) => (
                        <option key={w.code} value={w.code}>
                          {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
                        </option>
                      ))}
                    </select>
                    <select
                      value={compSize}
                      onChange={(e) => setCompSize(e.target.value as typeof compSize)}
                      className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="1-10">1-10</option>
                      <option value="11-50">11-50</option>
                      <option value="51-200">51-200</option>
                      <option value="200+">200+</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={isSuspended}
                    className="w-full py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {lang === 'ar' ? 'تسجيل المؤسسة' : 'Enregistrer l\'entreprise'}
                  </button>
                </form>

                {companies.length > 0 && (
                  <div className="border-t border-slate-100 pt-3 space-y-2">
                    {companies.map((c) => (
                      <div key={c.id} className="text-xs">
                        <div className="font-bold text-slate-900">{c.name}</div>
                        <div className="text-slate-500">
                          {c.sector} · {getWilayaLabel(c.wilayaCode, lang)} · {c.size}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 space-y-6">
                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                  <h2 className="text-lg font-bold text-slate-900">
                    {lang === 'ar' ? 'عروض العمل المنشورة' : 'Mes offres publiées'}
                  </h2>
                  {employerJobs.length === 0 ? (
                    <p className="text-xs text-slate-500">{t.empty.noJobs}</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {employerJobs.map((j) => (
                        <div key={j.id} className="py-3 flex items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-bold text-slate-900">{j.title}</div>
                            <div className="text-xs text-slate-500">
                              {getWilayaLabel(j.wilayaCode, lang)} · {j.status}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await toggleJobStatus(j.id, j.status === 'open' ? 'closed' : 'open');
                              await loadDashboard();
                              await refreshMarketplace();
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold hover:bg-slate-50"
                          >
                            {j.status === 'open'
                              ? (lang === 'ar' ? 'إغلاق العرض' : 'Clôturer')
                              : (lang === 'ar' ? 'إعادة فتح' : 'Rouvrir')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                  <h2 className="text-lg font-bold text-slate-900">
                    {lang === 'ar' ? 'المترشحون الواردون' : 'Candidatures reçues'}
                  </h2>
                  {employerApps.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'ar' ? 'لا توجد طلبات واردة بعد.' : 'Aucune candidature reçue.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {employerApps.map((app) => (
                        <div key={app.id} className="py-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-sm font-bold text-slate-900">
                                {app.applicantName} — {app.jobTitle}
                              </div>
                              <p className="text-xs text-slate-600 mt-0.5">{app.coverLetter}</p>
                            </div>
                            <span className="text-xs font-semibold text-teal-700">
                              {t.appStatuses[app.status]}
                            </span>
                          </div>
                          {!(app.status === 'accepted' || app.status === 'rejected') && (
                            <div className="flex flex-wrap gap-2">
                              {(['reviewing', 'shortlisted', 'accepted', 'rejected'] as ApplicationStatus[]).map(
                                (st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={async () => {
                                      await updateApplicationStatus(app, user.uid, st);
                                      await loadDashboard();
                                    }}
                                    className="px-2.5 py-1 rounded-md border border-slate-200 text-[11px] font-semibold hover:bg-slate-50"
                                  >
                                    {t.appStatuses[st]}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'services' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                <h2 className="text-lg font-bold text-slate-900">
                  {lang === 'ar' ? 'طلبات الخدمات التي أرسلتها (كزَبون)' : 'Mes demandes envoyées (Client)'}
                </h2>
                {customerReqs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'ar' ? 'لم ترسل أي طلب خدمة بعد.' : 'Aucune demande envoyée.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {customerReqs.map((r) => (
                      <div key={r.id} className="py-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900">{r.serviceTitle}</span>
                          <span className="text-xs font-semibold text-teal-700">{t.reqStatuses[r.status]}</span>
                        </div>
                        <p className="text-xs text-slate-600">{r.details}</p>
                        {r.budgetDzd && (
                          <p className="text-xs font-mono-tabular text-slate-500">{formatDzd(r.budgetDzd, lang)}</p>
                        )}
                        <div className="flex gap-2">
                          {r.status === 'pending' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateServiceRequestStatus(r, user.uid, 'cancelled');
                                await loadDashboard();
                              }}
                              className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-semibold text-rose-700"
                            >
                              {t.actions.cancel}
                            </button>
                          )}
                          {r.status === 'completed' && (
                            <button
                              type="button"
                              onClick={() => setReviewReq(r)}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800"
                            >
                              <Star className="w-3 h-3" />
                              {lang === 'ar' ? 'تقييم الخدمة الموثق' : 'Laisser un avis vérifié'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                <h2 className="text-lg font-bold text-slate-900">
                  {lang === 'ar' ? 'طلبات الزبائن الواردة (كمقدم خدمة)' : 'Demandes reçues (Prestataire)'}
                </h2>
                {providerReqs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'ar' ? 'لا توجد طلبات واردة بعد.' : 'Aucune demande reçue.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {providerReqs.map((r) => (
                      <div key={r.id} className="py-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900">
                            {r.customerName} — {r.serviceTitle}
                          </span>
                          <span className="text-xs font-semibold text-teal-700">{t.reqStatuses[r.status]}</span>
                        </div>
                        <p className="text-xs text-slate-600">{r.details}</p>
                        {!(r.status === 'completed' || r.status === 'cancelled') && (
                          <div className="flex flex-wrap gap-2">
                            {(['accepted', 'in_progress', 'completed', 'cancelled'] as ServiceRequestStatus[]).map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={async () => {
                                    await updateServiceRequestStatus(r, user.uid, st);
                                    await loadDashboard();
                                  }}
                                  className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-semibold hover:bg-slate-50"
                                >
                                  {t.reqStatuses[st]}
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'saved' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
              <h2 className="text-lg font-bold text-slate-900">
                {lang === 'ar' ? 'الوظائف والخدمات المحفوظة' : 'Emplois et services enregistrés'}
              </h2>
              {favorites.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'ar' ? 'لا توجد عناصر محفوظة.' : 'Aucun favori enregistré.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {favorites.map((fav) => (
                    <div key={fav.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{fav.targetTitle}</div>
                        <div className="text-xs text-slate-500">
                          {fav.targetType === 'job' ? t.nav.jobs : t.nav.services}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleFavorite({
                            userId: user.uid,
                            targetType: fav.targetType,
                            targetId: fav.targetId,
                            targetTitle: fav.targetTitle,
                            currentlySaved: true,
                          });
                          await refreshFavorites();
                        }}
                        className="text-xs font-semibold text-rose-700 hover:underline"
                      >
                        {lang === 'ar' ? 'إزالة' : 'Retirer'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Business Model Roadmap Card (No Payment Collection) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-600" />
          <h3 className="text-sm font-bold text-slate-900">
            {lang === 'ar'
              ? 'الخدمات الأساسية مجانية — جاهزية المزايا الاختيارية للشركات'
              : 'Services essentiels gratuits — Architecture prête pour les options Pro'}
          </h3>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          {lang === 'ar'
            ? 'جميع الميزات الأساسية للبحث عن عمل، تقديم الطلبات، وعرض الخدمات مجانية بالكامل. البنية التحتية مصممة لاستقبال الإعلانات المميزة واشتراكات الشركات وأدوات التوظيف المتقدمة فور تفعيل مزود دفع معتمد مستقبلاً.'
            : 'Toutes les fonctionnalités essentielles sont gratuites. L\'architecture supporte déjà les champs de mise en avant et abonnements entreprises pour une activation ultérieure avec un prestataire de paiement agréé.'}
        </p>
      </div>

      {/* Verified Review Modal */}
      {reviewReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReview}
            className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'تقييم الخدمة المكتملة' : 'Évaluer la prestation terminée'}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'التقييم (1 إلى 5)' : 'Note (1 à 5)'}
              </label>
              <select
                value={rating}
                onChange={(e) => setRating(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>{n} / 5</option>
                ))}
              </select>
            </div>
            <textarea
              required
              minLength={5}
              maxLength={800}
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={lang === 'ar' ? 'اكتب تجربتك مع مقدم الخدمة...' : 'Partagez votre expérience...'}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold"
              >
                {t.actions.cancel}
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold">
                {t.actions.submit}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
