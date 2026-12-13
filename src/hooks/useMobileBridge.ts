import { useEffect } from 'react';
import type { ActiveTab } from '../context/AppContext';
import { registerPushToken } from '../lib/pushTokenApi';

interface CapacitorPluginHandle {
  remove: () => Promise<void> | void;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => 'android' | 'ios' | 'web';
  Plugins?: {
    App?: {
      addListener: (
        event: 'backButton' | 'appUrlOpen' | 'registration',
        cb: (data: { canGoBack?: boolean; url?: string; value?: string }) => void
      ) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
      exitApp?: () => Promise<void>;
    };
    PushNotifications?: {
      checkPermissions: () => Promise<{ receive: string }>;
      requestPermissions: () => Promise<{ receive: string }>;
      register: () => Promise<void>;
      addListener: (event: 'registration', cb: (token: { value: string }) => void) => Promise<CapacitorPluginHandle> | CapacitorPluginHandle;
    };
  };
}

declare global {
  interface Window {
    Capacitor?: CapacitorGlobal;
  }
}

const VALID_TABS: ReadonlySet<ActiveTab> = new Set([
  'home',
  'jobs',
  'services',
  'matching',
  'messages',
  'dashboard',
  'profile',
  'admin',
  'auth',
  'eligibility',
  'developer',
  'release',
  'privacy',
  'terms',
  'support',
]);

function resolveTabFromUrl(rawUrl: string): ActiveTab | null {
  try {
    const parsed = new URL(rawUrl, 'https://forsati.dz');
    const queryTab = parsed.searchParams.get('tab') as ActiveTab | null;
    if (queryTab && VALID_TABS.has(queryTab)) return queryTab;

    const pathSegment = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] as ActiveTab;
    if (pathSegment && VALID_TABS.has(pathSegment)) return pathSegment;

    const hostSegment = parsed.host as ActiveTab;
    if (parsed.protocol === 'dz.forsati.app:' && VALID_TABS.has(hostSegment)) return hostSegment;
  } catch {
    return null;
  }
  return null;
}

export function isNativeMobileRuntime(): boolean {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export async function registerNativePushIfAvailable(): Promise<'granted' | 'denied' | 'unsupported'> {
  const push = window.Capacitor?.Plugins?.PushNotifications;
  if (!push || !isNativeMobileRuntime()) return 'unsupported';
  const perm = await push.checkPermissions();
  const status = perm.receive === 'granted' ? perm : await push.requestPermissions();
  if (status.receive !== 'granted') return 'denied';
  const registrationListener = await push.addListener('registration', ({ value }) => {
    if (typeof value === 'string' && value.length > 0) {
      void registerPushToken(value, window.Capacitor?.getPlatform?.() === 'ios' ? 'ios' : 'android').catch(() => {});
    }
  });
  try {
    await push.register();
  } catch (error) {
    await registrationListener.remove();
    throw error;
  }
  return 'granted';
}

export function useMobileBridge(
  activeTab: ActiveTab,
  setActiveTab: (tab: ActiveTab) => void
): void {
  useEffect(() => {
    const initialTab = resolveTabFromUrl(window.location.href);
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
    // Run once on initial mount to process launch deep links
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const capApp = window.Capacitor?.Plugins?.App;
    const handles: Array<Promise<CapacitorPluginHandle> | CapacitorPluginHandle> = [];

    if (capApp) {
      handles.push(
        capApp.addListener('appUrlOpen', (event) => {
          if (!event?.url) return;
          const target = resolveTabFromUrl(event.url);
          if (target) setActiveTab(target);
        })
      );

      handles.push(
        capApp.addListener('backButton', ({ canGoBack }) => {
          if (activeTab !== 'home') {
            setActiveTab('home');
          } else if (canGoBack && window.history.length > 1) {
            window.history.back();
          } else {
            capApp.exitApp?.();
          }
        })
      );
    }

    const onPopState = () => {
      const target = resolveTabFromUrl(window.location.href);
      if (target) {
        setActiveTab(target);
      } else if (activeTab !== 'home') {
        setActiveTab('home');
      }
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener('popstate', onPopState);
      for (const h of handles) {
        Promise.resolve(h)
          .then((resolved) => resolved?.remove?.())
          .catch(() => {});
      }
    };
  }, [activeTab, setActiveTab]);
}
