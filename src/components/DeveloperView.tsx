import React from 'react';
import {
  Award,
  Code2,
  ExternalLink,
  GraduationCap,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TRANSLATIONS } from '../data/i18n';

const DEVELOPER_COPY = {
  ar: {
    kicker: 'معلومات المطوّر — الملف الرسمي',
    name: 'رمزي بوزيد',
    nameLatin: 'Ramzi Bouzid',
    role: 'مؤسس ومطور منصة فرصتي DZ',
    intro:
      'تم تصميم وبناء منصة فرصتي DZ لربط الباحثين عن عمل، الشركات، المستقلين، الحرفيين والزبائن عبر جميع الولايات الجزائرية الـ 58 ضمن تجربة واضحة وثنائية اللغة.',
    sections: {
      academic: 'المؤهل الأكاديمي',
      skills: 'المهارات والتخصصات الإبداعية والرقمية',
      certificates: 'الشهادات المعتمدة',
      interests: 'الاهتمامات الفنية',
      contact: 'معلومات المطوّر وقنوات التواصل',
    },
    academicDegree: 'ماستر في علوم الإعلام والاتصال — تخصص اتصال وعلاقات عامة',
    academicYear: '2026',
    skills: [
      'التصوير الفوتوغرافي',
      'إنتاج الفيديو والصوت',
      'التسويق الرقمي',
      'Canva',
      'InShot',
      'PicsArt',
    ],
    certificates: [
      'التصوير الفوتوغرافي',
      'مساعدة المبيعات الصيدلانية',
    ],
    interests: ['التمثيل المسرحي والتلفزيوني'],
    whatsappLabel: 'تواصل عبر واتساب',
    facebookLabel: 'حساب المطوّر على فيسبوك',
    backHome: 'العودة إلى الرئيسية',
  },
  fr: {
    kicker: 'Informations du développeur — Profil officiel',
    name: 'Ramzi Bouzid',
    nameLatin: 'رمزي بوزيد',
    role: 'Fondateur et développeur de FORSATI DZ',
    intro:
      'FORSATI DZ a été conçue pour connecter chercheurs d\'emploi, entreprises, freelances, artisans et clients dans les 58 wilayas d\'Algérie avec clarté et bilinguisme.',
    sections: {
      academic: 'Parcours académique',
      skills: 'Compétences créatives et numériques',
      certificates: 'Certificats',
      interests: 'Centres d\'intérêt artistiques',
      contact: 'Informations du développeur & Contact',
    },
    academicDegree: 'Master en Sciences de l\'Information et de la Communication — Communication et Relations Publiques',
    academicYear: '2026',
    skills: [
      'Photographie',
      'Production vidéo et audio',
      'Marketing numérique',
      'Canva',
      'InShot',
      'PicsArt',
    ],
    certificates: [
      'Photographie',
      'Assistance aux ventes pharmaceutiques',
    ],
    interests: ['Théâtre et jeu télévisé'],
    whatsappLabel: 'Contacter via WhatsApp',
    facebookLabel: 'Profil Facebook du développeur',
    backHome: 'Retour à l\'accueil',
  },
} as const;

export const DeveloperView: React.FC = () => {
  const { lang, setActiveTab } = useApp();
  const copy = DEVELOPER_COPY[lang];
  const t = TRANSLATIONS[lang];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 pb-24 space-y-8">
      {/* Typographic Editorial Header — No Personal Photo */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-700">
            <Code2 className="w-4 h-4" />
            <span>{copy.kicker}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            {copy.backHome}
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-[clamp(1.75rem,3vw,2.6rem)] font-bold text-slate-900 tracking-tight">
              {copy.name}
            </h1>
            <span className="text-sm font-medium text-slate-400">{copy.nameLatin}</span>
          </div>
          <p className="text-base font-semibold text-teal-700">{copy.role}</p>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">{copy.intro}</p>
      </section>

      {/* Structured 2-Column Profile Matrix */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Academic */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-slate-900">
            <GraduationCap className="w-4 h-4 text-teal-600 shrink-0" />
            <h2 className="text-base font-bold">{copy.sections.academic}</h2>
          </div>
          <div className="border-t border-slate-100 pt-4 flex items-start justify-between gap-4">
            <p className="text-sm font-medium text-slate-800 leading-relaxed">
              {copy.academicDegree}
            </p>
            <span className="text-xs font-bold font-mono-tabular text-teal-700 shrink-0">
              {copy.academicYear}
            </span>
          </div>
        </section>

        {/* Certificates */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-slate-900">
            <Award className="w-4 h-4 text-teal-600 shrink-0" />
            <h2 className="text-base font-bold">{copy.sections.certificates}</h2>
          </div>
          <ul className="border-t border-slate-100 pt-3 divide-y divide-slate-100">
            {copy.certificates.map((cert) => (
              <li key={cert} className="py-2.5 text-sm font-medium text-slate-800">
                {cert}
              </li>
            ))}
          </ul>
        </section>

        {/* Skills */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-slate-900">
            <Sparkles className="w-4 h-4 text-teal-600 shrink-0" />
            <h2 className="text-base font-bold">{copy.sections.skills}</h2>
          </div>
          <div className="border-t border-slate-100 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {copy.skills.map((skill) => (
              <div
                key={skill}
                className="px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-sm font-medium text-slate-800"
              >
                {skill}
              </div>
            ))}
          </div>
        </section>

        {/* Interests & Direct Contact */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">{copy.sections.interests}</h2>
            <div className="border-t border-slate-100 pt-3 space-y-2">
              {copy.interests.map((interest) => (
                <p key={interest} className="text-sm font-medium text-slate-800">
                  {interest}
                </p>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-3">
            <h2 className="text-base font-bold text-slate-900">{copy.sections.contact}</h2>
            <div className="grid grid-cols-1 gap-2.5">
              <a
                href="https://wa.me/213656948372"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${copy.whatsappLabel} (+213656948372)`}
                className="flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 transition-colors"
              >
                <span className="inline-flex items-center gap-2.5 text-sm font-semibold text-slate-900">
                  <MessageCircle className="w-4 h-4 text-teal-600 shrink-0" />
                  {copy.whatsappLabel}
                </span>
                <span className="text-xs font-mono-tabular text-teal-700" dir="ltr">
                  +213656948372
                </span>
              </a>

              <a
                href="https://www.facebook.com/share/1Gv79keEoU/?mibextid=wwXIfr"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={copy.facebookLabel}
                className="flex items-center justify-between gap-3 px-4 py-3 min-h-[44px] rounded-xl border border-slate-200 hover:border-teal-600 hover:bg-teal-50/40 transition-colors"
              >
                <span className="inline-flex items-center gap-2.5 text-sm font-semibold text-slate-900">
                  <ExternalLink className="w-4 h-4 text-teal-600 shrink-0" />
                  {copy.facebookLabel}
                </span>
                <span className="text-xs text-teal-700 font-semibold">Facebook</span>
              </a>
            </div>
          </div>
        </section>
      </div>

      <div className="text-xs text-slate-500 text-center">
        {t.brand} — {copy.role}
      </div>
    </div>
  );
};
