// Web Push (VAPID) helpers & browser subscription orchestration (UC-B23 / UC-B14).
// Zero Next.js imports so Node unit tests run directly.

export const PUSH_SW_URL = "/sw-push.js";

export const PUSH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  INVALID_PUSH_ENDPOINT: "Địa chỉ nhận thông báo đẩy không hợp lệ.",
  INVALID_PUSH_KEYS: "Thông tin đăng ký thông báo đẩy không hợp lệ.",
  PUSH_SUBSCRIPTION_LIMIT_REACHED: "Bạn đã đạt giới hạn tối đa 20 thiết bị nhận thông báo đẩy.",
  PUSH_DISABLED: "Thông báo đẩy trên trình duyệt hiện chưa được bật.",
};

export interface PushConfigDTO {
  enabled: boolean;
  vapid_public_key: string;
}

export interface PushSubscriptionRegisterPayload {
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string;
}

export interface PushPreferencesFlags {
  order_push?: boolean;
  promotion_push?: boolean;
  system_push?: boolean;
}

export interface PushSubscriptionLike {
  endpoint: string;
  toJSON?: () => {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  unsubscribe: () => Promise<boolean>;
}

export interface PushRegistrationLike {
  pushManager: {
    getSubscription: () => Promise<PushSubscriptionLike | null>;
    subscribe: (opts: {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    }) => Promise<PushSubscriptionLike>;
  };
  unregister: () => Promise<boolean>;
}

export function shouldShowPushColumn(config: Partial<PushConfigDTO> | null | undefined): boolean {
  return Boolean(
    config?.enabled && typeof config.vapid_public_key === "string" && config.vapid_public_key.trim()
  );
}

export function hasAnyPushPreferenceEnabled(
  prefs: PushPreferencesFlags | null | undefined
): boolean {
  return Boolean(prefs?.order_push || prefs?.promotion_push || prefs?.system_push);
}

export function isValidPushEndpoint(raw: string | null | undefined): boolean {
  const clean = (raw ?? "").trim();
  if (!clean || clean.length > 2048) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const clean = base64Url.trim();
  const padding = "=".repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

export function isSafeSameOriginPushLink(
  rawLink: string | null | undefined,
  origin: string
): string {
  const trimmed = (rawLink ?? "").trim();
  if (!trimmed || trimmed.includes("\\")) return "/";
  if (trimmed.startsWith("//")) return "/";
  try {
    const parsed = new URL(trimmed, origin);
    const originUrl = new URL(origin);
    if (parsed.origin !== originUrl.origin) return "/";
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "/";
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return path.startsWith("/") && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}

export function extractPushSubscriptionPayload(
  sub: PushSubscriptionLike | null | undefined,
  userAgent = ""
): PushSubscriptionRegisterPayload | null {
  if (!sub) return null;
  const json = typeof sub.toJSON === "function" ? sub.toJSON() : undefined;
  const endpoint = (json?.endpoint || sub.endpoint || "").trim();
  const p256dh = (json?.keys?.p256dh ?? "").trim();
  const auth = (json?.keys?.auth ?? "").trim();
  if (!endpoint || !p256dh || !auth) return null;
  return {
    endpoint,
    p256dh,
    auth,
    user_agent: userAgent.trim().slice(0, 256),
  };
}

export type PushToggleResult = { ok: true } | { ok: false; message: string };

export async function enableBrowserPushSubscription(opts: {
  vapidPublicKey: string;
  userAgent?: string;
  requestPermission: () => Promise<NotificationPermission>;
  registerSw: (swUrl: string) => Promise<PushRegistrationLike>;
  subscribeApi: (payload: PushSubscriptionRegisterPayload) => Promise<void>;
}): Promise<PushToggleResult> {
  const vapid = opts.vapidPublicKey.trim();
  if (!vapid) {
    return { ok: false, message: PUSH_ERROR_MESSAGES.PUSH_DISABLED };
  }

  const permission = await opts.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      message:
        "Trình duyệt chưa cấp quyền hiển thị thông báo. Vui lòng cho phép thông báo trong cài đặt trình duyệt rồi thử lại.",
    };
  }

  const registration = await opts.registerSw(PUSH_SW_URL);
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapid),
    });
  }

  const payload = extractPushSubscriptionPayload(subscription, opts.userAgent ?? "");
  if (!payload) {
    return { ok: false, message: PUSH_ERROR_MESSAGES.INVALID_PUSH_KEYS };
  }

  await opts.subscribeApi(payload);
  return { ok: true };
}

export async function disableBrowserPushSubscription(opts: {
  getRegistration: (swUrl: string) => Promise<PushRegistrationLike | null | undefined>;
  unsubscribeApi: (endpoint: string) => Promise<void>;
}): Promise<void> {
  const registration = await opts.getRegistration(PUSH_SW_URL);
  if (!registration) return;

  const existing = await registration.pushManager.getSubscription().catch(() => null);
  if (existing?.endpoint) {
    await opts.unsubscribeApi(existing.endpoint).catch(() => {});
    await existing.unsubscribe().catch(() => {});
  }
  await registration.unregister().catch(() => {});
}
