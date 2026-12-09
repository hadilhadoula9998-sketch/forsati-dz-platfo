import React, { useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Navbar } from './components/Navbar';
import { HomeView } from './components/HomeView';
import { AuthView } from './components/AuthView';
import { JobsView } from './components/JobsView';
import { ServicesView } from './components/ServicesView';
import { MatchingView } from './components/MatchingView';
import { MessagesView } from './components/MessagesView';
import { DashboardView } from './components/DashboardView';
import { ProfileView } from './components/ProfileView';
import { AdminView } from './components/AdminView';
import { EligibilityView } from './components/EligibilityView';
import { DeveloperView } from './components/DeveloperView';
import { MobileReleaseView } from './components/MobileReleaseView';
import { OfflineIndicator } from './components/PWAControls';
import { useMobileBridge } from './hooks/useMobileBridge';
import { TRANSLATIONS } from './data/i18n';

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
      </main>

      <footer className="border-t border-slate-200 bg-white py-6 px-4 sm:px-6 mb-14 lg:mb-0">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>
            {t.brand} · {lang === 'ar' ? 'سوق العمل والخدمات في الجزائر (58 ولاية)' : 'Place de marché algérienne emploi & services (58 wilayas)'}
          </span>
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => setActiveTab('jobs')} className="hover:text-slate-900">
              {t.nav.jobs}
            </button>
            <button type="button" onClick={() => setActiveTab('services')} className="hover:text-slate-900">
              {t.nav.services}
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
