// NexusMart Web Push Service Worker (UC-B23 / UC-B14).
// Displays push notifications and opens strictly same-origin links on click.

function resolveSafeSameOriginPath(rawLink) {
  if (typeof rawLink !== "string") return "/";
  const trimmed = rawLink.trim();
  if (!trimmed || trimmed.includes("\\")) return "/";
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin !== self.location.origin) return "/";
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "/";
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return path.startsWith("/") && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    const fallbackText = event.data ? event.data.text() : "";
    payload = { body: fallbackText };
  }

  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.trim()
      : "Thông báo mới từ NexusMart";
  const body = typeof payload.body === "string" ? payload.body.trim() : "";
  const link = resolveSafeSameOriginPath(
    payload.link || payload.url || "/account?tab=notifications"
  );
  const icon =
    typeof payload.icon === "string" &&
    payload.icon.startsWith("/") &&
    !payload.icon.startsWith("//")
      ? payload.icon
      : "/icon.svg";
  const tag =
    typeof payload.tag === "string" && payload.tag.trim() ? payload.tag.trim() : undefined;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      tag,
      data: { link },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawLink =
    event.notification && event.notification.data ? event.notification.data.link : "/";
  const safePath = resolveSafeSameOriginPath(rawLink);
  const targetUrl = new URL(safePath, self.location.origin).toString();

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(self.location.origin) && "focus" in client) {
          if ("navigate" in client && typeof client.navigate === "function") {
            return client.navigate(targetUrl).then(() => client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
