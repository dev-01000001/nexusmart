"use client";

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { PageContainer, PageHeader, StatusBadge } from "@/components/app";
import { useSession } from "@/components/SessionProvider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type { GwProvince, GwWard } from "@/features/commerce/types";
import type { SessionUser } from "@/lib/server/session";
import {
  canSubmitShopApplication,
  getShopStatusInfo,
  isShopInfoRequested,
} from "@/features/account/orderMeta";
import { resolveSellerShopTone } from "./ops/sellerTone";
import type { GwSellerShop } from "./sellerApiTypes";
import {
  KYC_MAX_BYTES,
  KYC_MAX_FILES,
  buildKycBffUrl,
  mapKycUploadError,
  normalizeKycContentType,
  parseKycDocKey,
} from "./sellerKycHelpers";
import { normalizeSellerAddressFromBff } from "./sellerPickupAddress";
import { validateShopRegisterInput } from "./sellerValidation";
import { formatSellerAddressLine, type SellerAddress } from "./sellerReturns";
import { useSellerContext } from "./SellerShell";
import {
  readSuggestSitesInput,
  suggestSitesInputError,
  withShopName,
  type SiteSuggestion,
} from "./site/siteSuggest";

/** Loaded on the first click. Not with `next/dynamic`: that draws nothing at first, even when it is loaded. */
type SiteUi = typeof import("./site/SiteSuggestDialog") &
  typeof import("./site/SiteThumbnail") &
  typeof import("./site/SiteCreatedDialog");

export interface SellerShopOnboardingProps {
  user: SessionUser;
  initialShop: GwSellerShop | null;
  initialAddresses: SellerAddress[];
  initialShopName?: string;
}

const APPROVAL_POLL_INTERVAL_MS = 30_000;
const APPROVAL_FOCUS_THROTTLE_MS = 3_000;

export function SellerShopOnboarding({
  user,
  initialShop,
  initialAddresses,
  initialShopName,
}: SellerShopOnboardingProps) {
  const router = useRouter();
  const { refreshSession } = useSession();
  const { showToast } = useSellerContext();

  const [shop, setShop] = useState<GwSellerShop | null>(initialShop);
  const [addresses, setAddresses] = useState<SellerAddress[]>(initialAddresses);

  // Registration / resubmission form fields (pre-filled from existing shop on REQUEST_INFO / REJECTED)
  const [name, setName] = useState(initialShop?.name ?? (initialShopName ?? "").trim());
  const [slug, setSlug] = useState(initialShop?.slug ?? "");
  const [contactPhone, setContactPhone] = useState(initialShop?.contact_phone || user.phone || "");
  const [pickupAddressId, setPickupAddressId] = useState(() => {
    const existing = initialShop?.pickup_address_id;
    if (existing && initialAddresses.some((a) => a.id === existing)) return existing;
    return initialAddresses.find((a) => a.is_default)?.id ?? initialAddresses[0]?.id ?? "";
  });
  const [businessLicenseDoc, setBusinessLicenseDoc] = useState(
    initialShop?.business_license_doc ?? ""
  );
  const [kycDocKeys, setKycDocKeys] = useState<string[]>(() => initialShop?.kyc_doc_keys ?? []);
  const [kycUploading, setKycUploading] = useState(false);
  const [kycError, setKycError] = useState<string | null>(null);
  const kycInputRef = useRef<HTMLInputElement | null>(null);
  const [description, setDescription] = useState(initialShop?.description ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Website suggested by AI (optional)
  const [style, setStyle] = useState("");
  const [site, setSite] = useState<SiteSuggestion | null>(null);
  // The card follows the shop name, and typing does not wait for it.
  const cardName = useDeferredValue(name);
  const card = useMemo(() => site && withShopName(site.config, cardName), [site, cardName]);
  const [createdSite, setCreatedSite] = useState<{
    shopName: string;
    config: SiteSuggestion["config"];
  } | null>(null);
  const [siteUi, setSiteUi] = useState<SiteUi | null>(null);
  const [suggestDialog, setSuggestDialog] = useState<"closed" | "opening" | "open">("closed");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const suggestButtonRef = useRef<HTMLButtonElement | null>(null);
  const statusRef = useRef<HTMLElement | null>(null);

  // Inline pickup address creation when user has no address yet (or wants to add one)
  const [showAddrForm, setShowAddrForm] = useState(initialAddresses.length === 0);
  const [provinces, setProvinces] = useState<GwProvince[]>([]);
  const [wards, setWards] = useState<GwWard[]>([]);
  const [provincesError, setProvincesError] = useState<string | null>(null);
  const [wardsError, setWardsError] = useState<string | null>(null);
  const [provincesRetrySeq, setProvincesRetrySeq] = useState(0);
  const [wardsRetrySeq, setWardsRetrySeq] = useState(0);
  const [addrRecipient, setAddrRecipient] = useState(user.fullName || "");
  const [addrPhone, setAddrPhone] = useState(user.phone || "");
  const [addrProvinceCode, setAddrProvinceCode] = useState("");
  const [addrWardCode, setAddrWardCode] = useState("");
  const [addrStreet, setAddrStreet] = useState("");
  const [addrSaving, setAddrSaving] = useState(false);
  const [addrError, setAddrError] = useState<string | null>(null);

  const refreshedOnceRef = useRef(false);
  const lastPollAtRef = useRef(0);
  const syncInFlightRef = useRef(false);

  const syncApprovedSessionOnce = useCallback(
    async (opts: { notify?: boolean } = {}) => {
      if (refreshedOnceRef.current || syncInFlightRef.current) return;
      refreshedOnceRef.current = true;
      syncInFlightRef.current = true;
      try {
        await api("/api/auth/refresh", { method: "POST" });
        await refreshSession().catch(() => null);
        if (opts.notify) {
          showToast("Cửa hàng đã được duyệt. Đang cập nhật Kênh Người Bán...");
        }
        if (typeof window !== "undefined") {
          window.location.replace("/seller?approved=1");
        } else {
          router.refresh();
        }
      } catch {
        // Keep the approved card visible so user can retry via "Bắt đầu bán hàng".
      } finally {
        syncInFlightRef.current = false;
      }
    },
    [refreshSession, router, showToast]
  );

  // If shop is ACTIVE in backend but JWT/session still lacks seller claims, refresh cookies once
  useEffect(() => {
    if (shop?.status === "ACTIVE" && (user.role !== "seller" || !user.shopId)) {
      void syncApprovedSessionOnce();
    }
  }, [shop?.status, user.role, user.shopId, syncApprovedSessionOnce]);

  // Lightweight polling while awaiting admin approval (30s interval + tab focus/visibility)
  useEffect(() => {
    if (shop?.status !== "PENDING") return;
    let active = true;

    const pollShopStatus = async (force: boolean) => {
      if (!active || syncInFlightRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const now = Date.now();
      if (!force && now - lastPollAtRef.current < APPROVAL_FOCUS_THROTTLE_MS) return;
      lastPollAtRef.current = now;
      try {
        const res = await api<{ shop: GwSellerShop | null }>("/api/shops/me");
        if (!active) return;
        const nextShop = res.shop ?? null;
        if (!nextShop) return;
        if (
          nextShop.status !== shop.status ||
          nextShop.rejection_reason !== shop.rejection_reason
        ) {
          setShop(nextShop);
        }
        if (nextShop.status === "ACTIVE") {
          await syncApprovedSessionOnce({ notify: true });
        }
      } catch {
        // Silent background check — user can still click manual refresh.
      }
    };

    const intervalId = window.setInterval(() => {
      void pollShopStatus(true);
    }, APPROVAL_POLL_INTERVAL_MS);

    const onFocus = () => {
      void pollShopStatus(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void pollShopStatus(false);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [shop?.status, shop?.rejection_reason, syncApprovedSessionOnce]);

  // Load provinces when address creation form opens
  useEffect(() => {
    if (!showAddrForm || provinces.length > 0) return;
    let active = true;
    setProvincesError(null);
    void api<{ provinces?: GwProvince[] }>("/api/shops/locations")
      .then((res) => {
        if (!active) return;
        const list = res.provinces ?? [];
        setProvinces(list);
        if (list.length === 0) {
          setProvincesError("Chưa tải được danh sách tỉnh/thành phố. Vui lòng thử lại.");
        }
      })
      .catch((err) => {
        if (!active) return;
        setProvinces([]);
        setProvincesError(
          getErrorMessage(err, "Không thể tải danh sách tỉnh/thành phố. Vui lòng thử lại.")
        );
      });
    return () => {
      active = false;
    };
  }, [showAddrForm, provinces.length, provincesRetrySeq]);

  useEffect(() => {
    if (!addrProvinceCode) {
      setWards([]);
      setAddrWardCode("");
      setWardsError(null);
      return;
    }
    let active = true;
    setWardsError(null);
    void api<{ wards?: GwWard[] }>(
      `/api/shops/locations?province_code=${encodeURIComponent(addrProvinceCode)}`
    )
      .then((res) => {
        if (!active) return;
        const list = res.wards ?? [];
        setWards(list);
        if (list.length === 0) {
          setWardsError("Chưa tải được danh sách phường/xã. Vui lòng thử lại.");
        }
      })
      .catch((err) => {
        if (!active) return;
        setWards([]);
        setWardsError(getErrorMessage(err, "Không thể tải danh sách phường/xã. Vui lòng thử lại."));
      });
    return () => {
      active = false;
    };
  }, [addrProvinceCode, wardsRetrySeq]);

  const handleCreateAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addrSaving) return;
    const province = provinces.find((p) => p.code === addrProvinceCode);
    const ward = wards.find((w) => w.code === addrWardCode);
    if (!addrRecipient.trim() || !addrPhone.trim() || !province || !ward || !addrStreet.trim()) {
      setAddrError(
        "Vui lòng nhập đầy đủ người liên hệ, số điện thoại, tỉnh/thành, phường/xã và địa chỉ kho."
      );
      return;
    }
    setAddrError(null);
    setAddrSaving(true);
    try {
      const res = await api<{ address?: unknown }>("/api/auth/addresses", {
        method: "POST",
        body: {
          recipient_name: addrRecipient.trim(),
          recipient_phone: addrPhone.trim(),
          province_code: province.code,
          province_name: province.name,
          ward_code: ward.code,
          ward_name: ward.name,
          street_address: addrStreet.trim(),
          is_default: addresses.length === 0,
        },
      });
      const created = normalizeSellerAddressFromBff(res.address);
      if (created) {
        setAddresses((prev) => [created, ...prev]);
        setPickupAddressId(created.id);
        setShowAddrForm(false);
        setAddrStreet("");
        showToast("Đã thêm địa chỉ kho lấy hàng.");
      }
    } catch (err) {
      setAddrError(getErrorMessage(err, "Không thể thêm địa chỉ kho. Vui lòng thử lại."));
    } finally {
      setAddrSaving(false);
    }
  };

  const handleUploadKycFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (fileList.length === 0 || kycUploading) return;

    const remainingSlots = KYC_MAX_FILES - kycDocKeys.length;
    if (remainingSlots <= 0) {
      setKycError(`Chỉ được tải lên tối đa ${KYC_MAX_FILES} tệp giấy tờ xác minh.`);
      return;
    }

    const batch = fileList.slice(0, remainingSlots);
    setKycError(null);
    setKycUploading(true);
    try {
      const added: string[] = [];
      for (const file of batch) {
        const mime = normalizeKycContentType(file.type);
        if (!mime) {
          setKycError("Chỉ hỗ trợ ảnh JPG, PNG hoặc tệp PDF.");
          break;
        }
        if (file.size <= 0) {
          setKycError("Tệp giấy tờ bị trống. Vui lòng chọn tệp khác.");
          break;
        }
        if (file.size > KYC_MAX_BYTES) {
          setKycError(mapKycUploadError(413, "PAYLOAD_TOO_LARGE"));
          break;
        }
        const res = await fetch("/api/seller/kyc-documents", {
          method: "POST",
          headers: { "Content-Type": mime },
          body: file,
          credentials: "same-origin",
        });
        const body = (await res.json().catch(() => null)) as {
          document?: { key?: string };
          error?: { code?: string; message?: string };
        } | null;
        if (!res.ok) {
          setKycError(body?.error?.message || mapKycUploadError(res.status, body?.error?.code));
          break;
        }
        const parsed = parseKycDocKey(body?.document?.key);
        if (!parsed) {
          setKycError("Không thể xác nhận tệp giấy tờ đã tải lên. Vui lòng thử lại.");
          break;
        }
        added.push(parsed.key);
      }
      if (added.length > 0) {
        setKycDocKeys((prev) => {
          const next = [...prev];
          for (const key of added) {
            if (!next.includes(key) && next.length < KYC_MAX_FILES) {
              next.push(key);
            }
          }
          return next;
        });
        showToast(
          added.length === 1
            ? "Đã tải lên tệp giấy tờ xác minh."
            : `Đã tải lên ${added.length} tệp giấy tờ xác minh.`
        );
      }
    } catch {
      setKycError("Mất kết nối khi tải tệp giấy tờ lên. Vui lòng kiểm tra mạng và thử lại.");
    } finally {
      setKycUploading(false);
    }
  };

  const handleRemoveKycKey = (keyToRemove: string) => {
    setKycDocKeys((prev) => prev.filter((k) => k !== keyToRemove));
    setKycError(null);
  };

  const handleSuggestSites = async () => {
    if (submitting || suggestDialog !== "closed") return;
    const inputError = suggestSitesInputError(
      readSuggestSitesInput({ shop_name: name, description, style })
    );
    setNameError(inputError);
    if (inputError) {
      // Only the name can be wrong: the other two fields stop at their maximum length.
      nameInputRef.current?.focus();
      return;
    }
    setSuggestDialog("opening");
    try {
      const [suggest, thumbnail, created] = await Promise.all([
        import("./site/SiteSuggestDialog"),
        import("./site/SiteThumbnail"),
        import("./site/SiteCreatedDialog"),
      ]);
      setSiteUi({ ...suggest, ...thumbnail, ...created });
      setSuggestDialog((now) => (now === "opening" ? "open" : now));
    } catch {
      setSuggestDialog("closed");
      showToast(
        "Không thể mở gợi ý AI. Vui lòng kiểm tra mạng và thử lại. Vẫn có thể gửi đăng ký mở cửa hàng."
      );
    }
  };

  const handleRegisterShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSuggestDialog("closed"); // Drops a dialog that is still loading.
    const siteConfig = site && withShopName(site.config, name);
    const validated = validateShopRegisterInput({
      name,
      slug,
      description,
      pickup_address_id: pickupAddressId,
      contact_phone: contactPhone,
      business_license_doc: businessLicenseDoc,
      kyc_doc_keys: kycDocKeys,
      site_config: siteConfig,
    });
    if (!validated.ok) {
      setFormError(validated.message);
      return;
    }
    const resubmitting = Boolean(shop && canSubmitShopApplication(shop));
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await api<{ shop: GwSellerShop }>("/api/shops/register", {
        method: "POST",
        body: validated.payload,
      });
      if (res.shop) {
        setShop(res.shop);
      }
      if (siteConfig && res.shop) {
        setCreatedSite({ shopName: validated.payload.name, config: siteConfig });
      } else {
        showToast(
          resubmitting
            ? "Đã nộp lại hồ sơ cửa hàng. Quản trị viên sẽ xem xét phê duyệt."
            : "Đã gửi hồ sơ đăng ký cửa hàng. Quản trị viên sẽ xem xét phê duyệt."
        );
      }
      router.refresh();
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Không thể gửi hồ sơ đăng ký cửa hàng. Vui lòng thử lại."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshShopStatus = useCallback(async () => {
    if (checkingStatus) return;
    setCheckingStatus(true);
    setFormError(null);
    try {
      const res = await api<{ shop: GwSellerShop | null }>("/api/shops/me");
      const nextShop = res.shop ?? null;
      setShop(nextShop);
      if (nextShop && canSubmitShopApplication(nextShop)) {
        setName((prev) => prev || nextShop.name || "");
        setSlug((prev) => prev || nextShop.slug || "");
        setContactPhone((prev) => prev || nextShop.contact_phone || "");
        setBusinessLicenseDoc((prev) => prev || nextShop.business_license_doc || "");
        setKycDocKeys((prev) => (prev.length > 0 ? prev : (nextShop.kyc_doc_keys ?? [])));
        setDescription((prev) => prev || nextShop.description || "");
        if (nextShop.pickup_address_id) {
          setPickupAddressId((prev) => prev || nextShop.pickup_address_id);
        }
      }
      if (nextShop?.status === "ACTIVE") {
        refreshedOnceRef.current = false;
        await syncApprovedSessionOnce({ notify: true });
      } else {
        showToast("Đã cập nhật trạng thái hồ sơ cửa hàng.");
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setShop(null);
      } else {
        setFormError(
          getErrorMessage(err, "Không thể kiểm tra trạng thái cửa hàng. Vui lòng thử lại.")
        );
      }
    } finally {
      setCheckingStatus(false);
    }
  }, [checkingStatus, showToast, syncApprovedSessionOnce]);

  const handleStartSelling = async () => {
    if (user.role !== "seller" || !user.shopId) {
      await api("/api/auth/refresh", { method: "POST" }).catch(() => {});
      await refreshSession().catch(() => null);
    }
    if (typeof window !== "undefined") {
      window.location.assign("/seller");
    } else {
      router.push("/seller");
    }
  };

  const infoRequested = isShopInfoRequested(shop);
  const canSubmit = canSubmitShopApplication(shop);
  const isResubmitting = Boolean(shop && canSubmit);
  const statusMeta = shop ? getShopStatusInfo(shop.status, shop.rejection_reason) : null;
  const shopTone = shop ? resolveSellerShopTone(shop.status, shop.rejection_reason) : "neutral";
  const isPlainPending = Boolean(shop && shop.status === "PENDING" && !infoRequested);
  const isRejected = shop?.status === "REJECTED";
  const isActive = shop?.status === "ACTIVE";
  const reasonText = (shop?.rejection_reason ?? "").trim();

  return (
    <PageContainer size="settings">
      <PageHeader
        title={isActive ? "Cửa hàng đã được duyệt" : shop ? "Hồ sơ cửa hàng" : "Mở cửa hàng"}
        subtitle={
          isActive
            ? "Cửa hàng đã sẵn sàng hoạt động trên NexusMart."
            : "Hoàn tất thông tin cửa hàng và địa chỉ kho lấy hàng để quản trị viên duyệt mở bán."
        }
        badges={
          shop && statusMeta ? <StatusBadge tone={shopTone}>{statusMeta.label}</StatusBadge> : null
        }
        primaryAction={
          isActive ? (
            user.role === "seller" && user.shopId ? (
              <Button size="sm" asChild>
                <Link href="/seller">
                  <span>Bắt đầu bán hàng</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={() => void handleStartSelling()}>
                <span>Bắt đầu bán hàng</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Button>
            )
          ) : shop ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={checkingStatus}
              onClick={() => void handleRefreshShopStatus()}
            >
              <RefreshCw
                className={checkingStatus ? "size-4 animate-spin" : "size-4"}
                aria-hidden="true"
              />
              <span>{checkingStatus ? "Đang kiểm tra..." : "Kiểm tra lại trạng thái"}</span>
            </Button>
          ) : null
        }
      />

      {shop && statusMeta ? (
        <section
          ref={statusRef}
          tabIndex={-1}
          aria-label="Trạng thái phê duyệt cửa hàng"
          className="space-y-4 outline-none"
        >
          {isActive ? (
            <Alert role="status" className="border-badge-success-ink/25 bg-badge-success-bg/50">
              <CheckCircle2 className="size-4 text-badge-success-ink" aria-hidden="true" />
              <AlertTitle>Cửa hàng đã được duyệt</AlertTitle>
              <AlertDescription className="space-y-3 text-foreground">
                <p>
                  Cửa hàng <strong>{shop.name}</strong> đã được kích hoạt. Có thể bắt đầu đăng bán
                  sản phẩm, thiết lập website cửa hàng và xử lý đơn hàng ngay bây giờ.
                </p>
                <div>
                  {user.role === "seller" && user.shopId ? (
                    <Button size="sm" asChild>
                      <Link href="/seller">
                        <span>Bắt đầu bán hàng</span>
                        <ArrowRight className="size-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : (
                    <Button type="button" size="sm" onClick={() => void handleStartSelling()}>
                      <span>Bắt đầu bán hàng</span>
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          ) : null}

          {infoRequested ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>Yêu cầu bổ sung thông tin: {reasonText}</AlertTitle>
              <AlertDescription>{statusMeta.description}</AlertDescription>
            </Alert>
          ) : null}

          {isRejected ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>
                Hồ sơ cửa hàng chưa được duyệt{reasonText ? `: ${reasonText}` : "."}
              </AlertTitle>
              <AlertDescription>{statusMeta.description}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <CardTitle>{shop.name}</CardTitle>
              <StatusBadge tone={shopTone}>{statusMeta.label}</StatusBadge>
            </CardHeader>
            <CardContent className="space-y-4">
              {isPlainPending ? (
                <p className="text-sm text-muted-foreground">
                  Hồ sơ mở cửa hàng đã được ghi nhận và đang chờ quản trị viên xét duyệt. Trang sẽ
                  tự động cập nhật khi cửa hàng được duyệt, hoặc chọn Kiểm tra lại trạng thái.
                </p>
              ) : null}
              {isActive ? (
                <p className="text-sm text-muted-foreground">
                  Cửa hàng đã được duyệt và sẵn sàng hoạt động. Chọn Bắt đầu bán hàng để vào trang
                  Tổng quan Kênh Người Bán.
                </p>
              ) : null}

              <dl className="grid grid-cols-1 gap-2.5 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Số điện thoại liên hệ</dt>
                  <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                    {shop.contact_phone || "—"}
                  </dd>
                </div>
                {shop.business_license_doc ? (
                  <div>
                    <dt className="text-xs text-muted-foreground">Giấy phép kinh doanh</dt>
                    <dd className="mt-0.5 font-medium text-foreground">
                      {shop.business_license_doc}
                    </dd>
                  </div>
                ) : null}
                {(shop.kyc_doc_keys?.length ?? 0) > 0 ? (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Tệp giấy tờ xác minh đã nộp</dt>
                    <dd className="mt-1 flex flex-wrap gap-2">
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
                    </dd>
                  </div>
                ) : null}
                {shop.created_at ? (
                  <div>
                    <dt className="text-xs text-muted-foreground">Ngày gửi hồ sơ</dt>
                    <dd className="mt-0.5 text-foreground tabular-nums">
                      {formatDateTimeVi(shop.created_at)}
                    </dd>
                  </div>
                ) : null}
                {shop.description ? (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted-foreground">Mô tả</dt>
                    <dd className="mt-0.5 text-foreground">{shop.description}</dd>
                  </div>
                ) : null}
              </dl>

              {!canSubmit && formError ? (
                <p className="text-sm font-medium text-destructive" role="alert">
                  {formError}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </section>
      ) : null}

      {canSubmit ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                {isResubmitting ? "Cập nhật và nộp lại hồ sơ" : "Thông tin cửa hàng"}
              </h2>
              <p className="text-sm text-muted-foreground">
                Hồ sơ sẽ được quản trị viên duyệt trước khi mở bán. Tên cửa hàng và số điện thoại
                hiển thị trên hóa đơn giao hàng.
              </p>
            </div>

            <Card>
              <CardContent>
                <form
                  onSubmit={(e) => void handleRegisterShop(e)}
                  aria-label={
                    isResubmitting
                      ? "Biểu mẫu cập nhật và nộp lại hồ sơ cửa hàng"
                      : "Biểu mẫu đăng ký mở cửa hàng"
                  }
                  className="space-y-4"
                >
                  <FieldGroup className="gap-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Field data-invalid={Boolean(nameError) || undefined}>
                        <FieldLabel htmlFor="shop-reg-name">Tên cửa hàng</FieldLabel>
                        <Input
                          ref={nameInputRef}
                          id="shop-reg-name"
                          type="text"
                          value={name}
                          onChange={(e) => {
                            setName(e.target.value);
                            setNameError(null);
                          }}
                          placeholder="Ví dụ: Gốm Sứ Bát Tràng"
                          maxLength={120}
                          required
                          aria-invalid={Boolean(nameError) || undefined}
                          aria-describedby={nameError ? "shop-reg-name-error" : undefined}
                        />
                        {nameError ? (
                          <FieldError id="shop-reg-name-error">{nameError}</FieldError>
                        ) : null}
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="shop-reg-phone">Số điện thoại liên hệ</FieldLabel>
                        <Input
                          id="shop-reg-phone"
                          type="tel"
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          placeholder="Ví dụ: 0912345678"
                          maxLength={20}
                          required
                        />
                      </Field>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="shop-reg-slug">
                          Đường dẫn cửa hàng (tùy chọn)
                        </FieldLabel>
                        <Input
                          id="shop-reg-slug"
                          type="text"
                          value={slug}
                          onChange={(e) => setSlug(e.target.value)}
                          placeholder="cua-hang-cua-ban"
                          maxLength={80}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="shop-reg-license">Giấy phép kinh doanh</FieldLabel>
                        <Input
                          id="shop-reg-license"
                          type="text"
                          value={businessLicenseDoc}
                          onChange={(e) => setBusinessLicenseDoc(e.target.value)}
                          placeholder="Mã số hoặc ghi chú hồ sơ"
                          maxLength={500}
                          required={kycDocKeys.length === 0}
                        />
                      </Field>
                    </div>

                    <Field>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <FieldLabel htmlFor="shop-reg-kyc-files">
                          Tệp giấy tờ xác minh (giấy phép kinh doanh / CCCD)
                        </FieldLabel>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {kycDocKeys.length}/{KYC_MAX_FILES} tệp
                        </span>
                      </div>
                      <input
                        ref={kycInputRef}
                        id="shop-reg-kyc-files"
                        type="file"
                        accept="image/jpeg,image/png,application/pdf"
                        multiple
                        className="sr-only"
                        disabled={kycUploading || kycDocKeys.length >= KYC_MAX_FILES}
                        onChange={(e) => void handleUploadKycFiles(e)}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={kycUploading || kycDocKeys.length >= KYC_MAX_FILES}
                          onClick={() => kycInputRef.current?.click()}
                        >
                          <Upload className="size-4" aria-hidden="true" />
                          <span>
                            {kycUploading
                              ? "Đang tải tệp lên..."
                              : "Tải tệp giấy tờ (JPG, PNG, PDF)"}
                          </span>
                        </Button>
                      </div>
                      <FieldDescription>
                        Hỗ trợ ảnh JPG, PNG hoặc tệp PDF (tối đa 5 MB/tệp, tối đa {KYC_MAX_FILES}{" "}
                        tệp). Tệp được lưu riêng tư, chỉ chủ cửa hàng và quản trị viên thẩm định xem
                        được.
                      </FieldDescription>
                      {kycError ? <FieldError role="alert">{kycError}</FieldError> : null}
                      {kycDocKeys.length > 0 ? (
                        <ul className="space-y-2 pt-1">
                          {kycDocKeys.map((key, idx) => {
                            const parsed = parseKycDocKey(key);
                            const viewUrl = buildKycBffUrl(key, "seller");
                            const downloadUrl = buildKycBffUrl(key, "seller", { download: true });
                            if (!parsed || !viewUrl || !downloadUrl) return null;
                            return (
                              <li
                                key={key}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 p-2.5"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  {parsed.isImage ? (
                                    <img
                                      src={viewUrl}
                                      alt={`Tệp giấy tờ #${idx + 1}`}
                                      className="size-10 shrink-0 rounded-md border border-border bg-card object-cover"
                                    />
                                  ) : (
                                    <span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground">
                                      <FileText className="size-4" aria-hidden="true" />
                                    </span>
                                  )}
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-medium text-foreground">
                                      Tệp xác minh #{idx + 1} ({parsed.ext.toUpperCase()})
                                    </div>
                                    <div className="truncate text-xs text-muted-foreground tabular-nums">
                                      {parsed.filename}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {parsed.isImage ? (
                                    <Button variant="outline" size="xs" asChild>
                                      <a href={viewUrl} target="_blank" rel="noopener noreferrer">
                                        <ExternalLink className="size-3.5" aria-hidden="true" />
                                        <span>Xem</span>
                                      </a>
                                    </Button>
                                  ) : (
                                    <Button variant="outline" size="xs" asChild>
                                      <a href={downloadUrl}>
                                        <Download className="size-3.5" aria-hidden="true" />
                                        <span>Tải xuống</span>
                                      </a>
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label={`Xóa tệp xác minh #${idx + 1}`}
                                    onClick={() => handleRemoveKycKey(key)}
                                  >
                                    <Trash2
                                      className="size-3.5 text-destructive"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </Field>

                    <Field>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <FieldLabel htmlFor="shop-reg-pickup">Địa chỉ kho lấy hàng</FieldLabel>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => setShowAddrForm((prev) => !prev)}
                        >
                          {showAddrForm ? (
                            <X className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Plus className="size-3.5" aria-hidden="true" />
                          )}
                          <span>{showAddrForm ? "Đóng biểu mẫu địa chỉ" : "Thêm địa chỉ kho"}</span>
                        </Button>
                      </div>
                      {addresses.length > 0 ? (
                        <Select value={pickupAddressId} onValueChange={setPickupAddressId}>
                          <SelectTrigger id="shop-reg-pickup" className="w-full bg-card">
                            <SelectValue placeholder="Chọn địa chỉ kho lấy hàng" />
                          </SelectTrigger>
                          <SelectContent>
                            {addresses.map((addr) => (
                              <SelectItem key={addr.id} value={addr.id}>
                                {addr.recipient_name} · {addr.recipient_phone} —{" "}
                                {formatSellerAddressLine(addr)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <FieldDescription>
                          Tài khoản chưa có địa chỉ kho. Vui lòng tạo địa chỉ kho lấy hàng bên dưới
                          trước khi gửi đăng ký.
                        </FieldDescription>
                      )}
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="shop-reg-desc">Mô tả cửa hàng (tùy chọn)</FieldLabel>
                      <Textarea
                        id="shop-reg-desc"
                        rows={3}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Ngành hàng chính và thông tin giới thiệu ngắn..."
                        maxLength={1000}
                      />
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="shop-reg-style">
                        Phong cách website (tùy chọn)
                      </FieldLabel>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input
                          id="shop-reg-style"
                          type="text"
                          value={style}
                          aria-describedby={site ? undefined : "shop-reg-style-help"}
                          onChange={(e) => setStyle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter") return;
                            e.preventDefault();
                            if (!e.nativeEvent.isComposing) void handleSuggestSites();
                          }}
                          placeholder="Ví dụ: mộc mạc, ấm, nhiều ảnh sản phẩm"
                          maxLength={200}
                          className="h-10 md:h-9"
                        />
                        <Button
                          ref={suggestButtonRef}
                          type="button"
                          variant="outline"
                          className="h-10 md:h-9"
                          aria-describedby={site ? "shop-reg-site" : undefined}
                          onClick={() => void handleSuggestSites()}
                        >
                          <Sparkles className="size-4" aria-hidden="true" />
                          <span>
                            {suggestDialog === "opening"
                              ? "Đang mở..."
                              : site
                                ? "Đổi mẫu"
                                : "Gợi ý bằng AI"}
                          </span>
                        </Button>
                      </div>
                      {siteUi && site && card ? (
                        <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/35 p-3 sm:flex-row">
                          <div className="w-40 shrink-0">
                            <siteUi.SiteThumbnail
                              shopName={card.theme.brand_name}
                              config={card}
                              height={100}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p id="shop-reg-site" className="text-sm font-medium text-foreground">
                              Mẫu {site.template_name}
                            </p>
                            <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                              {site.reason}
                            </p>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="mt-2 h-10 md:h-8"
                              onClick={() => {
                                setSite(null);
                                suggestButtonRef.current?.focus();
                              }}
                            >
                              Bỏ chọn
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <FieldDescription id="shop-reg-style-help">
                          {isResubmitting
                            ? "Mẫu đã gửi lần trước (nếu có) được giữ nguyên, kể cả tên cửa hàng cũ. Chọn gợi ý mới để thay."
                            : "AI chọn mẫu hợp với cửa hàng và viết sẵn lời giới thiệu. Có thể xem trước khi dùng hoặc bỏ qua bước này."}
                        </FieldDescription>
                      )}
                    </Field>
                  </FieldGroup>

                  {formError ? <FieldError role="alert">{formError}</FieldError> : null}

                  <div className="flex justify-end pt-1">
                    <Button type="submit" size="sm" disabled={submitting || !pickupAddressId}>
                      <Check className="size-4" aria-hidden="true" />
                      <span>
                        {submitting
                          ? "Đang gửi hồ sơ..."
                          : isResubmitting
                            ? "Nộp lại hồ sơ cửa hàng"
                            : "Gửi đăng ký mở cửa hàng"}
                      </span>
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>

          {showAddrForm ? (
            <>
              <Separator />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div className="space-y-1">
                  <h2 className="text-sm font-semibold text-foreground">
                    Thêm địa chỉ kho lấy hàng
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    Dùng để đơn vị vận chuyển đến lấy hàng và tính phí vận chuyển chính xác theo 2
                    cấp hành chính.
                  </p>
                </div>

                <Card>
                  <CardHeader>
                    <CardTitle>Địa chỉ kho mới</CardTitle>
                    <CardDescription>
                      Điền đầy đủ người liên hệ và địa chỉ thực tế của kho.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(e) => void handleCreateAddress(e)}
                      aria-label="Thêm địa chỉ kho lấy hàng"
                      className="space-y-4"
                    >
                      <FieldGroup className="gap-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="addr-name">Người liên hệ kho</FieldLabel>
                            <Input
                              id="addr-name"
                              type="text"
                              value={addrRecipient}
                              onChange={(e) => setAddrRecipient(e.target.value)}
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="addr-phone">Số điện thoại kho</FieldLabel>
                            <Input
                              id="addr-phone"
                              type="tel"
                              value={addrPhone}
                              onChange={(e) => setAddrPhone(e.target.value)}
                              required
                            />
                          </Field>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <Field>
                            <FieldLabel htmlFor="addr-prov">Tỉnh/Thành phố</FieldLabel>
                            <Select
                              value={addrProvinceCode || undefined}
                              onValueChange={(val) => {
                                setAddrProvinceCode(val);
                                setAddrWardCode("");
                              }}
                            >
                              <SelectTrigger id="addr-prov" className="w-full bg-card">
                                <SelectValue placeholder="Chọn tỉnh/thành phố" />
                              </SelectTrigger>
                              <SelectContent>
                                {provinces.map((p) => (
                                  <SelectItem key={p.code} value={p.code}>
                                    {p.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {provincesError ? (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <FieldError role="alert">{provincesError}</FieldError>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => setProvincesRetrySeq((n) => n + 1)}
                                >
                                  Thử lại
                                </Button>
                              </div>
                            ) : null}
                          </Field>
                          <Field>
                            <FieldLabel htmlFor="addr-ward">Phường/Xã</FieldLabel>
                            <Select
                              value={addrWardCode || undefined}
                              onValueChange={setAddrWardCode}
                              disabled={!addrProvinceCode}
                            >
                              <SelectTrigger id="addr-ward" className="w-full bg-card">
                                <SelectValue placeholder="Chọn phường/xã" />
                              </SelectTrigger>
                              <SelectContent>
                                {wards.map((w) => (
                                  <SelectItem key={w.code} value={w.code}>
                                    {w.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {wardsError ? (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <FieldError role="alert">{wardsError}</FieldError>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => setWardsRetrySeq((n) => n + 1)}
                                >
                                  Thử lại
                                </Button>
                              </div>
                            ) : null}
                          </Field>
                        </div>

                        <Field>
                          <FieldLabel htmlFor="addr-street">Số nhà, tên đường</FieldLabel>
                          <Input
                            id="addr-street"
                            type="text"
                            value={addrStreet}
                            onChange={(e) => setAddrStreet(e.target.value)}
                            placeholder="Ví dụ: 120 Nguyễn Trãi"
                            required
                          />
                        </Field>
                      </FieldGroup>

                      {addrError ? <FieldError role="alert">{addrError}</FieldError> : null}

                      <div className="flex flex-wrap justify-end gap-2 pt-1">
                        {addresses.length > 0 ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setShowAddrForm(false)}
                          >
                            Hủy
                          </Button>
                        ) : null}
                        <Button type="submit" size="sm" disabled={addrSaving}>
                          {addrSaving ? "Đang lưu..." : "Lưu địa chỉ kho"}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </div>
            </>
          ) : null}

          {siteUi && suggestDialog === "open" ? (
            <siteUi.SiteSuggestDialog
              shopName={name.trim()}
              description={description}
              style={style}
              onChoose={setSite}
              onClose={() => {
                setSuggestDialog("closed");
                suggestButtonRef.current?.focus({ preventScroll: true });
              }}
            />
          ) : null}
        </>
      ) : null}

      {siteUi && createdSite ? (
        <siteUi.SiteCreatedDialog
          shopName={createdSite.shopName}
          config={createdSite.config}
          onClose={() => {
            setCreatedSite(null);
            statusRef.current?.focus();
          }}
        />
      ) : null}
    </PageContainer>
  );
}
