import { getMessaging, getToken, isSupported, onMessage, type MessagePayload } from 'firebase/messaging';
import { app } from './firebase';
import { registerPushToken } from './pushTokenApi';

const PUSH_WORKER_PATH = '/firebase-cloud-messaging-push-scope/firebase-messaging-sw.js';
const PUSH_WORKER_SCOPE = '/firebase-cloud-messaging-push-scope/';

export type PushEnableResult = 'enabled' | 'unsupported' | 'denied';

export async function enableWebPush(onForegroundMessage?: (payload: MessagePayload) => void): Promise<PushEnableResult> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  if (!(await isSupported())) return 'unsupported';
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY?.trim();
  if (!vapidKey) throw new Error('VAPID_KEY_NOT_CONFIGURED');

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  const registration = await navigator.serviceWorker.register(PUSH_WORKER_PATH, {
    scope: PUSH_WORKER_SCOPE,
    updateViaCache: 'none',
  });
  await navigator.serviceWorker.ready;
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('PUSH_TOKEN_UNAVAILABLE');
  await registerPushToken(token, 'web');
  if (onForegroundMessage) onMessage(messaging, onForegroundMessage);
  return 'enabled';
}
