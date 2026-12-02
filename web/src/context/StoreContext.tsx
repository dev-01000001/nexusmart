"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError, api } from "@/lib/api";
import { useSession } from "@/components/SessionProvider";
import {
  clearOptedOutFlashSkus as clearStoredOptedOutFlashSkus,
  prunePendingCheckoutKeyForUser,
  readOptedOutFlashSkus,
  saveOptedOutFlashSkus,
} from "@/features/checkout/helpers";
import { applyOptimisticCartSelection } from "@/features/commerce/cartSelection";
import type { GwCart, GwCartItem } from "@/features/commerce/types";
import {
  VIEWER_PREFS_STORAGE_KEY,
  isProductWishlisted,
  parseStoredViewerPrefs,
  resolveAddToCartOutcome,
  shouldShowAddToCartSuccessToast,
  toggleWishlistEntries,
  type WishlistEntry,
} from "./storeHelpers";

/**
 * Viewer-only browser convenience preferences.
 * STRICT RULE: Never store cart items, orders, auth tokens, addresses, or PII here.
 * Only 2 non-sensitive viewer preferences live here:
 * - wishlist: local product bookmarks (no backend wishlist service)
 * - recentlyViewed: last 12 visited product IDs
 */
export type { WishlistEntry };

export interface AddToCartInput {
  /** Real backend SKU UUID (`ProductSku.skuId`). */
  skuId: string;
  quantity?: number;
  /** Optional active backend FlashSaleItem UUID so checkout reserves flash price/slot. */
  flashSaleItemId?: string;
  /** Optional display metadata for confirmation toast. */
  productName?: string;
  size?: string;
  /** Suppress the global success toast when caller opens its own confirmation sheet. */
  silentSuccessToast?: boolean;
}

export interface CartMutationResult {
  ok: boolean;
  unauthenticated?: boolean;
  clampedToStock?: boolean;
  addedQuantity?: number;
  cartQuantity?: number;
  message?: string;
  cart?: GwCart | null;
}

export interface SaveVoucherResult {
  ok: boolean;
  unauthenticated?: boolean;
  message?: string;
}

export interface StoreContextValue {
  // Real backend cart for the current shop site (single source of truth = /api/cart, never localStorage)
  cart: GwCart | null;
  cartItems: GwCartItem[];
  cartCount: number;
  cartLoading: boolean;
  /** null = initial load pending, false = 401 unauthenticated, true = authenticated */
  cartAuthenticated: boolean | null;
  cartError: string | null;
  refreshCart: () => Promise<GwCart | null>;
  addToCart: (input: AddToCartInput) => Promise<CartMutationResult>;
  updateCartItemQty: (skuId: string, quantity: number) => Promise<CartMutationResult>;
  removeCartItem: (skuId: string) => Promise<CartMutationResult>;
  setCartSelection: (skuIds: string[], selected: boolean) => Promise<CartMutationResult>;
  clearCart: (skuIds?: string[]) => Promise<boolean>;

  // In-memory shop voucher & flash-sale selections for the current site checkout
  selectedVoucherId: string | null;
  flashSaleItemBySku: Record<string, string>;
  optedOutFlashSkus: Record<string, boolean>;
  optOutFlashSaleSku: (skuId: string) => void;
  optOutFlashSaleSkus: (skuIds: string[]) => void;
  restoreFlashSaleSku: (skuId: string) => void;
  clearOptedOutFlashSkus: () => void;
  setSelectedVoucher: (idOrCode: string | null) => void;
  saveVoucher: (idOrCode: string) => Promise<SaveVoucherResult>;
  resetVoucherSelection: () => void;

  // Viewer-only convenience preferences (persisted in localStorage, zero PII/cart/orders/tokens)
  wishlist: WishlistEntry[];
  toggleWishlist: (productId: string, skuCode?: string) => boolean;
  isWishlisted: (productId: string, skuCode?: string) => boolean;
  recentlyViewed: string[];
  recordProductView: (productId: string) => void;
  clearRecentlyViewed: () => void;

  // Global toast notifications
  toastMessage: string | null;
  showToast: (message: string) => void;
  dismissToast: () => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function isLiveSiteHostDocument(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector('[data-site-root][data-site-preview="false"]'));
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { user: sessionUser, isAuthenticated: sessionAuthed } = useSession();
  const [hydrated, setHydrated] = useState(false);

  // Real backend cart state (strictly scoped to the current host site by /api/cart)
  const [cart, setCart] = useState<GwCart | null>(null);
  const cartRef = useRef<GwCart | null>(null);
  cartRef.current = cart;
  const selectionSeqRef = useRef<number>(0);
  const selectionInFlightRef = useRef<number>(0);
  const selectionBaselineRef = useRef<GwCart | null>(null);
  const [cartLoading, setCartLoading] = useState<boolean>(false);
  const [cartAuthenticated, setCartAuthenticated] = useState<boolean | null>(
    sessionAuthed ? true : false
  );
  const [cartError, setCartError] = useState<string | null>(null);

  // In-memory shop voucher & flash selection for the current site
  const [selectedVoucherId, setSelectedVoucherId] = useState<string | null>(null);
  const [flashSaleItemBySku, setFlashSaleItemBySku] = useState<Record<string, string>>({});
  const [optedOutFlashSkus, setOptedOutFlashSkus] = useState<Record<string, boolean>>({});

  // Viewer-only convenience preferences
  const [wishlist, setWishlist] = useState<WishlistEntry[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<string[]>([]);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  // Load viewer-only preferences from localStorage after mount (zero cart/orders/tokens/PII)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(VIEWER_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = parseStoredViewerPrefs(raw);
        if (parsed.wishlist.length > 0) setWishlist(parsed.wishlist);
        if (parsed.recentlyViewed.length > 0) setRecentlyViewed(parsed.recentlyViewed);
      }
      // Clean up legacy mock store key if present from pre-integration visits
      window.localStorage.removeItem("nexusmart_store_v2");
    } catch {
      // Ignore storage access errors in private browsing / restricted environments
    }
    setHydrated(true);
  }, []);

  // Persist viewer-only preferences after hydration (zero cart/orders/tokens/PII)
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        VIEWER_PREFS_STORAGE_KEY,
        JSON.stringify({ wishlist, recentlyViewed })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [hydrated, wishlist, recentlyViewed]);

  const refreshCart = useCallback(async (): Promise<GwCart | null> => {
    setCartLoading(true);
    setCartError(null);
    try {
      const data = await api<{ cart: GwCart }>("/api/cart");
      const nextCart = data.cart ?? null;
      setCart(nextCart);
      setCartAuthenticated(true);
      return nextCart;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setCart(null);
        setCartAuthenticated(false);
        setCartError(null);
        return null;
      }
      if (err instanceof ApiError && err.status === 404) {
        // Buyer cart API only lives on published shop site hosts (404 on root/suspended hosts).
        setCart(null);
        setCartError(null);
        return null;
      }
      const message =
        err instanceof ApiError ? err.message : "Không thể tải giỏ hàng. Vui lòng thử lại.";
      setCartError(message);
      return null;
    } finally {
      setCartLoading(false);
    }
  }, []);

  // Sync real backend cart automatically on live shop site hosts whenever the session changes
  useEffect(() => {
    prunePendingCheckoutKeyForUser(sessionUser?.id ?? null);
    if (!sessionUser?.id) {
      setCart(null);
      setCartAuthenticated(false);
      setCartError(null);
      setCartLoading(false);
      setFlashSaleItemBySku({});
      setOptedOutFlashSkus({});
      clearStoredOptedOutFlashSkus();
      setSelectedVoucherId(null);
      return;
    }
    setOptedOutFlashSkus(readOptedOutFlashSkus(sessionUser.id));
    if (!isLiveSiteHostDocument()) {
      setCart(null);
      setCartLoading(false);
      setCartError(null);
      return;
    }
    void refreshCart();
  }, [sessionUser?.id, refreshCart]);

  const optOutFlashSaleSku = useCallback(
    (skuId: string) => {
      const clean = skuId.trim();
      if (!clean) return;
      setOptedOutFlashSkus((prev) => {
        if (prev[clean]) return prev;
        const next = { ...prev, [clean]: true };
        if (sessionUser?.id) saveOptedOutFlashSkus(sessionUser.id, next);
        return next;
      });
    },
    [sessionUser?.id]
  );

  const optOutFlashSaleSkus = useCallback(
    (skuIds: string[]) => {
      const cleaned = skuIds.map((id) => id.trim()).filter(Boolean);
      if (cleaned.length === 0) return;
      setOptedOutFlashSkus((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of cleaned) {
          if (!next[id]) {
            next[id] = true;
            changed = true;
          }
        }
        if (!changed) return prev;
        if (sessionUser?.id) saveOptedOutFlashSkus(sessionUser.id, next);
        return next;
      });
    },
    [sessionUser?.id]
  );

  const restoreFlashSaleSku = useCallback(
    (skuId: string) => {
      const clean = skuId.trim();
      if (!clean) return;
      setOptedOutFlashSkus((prev) => {
        if (!prev[clean]) return prev;
        const next = { ...prev };
        delete next[clean];
        if (sessionUser?.id) saveOptedOutFlashSkus(sessionUser.id, next);
        return next;
      });
    },
    [sessionUser?.id]
  );

  const clearOptedOutFlashSkus = useCallback(() => {
    setOptedOutFlashSkus({});
    clearStoredOptedOutFlashSkus();
  }, []);

  const cartItems = useMemo<GwCartItem[]>(
    () => (cart?.shop_groups ?? []).flatMap((g) => g.items ?? []),
    [cart]
  );

  const cartCount = useMemo<number>(() => {
    if (!cart) return 0;
    if (typeof cart.total_items === "number") return cart.total_items;
    return cartItems.reduce((sum, it) => sum + (it.unavailable ? 0 : it.quantity), 0);
  }, [cart, cartItems]);

  const addToCart = useCallback(
    async (input: AddToCartInput): Promise<CartMutationResult> => {
      const skuId = input.skuId.trim();
      if (!skuId) {
        const message = "Sản phẩm này hiện không thể thêm vào giỏ hàng.";
        showToast(message);
        return { ok: false, message };
      }
      const quantity = Math.max(1, Math.trunc(input.quantity ?? 1));
      const beforeCart = cartRef.current;
      try {
        const data = await api<{ cart: GwCart; clamped_to_stock?: boolean }>("/api/cart/items", {
          method: "POST",
          body: { sku_id: skuId, quantity },
        });
        const nextCart = data.cart ?? null;
        cartRef.current = nextCart;
        setCart(nextCart);
        setCartAuthenticated(true);
        setCartError(null);
        if (input.flashSaleItemId) {
          setFlashSaleItemBySku((prev) => ({
            ...prev,
            [skuId]: input.flashSaleItemId as string,
          }));
          restoreFlashSaleSku(skuId);
        }
        const label = input.productName
          ? input.size
            ? `${input.productName} (${input.size})`
            : input.productName
          : "sản phẩm";
        const outcome = resolveAddToCartOutcome({
          requestedQty: quantity,
          beforeCart,
          afterCart: nextCart,
          skuId,
          clampedToStock: Boolean(data.clamped_to_stock),
          label,
        });
        if (
          shouldShowAddToCartSuccessToast({
            silentSuccessToast: input.silentSuccessToast,
            addedQuantity: outcome.addedQuantity,
          })
        ) {
          showToast(outcome.message);
        }
        return {
          ok: true,
          clampedToStock: Boolean(data.clamped_to_stock),
          addedQuantity: outcome.addedQuantity,
          cartQuantity: outcome.cartQuantity,
          message: outcome.message,
          cart: nextCart,
        };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCart(null);
          setCartAuthenticated(false);
          const message = "Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng.";
          showToast(message);
          return { ok: false, unauthenticated: true, message };
        }
        const message =
          err instanceof ApiError
            ? err.message
            : "Không thể thêm sản phẩm vào giỏ hàng. Vui lòng thử lại.";
        showToast(message);
        return { ok: false, message };
      }
    },
    [restoreFlashSaleSku, showToast]
  );

  const updateCartItemQty = useCallback(
    async (skuId: string, quantity: number): Promise<CartMutationResult> => {
      const cleanSkuId = skuId.trim();
      const nextQty = Math.max(0, Math.trunc(quantity));
      try {
        const data = await api<{ cart: GwCart; clamped_to_stock?: boolean }>(
          `/api/cart/items/${encodeURIComponent(cleanSkuId)}`,
          {
            method: "PATCH",
            body: { quantity: nextQty },
          }
        );
        setCart(data.cart ?? null);
        setCartAuthenticated(true);
        if (nextQty === 0) {
          setFlashSaleItemBySku((prev) => {
            if (!(cleanSkuId in prev)) return prev;
            const copy = { ...prev };
            delete copy[cleanSkuId];
            return copy;
          });
          restoreFlashSaleSku(cleanSkuId);
        }
        if (data.clamped_to_stock) {
          showToast("Đã điều chỉnh số lượng theo tồn kho hiện tại.");
        }
        return {
          ok: true,
          clampedToStock: Boolean(data.clamped_to_stock),
          cart: data.cart ?? null,
        };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCart(null);
          setCartAuthenticated(false);
          const message = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
          showToast(message);
          return { ok: false, unauthenticated: true, message };
        }
        const message =
          err instanceof ApiError ? err.message : "Không thể cập nhật số lượng. Vui lòng thử lại.";
        showToast(message);
        return { ok: false, message };
      }
    },
    [restoreFlashSaleSku, showToast]
  );

  const removeCartItem = useCallback(
    async (skuId: string): Promise<CartMutationResult> => {
      const cleanSkuId = skuId.trim();
      try {
        const data = await api<{ cart: GwCart }>(
          `/api/cart/items/${encodeURIComponent(cleanSkuId)}`,
          { method: "DELETE" }
        );
        setCart(data.cart ?? null);
        setCartAuthenticated(true);
        setFlashSaleItemBySku((prev) => {
          if (!(cleanSkuId in prev)) return prev;
          const copy = { ...prev };
          delete copy[cleanSkuId];
          return copy;
        });
        restoreFlashSaleSku(cleanSkuId);
        return { ok: true, cart: data.cart ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCart(null);
          setCartAuthenticated(false);
          const message = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
          showToast(message);
          return { ok: false, unauthenticated: true, message };
        }
        const message =
          err instanceof ApiError
            ? err.message
            : "Không thể xóa sản phẩm khỏi giỏ hàng. Vui lòng thử lại.";
        showToast(message);
        return { ok: false, message };
      }
    },
    [restoreFlashSaleSku, showToast]
  );

  const setCartSelection = useCallback(
    async (skuIds: string[], selected: boolean): Promise<CartMutationResult> => {
      const cleanSkuIds = skuIds.map((id) => id.trim()).filter(Boolean);
      const seq = ++selectionSeqRef.current;
      if (selectionInFlightRef.current === 0) {
        selectionBaselineRef.current = cartRef.current;
      }
      selectionInFlightRef.current += 1;

      const optimisticCart = applyOptimisticCartSelection(cartRef.current, cleanSkuIds, selected);
      cartRef.current = optimisticCart;
      setCart(optimisticCart);

      try {
        const data = await api<{ cart: GwCart }>("/api/cart/selection", {
          method: "PATCH",
          body: { sku_ids: cleanSkuIds, selected },
        });
        selectionInFlightRef.current = Math.max(0, selectionInFlightRef.current - 1);
        const nextCart = data.cart ?? null;
        if (seq === selectionSeqRef.current) {
          cartRef.current = nextCart;
          setCart(nextCart);
          selectionBaselineRef.current = null;
        } else {
          selectionBaselineRef.current = nextCart;
        }
        setCartAuthenticated(true);
        return { ok: true, cart: nextCart };
      } catch (err) {
        selectionInFlightRef.current = Math.max(0, selectionInFlightRef.current - 1);
        if (err instanceof ApiError && err.status === 401) {
          selectionBaselineRef.current = null;
          cartRef.current = null;
          setCart(null);
          setCartAuthenticated(false);
          const message = "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
          showToast(message);
          return { ok: false, unauthenticated: true, message };
        }
        if (seq === selectionSeqRef.current) {
          const rollbackCart = selectionBaselineRef.current;
          cartRef.current = rollbackCart;
          setCart(rollbackCart);
          selectionBaselineRef.current = null;
        }
        const message =
          err instanceof ApiError
            ? err.message
            : "Không thể cập nhật sản phẩm đã chọn. Vui lòng thử lại.";
        showToast(message);
        return { ok: false, message };
      }
    },
    [showToast]
  );

  const resetVoucherSelection = useCallback(() => {
    setSelectedVoucherId(null);
  }, []);

  const clearCart = useCallback(
    async (skuIds?: string[]): Promise<boolean> => {
      try {
        const data = await api<{ ok: boolean; cart?: GwCart }>("/api/cart", {
          method: "DELETE",
          body: skuIds && skuIds.length > 0 ? { sku_ids: skuIds } : undefined,
        });
        setCart(data.cart ?? null);
        if (!skuIds || skuIds.length === 0) {
          setFlashSaleItemBySku({});
          clearOptedOutFlashSkus();
          resetVoucherSelection();
        } else {
          for (const id of skuIds) {
            restoreFlashSaleSku(id);
          }
        }
        return true;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCart(null);
          setCartAuthenticated(false);
        }
        const message =
          err instanceof ApiError ? err.message : "Không thể xóa giỏ hàng. Vui lòng thử lại.";
        showToast(message);
        return false;
      }
    },
    [clearOptedOutFlashSkus, resetVoucherSelection, restoreFlashSaleSku, showToast]
  );

  const setSelectedVoucher = useCallback((idOrCode: string | null) => {
    setSelectedVoucherId(idOrCode ? idOrCode.trim() : null);
  }, []);

  const saveVoucher = useCallback(
    async (idOrCode: string): Promise<SaveVoucherResult> => {
      const clean = idOrCode.trim();
      if (!clean) return { ok: false, message: "Mã giảm giá không hợp lệ." };
      try {
        const data = await api<{ saved: boolean; voucher?: { code?: string } }>(
          `/api/vouchers/${encodeURIComponent(clean)}/save`,
          { method: "POST", body: {} }
        );
        const label = data.voucher?.code || clean;
        const message = `Đã lưu mã ${label} vào tài khoản của bạn.`;
        showToast(message);
        return { ok: true, message };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const message = "Vui lòng đăng nhập để lưu mã giảm giá.";
          showToast(message);
          return { ok: false, unauthenticated: true, message };
        }
        const message =
          err instanceof ApiError ? err.message : "Không thể lưu mã giảm giá. Vui lòng thử lại.";
        showToast(message);
        return { ok: false, message };
      }
    },
    [showToast]
  );

  // Viewer-only preference actions
  const toggleWishlist = useCallback(
    (productId: string, skuCode?: string): boolean => {
      const next = toggleWishlistEntries(wishlist, productId, skuCode);
      setWishlist(next.entries);
      showToast(
        next.added
          ? "Đã thêm sản phẩm vào danh sách yêu thích."
          : "Đã xóa sản phẩm khỏi danh sách yêu thích."
      );
      return next.added;
    },
    [wishlist, showToast]
  );

  const isWishlisted = useCallback(
    (productId: string, skuCode?: string): boolean =>
      isProductWishlisted(wishlist, productId, skuCode),
    [wishlist]
  );

  const recordProductView = useCallback((productId: string) => {
    setRecentlyViewed((prev) => {
      if (prev[0] === productId) return prev;
      return [productId, ...prev.filter((id) => id !== productId)].slice(0, 12);
    });
  }, []);

  const clearRecentlyViewed = useCallback(() => {
    setRecentlyViewed([]);
  }, []);

  const value = useMemo<StoreContextValue>(
    () => ({
      cart,
      cartItems,
      cartCount,
      cartLoading,
      cartAuthenticated,
      cartError,
      refreshCart,
      addToCart,
      updateCartItemQty,
      removeCartItem,
      setCartSelection,
      clearCart,
      selectedVoucherId,
      flashSaleItemBySku,
      optedOutFlashSkus,
      optOutFlashSaleSku,
      optOutFlashSaleSkus,
      restoreFlashSaleSku,
      clearOptedOutFlashSkus,
      setSelectedVoucher,
      saveVoucher,
      resetVoucherSelection,
      wishlist,
      toggleWishlist,
      isWishlisted,
      recentlyViewed,
      recordProductView,
      clearRecentlyViewed,
      toastMessage,
      showToast,
      dismissToast,
    }),
    [
      cart,
      cartItems,
      cartCount,
      cartLoading,
      cartAuthenticated,
      cartError,
      refreshCart,
      addToCart,
      updateCartItemQty,
      removeCartItem,
      setCartSelection,
      clearCart,
      selectedVoucherId,
      flashSaleItemBySku,
      optedOutFlashSkus,
      optOutFlashSaleSku,
      optOutFlashSaleSkus,
      restoreFlashSaleSku,
      clearOptedOutFlashSkus,
      setSelectedVoucher,
      saveVoucher,
      resetVoucherSelection,
      wishlist,
      toggleWishlist,
      isWishlisted,
      recentlyViewed,
      recordProductView,
      clearRecentlyViewed,
      toastMessage,
      showToast,
      dismissToast,
    ]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error("useStore phải được gọi bên trong StoreProvider.");
  }
  return ctx;
}
