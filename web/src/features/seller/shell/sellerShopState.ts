// Pure decision helpers for Seller Center shop availability state:
// distinguishes confirmed operational shop, confirmed no-shop/onboarding (no shopId or 404),
// and transient lookup failures (429, 5xx, network, or gateway shell shop degradation).

export type SellerShopState = "has_shop" | "no_shop" | "transient_error";

export interface SellerShopStateInput {
  /** Verified role from backend session (`/api/v1/users/me`). */
  userRole: string;
  /** Verified `shopId` from backend session claims (empty if user has no active shop). */
  sessionShopId?: string | null;
  /** Loaded shop record from `/api/v1/seller/shell` or `/api/v1/shops/me`, or null. */
  shop?: { status?: string | null } | null;
  /** Non-empty safe Vietnamese error message when shop/shell lookup failed transiently. */
  loadError?: string | null;
  /** Degraded sections returned by `/api/v1/seller/shell` (e.g. `["shop"]`). */
  degraded?: readonly string[] | null;
}

export interface SellerShopStateDecision {
  state: SellerShopState;
  /** Keep full seller sidebar/mobile/command navigation when shop is operational OR on transient error with session shopId. */
  hasOperationalNav: boolean;
  /** Only show onboarding / "Mở cửa hàng" when backend confirmed no operational shop (never on transient error). */
  showOnboarding: boolean;
  /** Safe Vietnamese error text when `state === "transient_error"`, otherwise null. */
  errorMessage: string | null;
}

export const DEFAULT_SHOP_LOOKUP_ERROR =
  "Không thể tải thông tin cửa hàng do lỗi tạm thời. Vui lòng thử lại.";

export function resolveSellerShopState(input: SellerShopStateInput): SellerShopStateDecision {
  const hasSessionShop = input.userRole === "seller" && Boolean((input.sessionShopId ?? "").trim());
  const shopStatus = (input.shop?.status ?? "").trim().toUpperCase();
  const shopOperational =
    Boolean(input.shop) && (shopStatus === "ACTIVE" || shopStatus === "SUSPENDED");
  const cleanError = (input.loadError ?? "").trim();
  const shopDegraded = Boolean(
    input.degraded?.some((section) => section.trim().toLowerCase() === "shop")
  );

  if (hasSessionShop && shopOperational) {
    return {
      state: "has_shop",
      hasOperationalNav: true,
      showOnboarding: false,
      errorMessage: null,
    };
  }

  if (!input.shop && (Boolean(cleanError) || shopDegraded)) {
    return {
      state: "transient_error",
      hasOperationalNav: hasSessionShop,
      showOnboarding: false,
      errorMessage: cleanError || DEFAULT_SHOP_LOOKUP_ERROR,
    };
  }

  return {
    state: "no_shop",
    hasOperationalNav: false,
    showOnboarding: true,
    errorMessage: null,
  };
}

export interface SellerAccountDisplayInput {
  shopName?: string | null;
  shopStatusLabel?: string | null;
  siteHost?: string | null;
  userName: string;
  userEmail: string;
  shopState: SellerShopStateDecision;
}

export interface SellerAccountDisplay {
  name: string;
  subtitle: string;
}

/**
 * Resolves the SellerShell topbar account display so a transient shop lookup error for an
 * existing seller never falls back to the personal user name as if the account had no shop.
 */
export function resolveSellerAccountDisplay(
  input: SellerAccountDisplayInput
): SellerAccountDisplay {
  const cleanShopName = (input.shopName ?? "").trim();
  const isTransientWithShop =
    input.shopState.state === "transient_error" && input.shopState.hasOperationalNav;

  if (cleanShopName) {
    const subtitleParts = [input.shopStatusLabel, input.siteHost || input.userName].filter(Boolean);
    return {
      name: cleanShopName,
      subtitle: subtitleParts.join(" · ") || input.userEmail,
    };
  }

  if (isTransientWithShop) {
    const subtitleParts = ["Tạm không tải được cửa hàng", input.siteHost || input.userName].filter(
      Boolean
    );
    return {
      name: "Cửa hàng của bạn",
      subtitle: subtitleParts.join(" · ") || input.userEmail,
    };
  }

  const subtitleParts = [input.shopStatusLabel, input.siteHost || input.userName].filter(Boolean);
  return {
    name: input.userName,
    subtitle: subtitleParts.join(" · ") || input.userEmail,
  };
}
