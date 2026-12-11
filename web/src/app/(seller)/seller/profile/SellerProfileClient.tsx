"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ExternalLink,
  Info,
  RefreshCw,
  ShieldAlert,
  Store,
} from "lucide-react";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  SaveBar,
  StatusBadge,
  siteStatusTone,
  type StatusTone,
} from "@/components/app";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import type { SessionUser } from "@/lib/server/session";
import { sanitizeSafeUrl } from "@/lib/site/theme";
import { cn } from "@/lib/utils";
import { SellerSuspense } from "@/features/seller/SellerStateGuard";
import { useSellerContext } from "@/features/seller/SellerShell";
import {
  getShopStatusLabel,
  type GwSellerShop,
  type GwShopShippingSettings,
} from "@/features/seller/sellerApiTypes";
import {
  buildSellerOwnerContactPayload,
  formatSellerAddressLine,
  normalizeAutoReplyConfig,
  parseUiStateParam,
  type SellerAddress,
  type SellerAutoReplyConfig,
} from "@/features/seller/sellerReturns";
import {
  buildKycBffUrl,
  getShopViolationKindMeta,
  getShopViolationRefHref,
  getShopViolationRefLabel,
  normalizeShopViolationsPage,
  parseKycDocKey,
  type ShopViolationDTO,
  type ShopViolationsPage,
} from "@/features/seller/sellerKycHelpers";
import {
  canShopUpdatePickupAddress,
  checkPickupAddressEligibility,
  normalizeSellerAddressesFromBff,
  PICKUP_ADDRESS_EFFECT_NOTE,
} from "@/features/seller/sellerPickupAddress";
import { CARRIER_OPTIONS, parseSellerFreeshipSettings } from "@/features/seller/types";
import {
  formatAdoptionRatePct,
  normalizeSuggestReplySettings,
  normalizeSuggestReplyStats,
  type SellerSuggestReplyStats,
} from "@/features/seller/sellerSuggestReplyHelpers";
import {
  datetimeLocalVnToIso,
  isoToDatetimeLocalVn,
  MAX_VACATION_MESSAGE_RUNES,
  normalizeShippingSettingsUpdateResponse,
  validateShopVacationInput,
} from "@/features/seller/sellerShopSettingsHelpers";
import type { SellerSiteSummary } from "@/features/seller/site/siteSummary";

type ProfileTab = "shop" | "shipping" | "warehouse" | "autoreply" | "violations";

const VIOLATIONS_PAGE_SIZE = 20;

interface ShippingSnapshot {
  enabledCarriers: string[];
  defaultWeightStr: string;
  defaultLengthStr: string;
  defaultWidthStr: string;
  defaultHeightStr: string;
  freeShipEnabled: boolean;
  freeShipMinOrderStr: string;
  freeShipMaxStr: string;
}

const AUTO_REPLY_PRESETS = [
  {
    label: "Mẫu giờ làm việc",
    text: "Cảm ơn bạn đã nhắn tin cho cửa hàng. Hiện cửa hàng đang ngoài giờ hỗ trợ (8:00 - 21:00) và sẽ phản hồi ngay khi mở ca làm việc tiếp theo.",
  },
  {
    label: "Mẫu phản hồi nhanh",
    text: "Chào bạn, cửa hàng đã nhận được tin nhắn. Nếu bạn cần tư vấn kích cỡ hoặc kiểm tra đơn hàng, vui lòng để lại chiều cao, cân nặng hoặc mã đơn để cửa hàng hỗ trợ nhanh hơn.",
  },
];

export interface SellerProfileClientProps {
  initialUser: SessionUser;
  shop: GwSellerShop | null;
  shopError: string | null;
  addresses: SellerAddress[];
  addressesError: string | null;
  initialShippingSettings: GwShopShippingSettings | null;
  shippingSettingsError?: string | null;
  site: SellerSiteSummary;
  initialViolations?: ShopViolationsPage | null;
  violationsError?: string | null;
}

function shopStatusTone(status?: string | null): StatusTone {
  const s = (status ?? "").trim().toUpperCase();
  if (s === "ACTIVE" || s === "APPROVED") return "success";
  if (s === "PENDING" || s === "PENDING_REVIEW") return "attention";
  if (s === "SUSPENDED" || s === "REJECTED") return "critical";
  return "neutral";
}

function siteStateLabel(state: SellerSiteSummary["state"]): {
  label: string;
  tone: StatusTone;
} {
  switch (state) {
    case "published":
      return { label: "Đang hoạt động", tone: siteStatusTone("PUBLISHED") };
    case "draft":
      return { label: "Bản nháp", tone: siteStatusTone("DRAFT") };
    case "suspended":
      return { label: "Tạm khóa", tone: siteStatusTone("SUSPENDED") };
    default:
      return { label: "Chưa thiết lập", tone: "neutral" };
  }
}

function buildShippingSnapshot(settings: GwShopShippingSettings | null): ShippingSnapshot {
  return {
    enabledCarriers: settings?.enabled_carrier_codes?.length
      ? settings.enabled_carrier_codes
      : ["ghn", "mock_express"],
    defaultWeightStr: String(settings?.default_weight_grams || 500),
    defaultLengthStr: String(settings?.default_length_cm || 25),
    defaultWidthStr: String(settings?.default_width_cm || 20),
    defaultHeightStr: String(settings?.default_height_cm || 10),
    freeShipEnabled: Boolean(settings?.free_ship_enabled),
    freeShipMinOrderStr: String(settings?.free_ship_min_order_vnd ?? 199000),
    freeShipMaxStr: String(settings?.free_ship_max_vnd ?? 25000),
  };
}

function sameCarriers(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, idx) => v === sb[idx]);
}

function SellerProfileContent({
  initialUser,
  shop: initialShop,
  shopError,
  addresses: initialAddresses,
  addressesError: initialAddressesError,
  initialShippingSettings,
  shippingSettingsError = null,
  site,
  initialViolations = null,
  violationsError: initialViolationsError = null,
}: SellerProfileClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uiState = parseUiStateParam(searchParams.get("state"));
  const rawTabParam = (searchParams.get("tab") ?? "").trim().toLowerCase();
  const tabParam: ProfileTab | null =
    rawTabParam === "vi-pham"
      ? "violations"
      : ["shop", "shipping", "warehouse", "autoreply", "violations"].includes(rawTabParam)
        ? (rawTabParam as ProfileTab)
        : null;
  const { showToast } = useSellerContext();

  const [tab, setTab] = useState<ProfileTab>(tabParam ?? "shop");

  // Shop violations state (GET /api/seller/violations)
  const [violations, setViolations] = useState<ShopViolationDTO[]>(initialViolations?.items ?? []);
  const [violationsTotal, setViolationsTotal] = useState<number>(initialViolations?.total ?? 0);
  const [violationsPage, setViolationsPage] = useState<number>(initialViolations?.page ?? 1);
  const [violationsLoading, setViolationsLoading] = useState(false);
  const [violationsError, setViolationsError] = useState<string | null>(initialViolationsError);

  const loadViolationsPage = useCallback(async (nextPage: number) => {
    setViolationsLoading(true);
    setViolationsError(null);
    try {
      const res = await api<ShopViolationsPage>(
        `/api/seller/violations?page=${nextPage}&page_size=${VIOLATIONS_PAGE_SIZE}`
      );
      const normalized = normalizeShopViolationsPage(res);
      setViolations(normalized.items);
      setViolationsTotal(normalized.total);
      setViolationsPage(normalized.page);
    } catch (err) {
      setViolationsError(
        getErrorMessage(err, "Không thể tải danh sách vi phạm của cửa hàng. Vui lòng thử lại.")
      );
    } finally {
      setViolationsLoading(false);
    }
  }, []);

  // Shop & pickup warehouse address state (UC-SHIP06)
  const [shop, setShop] = useState<GwSellerShop | null>(initialShop);
  const [vacationEnabled, setVacationEnabled] = useState<boolean>(
    Boolean(initialShop?.vacation_mode)
  );
  const [vacationMessage, setVacationMessage] = useState<string>(
    initialShop?.vacation_message ?? ""
  );
  const [vacationUntilLocal, setVacationUntilLocal] = useState<string>(
    isoToDatetimeLocalVn(initialShop?.vacation_until)
  );
  const [vacationSaving, setVacationSaving] = useState(false);
  const [vacationError, setVacationError] = useState("");
  const [addressList, setAddressList] = useState<SellerAddress[]>(initialAddresses);
  const [addressLoadError, setAddressLoadError] = useState<string | null>(initialAddressesError);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [pendingPickupAddress, setPendingPickupAddress] = useState<SellerAddress | null>(null);
  const [pickupSaving, setPickupSaving] = useState(false);
  const [pickupError, setPickupError] = useState("");

  useEffect(() => {
    setShop(initialShop);
    setVacationEnabled(Boolean(initialShop?.vacation_mode));
    setVacationMessage(initialShop?.vacation_message ?? "");
    setVacationUntilLocal(isoToDatetimeLocalVn(initialShop?.vacation_until));
  }, [initialShop]);

  useEffect(() => {
    setAddressList(initialAddresses);
  }, [initialAddresses]);

  useEffect(() => {
    setAddressLoadError(initialAddressesError);
  }, [initialAddressesError]);

  // Owner contact state
  const [owner, setOwner] = useState<SessionUser>(initialUser);
  const [fullName, setFullName] = useState(initialUser.fullName);
  const [phone, setPhone] = useState(initialUser.phone);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");

  // Real shipping & freeship settings state (/api/seller/shipping-settings)
  const initialShipSnap = useMemo(
    () => buildShippingSnapshot(initialShippingSettings),
    [initialShippingSettings]
  );
  const [savedShipping, setSavedShipping] = useState<ShippingSnapshot>(initialShipSnap);
  const [shipSettingsLoading, setShipSettingsLoading] = useState(false);
  const [shipSettingsSaving, setShipSettingsSaving] = useState(false);
  const [shipSettingsError, setShipSettingsError] = useState<string | null>(shippingSettingsError);
  const [shipSaveWarnings, setShipSaveWarnings] = useState<string[]>([]);
  const [shipDisabledCarriers, setShipDisabledCarriers] = useState<string[]>([]);
  const [shipSettingsUpdatedAt, setShipSettingsUpdatedAt] = useState<string | undefined>(
    initialShippingSettings?.updated_at
  );
  const [enabledCarriers, setEnabledCarriers] = useState<string[]>(initialShipSnap.enabledCarriers);
  const [defaultWeightStr, setDefaultWeightStr] = useState(initialShipSnap.defaultWeightStr);
  const [defaultLengthStr, setDefaultLengthStr] = useState(initialShipSnap.defaultLengthStr);
  const [defaultWidthStr, setDefaultWidthStr] = useState(initialShipSnap.defaultWidthStr);
  const [defaultHeightStr, setDefaultHeightStr] = useState(initialShipSnap.defaultHeightStr);
  const [freeShipEnabled, setFreeShipEnabled] = useState(initialShipSnap.freeShipEnabled);
  const [freeShipMinOrderStr, setFreeShipMinOrderStr] = useState(
    initialShipSnap.freeShipMinOrderStr
  );
  const [freeShipMaxStr, setFreeShipMaxStr] = useState(initialShipSnap.freeShipMaxStr);

  // Auto-reply state
  const [autoReplyLoaded, setAutoReplyLoaded] = useState(false);
  const [autoReplyLoading, setAutoReplyLoading] = useState(false);
  const [autoReplyUnavailable, setAutoReplyUnavailable] = useState(false);
  const [savedAutoReply, setSavedAutoReply] = useState<{ enabled: boolean; message: string }>({
    enabled: false,
    message: "",
  });
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [autoReplyMessage, setAutoReplyMessage] = useState("");
  const [autoReplyUpdatedAt, setAutoReplyUpdatedAt] = useState("");
  const [autoReplySaving, setAutoReplySaving] = useState(false);
  const [autoReplyError, setAutoReplyError] = useState("");

  // AI suggest-reply settings & 30-day adoption stats (/api/seller/assistant/settings, /stats?days=30)
  const [aiSuggestLoaded, setAiSuggestLoaded] = useState(false);
  const [aiSuggestLoading, setAiSuggestLoading] = useState(false);
  const [aiSuggestUnavailable, setAiSuggestUnavailable] = useState(false);
  const [aiSuggestEnabled, setAiSuggestEnabled] = useState(true);
  const [aiSuggestUpdatedAt, setAiSuggestUpdatedAt] = useState("");
  const [aiSuggestSaving, setAiSuggestSaving] = useState(false);
  const [aiSuggestError, setAiSuggestError] = useState("");
  const [aiSuggestStats, setAiSuggestStats] = useState<SellerSuggestReplyStats | null>(null);
  const [aiSuggestStatsError, setAiSuggestStatsError] = useState("");

  const applyShippingSettings = useCallback((settings: GwShopShippingSettings) => {
    const snap: ShippingSnapshot = {
      enabledCarriers: settings.enabled_carrier_codes?.length
        ? settings.enabled_carrier_codes
        : ["ghn", "mock_express"],
      defaultWeightStr: String(settings.default_weight_grams || 500),
      defaultLengthStr: String(settings.default_length_cm || 25),
      defaultWidthStr: String(settings.default_width_cm || 20),
      defaultHeightStr: String(settings.default_height_cm || 10),
      freeShipEnabled: Boolean(settings.free_ship_enabled),
      freeShipMinOrderStr: String(settings.free_ship_min_order_vnd ?? 0),
      freeShipMaxStr: String(settings.free_ship_max_vnd ?? 0),
    };
    setSavedShipping(snap);
    setEnabledCarriers(snap.enabledCarriers);
    setDefaultWeightStr(snap.defaultWeightStr);
    setDefaultLengthStr(snap.defaultLengthStr);
    setDefaultWidthStr(snap.defaultWidthStr);
    setDefaultHeightStr(snap.defaultHeightStr);
    setFreeShipEnabled(snap.freeShipEnabled);
    setFreeShipMinOrderStr(snap.freeShipMinOrderStr);
    setFreeShipMaxStr(snap.freeShipMaxStr);
    setShipSettingsUpdatedAt(settings.updated_at);
  }, []);

  const loadShippingSettings = useCallback(async () => {
    setShipSettingsLoading(true);
    setShipSettingsError(null);
    setShipSaveWarnings([]);
    setShipDisabledCarriers([]);
    try {
      const res = await api<{ settings?: GwShopShippingSettings | null }>(
        "/api/seller/shipping-settings"
      );
      if (res?.settings) {
        applyShippingSettings(res.settings);
      }
    } catch (err) {
      setShipSettingsError(
        getErrorMessage(err, "Không thể tải cài đặt vận chuyển. Vui lòng thử lại.")
      );
    } finally {
      setShipSettingsLoading(false);
    }
  }, [applyShippingSettings]);

  const loadAutoReply = useCallback(async (signal?: AbortSignal) => {
    setAutoReplyLoading(true);
    setAutoReplyUnavailable(false);
    setAutoReplyError("");
    try {
      const res = await api<unknown>("/api/seller/chat/auto-reply", { signal });
      const normalized: SellerAutoReplyConfig = normalizeAutoReplyConfig(res);
      setSavedAutoReply({ enabled: normalized.enabled, message: normalized.message });
      setAutoReplyEnabled(normalized.enabled);
      setAutoReplyMessage(normalized.message);
      setAutoReplyUpdatedAt(normalized.updated_at);
      setAutoReplyLoaded(true);
    } catch (err) {
      if (signal?.aborted) return;
      if (
        err instanceof ApiError &&
        (err.status === 404 || err.status === 503 || err.status === 0)
      ) {
        setAutoReplyUnavailable(true);
      } else {
        setAutoReplyError(
          err instanceof ApiError
            ? err.message
            : "Không thể tải cài đặt trả lời tự động. Vui lòng thử lại."
        );
      }
      setAutoReplyLoaded(true);
    } finally {
      if (!signal?.aborted) {
        setAutoReplyLoading(false);
      }
    }
  }, []);

  const loadAiSuggestData = useCallback(async (signal?: AbortSignal) => {
    setAiSuggestLoading(true);
    setAiSuggestUnavailable(false);
    setAiSuggestError("");
    setAiSuggestStatsError("");
    try {
      const [settingsRes, statsRes] = await Promise.allSettled([
        api<unknown>("/api/seller/assistant/settings", { signal }),
        api<unknown>("/api/seller/assistant/suggest-reply/stats?days=30", { signal }),
      ]);
      if (signal?.aborted) return;

      if (settingsRes.status === "fulfilled") {
        const cfg = normalizeSuggestReplySettings(settingsRes.value);
        setAiSuggestEnabled(cfg.suggest_reply_enabled);
        setAiSuggestUpdatedAt(cfg.updated_at ?? "");
      } else {
        const err = settingsRes.reason;
        if (
          err instanceof ApiError &&
          (err.status === 404 || err.status === 503 || err.status === 0)
        ) {
          setAiSuggestUnavailable(true);
        } else {
          setAiSuggestError(
            getErrorMessage(err, "Không thể tải cài đặt gợi ý trả lời AI. Vui lòng thử lại.")
          );
        }
      }

      if (statsRes.status === "fulfilled") {
        setAiSuggestStats(normalizeSuggestReplyStats(statsRes.value));
      } else {
        setAiSuggestStats(null);
        setAiSuggestStatsError("Chưa thể tải thống kê 30 ngày lúc này.");
      }
      setAiSuggestLoaded(true);
    } finally {
      if (!signal?.aborted) {
        setAiSuggestLoading(false);
      }
    }
  }, []);

  const handleToggleAiSuggest = async (nextEnabled: boolean) => {
    if (aiSuggestSaving || aiSuggestLoading || aiSuggestUnavailable) return;
    const prevEnabled = aiSuggestEnabled;
    setAiSuggestEnabled(nextEnabled);
    setAiSuggestSaving(true);
    setAiSuggestError("");
    try {
      const raw = await api<unknown>("/api/seller/assistant/settings", {
        method: "PUT",
        body: { suggest_reply_enabled: nextEnabled },
      });
      const cfg = normalizeSuggestReplySettings(raw, nextEnabled);
      setAiSuggestEnabled(cfg.suggest_reply_enabled);
      if (cfg.updated_at) setAiSuggestUpdatedAt(cfg.updated_at);
      showToast(
        cfg.suggest_reply_enabled
          ? "Đã bật gợi ý trả lời AI cho cửa hàng."
          : "Đã tắt gợi ý trả lời AI cho cửa hàng."
      );
    } catch (err) {
      setAiSuggestEnabled(prevEnabled);
      setAiSuggestError(
        getErrorMessage(err, "Không thể cập nhật cài đặt gợi ý trả lời AI. Vui lòng thử lại.")
      );
    } finally {
      setAiSuggestSaving(false);
    }
  };

  useEffect(() => {
    if (tab !== "autoreply" || autoReplyLoaded) return;
    const ctrl = new AbortController();
    void loadAutoReply(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, autoReplyLoaded, loadAutoReply]);

  useEffect(() => {
    if (tab !== "autoreply" || aiSuggestLoaded) return;
    const ctrl = new AbortController();
    void loadAiSuggestData(ctrl.signal);
    return () => ctrl.abort();
  }, [tab, aiSuggestLoaded, loadAiSuggestData]);

  const carrierChoices = useMemo(() => {
    const known = new Map(CARRIER_OPTIONS.map((c) => [c.carrierCode, c.carrierLabel]));
    for (const code of enabledCarriers) {
      if (!known.has(code)) {
        known.set(code, code.toUpperCase());
      }
    }
    return Array.from(known.entries()).map(([code, label]) => ({ code, label }));
  }, [enabledCarriers]);

  const toggleCarrierCode = (code: string, checked: boolean) => {
    setEnabledCarriers((prev) => {
      if (checked) return prev.includes(code) ? prev : [...prev, code];
      return prev.filter((c) => c !== code);
    });
  };

  const submitShippingSettings = async () => {
    if (shipSettingsSaving) return;
    if (enabledCarriers.length === 0) {
      setShipSettingsError("Cửa hàng cần bật ít nhất một đơn vị vận chuyển.");
      return;
    }
    const weight = Math.trunc(Number(defaultWeightStr) || 0);
    const length = Math.trunc(Number(defaultLengthStr) || 0);
    const width = Math.trunc(Number(defaultWidthStr) || 0);
    const height = Math.trunc(Number(defaultHeightStr) || 0);
    if (weight < 1 || weight > 50000) {
      setShipSettingsError("Khối lượng mặc định hợp lệ từ 1 đến 50.000 gram.");
      return;
    }
    if (length < 1 || length > 200 || width < 1 || width > 200 || height < 1 || height > 200) {
      setShipSettingsError("Kích thước kiện mặc định hợp lệ từ 1 đến 200 cm.");
      return;
    }
    const freeshipParsed = parseSellerFreeshipSettings({
      enabled: freeShipEnabled,
      minOrderRaw: freeShipMinOrderStr,
      maxVndRaw: freeShipMaxStr,
    });
    if (!freeshipParsed.ok) {
      setShipSettingsError(freeshipParsed.message);
      return;
    }
    setShipSettingsError(null);
    setShipSaveWarnings([]);
    setShipDisabledCarriers([]);
    setShipSettingsSaving(true);
    try {
      const res = await api<unknown>("/api/seller/shipping-settings", {
        method: "PUT",
        body: {
          enabled_carrier_codes: enabledCarriers,
          default_weight_grams: weight,
          default_length_cm: length,
          default_width_cm: width,
          default_height_cm: height,
          free_ship_enabled: freeShipEnabled,
          free_ship_min_order_vnd: freeshipParsed.minOrderVnd,
          free_ship_max_vnd: freeshipParsed.maxVnd,
        },
      });
      const parsedResp = normalizeShippingSettingsUpdateResponse(res);
      if (parsedResp.settings) {
        applyShippingSettings(parsedResp.settings);
      } else {
        setSavedShipping({
          enabledCarriers: [...enabledCarriers],
          defaultWeightStr: String(weight),
          defaultLengthStr: String(length),
          defaultWidthStr: String(width),
          defaultHeightStr: String(height),
          freeShipEnabled,
          freeShipMinOrderStr: String(freeshipParsed.minOrderVnd),
          freeShipMaxStr: String(freeshipParsed.maxVnd),
        });
      }
      setShipSaveWarnings(parsedResp.warnings);
      setShipDisabledCarriers(parsedResp.disabledCarrierCodes);
      if (parsedResp.warnings.length > 0 || parsedResp.disabledCarrierCodes.length > 0) {
        showToast(
          "Đã lưu cài đặt vận chuyển (một số đơn vị vận chuyển đã bị tự động tắt do không hỗ trợ lấy hàng tại địa chỉ kho)."
        );
      } else {
        showToast("Đã lưu cài đặt vận chuyển và miễn phí vận chuyển của cửa hàng.");
      }
    } catch (err) {
      setShipSettingsError(
        getErrorMessage(err, "Không thể lưu cài đặt vận chuyển. Vui lòng thử lại.")
      );
    } finally {
      setShipSettingsSaving(false);
    }
  };

  const handleSaveShippingSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitShippingSettings();
  };

  const handleSaveVacationMode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vacationSaving || !shop) return;
    const untilIso = vacationEnabled ? datetimeLocalVnToIso(vacationUntilLocal) : "";
    if (vacationEnabled && vacationUntilLocal.trim() && !untilIso) {
      setVacationError("Thời điểm dự kiến mở lại không hợp lệ.");
      return;
    }
    const checked = validateShopVacationInput({
      vacation_mode: vacationEnabled,
      vacation_message: vacationMessage,
      vacation_until: untilIso,
    });
    if (!checked.ok) {
      setVacationError(checked.error);
      return;
    }
    setVacationError("");
    setVacationSaving(true);
    try {
      const res = await api<{ shop?: GwSellerShop | null }>("/api/seller/shop/vacation", {
        method: "PUT",
        body: checked.value,
      });
      if (res?.shop) {
        setShop(res.shop);
        setVacationEnabled(Boolean(res.shop.vacation_mode));
        setVacationMessage(res.shop.vacation_message ?? "");
        setVacationUntilLocal(isoToDatetimeLocalVn(res.shop.vacation_until));
      } else {
        setShop((prev) =>
          prev
            ? {
                ...prev,
                vacation_mode: checked.value.vacation_mode,
                vacation_message: checked.value.vacation_message,
                vacation_until: checked.value.vacation_until,
              }
            : prev
        );
      }
      showToast(
        checked.value.vacation_mode
          ? "Đã bật chế độ tạm nghỉ cho cửa hàng."
          : "Đã tắt chế độ tạm nghỉ, cửa hàng nhận đơn trở lại."
      );
    } catch (err) {
      setVacationError(
        getErrorMessage(err, "Không thể cập nhật chế độ tạm nghỉ. Vui lòng thử lại.")
      );
    } finally {
      setVacationSaving(false);
    }
  };

  const shopDisplayName = shop?.name || "Cửa hàng";
  const shopStatusMeta = shop ? getShopStatusLabel(shop.status) : null;
  const siteMeta = siteStateLabel(site.state);
  const safeLicenseUrl = sanitizeSafeUrl(shop?.business_license_doc);
  const pickupAddress = addressList.find(
    (a) => shop?.pickup_address_id && a.id === shop.pickup_address_id
  );
  const canChangePickup = canShopUpdatePickupAddress(shop?.status);

  const reloadAddresses = useCallback(async () => {
    setAddressesLoading(true);
    setAddressLoadError(null);
    try {
      const res = await api<{ addresses?: unknown[] }>("/api/auth/addresses");
      setAddressList(normalizeSellerAddressesFromBff(res.addresses));
    } catch (err) {
      setAddressLoadError(
        getErrorMessage(err, "Không thể tải danh sách địa chỉ. Vui lòng thử lại.")
      );
    } finally {
      setAddressesLoading(false);
    }
  }, []);

  const handleConfirmPickupAddress = async () => {
    if (!pendingPickupAddress || pickupSaving) return;
    const eligibility = checkPickupAddressEligibility(pendingPickupAddress);
    if (!eligibility.eligible) {
      setPickupError(
        eligibility.reason ?? "Địa chỉ chưa đủ thông tin tỉnh/thành phố và phường/xã."
      );
      return;
    }
    setPickupSaving(true);
    setPickupError("");
    try {
      const res = await api<{ shop?: GwSellerShop | null }>("/api/seller/shop/pickup-address", {
        method: "PATCH",
        body: { address_id: pendingPickupAddress.id },
      });
      if (res?.shop) {
        setShop(res.shop);
      }
      setPendingPickupAddress(null);
      showToast("Đã cập nhật địa chỉ kho lấy hàng.");
      router.refresh();
    } catch (err) {
      setPickupError(getErrorMessage(err, "Không thể đổi địa chỉ kho lấy hàng. Vui lòng thử lại."));
    } finally {
      setPickupSaving(false);
    }
  };

  const submitOwnerContact = async () => {
    if (profileSaving) return;
    const parsed = buildSellerOwnerContactPayload({ fullName, phone });
    if (!parsed.ok) {
      setProfileError(parsed.error);
      return;
    }
    setProfileError("");
    setProfileSaving(true);
    try {
      const res = await api<{ user: SessionUser }>("/api/auth/me", {
        method: "PATCH",
        body: parsed.payload,
      });
      if (res.user) {
        setOwner(res.user);
        setFullName(res.user.fullName);
        setPhone(res.user.phone);
      }
      showToast("Đã lưu thông tin liên hệ chủ cửa hàng.");
      router.refresh();
    } catch (err) {
      setProfileError(
        err instanceof ApiError ? err.message : "Không thể lưu thông tin liên hệ. Vui lòng thử lại."
      );
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSaveOwnerContact = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitOwnerContact();
  };

  const submitAutoReply = async () => {
    if (autoReplySaving) return;
    const trimmedMsg = autoReplyMessage.trim();
    if (autoReplyEnabled && trimmedMsg.length < 5) {
      setAutoReplyError("Khi bật trả lời tự động, lời chào cần tối thiểu 5 ký tự.");
      return;
    }
    if (trimmedMsg.length > 500) {
      setAutoReplyError("Nội dung trả lời tự động không vượt quá 500 ký tự.");
      return;
    }
    setAutoReplyError("");
    setAutoReplySaving(true);
    try {
      const res = await api<unknown>("/api/seller/chat/auto-reply", {
        method: "PUT",
        body: {
          enabled: autoReplyEnabled,
          message: trimmedMsg,
        },
      });
      const normalized = normalizeAutoReplyConfig(res);
      const nextMsg = normalized.message || trimmedMsg;
      setSavedAutoReply({ enabled: normalized.enabled, message: nextMsg });
      setAutoReplyEnabled(normalized.enabled);
      setAutoReplyMessage(nextMsg);
      setAutoReplyUpdatedAt(normalized.updated_at);
      setAutoReplyUnavailable(false);
      showToast("Đã lưu cài đặt trả lời tự động.");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể lưu cài đặt trả lời tự động. Vui lòng thử lại.";
      setAutoReplyError(msg);
      showToast(msg);
    } finally {
      setAutoReplySaving(false);
    }
  };

  const handleSaveAutoReply = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitAutoReply();
  };

  const shopDirty = fullName !== owner.fullName || phone !== owner.phone;
  const shippingDirty =
    !sameCarriers(enabledCarriers, savedShipping.enabledCarriers) ||
    defaultWeightStr !== savedShipping.defaultWeightStr ||
    defaultLengthStr !== savedShipping.defaultLengthStr ||
    defaultWidthStr !== savedShipping.defaultWidthStr ||
    defaultHeightStr !== savedShipping.defaultHeightStr ||
    freeShipEnabled !== savedShipping.freeShipEnabled ||
    freeShipMinOrderStr !== savedShipping.freeShipMinOrderStr ||
    freeShipMaxStr !== savedShipping.freeShipMaxStr;
  const autoReplyDirty =
    autoReplyLoaded &&
    (autoReplyEnabled !== savedAutoReply.enabled || autoReplyMessage !== savedAutoReply.message);

  const activeDirty =
    (tab === "shop" && shopDirty) ||
    (tab === "shipping" && shippingDirty) ||
    (tab === "autoreply" && autoReplyDirty);

  const activeSaving =
    (tab === "shop" && profileSaving) ||
    (tab === "shipping" && shipSettingsSaving) ||
    (tab === "autoreply" && autoReplySaving);

  const handleDiscardActiveTab = () => {
    if (tab === "shop") {
      setFullName(owner.fullName);
      setPhone(owner.phone);
      setProfileError("");
    } else if (tab === "shipping") {
      setEnabledCarriers(savedShipping.enabledCarriers);
      setDefaultWeightStr(savedShipping.defaultWeightStr);
      setDefaultLengthStr(savedShipping.defaultLengthStr);
      setDefaultWidthStr(savedShipping.defaultWidthStr);
      setDefaultHeightStr(savedShipping.defaultHeightStr);
      setFreeShipEnabled(savedShipping.freeShipEnabled);
      setFreeShipMinOrderStr(savedShipping.freeShipMinOrderStr);
      setFreeShipMaxStr(savedShipping.freeShipMaxStr);
      setShipSettingsError(null);
    } else if (tab === "autoreply") {
      setAutoReplyEnabled(savedAutoReply.enabled);
      setAutoReplyMessage(savedAutoReply.message);
      setAutoReplyError("");
    }
  };

  const handleSaveActiveTab = () => {
    if (tab === "shop") {
      void submitOwnerContact();
    } else if (tab === "shipping") {
      void submitShippingSettings();
    } else if (tab === "autoreply") {
      void submitAutoReply();
    }
  };

  return (
    <div className="mx-auto w-full max-w-[800px] space-y-6">
      <SaveBar
        visible={Boolean(!uiState && activeDirty)}
        saving={activeSaving}
        onDiscard={handleDiscardActiveTab}
        onSave={handleSaveActiveTab}
      />

      <PageHeader
        title="Hồ sơ cửa hàng"
        subtitle="Quản lý thông tin cửa hàng, cài đặt vận chuyển, kho lấy hàng và trả lời tự động."
        primaryAction={
          <Button variant="outline" size="sm" asChild>
            <Link href="/seller/site">
              <span>Thiết kế website</span>
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </Link>
          </Button>
        }
      />

      {uiState === "loading" && (
        <Card role="status" aria-label="Đang tải hồ sơ cửa hàng...">
          <CardContent className="space-y-4 py-6">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </CardContent>
        </Card>
      )}

      {uiState === "error" && (
        <ErrorState
          title="Không thể tải hồ sơ cửa hàng"
          description={
            shopError ?? "Hệ thống cửa hàng tạm thời chưa phản hồi. Vui lòng thử lại sau."
          }
          onRetry={() => router.refresh()}
        />
      )}

      {uiState === "empty" && (
        <EmptyState
          icon={Store}
          title="Chưa có dữ liệu hồ sơ cửa hàng"
          description="Hoàn thiện thông tin cửa hàng và kho lấy hàng để bắt đầu vận hành."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/site">Thiết kế website</Link>
            </Button>
          }
        />
      )}

      {!uiState && (
        <Tabs value={tab} onValueChange={(v) => setTab(v as ProfileTab)} className="space-y-6">
          <div className="-mx-1 overflow-x-auto px-1">
            <TabsList
              aria-label="Phân mục hồ sơ cửa hàng"
              className="h-auto w-max min-w-full justify-start border-b border-border bg-transparent pb-2"
            >
              <TabsTrigger value="shop" className="min-h-10 md:min-h-8">
                Cửa hàng
              </TabsTrigger>
              <TabsTrigger value="shipping" className="min-h-10 md:min-h-8">
                Vận chuyển &amp; miễn phí vận chuyển
              </TabsTrigger>
              <TabsTrigger value="warehouse" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Kho lấy hàng</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(addressList.length)}
                </span>
              </TabsTrigger>
              <TabsTrigger value="autoreply" className="min-h-10 md:min-h-8">
                Trả lời tự động &amp; AI
              </TabsTrigger>
              <TabsTrigger value="violations" className="min-h-10 gap-1.5 md:min-h-8">
                <span>Vi phạm</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatInt(violationsTotal)}
                </span>
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="shop" className="space-y-6">
            <section
              aria-labelledby="shop-info-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="shop-info-heading" className="text-sm font-semibold text-foreground">
                    Hồ sơ cửa hàng
                  </h2>
                  {shopStatusMeta && (
                    <StatusBadge tone={shopStatusTone(shop?.status)}>
                      {shopStatusMeta.label}
                    </StatusBadge>
                  )}
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Thông tin định danh, chứng từ kinh doanh và kho mặc định của cửa hàng.
                </p>
              </div>

              <Card>
                {shopError && !shop ? (
                  <CardContent className="pt-4">
                    <ErrorState
                      title="Không thể tải thông tin cửa hàng"
                      description={shopError}
                      onRetry={() => router.refresh()}
                      className="shadow-none"
                    />
                  </CardContent>
                ) : !shop ? (
                  <CardContent className="py-6 text-[13px] text-muted-foreground">
                    Tài khoản hiện chưa gắn hồ sơ cửa hàng trên hệ thống.
                  </CardContent>
                ) : (
                  <>
                    <CardContent className="space-y-4 pt-4">
                      {shop.rejection_reason && (
                        <Alert variant="destructive">
                          <AlertTriangle className="size-4" aria-hidden="true" />
                          <AlertTitle>Lý do từ chối</AlertTitle>
                          <AlertDescription>{shop.rejection_reason}</AlertDescription>
                        </Alert>
                      )}

                      <dl className="divide-y divide-border text-sm">
                        <div className="flex flex-col gap-1 py-2.5 first:pt-0 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Tên cửa hàng</dt>
                          <dd className="font-medium text-foreground sm:text-right">{shop.name}</dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Trạng thái</dt>
                          <dd className="text-foreground sm:text-right">
                            {shopStatusMeta ? shopStatusMeta.label : shop.status}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Số điện thoại</dt>
                          <dd className="text-foreground tabular-nums sm:text-right">
                            {shop.contact_phone || "Chưa cập nhật"}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Mô tả</dt>
                          <dd className="text-foreground sm:max-w-[65%] sm:text-right">
                            {shop.description || "Chưa cập nhật"}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">
                            Giấy phép kinh doanh
                          </dt>
                          <dd className="space-y-1.5 text-foreground sm:text-right">
                            <div>
                              {safeLicenseUrl ? (
                                <a
                                  href={safeLicenseUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-brand underline underline-offset-4 hover:text-brand/80"
                                >
                                  Xem chứng từ
                                </a>
                              ) : (
                                shop.business_license_doc ||
                                ((shop.kyc_doc_keys?.length ?? 0) > 0
                                  ? "Đã đính kèm tệp xác minh"
                                  : "Chưa đính kèm")
                              )}
                            </div>
                            {(shop.kyc_doc_keys?.length ?? 0) > 0 ? (
                              <div className="flex flex-wrap gap-1.5 sm:justify-end">
                                {(shop.kyc_doc_keys ?? []).map((key, idx) => {
                                  const parsed = parseKycDocKey(key);
                                  const viewUrl = buildKycBffUrl(key, "seller");
                                  if (!parsed || !viewUrl) return null;
                                  return (
                                    <Button key={key} variant="outline" size="xs" asChild>
                                      <a href={viewUrl} target="_blank" rel="noopener noreferrer">
                                        <ExternalLink className="size-3.5" aria-hidden="true" />
                                        <span>
                                          Giấy tờ #{idx + 1} ({parsed.ext.toUpperCase()})
                                        </span>
                                      </a>
                                    </Button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Vi phạm vận hành</dt>
                          <dd className="flex flex-wrap items-center gap-2 sm:justify-end">
                            <StatusBadge tone={violationsTotal > 0 ? "critical" : "success"}>
                              {violationsTotal > 0
                                ? `${formatInt(violationsTotal)} vi phạm`
                                : "Chưa ghi nhận vi phạm"}
                            </StatusBadge>
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => setTab("violations")}
                            >
                              Xem chi tiết
                            </Button>
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Ngày khởi tạo</dt>
                          <dd className="text-foreground tabular-nums sm:text-right">
                            {shop.created_at ? formatDateTimeVi(shop.created_at) : "Chưa cập nhật"}
                          </dd>
                        </div>
                        <div className="flex flex-col gap-1 py-2.5 last:pb-0 sm:flex-row sm:justify-between sm:gap-4">
                          <dt className="text-[13px] text-muted-foreground">Kho mặc định</dt>
                          <dd className="space-y-1.5 text-foreground sm:max-w-[65%] sm:text-right">
                            <div>
                              {pickupAddress
                                ? formatSellerAddressLine(pickupAddress)
                                : shop.pickup_address_id
                                  ? "Đã thiết lập (chưa có trong sổ địa chỉ hiện tại)"
                                  : "Chưa thiết lập"}
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setTab("warehouse")}
                            >
                              Đổi kho lấy hàng
                            </Button>
                          </dd>
                        </div>
                      </dl>
                    </CardContent>
                    <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[13px]">
                      <span className="text-muted-foreground">
                        Chỉnh sửa giao diện và chính sách trên website cửa hàng
                      </span>
                      <Link href="/seller/site" className="font-medium text-brand hover:underline">
                        Thiết kế website
                      </Link>
                    </CardFooter>
                  </>
                )}
              </Card>
            </section>

            {shop ? (
              <>
                <Separator />

                <section
                  aria-labelledby="shop-vacation-heading"
                  className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="shop-vacation-heading"
                        className="text-sm font-semibold text-foreground"
                      >
                        Chế độ tạm nghỉ
                      </h2>
                      <StatusBadge tone={shop.vacation_mode ? "warning" : "success"}>
                        {shop.vacation_mode ? "Đang tạm nghỉ" : "Đang nhận đơn"}
                      </StatusBadge>
                    </div>
                    <p className="text-[13px] leading-[18px] text-muted-foreground">
                      Tạm ngừng nhận đơn mới trong thời gian nghỉ lễ hoặc kiểm kê kho. Khách hàng
                      vẫn xem được sản phẩm và thông báo mở lại của cửa hàng.
                    </p>
                  </div>

                  <Card>
                    <form onSubmit={(e) => void handleSaveVacationMode(e)}>
                      <CardContent className="space-y-4 pt-4">
                        <div className="flex min-h-11 items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-foreground">
                              Bật chế độ tạm nghỉ
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {shop.status.toUpperCase() === "ACTIVE"
                                ? "Hệ thống sẽ tạm chặn tạo đơn mới khi bật chế độ này."
                                : "Chỉ cửa hàng đang hoạt động mới có thể bật chế độ tạm nghỉ."}
                            </div>
                          </div>
                          <Switch
                            checked={vacationEnabled}
                            onCheckedChange={(checked) => {
                              setVacationEnabled(checked);
                              setVacationError("");
                            }}
                            disabled={vacationSaving || shop.status.toUpperCase() !== "ACTIVE"}
                            aria-label="Bật hoặc tắt chế độ tạm nghỉ của cửa hàng"
                          />
                        </div>

                        {vacationEnabled && (
                          <div className="space-y-4 border-t border-border pt-4">
                            <Field>
                              <div className="flex items-center justify-between gap-2">
                                <FieldLabel htmlFor="shop-vacation-message">
                                  Lời nhắn hiển thị cho khách hàng
                                </FieldLabel>
                                <span className="text-xs text-muted-foreground tabular-nums">
                                  {Array.from(vacationMessage).length} /{" "}
                                  {formatInt(MAX_VACATION_MESSAGE_RUNES)}
                                </span>
                              </div>
                              <Textarea
                                id="shop-vacation-message"
                                value={vacationMessage}
                                onChange={(e) => setVacationMessage(e.target.value)}
                                placeholder="Ví dụ: Cửa hàng tạm nghỉ lễ, sẽ xác nhận đơn và giao hàng trở lại từ ngày..."
                                rows={3}
                                maxLength={MAX_VACATION_MESSAGE_RUNES}
                                disabled={vacationSaving}
                              />
                            </Field>

                            <Field>
                              <FieldLabel htmlFor="shop-vacation-until">
                                Thời điểm dự kiến quay lại (tùy chọn)
                              </FieldLabel>
                              <Input
                                id="shop-vacation-until"
                                type="datetime-local"
                                value={vacationUntilLocal}
                                onChange={(e) => setVacationUntilLocal(e.target.value)}
                                disabled={vacationSaving}
                                className="max-w-xs tabular-nums"
                              />
                              <FieldDescription className="text-xs">
                                Theo giờ Việt Nam (UTC+7). Để trống nếu bạn muốn tự tắt thủ công.
                              </FieldDescription>
                            </Field>
                          </div>
                        )}

                        {shop.vacation_mode && shop.vacation_until ? (
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Dự kiến mở lại: {formatDateTimeVi(shop.vacation_until)}
                          </p>
                        ) : null}

                        {vacationError ? <FieldError>{vacationError}</FieldError> : null}
                      </CardContent>
                      <CardFooter className="justify-end border-t border-border pt-3">
                        <Button
                          type="submit"
                          size="sm"
                          disabled={vacationSaving || shop.status.toUpperCase() !== "ACTIVE"}
                        >
                          <Check className="size-4" aria-hidden="true" />
                          <span>{vacationSaving ? "Đang lưu..." : "Lưu chế độ tạm nghỉ"}</span>
                        </Button>
                      </CardFooter>
                    </form>
                  </Card>
                </section>
              </>
            ) : null}

            <Separator />

            <section
              aria-labelledby="owner-contact-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="owner-contact-heading" className="text-sm font-semibold text-foreground">
                    Chủ cửa hàng
                  </h2>
                  <StatusBadge tone={owner.phoneVerified ? "success" : "neutral"}>
                    {owner.phoneVerified
                      ? "Đã xác thực số điện thoại"
                      : "Chưa xác thực số điện thoại"}
                  </StatusBadge>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Thông tin liên hệ của người phụ trách quản lý cửa hàng.
                </p>
              </div>

              <Card>
                <form onSubmit={(e) => void handleSaveOwnerContact(e)}>
                  <CardContent className="pt-4">
                    <FieldGroup className="gap-4">
                      <Field>
                        <FieldLabel htmlFor="owner-email">Email đăng nhập</FieldLabel>
                        <Input
                          id="owner-email"
                          type="email"
                          value={owner.email}
                          disabled
                          readOnly
                          className="bg-muted/60"
                        />
                      </Field>

                      <Field data-invalid={Boolean(profileError) || undefined}>
                        <FieldLabel htmlFor="owner-fullname">Họ và tên người phụ trách</FieldLabel>
                        <Input
                          id="owner-fullname"
                          type="text"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (profileError) setProfileError("");
                          }}
                          placeholder="Nhập họ tên chủ cửa hàng"
                          maxLength={120}
                          aria-invalid={Boolean(profileError)}
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="owner-phone">Số điện thoại tài khoản</FieldLabel>
                        <Input
                          id="owner-phone"
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="Ví dụ: 0901234567"
                          maxLength={20}
                        />
                      </Field>

                      {profileError ? <FieldError>{profileError}</FieldError> : null}
                    </FieldGroup>
                  </CardContent>
                  <CardFooter className="justify-end border-t border-border pt-3">
                    <Button type="submit" size="sm" disabled={profileSaving}>
                      <Check className="size-4" aria-hidden="true" />
                      <span>{profileSaving ? "Đang lưu..." : "Lưu thông tin liên hệ"}</span>
                    </Button>
                  </CardFooter>
                </form>
              </Card>
            </section>
          </TabsContent>

          <TabsContent value="shipping">
            <form
              onSubmit={(e) => void handleSaveShippingSettings(e)}
              aria-labelledby="shipping-settings-heading"
              noValidate
              className="space-y-6"
            >
              {shipSettingsLoading ? (
                <Card role="status" aria-label="Đang tải cài đặt vận chuyển...">
                  <CardContent className="space-y-3 py-6">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </CardContent>
                </Card>
              ) : (
                <>
                  <section className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div className="space-y-2">
                      <h2
                        id="shipping-settings-heading"
                        className="text-sm font-semibold text-foreground"
                      >
                        Cài đặt vận chuyển &amp; miễn phí vận chuyển
                      </h2>
                      <p className="text-[13px] leading-[18px] text-muted-foreground">
                        {shipSettingsUpdatedAt
                          ? `Cập nhật lúc ${formatDateTimeVi(shipSettingsUpdatedAt)}`
                          : "Đồng bộ với tính phí vận chuyển và tạo vận đơn."}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={shipSettingsLoading}
                        onClick={() => void loadShippingSettings()}
                      >
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                        <span>{shipSettingsLoading ? "Đang tải..." : "Tải lại"}</span>
                      </Button>
                    </div>

                    <Card>
                      <CardHeader>
                        <CardTitle>Đơn vị vận chuyển cho phép (bật ít nhất 1 đơn vị)</CardTitle>
                      </CardHeader>
                      <CardContent className="divide-y divide-border pt-0">
                        {(shipSaveWarnings.length > 0 || shipDisabledCarriers.length > 0) && (
                          <div className="pb-3">
                            <Alert>
                              <AlertTriangle
                                className="size-4 text-badge-warning-ink"
                                aria-hidden="true"
                              />
                              <AlertTitle>Một số đơn vị vận chuyển đã bị tự động tắt</AlertTitle>
                              <AlertDescription className="space-y-2 text-xs">
                                {shipDisabledCarriers.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-muted-foreground">Đơn vị bị tắt:</span>
                                    {shipDisabledCarriers.map((code) => {
                                      const opt = CARRIER_OPTIONS.find(
                                        (c) => c.carrierCode.toUpperCase() === code
                                      );
                                      return (
                                        <Badge key={code} variant="warning">
                                          {opt ? `${opt.carrierLabel} (${code})` : code}
                                        </Badge>
                                      );
                                    })}
                                  </div>
                                )}
                                {shipSaveWarnings.length > 0 && (
                                  <ul className="list-disc space-y-0.5 pl-4">
                                    {shipSaveWarnings.map((w, idx) => (
                                      <li key={`${idx}-${w.slice(0, 20)}`}>{w}</li>
                                    ))}
                                  </ul>
                                )}
                              </AlertDescription>
                            </Alert>
                          </div>
                        )}
                        {carrierChoices.map((car) => {
                          const checked = enabledCarriers.includes(car.code);
                          return (
                            <div
                              key={car.code}
                              className="flex min-h-12 items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                            >
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-foreground">
                                  {car.label}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  Mã đơn vị: {car.code} · Tính phí vận chuyển khi cả nền tảng và cửa
                                  hàng đều bật
                                </div>
                              </div>
                              <Switch
                                checked={checked}
                                onCheckedChange={(val) => toggleCarrierCode(car.code, val)}
                                aria-label={`Bật hoặc tắt đơn vị vận chuyển ${car.label}`}
                                disabled={shipSettingsSaving}
                              />
                            </div>
                          );
                        })}
                      </CardContent>
                    </Card>
                  </section>

                  <Separator />

                  <section className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-foreground">
                        Quy cách kiện mặc định
                      </h3>
                      <p className="text-[13px] leading-[18px] text-muted-foreground">
                        Áp dụng tính phí vận chuyển khi sản phẩm chưa có khối lượng hoặc kích thước
                        riêng.
                      </p>
                    </div>

                    <Card>
                      <CardContent className="pt-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="ship-def-weight">
                              Khối lượng mặc định (gram)
                            </FieldLabel>
                            <Input
                              id="ship-def-weight"
                              type="number"
                              min={1}
                              max={50000}
                              step={1}
                              value={defaultWeightStr}
                              onChange={(e) => setDefaultWeightStr(e.target.value)}
                              disabled={shipSettingsSaving}
                              required
                              className="tabular-nums"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="ship-def-length">
                              Chiều dài kiện mặc định (cm)
                            </FieldLabel>
                            <Input
                              id="ship-def-length"
                              type="number"
                              min={1}
                              max={200}
                              step={1}
                              value={defaultLengthStr}
                              onChange={(e) => setDefaultLengthStr(e.target.value)}
                              disabled={shipSettingsSaving}
                              required
                              className="tabular-nums"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="ship-def-width">
                              Chiều rộng kiện mặc định (cm)
                            </FieldLabel>
                            <Input
                              id="ship-def-width"
                              type="number"
                              min={1}
                              max={200}
                              step={1}
                              value={defaultWidthStr}
                              onChange={(e) => setDefaultWidthStr(e.target.value)}
                              disabled={shipSettingsSaving}
                              required
                              className="tabular-nums"
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="ship-def-height">
                              Chiều cao kiện mặc định (cm)
                            </FieldLabel>
                            <Input
                              id="ship-def-height"
                              type="number"
                              min={1}
                              max={200}
                              step={1}
                              value={defaultHeightStr}
                              onChange={(e) => setDefaultHeightStr(e.target.value)}
                              disabled={shipSettingsSaving}
                              required
                              className="tabular-nums"
                            />
                          </Field>
                        </div>
                      </CardContent>
                    </Card>
                  </section>

                  <Separator />

                  <section className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-foreground">Miễn phí vận chuyển</h3>
                      <p className="text-[13px] leading-[18px] text-muted-foreground">
                        Tự động trừ phí vận chuyển cho đơn đạt ngưỡng và tính vào chi phí khuyến mãi
                        của cửa hàng.
                      </p>
                    </div>

                    <Card>
                      <CardContent className="space-y-4 pt-4">
                        <div className="flex min-h-11 items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-foreground">
                              Hỗ trợ miễn phí vận chuyển của cửa hàng
                            </div>
                            <div className="text-xs text-muted-foreground">
                              Áp dụng tự động tại bước thanh toán khi đơn đạt điều kiện.
                            </div>
                          </div>
                          <Switch
                            checked={freeShipEnabled}
                            onCheckedChange={(next) => {
                              setFreeShipEnabled(next);
                              if (next) {
                                if (
                                  freeShipMinOrderStr.trim() === "" ||
                                  Math.trunc(Number(freeShipMinOrderStr)) < 0
                                ) {
                                  setFreeShipMinOrderStr("199000");
                                }
                                if (Math.trunc(Number(freeShipMaxStr) || 0) <= 0) {
                                  setFreeShipMaxStr("25000");
                                }
                              }
                            }}
                            aria-label="Bật hoặc tắt miễn phí vận chuyển của cửa hàng"
                            disabled={shipSettingsSaving}
                          />
                        </div>

                        {freeShipEnabled && (
                          <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2">
                            <Field>
                              <FieldLabel htmlFor="ship-fs-min">
                                Đơn tối thiểu áp dụng miễn phí vận chuyển (VND)
                              </FieldLabel>
                              <Input
                                id="ship-fs-min"
                                type="number"
                                min={0}
                                step={1}
                                value={freeShipMinOrderStr}
                                onChange={(e) => setFreeShipMinOrderStr(e.target.value)}
                                disabled={shipSettingsSaving}
                                required
                                className="tabular-nums"
                              />
                              <FieldDescription className="text-xs">
                                {Math.max(0, Math.trunc(Number(freeShipMinOrderStr) || 0)) === 0
                                  ? "Áp dụng cho mọi đơn hàng (0₫ = không yêu cầu giá trị tối thiểu)."
                                  : `Áp dụng cho đơn từ ${formatVnd(Math.max(0, Math.trunc(Number(freeShipMinOrderStr) || 0)))}.`}
                              </FieldDescription>
                            </Field>

                            <Field>
                              <FieldLabel htmlFor="ship-fs-max">
                                Hỗ trợ phí vận chuyển tối đa / đơn (VND)
                              </FieldLabel>
                              <Input
                                id="ship-fs-max"
                                type="number"
                                min={1}
                                step={1}
                                value={freeShipMaxStr}
                                onChange={(e) => setFreeShipMaxStr(e.target.value)}
                                disabled={shipSettingsSaving}
                                required
                                className="tabular-nums"
                              />
                              <FieldDescription className="text-xs">
                                Bắt buộc lớn hơn 0₫ khi bật miễn phí vận chuyển của cửa hàng.
                              </FieldDescription>
                            </Field>
                          </div>
                        )}

                        {shipSettingsError ? <FieldError>{shipSettingsError}</FieldError> : null}
                      </CardContent>
                      <CardFooter className="justify-end border-t border-border pt-3">
                        <Button type="submit" size="sm" disabled={shipSettingsSaving}>
                          <Check className="size-4" aria-hidden="true" />
                          <span>
                            {shipSettingsSaving ? "Đang lưu..." : "Lưu cài đặt vận chuyển"}
                          </span>
                        </Button>
                      </CardFooter>
                    </Card>
                  </section>
                </>
              )}
            </form>
          </TabsContent>

          <TabsContent value="warehouse" className="space-y-6">
            <section
              aria-labelledby="warehouse-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-2">
                <h2 id="warehouse-heading" className="text-sm font-semibold text-foreground">
                  Kho lấy hàng ({formatInt(addressList.length)})
                </h2>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Địa chỉ lấy hàng để tính phí vận chuyển và in thông tin người gửi trên nhãn A6.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={addressesLoading || pickupSaving}
                  onClick={() => void reloadAddresses()}
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>{addressesLoading ? "Đang tải..." : "Tải lại sổ địa chỉ"}</span>
                </Button>
              </div>

              <Card>
                <CardContent className="space-y-3.5 pt-4">
                  <Alert>
                    <Info className="size-4" aria-hidden="true" />
                    <AlertDescription>{PICKUP_ADDRESS_EFFECT_NOTE}</AlertDescription>
                  </Alert>

                  {shop && !canChangePickup && (
                    <Alert>
                      <AlertTriangle className="size-4" aria-hidden="true" />
                      <AlertDescription>
                        Chỉ cửa hàng đang hoạt động mới có thể đổi địa chỉ kho lấy hàng.
                      </AlertDescription>
                    </Alert>
                  )}

                  {pickupError && !pendingPickupAddress ? (
                    <Alert variant="destructive">
                      <AlertTriangle className="size-4" aria-hidden="true" />
                      <AlertDescription>{pickupError}</AlertDescription>
                    </Alert>
                  ) : null}

                  {addressLoadError ? (
                    <ErrorState
                      title="Không thể tải danh sách địa chỉ"
                      description={addressLoadError}
                      onRetry={() => void reloadAddresses()}
                      className="shadow-none"
                    />
                  ) : addressList.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">
                      Chưa có địa chỉ kho lấy hàng nào được lưu trong sổ địa chỉ của chủ cửa hàng.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {addressList.map((addr) => {
                        const isPickup = Boolean(
                          shop?.pickup_address_id && addr.id === shop.pickup_address_id
                        );
                        const eligibility = checkPickupAddressEligibility(addr);
                        const fullLine = formatSellerAddressLine(addr);
                        const isDimmed = !isPickup && !eligibility.eligible;
                        return (
                          <article
                            key={addr.id}
                            className={cn(
                              "rounded-lg border p-3.5 transition-colors",
                              isPickup
                                ? "border-brand/40 bg-brand/5"
                                : isDimmed
                                  ? "border-border bg-muted/40 opacity-65"
                                  : "border-border bg-card"
                            )}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-foreground">
                                  {addr.recipient_name}
                                </div>
                                <div className="text-xs text-muted-foreground tabular-nums">
                                  {addr.recipient_phone}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isPickup && <StatusBadge tone="success">Kho mặc định</StatusBadge>}
                                {!eligibility.eligible && (
                                  <StatusBadge tone="attention">Thiếu tỉnh/phường</StatusBadge>
                                )}
                                {addr.is_default && (
                                  <Badge variant="neutral">Mặc định tài khoản</Badge>
                                )}
                              </div>
                            </div>
                            <p className="mt-2 text-[13px] text-muted-foreground">{fullLine}</p>
                            {!eligibility.eligible && eligibility.reason ? (
                              <p className="mt-1.5 text-xs text-muted-foreground">
                                {eligibility.reason}
                              </p>
                            ) : null}
                            {!isPickup ? (
                              <div className="mt-3 flex justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={
                                    !canChangePickup || !eligibility.eligible || pickupSaving
                                  }
                                  onClick={() => {
                                    setPickupError("");
                                    setPendingPickupAddress(addr);
                                  }}
                                >
                                  {eligibility.eligible
                                    ? "Chọn làm kho lấy hàng"
                                    : "Chưa đủ thông tin địa chỉ"}
                                </Button>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </section>

            <Separator />

            <section
              aria-labelledby="site-policy-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="site-policy-heading" className="text-sm font-semibold text-foreground">
                    Website cửa hàng
                  </h2>
                  <StatusBadge tone={siteMeta.tone}>{siteMeta.label}</StatusBadge>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Tên miền phụ, trạng thái xuất bản và đường dẫn trực tiếp tới website cửa hàng.
                </p>
              </div>

              <Card>
                <CardContent className="pt-4">
                  <dl className="divide-y divide-border text-sm">
                    <div className="flex flex-col gap-1 py-2.5 first:pt-0 sm:flex-row sm:justify-between sm:gap-4">
                      <dt className="text-[13px] text-muted-foreground">Tên miền</dt>
                      <dd className="font-medium text-foreground sm:text-right">
                        {site.host || "Chưa thiết lập"}
                      </dd>
                    </div>
                    <div className="flex flex-col gap-1 py-2.5 last:pb-0 sm:flex-row sm:justify-between sm:gap-4">
                      <dt className="text-[13px] text-muted-foreground">Trạng thái</dt>
                      <dd className="text-foreground sm:text-right">{siteMeta.label}</dd>
                    </div>
                    {site.suspendedReason && (
                      <div className="flex flex-col gap-1 py-2.5 last:pb-0 sm:flex-row sm:justify-between sm:gap-4">
                        <dt className="text-[13px] text-muted-foreground">Lý do tạm khóa</dt>
                        <dd className="text-destructive sm:text-right">{site.suspendedReason}</dd>
                      </div>
                    )}
                  </dl>
                </CardContent>
                <CardFooter className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
                  <Button size="sm" asChild>
                    <Link href="/seller/site">
                      <span>Thiết kế website</span>
                      <ArrowUpRight className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                  {site.url && (
                    <a
                      href={site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[13px] font-medium text-brand hover:underline"
                    >
                      Xem website
                    </a>
                  )}
                </CardFooter>
              </Card>
            </section>
          </TabsContent>

          <TabsContent value="autoreply" className="space-y-6">
            <section
              aria-labelledby="autoreply-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-2">
                <h2 id="autoreply-heading" className="text-sm font-semibold text-foreground">
                  Trả lời tự động khi ngoại tuyến
                </h2>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Gửi lời chào ngay khi khách hàng mở hội thoại ngoài giờ trực.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={autoReplyLoading}
                  onClick={() => void loadAutoReply()}
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>{autoReplyLoading ? "Đang tải..." : "Tải lại"}</span>
                </Button>
              </div>

              <Card>
                <form onSubmit={(e) => void handleSaveAutoReply(e)}>
                  <CardContent className="space-y-4 pt-4">
                    {autoReplyUnavailable && (
                      <Alert>
                        <Info className="size-4" aria-hidden="true" />
                        <AlertDescription>
                          Dịch vụ tin nhắn hiện chưa phản hồi. Bạn vẫn có thể soạn sẵn lời chào và
                          thử lưu lại sau.
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="flex min-h-11 items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">
                          Bật trả lời tự động
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Gửi lời chào ngay khi khách hàng mở hội thoại ngoài giờ trực.
                        </div>
                      </div>
                      <Switch
                        checked={autoReplyEnabled}
                        onCheckedChange={setAutoReplyEnabled}
                        aria-label="Bật hoặc tắt trả lời tự động khi ngoại tuyến"
                      />
                    </div>

                    <Field data-invalid={Boolean(autoReplyError) || undefined}>
                      <FieldLabel htmlFor="auto-reply-msg">
                        Nội dung lời chào ({formatInt(autoReplyMessage.length)} / 500)
                      </FieldLabel>
                      <Textarea
                        id="auto-reply-msg"
                        rows={4}
                        value={autoReplyMessage}
                        onChange={(e) => {
                          setAutoReplyMessage(e.target.value);
                          if (autoReplyError) setAutoReplyError("");
                        }}
                        maxLength={500}
                        placeholder="Nhập lời chào khi ngoại tuyến và giờ làm việc..."
                        aria-invalid={Boolean(autoReplyError)}
                      />
                    </Field>

                    <div className="flex flex-wrap gap-2">
                      {AUTO_REPLY_PRESETS.map((preset) => (
                        <Button
                          key={preset.label}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setAutoReplyMessage(preset.text);
                            setAutoReplyError("");
                          }}
                        >
                          Dùng {preset.label.toLowerCase()}
                        </Button>
                      ))}
                    </div>

                    {autoReplyError ? <FieldError>{autoReplyError}</FieldError> : null}
                  </CardContent>
                  <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    {autoReplyUpdatedAt ? (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Cập nhật lúc {formatDateTimeVi(autoReplyUpdatedAt)}
                      </span>
                    ) : (
                      <span />
                    )}
                    <Button type="submit" size="sm" disabled={autoReplySaving || autoReplyLoading}>
                      <Check className="size-4" aria-hidden="true" />
                      <span>{autoReplySaving ? "Đang lưu..." : "Lưu cài đặt"}</span>
                    </Button>
                  </CardFooter>
                </form>
              </Card>
            </section>

            <Separator />

            <section
              aria-labelledby="autoreply-preview-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="autoreply-preview-heading"
                    className="text-sm font-semibold text-foreground"
                  >
                    Xem trước tin nhắn
                  </h2>
                  <StatusBadge tone={autoReplyEnabled ? "success" : "neutral"}>
                    {autoReplyEnabled ? "Đang bật" : "Đang tắt"}
                  </StatusBadge>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Hiển thị giống tin nhắn tự động khách hàng nhận được trong hộp thư.
                </p>
              </div>

              <Card>
                <CardContent className="pt-4">
                  <div className="rounded-lg border border-border bg-muted/50 p-3.5">
                    <div className="mb-1 text-xs font-semibold text-muted-foreground">
                      {shopDisplayName}
                    </div>
                    <p className="text-sm leading-5 whitespace-pre-line text-foreground">
                      {autoReplyMessage.trim() ||
                        "Nhập lời chào ở trên để xem trước tin nhắn tự động."}
                    </p>
                  </div>
                </CardContent>
                <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[13px]">
                  <span className="text-muted-foreground">Hội thoại trực tiếp với khách hàng</span>
                  <Link href="/seller/chat" className="font-medium text-brand hover:underline">
                    Mở tin nhắn
                  </Link>
                </CardFooter>
              </Card>
            </section>

            <Separator />

            <section
              aria-labelledby="ai-suggest-reply-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="ai-suggest-reply-heading"
                    className="text-sm font-semibold text-foreground"
                  >
                    Gợi ý trả lời AI
                  </h2>
                  <StatusBadge tone={aiSuggestEnabled ? "success" : "neutral"}>
                    {aiSuggestEnabled ? "Đang bật" : "Đang tắt"}
                  </StatusBadge>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Gợi ý phương án phản hồi nhanh cho người bán trong hộp thư và theo dõi tỷ lệ chọn
                  dùng 30 ngày gần nhất.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={aiSuggestLoading}
                  onClick={() => void loadAiSuggestData()}
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  <span>{aiSuggestLoading ? "Đang tải..." : "Tải lại"}</span>
                </Button>
              </div>

              <Card>
                <CardContent className="space-y-4 pt-4">
                  {aiSuggestUnavailable && (
                    <Alert>
                      <Info className="size-4" aria-hidden="true" />
                      <AlertDescription>
                        Dịch vụ trợ lý AI hiện chưa phản hồi. Vui lòng thử lại sau.
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="flex min-h-11 items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">
                        Bật gợi ý trả lời AI trong hộp thư
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Khi tắt, khối gợi ý AI sẽ ẩn khỏi màn hình tin nhắn của cửa hàng.
                      </div>
                    </div>
                    <Switch
                      checked={aiSuggestEnabled}
                      disabled={aiSuggestLoading || aiSuggestSaving || aiSuggestUnavailable}
                      onCheckedChange={(checked) => void handleToggleAiSuggest(checked)}
                      aria-label="Bật hoặc tắt gợi ý trả lời AI trong hộp thư"
                    />
                  </div>

                  {aiSuggestError ? <FieldError>{aiSuggestError}</FieldError> : null}

                  <Separator />

                  <div className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-foreground">
                          Tỷ lệ chọn dùng (30 ngày)
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Tính trên lượt chọn nguyên văn và chỉnh sửa rồi gửi.
                        </div>
                      </div>
                      {aiSuggestStats ? (
                        <div className="text-right tabular-nums">
                          <div className="text-xl font-semibold text-foreground">
                            {formatAdoptionRatePct(aiSuggestStats.adoption_rate_pct)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {formatInt(aiSuggestStats.total_suggestions)} lượt gợi ý
                          </div>
                        </div>
                      ) : null}
                    </div>

                    {aiSuggestLoading && !aiSuggestLoaded ? (
                      <div className="grid grid-cols-3 gap-2">
                        <Skeleton className="h-14 w-full rounded-lg" />
                        <Skeleton className="h-14 w-full rounded-lg" />
                        <Skeleton className="h-14 w-full rounded-lg" />
                      </div>
                    ) : aiSuggestStatsError ? (
                      <p className="text-xs text-muted-foreground">{aiSuggestStatsError}</p>
                    ) : aiSuggestStats ? (
                      aiSuggestStats.total_suggestions === 0 ? (
                        <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                          Chưa có lượt gợi ý trả lời AI nào trong 30 ngày gần nhất.
                        </p>
                      ) : (
                        <dl className="grid grid-cols-3 gap-2 text-center tabular-nums">
                          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
                            <dt className="text-[11px] text-muted-foreground">Dùng nguyên văn</dt>
                            <dd className="mt-0.5 text-sm font-semibold text-foreground">
                              {formatInt(aiSuggestStats.accepted_count)}
                            </dd>
                          </div>
                          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
                            <dt className="text-[11px] text-muted-foreground">Chỉnh sửa rồi gửi</dt>
                            <dd className="mt-0.5 text-sm font-semibold text-foreground">
                              {formatInt(aiSuggestStats.edited_count)}
                            </dd>
                          </div>
                          <div className="rounded-lg border border-border bg-muted/40 p-2.5">
                            <dt className="text-[11px] text-muted-foreground">Bỏ qua</dt>
                            <dd className="mt-0.5 text-sm font-semibold text-foreground">
                              {formatInt(aiSuggestStats.dismissed_count)}
                            </dd>
                          </div>
                        </dl>
                      )
                    ) : null}
                  </div>
                </CardContent>
                <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  {aiSuggestUpdatedAt ? (
                    <span className="tabular-nums">
                      Cập nhật lúc {formatDateTimeVi(aiSuggestUpdatedAt)}
                    </span>
                  ) : (
                    <span>Áp dụng ngay trong hộp thư cửa hàng</span>
                  )}
                  <Link
                    href="/seller/chat"
                    className="text-[13px] font-medium text-brand hover:underline"
                  >
                    Mở tin nhắn
                  </Link>
                </CardFooter>
              </Card>
            </section>
          </TabsContent>

          <TabsContent value="violations" className="space-y-6">
            <section
              aria-labelledby="shop-violations-heading"
              className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="shop-violations-heading"
                    className="text-sm font-semibold text-foreground"
                  >
                    Vi phạm của cửa hàng
                  </h2>
                  <StatusBadge tone={violationsTotal > 0 ? "critical" : "success"}>
                    {violationsTotal > 0
                      ? `${formatInt(violationsTotal)} vi phạm`
                      : "Không có vi phạm"}
                  </StatusBadge>
                </div>
                <p className="text-[13px] leading-[18px] text-muted-foreground">
                  Lịch sử ghi nhận vi phạm vận hành như đăng sản phẩm thuộc danh mục hàng cấm hoặc
                  đơn hàng quá hạn xác nhận 48 giờ.
                </p>
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={violationsLoading}
                    onClick={() => void loadViolationsPage(violationsPage)}
                  >
                    <RefreshCw
                      className={cn("size-3.5", violationsLoading && "animate-spin")}
                      aria-hidden="true"
                    />
                    <span>{violationsLoading ? "Đang tải..." : "Làm mới"}</span>
                  </Button>
                </div>
              </div>

              <Card>
                <CardContent className="pt-4">
                  {violationsLoading ? (
                    <div
                      className="space-y-2.5"
                      role="status"
                      aria-label="Đang tải danh sách vi phạm..."
                    >
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                    </div>
                  ) : violationsError ? (
                    <ErrorState
                      title="Không thể tải danh sách vi phạm"
                      description={violationsError}
                      onRetry={() => void loadViolationsPage(violationsPage)}
                      className="shadow-none"
                    />
                  ) : violations.length === 0 ? (
                    <EmptyState
                      icon={ShieldAlert}
                      title="Chưa ghi nhận vi phạm nào"
                      description="Cửa hàng đang tuân thủ tốt quy định đăng bán sản phẩm và xử lý đơn hàng đúng hạn."
                      className="shadow-none"
                    />
                  ) : (
                    <ul className="space-y-3">
                      {violations.map((v) => {
                        const kindMeta = getShopViolationKindMeta(v.kind);
                        const refHref = getShopViolationRefHref(v, "seller");
                        const refLabel = getShopViolationRefLabel(v.ref_type);
                        return (
                          <li
                            key={v.id}
                            className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <StatusBadge tone={kindMeta.tone}>{kindMeta.label}</StatusBadge>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {v.created_at ? formatDateTimeVi(v.created_at) : "—"}
                              </span>
                            </div>
                            {v.note ? (
                              <p className="text-[13px] leading-5 text-foreground">{v.note}</p>
                            ) : null}
                            {v.ref_id ? (
                              <div className="text-xs text-muted-foreground tabular-nums">
                                {refHref ? (
                                  <Link
                                    href={refHref}
                                    className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                                  >
                                    <span>
                                      Xem {refLabel.toLowerCase()} ({v.ref_id.slice(0, 12)})
                                    </span>
                                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                                  </Link>
                                ) : (
                                  <span>
                                    {refLabel}: {v.ref_id.slice(0, 12)}
                                  </span>
                                )}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
                {violationsTotal > VIOLATIONS_PAGE_SIZE ? (
                  <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground tabular-nums">
                    <span>
                      Trang {formatInt(violationsPage)} /{" "}
                      {formatInt(Math.max(1, Math.ceil(violationsTotal / VIOLATIONS_PAGE_SIZE)))} ·
                      Tổng {formatInt(violationsTotal)} vi phạm
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={violationsLoading || violationsPage <= 1}
                        onClick={() => void loadViolationsPage(violationsPage - 1)}
                      >
                        Trang trước
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={
                          violationsLoading ||
                          violationsPage * VIOLATIONS_PAGE_SIZE >= violationsTotal
                        }
                        onClick={() => void loadViolationsPage(violationsPage + 1)}
                      >
                        Trang sau
                      </Button>
                    </div>
                  </CardFooter>
                ) : null}
              </Card>
            </section>
          </TabsContent>
        </Tabs>
      )}

      <AlertDialog
        open={Boolean(pendingPickupAddress)}
        onOpenChange={(open) => {
          if (!open && !pickupSaving) {
            setPendingPickupAddress(null);
            setPickupError("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xác nhận đổi địa chỉ kho lấy hàng</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2.5 text-sm text-muted-foreground">
                <p>Cửa hàng sẽ chuyển kho lấy hàng mặc định sang địa chỉ sau:</p>
                {pendingPickupAddress ? (
                  <div className="rounded-lg border border-border bg-muted/40 p-3 text-foreground">
                    <div className="font-medium">
                      {pendingPickupAddress.recipient_name} ·{" "}
                      <span className="tabular-nums">{pendingPickupAddress.recipient_phone}</span>
                    </div>
                    <div className="mt-1 text-[13px] text-muted-foreground">
                      {formatSellerAddressLine(pendingPickupAddress)}
                    </div>
                  </div>
                ) : null}
                <p className="text-xs text-foreground">{PICKUP_ADDRESS_EFFECT_NOTE}</p>
                {pickupError ? (
                  <p className="text-xs font-medium text-destructive" role="alert">
                    {pickupError}
                  </p>
                ) : null}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pickupSaving}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={pickupSaving}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmPickupAddress();
              }}
            >
              {pickupSaving ? "Đang cập nhật..." : "Xác nhận đổi kho"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function SellerProfileClient(props: SellerProfileClientProps) {
  return (
    <SellerSuspense>
      <SellerProfileContent {...props} />
    </SellerSuspense>
  );
}
