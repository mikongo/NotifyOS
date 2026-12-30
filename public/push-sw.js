// Shows notifications while Notify OS is closed. It stores nothing and never touches the app's own requests.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const ownPath = (path) => (typeof path === "string" && /^\/(?![/\\])/.test(path) ? path : "/");

self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data ? event.data.json() : {}; } catch { /* Shown below in general words. */ }
  // Always shows something: phones withdraw permission from apps that receive a push and stay silent.
  event.waitUntil(self.registration.showNotification(message.title || "Notify OS", {
    body: message.body || "You have a new notification.", tag: message.tag, icon: "/brand/icon-192.png", badge: "/brand/icon-192.png", data: { url: ownPath(message.url) },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // A new window, so that work typed into one already open is never lost.
  event.waitUntil(self.clients.openWindow(ownPath(event.notification.data && event.notification.data.url)));
});
