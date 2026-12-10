import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Code2, Database, ExternalLink, MessageCircle, Search, ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ALGERIA_WILAYAS, SERVICE_CATEGORIES, formatDzd, getWilayaLabel } from '../data/algeria';
import { TRANSLATIONS } from '../data/i18n';
import { seedTestFixtures } from '../lib/marketplaceService';

interface HomeViewProps {
  onQuickSearch: (queryText: string, wilayaCode: string, target: 'jobs' | 'services') => void;
}

export const HomeView: React.FC<HomeViewProps> = ({ onQuickSearch }) => {
  const { lang, setActiveTab, jobs, services, user, isAdmin, publicUser, refreshMarketplace } = useApp();
  const t = TRANSLATIONS[lang];
  const [searchText, setSearchText] = useState('');
  const [wilayaCode, setWilayaCode] = useState('');
  const [searchTarget, setSearchTarget] = useState<'jobs' | 'services'>('jobs');
  const [seeding, setSeeding] = useState(false);
  const [seedFeedback, setSeedFeedback] = useState('');

  const ArrowIcon = lang === 'ar' ? ArrowLeft : ArrowRight;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onQuickSearch(searchText, wilayaCode, searchTarget);
  };

  const handleSeedFixtures = async () => {
    if (!user) {
      setActiveTab('auth');
      return;
    }
    setSeeding(true);
    setSeedFeedback('');
    try {
      await seedTestFixtures(user.uid, publicUser?.displayName || user.displayName || 'مستخدم فرصتي');
      await refreshMarketplace();
      setSeedFeedback(
        lang === 'ar'
          ? 'تمت إضافة 4 نماذج تجريبية بنجاح إلى قاعدة البيانات للاختبار.'
          : '4 annonces modèles de test ont été ajoutées avec succès.'
      );
    } catch (err) {
      setSeedFeedback(err instanceof Error ? err.message : 'Error');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-16 pb-20 lg:pb-12">
      {/* Hero Split */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-8 lg:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6 py-4">
            <p className="text-xs font-semibold text-teal-700 tracking-wide">
              {t.hero.kicker}
            </p>
            <h1 className="text-[clamp(2rem,3.6vw,3.15rem)] font-bold text-slate-900 leading-tight text-balance">
              {t.hero.title}
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
              {t.hero.subtitle}
            </p>

            {/* Unified Search Bar */}
            <form
              onSubmit={handleSearchSubmit}
              className="bg-white border border-slate-200 rounded-2xl p-3 space-y-3"
            >
              <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => setSearchTarget('jobs')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    searchTarget === 'jobs'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.nav.jobs}
                </button>
                <button
                  type="button"
                  onClick={() => setSearchTarget('services')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    searchTarget === 'services'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.nav.services}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-6 relative">
                  <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder={t.hero.searchPlaceholder}
                    className="w-full ps-9 pe-3 py-2.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-teal-600"
                  />
                </div>
                <div className="sm:col-span-4">
                  <select
                    value={wilayaCode}
                    onChange={(e) => setWilayaCode(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-teal-600"
                  >
                    <option value="">{t.hero.allWilayas}</option>
                    {ALGERIA_WILAYAS.map((w) => (
                      <option key={w.code} value={w.code}>
                        {w.code} — {lang === 'ar' ? w.nameAr : w.nameFr}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    className="w-full h-full min-h-[42px] px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 transition-colors whitespace-nowrap"
                  >
                    {t.actions.search}
                  </button>
                </div>
              </div>
            </form>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => setActiveTab('jobs')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
              >
                <span>{t.hero.primaryCta}</span>
                <ArrowIcon className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="h-full min-h-[280px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-900 relative">
              <img
                src="/src/assets/images/hero_forsati_algeria_1796729013744.jpg"
                alt={lang === 'ar' ? 'مهنيون جزائريون في بيئة عمل حديثة' : 'Professionnels algériens collaborant'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/20 to-transparent flex items-end p-6">
                <p className="text-white text-sm font-medium leading-relaxed">
                  {lang === 'ar'
                    ? 'ربط مباشر بين الكفاءات الوطنية، المؤسسات، والحرفيين في جميع الولايات.'
                    : 'Mise en relation directe des talents, entreprises et artisans à travers tout le pays.'}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Full-Width 4-Column Structural Metrics Strip */}
        <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-2xl bg-white divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
          <div className="p-5">
            <div className="text-2xl font-bold text-slate-900 tabular-nums">58</div>
            <div className="text-xs text-slate-600 mt-1">{t.stats.wilayas}</div>
          </div>
          <div className="p-5">
            <div className="text-2xl font-bold text-slate-900 tabular-nums">14</div>
            <div className="text-xs text-slate-600 mt-1">{t.stats.categories}</div>
          </div>
          <div className="p-5">
            <div className="text-2xl font-bold text-slate-900 tabular-nums">6</div>
            <div className="text-xs text-slate-600 mt-1">{t.stats.roles}</div>
          </div>
          <div className="p-5">
            <div className="text-2xl font-bold text-teal-700 font-mono-tabular">DZD</div>
            <div className="text-xs text-slate-600 mt-1">{t.stats.currency}</div>
          </div>
        </div>
      </section>

      {/* Visual Marketplace Showcase */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'مسارات العمل والخدمات في فرصتي DZ' : 'Filières emploi et services sur FORSATI DZ'}
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              {lang === 'ar'
                ? 'من التوظيف المؤسسي إلى العمل الحر والمهن الحرفية الميدانية.'
                : 'De l\'emploi salarié aux prestations freelance et artisanales de proximité.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('services')}
            className="text-sm font-semibold text-teal-700 hover:underline"
          >
            {lang === 'ar' ? 'تصفح كل التصنيفات (14)' : 'Voir les 14 catégories'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
              <img
                src="/src/assets/images/service_craftsman_solar_1796729014210.jpg"
                alt={lang === 'ar' ? 'تقني كهرباء وصيانة' : 'Technicien électricité'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-5 space-y-2 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  {lang === 'ar' ? 'الكهرباء · السباكة · الصيانة' : 'Électricité · Plomberie · Maintenance'}
                </p>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  {lang === 'ar' ? 'حرفيون ومقدمو خدمات محليون' : 'Artisans et prestataires locaux'}
                </h3>
                <p className="text-sm text-slate-600 mt-1.5">
                  {lang === 'ar'
                    ? 'اطلب خدمة منزلية أو صناعية حسب الولاية والبلدية مع تقييمات موثقة بعد إتمام الطلب.'
                    : 'Commandez une intervention par wilaya et commune avec avis vérifiés après prestation.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onQuickSearch('', '', 'services')}
                className="mt-4 text-sm font-semibold text-teal-700 hover:underline self-start"
              >
                {lang === 'ar' ? 'استعراض خدمات الحرفيين' : 'Parcourir les services'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
              <img
                src="/src/assets/images/service_digital_freelance_1796729014171.jpg"
                alt={lang === 'ar' ? 'عمل حر وتطوير رقمي' : 'Freelance digital'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-5 space-y-2 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  {lang === 'ar' ? 'البرمجة · التصميم · التسويق' : 'Programmation · Design · Marketing'}
                </p>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  {lang === 'ar' ? 'المستقلون والكفاءات الرقمية' : 'Freelances et talents numériques'}
                </h3>
                <p className="text-sm text-slate-600 mt-1.5">
                  {lang === 'ar'
                    ? 'مشاريع عن بُعد أو حضورية بتسعير واضح بالدينار الجزائري وتواصل مباشر آمن.'
                    : 'Missions à distance ou sur site avec tarification transparente en DZD et messagerie directe.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('matching')}
                className="mt-4 text-sm font-semibold text-teal-700 hover:underline self-start"
              >
                {lang === 'ar' ? 'تجربة محرك التوافق الذكي' : 'Tester le matching intelligent'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
            <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
              <img
                src="/src/assets/images/service_interior_craft_1796729015641.jpg"
                alt={lang === 'ar' ? 'نجارة وحرف يدوية' : 'Menuiserie artisanale'}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-5 space-y-2 flex-1 flex flex-col justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  {lang === 'ar' ? 'النجارة · البناء · النقل' : 'Menuiserie · BTP · Transport'}
                </p>
                <h3 className="text-lg font-bold text-slate-900 mt-1">
                  {lang === 'ar' ? 'توظيف الشركات والمقاولات' : 'Recrutement entreprises & chantiers'}
                </h3>
                <p className="text-sm text-slate-600 mt-1.5">
                  {lang === 'ar'
                    ? 'عقود دائمة ومؤقتة ودوام جزئي وتربصات مهنية مع تتبع فوري لحالة الترشح.'
                    : 'CDI, CDD, temps partiel et stages avec suivi transparent du statut des candidatures.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onQuickSearch('', '', 'jobs')}
                className="mt-4 text-sm font-semibold text-teal-700 hover:underline self-start"
              >
                {lang === 'ar' ? 'عرض الوظائف المتاحة' : 'Voir les offres d\'emploi'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Live Marketplace Snapshot + Categories */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">
                {lang === 'ar' ? 'أحدث الفرص المنشورة في قاعدة البيانات' : 'Dernières opportunités publiées'}
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab('jobs')}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                {lang === 'ar' ? 'عرض الكل' : 'Tout voir'}
              </button>
            </div>

            {jobs.length === 0 && services.length === 0 ? (
              <div className="py-8 text-center space-y-4 border-t border-slate-100">
                <p className="text-sm text-slate-600">
                  {lang === 'ar'
                    ? 'قاعدة البيانات جاهزة ولم يتم نشر أي عروض بعد. يمكنك نشر أول عرض أو تحميل نماذج تجريبية للاختبار.'
                    : 'La base de données est prête et ne contient aucune annonce pour l\'instant. Publiez une offre ou chargez des modèles de test.'}
                </p>
                <div className="flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab(user ? 'jobs' : 'auth')}
                    className="px-4 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
                  >
                    {t.actions.postJob}
                  </button>
                  {(import.meta.env.DEV || isAdmin) && (
                    <button
                      type="button"
                      disabled={seeding}
                      onClick={handleSeedFixtures}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
                    >
                      <Database className="w-3.5 h-3.5" />
                      {seeding
                        ? (lang === 'ar' ? 'جاري التحميل...' : 'Chargement...')
                        : (lang === 'ar' ? 'تحميل نماذج تجريبية للاختبار' : 'Charger des modèles de test')}
                    </button>
                  )}
                </div>
                {seedFeedback && <p className="text-xs text-teal-700 font-medium">{seedFeedback}</p>}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {jobs.slice(0, 4).map((job) => (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setActiveTab('jobs')}
                    className="w-full text-start py-3.5 hover:bg-slate-50/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 text-sm">{job.title}</div>
                      <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{job.companyName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getWilayaLabel(job.wilayaCode, lang)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t.employmentTypes[job.employmentType]}</span>
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-teal-700 font-mono-tabular shrink-0">
                      {job.salaryMinDzd ? formatDzd(job.salaryMinDzd, lang) : formatDzd(undefined, lang)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              {lang === 'ar' ? 'تصنيفات الخدمات المهنية والحرفية' : 'Catégories de services'}
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              {SERVICE_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onQuickSearch('', '', 'services')}
                  className="text-start px-3 py-2.5 rounded-lg border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 text-xs font-medium text-slate-800 transition-colors truncate"
                >
                  {lang === 'ar' ? cat.ar : cat.fr}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Architectural Banner + Safety Reminder */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="rounded-2xl overflow-hidden border border-slate-200 relative min-h-[200px] flex items-end">
          <img
            src="/src/assets/images/algeria_business_hub_1796729015391.jpg"
            alt={lang === 'ar' ? 'الحي التجاري والواجهة البحرية في الجزائر' : 'Quartier d\'affaires en Algérie'}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="relative w-full bg-gradient-to-t from-slate-950/90 via-slate-950/60 to-transparent p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="text-white space-y-1 max-w-2xl">
              <h3 className="text-xl font-bold">
                {lang === 'ar' ? 'بنية جاهزة للشركات والمقاولات في الجزائر وخارجها' : 'Conçu pour les entreprises algériennes et l\'expansion future'}
              </h3>
              <p className="text-sm text-slate-200">
                {lang === 'ar'
                  ? 'الخدمات الأساسية مجانية للجميع، مع جاهزية مستقبلية للترقية الاختيارية للإعلانات المميزة وأدوات التوظيف المتقدمة.'
                  : 'Services essentiels gratuits pour tous, avec architecture prête pour la mise en avant optionnelle d\'annonces et outils RH.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab(user ? 'dashboard' : 'auth')}
              className="px-4 py-2.5 rounded-lg bg-teal-500 text-slate-950 text-xs font-bold hover:bg-teal-400 transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
            >
              {lang === 'ar' ? 'ابدأ حسابك المهني' : 'Créer votre espace pro'}
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Code2 className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-teal-700">
                {t.developerInfo.title}
              </p>
              <h4 className="text-sm font-bold text-slate-900">
                {t.developerInfo.name} ({t.developerInfo.nameLatin}) — {t.developerInfo.role}
              </h4>
              <p className="text-xs text-slate-600">
                {lang === 'ar'
                  ? 'قنوات التواصل الرسمية المباشرة مع المطوّر، المؤهل الأكاديمي والملف الكامل.'
                  : 'Contacts officiels directs avec le développeur, parcours académique et fiche complète.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href="https://wa.me/213656948372"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t.developerInfo.whatsappCta} (+213656948372)`}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg border border-teal-200 bg-teal-50/70 text-teal-800 text-xs font-semibold hover:bg-teal-100/80 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{t.developerInfo.whatsappCta}</span>
              <span className="font-mono-tabular" dir="ltr">+213656948372</span>
            </a>
            <a
              href="https://www.facebook.com/share/1Gv79keEoU/?mibextid=wwXIfr"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t.developerInfo.facebookCta}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:border-teal-600 hover:text-teal-700 transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4 text-teal-600 shrink-0" />
              <span>{t.developerInfo.facebookCta}</span>
            </a>
            <button
              type="button"
              onClick={() => setActiveTab('developer')}
              className="px-4 py-2.5 min-h-[44px] rounded-lg border border-slate-300 bg-slate-50 text-slate-800 text-xs font-semibold hover:border-teal-600 hover:text-teal-700 transition-colors whitespace-nowrap"
            >
              {t.developerInfo.openPage}
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-900">{t.safety.bannerTitle}</h4>
            <p className="text-xs text-slate-600 leading-relaxed">{t.safety.bannerText}</p>
          </div>
        </div>
      </section>
    </div>
  );
};
