self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = payload.title || 'PiEm';
  const options = {
    body: payload.body || '',
    icon: '/icons/icon-256.png',
    badge: '/icons/favicon-32.png',
    tag: payload.id || 'piem-notification',
    renotify: false,
    data: { id: payload.id || null, action: payload.action || null },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const target = clients.find((client) => 'focus' in client);
    if (target) {
      await target.focus();
      target.postMessage({ type: 'piem-push-click', id: event.notification.data?.id });
      return;
    }
    await self.clients.openWindow('/?app');
  })());
});
