import { auth } from './firebase';

export type PushPlatform = 'web' | 'android' | 'ios';

async function sendTokenRequest(path: 'register' | 'unregister', token: string, platform: PushPlatform = 'web'): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  const idToken = await user.getIdToken();
  const response = await fetch(`/api/push/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ token, platform }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(typeof result.error === 'string' ? result.error : 'PUSH_REQUEST_FAILED');
  }
}

export function registerPushToken(token: string, platform: PushPlatform = 'web'): Promise<void> {
  return sendTokenRequest('register', token, platform);
}

export function unregisterPushToken(token: string, platform: PushPlatform = 'web'): Promise<void> {
  return sendTokenRequest('unregister', token, platform);
}


export interface StandardWebPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
}

async function sendWebPushSubscriptionRequest(
  path: 'register' | 'unregister',
  subscription: StandardWebPushSubscription
): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('AUTH_REQUIRED');
  const idToken = await user.getIdToken();
  const response = await fetch(`/api/push/web/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ subscription }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(typeof result.error === 'string' ? result.error : 'WEB_PUSH_REQUEST_FAILED');
  }
}

export function registerStandardWebPushSubscription(
  subscription: StandardWebPushSubscription
): Promise<void> {
  return sendWebPushSubscriptionRequest('register', subscription);
}

export function unregisterStandardWebPushSubscription(
  subscription: StandardWebPushSubscription
): Promise<void> {
  return sendWebPushSubscriptionRequest('unregister', subscription);
}
