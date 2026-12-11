// Seller browser Web Push toggle orchestration (UC-B14).
// Reuses Web Push helpers from features/account/pushSubscription.ts without modifying it.
// Zero React/Next runtime imports so Node unit tests run directly.

import {
  PUSH_ERROR_MESSAGES,
  PUSH_SW_URL,
  disableBrowserPushSubscription,
  enableBrowserPushSubscription,
  shouldShowPushColumn,
  type PushConfigDTO,
  type PushRegistrationLike,
  type PushSubscriptionRegisterPayload,
} from "../account/pushSubscription.ts";

export { PUSH_SW_URL, type PushConfigDTO, type PushRegistrationLike };

export interface SellerPushToggleOutcome {
  ok: boolean;
  subscribed: boolean;
  message: string;
}

/**
 * Only show the seller Web Push control when `/api/notifications/push/config`
 * explicitly reports `enabled: true` with a non-empty VAPID public key.
 */
export function isSellerPushToggleVisible(
  config: Partial<PushConfigDTO> | null | undefined
): boolean {
  return shouldShowPushColumn(config);
}

/**
 * Detects whether this browser already holds an active PushManager subscription
 * on the NexusMart push service worker.
 */
export async function detectSellerPushSubscribed(opts: {
  getRegistration: (swUrl: string) => Promise<PushRegistrationLike | null | undefined>;
}): Promise<boolean> {
  try {
    const registration = await opts.getRegistration(PUSH_SW_URL);
    if (!registration) return false;
    const sub = await registration.pushManager.getSubscription();
    return Boolean(sub?.endpoint);
  } catch {
    return false;
  }
}

export async function toggleSellerBrowserPush(opts: {
  enable: boolean;
  config: Partial<PushConfigDTO> | null | undefined;
  browserSupported: boolean;
  userAgent?: string;
  requestPermission: () => Promise<NotificationPermission>;
  registerSw: (swUrl: string) => Promise<PushRegistrationLike>;
  getRegistration: (swUrl: string) => Promise<PushRegistrationLike | null | undefined>;
  subscribeApi: (payload: PushSubscriptionRegisterPayload) => Promise<void>;
  unsubscribeApi: (endpoint: string) => Promise<void>;
}): Promise<SellerPushToggleOutcome> {
  if (!opts.enable) {
    if (opts.browserSupported) {
      await disableBrowserPushSubscription({
        getRegistration: opts.getRegistration,
        unsubscribeApi: opts.unsubscribeApi,
      });
    }
    return {
      ok: true,
      subscribed: false,
      message: "Đã tắt thông báo đẩy trên trình duyệt.",
    };
  }

  if (!isSellerPushToggleVisible(opts.config)) {
    return {
      ok: false,
      subscribed: false,
      message: PUSH_ERROR_MESSAGES.PUSH_DISABLED,
    };
  }

  if (!opts.browserSupported) {
    return {
      ok: false,
      subscribed: false,
      message: "Trình duyệt hiện tại không hỗ trợ thông báo đẩy.",
    };
  }

  const res = await enableBrowserPushSubscription({
    vapidPublicKey: opts.config?.vapid_public_key ?? "",
    userAgent: opts.userAgent ?? "",
    requestPermission: opts.requestPermission,
    registerSw: opts.registerSw,
    subscribeApi: opts.subscribeApi,
  });

  if (!res.ok) {
    return {
      ok: false,
      subscribed: false,
      message: res.message,
    };
  }

  return {
    ok: true,
    subscribed: true,
    message: "Đã bật thông báo đẩy trên trình duyệt.",
  };
}
