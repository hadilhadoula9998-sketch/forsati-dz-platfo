import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Clock,
  Flag,
  MapPin,
  MessageSquare,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  ALGERIA_WILAYAS,
  SERVICE_CATEGORIES,
  formatDzd,
  getWilayaLabel,
} from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import {
  createServiceListing,
  createServiceRequest,
  listVisibleReviews,
  runServerFraudCheck,
  startOrOpenConversation,
  submitReport,
  toggleFavorite,
} from '../lib/marketplaceService';
import { classifyMessagingError } from '../lib/messaging';
import type { PricingModel, ReviewDoc, ServiceCategory, ServiceDoc } from '../types/marketplace';

interface ServicesViewProps {
  initialQuery?: string;
  initialWilaya?: string;
}

export const ServicesView: React.FC<ServicesViewProps> = ({ initialQuery = '', initialWilaya = '' }) => {
  const {
    lang,
    user,
    publicUser,
    services,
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
  const [catFilter, setCatFilter] = useState('');
  const [pricingFilter, setPricingFilter] = useState('');

  const [selectedService, setSelectedService] = useState<ServiceDoc | null>(null);
  const [reviews, setReviews] = useState<ReviewDoc[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);

  // Request form
  const [reqDetails, setReqDetails] = useState('');
  const [reqDate, setReqDate] = useState('');
  const [reqBudget, setReqBudget] = useState('');
  const [reqWilaya, setReqWilaya] = useState('16');
  const [reqBusy, setReqBusy] = useState(false);
  const [reqFeedback, setReqFeedback] = useState('');

  // Create service form
  const [svcTitle, setSvcTitle] = useState('');
  const [svcCategory, setSvcCategory] = useState<ServiceCategory>('electrical');
  const [svcPricing, setSvcPricing] = useState<PricingModel>('fixed');
  const [svcPrice, setSvcPrice] = useState('');
  const [svcWilaya, setSvcWilaya] = useState('16');
  const [svcCommune, setSvcCommune] = useState('');
  const [svcAvailability, setSvcAvailability] = useState('');
  const [svcPortfolio, setSvcPortfolio] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createErrors, setCreateErrors] = useState<string[]>([]);

  // Report modal
  const [reportSvc, setReportSvc] = useState<ServiceDoc | null>(null);
  const [reportReason, setReportReason] = useState<'fraud' | 'spam_duplicate' | 'misleading' | 'abusive'>('fraud');
  const [reportDetails, setReportDetails] = useState('');

  useEffect(() => {
    listVisibleReviews().then(setReviews).catch(() => {});
  }, []);

  const filteredServices = useMemo(() => {
    return services.filter((svc) => {
      if (wilayaFilter && svc.wilayaCode !== wilayaFilter) return false;
      if (catFilter && svc.category !== catFilter) return false;
      if (pricingFilter && svc.pricingModel !== pricingFilter) return false;
      if (queryText.trim()) {
        const q = queryText.trim().toLowerCase();
        const hay = `${svc.title} ${svc.providerName} ${svc.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [services, wilayaFilter, catFilter, pricingFilter, queryText]);

  const getServiceReviews = (serviceId: string) =>
    reviews.filter((r) => r.serviceId === serviceId);

  const isEligibleUser = Boolean(
    user &&
      user.emailVerified &&
      publicUser?.isAdultConfirmed === true &&
      publicUser?.accountStatus === 'active'
  );
  const isSuspended = Boolean(user && publicUser?.accountStatus === 'suspended');

  const ensureEligibleAction = (setActionErr?: (msg: string) => void): boolean => {
    if (!user) {
      setActiveTab('auth');
      return false;
    }
    if (!user.emailVerified || !publicUser || publicUser.isAdultConfirmed !== true) {
      setActiveTab('eligibility');
      return false;
    }
    if (publicUser.accountStatus === 'suspended') {
      setActionErr?.(
        lang === 'ar'
          ? 'حسابك موقوف مؤقتاً من طرف الإدارة ولا يمكنك تنفيذ هذه العملية.'
          : 'Votre compte est suspendu par la modération ; cette action est bloquée.'
      );
      return false;
    }
    return true;
  };

  const isSaved = (id: string) =>
    favorites.some((f) => f.targetType === 'service' && f.targetId === id);

  const handleToggleSave = async (svc: ServiceDoc) => {
    if (!ensureEligibleAction(setReqFeedback)) return;
    await toggleFavorite({
      userId: user!.uid,
      targetType: 'service',
      targetId: svc.id,
      targetTitle: svc.title,
      currentlySaved: isSaved(svc.id),
    });
    await refreshFavorites();
  };

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureEligibleAction((msg) => setCreateErrors([msg]))) return;
    setCreateBusy(true);
    setCreateErrors([]);
    try {
      const priceNum = svcPrice ? Number(svcPrice) : undefined;
      const fraudData = await runServerFraudCheck({
        kind: 'service',
        title: svcTitle,
        description: svcDesc,
        existingTitles: services.map((s) => s.title),
        priceDzd: priceNum,
      });
      if (fraudData.blocked) {
        setCreateErrors(lang === 'ar' ? fraudData.flagsAr : fraudData.flagsFr);
        setCreateBusy(false);
        return;
      }

      await createServiceListing({
        providerId: user!.uid,
        providerName: publicUser?.displayName || user!.displayName || 'مقدم خدمة',
        title: svcTitle,
        description: svcDesc,
        category: svcCategory,
        pricingModel: svcPricing,
        priceDzd: priceNum,
        wilayaCode: svcWilaya,
        commune: svcCommune,
        availability: svcAvailability,
        portfolioCaptions: svcPortfolio.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6),
      });
      setSvcTitle('');
      setSvcDesc('');
      setShowCreateForm(false);
      await refreshMarketplace();
    } catch (err) {
      setCreateErrors([err instanceof Error ? err.message : 'Error']);
    } finally {
      setCreateBusy(false);
    }
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedService) return;
    if (!ensureEligibleAction(setReqFeedback)) return;
    setReqBusy(true);
    setReqFeedback('');
    try {
      await createServiceRequest({
        service: selectedService,
        customerId: user!.uid,
        customerName: publicUser?.displayName || user!.displayName || 'زبون',
        wilayaCode: reqWilaya,
        details: reqDetails,
        preferredDate: reqDate,
        budgetDzd: reqBudget ? Number(reqBudget) : undefined,
      });
      setReqDetails('');
      setReqFeedback(
        lang === 'ar'
          ? 'تم إرسال طلب الخدمة بنجاح! سيتلقى مقدم الخدمة إشعاراً فورياً.'
          : 'Demande de service envoyée ! Le prestataire a été notifié.'
      );
    } catch (err) {
      setReqFeedback(err instanceof Error ? err.message : 'Error');
    } finally {
      setReqBusy(false);
    }
  };

  const handleMessageProvider = async (svc: ServiceDoc) => {
    if (!ensureEligibleAction(setReqFeedback)) return;
    try {
      const convId = await startOrOpenConversation({
        currentUid: user!.uid,
        currentName: publicUser?.displayName || user!.displayName || 'زبون',
        otherUid: svc.providerId,
        otherName: svc.providerName,
        contextType: 'service',
        contextId: svc.id,
        contextTitle: svc.title,
      });
      setSelectedConversationId(convId);
      setActiveTab('messages');
    } catch (err) {
      setReqFeedback(classifyMessagingError(err, lang).message);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportSvc) return;
    if (!ensureEligibleAction(setReqFeedback)) return;
    await submitReport({
      reporterId: user!.uid,
      targetType: 'service',
      targetId: reportSvc.id,
      reason: reportReason,
      details: reportDetails,
    });
    setReportSvc(null);
    setReportDetails('');
  };

  const getCategoryLabel = (id: string) => {
    const found = SERVICE_CATEGORIES.find((c) => c.id === id);
    return found ? (lang === 'ar' ? found.ar : found.fr) : id;
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t.nav.services}</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {lang === 'ar'
              ? 'الخدمات الحرفية والعمل الحر في 14 تخصصاً عبر الجزائر'
              : 'Services artisanaux et missions freelance dans 14 catégories'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!ensureEligibleAction(setReqFeedback)) return;
            setShowCreateForm((v) => !v);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
        >
          <Plus className="w-4 h-4" />
          {t.actions.postService}
        </button>
      </div>

      {isSuspended && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
          {lang === 'ar'
            ? 'حسابك موقوف مؤقتاً من طرف الإدارة — يمكنك تصفح الخدمات فقط بينما تم تعطيل نشر الخدمات وإرسال الطلبات.'
            : 'Votre compte est suspendu — la consultation reste possible mais la publication et les demandes sont bloquées.'}
        </div>
      )}
      {!isEligibleUser && !isSuspended && user && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            {lang === 'ar'
              ? 'يرجى استكمال تأكيد الأهلية (18+) قبل عرض أو طلب الخدمات.'
              : 'Complétez la confirmation d\'éligibilité (18+) avant de publier ou commander.'}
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

      {showCreateForm && (
        <form
          onSubmit={handleCreateService}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-lg font-bold text-slate-900">{t.actions.postService}</h2>
            <button type="button" onClick={() => setShowCreateForm(false)} className="p-1 text-slate-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          {createErrors.length > 0 && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
              {createErrors.map((errText, idx) => (
                <p key={idx}>{errText}</p>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'عنوان الخدمة' : 'Titre du service'}
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={svcTitle}
                onChange={(e) => setSvcTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'التصنيف' : 'Catégorie'}
              </label>
              <select
                value={svcCategory}
                onChange={(e) => setSvcCategory(e.target.value as ServiceCategory)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {SERVICE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {lang === 'ar' ? c.ar : c.fr}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'طريقة التسعير' : 'Tarification'}
              </label>
              <select
                value={svcPricing}
                onChange={(e) => setSvcPricing(e.target.value as PricingModel)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
              >
                {(Object.keys(t.pricingModels) as PricingModel[]).map((k) => (
                  <option key={k} value={k}>
                    {t.pricingModels[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'السعر الابتدائي (دج)' : 'Tarif indicatif (DZD)'}
              </label>
              <input
                type="number"
                min={0}
                value={svcPrice}
                onChange={(e) => setSvcPrice(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'الولاية' : 'Wilaya'}
              </label>
              <select
                value={svcWilaya}
                onChange={(e) => setSvcWilaya(e.target.value)}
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
                {lang === 'ar' ? 'أوقات التوفر' : 'Disponibilité'}
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={160}
                placeholder={lang === 'ar' ? 'السبت - الخميس · 08:00 - 18:00' : 'Sam - Jeu · 08h - 18h'}
                value={svcAvailability}
                onChange={(e) => setSvcAvailability(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'البلدية (اختياري)' : 'Commune'}
              </label>
              <input
                type="text"
                value={svcCommune}
                onChange={(e) => setSvcCommune(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {lang === 'ar' ? 'نماذج من الأعمال (مفصولة بفاصلة)' : 'Réalisations portfolio (séparées par virgule)'}
              </label>
              <input
                type="text"
                value={svcPortfolio}
                onChange={(e) => setSvcPortfolio(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {lang === 'ar' ? 'وصف الخدمة والخبرة' : 'Description détaillée'}
            </label>
            <textarea
              required
              minLength={20}
              maxLength={3000}
              rows={3}
              value={svcDesc}
              onChange={(e) => setSvcDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold"
            >
              {t.actions.cancel}
            </button>
            <button
              type="submit"
              disabled={createBusy}
              className="px-5 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
            >
              {createBusy ? '...' : t.actions.submit}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
          value={catFilter}
          onChange={(e) => setCatFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
        >
          <option value="">{lang === 'ar' ? 'كل التصنيفات (14)' : 'Toutes catégories (14)'}</option>
          {SERVICE_CATEGORIES.map((c) => (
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
          value={pricingFilter}
          onChange={(e) => setPricingFilter(e.target.value)}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
        >
          <option value="">{lang === 'ar' ? 'كل طرق التسعير' : 'Toute tarification'}</option>
          {(Object.keys(t.pricingModels) as PricingModel[]).map((k) => (
            <option key={k} value={k}>
              {t.pricingModels[k]}
            </option>
          ))}
        </select>
      </div>

      {/* Results Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-3">
          {loadingMarketplace ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-28 rounded-2xl bg-white border border-slate-200 animate-pulse" />
              ))}
            </div>
          ) : filteredServices.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">{t.empty.noServices}</p>
              <button
                type="button"
                onClick={() => {
                  setQueryText('');
                  setWilayaFilter('');
                  setCatFilter('');
                  setPricingFilter('');
                }}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                {t.actions.resetFilters}
              </button>
            </div>
          ) : (
            filteredServices.map((svc) => {
              const svcReviews = getServiceReviews(svc.id);
              const avg =
                svcReviews.length > 0
                  ? (svcReviews.reduce((s, r) => s + r.rating, 0) / svcReviews.length).toFixed(1)
                  : null;
              return (
                <div
                  key={svc.id}
                  className={`bg-white border rounded-2xl p-5 transition-colors ${
                    selectedService?.id === svc.id ? 'border-teal-600' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedService(svc);
                        setReqFeedback('');
                      }}
                      className="text-start flex-1 space-y-1.5"
                    >
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-700">{svc.providerName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getCategoryLabel(svc.category)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t.pricingModels[svc.pricingModel]}</span>
                      </div>
                      <h3 className="text-base font-bold text-slate-900">{svc.title}</h3>
                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-teal-600" />
                          {getWilayaLabel(svc.wilayaCode, lang)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular font-semibold text-teal-700">
                          {svc.priceDzd ? formatDzd(svc.priceDzd, lang) : t.pricingModels[svc.pricingModel]}
                        </span>
                        {avg && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-amber-600 font-semibold tabular-nums">
                              <Star className="w-3.5 h-3.5 fill-amber-500" />
                              {avg} ({svcReviews.length})
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSave(svc)}
                      className="p-2 rounded-lg text-slate-500 hover:text-teal-700"
                      aria-label={t.actions.save}
                    >
                      {isSaved(svc.id) ? (
                        <BookmarkCheck className="w-5 h-5 text-teal-600" />
                      ) : (
                        <Bookmark className="w-5 h-5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Service Details + Request Form + Verified Reviews */}
        <div className="lg:col-span-5">
          {selectedService ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 sticky top-32">
              <div className="space-y-1 border-b border-slate-100 pb-4">
                <p className="text-xs text-slate-500">
                  {selectedService.providerName} · {getCategoryLabel(selectedService.category)}
                </p>
                <h2 className="text-xl font-bold text-slate-900">{selectedService.title}</h2>
                <p className="text-xs text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-600" />
                  {selectedService.availability}
                </p>
              </div>

              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {selectedService.description}
              </p>

              {selectedService.portfolioCaptions && selectedService.portfolioCaptions.length > 0 && (
                <div className="space-y-1">
                  <h3 className="text-xs font-bold text-slate-900">
                    {lang === 'ar' ? 'أعمال سابقة' : 'Portfolio'}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {selectedService.portfolioCaptions.join(' · ')}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleMessageProvider(selectedService)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  {t.actions.messageUser}
                </button>
                <button
                  type="button"
                  onClick={() => (user ? setReportSvc(selectedService) : setActiveTab('auth'))}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:text-rose-700"
                >
                  <Flag className="w-3.5 h-3.5" />
                  {t.actions.report}
                </button>
              </div>

              {selectedService.providerId !== user?.uid && (
                <form onSubmit={handleSendRequest} className="border-t border-slate-100 pt-4 space-y-3">
                  <h3 className="text-xs font-bold text-slate-900">{t.actions.requestService}</h3>
                  <div className="grid grid-cols-2 gap-2.5">
                    <select
                      value={reqWilaya}
                      onChange={(e) => setReqWilaya(e.target.value)}
                      className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white"
                    >
                      {ALGERIA_WILAYAS.map((w) => (
                        <option key={w.code} value={w.code}>
                          {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={reqDate}
                      onChange={(e) => setReqDate(e.target.value)}
                      className="px-3 py-2 text-xs rounded-lg border border-slate-200"
                    />
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={reqBudget}
                    onChange={(e) => setReqBudget(e.target.value)}
                    placeholder={lang === 'ar' ? 'الميزانية التقديرية (دج)' : 'Budget estimé (DZD)'}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 font-mono-tabular"
                  />
                  <textarea
                    required
                    minLength={10}
                    maxLength={1500}
                    rows={3}
                    value={reqDetails}
                    onChange={(e) => setReqDetails(e.target.value)}
                    placeholder={lang === 'ar' ? 'اشرح تفاصيل الخدمة المطلوبة...' : 'Décrivez votre besoin...'}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
                  />
                  {reqFeedback && <p className="text-xs font-medium text-teal-700">{reqFeedback}</p>}
                  <button
                    type="submit"
                    disabled={reqBusy}
                    className="w-full py-2.5 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700"
                  >
                    {reqBusy ? '...' : t.actions.requestService}
                  </button>
                </form>
              )}

              {/* Verified Reviews */}
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <h3 className="text-xs font-bold text-slate-900">
                  {lang === 'ar' ? 'تقييمات العملاء الموثقة' : 'Avis clients vérifiés'}
                </h3>
                {getServiceReviews(selectedService.id).length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'ar'
                      ? 'لا توجد تقييمات بعد. تُنشر التقييمات فقط بعد إتمام طلب خدمة فعلي.'
                      : 'Aucun avis pour le moment. Les avis ne sont publiés qu\'après finalisation d\'une prestation.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {getServiceReviews(selectedService.id).map((rev) => (
                      <div key={rev.id} className="text-xs border-b border-slate-100 pb-2 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-slate-800">{rev.authorName}</span>
                          <span className="text-amber-600 font-semibold tabular-nums">{rev.rating}/5</span>
                        </div>
                        <p className="text-slate-600">{rev.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              {lang === 'ar'
                ? 'اختر خدمة من القائمة لعرض التفاصيل وطلب الخدمة.'
                : 'Sélectionnez un service pour consulter les détails et envoyer une demande.'}
            </div>
          )}
        </div>
      </div>

      {reportSvc && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReportSubmit}
            className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'الإبلاغ عن خدمة' : 'Signaler un service'}
            </h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white"
            >
              <option value="fraud">{lang === 'ar' ? 'احتيال' : 'Fraude'}</option>
              <option value="spam_duplicate">{lang === 'ar' ? 'تكرار / إزعاج' : 'Doublon / Spam'}</option>
              <option value="misleading">{lang === 'ar' ? 'معلومات غير صحيحة' : 'Trompeur'}</option>
              <option value="abusive">{lang === 'ar' ? 'محتوى مسيء' : 'Abusif'}</option>
            </select>
            <textarea
              required
              minLength={5}
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportSvc(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold"
              >
                {t.actions.cancel}
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold">
                {t.actions.submit}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
