import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type MessagePayload,
  type Unsubscribe,
} from 'firebase/messaging';
import { app } from './firebase';
import { registerPushToken } from './pushTokenApi';

export const PUSH_WORKER_PATH = '/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js';
export const PUSH_WORKER_SCOPE = '/firebase-cloud-messaging-push-scope/';

export type PushEnableResult = 'enabled' | 'unsupported' | 'denied';

export class PushNotificationError extends Error {
  readonly code: string;

  constructor(code: string, cause?: unknown) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = 'PushNotificationError';
    this.code = code;
  }
}

let activeForegroundUnsubscribe: Unsubscribe | null = null;

export function resetPushListenerForTests(): void {
  if (activeForegroundUnsubscribe) {
    activeForegroundUnsubscribe();
    activeForegroundUnsubscribe = null;
  }
}

function isSecurePushContext(): boolean {
  return window.isSecureContext || window.location.hostname === 'localhost';
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function classifyWorkerRegistrationError(error: unknown): string {
  // Do not rely on instanceof: DOMException can come from another realm.
  const details =
    error && typeof error === 'object'
      ? (error as { name?: unknown; message?: unknown })
      : {};
  const name = typeof details.name === 'string' ? details.name : '';
  const fullMessage = typeof details.message === 'string' ? details.message.toLowerCase() : '';
  // Strip Chrome's boilerplate prefix ("Failed to register a ServiceWorker for scope (...) with script (...): ...")
  // so the literal word "scope" in the prefix never masks script-evaluation, CSP, or fetch errors.
  const reason = fullMessage.replace(
    /^failed to register a serviceworker(?:\s+for\s+scope\s*\([^)]*\))?(?:\s+with\s+script\s*\([^)]*\))?:\s*/i,
    ''
  );

  if (name === 'SecurityError') return 'PUSH_WORKER_SECURITY_ERROR';
  if (name === 'NotAllowedError') return 'PUSH_WORKER_NOT_ALLOWED';
  if (name === 'InvalidStateError') return 'PUSH_WORKER_INVALID_STATE';

  if (name === 'TypeError') {
    if (/mime|content.type|404|not found|html/.test(reason)) {
      return 'PUSH_WORKER_SCRIPT_UNAVAILABLE';
    }
    if (/script evaluation failed|evaluation failed|importscripts|content security policy|\bcsp\b/.test(reason)) {
      return 'PUSH_WORKER_SCRIPT_EVALUATION_FAILED';
    }
    if (/failed to fetch|networkerror|network request failed|load failed/.test(reason)) {
      return 'PUSH_WORKER_NETWORK_ERROR';
    }
    if (
      /same.origin|origin mismatch|outside the allowed|not a valid url|path of the provided scope|trailing slash|\bscript url\b|\bscope\b/.test(
        reason
      )
    ) {
      return 'PUSH_WORKER_INVALID_URL_OR_SCOPE';
    }
    return 'PUSH_WORKER_TYPE_ERROR';
  }

  if (/mime|content.type|404|not found|html/.test(reason)) return 'PUSH_WORKER_SCRIPT_UNAVAILABLE';
  if (/script evaluation failed|evaluation failed|importscripts|content security policy|\bcsp\b/.test(reason)) {
    return 'PUSH_WORKER_SCRIPT_EVALUATION_FAILED';
  }
  if (/scope|origin/.test(reason)) return 'PUSH_WORKER_SECURITY_ERROR';
  if (/fetch|network|load/.test(reason)) return 'PUSH_WORKER_NETWORK_ERROR';
  return 'PUSH_WORKER_REGISTER_FAILED';
}

async function waitForWorkerActivation(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active?.state === 'activated') return;
  const worker = registration.installing || registration.waiting || registration.active;
  if (!worker) throw new PushNotificationError('PUSH_WORKER_MISSING');

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new PushNotificationError('PUSH_WORKER_ACTIVATION_TIMEOUT'));
    }, 10000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      worker.removeEventListener('statechange', onStateChange);
    };
    const onStateChange = () => {
      if (worker.state === 'activated') {
        cleanup();
        resolve();
      } else if (worker.state === 'redundant') {
        cleanup();
        reject(new PushNotificationError('PUSH_WORKER_REDUNDANT'));
      }
    };
    worker.addEventListener('statechange', onStateChange);
    onStateChange();
  });
}

export async function showWebPushNotification(payload: MessagePayload): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const title = payload.notification?.title || payload.data?.title || 'FORSATI DZ';
  const body = payload.notification?.body || payload.data?.body || '';
  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: payload.data || {},
  };

  if ('serviceWorker' in navigator) {
    try {
      const registration =
        (await navigator.serviceWorker.getRegistration(PUSH_WORKER_SCOPE)) ||
        (await navigator.serviceWorker.getRegistration());
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, options);
        return;
      }
    } catch {
      // Fallback to Notification constructor below on desktop browsers.
    }
  }

  try {
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    // Android Chrome throws Illegal constructor on direct Notification() calls.
  }
}

export async function attachForegroundPushListener(
  onForegroundMessage: (payload: MessagePayload) => void
): Promise<Unsubscribe | null> {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
    return null;
  }
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;

  const messaging = getMessaging(app);
  if (activeForegroundUnsubscribe) {
    activeForegroundUnsubscribe();
    activeForegroundUnsubscribe = null;
  }
  activeForegroundUnsubscribe = onMessage(messaging, onForegroundMessage);
  return activeForegroundUnsubscribe;
}

export async function enableWebPush(onForegroundMessage?: (payload: MessagePayload) => void): Promise<PushEnableResult> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  if (!isSecurePushContext()) throw new PushNotificationError('PUSH_REQUIRES_HTTPS');
  if (!('PushManager' in window) || !('showNotification' in ServiceWorkerRegistration.prototype)) {
    return 'unsupported';
  }

  let supported = false;
  try {
    supported = await isSupported();
  } catch (error) {
    throw new PushNotificationError('PUSH_BROWSER_CHECK_FAILED', error);
  }
  if (!supported) throw new PushNotificationError('PUSH_FIREBASE_UNSUPPORTED');

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
  if (!vapidKey) throw new PushNotificationError('VAPID_KEY_NOT_CONFIGURED');

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  if (isBrowserOffline()) {
    throw new PushNotificationError('PUSH_OFFLINE');
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(PUSH_WORKER_PATH, {
      scope: PUSH_WORKER_SCOPE,
      updateViaCache: 'none',
    });
    await waitForWorkerActivation(registration);
  } catch (error) {
    if (error instanceof PushNotificationError) throw error;
    if (isBrowserOffline()) throw new PushNotificationError('PUSH_OFFLINE', error);
    throw new PushNotificationError(classifyWorkerRegistrationError(error), error);
  }

  let token: string;
  try {
    token = await getToken(getMessaging(app), {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
  } catch (error) {
    if (isBrowserOffline()) throw new PushNotificationError('PUSH_OFFLINE', error);
    throw new PushNotificationError('PUSH_FCM_TOKEN_FAILED', error);
  }
  if (!token) throw new PushNotificationError('PUSH_TOKEN_UNAVAILABLE');

  try {
    await registerPushToken(token, 'web');
  } catch (error) {
    if (isBrowserOffline()) throw new PushNotificationError('PUSH_OFFLINE', error);
    throw new PushNotificationError(
      error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'PUSH_TOKEN_REGISTRATION_FAILED',
      error
    );
  }

  if (onForegroundMessage) {
    if (activeForegroundUnsubscribe) {
      activeForegroundUnsubscribe();
      activeForegroundUnsubscribe = null;
    }
    activeForegroundUnsubscribe = onMessage(getMessaging(app), onForegroundMessage);
  }
  return 'enabled';
}
