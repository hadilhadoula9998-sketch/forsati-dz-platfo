import {
  registerStandardWebPushSubscription,
  unregisterStandardWebPushSubscription,
  type StandardWebPushSubscription,
} from './pushTokenApi';

const WEB_PUSH_WORKER_PATH = '/web-push-scope/web-push-sw.js';
const WEB_PUSH_WORKER_SCOPE = '/web-push-scope/';

function decodeApplicationServerKey(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = window.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer as ArrayBuffer;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isIOSInstalledPwa(): boolean {
  if (!isIOSDevice() || typeof window === 'undefined') return false;
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches === true;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standaloneMedia || iosStandalone;
}

function isInstalledPwa(): boolean {
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)').matches === true;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standaloneMedia || iosStandalone;
}

function toApiSubscription(subscription: PushSubscription): StandardWebPushSubscription {
  const value = subscription.toJSON();
  if (!subscription.endpoint || !value.keys?.p256dh || !value.keys?.auth) {
    throw new Error('WEB_PUSH_SUBSCRIPTION_INVALID');
  }
  return {
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime,
    keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
  };
}

export type StandardWebPushEnableResult = 'enabled' | 'unsupported' | 'denied';

export async function enableStandardWebPush(): Promise<StandardWebPushEnableResult> {
  if (
    typeof window === 'undefined' ||
    !window.isSecureContext ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !isInstalledPwa()
  ) return 'unsupported';

  const vapidPublicKey = import.meta.env.VITE_WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  if (!vapidPublicKey) throw new Error('WEB_PUSH_VAPID_KEY_NOT_CONFIGURED');

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  if (navigator.onLine === false) throw new Error('PUSH_OFFLINE');

  const registration = await navigator.serviceWorker.register(WEB_PUSH_WORKER_PATH, {
    scope: WEB_PUSH_WORKER_SCOPE,
    updateViaCache: 'none',
  });
  if (registration.active?.state !== 'activated') {
    const worker = registration.installing || registration.waiting || registration.active;
    if (!worker) throw new Error('WEB_PUSH_WORKER_MISSING');
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('WEB_PUSH_WORKER_ACTIVATION_TIMEOUT'));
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
          reject(new Error('WEB_PUSH_WORKER_REDUNDANT'));
        }
      };
      worker.addEventListener('statechange', onStateChange);
      onStateChange();
    });
  }

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeApplicationServerKey(vapidPublicKey),
    });
  }
  await registerStandardWebPushSubscription(toApiSubscription(subscription));
  return 'enabled';
}

export async function disableStandardWebPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration(WEB_PUSH_WORKER_SCOPE);
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await unregisterStandardWebPushSubscription(toApiSubscription(subscription));
  await subscription.unsubscribe();
}
