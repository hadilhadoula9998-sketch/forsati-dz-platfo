import { getMessaging, getToken, isSupported, onMessage, type MessagePayload } from 'firebase/messaging';
import { app } from './firebase';
import { registerPushToken } from './pushTokenApi';

const PUSH_WORKER_PATH = '/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js';
const PUSH_WORKER_SCOPE = '/firebase-cloud-messaging-push-scope/';

export type PushEnableResult = 'enabled' | 'unsupported' | 'denied';

export class PushNotificationError extends Error {
  readonly code: string;

  constructor(code: string, cause?: unknown) {
    super(code, cause === undefined ? undefined : { cause });
    this.name = 'PushNotificationError';
    this.code = code;
  }
}

function isSecurePushContext(): boolean {
  return window.isSecureContext || window.location.hostname === 'localhost';
}

function classifyWorkerRegistrationError(error: unknown): string {
  // Do not rely on instanceof: DOMException can come from another realm.
  const details = error && typeof error === 'object'
    ? error as { name?: unknown; message?: unknown }
    : {};
  const name = typeof details.name === 'string' ? details.name : '';
  const message = typeof details.message === 'string' ? details.message.toLowerCase() : '';

  if (name === 'SecurityError') return 'PUSH_WORKER_SECURITY_ERROR';
  if (name === 'NotAllowedError') return 'PUSH_WORKER_NOT_ALLOWED';
  if (name === 'InvalidStateError') return 'PUSH_WORKER_INVALID_STATE';
  if (name === 'TypeError') {
    if (/mime|content.type|404|not found|html/.test(message)) return 'PUSH_WORKER_SCRIPT_UNAVAILABLE';
    if (/failed to fetch|networkerror|network request failed|load failed/.test(message)) return 'PUSH_WORKER_NETWORK_ERROR';
    if (/script url|scope|same.origin|origin mismatch|outside the allowed|not a valid url/.test(message)) {
      return 'PUSH_WORKER_INVALID_URL_OR_SCOPE';
    }
    return 'PUSH_WORKER_TYPE_ERROR';
  }
  if (/mime|content.type|404|not found|html/.test(message)) return 'PUSH_WORKER_SCRIPT_UNAVAILABLE';
  if (/scope|origin/.test(message)) return 'PUSH_WORKER_SECURITY_ERROR';
  if (/fetch|network|load/.test(message)) return 'PUSH_WORKER_NETWORK_ERROR';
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

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register(PUSH_WORKER_PATH, {
      scope: PUSH_WORKER_SCOPE,
      updateViaCache: 'none',
    });
    await waitForWorkerActivation(registration);
  } catch (error) {
    if (error instanceof PushNotificationError) throw error;
    throw new PushNotificationError(classifyWorkerRegistrationError(error), error);
  }

  let token: string;
  try {
    token = await getToken(getMessaging(app), {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
  } catch (error) {
    throw new PushNotificationError('PUSH_FCM_TOKEN_FAILED', error);
  }
  if (!token) throw new PushNotificationError('PUSH_TOKEN_UNAVAILABLE');

  try {
    await registerPushToken(token, 'web');
  } catch (error) {
    throw new PushNotificationError(
      error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'PUSH_TOKEN_REGISTRATION_FAILED',
      error
    );
  }

  if (onForegroundMessage) onMessage(getMessaging(app), onForegroundMessage);
  return 'enabled';
}
