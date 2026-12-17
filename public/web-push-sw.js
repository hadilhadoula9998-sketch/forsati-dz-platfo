/* Standard Web Push worker for installed PWAs. Kept separate from Workbox and FCM. */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : '' };
  }

  const title = typeof payload.title === 'string' ? payload.title : 'فرصتي DZ';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : 'لديك إشعار جديد.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: { url: typeof payload.url === 'string' ? payload.url : '/' },
    tag: typeof payload.tag === 'string' ? payload.tag : 'forsati-update',
    renotify: false,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let target = self.location.origin + '/';
  const raw = event.notification.data && event.notification.data.url;
  if (typeof raw === 'string') {
    try {
      const parsed = new URL(raw, self.location.origin);
      if (parsed.origin === self.location.origin) target = parsed.href;
    } catch {
      target = self.location.origin + '/';
    }
  }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      try {
        if (new URL(client.url).origin === self.location.origin) {
          if (client.url !== target && typeof client.navigate === 'function') {
            await client.navigate(target).catch(() => undefined);
          }
          return client.focus();
        }
      } catch {
        // Ignore malformed client URLs.
      }
    }
    return self.clients.openWindow(target);
  })());
});
