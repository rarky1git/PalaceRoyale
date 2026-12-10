/* Palace Royale push only. Does not intercept or cache game requests. */
self.addEventListener('push', event => {
  let invite;
  try { invite = event.data?.json()?.invite; } catch { return; }
  if (typeof invite !== 'string' || !/^[a-f\d-]{36}$/i.test(invite)) return;
  event.waitUntil(self.registration.showNotification('Palace Royale', {
    body: 'You have a game invite. Open Palace Royale to see it.',
    icon: '/icon-192.png', tag: 'palace-invite-' + invite, data: { invite },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const invite = event.notification.data?.invite;
  if (typeof invite !== 'string' || !/^[a-f\d-]{36}$/i.test(invite)) return;
  const url = new URL('/?invite=' + encodeURIComponent(invite), self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const home = windows.find(client => new URL(client.url).pathname === '/');
    if (home) { await home.navigate(url); await home.focus(); }
    else await self.clients.openWindow(url);
  })());
});
