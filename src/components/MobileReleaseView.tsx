import React from 'react';
import { CheckCircle2, Info, Smartphone } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PWAInstallButton } from './PWAControls';

export const MobileReleaseView: React.FC = () => {
  const { lang } = useApp();

  const items = [
    {
      ar: 'ملف Web App Manifest كامل (192x192، 512x512، أيقونة Maskable مع هامش أمان، وأيقونة iOS PNG 180x180)',
      fr: 'Web App Manifest complet (192x192, 512x512, icône maskable sécurisée, icône iOS PNG 180x180)',
      done: true,
    },
    {
      ar: 'عامل خدمة Service Worker للتخزين المؤقت والعمل عند انقطاع الشبكة',
      fr: 'Service Worker actif pour le cache hors ligne et les polices',
      done: true,
    },
    {
      ar: 'شريط تنقل سفلي مخصص للهواتف بأهداف لمس لا تقل عن 44 بكسل ودعم RTL/LTR',
      fr: 'Barre de navigation mobile dédiée (cibles >= 44px) et support RTL/LTR',
      done: true,
    },
    {
      ar: 'إدارة الجلسة الآمنة عبر Firebase Authentication SDK',
      fr: 'Gestion sécurisée des sessions via Firebase Authentication SDK',
      done: true,
    },
    {
      ar: 'تغليف Capacitor لنظامي Android (APK/AAB) و iOS (Xcode IPA) وإعداد الإشعارات الفورية FCM/APNs',
      fr: 'Packaging natif Capacitor Android/iOS et configuration push FCM/APNs avant soumission stores',
      done: false,
    },
    {
      ar: 'النشر الفعلي في Google Play Console و App Store Connect (لم يتم الإرسال بعد)',
      fr: 'Soumission effective sur Google Play Console et App Store Connect (non encore soumise)',
      done: false,
    },
  ];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 pb-24 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Smartphone className="w-6 h-6 text-teal-600" />
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'ar' ? 'الجاهزية للهواتف وقائمة الإطلاق' : 'Préparation Mobile & Checklist Release'}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === 'ar'
                ? 'حالة تطبيق الويب التقدمي (PWA) وخطوات التغليف لنظامي Android و iOS'
                : 'État PWA et étapes de déploiement natif Android / iOS'}
            </p>
          </div>
        </div>
        <PWAInstallButton lang={lang} />
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
        {items.map((item, idx) => (
          <div key={idx} className="flex items-start gap-3 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0">
            {item.done ? (
              <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            )}
            <span className="text-sm text-slate-800">{lang === 'ar' ? item.ar : item.fr}</span>
          </div>
        ))}
      </div>

      <div className="bg-slate-900 text-slate-100 rounded-2xl p-6 space-y-3">
        <h2 className="text-sm font-bold">
          {lang === 'ar' ? 'أوامر تهيئة Capacitor (المعرّف dz.forsati.app)' : 'Commandes Capacitor (ID dz.forsati.app)'}
        </h2>
        <pre className="text-xs font-mono-tabular bg-slate-950 p-4 rounded-xl overflow-x-auto text-teal-300" dir="ltr">
{`bun run build
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios @capacitor/app @capacitor/splash-screen @capacitor/push-notifications
npx cap add android && npx cap add ios
npx cap sync`}
        </pre>
      </div>
    </div>
  );
};
