/* Firebase Cloud Messaging worker (root fallback copy matching Firebase 13.5.0).
 * Primary registration uses /firebase-cloud-messaging-push-scope/ so Workbox's
 * root PWA service worker and offline cache remain untouched. */
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBmRiPjxy274zlM7-LHZN9yTB3OzHGIQ2c',
  authDomain: 'gen-lang-client-0135957083.firebaseapp.com',
  projectId: 'gen-lang-client-0135957083',
  storageBucket: 'gen-lang-client-0135957083.firebasestorage.app',
  messagingSenderId: '678522931660',
  appId: '1:678522931660:web:aa3633a7abe462a3493569',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  // When payload.notification is present, FCM's background handler displays it automatically;
  // only call showNotification manually for data-only payloads to prevent duplicate alerts.
  if (payload && payload.notification) {
    return;
  }

  const data = (payload && payload.data) || {};
  const title = data.title || 'FORSATI DZ';
  const options = {
    body: data.body || 'افتح تطبيق فرصتي للاطلاع على التفاصيل.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data,
  };
  return self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rawTarget = event.notification.data && event.notification.data.url;
  let safeTarget = self.location.origin + '/';

  if (typeof rawTarget === 'string') {
    try {
      const parsed = new URL(rawTarget, self.location.origin);

      if (parsed.origin === self.location.origin) {
        safeTarget = parsed.href;
      }
    } catch {
      safeTarget = self.location.origin + '/';
    }
  }

  event.waitUntil((async () => {
    const windows = await clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });

    for (const client of windows) {
      try {
        if (new URL(client.url).origin === self.location.origin) {
          if (client.url !== safeTarget && typeof client.navigate === 'function') {
            await client.navigate(safeTarget).catch(() => undefined);
          }
          return client.focus();
        }
      } catch {
        // Ignore malformed client URLs and continue scanning.
      }
    }

    return clients.openWindow(safeTarget);
  })());
});
