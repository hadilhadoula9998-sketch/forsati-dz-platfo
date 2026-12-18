import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoistedMocks = vi.hoisted(() => ({
  isSupportedMock: vi.fn(async () => true),
  getMessagingMock: vi.fn(() => ({ app: 'mock-messaging' })),
  getTokenMock: vi.fn(async () => 'fcm_mock_token_123'),
  onMessageMock: vi.fn(() => vi.fn()),
  registerPushTokenMock: vi.fn(async () => undefined),
}));

vi.mock('firebase/messaging', () => ({
  getMessaging: hoistedMocks.getMessagingMock,
  getToken: hoistedMocks.getTokenMock,
  isSupported: hoistedMocks.isSupportedMock,
  onMessage: hoistedMocks.onMessageMock,
}));

vi.mock('./firebase', () => ({
  app: { name: 'mock-firebase-app' },
}));

vi.mock('./pushTokenApi', () => ({
  registerPushToken: hoistedMocks.registerPushTokenMock,
}));

import {
  PUSH_WORKER_PATH,
  PUSH_WORKER_SCOPE,
  classifyWorkerRegistrationError,
  enableWebPush,
  resetPushListenerForTests,
  showWebPushNotification,
} from './pushNotifications';

const rootDir = path.resolve(__dirname, '../..');

function createMockSwRegistration(initialState: ServiceWorkerState = 'installing') {
  const listeners = new Map<string, Set<() => void>>();
  const worker: {
    state: ServiceWorkerState;
    addEventListener: (event: string, cb: () => void) => void;
    removeEventListener: (event: string, cb: () => void) => void;
    transitionTo: (nextState: ServiceWorkerState) => void;
  } = {
    state: initialState,
    addEventListener(event, cb) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(cb);
    },
    removeEventListener(event, cb) {
      listeners.get(event)?.delete(cb);
    },
    transitionTo(nextState) {
      worker.state = nextState;
      for (const cb of [...(listeners.get('statechange') || [])]) {
        cb();
      }
    },
  };

  const showNotification = vi.fn(async () => undefined);
  const registration = {
    scope: PUSH_WORKER_SCOPE,
    installing: initialState === 'installing' ? worker : null,
    waiting: initialState === 'installed' ? worker : null,
    active: initialState === 'activated' ? worker : null,
    showNotification,
  } as unknown as ServiceWorkerRegistration & { showNotification: ReturnType<typeof vi.fn> };

  return { registration, worker, showNotification };
}

describe('Web Push Service Worker files, Vite config, error classifier & client pushNotifications flow', () => {
  const originalGlobals = {
    window: globalThis.window,
    navigator: globalThis.navigator,
    Notification: globalThis.Notification,
    PushManager: (globalThis as Record<string, unknown>).PushManager,
    ServiceWorkerRegistration: (globalThis as Record<string, unknown>).ServiceWorkerRegistration,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    resetPushListenerForTests();
    hoistedMocks.isSupportedMock.mockResolvedValue(true);
    hoistedMocks.getTokenMock.mockResolvedValue('fcm_mock_token_123');
    hoistedMocks.registerPushTokenMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetPushListenerForTests();
    for (const [key, value] of Object.entries(originalGlobals)) {
      Object.defineProperty(globalThis, key, {
        value,
        configurable: true,
        writable: true,
      });
    }
  });

  function installBrowserEnv(options: {
    ua?: string;
    platform?: string;
    maxTouchPoints?: number;
    standalone?: boolean;
    permission?: NotificationPermission;
    requestPermissionResult?: NotificationPermission;
    registration?: ServiceWorkerRegistration;
    isSecureContext?: boolean;
    hostname?: string;
    onLine?: boolean;
  } = {}) {
    const register = vi.fn(async () => options.registration || createMockSwRegistration('activated').registration);
    const getRegistration = vi.fn(async () => options.registration);
    const serviceWorker = {
      register,
      getRegistration,
      ready: new Promise(() => undefined),
    };

    const navObj = {
      userAgent: options.ua || 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      platform: options.platform || 'Linux armv81',
      maxTouchPoints: options.maxTouchPoints ?? 5,
      standalone: options.standalone ?? false,
      onLine: options.onLine ?? true,
      serviceWorker,
    };

    const NotificationCtor = vi.fn(function MockNotification() {
      return {};
    }) as unknown as ReturnType<typeof vi.fn> & {
      permission: NotificationPermission;
      requestPermission: ReturnType<typeof vi.fn>;
    };
    NotificationCtor.permission = options.permission ?? 'default';
    NotificationCtor.requestPermission = vi.fn(async () => {
      const next = options.requestPermissionResult ?? 'granted';
      NotificationCtor.permission = next;
      return next;
    });

    const PushManagerCtor = function MockPushManager() {};
    const ServiceWorkerRegistrationCtor = function MockServiceWorkerRegistration() {};
    ServiceWorkerRegistrationCtor.prototype.showNotification = vi.fn(async () => undefined);

    const winObj = {
      isSecureContext: options.isSecureContext ?? true,
      location: { hostname: options.hostname || 'forsati-dz.onrender.com' },
      Notification: NotificationCtor,
      PushManager: PushManagerCtor,
      navigator: navObj,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      matchMedia: vi.fn((query: string) => ({
        matches: query === '(display-mode: standalone)' ? Boolean(options.standalone) : false,
      })),
    };

    Object.defineProperty(globalThis, 'window', { value: winObj, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: navObj, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Notification', { value: NotificationCtor, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'PushManager', { value: PushManagerCtor, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'ServiceWorkerRegistration', {
      value: ServiceWorkerRegistrationCtor,
      configurable: true,
      writable: true,
    });

    return { register, getRegistration, NotificationCtor };
  }

  it('does not misclassify Chrome TypeError prefix "scope" as PUSH_WORKER_INVALID_URL_OR_SCOPE when script evaluation fails', () => {
    const evalError = new TypeError(
      "Failed to register a ServiceWorker for scope ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/') with script ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'): ServiceWorker script evaluation failed"
    );
    expect(classifyWorkerRegistrationError(evalError)).toBe('PUSH_WORKER_SCRIPT_EVALUATION_FAILED');

    const mimeError = new TypeError(
      "Failed to register a ServiceWorker for scope ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/') with script ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'): The script has an unsupported MIME type ('text/html')."
    );
    expect(classifyWorkerRegistrationError(mimeError)).toBe('PUSH_WORKER_SCRIPT_UNAVAILABLE');

    const netError = new TypeError(
      "Failed to register a ServiceWorker for scope ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/') with script ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'): Failed to fetch"
    );
    expect(classifyWorkerRegistrationError(netError)).toBe('PUSH_WORKER_NETWORK_ERROR');

    const realScopeError = new TypeError(
      "Failed to register a ServiceWorker for scope ('https://forsati-dz.onrender.com/') with script ('https://forsati-dz.onrender.com/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'): The path of the provided scope ('/') is not under the max scope allowed ('/firebase-cloud-messaging-push-scope/')."
    );
    expect(classifyWorkerRegistrationError(realScopeError)).toBe('PUSH_WORKER_INVALID_URL_OR_SCOPE');
  });

  it('keeps both FCM Service Workers aligned with firebase@13.5.0 and excludes all push scopes from Workbox fallback', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const firebaseVersion = pkg.dependencies.firebase.replace(/^[^\d]*/, '');
    expect(firebaseVersion).toBe('13.5.0');

    for (const relPath of [
      'public/firebase-messaging-sw.js',
      'public/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js',
    ]) {
      const swContent = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
      expect(swContent).toContain(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-app-compat.js`);
      expect(swContent).toContain(`https://www.gstatic.com/firebasejs/${firebaseVersion}/firebase-messaging-compat.js`);
      expect(swContent).toContain("projectId: 'gen-lang-client-0135957083'");
      expect(swContent).not.toMatch(/^\s*(import|export)\s+/m);
    }

    const viteConfig = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain('firebase-cloud-messaging-push-scope');
    expect(viteConfig).toContain('web-push-scope');
    expect(viteConfig).toContain('firebase-messaging-sw');
    expect(viteConfig).toContain('globIgnores');
    expect(viteConfig).toContain('navigateFallbackDenylist');
  });

  it('handles background payloads without duplicating notification payloads and safely routes notificationclick', async () => {
    const swCode = fs.readFileSync(
      path.join(rootDir, 'public/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js'),
      'utf8'
    );

    let bgHandler: ((payload: Record<string, unknown>) => unknown) | null = null;
    let clickHandler: ((event: { notification: { close: () => void; data?: Record<string, unknown> }; waitUntil: (p: Promise<unknown>) => void }) => void) | null = null;

    const showNotification = vi.fn(async () => undefined);
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    const openWindow = vi.fn(async () => undefined);
    const matchAll = vi.fn(async () => [
      { url: 'https://forsati-dz.onrender.com/', focus, navigate },
    ]);

    const sandbox: Record<string, unknown> = {
      URL,
      importScripts: vi.fn(),
      firebase: {
        initializeApp: vi.fn(),
        messaging: () => ({
          onBackgroundMessage: (fn: (payload: Record<string, unknown>) => unknown) => {
            bgHandler = fn;
          },
        }),
      },
      clients: { matchAll, openWindow },
      self: {
        location: { origin: 'https://forsati-dz.onrender.com' },
        registration: { showNotification },
        addEventListener: (name: string, fn: typeof clickHandler) => {
          if (name === 'notificationclick') clickHandler = fn;
        },
      },
    };
    sandbox.self = sandbox.self;
    vm.runInNewContext(swCode, sandbox);

    await bgHandler!({ notification: { title: 'رسالة', body: 'نص' }, data: { notificationId: 'n1' } });
    expect(showNotification).not.toHaveBeenCalled();

    await bgHandler!({ data: { title: 'إشعار فرصتي', body: 'لديك رسالة جديدة', notificationId: 'n2' } });
    expect(showNotification).toHaveBeenCalledTimes(1);

    let waitPromise: Promise<unknown> = Promise.resolve();
    const close = vi.fn();
    clickHandler!({
      notification: { close, data: { url: 'https://evil-phish.example/login' } },
      waitUntil: (p) => { waitPromise = p; },
    });
    await waitPromise;
    expect(close).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('rejects unconfigured VAPID key with VAPID_KEY_NOT_CONFIGURED before registering SW', async () => {
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', '');
    const { register } = installBrowserEnv({ permission: 'granted' });

    await expect(enableWebPush()).rejects.toThrow('VAPID_KEY_NOT_CONFIGURED');
    expect(register).not.toHaveBeenCalled();
  });

  it('waits for scoped SW activation (Android Chrome / Desktop), passes vapidKey, registers token, and attaches single foreground listener', async () => {
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'BOrMockVapidKey1234567890');
    const { registration, worker } = createMockSwRegistration('installing');
    const { register } = installBrowserEnv({
      permission: 'default',
      requestPermissionResult: 'granted',
      registration,
    });

    const unsubFirst = vi.fn();
    const unsubSecond = vi.fn();
    hoistedMocks.onMessageMock
      .mockReturnValueOnce(unsubFirst)
      .mockReturnValueOnce(unsubSecond);

    const onMsg = vi.fn();
    const enablePromise = enableWebPush(onMsg);

    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith(PUSH_WORKER_PATH, {
        scope: PUSH_WORKER_SCOPE,
        updateViaCache: 'none',
      });
    });
    worker.transitionTo('activated');

    await expect(enablePromise).resolves.toBe('enabled');
    expect(hoistedMocks.getTokenMock).toHaveBeenCalledWith(
      expect.anything(),
      { vapidKey: 'BOrMockVapidKey1234567890', serviceWorkerRegistration: registration }
    );
    expect(hoistedMocks.registerPushTokenMock).toHaveBeenCalledWith('fcm_mock_token_123', 'web');
    expect(hoistedMocks.onMessageMock).toHaveBeenCalledTimes(1);

    worker.state = 'activated';
    (registration as unknown as { active: unknown }).active = worker;
    await expect(enableWebPush(onMsg)).resolves.toBe('enabled');
    expect(unsubFirst).toHaveBeenCalledTimes(1);
    expect(hoistedMocks.onMessageMock).toHaveBeenCalledTimes(2);
  });

  it('renders foreground notifications via ServiceWorkerRegistration.showNotification for Android Chrome compatibility', async () => {
    const { registration, showNotification } = createMockSwRegistration('activated');
    const { NotificationCtor } = installBrowserEnv({
      permission: 'granted',
      registration,
    });
    NotificationCtor.mockImplementation(() => {
      throw new TypeError('Illegal constructor');
    });

    await showWebPushNotification({
      from: '678522931660',
      collapseKey: 'ck',
      messageId: 'mid_1',
      notification: {
        title: 'لديك رسالة جديدة',
        body: 'افتح تطبيق فرصتي للاطلاع على التفاصيل.',
      },
      data: { notificationId: 'ntf_1', type: 'message' },
    });

    expect(showNotification).toHaveBeenCalledWith('لديك رسالة جديدة', expect.objectContaining({
      body: 'افتح تطبيق فرصتي للاطلاع على التفاصيل.',
      icon: '/pwa-192x192.png',
    }));
    expect(NotificationCtor).not.toHaveBeenCalled();
  });

  it('handles permission denied, unsupported Firebase Messaging, and offline state cleanly', async () => {
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'BOrMockVapidKey1234567890');

    // 1. Offline throws PUSH_OFFLINE immediately before SW registration
    const offlineEnv = installBrowserEnv({ permission: 'granted', onLine: false });
    await expect(enableWebPush()).rejects.toThrow('PUSH_OFFLINE');
    expect(offlineEnv.register).not.toHaveBeenCalled();

    // 2. Denied permission returns 'denied'
    const deniedEnv = installBrowserEnv({ permission: 'default', requestPermissionResult: 'denied' });
    await expect(enableWebPush()).resolves.toBe('denied');
    expect(deniedEnv.register).not.toHaveBeenCalled();

    // 3. Browser without Firebase isSupported throws PUSH_FIREBASE_UNSUPPORTED
    hoistedMocks.isSupportedMock.mockResolvedValueOnce(false);
    installBrowserEnv({ permission: 'granted' });
    await expect(enableWebPush()).rejects.toThrow('PUSH_FIREBASE_UNSUPPORTED');
  });
});
    
