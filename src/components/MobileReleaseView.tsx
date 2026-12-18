import React from 'react';
import { CheckCircle2, Info, Smartphone } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PWAInstallButton } from './PWAControls';

export const MobileReleaseView: React.FC = () => {
  const { lang } = useApp();

  const items = [
    {
      ar: 'إعداد Web App Manifest باسم FORSATI DZ وأيقونات 192 و512 بكسل وأيقونة Maskable.',
      fr: 'Manifest web FORSATI DZ configuré avec icônes 192, 512 px et icône maskable.',
      done: true,
    },
    {
      ar: 'إعداد Service Worker عبر vite-plugin-pwa لتخزين ملفات الواجهة مؤقتاً.',
      fr: 'Service Worker configuré via vite-plugin-pwa pour mettre en cache les ressources de l’interface.',
      done: true,
    },
    {
      ar: 'زر التثبيت يظهر عندما يدعم المتصفح طلب التثبيت؛ وقد تختلف طريقة التثبيت بين المتصفحات.',
      fr: 'Le bouton d’installation apparaît lorsque le navigateur prend en charge l’invite d’installation.',
      done: true,
    },
    {
      ar: 'على iPhone وiPad: افتح الموقع في Safari، ثم مشاركة، ثم «إضافة إلى الشاشة الرئيسية».',
      fr: 'Sur iPhone et iPad : ouvrez le site dans Safari, touchez Partager, puis « Sur l’écran d’accueil ».',
      done: true,
    },
    {
      ar: 'يجب اختبار التصفح والعمل دون اتصال على الأجهزة الفعلية قبل إعلان الجاهزية النهائية.',
      fr: 'Le fonctionnement hors ligne doit être testé sur des appareils réels avant validation finale.',
      done: false,
    },
    {
      ar: 'تحسين الفهرسة في Google يتطلب التحقق من الملكية في Search Console ثم إرسال خريطة الموقع.',
      fr: 'L’indexation Google nécessite la validation de propriété dans Search Console et l’envoi du sitemap.',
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
              {lang === 'ar' ? 'نسخة الويب والتثبيت على الهاتف' : 'Version web et installation mobile'}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === 'ar'
                ? 'استخدم FORSATI DZ من المتصفح أو أضفه إلى الشاشة الرئيسية دون متاجر التطبيقات.'
                : 'Utilisez FORSATI DZ dans le navigateur ou ajoutez-le à l’écran d’accueil, sans magasin d’applications.'}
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

      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 space-y-2">
        <h2 className="text-sm font-bold text-slate-900">
          {lang === 'ar' ? 'ملاحظة حول التثبيت' : 'À propos de l’installation'}
        </h2>
        <p className="text-sm leading-6 text-slate-600">
          {lang === 'ar'
            ? 'التثبيت من المتصفح لا ينشئ تطبيقاً منشوراً في Google Play أو App Store. بعض خصائص PWA تختلف حسب نظام التشغيل والمتصفح.'
            : 'L’installation depuis le navigateur ne publie pas une application sur Google Play ou l’App Store. Certaines fonctions PWA varient selon le système et le navigateur.'}
        </p>
      </div>
    </div>
  );
};
