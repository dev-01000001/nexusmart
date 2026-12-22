"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Heart, MessageCircle, Minus, Plus, ShoppingBag, Star, Zap } from "lucide-react";
import type { FlashSaleItem } from "@/data/flash-sale";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import type {
  GatewayActiveShopDiscount,
  GatewayCarrierQuote,
  GatewayProductReviewsResponse,
  GatewayProvince,
  GatewayWard,
} from "@/lib/gateway-types";
import { Money } from "@/components/app/Money";
import { useSession } from "@/components/SessionProvider";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useStore } from "@/context/StoreContext";
import { api } from "@/lib/api";
import { getFlashSaleSkuDetail, type SiteFlashSaleItem } from "@/lib/catalog-map";
import {
  formatCarrierLabel,
  formatDateVi,
  formatDiscountPercent,
  formatInt,
  formatRatingFromX100,
  formatVnd,
} from "@/lib/format";
import { buildDynamicOptionGroups, formatVariantLabel, getSkuOptionMap } from "@/lib/formatVariant";
import type { SitePublicShopDTO } from "@/lib/site/types";
import { cn } from "@/lib/utils";
import { dispatchOpenSiteChat } from "@/features/chat/chatEvents";
import { formatServiceLabel } from "@/features/commerce/cartEnrich";
import {
  computeFullCartSummary,
  executeBuyNowCartMutation,
  selectOnlyBuyNowSku,
} from "@/features/commerce/cartSelection";
import {
  buildFlashSaleUserRemainingMap,
  getPdpSkuKey,
  isOptionValueOnFlashSale,
  listActivePdpFlashOptions,
  resolveInitialPdpSku,
  resolvePdpSkuPromotion,
  resolveSelectedPdpSku,
} from "@/features/product/pdpFlashHelpers";
import { parseSafeReviewImageUrl } from "@/features/product/reviewHelpers";
import {
  resolveMissingPdpOptionPrompt,
  resolvePdpOptionGroupSelection,
  resolvePdpStockMetricDisplay,
  selectPdpOptionValue,
  type PdpClearedOptionNotice,
} from "./pdpOptionHelpers";
import {
  buildPdpPurchaseIntentLoginHref,
  hasPdpPurchaseIntentParam,
  parsePdpPurchaseIntent,
  stripPdpPurchaseIntentFromUrl,
} from "./pdpPurchaseIntent";
import {
  NEW_USER_VOUCHER_BADGE_LABEL,
  buildPdpVoucherLoginHref,
  extractExhaustedVoucherKeys,
  extractNewUserOnlyVoucherKeys,
  extractSavedVoucherKeys,
  getPdpVoucherKey,
  isNewUserOnlyVoucher,
  resolvePdpVoucherButtonState,
} from "./pdpVoucherHelpers";
import { cartLineGiftOffer, type GwGiftProgram } from "@/features/commerce/gifts";
import { PdpGiftOffer } from "./PdpGiftOffer";
import { useSitePathname } from "./SiteChrome";
import type { ShopVacationState } from "./shopTrustSignals";
import { SiteProductCard } from "./SiteProductCard";
import type { PdpPageConfig, SiteCardStyle, SiteTemplateConfig } from "./templateTypes";
import { sanitizeSafeImageUrl } from "./safeImageUrl";

const SiteRenderer = dynamic(() => import("./SiteRenderer").then((mod) => mod.SiteRenderer));

const CartConfirmSheet = dynamic(
  () => import("./catalog/CartConfirmSheet").then((mod) => mod.CartConfirmSheet),
  { ssr: false }
);

const PdpShippingSelects = dynamic(
  () => import("./catalog/PdpShippingSelects").then((mod) => mod.PdpShippingSelects),
  { ssr: false }
);

const ProductReviewSummary = dynamic(
  () => import("@/features/assistant/ProductReviewSummary").then((mod) => mod.ProductReviewSummary),
  { ssr: false }
);

export interface SitePdpViewProps {
  brandName: string;
  product: Product;
  skuAttributesById?: Record<string, Record<string, string>>;
  shopVouchers: Voucher[];
  relatedProducts: Product[];
  categories?: CategoryInfo[];
  liveFlashItem?: FlashSaleItem | SiteFlashSaleItem | null;
  initialReviews?: GatewayProductReviewsResponse | null;
  activeShopDiscountBySkuId?: Record<string, GatewayActiveShopDiscount>;
  giftPrograms?: GwGiftProgram[];
  provinces?: GatewayProvince[];
  pageConfig?: PdpPageConfig;
  templateConfig?: SiteTemplateConfig;
  shop?: SitePublicShopDTO;
  shopVacation?: ShopVacationState | null;
  previewMode?: boolean;
  /** Optional SKU id or code from `?sku=` query param to pre-select on PDP load. */
  initialSkuId?: string;
  /** Optional color code/label from `?color=` query param to pre-select on PDP load. */
  initialColor?: string;
  /** Optional size label from `?size=` query param to pre-select on PDP load. */
  initialSize?: string;
}

export function SitePdpView({
  brandName,
  product,
  skuAttributesById,
  shopVouchers,
  relatedProducts,
  categories = [],
  liveFlashItem = null,
  initialReviews = null,
  activeShopDiscountBySkuId = {},
  giftPrograms = [],
  provinces = [],
  pageConfig,
  templateConfig,
  shop,
  shopVacation = null,
  previewMode = false,
  initialSkuId,
  initialColor,
  initialSize,
}: SitePdpViewProps) {
  const router = useRouter();
  const pathname = useSitePathname();
  const { isAuthenticated, loading: sessionLoading } = useSession();
  const {
    cart,
    cartLoading,
    refreshCart,
    addToCart,
    updateCartItemQty,
    setCartSelection,
    restoreFlashSaleSku,
    recordProductView,
    toggleWishlist,
    isWishlisted,
    saveVoucher,
    showToast,
  } = useStore();
  const wishlisted = isWishlisted(product.id);
  const [savedVoucherKeys, setSavedVoucherKeys] = useState<Set<string>>(() =>
    extractSavedVoucherKeys(shopVouchers)
  );
  const [exhaustedVoucherKeys, setExhaustedVoucherKeys] = useState<Set<string>>(() =>
    extractExhaustedVoucherKeys(shopVouchers)
  );
  const [newUserOnlyVoucherKeys, setNewUserOnlyVoucherKeys] = useState<Set<string>>(() =>
    extractNewUserOnlyVoucherKeys(shopVouchers)
  );
  const [savingVoucherKey, setSavingVoucherKey] = useState<string | null>(null);
  const [flashUserRemainingById, setFlashUserRemainingById] = useState<Record<string, number>>({});

  const layout = pageConfig?.layout ?? templateConfig?.pages.pdp.layout ?? "classic-split";
  const galleryStyle =
    pageConfig?.gallery_style ??
    templateConfig?.pages.pdp.gallery_style ??
    (layout === "editorial-tall" ? "stacked" : "thumbnails");
  const showVouchers = pageConfig?.show_vouchers ?? templateConfig?.pages.pdp.show_vouchers ?? true;
  const showSkuTable =
    pageConfig?.show_sku_table ??
    templateConfig?.pages.pdp.show_sku_table ??
    layout === "sku-order-matrix";
  const showStoryBand =
    pageConfig?.show_story_band ?? templateConfig?.pages.pdp.show_story_band ?? true;
  const showRelated = pageConfig?.show_related ?? templateConfig?.pages.pdp.show_related ?? true;
  const showChatAction = !previewMode && templateConfig?.layout.slots?.chat !== false;
  const extraSections = pageConfig?.sections ?? templateConfig?.pages.pdp.sections ?? [];
  const cardStyle: SiteCardStyle = templateConfig?.layout.card_style ?? "minimal";

  useEffect(() => {
    if (!previewMode) {
      recordProductView(product.id);
    }
  }, [product.id, previewMode, recordProductView]);

  const gallery = useMemo(() => {
    const raw = [
      product.onModelImage,
      product.image,
      ...(product.gallery ?? []),
      ...product.colors.map((c) => c.image),
    ]
      .map((u) => sanitizeSafeImageUrl(u))
      .filter(Boolean);
    const unique = Array.from(new Set(raw));
    return unique.length > 0 ? unique : ["/banners/fabric-closeup.jpg"];
  }, [product]);

  const colorNameMap = useMemo(
    () => new Map(product.colors.map((c) => [c.code, c])),
    [product.colors]
  );

  const skuMetaList = useMemo(() => {
    return product.skus.map((sku) => {
      const color = colorNameMap.get(sku.colorCode);
      const hasById =
        Boolean(sku.skuId) &&
        Boolean(skuAttributesById) &&
        Object.prototype.hasOwnProperty.call(skuAttributesById, sku.skuId as string);
      const hasByCode =
        !hasById &&
        Boolean(sku.skuCode) &&
        Boolean(skuAttributesById) &&
        Object.prototype.hasOwnProperty.call(skuAttributesById, sku.skuCode);

      let attributes: Record<string, string>;
      if ((hasById || hasByCode) && skuAttributesById) {
        const raw = skuAttributesById[hasById ? (sku.skuId as string) : sku.skuCode] ?? {};
        const hasColorKey = Object.keys(raw).some((k) => {
          const kl = k.trim().toLowerCase();
          return kl === "color" || kl === "color_name";
        });
        const hasColorHex = Object.keys(raw).some((k) => k.trim().toLowerCase() === "color_hex");
        attributes =
          hasColorKey && !hasColorHex && color?.hex ? { ...raw, color_hex: color.hex } : raw;
      } else {
        attributes = {};
        if (color && color.code !== "mac-dinh" && color.name !== "Mặc định") {
          attributes.color = color.name;
          if (color.hex) attributes.color_hex = color.hex;
        }
        const skuSize = String(sku.size ?? "").trim();
        if (skuSize && skuSize !== "Mặc định" && !/^default$/i.test(skuSize)) {
          attributes.size = skuSize;
        }
      }
      const image = sanitizeSafeImageUrl(color?.image);
      return {
        sku,
        attributes,
        optionMap: getSkuOptionMap(attributes),
        image,
        label: formatVariantLabel({
          attributes,
          fallback: product.skus.length > 1 ? sku.skuCode || "Mặc định" : "Mặc định",
        }),
      };
    });
  }, [product.skus, colorNameMap, skuAttributesById]);

  const optionGroups = useMemo(() => buildDynamicOptionGroups(skuMetaList), [skuMetaList]);

  const defaultSkuMeta = useMemo(
    () => skuMetaList.find((m) => m.sku.stock > 0) ?? skuMetaList[0],
    [skuMetaList]
  );

  const initialSkuMeta = useMemo(
    () =>
      resolveInitialPdpSku({
        skuMetaList,
        initialSkuId,
        initialColor,
        initialSize,
      }),
    [skuMetaList, initialSkuId, initialColor, initialSize]
  );

  const initialImageForSku =
    initialSkuMeta &&
    defaultSkuMeta &&
    initialSkuMeta.sku.colorCode !== defaultSkuMeta.sku.colorCode &&
    initialSkuMeta.image
      ? initialSkuMeta.image
      : gallery[0];

  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>(
    () => initialSkuMeta?.optionMap ?? {}
  );
  const [selectedSkuKey, setSelectedSkuKey] = useState<string>(() =>
    getPdpSkuKey(initialSkuMeta?.sku)
  );
  const [optionNotice, setOptionNotice] = useState<PdpClearedOptionNotice | null>(null);
  const [activeImage, setActiveImage] = useState<string>(initialImageForSku);
  const [qty, setQty] = useState<number>(1);
  const [busyAction, setBusyAction] = useState<"add" | "buy" | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const [drawerSummary, setDrawerSummary] = useState<{
    variantLabel: string;
    addedSubtotalVnd: number;
    cartItemCount: number;
    imageSrc: string;
    giftOffer: ReturnType<typeof cartLineGiftOffer>;
    notice: string | null;
  } | null>(null);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [intentReady, setIntentReady] = useState(false);
  const handledIntentKeyRef = useRef<string | null>(null);
  const skipNextNavResetRef = useRef<string | null>(null);
  const actionInFlightRef = useRef(false);

  const navSelectionKey = `${product.id}|${initialSkuId ?? ""}|${initialColor ?? ""}|${initialSize ?? ""}`;
  const prevNavSelectionKeyRef = useRef(navSelectionKey);
  useEffect(() => {
    if (prevNavSelectionKeyRef.current === navSelectionKey) return;
    prevNavSelectionKeyRef.current = navSelectionKey;
    if (
      skipNextNavResetRef.current === product.id &&
      !initialSkuId &&
      !initialColor &&
      !initialSize
    ) {
      skipNextNavResetRef.current = null;
      return;
    }
    skipNextNavResetRef.current = null;
    setSelectedSkuKey(getPdpSkuKey(initialSkuMeta?.sku));
    setSelectedOptions(initialSkuMeta?.optionMap ?? {});
    setOptionNotice(null);
    setActiveImage(initialImageForSku);
    setQty(1);
    setDrawerSummary(null);
    setAddedNotice(null);
  }, [
    navSelectionKey,
    product.id,
    initialSkuId,
    initialColor,
    initialSize,
    initialSkuMeta,
    initialImageForSku,
  ]);

  const activeFlashOptions = useMemo(
    () => listActivePdpFlashOptions(skuMetaList, liveFlashItem, flashUserRemainingById),
    [skuMetaList, liveFlashItem, flashUserRemainingById]
  );

  const selectedSkuMeta = useMemo(
    () =>
      resolveSelectedPdpSku({
        skuMetaList,
        optionGroups,
        selectedOptions,
        selectedSkuKey,
        defaultSkuMeta,
      }),
    [skuMetaList, optionGroups, selectedOptions, selectedSkuKey, defaultSkuMeta]
  );

  const selectedSku = selectedSkuMeta?.sku;
  const effectiveSelectedOptions = selectedSkuMeta?.optionMap ?? selectedOptions;
  const missingOptionPrompt = useMemo(
    () =>
      selectedSkuMeta
        ? null
        : resolveMissingPdpOptionPrompt({
            optionGroups,
            skuMetaList,
            selectedOptions: effectiveSelectedOptions,
          }),
    [selectedSkuMeta, optionGroups, skuMetaList, effectiveSelectedOptions]
  );
  const isIncompleteSelection = !selectedSkuMeta && Boolean(missingOptionPrompt);
  const stockMetricText = resolvePdpStockMetricDisplay(selectedSku);

  const resolvePromoForSku = useCallback(
    (meta: (typeof skuMetaList)[number] | undefined) => {
      const id = meta?.sku.skuId || "";
      const stock = Math.max(0, meta?.sku.stock ?? 0);
      const price = meta?.sku.price ?? product.price;
      const flashDetail = getFlashSaleSkuDetail(liveFlashItem, id);
      const shopDiscount = id ? (activeShopDiscountBySkuId[id] ?? null) : null;
      return resolvePdpSkuPromotion({
        regularPriceVnd: price,
        skuStock: stock,
        flashDetail,
        activeShopDiscount: shopDiscount,
        userRemainingByItemId: flashUserRemainingById,
      });
    },
    [product.price, liveFlashItem, activeShopDiscountBySkuId, flashUserRemainingById]
  );

  const maxStock = Math.max(0, selectedSku?.stock ?? 0);
  const clampedQty = maxStock > 0 ? Math.min(qty, maxStock) : 1;
  const skuId = selectedSku?.skuId || "";
  const {
    flashQuota: pdpFlashQuota,
    promo: effectivePromo,
    flashLimitExhausted: pdpFlashLimitExhausted,
  } = resolvePromoForSku(selectedSkuMeta);
  const flashSaleItemId =
    effectivePromo.kind === "flash" ? effectivePromo.flashSaleItemId : undefined;
  const displayPrice = effectivePromo.effectiveUnitPriceVnd;
  const comparePrice =
    effectivePromo.kind !== "none" ? effectivePromo.originalUnitPriceVnd : product.originalPrice;
  const hasDiscount = typeof comparePrice === "number" && comparePrice > displayPrice;

  // Shipping fee estimator state (guest-friendly via POST /api/checkout/shipping-quote)
  const [shipProvinceCode, setShipProvinceCode] = useState<string>("");
  const [shipWards, setShipWards] = useState<GatewayWard[]>([]);
  const [shipWardCode, setShipWardCode] = useState<string>("");
  const [loadingShipWards, setLoadingShipWards] = useState<boolean>(false);
  const [shipQuotes, setShipQuotes] = useState<GatewayCarrierQuote[]>([]);
  const [shipIsEstimated, setShipIsEstimated] = useState<boolean>(false);
  const [loadingShipQuote, setLoadingShipQuote] = useState<boolean>(false);
  const [shipQuoteError, setShipQuoteError] = useState<string | null>(null);
  const [shippingOpened, setShippingOpened] = useState<boolean>(false);

  // Real buyer reviews state (GET /api/products/[id]/reviews)
  const backendProductId = product.backendId || product.id;
  const [reviewsData, setReviewsData] = useState<GatewayProductReviewsResponse | null>(
    initialReviews
  );
  const [reviewStarFilter, setReviewStarFilter] = useState<number>(0);
  const [reviewPage, setReviewPage] = useState<number>(1);
  const [loadingReviews, setLoadingReviews] = useState<boolean>(false);

  const [openAccordions, setOpenAccordions] = useState<string[]>(() => {
    const initial: string[] = [];
    if (layout !== "one-page-drawer") initial.push("specs");
    if ((initialReviews?.review_count ?? 0) > 0) initial.push("reviews");
    return initial;
  });

  useEffect(() => {
    if (previewMode || !shipProvinceCode) {
      setShipWards([]);
      setShipWardCode("");
      setShipQuotes([]);
      return;
    }
    let active = true;
    setLoadingShipWards(true);
    setShipWardCode("");
    setShipQuotes([]);
    setShipQuoteError(null);
    api<{ wards?: GatewayWard[] }>(
      `/api/checkout/locations?province_code=${encodeURIComponent(shipProvinceCode)}`,
      { retryOn401: false }
    )
      .then((res) => {
        if (active) setShipWards(res.wards ?? []);
      })
      .catch(() => {
        if (active) setShipWards([]);
      })
      .finally(() => {
        if (active) setLoadingShipWards(false);
      });
    return () => {
      active = false;
    };
  }, [previewMode, shipProvinceCode]);

  useEffect(() => {
    if (previewMode || !shipProvinceCode || !shipWardCode || !skuId) {
      setShipQuotes([]);
      return;
    }
    let active = true;
    setLoadingShipQuote(true);
    setShipQuoteError(null);
    api<{ quotes?: GatewayCarrierQuote[]; is_estimated?: boolean }>(
      "/api/checkout/shipping-quote",
      {
        method: "POST",
        body: {
          to_province_code: shipProvinceCode,
          to_ward_code: shipWardCode,
          items: [{ sku_id: skuId, quantity: clampedQty }],
          payment_method: "VIETQR",
        },
        retryOn401: isAuthenticated,
      }
    )
      .then((res) => {
        if (!active) return;
        setShipQuotes(res.quotes ?? []);
        setShipIsEstimated(Boolean(res.is_estimated));
      })
      .catch(() => {
        if (!active) return;
        setShipQuotes([]);
        setShipQuoteError(
          "Không thể ước tính phí vận chuyển cho khu vực này. Vui lòng thử lại sau."
        );
      })
      .finally(() => {
        if (active) setLoadingShipQuote(false);
      });
    return () => {
      active = false;
    };
  }, [previewMode, shipProvinceCode, shipWardCode, skuId, clampedQty, isAuthenticated]);

  const fetchReviewsPage = useCallback(
    async (page: number, rating: number) => {
      if (previewMode || !backendProductId) return;
      setLoadingReviews(true);
      try {
        const qs = new URLSearchParams({ page: String(page), page_size: "5" });
        if (rating >= 1 && rating <= 5) qs.set("rating", String(rating));
        const res = await api<GatewayProductReviewsResponse>(
          `/api/products/${encodeURIComponent(backendProductId)}/reviews?${qs.toString()}`,
          { retryOn401: false }
        );
        setReviewsData(res);
      } catch {
        // Keep current reviews snapshot on transient error
      } finally {
        setLoadingReviews(false);
      }
    },
    [backendProductId, previewMode]
  );

  const validShopVouchers = useMemo(
    () => shopVouchers.filter((v) => v.scope === "shop"),
    [shopVouchers]
  );

  // Hydrate per-buyer saved/exhausted state when authenticated (SSR vouchers are public/cached).
  useEffect(() => {
    if (previewMode || validShopVouchers.length === 0) return;
    if (!isAuthenticated) {
      setSavedVoucherKeys(extractSavedVoucherKeys(shopVouchers));
      setExhaustedVoucherKeys(extractExhaustedVoucherKeys(shopVouchers));
      setNewUserOnlyVoucherKeys(extractNewUserOnlyVoucherKeys(shopVouchers));
      return;
    }
    let cancelled = false;
    api<{
      vouchers?: Array<{
        id?: string;
        code: string;
        saved?: boolean;
        remaining_quota?: number;
        new_user_only?: boolean;
      }>;
    }>("/api/vouchers", { retryOn401: false })
      .then((res) => {
        if (cancelled || !Array.isArray(res.vouchers)) return;
        const hydratedSaved = extractSavedVoucherKeys(res.vouchers);
        const hydratedExhausted = extractExhaustedVoucherKeys(res.vouchers);
        const hydratedNewUser = extractNewUserOnlyVoucherKeys(res.vouchers);
        setSavedVoucherKeys((prev) => new Set([...prev, ...hydratedSaved]));
        setExhaustedVoucherKeys(hydratedExhausted);
        setNewUserOnlyVoucherKeys((prev) => new Set([...prev, ...hydratedNewUser]));
      })
      .catch(() => {
        // Keep initial SSR voucher state on transient error
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, previewMode, shopVouchers, validShopVouchers.length]);

  // Hydrate per-buyer Flash Sale remaining limit when authenticated (SSR PDP has no buyer JWT).
  useEffect(() => {
    if (previewMode || !liveFlashItem) return;
    if (!isAuthenticated) {
      setFlashUserRemainingById({});
      return;
    }
    let cancelled = false;
    api<{
      items?: Array<{
        id?: string;
        user_used_count?: number;
        user_remaining?: number;
      }>;
    }>("/api/checkout/flash-sales/usage", { retryOn401: false })
      .then((res) => {
        if (cancelled || !Array.isArray(res.items)) return;
        setFlashUserRemainingById(buildFlashSaleUserRemainingMap(res.items));
      })
      .catch(() => {
        // Keep initial SSR Flash Sale display on transient error
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, previewMode, liveFlashItem]);

  const handleSavePdpVoucher = async (voucher: Voucher) => {
    if (previewMode) return;
    if (!isAuthenticated) {
      showToast("Vui lòng đăng nhập để lưu mã giảm giá.");
      router.push(buildPdpVoucherLoginHref(pathname));
      return;
    }
    const targetId = (voucher.id || voucher.code).trim();
    if (!targetId || savingVoucherKey) return;
    const key = getPdpVoucherKey(voucher);
    setSavingVoucherKey(key);
    try {
      const res = await saveVoucher(targetId);
      if (res.unauthenticated) {
        router.push(buildPdpVoucherLoginHref(pathname));
        return;
      }
      if (res.ok) {
        setSavedVoucherKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          if (voucher.id?.trim()) next.add(voucher.id.trim());
          if (voucher.code.trim()) next.add(voucher.code.trim().toUpperCase());
          return next;
        });
      }
    } finally {
      setSavingVoucherKey(null);
    }
  };

  const selectSkuMeta = (
    meta: (typeof skuMetaList)[number],
    opts?: { onlyOnColorChange?: boolean; fallbackImage?: string }
  ) => {
    setSelectedSkuKey(getPdpSkuKey(meta.sku));
    setSelectedOptions(meta.optionMap);
    setOptionNotice(null);
    const nextImg = sanitizeSafeImageUrl(meta.image || opts?.fallbackImage);
    if (nextImg && (!opts?.onlyOnColorChange || meta.sku.colorCode !== selectedSku?.colorCode)) {
      setActiveImage(nextImg);
    }
    setQty(1);
    setDrawerSummary(null);
    setAddedNotice(null);
  };

  const handleSelectOption = (groupKey: string, value: string, valueImage?: string) => {
    const next = selectPdpOptionValue({
      groupKey,
      value,
      valueImage,
      optionGroups,
      skuMetaList,
      currentOptions: effectiveSelectedOptions,
    });
    if (next.selectedSkuMeta) {
      selectSkuMeta(next.selectedSkuMeta, { fallbackImage: next.image || valueImage });
      return;
    }
    setSelectedSkuKey("");
    setSelectedOptions(next.selectedOptions);
    setOptionNotice(next.notice);
    const nextImg = sanitizeSafeImageUrl(next.image || valueImage);
    if (nextImg) {
      setActiveImage(nextImg);
    }
    setQty(1);
    setDrawerSummary(null);
    setAddedNotice(null);
  };

  const selectedVariantLabel = useMemo(
    () =>
      selectedSkuMeta
        ? formatVariantLabel({
            attributes: selectedSkuMeta.attributes,
            fallback: skuMetaList.length > 1 ? selectedSkuMeta.sku.skuCode : "",
          })
        : "",
    [selectedSkuMeta, skuMetaList.length]
  );

  const isShopOnVacation = Boolean(shopVacation?.isOnVacation);

  interface CartActionTarget {
    skuId: string;
    maxStock: number;
    qty: number;
    displayPrice: number;
    flashSaleItemId?: string;
    variantLabel: string;
    imageSrc: string;
  }

  const redirectToLoginForIntent = (mode: "add" | "buy", target: CartActionTarget) => {
    router.push(
      buildPdpPurchaseIntentLoginHref({
        pathname,
        intent: mode,
        skuId: target.skuId,
        qty: target.qty,
      })
    );
  };

  const handleCartAction = async (mode: "add" | "buy", override?: CartActionTarget) => {
    if (isShopOnVacation) {
      showToast(shopVacation?.message || "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.");
      return;
    }
    if (previewMode) {
      setAddedNotice(
        mode === "buy"
          ? "Xem trước: nút Mua ngay sẽ đưa tới thanh toán khi xuất bản."
          : "Xem trước: sản phẩm sẽ được thêm vào giỏ hàng khi xuất bản."
      );
      return;
    }
    const target: CartActionTarget = override ?? {
      skuId,
      maxStock,
      qty: clampedQty,
      displayPrice,
      flashSaleItemId,
      variantLabel: selectedVariantLabel,
      imageSrc: activeImage,
    };
    if (!target.skuId || target.maxStock <= 0 || busyAction || actionInFlightRef.current) return;
    if (!isAuthenticated) {
      showToast("Đăng nhập để mua, món bạn chọn sẽ được giữ.");
      redirectToLoginForIntent(mode, target);
      return;
    }

    actionInFlightRef.current = true;
    setBusyAction(mode);
    setAddedNotice(null);
    try {
      const addTargetToCart = (quantity: number, silentSuccessToast: boolean) =>
        addToCart({
          skuId: target.skuId,
          quantity,
          flashSaleItemId: target.flashSaleItemId,
          productName: product.shortName || product.name,
          size: target.variantLabel || undefined,
          silentSuccessToast,
        });

      const latestCart = mode === "buy" ? ((await refreshCart()) ?? cart) : cart;
      const res =
        mode === "buy"
          ? await executeBuyNowCartMutation({
              cart: latestCart,
              skuId: target.skuId,
              quantity: target.qty,
              flashSaleItemId: target.flashSaleItemId,
              addToCart: (q) => addTargetToCart(q, true),
              updateCartItemQty,
              restoreFlashSaleSku,
            })
          : await addTargetToCart(target.qty, true);
      if (res.unauthenticated) {
        redirectToLoginForIntent(mode, target);
        return;
      }
      if (res.ok) {
        if (mode === "buy") {
          const selRes = await selectOnlyBuyNowSku(
            res.cart ?? latestCart,
            target.skuId,
            setCartSelection
          );
          if (selRes.unauthenticated) {
            redirectToLoginForIntent("buy", target);
            return;
          }
          if (!selRes.ok) {
            const errMsg =
              selRes.message || "Không thể cập nhật giỏ hàng để mua ngay. Vui lòng thử lại.";
            if (!selRes.notified) {
              showToast(errMsg);
            }
            setAddedNotice(errMsg);
            return;
          }
          router.push("/checkout");
          return;
        }
        const actualAdded = ("addedQuantity" in res ? res.addedQuantity : undefined) ?? target.qty;
        setAddedNotice(res.message || "Đã thêm vào giỏ hàng.");
        if (actualAdded <= 0) {
          setDrawerOpen(false);
          return;
        }
        const addedSubtotalVnd = target.displayPrice * actualAdded;
        const cartAfterAdd = res.cart ?? cart;
        const fullCart = computeFullCartSummary(cartAfterAdd);
        setDrawerSummary({
          variantLabel: [target.variantLabel, `Số lượng: ${actualAdded}`]
            .filter(Boolean)
            .join(" · "),
          addedSubtotalVnd,
          cartItemCount: fullCart.itemCount > 0 ? fullCart.itemCount : actualAdded,
          imageSrc: target.imageSrc,
          // Flash Sale units earn no gift, so the drawer stays quiet about it.
          giftOffer: target.flashSaleItemId
            ? null
            : cartLineGiftOffer(giftPrograms, cartAfterAdd, target.skuId),
          // The drawer already shows what was added; only a smaller quantity needs explaining.
          notice: actualAdded < target.qty ? (res.message ?? null) : null,
        });
        setDrawerMounted(true);
        setDrawerOpen(true);
      }
    } finally {
      actionInFlightRef.current = false;
      setBusyAction(null);
    }
  };

  const handleCartActionRef = useRef(handleCartAction);
  handleCartActionRef.current = handleCartAction;

  // Yield one tick so parent StoreProvider's mount effect starts initial refreshCart() first.
  useEffect(() => {
    if (previewMode) return;
    const timer = window.setTimeout(() => setIntentReady(true), 0);
    return () => window.clearTimeout(timer);
  }, [previewMode]);

  // Resume a guest's PDP purchase intent exactly once after sign-in / registration + OTP.
  useEffect(() => {
    if (previewMode || !intentReady || sessionLoading || !isAuthenticated) return;
    if (typeof window === "undefined") return;
    const rawSearch = window.location.search;
    if (!hasPdpPurchaseIntentParam(rawSearch)) return;

    const parsed = parsePdpPurchaseIntent({
      searchParams: rawSearch,
      skus: product.skus,
    });
    const cleanedHref = stripPdpPurchaseIntentFromUrl(pathname, rawSearch);

    if (!parsed) {
      const invalidKey = `${product.id}|${rawSearch}`;
      if (handledIntentKeyRef.current === invalidKey) return;
      handledIntentKeyRef.current = invalidKey;
      window.history.replaceState(null, "", cleanedHref);
      router.replace(cleanedHref, { scroll: false });
      return;
    }

    if (cartLoading) return;

    const intentKey = `${product.id}|${rawSearch}`;
    if (handledIntentKeyRef.current === intentKey) return;

    const targetMeta = skuMetaList.find((m) => (m.sku.skuId ?? "").trim() === parsed.skuId);
    if (!targetMeta) {
      handledIntentKeyRef.current = intentKey;
      window.history.replaceState(null, "", cleanedHref);
      router.replace(cleanedHref, { scroll: false });
      return;
    }

    handledIntentKeyRef.current = intentKey;
    if (initialSkuId) {
      skipNextNavResetRef.current = product.id;
    }

    const targetImage = sanitizeSafeImageUrl(targetMeta.image) || gallery[0];
    const targetVariantLabel = formatVariantLabel({
      attributes: targetMeta.attributes,
      fallback: skuMetaList.length > 1 ? targetMeta.sku.skuCode : "",
    });
    const { promo: targetPromo } = resolvePromoForSku(targetMeta);
    const liveTargetFlashId =
      targetPromo.kind === "flash" ? targetPromo.flashSaleItemId : undefined;

    setSelectedSkuKey(getPdpSkuKey(targetMeta.sku));
    setSelectedOptions(targetMeta.optionMap);
    if (targetMeta.image) {
      setActiveImage(targetMeta.image);
    }
    setQty(parsed.qty);

    window.history.replaceState(null, "", cleanedHref);
    router.replace(cleanedHref, { scroll: false });

    void handleCartActionRef.current(parsed.intent, {
      skuId: parsed.skuId,
      maxStock: Math.max(0, targetMeta.sku.stock),
      qty: parsed.qty,
      displayPrice: targetPromo.effectiveUnitPriceVnd,
      flashSaleItemId: liveTargetFlashId,
      variantLabel: targetVariantLabel,
      imageSrc: targetImage,
    });
  }, [
    previewMode,
    intentReady,
    sessionLoading,
    isAuthenticated,
    cartLoading,
    product.id,
    product.skus,
    pathname,
    initialSkuId,
    skuMetaList,
    gallery,
    resolvePromoForSku,
    router,
  ]);

  // Crossfade stage ensures switching colors smoothly transitions without flash
  const crossfadeGallery = useMemo(() => {
    if (gallery.includes(activeImage)) return gallery;
    return [activeImage, ...gallery];
  }, [gallery, activeImage]);

  const secondaryGallery = useMemo(
    () => gallery.filter((src) => src !== activeImage).slice(0, 3),
    [gallery, activeImage]
  );

  const renderCrossfadeFrame = (frameClass: string) => (
    <div className={cn("relative w-full overflow-hidden rounded-xl bg-muted", frameClass)}>
      {crossfadeGallery.map((src, idx) => {
        const isCurrent = src === activeImage;
        return (
          <img
            key={src}
            src={src}
            alt={isCurrent ? product.name : ""}
            aria-hidden={!isCurrent}
            width={896}
            height={1200}
            className={cn(
              "absolute inset-0 block size-full object-cover object-[center_16%] transition-opacity duration-300 ease-out",
              isCurrent ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
            )}
            loading={idx === 0 ? "eager" : "lazy"}
          />
        );
      })}
    </div>
  );

  const renderThumbStrip = (className?: string) =>
    gallery.length > 1 ? (
      <div className={cn("grid grid-cols-4 gap-2.5", className)}>
        {gallery.slice(0, 4).map((src, idx) => {
          const active = activeImage === src;
          return (
            <button
              key={src}
              type="button"
              className={cn(
                "relative aspect-[3/4] overflow-hidden rounded-md border bg-muted transition-all",
                active
                  ? "border-primary ring-2 ring-ring/40"
                  : "border-border opacity-80 hover:opacity-100"
              )}
              onClick={() => setActiveImage(src)}
              aria-label={`Xem ảnh ${idx + 1}`}
              aria-pressed={active}
            >
              <img
                src={src}
                alt=""
                width={240}
                height={320}
                className="block size-full object-cover object-[center_16%]"
              />
            </button>
          );
        })}
      </div>
    ) : null;

  const renderGallery = () => {
    const isDense =
      layout === "dense-spec" || layout === "sku-order-matrix" || galleryStyle === "compact";
    const isLuxury = layout === "luxury-framed" || galleryStyle === "framed";
    const isThumbnails = galleryStyle === "thumbnails" && layout !== "editorial-tall";

    if (isDense) {
      return (
        <div className="flex min-w-0 flex-col gap-3">
          {renderCrossfadeFrame("aspect-[4/5] max-h-120")}
          {renderThumbStrip()}
        </div>
      );
    }

    if (isLuxury) {
      return (
        <div className="flex min-w-0 flex-col gap-3">
          <div className="rounded-xl border border-border bg-card p-4 shadow-card md:p-6">
            {renderCrossfadeFrame("aspect-[3/4]")}
          </div>
          {renderThumbStrip()}
        </div>
      );
    }

    if (isThumbnails) {
      return (
        <div className="flex min-w-0 flex-col gap-3">
          {renderCrossfadeFrame("aspect-[3/4]")}
          {renderThumbStrip()}
        </div>
      );
    }

    // Stacked vertical scrolling photography gallery (lead crossfade frame + tall stacked secondary frames)
    return (
      <div className="flex min-w-0 flex-col gap-3.5">
        {renderCrossfadeFrame("aspect-[3/4]")}
        {renderThumbStrip("md:hidden")}

        {secondaryGallery.map((src, idx) => (
          <figure
            key={src}
            className="hidden aspect-[3/4] w-full overflow-hidden rounded-xl bg-muted md:block"
            data-reveal="clip"
          >
            <img
              src={src}
              alt={`${product.name} góc ${idx + 2}`}
              width={896}
              height={1200}
              className="block size-full object-cover object-[center_16%]"
              loading="lazy"
            />
          </figure>
        ))}
      </div>
    );
  };

  const renderSkuMatrixTable = () => {
    if (!showSkuTable && layout !== "sku-order-matrix") return null;
    if (skuMetaList.length === 0) return null;
    return (
      <section className="mt-8 flex flex-col gap-3" aria-labelledby="pdp-sku-matrix-heading">
        <h2
          id="pdp-sku-matrix-heading"
          className="text-sm font-semibold tracking-tight text-foreground"
        >
          Bảng biến thể SKU
        </h2>
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead>Mã SKU</TableHead>
                <TableHead>Phân loại</TableHead>
                <TableHead>Giá</TableHead>
                <TableHead>Tồn kho</TableHead>
                <TableHead>Chọn</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {skuMetaList.map((meta) => {
                const { sku } = meta;
                const isSelected = selectedSkuMeta?.sku === sku;
                const available = sku.stock > 0;
                const { promo: rowPromo } = resolvePromoForSku(meta);
                const rowHasFlash = rowPromo.kind === "flash";
                return (
                  <TableRow
                    key={sku.skuId || sku.skuCode}
                    data-state={isSelected ? "selected" : undefined}
                    className={cn(available && "cursor-pointer")}
                    onClick={() => {
                      if (!available) return;
                      selectSkuMeta(meta);
                    }}
                  >
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {sku.skuCode}
                    </TableCell>
                    <TableCell>
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span>{meta.label}</span>
                        {rowHasFlash && (
                          <Badge variant="warning" className="px-2 py-0.5 text-xs font-semibold">
                            Flash Sale
                          </Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Money
                        vnd={rowPromo.effectiveUnitPriceVnd}
                        compareAtVnd={
                          rowPromo.kind !== "none" &&
                          rowPromo.originalUnitPriceVnd > rowPromo.effectiveUnitPriceVnd
                            ? rowPromo.originalUnitPriceVnd
                            : undefined
                        }
                        size="sm"
                      />
                    </TableCell>
                    <TableCell className="tabular-nums">{formatInt(sku.stock)}</TableCell>
                    <TableCell>
                      <Badge variant={isSelected ? "default" : available ? "secondary" : "neutral"}>
                        {isSelected ? "Đang chọn" : available ? "Chọn" : "Hết hàng"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </section>
    );
  };

  const isSportTelemetry = layout === "sport-telemetry";
  const realSpecs = useMemo(() => {
    const items: Array<{
      key: "fabric" | "gsm" | "fit" | "origin";
      label: string;
      value: string;
      isNum?: boolean;
    }> = [];
    const fabric = product.fabric?.trim();
    if (fabric) items.push({ key: "fabric", label: "Chất liệu", value: fabric });
    if (product.gsm > 0) {
      items.push({ key: "gsm", label: "Định lượng", value: `${product.gsm}gsm`, isNum: true });
    }
    const fit = product.fit?.trim();
    if (fit) items.push({ key: "fit", label: "Phom dáng", value: fit });
    const origin = product.origin?.trim();
    if (origin) items.push({ key: "origin", label: "Xuất xứ", value: origin });
    return items;
  }, [product.fabric, product.gsm, product.fit, product.origin]);

  const remainingSpecs = useMemo(
    () =>
      isSportTelemetry
        ? realSpecs.filter((item) => item.key !== "gsm" && item.key !== "fit")
        : realSpecs,
    [isSportTelemetry, realSpecs]
  );

  const storySpecs = showStoryBand ? remainingSpecs : [];
  const accordionSpecs = showStoryBand ? [] : remainingSpecs;
  const descriptionText = product.description?.trim() ?? "";
  const highlights = useMemo(
    () => (product.highlights ?? []).map((item) => item.trim()).filter(Boolean),
    [product.highlights]
  );
  const showSpecAccordion =
    Boolean(descriptionText) || accordionSpecs.length > 0 || highlights.length > 0;

  const handleAccordionChange = (values: string[]) => {
    setOpenAccordions(values);
    if (values.includes("shipping")) {
      setShippingOpened(true);
    }
  };

  const renderAccordions = () => (
    <Accordion
      type="multiple"
      value={openAccordions}
      onValueChange={handleAccordionChange}
      className="flex flex-col gap-2"
    >
      {showSpecAccordion && (
        <AccordionItem
          value="specs"
          className="rounded-xl border border-border bg-background px-4 last:border-b"
        >
          <AccordionTrigger className="min-h-12 py-3.5 text-base font-semibold text-foreground hover:no-underline">
            Thông tin sản phẩm
          </AccordionTrigger>
          <AccordionContent className="space-y-3 pb-4 text-sm leading-6 text-foreground/90">
            {descriptionText && <p className="max-w-prose">{descriptionText}</p>}
            {accordionSpecs.length > 0 && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                {accordionSpecs.map((item) => (
                  <div key={item.key} className="flex flex-col gap-0.5">
                    <dt className="text-xs text-muted-foreground">{item.label}</dt>
                    <dd
                      className={cn(
                        "text-sm font-semibold text-foreground",
                        item.isNum && "tabular-nums"
                      )}
                    >
                      {item.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {highlights.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-foreground/90">
                {highlights.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
          </AccordionContent>
        </AccordionItem>
      )}

      <AccordionItem
        value="shipping"
        className="rounded-xl border border-border bg-background px-4 last:border-b"
      >
        <AccordionTrigger className="min-h-12 py-3.5 text-base font-semibold text-foreground hover:no-underline">
          Đổi trả &amp; giao hàng
        </AccordionTrigger>
        <AccordionContent className="space-y-3.5 pb-4 text-sm leading-6 text-foreground/90">
          <p className="max-w-prose">
            Hỗ trợ đổi trả theo chính sách cửa hàng. Thanh toán linh hoạt qua COD, chuyển khoản
            VietQR hoặc ví ZaloPay trực tiếp tại {brandName}.
          </p>

          {!previewMode && provinces.length > 0 && skuId && (
            <div className="space-y-2.5 rounded-xl border border-border bg-card p-3.5">
              <p className="text-sm font-semibold text-foreground">Ước tính phí vận chuyển</p>

              {shippingOpened && (
                <PdpShippingSelects
                  provinces={provinces}
                  wards={shipWards}
                  provinceCode={shipProvinceCode}
                  wardCode={shipWardCode}
                  loadingWards={loadingShipWards}
                  onProvinceChange={setShipProvinceCode}
                  onWardChange={setShipWardCode}
                />
              )}

              {loadingShipQuote && (
                <p className="text-sm text-muted-foreground">Đang tính phí vận chuyển...</p>
              )}
              {shipQuoteError && (
                <p className="text-sm font-medium text-destructive" role="alert">
                  {shipQuoteError}
                </p>
              )}
              {!loadingShipQuote && shipQuotes.length > 0 && (
                <div className="flex flex-col gap-2 pt-1">
                  {shipQuotes.map((q) => (
                    <div
                      key={`${q.carrier_code}-${q.service_code}`}
                      className="flex flex-wrap items-baseline justify-between gap-2 text-sm"
                    >
                      <span className="text-foreground">
                        <strong>{formatCarrierLabel(q.carrier_code, q.carrier_name)}</strong> (
                        {formatServiceLabel(q.service_code, q.service_name)} · dự kiến{" "}
                        <span className="tabular-nums">{q.estimated_days}</span> ngày)
                        {q.cod_supported === false && " · Không hỗ trợ COD"}
                      </span>
                      <Money vnd={q.fee_vnd} size="sm" />
                    </div>
                  ))}
                  {shipIsEstimated && (
                    <p className="text-xs text-muted-foreground">
                      Mức phí tạm tính; phí chính xác được xác nhận ở bước thanh toán.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {!previewMode && (
            <Link
              href="/policies"
              className="inline-flex min-h-9 items-center text-sm font-semibold text-brand underline-offset-4 hover:underline"
            >
              Xem chính sách đầy đủ
            </Link>
          )}
        </AccordionContent>
      </AccordionItem>

      {!previewMode && (
        <AccordionItem
          value="reviews"
          className="rounded-xl border border-border bg-background px-4 last:border-b"
        >
          <AccordionTrigger className="min-h-12 py-3.5 text-base font-semibold text-foreground hover:no-underline">
            <span>
              Đánh giá khách hàng
              {(reviewsData?.review_count ?? 0) > 0 && (
                <span className="font-normal text-muted-foreground tabular-nums">
                  {" "}
                  ({formatRatingFromX100(reviewsData!.rating_avg_x100)}★ ·{" "}
                  {formatInt(reviewsData!.review_count)})
                </span>
              )}
            </span>
          </AccordionTrigger>
          <AccordionContent className="space-y-4 pb-4">
            <ProductReviewSummary productId={backendProductId} productName={product.name} />

            <Card className="gap-3.5 border border-border py-4">
              <CardContent className="space-y-4 px-4">
                {reviewsData && reviewsData.review_count > 0 ? (
                  <>
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Lọc đánh giá theo số sao"
                    >
                      {[0, 5, 4, 3, 2, 1].map((star) => {
                        const active = reviewStarFilter === star;
                        return (
                          <Button
                            key={star}
                            type="button"
                            size="sm"
                            variant={active ? "default" : "outline"}
                            aria-pressed={active}
                            disabled={loadingReviews}
                            className="min-h-9 px-2.5 text-xs"
                            onClick={() => {
                              setReviewStarFilter(star);
                              setReviewPage(1);
                              void fetchReviewsPage(1, star);
                            }}
                          >
                            {star === 0 ? "Tất cả" : `${star}★`}
                          </Button>
                        );
                      })}
                    </div>

                    {loadingReviews ? (
                      <p className="text-sm text-muted-foreground">Đang tải đánh giá...</p>
                    ) : reviewsData.items.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Chưa có đánh giá ở mức sao này.
                      </p>
                    ) : (
                      <div className="divide-y divide-border">
                        {reviewsData.items.map((rev) => (
                          <article
                            key={rev.id}
                            className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                              <strong className="font-semibold text-foreground">
                                {rev.buyer_name || "Khách hàng"}
                              </strong>
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                                <Star
                                  className="size-3.5 fill-current text-brand"
                                  aria-hidden="true"
                                />
                                <span>{rev.rating}/5</span>
                                {rev.created_at ? ` · ${formatDateVi(rev.created_at)}` : ""}
                              </span>
                            </div>
                            {rev.sku_name && !/^default$/i.test(rev.sku_name.trim()) && (
                              <span className="text-xs text-muted-foreground">
                                Phân loại: {rev.sku_name}
                              </span>
                            )}
                            {rev.comment && (
                              <p className="text-sm leading-6 text-foreground/90">{rev.comment}</p>
                            )}
                            {Array.isArray(rev.image_urls) && rev.image_urls.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {rev.image_urls.map((rawUrl, idx) => {
                                  const safe = parseSafeReviewImageUrl(rawUrl);
                                  if (!safe) return null;
                                  return (
                                    <img
                                      key={safe}
                                      src={safe}
                                      alt={`Ảnh đánh giá ${idx + 1}`}
                                      width={64}
                                      height={64}
                                      referrerPolicy="no-referrer"
                                      loading="lazy"
                                      className="size-16 rounded-md border border-border object-cover"
                                    />
                                  );
                                })}
                              </div>
                            )}
                          </article>
                        ))}
                      </div>
                    )}

                    {reviewsData.total > reviewsData.page_size && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-9"
                          disabled={loadingReviews || reviewPage <= 1}
                          onClick={() => {
                            const prev = Math.max(1, reviewPage - 1);
                            setReviewPage(prev);
                            void fetchReviewsPage(prev, reviewStarFilter);
                          }}
                        >
                          Trang trước
                        </Button>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          Trang {reviewPage}/{Math.ceil(reviewsData.total / reviewsData.page_size)}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-9"
                          disabled={
                            loadingReviews ||
                            reviewPage >= Math.ceil(reviewsData.total / reviewsData.page_size)
                          }
                          onClick={() => {
                            const next = reviewPage + 1;
                            setReviewPage(next);
                            void fetchReviewsPage(next, reviewStarFilter);
                          }}
                        >
                          Trang sau
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Chưa có đánh giá nào. Đánh giá chỉ được gửi từ đơn hàng đã hoàn tất.
                  </p>
                )}
              </CardContent>
            </Card>
          </AccordionContent>
        </AccordionItem>
      )}
    </Accordion>
  );

  const renderBuyboxContent = () => (
    <>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <h1
            className={cn(
              "min-w-0 flex-1 text-2xl leading-tight text-foreground md:text-3xl",
              layout === "luxury-framed"
                ? "font-normal tracking-wide"
                : "font-semibold tracking-tight"
            )}
          >
            {product.name}
          </h1>
          {!previewMode && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className={cn(
                "size-10 shrink-0 rounded-full",
                wishlisted &&
                  "border-brand/40 bg-accent text-brand hover:bg-accent/80 hover:text-brand"
              )}
              aria-pressed={wishlisted}
              aria-label={wishlisted ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
              title={wishlisted ? "Bỏ yêu thích" : "Thêm vào yêu thích"}
              onClick={() => toggleWishlist(product.id)}
            >
              <Heart className={cn("size-4", wishlisted && "fill-current")} aria-hidden="true" />
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Money
            vnd={displayPrice}
            compareAtVnd={hasDiscount ? comparePrice : undefined}
            size="lg"
          />
          {hasDiscount && comparePrice ? (
            <Badge variant="default" className="tabular-nums">
              {formatDiscountPercent(comparePrice, displayPrice)}
            </Badge>
          ) : null}
          {effectivePromo.kind === "flash" && (
            <Badge variant="warning" className="tabular-nums">
              {pdpFlashQuota && pdpFlashQuota.remainingSlots > 0
                ? pdpFlashQuota.showDenominator
                  ? `Flash Sale · Còn ${formatInt(pdpFlashQuota.remainingSlots)}/${formatInt(pdpFlashQuota.totalSlots)} suất`
                  : `Flash Sale · Còn ${formatInt(pdpFlashQuota.remainingSlots)} suất`
                : "Flash Sale"}
            </Badge>
          )}
          {effectivePromo.kind === "shop_discount" && (
            <Badge variant="success">{effectivePromo.programName || "Giảm giá cửa hàng"}</Badge>
          )}
        </div>

        {pdpFlashLimitExhausted && (
          <p className="text-xs text-muted-foreground" data-slot="pdp-flash-limit-exhausted">
            Bạn đã dùng hết lượt mua giá Flash Sale cho sản phẩm này.
          </p>
        )}

        {effectivePromo.kind !== "flash" && activeFlashOptions.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-badge-warning-ink/25 bg-badge-warning-bg/75 px-3 py-2 text-xs text-badge-warning-ink"
            data-slot="pdp-flash-hint"
          >
            <span className="inline-flex min-w-0 flex-1 items-start gap-1.5 leading-5 font-medium">
              <Zap className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Flash Sale{" "}
                <strong className="font-semibold tabular-nums">
                  {activeFlashOptions.some(
                    (opt) => opt.detail.flashPrice > activeFlashOptions[0].detail.flashPrice
                  )
                    ? `từ ${formatVnd(activeFlashOptions[0].detail.flashPrice)}`
                    : formatVnd(activeFlashOptions[0].detail.flashPrice)}
                </strong>{" "}
                áp dụng cho:{" "}
                <strong className="font-semibold">
                  {activeFlashOptions
                    .slice(0, 3)
                    .map((opt) => opt.meta.label)
                    .join(", ")}
                  {activeFlashOptions.length > 3 ? ` (+${activeFlashOptions.length - 3})` : ""}
                </strong>
              </span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-10 min-h-10 shrink-0 border-badge-warning-ink/30 bg-card px-3 text-xs font-semibold text-foreground hover:bg-accent"
              onClick={() => {
                const target = activeFlashOptions[0];
                if (!target) return;
                selectSkuMeta(target.meta, { onlyOnColorChange: true });
              }}
            >
              Chọn phân loại ưu đãi
            </Button>
          </div>
        )}
      </div>

      {layout === "sport-telemetry" &&
        (product.gsm > 0 || Boolean(product.fit?.trim()) || stockMetricText !== null) && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {product.gsm > 0 && (
              <div className="flex flex-col gap-1 rounded-xl border border-border bg-background px-3.5 py-3">
                <span className="text-xs text-muted-foreground">Định lượng</span>
                <span className="text-base font-semibold text-foreground tabular-nums">
                  {`${product.gsm}gsm`}
                </span>
              </div>
            )}
            {product.fit?.trim() && (
              <div className="flex flex-col gap-1 rounded-xl border border-border bg-background px-3.5 py-3">
                <span className="text-xs text-muted-foreground">Phom dáng</span>
                <span className="text-base font-semibold text-foreground">{product.fit}</span>
              </div>
            )}
            {stockMetricText !== null && (
              <div className="flex flex-col gap-1 rounded-xl border border-border bg-background px-3.5 py-3">
                <span className="text-xs text-muted-foreground">Sẵn kho</span>
                <span
                  className={cn(
                    "text-base font-semibold",
                    stockMetricText === "Hết hàng"
                      ? "text-destructive"
                      : "text-foreground tabular-nums"
                  )}
                >
                  {stockMetricText}
                </span>
              </div>
            )}
          </div>
        )}

      {/* CRITICAL E2E INVARIANT: option label span ("<Label>: <value>") and ToggleGroup buttons share the same parent container */}
      {optionGroups.length === 0 && skuMetaList.length > 1 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-muted-foreground">
            Phân loại: <span className="text-foreground">{selectedSkuMeta?.label ?? ""}</span>
          </span>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={2}
            value={getPdpSkuKey(selectedSkuMeta?.sku)}
            onValueChange={(nextKey) => {
              if (!nextKey) return;
              const matched = skuMetaList.find((m) => getPdpSkuKey(m.sku) === nextKey);
              if (matched) selectSkuMeta(matched);
            }}
            className="flex w-full flex-wrap justify-start gap-2"
            aria-label="Chọn phân loại"
          >
            {skuMetaList.map((meta) => {
              const key = getPdpSkuKey(meta.sku);
              const available = meta.sku.stock > 0;
              const isFlashSku = activeFlashOptions.some((o) => getPdpSkuKey(o.meta.sku) === key);
              return (
                <ToggleGroupItem
                  key={key}
                  value={key}
                  disabled={!available}
                  data-flash-sale={isFlashSku ? "true" : undefined}
                  title={isFlashSku ? "Đang áp dụng Flash Sale" : undefined}
                  className={cn(
                    "min-h-11 min-w-16 gap-1.5 rounded-md border border-border bg-background px-3.5 text-sm font-medium text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:font-semibold data-[state=on]:text-primary-foreground",
                    !available && "cursor-not-allowed line-through opacity-40"
                  )}
                >
                  <span>{meta.label}</span>
                  {isFlashSku && (
                    <Zap
                      className="size-3.5 shrink-0 text-badge-warning-ink [[data-state=on]_&]:text-primary-foreground"
                      aria-hidden="true"
                    />
                  )}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        </div>
      )}
      {optionGroups.map((group, groupIdx) => {
        const { selectedValue: currentValue, availabilityByValue } = resolvePdpOptionGroupSelection(
          {
            group,
            groupIdx,
            optionGroups,
            skuMetaList,
            effectiveSelectedOptions,
          }
        );
        const isPrimaryVisual = group.isColorSwatch;
        return (
          <div key={group.key} className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-muted-foreground">
              {currentValue ? (
                <>
                  {group.label}: <span className="text-foreground">{currentValue}</span>
                </>
              ) : (
                group.label
              )}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={2}
              value={currentValue}
              onValueChange={(nextVal) => {
                if (!nextVal) return;
                const matchedOpt = group.values.find((v) => v.value === nextVal);
                handleSelectOption(group.key, nextVal, matchedOpt?.image);
              }}
              className="flex w-full flex-wrap justify-start gap-2"
              aria-label={`Chọn ${group.label.toLowerCase()}`}
            >
              {group.values.map((opt) => {
                const available = availabilityByValue[opt.value] === true;
                const isFlashOption =
                  available &&
                  isOptionValueOnFlashSale({
                    groupKey: group.key,
                    value: opt.value,
                    groupIdx,
                    optionGroups,
                    effectiveSelectedOptions,
                    activeFlashOptions,
                  });
                return (
                  <ToggleGroupItem
                    key={opt.value}
                    value={opt.value}
                    disabled={!available}
                    data-flash-sale={isFlashOption ? "true" : undefined}
                    title={isFlashOption ? "Đang áp dụng Flash Sale" : undefined}
                    className={cn(
                      isPrimaryVisual
                        ? "min-h-11 gap-2 rounded-md border border-border bg-background px-3.5 text-sm font-medium text-foreground data-[state=on]:border-primary data-[state=on]:bg-accent data-[state=on]:font-semibold data-[state=on]:text-accent-foreground"
                        : "min-h-11 min-w-16 gap-1.5 rounded-md border border-border bg-background px-3.5 text-sm font-medium text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:font-semibold data-[state=on]:text-primary-foreground",
                      !available && "cursor-not-allowed line-through opacity-40"
                    )}
                  >
                    {isPrimaryVisual && opt.hex && (
                      <span
                        className="size-3.5 shrink-0 rounded-full border border-foreground/25"
                        style={{ backgroundColor: opt.hex }}
                        aria-hidden="true"
                      />
                    )}
                    <span>{opt.value}</span>
                    {isFlashOption && (
                      <Zap
                        className={cn(
                          "size-3.5 shrink-0 text-badge-warning-ink",
                          !isPrimaryVisual && "[[data-state=on]_&]:text-primary-foreground"
                        )}
                        aria-hidden="true"
                      />
                    )}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
            {optionNotice?.groupKey === group.key && (
              <p
                role="status"
                data-slot="pdp-option-notice"
                className="text-sm font-medium text-destructive"
              >
                {optionNotice.message}
              </p>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center gap-3.5">
        <div className="inline-flex items-center overflow-hidden rounded-md border border-border bg-background">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10"
            disabled={clampedQty <= 1 || maxStock <= 0}
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            aria-label="Giảm số lượng"
          >
            <Minus className="size-4" aria-hidden="true" />
          </Button>
          <span className="w-10 text-center text-sm font-semibold tabular-nums">{clampedQty}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10"
            disabled={maxStock <= 0 || clampedQty >= maxStock}
            onClick={() => setQty((q) => Math.min(maxStock, q + 1))}
            aria-label="Tăng số lượng"
          >
            <Plus className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {!isIncompleteSelection && (
          <span
            className={cn(
              "text-sm font-medium tabular-nums",
              maxStock > 0 ? "text-muted-foreground" : "text-destructive"
            )}
          >
            {maxStock > 0
              ? `Còn ${formatInt(maxStock)} sản phẩm sẵn giao`
              : "Phân loại này tạm hết hàng"}
          </span>
        )}
      </div>

      <PdpGiftOffer
        programs={giftPrograms}
        skuId={isIncompleteSelection ? "" : skuId}
        quantity={clampedQty}
        stock={maxStock}
        isFlashPrice={effectivePromo.kind === "flash"}
      />

      {showVouchers && validShopVouchers.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-background p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">Mã giảm giá {brandName}</span>
            {!previewMode && (
              <Link
                href="/vouchers"
                className="text-xs font-semibold text-brand underline-offset-4 hover:underline"
              >
                Xem tất cả
              </Link>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {validShopVouchers.slice(0, 3).map((v) => {
              const voucherKey = getPdpVoucherKey(v);
              const btnState = resolvePdpVoucherButtonState({
                voucher: v,
                savedKeys: savedVoucherKeys,
                exhaustedKeys: exhaustedVoucherKeys,
                savingKey: savingVoucherKey,
              });
              return (
                <div
                  key={voucherKey}
                  className="flex items-center justify-between gap-2.5 rounded-md border border-border/80 bg-muted/40 px-3 py-2"
                >
                  <div className="min-w-0 text-xs leading-relaxed text-foreground">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <strong className="font-semibold tracking-wide">{v.code}</strong>
                      {isNewUserOnlyVoucher(v, newUserOnlyVoucherKeys) && (
                        <Badge
                          variant="info"
                          data-voucher-new-user-badge="true"
                          className="px-2 py-0.5 text-xs font-medium"
                        >
                          {NEW_USER_VOUCHER_BADGE_LABEL}
                        </Badge>
                      )}
                    </span>
                    {" · "}
                    <span className="text-muted-foreground">
                      {v.discountType === "percent"
                        ? `Giảm ${v.discountValue}%`
                        : `Giảm ${formatVnd(v.discountValue)}`}
                      {v.minOrderValue > 0 ? ` (đơn từ ${formatVnd(v.minOrderValue)})` : ""}
                    </span>
                  </div>
                  {!previewMode && (v.id || v.code) && (
                    <Button
                      type="button"
                      size="sm"
                      variant={btnState === "saved" ? "secondary" : "outline"}
                      className="h-10 min-h-10 min-w-12 shrink-0 gap-1.5 px-3 text-xs font-medium"
                      disabled={btnState !== "available" || savingVoucherKey !== null}
                      onClick={() => void handleSavePdpVoucher(v)}
                      aria-label={
                        btnState === "saved"
                          ? `Đã lưu mã ${v.code}`
                          : btnState === "exhausted"
                            ? `Mã ${v.code} đã hết lượt`
                            : `Lưu mã ${v.code}`
                      }
                    >
                      {btnState === "saved" ? (
                        <>
                          <Check className="size-3.5" aria-hidden="true" />
                          <span>Đã lưu</span>
                        </>
                      ) : btnState === "saving" ? (
                        "Đang lưu..."
                      ) : btnState === "exhausted" ? (
                        "Hết lượt"
                      ) : (
                        "Lưu mã"
                      )}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {isShopOnVacation ? (
          <div className="space-y-2 rounded-xl border border-border bg-badge-warning-bg px-3.5 py-3 text-sm text-badge-warning-ink">
            <p className="font-semibold">Cửa hàng đang tạm nghỉ</p>
            <p>{shopVacation?.message}</p>
            {shopVacation?.untilLabel && (
              <p className="text-xs font-medium tabular-nums">
                Dự kiến hoạt động lại: {shopVacation.untilLabel}
              </p>
            )}
            <Button type="button" size="lg" className="mt-1 min-h-11 w-full" disabled>
              Tạm ngưng nhận đơn
            </Button>
          </div>
        ) : isIncompleteSelection && missingOptionPrompt ? (
          <Button type="button" size="lg" className="min-h-11 w-full font-semibold" disabled>
            {missingOptionPrompt}
          </Button>
        ) : maxStock > 0 && (skuId || previewMode) ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Button
              type="button"
              size="lg"
              className="min-h-11 w-full font-semibold"
              disabled={busyAction !== null}
              onClick={() => void handleCartAction("add")}
            >
              {busyAction === "add" ? "Đang thêm..." : "Thêm vào giỏ"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="min-h-11 w-full font-semibold"
              disabled={busyAction !== null}
              onClick={() => void handleCartAction("buy")}
            >
              {busyAction === "buy"
                ? "Đang chuyển..."
                : `Mua ngay (${formatVnd(displayPrice * clampedQty)})`}
            </Button>
          </div>
        ) : (
          <Button type="button" size="lg" className="min-h-11 w-full" disabled>
            Hết hàng
          </Button>
        )}

        {showChatAction && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-10 w-full justify-center gap-2 border border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground"
            onClick={() =>
              dispatchOpenSiteChat({
                productContext: {
                  id: backendProductId,
                  slug: product.slug,
                  name: product.name,
                  priceVnd: displayPrice,
                  image: activeImage,
                },
              })
            }
          >
            <MessageCircle className="size-4" aria-hidden="true" />
            <span>Chat với cửa hàng</span>
          </Button>
        )}

        {addedNotice && !drawerOpen && (
          <p
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/60 px-3.5 py-2.5 text-sm text-foreground"
            role="status"
          >
            <span>{addedNotice}</span>
            {!previewMode && (
              <Link
                href="/cart"
                className="font-semibold text-brand underline-offset-4 hover:underline"
              >
                Xem giỏ hàng
              </Link>
            )}
          </p>
        )}
      </div>

      {renderAccordions()}
    </>
  );

  const useDenseTwoCol =
    layout === "dense-spec" || layout === "sku-order-matrix" || layout === "one-page-drawer";
  const relatedGridClass =
    relatedProducts.length <= 1
      ? "grid grid-cols-1"
      : relatedProducts.length === 2
        ? "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-8"
        : relatedProducts.length === 3
          ? "grid grid-cols-2 gap-4 lg:grid-cols-3 lg:gap-6"
          : "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 lg:gap-6";

  const partialVariantLabel = optionGroups
    .filter((g) => Boolean(effectiveSelectedOptions[g.key]))
    .map((g) => `${g.label}: ${effectiveSelectedOptions[g.key]}`)
    .join(" · ");
  const mobileVariantLabel = selectedVariantLabel || partialVariantLabel;
  const drawerVariantLabel = [selectedVariantLabel, `Số lượng: ${clampedQty}`]
    .filter(Boolean)
    .join(" · ");

  const storyColsClass =
    storySpecs.length === 1
      ? "grid-cols-1"
      : storySpecs.length === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : storySpecs.length === 3
          ? "grid-cols-1 sm:grid-cols-3"
          : "grid-cols-2 lg:grid-cols-4";

  return (
    <div
      data-pdp-layout={layout}
      data-pdp-gallery={galleryStyle}
      className={cn("w-full text-foreground", !previewMode && "pb-24 md:pb-0")}
    >
      <section className="w-full pt-5 pb-10 md:pb-14">
        <div className="mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8">
          <Breadcrumb className="mb-5">
            <BreadcrumbList>
              <BreadcrumbItem>
                {previewMode ? (
                  <span>Trang chủ</span>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href="/">Trang chủ</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                {previewMode ? (
                  <span>Sản phẩm</span>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link href="/products">Sản phẩm</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage className="truncate font-medium">{product.name}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>

          <div
            className={cn(
              "grid grid-cols-1 items-start gap-6 lg:gap-10",
              useDenseTwoCol
                ? "lg:grid-cols-[minmax(0,5.5fr)_minmax(0,6.5fr)]"
                : "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-12"
            )}
          >
            {renderGallery()}

            <div className="flex min-w-0 flex-col gap-5 rounded-xl border border-border bg-card p-5 shadow-card lg:sticky lg:top-below-header lg:p-7">
              {renderBuyboxContent()}
            </div>
          </div>

          {renderSkuMatrixTable()}

          {storySpecs.length > 0 && (
            <div
              className={cn(
                "mt-7 grid gap-4 rounded-xl border border-border bg-card p-5 shadow-card md:p-7",
                storyColsClass
              )}
              data-cols={storySpecs.length}
              data-reveal="rows"
            >
              {storySpecs.map((item) => (
                <div key={item.key} className="flex flex-col gap-1">
                  <span className="text-sm text-muted-foreground">{item.label}</span>
                  <span
                    className={cn(
                      "text-base font-semibold text-foreground",
                      item.isNum && "tabular-nums"
                    )}
                  >
                    {item.value}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {templateConfig && extraSections.length > 0 && (
        <SiteRenderer
          config={templateConfig}
          shop={shop ?? { id: "", name: brandName }}
          products={relatedProducts}
          categories={categories}
          vouchers={shopVouchers}
          previewMode={previewMode}
          sectionsOverride={extraSections}
        />
      )}

      {showRelated && relatedProducts.length > 0 && (
        <section
          className="w-full border-t border-border bg-card py-10 md:py-16"
          aria-labelledby="pdp-related-heading"
        >
          <div className="mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8">
            <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
              <h2
                id="pdp-related-heading"
                className="text-xl font-semibold tracking-tight text-foreground"
              >
                Sản phẩm cùng cửa hàng
              </h2>
              {previewMode ? (
                <span className="text-sm font-semibold text-brand">Xem tất cả</span>
              ) : (
                <Link
                  href="/products"
                  className="text-sm font-semibold text-brand underline-offset-4 hover:underline"
                >
                  Xem tất cả
                </Link>
              )}
            </div>
            <div className={relatedGridClass} data-reveal="rows">
              {relatedProducts.slice(0, 4).map((rel, idx) => (
                <SiteProductCard
                  key={rel.id}
                  product={rel}
                  index={idx}
                  previewMode={previewMode}
                  cardStyle={cardStyle}
                  layoutMode={relatedProducts.length === 1 ? "single-wide" : "default"}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Mobile sticky buy bar (hidden on desktop; unified support dock lifts above it via :has) */}
      {!previewMode && (
        <div
          className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 border-t border-border bg-card px-4 py-2.5 shadow-overlay md:hidden"
          style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom, 0px))" }}
          data-mobile-buybar=""
        >
          <div className="flex min-w-0 flex-col">
            <Money vnd={displayPrice} size="md" />
            {mobileVariantLabel && (
              <span className="truncate text-xs text-muted-foreground">{mobileVariantLabel}</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isShopOnVacation ? (
              <Button type="button" className="min-h-11 px-4 text-sm font-semibold" disabled>
                Cửa hàng tạm nghỉ
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-11"
                  disabled={isIncompleteSelection || maxStock <= 0 || !skuId || busyAction !== null}
                  onClick={() => void handleCartAction("add")}
                  aria-label={missingOptionPrompt ?? "Thêm vào giỏ hàng"}
                >
                  <ShoppingBag className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  className="min-h-11 px-5 text-base font-semibold"
                  disabled={isIncompleteSelection || maxStock <= 0 || !skuId || busyAction !== null}
                  onClick={() => void handleCartAction("buy")}
                >
                  {isIncompleteSelection && missingOptionPrompt
                    ? missingOptionPrompt
                    : maxStock <= 0
                      ? "Hết hàng"
                      : busyAction === "buy"
                        ? "Đang chuyển..."
                        : "Mua ngay"}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Lazy-loaded slide-right Add-to-Cart confirmation Sheet */}
      {drawerMounted && (
        <CartConfirmSheet
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          brandName={brandName}
          productName={product.name}
          imageSrc={drawerSummary?.imageSrc ?? activeImage}
          variantLabel={drawerSummary?.variantLabel ?? drawerVariantLabel}
          addedSubtotalVnd={drawerSummary?.addedSubtotalVnd ?? displayPrice * clampedQty}
          cartItemCount={drawerSummary?.cartItemCount ?? clampedQty}
          addedNotice={drawerSummary?.notice ?? null}
        >
          {drawerSummary?.giftOffer && (
            <PdpGiftOffer
              programs={giftPrograms}
              {...drawerSummary.giftOffer}
              isFlashPrice={false}
            />
          )}
        </CartConfirmSheet>
      )}
    </div>
  );
}
