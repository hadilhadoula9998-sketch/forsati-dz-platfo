import React, { Suspense, lazy, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { HomeView } from './components/HomeView';
import { OfflineIndicator } from './components/PWAControls';
import { useMobileBridge } from './hooks/useMobileBridge';
import { TRANSLATIONS } from './data/i18n';

const AuthView = lazy(() => import('./components/AuthView').then((m) => ({ default: m.AuthView })));
const JobsView = lazy(() => import('./components/JobsView').then((m) => ({ default: m.JobsView })));
const ServicesView = lazy(() => import('./components/ServicesView').then((m) => ({ default: m.ServicesView })));
const MatchingView = lazy(() => import('./components/MatchingView').then((m) => ({ default: m.MatchingView })));
const MessagesView = lazy(() => import('./components/MessagesView').then((m) => ({ default: m.MessagesView })));
const DashboardView = lazy(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })));
const ProfileView = lazy(() => import('./components/ProfileView').then((m) => ({ default: m.ProfileView })));
const AdminView = lazy(() => import('./components/AdminView').then((m) => ({ default: m.AdminView })));
const EligibilityView = lazy(() => import('./components/EligibilityView').then((m) => ({ default: m.EligibilityView })));
const DeveloperView = lazy(() => import('./components/DeveloperView').then((m) => ({ default: m.DeveloperView })));
const MobileReleaseView = lazy(() => import('./components/MobileReleaseView').then((m) => ({ default: m.MobileReleaseView })));
const LegalPagesView = lazy(() => import('./components/LegalPagesView').then((m) => ({ default: m.LegalPagesView })));

const AppShell: React.FC = () => {
  const { lang, activeTab, setActiveTab } = useApp();
  const t = TRANSLATIONS[lang];

  useMobileBridge(activeTab, setActiveTab);

  const [quickQuery, setQuickQuery] = useState('');
  const [quickWilaya, setQuickWilaya] = useState('');

  const handleQuickSearch = (q: string, w: string, target: 'jobs' | 'services') => {
    setQuickQuery(q);
    setQuickWilaya(w);
    setActiveTab(target);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1">
        <Suspense
          fallback={
            <div className="max-w-7xl mx-auto px-4 py-16 text-center text-sm text-slate-500">
              {lang === 'ar' ? 'جاري التحميل...' : 'Chargement...'}
            </div>
          }
        >
          {activeTab === 'home' && <HomeView onQuickSearch={handleQuickSearch} />}
          {activeTab === 'auth' && <AuthView />}
          {activeTab === 'jobs' && <JobsView initialQuery={quickQuery} initialWilaya={quickWilaya} />}
          {activeTab === 'services' && <ServicesView initialQuery={quickQuery} initialWilaya={quickWilaya} />}
          {activeTab === 'matching' && <MatchingView />}
          {activeTab === 'messages' && <MessagesView />}
          {activeTab === 'dashboard' && <DashboardView />}
          {activeTab === 'profile' && <ProfileView />}
          {activeTab === 'admin' && <AdminView />}
          {activeTab === 'eligibility' && <EligibilityView />}
          {activeTab === 'developer' && <DeveloperView />}
          {activeTab === 'release' && <MobileReleaseView />}
          {(activeTab === 'privacy' || activeTab === 'terms' || activeTab === 'support') && (
            <LegalPagesView section={activeTab} />
          )}
        </Suspense>
      </main>

      <footer className="border-t border-slate-200 bg-white py-6 px-4 sm:px-6 mb-14 lg:mb-0">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>
            {t.brand} · {lang === 'ar' ? 'سوق العمل والخدمات في الجزائر (58 ولاية)' : 'Place de marché algérienne emploi & services (58 wilayas)'}
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={() => setActiveTab('jobs')} className="hover:text-slate-900">
              {t.nav.jobs}
            </button>
            <button type="button" onClick={() => setActiveTab('services')} className="hover:text-slate-900">
              {t.nav.services}
            </button>
            <button type="button" onClick={() => setActiveTab('privacy')} className="hover:text-slate-900">
              {t.nav.privacy}
            </button>
            <button type="button" onClick={() => setActiveTab('terms')} className="hover:text-slate-900">
              {t.nav.terms}
            </button>
            <button type="button" onClick={() => setActiveTab('support')} className="hover:text-slate-900">
              {t.nav.support}
            </button>
            <button type="button" onClick={() => setActiveTab('developer')} className="hover:text-slate-900">
              {t.nav.developer}
            </button>
            <button type="button" onClick={() => setActiveTab('release')} className="hover:text-slate-900">
              {lang === 'ar' ? 'الجاهزية للموبايل' : 'Mobile & PWA'}
            </button>
          </div>
        </div>
      </footer>

      <OfflineIndicator lang={lang} />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
