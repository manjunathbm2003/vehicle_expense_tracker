// Shows the weekly reminder, even when the app is closed. It stores nothing.
self.addEventListener('push', (e) => {
  const m = e.data?.json() ?? {};
  e.waitUntil(
    self.registration.showNotification(m.title || 'Your garage', { body: m.body || '', icon: 'icon-192.png', tag: 'weekly', data: m.url || '/' }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      return open.length ? open[0].focus() : self.clients.openWindow(e.notification.data);
    })(),
  );
});
