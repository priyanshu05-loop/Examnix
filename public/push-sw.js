// Shows phone/computer notifications, even when the app is closed. Separate from the offline service worker.
self.addEventListener("install", () => self.skipWaiting())

self.addEventListener("push", (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* show the plain fallback */ }
  event.waitUntil(self.registration.showNotification(data.title || "New message", {
    body: data.body || "You have a new message.",
    icon: data.icon || "/images/Examnix-logo.png",
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    data: { url: data.url || "/" },
  }))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  let url = new URL("/", self.location.origin)
  try {
    const wanted = new URL(event.notification.data?.url || "/", self.location.origin)
    if (wanted.origin === self.location.origin) url = wanted
  } catch { /* open the home page */ }
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    const same = open.find((client) => client.url === url.href)
    return same ? same.focus() : self.clients.openWindow(url.href)
  })())
})
