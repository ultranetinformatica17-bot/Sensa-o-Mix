self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  let data = {};
  try { data = event.data?.json() || {}; } catch { /* A fallback is still shown. */ }
  const url = /^SM[A-F0-9]{20}$/.test(data.orderId) ? "/conta?pedido=" + data.orderId : "/#menu";
  event.waitUntil(self.registration.showNotification(data.title || "Sensação Mix", {
    body:data.body || "Abra o aplicativo para conferir as novidades.",
    icon:"/app-icon-192.png",
    tag:data.tag,
    data:{url}
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/",self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const exact = windows.find(client => client.url === target.href);
    return exact ? exact.focus() : self.clients.openWindow(target.href);
  })());
});
