import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, testConnection } from '../lib/firebase';
import {
  checkIsAdmin,
  fetchUserBundle,
  listActiveJobs,
  listActiveServices,
  listMyFavorites,
  subscribeNotifications,
} from '../lib/marketplaceService';
import type {
  FavoriteDoc,
  JobDoc,
  NotificationDoc,
  PrivateUserInfoDoc,
  ProfessionalProfileDoc,
  PublicUserDoc,
  ServiceDoc,
} from '../types/marketplace';
import type { Lang } from '../data/i18n';
import { readPublicListingCache, savePublicListingCache } from '../lib/publicListingCache';

export type ActiveTab =
  | 'home'
  | 'jobs'
  | 'services'
  | 'matching'
  | 'messages'
  | 'dashboard'
  | 'profile'
  | 'admin'
  | 'auth'
  | 'eligibility'
  | 'developer'
  | 'release'
  | 'privacy'
  | 'terms'
  | 'support';

interface AppContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  authReady: boolean;
  user: User | null;
  isAdmin: boolean;
  publicUser: PublicUserDoc | null;
  privateInfo: PrivateUserInfoDoc | null;
  profile: ProfessionalProfileDoc | null;
  jobs: JobDoc[];
  services: ServiceDoc[];
  favorites: FavoriteDoc[];
  notifications: NotificationDoc[];
  loadingMarketplace: boolean;
  selectedConversationId: string | null;
  setSelectedConversationId: (id: string | null) => void;
  refreshUserData: () => Promise<void>;
  refreshMarketplace: () => Promise<void>;
  refreshFavorites: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>('ar');
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    return requestedTab === 'jobs' || requestedTab === 'services' ? requestedTab : 'home';
  });
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [publicUser, setPublicUser] = useState<PublicUserDoc | null>(null);
  const [privateInfo, setPrivateInfo] = useState<PrivateUserInfoDoc | null>(null);
  const [profile, setProfile] = useState<ProfessionalProfileDoc | null>(null);
  const [jobs, setJobs] = useState<JobDoc[]>(() => readPublicListingCache<JobDoc[]>('jobs') ?? []);
  const [services, setServices] = useState<ServiceDoc[]>(() => readPublicListingCache<ServiceDoc[]>('services') ?? []);
  const [favorites, setFavorites] = useState<FavoriteDoc[]>([]);
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);
  const [loadingMarketplace, setLoadingMarketplace] = useState(true);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'ar' ? 'rtl' : 'ltr';
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    testConnection();
  }, []);

  const refreshMarketplace = useCallback(async () => {
    setLoadingMarketplace(true);
    try {
      const [j, s] = await Promise.all([listActiveJobs(), listActiveServices()]);
      setJobs(j);
      setServices(s);
      savePublicListingCache('jobs', j);
      savePublicListingCache('services', s);
    } finally {
      setLoadingMarketplace(false);
    }
  }, []);

  const refreshUserData = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) {
      setPublicUser(null);
      setPrivateInfo(null);
      setProfile(null);
      setIsAdmin(false);
      return;
    }
    const adminFlag = await checkIsAdmin(current.uid, current.email, current.emailVerified);
    setIsAdmin(adminFlag);
    try {
      const bundle = await fetchUserBundle(current.uid);
      setPublicUser(bundle.publicUser);
      setPrivateInfo(bundle.privateInfo);
      setProfile(bundle.profile);
    } catch {
      setPublicUser(null);
      setPrivateInfo(null);
      setProfile(null);
    }
  }, []);

  const refreshFavorites = useCallback(async () => {
    const current = auth.currentUser;
    if (!current || !current.emailVerified) {
      setFavorites([]);
      return;
    }
    try {
      const favs = await listMyFavorites(current.uid);
      setFavorites(favs);
    } catch {
      setFavorites([]);
    }
  }, []);

  useEffect(() => {
    refreshMarketplace();
  }, [refreshMarketplace]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await refreshUserData();
        await refreshFavorites();
      } else {
        setPublicUser(null);
        setPrivateInfo(null);
        setProfile(null);
        setIsAdmin(false);
        setFavorites([]);
        setNotifications([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [refreshUserData, refreshFavorites]);

  useEffect(() => {
    if (!authReady || !user?.uid || !user.emailVerified) return;
    const unsub = subscribeNotifications(user.uid, setNotifications);
    return unsub;
  }, [authReady, user?.uid, user?.emailVerified]);

  return (
    <AppContext.Provider
      value={{
        lang,
        setLang,
        activeTab,
        setActiveTab,
        authReady,
        user,
        isAdmin,
        publicUser,
        privateInfo,
        profile,
        jobs,
        services,
        favorites,
        notifications,
        loadingMarketplace,
        selectedConversationId,
        setSelectedConversationId,
        refreshUserData,
        refreshMarketplace,
        refreshFavorites,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
