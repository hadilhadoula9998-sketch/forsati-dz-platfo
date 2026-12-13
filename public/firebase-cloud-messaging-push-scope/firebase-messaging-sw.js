/* Firebase Cloud Messaging worker. Kept in its own scope so Workbox's
 * root PWA service worker and offline cache remain untouched. */
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyBmRiPjxy274zlM7-LHZN9yTB3OzHGIQ2c',
  authDomain: 'gen-lang-client-0135957083.firebaseapp.com',
  projectId: 'gen-lang-client-0135957083',
  storageBucket: 'gen-lang-client-0135957083.firebasestorage.app',
  messagingSenderId: '678522931660',
  appId: '1:678522931660:web:aa3633a7abe462a3493569'
});

const messaging = firebase.messaging();
messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'FORSATI DZ';
  const options = {
    body: payload.notification?.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: payload.data || {}
  };
  self.registration.showNotification(title, options);
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rawTarget = event.notification.data?.url;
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
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(safeTarget);
        return client.focus();
      }
    }

    return clients.openWindow(safeTarget);
  })());
});
