import React from 'react';
import {
  AlertTriangle,
  FileText,
  HelpCircle,
  Lock,
  Mail,
  MessageCircle,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TRANSLATIONS } from '../data/i18n';

interface LegalPagesViewProps {
  section: 'privacy' | 'terms' | 'support';
}

export const LegalPagesView: React.FC<LegalPagesViewProps> = ({ section }) => {
  const { lang, setActiveTab, user } = useApp();
  const t = TRANSLATIONS[lang];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 pb-24 space-y-6">
      {/* Sub-navigation between legal & support sections */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-4">
        <button
          type="button"
          onClick={() => setActiveTab('privacy')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
            section === 'privacy'
              ? 'bg-teal-600 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          {t.nav.privacy}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('terms')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
            section === 'terms'
              ? 'bg-teal-600 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          {t.nav.terms}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('support')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
            section === 'support'
              ? 'bg-teal-600 text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <HelpCircle className="w-3.5 h-3.5" />
          {t.nav.support}
        </button>
      </div>

      {section === 'privacy' && (
        <article className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'سياسة الخصوصية وحماية البيانات' : 'Politique de confidentialité et protection des données'}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === 'ar'
                ? 'منصة فرصتي DZ (FORSATI DZ) · سارية على الويب وتطبيق PWA والموبايل'
                : 'Plateforme FORSATI DZ · Applicable sur le Web, PWA et Mobile'}
            </p>
          </div>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? '1. البيانات التي يتم جمعها ومعالجتها' : '1. Données collectées et traitées'}
            </h2>
            <ul className="list-disc list-inside space-y-1.5">
              <li>
                {lang === 'ar'
                  ? 'بيانات الهوية المهنية العامة: الاسم المعروض، الولاية، البلدية، الدور المهني، والنبذة المهنية (وفق إعدادات الظهور التي تختارها).'
                  : 'Identité professionnelle publique : nom affiché, wilaya, commune, rôles professionnels et biographie (selon la visibilité choisie).'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'بيانات الاتصال الخاصة المعزولة: البريد الإلكتروني، رقم الهاتف الاختياري، العنوان، ومسار السيرة الذاتية وتوقيعها (SHA-256) تُخزن في مسار خاص معزول لا يطلع عليه إلا صاحب الحساب أو مدير المنصة عند الضرورة الرقابية.'
                  : 'Coordonnées privées isolées : e-mail, téléphone optionnel, adresse, chemin et empreinte SHA-256 du CV, strictement réservés au titulaire du compte.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'ملفات السيرة الذاتية (PDF / DOC / DOCX حتى 5 ميغابايت): تُفحص خادميّاً من التوقيع الثنائي وتُحفظ في Firebase Storage ضمن مسار معزول خاص بالمستخدم ولا تُشارك برابط عام.'
                  : 'CV (PDF / DOC / DOCX jusqu’à 5 Mo) : validés côté serveur par signature binaire et stockés dans un dossier isolé sur Firebase Storage sans URL publique.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'لا تطلب المنصة ولا تخزن وثائق الهوية الوطنية أو جوازات السفر؛ يتم التحقق من السن القانوني (18+) عبر إقرار ذاتي صريح ومسجل.'
                  : 'Aucune pièce d’identité nationale ou passeport n’est collecté ; l’éligibilité adulte (18+) repose sur une déclaration sur l’honneur explicite.'}
              </li>
            </ul>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? '2. المعالجة عبر الخادم والذكاء الاصطناعي وPWA' : '2. Traitement serveur, IA et cache hors ligne (PWA)'}
            </h2>
            <ul className="list-disc list-inside space-y-1.5">
              <li>
                {lang === 'ar'
                  ? 'تعمل خدمات المصادقة وقاعدة البيانات وتخزين الملفات عبر Google Firebase لمشروع FORSATI DZ.'
                  : 'L’authentification, la base de données Firestore et le stockage des CV reposent sur Google Firebase pour FORSATI DZ.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'ميزة التحليل الذكي للتوافق (/api/match) اختيارية ولا تعمل بالذكاء الاصطناعي إلا للمستخدمين المسجلين والمؤكدين، مع حدود حماية يومية لمنع إساءة الاستخدام.'
                  : 'L’analyse intelligente de compatibilité (/api/match) est réservée aux comptes vérifiés et soumise à des quotas de protection anti-abus.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'عامل الخدمة (Service Worker) الخاص بتطبيق PWA لا يخزن أي استجابات API خاصة أو بيانات مستخدمين شخصية أو ملفات سيرة ذاتية.'
                  : 'Le Service Worker PWA ne met jamais en cache les routes /api/, les données personnelles ni les fichiers CV.'}
              </li>
            </ul>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-rose-600" />
              {lang === 'ar' ? '3. حذف الحساب وسياسة الاحتفاظ بالبيانات' : '3. Suppression du compte et rétention des données'}
            </h2>
            <p>
              {lang === 'ar'
                ? 'يمكنك حذف حسابك نهائياً في أي وقت من صفحة «الملف المهني». يتطلب الحذف إعادة مصادقة حديثة لضمان الأمان.'
                : 'Vous pouvez supprimer définitivement votre compte à tout moment depuis « Profil Pro » après une ré-authentification récente.'}
            </p>
            <ul className="list-disc list-inside space-y-1.5">
              <li>
                {lang === 'ar'
                  ? 'ما يُحذف فوراً ونهائياً: حساب Firebase Authentication، سجل المستخدم العام، البيانات الخاصة المعزولة (PII)، الملف المهني، ملف السيرة الذاتية في Storage، المفضلات، الإشعارات، والإعلانات والشركات التي أنشأتها.'
                  : 'Supprimé immédiatement : compte Firebase Auth, profil public, coordonnées privées (PII), profil pro, CV dans Storage, favoris, notifications et annonces publiées.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'ما يُحتفظ به لحماية الطرف الآخر ومنع الاحتيال: سجلات الطلبات والمحادثات المتبادلة بين طرفين والتقييمات المرتبطة بطلب مكتمل تُجرَّد فيها هويتك الشخصية، وبلاغات الأمان يُخفى فيها معرّف المُبلّغ فور إغلاق الحساب مع انتهاء صلاحيتها بعد 180 يوماً من إغلاق البلاغ.'
                  : 'Conservé pour protéger les tiers et prévenir la fraude : les candidatures, demandes et échanges partagés sont anonymisés ; l’identifiant du signalant sur les signalements est anonymisé à la clôture du compte avec une conservation limitée à 180 jours après résolution.'}
              </li>
            </ul>
            {user && (
              <div>
                <button
                  type="button"
                  onClick={() => setActiveTab('profile')}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  {lang === 'ar' ? 'الانتقال إلى إدارة وحذف الحساب في الملف المهني' : 'Gérer ou supprimer mon compte dans Profil Pro'}
                </button>
              </div>
            )}
          </section>
        </article>
      )}

      {section === 'terms' && (
        <article className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'شروط الاستخدام والالتزام المهني' : 'Conditions d’utilisation et règles de la communauté'}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === 'ar'
                ? 'قواعد استخدام منصة فرصتي DZ عبر جميع الولايات الـ58'
                : 'Règles d’utilisation de FORSATI DZ à travers les 58 wilayas'}
            </p>
          </div>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? '1. الأهلية القانونية وصحة البيانات' : '1. Éligibilité légale (18+) et exactitude'}
            </h2>
            <p>
              {lang === 'ar'
                ? 'المنصة مخصصة حصرياً للأشخاص البالغين (18 سنة فما فوق) أو المؤسسات التي يمثلها بالغون مؤهلون. يتحمل المستخدم المسؤولية الكاملة عن صحة المعلومات والمهارات والأسعار والأجور المصرح بها بالدينار الجزائري.'
                : 'La plateforme est réservée aux adultes âgés de 18 ans et plus. Chaque utilisateur est responsable de l’exactitude des informations, compétences et tarifs en DZD déclarés.'}
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              {lang === 'ar' ? '2. منع الاحتيال والرسوم المسبقة' : '2. Interdiction de fraude et frais préalables'}
            </h2>
            <ul className="list-disc list-inside space-y-1.5">
              <li>
                {lang === 'ar'
                  ? 'يُمنع منعاً باتاً طلب أي رسوم تسجيل مسبقة أو دفعات عبر CCP / Western Union أو وعود الربح السريع مقابل التوظيف.'
                  : 'Il est strictement interdit d’exiger des frais de dossier, avances CCP/Western Union ou promesses de gains faciles pour postuler à un emploi.'}
              </li>
              <li>
                {lang === 'ar'
                  ? 'تُرفض تلقائياً الإعلانات المخالفة على مستوى الواجهة والخادم وقواعد Firestore.'
                  : 'Les contenus suspects sont automatiquement bloqués côté client, serveur et règles Firestore.'}
              </li>
            </ul>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-600" />
              {lang === 'ar' ? '3. التقييمات الموثقة والإشراف الإداري' : '3. Avis vérifiés et modération'}
            </h2>
            <p>
              {lang === 'ar'
                ? 'لا يُسمح بنشر تقييم إلا بعد إتمام طلب خدمة فعلي بين الزبون ومقدم الخدمة. تحتفظ إدارة المنصة بحق إخفاء الإعلانات المخالفة أو تعليق الحسابات المخالفة مع تسجيل كل إجراء في سجل تدقيق إداري.'
                : 'Les avis ne sont autorisés qu’après achèvement réel d’une demande de service. La modération peut masquer les annonces abusives ou suspendre un compte avec journalisation d’audit.'}
            </p>
          </section>
        </article>
      )}

      {section === 'support' && (
        <article className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'مركز المساعدة والدعم والتواصل' : 'Centre d’aide, Support & Contact'}
            </h1>
            <p className="text-sm text-slate-600">
              {lang === 'ar'
                ? 'إرشادات سريعة وقنوات التواصل الرسمية للدعم الفني والبلاغات في فرصتي DZ.'
                : 'Réponses rapides et canaux officiels de support technique pour FORSATI DZ.'}
            </p>
          </div>

          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'ar' ? 'كيف أفعّل حسابي بعد التسجيل؟' : 'Comment activer mon compte ?'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'ar'
                  ? 'أكّد بريدك الإلكتروني عبر الرابط المرسل، ثم سجّل الدخول وأكمل خطوة الإقرار بالسن القانوني (18+) واختيار الولاية والأدوار المهنية.'
                  : 'Confirmez votre e-mail via le lien reçu, reconnectez-vous puis validez l’étape d’éligibilité (18+), wilaya et rôles professionnels.'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'ar' ? 'ما صيغ السيرة الذاتية المدعومة؟' : 'Quels formats de CV sont acceptés ?'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'ar'
                  ? 'ملفات PDF وDOC وDOCX بحد أقصى 5 ميغابايت. يتم فحص التوقيع الحقيقي للملف على الخادم وحفظه في تخزين خاص وآمن.'
                  : 'PDF, DOC et DOCX jusqu’à 5 Mo. La signature binaire est vérifiée côté serveur avant stockage privé.'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'ar' ? 'كيف أبلّغ عن إعلان أو مستخدم مشبوه؟' : 'Comment signaler une fraude ?'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'ar'
                  ? 'استخدم زر «إبلاغ» الموجود داخل كل عرض عمل أو خدمة لإرسال بلاغ مباشر لفريق الإشراف والمراجعة.'
                  : 'Utilisez le bouton « Signaler » sur toute offre ou service pour alerter directement l’équipe de modération.'}
              </p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'ar' ? 'كيف أحذف حسابي نهائياً؟' : 'Comment supprimer mon compte ?'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'ar'
                  ? 'افتح «الملف المهني» وانتقل إلى قسم حذف الحساب أسفل الصفحة، ثم أكّد إعادة المصادقة لحذف حسابك وبياناتك الخاصة.'
                  : 'Ouvrez « Profil Pro », descendez jusqu’à la section Suppression du compte et confirmez après ré-authentification.'}
              </p>
            </div>
          </section>

          <section className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'ar' ? 'قنوات الدعم والتواصل الرسمية' : 'Canaux officiels de contact'}
            </h2>
            <div className="flex flex-wrap gap-3">
              <a
                href="https://wa.me/213656948372"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
              >
                <MessageCircle className="w-4 h-4" />
                <span>{lang === 'ar' ? 'واتساب الدعم: +213 656 94 83 72' : 'WhatsApp Support : +213 656 94 83 72'}</span>
              </a>
              <button
                type="button"
                onClick={() => setActiveTab('developer')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100"
              >
                <Mail className="w-4 h-4" />
                <span>{lang === 'ar' ? 'صفحة المطور وقنوات التواصل' : 'Page développeur & contacts'}</span>
              </button>
            </div>
          </section>
        </article>
      )}
    </div>
  );
};
