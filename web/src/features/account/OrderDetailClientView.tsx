"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  MessageCircle,
  PackageSearch,
  Plus,
  Printer,
  Star,
} from "lucide-react";
import type { Product } from "@/data/products";
import type {
  GatewayAddress,
  GatewayProductReview,
  GatewayRefund,
  GatewayReturnRequest,
  GatewayShipment,
} from "@/lib/gateway-types";
import { ApiError, api } from "@/lib/api";
import {
  GATEWAY_ORDER_STATUS_LABELS,
  formatCarrierLabel,
  formatDateTimeVi,
  formatSignedVnd,
  formatVnd,
} from "@/lib/format";
import {
  isAddressPreviewStale,
  isAddressUpdateInProgressError,
  translateAddressUpdateError,
} from "@/lib/a8-types";
import {
  applyTopLevelAddressFeeQuoteB26,
  buildPendingAddressSurchargeHref,
  canBuyerUpdateOrderAddressB26,
  classifyAddressUpdatePreviewB26,
  extractSurchargePaymentInfo,
  type SurchargePaymentInfo,
  type UpdateOrderAddressResponseB26,
} from "./orderAddressUpdateB26";
import { dispatchOpenSiteChat } from "@/features/chat/chatEvents";
import { readCheckoutWarnings } from "@/features/checkout/helpers";
import { useStore } from "@/context/StoreContext";
import { DetailLayout } from "@/components/app/DetailLayout";
import { EmptyState } from "@/components/app/EmptyState";
import { ErrorState } from "@/components/app/ErrorState";
import { InvoiceDownloadButton } from "@/components/app/InvoiceDownloadButton";
import { MediaUploader } from "@/components/app/MediaUploader";
import { USER_MEDIA_UPLOAD_ENDPOINT } from "@/components/app/mediaUploadUtils";
import { Money } from "@/components/app/Money";
import { StatusBadge } from "@/components/app/StatusBadge";
import { Timeline, type TimelineItem } from "@/components/app/Timeline";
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
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ProductAddonStrip } from "@/features/commerce/ProductAddonStrip";
import { RetryPaymentBox } from "@/features/commerce/RetryPaymentBox";
import {
  extractActiveAwaitingTopupPaymentId,
  resolveOrderContinuePaymentHref,
} from "@/features/commerce/paymentSseLifecycle";
import { formatAddressLine, splitVariantParts } from "@/features/commerce/cartEnrich";
import { usePageStateParam } from "@/features/commerce/usePageStateParam";
import { resolveDeletedTargetState } from "@/features/site/deletedTargetCopy";
import {
  MAX_REVIEW_COMMENT_LEN,
  MAX_REVIEW_IMAGES,
  canReviewOrderStatus,
  createEmptyReviewDraft,
  isOrderItemReviewed,
  isReviewRatingSelected,
  parseSafeReviewImageUrl,
  validateReviewDraft,
  type ReviewDraft,
} from "@/features/product/reviewHelpers";
import { cn } from "@/lib/utils";
import {
  shouldAutoOpenNewAddressForm,
  upsertOrderAddressOption,
  type AddressView,
  type GwProvince,
} from "./accountTypes";
import {
  resolveListMutation,
  resolveReturnRequest,
  resolveReturnWizardSubmitAction,
} from "./orderReturnSync";
import {
  buildOrderDetailNextPath,
  reorderLines,
  shouldPromptAutoReorder,
} from "./orderReorderHelpers";
import { useReorder } from "./useReorder";
import {
  CONFIRM_RECEIVED_DIALOG_COPY,
  canCloseConfirmReceivedDialog,
  canOpenConfirmReceivedDialog,
} from "./orderConfirmReceived";
import type { OrderView } from "./orderView";
import { EvidenceImageUploader } from "./EvidenceImageUploader";
import {
  EVIDENCE_MAX_COUNT,
  INITIAL_BUYER_RETURN_REASON,
  SELECT_RETURN_REASON_HINT,
  buildEvidenceDownloadPath,
  canAdvanceReturnWizardStep,
  findSelectableExchangeSkuOption,
  formatExchangeSkuOptionText,
  getBuyerReturnCopy,
  getBuyerReturnStatusDescription,
  getDefaultExchangeSkuId,
  getReturnTypeLabel,
  getSelectableExchangeSkuOptions,
  isBuyerReturnReasonSelected,
  normalizeReturnType,
  type ExchangeSkuOption,
  type ReturnRequestB09Fields,
  type ReturnRequestType,
  type UploadedEvidenceItem,
} from "./orderReturnExchangeB09";
import { buildReturnConfirmationSummary } from "./returnRequestSummary";
import {
  createRefundBankEditDraft,
  getBuyerRefundLegLabel,
  hasSavedRefundBankAccount,
  resolveRefundBankAccountMode,
  resolveRefundBankName,
  submitRefundBankAccountForLegs,
  summarizeBuyerOrderRefunds,
  type RefundBankDraft,
} from "./refundBankAccountView";
import {
  VN_BANK_OPTIONS,
  buildShippingLabelHref,
  canRequestRedelivery,
  canSubmitBuyerRefundBankAccount,
  getBuyerOrderDetailStatusMeta,
  getPaymentMethodLabel,
  getPaymentStatusInfo,
  getRefundStatusInfo,
  getReturnFeeBearerLabel,
  getReturnStatusInfo,
  getShipmentStatusInfo,
  hasOrderInvoice,
  hasPendingBankTransferRefund,
  isRefundOnlyReturn,
  isWalletRefund,
  localizeRefundReason,
  needsVietQrPayment,
  normalizeEnumSuffix,
  parseSafeEvidenceUrl,
  resolveBuyerReturnRefundSummary,
  resolveShippingInTransitGuidance,
  shouldShowSeparatePaymentBadge,
  validateBankAccountNumber,
} from "./orderMeta";
import {
  SITE_PAGE_CONTAINER,
  badgeToneToStatusTone,
  getReturnLifecycleProgress,
  orderStatusTone,
  paymentStatusTone,
  refundStatusTone,
  returnStatusTone,
  shipmentStatusTone,
} from "./ui/siteStatus";

const AccountAddressForm = dynamic(
  () => import("./AccountAddressForm").then((mod) => mod.AccountAddressForm),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-3 py-2" aria-busy="true" aria-label="Đang tải biểu mẫu địa chỉ">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    ),
  }
);

function buildOrderSteps(backendStatus: string): Array<{ key: string; label: string }> {
  const norm = backendStatus.toUpperCase();
  return [
    {
      key: "CONFIRMED",
      label:
        norm === "PENDING"
          ? GATEWAY_ORDER_STATUS_LABELS.PENDING
          : GATEWAY_ORDER_STATUS_LABELS.CONFIRMED,
    },
    { key: "PREPARING", label: GATEWAY_ORDER_STATUS_LABELS.PREPARING },
    { key: "SHIPPING", label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING },
    {
      key: "DELIVERED",
      label:
        norm === "COMPLETED"
          ? GATEWAY_ORDER_STATUS_LABELS.COMPLETED
          : GATEWAY_ORDER_STATUS_LABELS.DELIVERED,
    },
  ];
}

function getOrderStepIndex(backendStatus: string): number {
  switch (backendStatus.toUpperCase()) {
    case "PENDING":
    case "CONFIRMED":
      return 0;
    case "PREPARING":
      return 1;
    case "SHIPPING":
      return 2;
    case "DELIVERED":
    case "COMPLETED":
      return 3;
    default:
      return -1;
  }
}

const CANCEL_REASONS = [
  "Đổi địa chỉ nhận hàng",
  "Đổi phân loại hoặc số lượng khác",
  "Quên áp mã giảm giá",
  "Không còn nhu cầu mua",
];

const RETURN_REASONS = [
  "Sản phẩm lỗi hoặc hư hỏng",
  "Giao sai sản phẩm hoặc phân loại",
  "Không đúng mô tả",
  "Thiếu hàng hoặc phụ kiện",
  "Không vừa kích cỡ",
  "Lý do khác",
];

const RETURN_WIZARD_STEPS = [
  { id: 1, label: "Lý do" },
  { id: 2, label: "Bằng chứng" },
  { id: 3, label: "Xác nhận" },
] as const;

function getVietnamTodayIso(): string {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  return vnNow.toISOString().slice(0, 10);
}

function DetailLoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Đang tải đơn hàng">
      <Skeleton className="h-8 w-56" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-52 w-full rounded-xl" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export interface OrderDetailClientViewProps {
  brandName: string;
  orderId: string;
  initialOrder: OrderView | null;
  suggestedProducts: Product[];
  initialShipment?: GatewayShipment | null;
  initialReturnShipment?: GatewayShipment | null;
  initialReturnRequest?: GatewayReturnRequest | null;
  initialRefunds?: GatewayRefund[];
  initialReviews?: GatewayProductReview[];
  initialAddresses?: GatewayAddress[];
  exchangeOptions?: ExchangeSkuOption[];
  initialError?: string | null;
  chatEnabled?: boolean;
  autoReorder?: boolean;
}

function OrderDetailInner({
  brandName,
  orderId,
  initialOrder,
  suggestedProducts,
  initialShipment = null,
  initialReturnShipment = null,
  initialReturnRequest = null,
  initialRefunds = [],
  initialReviews = [],
  initialAddresses = [],
  exchangeOptions = [],
  initialError = null,
  chatEnabled = true,
  autoReorder = false,
}: OrderDetailClientViewProps) {
  const router = useRouter();
  const viewState = usePageStateParam();
  const { showToast } = useStore();
  const { reorder, reorderingId } = useReorder();
  const reordering = reorderingId !== null;

  const [order, setOrder] = useState<OrderView | null>(initialOrder);
  const [shipment, setShipment] = useState<GatewayShipment | null>(initialShipment);
  const [returnShipment, setReturnShipment] = useState<GatewayShipment | null>(
    initialReturnShipment
  );
  const [returnRequest, setReturnRequest] = useState<GatewayReturnRequest | null>(
    initialReturnRequest
  );
  const [refunds, setRefunds] = useState<GatewayRefund[]>(initialRefunds);
  const [reviews, setReviews] = useState<GatewayProductReview[]>(initialReviews);
  const [addresses, setAddresses] = useState<GatewayAddress[]>(initialAddresses);
  const [awaitingTopupPaymentId, setAwaitingTopupPaymentId] = useState<string | null>(null);

  const prevOrderIdRef = useRef(orderId);
  const prevInitialOrderRef = useRef(initialOrder);
  const prevInitialShipmentRef = useRef(initialShipment);
  const prevInitialReturnShipmentRef = useRef(initialReturnShipment);
  const prevInitialReturnRequestRef = useRef(initialReturnRequest);
  const prevInitialRefundsRef = useRef(initialRefunds);
  const prevInitialReviewsRef = useRef(initialReviews);
  const prevInitialAddressesRef = useRef(initialAddresses);
  const orderReloadSeqRef = useRef(0);

  const reloadOrder = useCallback(async () => {
    const targetOrderId = order?.id || orderId;
    if (!targetOrderId) return;
    const seq = ++orderReloadSeqRef.current;
    try {
      const res = await api<{ order?: OrderView | null }>(
        `/api/orders/${encodeURIComponent(targetOrderId)}`,
        { retryOn401: false }
      );
      if (seq !== orderReloadSeqRef.current) return;
      if (res?.order) {
        setOrder(res.order);
      }
    } catch {
      // Fallback to Next.js Server Component refresh below
    } finally {
      if (seq === orderReloadSeqRef.current) {
        router.refresh();
      }
    }
  }, [order?.id, orderId, router]);

  useEffect(() => {
    const orderChanged = prevOrderIdRef.current !== orderId;
    prevOrderIdRef.current = orderId;

    if (orderChanged || prevInitialOrderRef.current !== initialOrder) {
      prevInitialOrderRef.current = initialOrder;
      setOrder((prev) => (orderChanged ? initialOrder : (initialOrder ?? prev)));
      if (orderChanged) {
        setAwaitingTopupPaymentId(null);
        setConfirmReceivedOpen(false);
        setReturnReason(INITIAL_BUYER_RETURN_REASON);
        setBankFormByRefund({});
        setBankFeedbackByRefund({});
      }
    }
    if (orderChanged || prevInitialShipmentRef.current !== initialShipment) {
      prevInitialShipmentRef.current = initialShipment;
      setShipment((prev) => (orderChanged ? initialShipment : (initialShipment ?? prev)));
    }
    if (orderChanged || prevInitialReturnShipmentRef.current !== initialReturnShipment) {
      prevInitialReturnShipmentRef.current = initialReturnShipment;
      setReturnShipment((prev) =>
        orderChanged ? initialReturnShipment : (initialReturnShipment ?? prev)
      );
    }
    if (orderChanged || prevInitialReturnRequestRef.current !== initialReturnRequest) {
      prevInitialReturnRequestRef.current = initialReturnRequest;
      setReturnRequest((prev) =>
        orderChanged ? initialReturnRequest : (initialReturnRequest ?? prev)
      );
    }
    if (orderChanged || prevInitialRefundsRef.current !== initialRefunds) {
      prevInitialRefundsRef.current = initialRefunds;
      setRefunds((prev) => (orderChanged || initialRefunds.length > 0 ? initialRefunds : prev));
    }
    if (orderChanged || prevInitialReviewsRef.current !== initialReviews) {
      prevInitialReviewsRef.current = initialReviews;
      setReviews((prev) => (orderChanged || initialReviews.length > 0 ? initialReviews : prev));
    }
    if (orderChanged || prevInitialAddressesRef.current !== initialAddresses) {
      prevInitialAddressesRef.current = initialAddresses;
      setAddresses((prev) =>
        orderChanged || initialAddresses.length > 0 ? initialAddresses : prev
      );
      if (orderChanged) {
        setSelectedNewAddrId(initialAddresses[0]?.id ?? "");
      } else {
        setSelectedNewAddrId((prev) => prev || initialAddresses[0]?.id || "");
      }
    }
  }, [
    orderId,
    initialOrder,
    initialShipment,
    initialReturnShipment,
    initialReturnRequest,
    initialRefunds,
    initialReviews,
    initialAddresses,
  ]);

  // Cancel & confirm
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmReceivedOpen, setConfirmReceivedOpen] = useState(false);
  const [reorderConfirmOpen, setReorderConfirmOpen] = useState(false);
  const promptedReorderKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!autoReorder) {
      promptedReorderKeyRef.current = null;
      setReorderConfirmOpen(false);
      return;
    }
    if (shouldPromptAutoReorder(order, autoReorder) && promptedReorderKeyRef.current !== orderId) {
      promptedReorderKeyRef.current = orderId;
      setReorderConfirmOpen(true);
    }
  }, [autoReorder, order, orderId]);

  // Return request creation Sheet wizard (3 guided steps, singular POST /api/orders/[id]/return)
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [returnWizardStep, setReturnWizardStep] = useState<1 | 2 | 3>(1);
  const [returnType, setReturnType] = useState<ReturnRequestType>("REFUND");
  const [exchangeSkuId, setExchangeSkuId] = useState<string>(() =>
    getDefaultExchangeSkuId(exchangeOptions)
  );
  const [returnReason, setReturnReason] = useState<string>(INITIAL_BUYER_RETURN_REASON);
  const [returnDetail, setReturnDetail] = useState("");
  const [returnEvidenceItems, setReturnEvidenceItems] = useState<UploadedEvidenceItem[]>([]);
  const [submittingReturn, setSubmittingReturn] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  // Return escalate & additional evidence
  const [escalateReason, setEscalateReason] = useState("");
  const [escalateEvidenceItems, setEscalateEvidenceItems] = useState<UploadedEvidenceItem[]>([]);
  const [escalating, setEscalating] = useState(false);
  const [escalateFeedback, setEscalateFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  const [extraEvidenceNote, setExtraEvidenceNote] = useState("");
  const [extraEvidenceItems, setExtraEvidenceItems] = useState<UploadedEvidenceItem[]>([]);
  const [submittingExtraEvidence, setSubmittingExtraEvidence] = useState(false);
  const [extraEvidenceFeedback, setExtraEvidenceFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Redelivery
  const [redeliveryDate, setRedeliveryDate] = useState<string>(() => getVietnamTodayIso());
  const [redeliveryNote, setRedeliveryNote] = useState("");
  const [submittingRedelivery, setSubmittingRedelivery] = useState(false);
  const [redeliveryFeedback, setRedeliveryFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Refunds bank account submission:
  // - Single shared form applies to all pending VietQR legs without a saved bank account yet (T27j).
  // - Per-leg `bankFormByRefund` is used only when editing an already-saved leg via "Sửa" (L10).
  const [sharedBankDraft, setSharedBankDraft] = useState<RefundBankDraft>(() =>
    createRefundBankEditDraft(null, initialOrder?.buyerName)
  );
  const [submittingSharedBank, setSubmittingSharedBank] = useState(false);
  const [sharedBankFeedback, setSharedBankFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [bankFormByRefund, setBankFormByRefund] = useState<Record<string, RefundBankDraft>>({});
  const [submittingBankRefundId, setSubmittingBankRefundId] = useState<string | null>(null);
  const [bankFeedbackByRefund, setBankFeedbackByRefund] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  // Product reviews (keyed by order_item_id)
  const [reviewDraftByItem, setReviewDraftByItem] = useState<Record<string, ReviewDraft>>({});
  const [submittingReviewItemId, setSubmittingReviewItemId] = useState<string | null>(null);
  const [reviewErrorByItem, setReviewErrorByItem] = useState<Record<string, string>>({});

  // Pre-pickup shipping address update
  const [addressEditOpen, setAddressEditOpen] = useState(false);
  const [addAddressOpen, setAddAddressOpen] = useState(false);
  const [provinces, setProvinces] = useState<GwProvince[]>([]);
  const [loadingProvinces, setLoadingProvinces] = useState(false);
  const [provincesError, setProvincesError] = useState<string | null>(null);
  const [selectedNewAddrId, setSelectedNewAddrId] = useState<string>(initialAddresses[0]?.id ?? "");
  const [addrPreview, setAddrPreview] = useState<UpdateOrderAddressResponseB26 | null>(null);
  const [addrPreviewForId, setAddrPreviewForId] = useState<string>("");
  const [pendingSurcharge, setPendingSurcharge] = useState<SurchargePaymentInfo | null>(null);
  const [acceptFeeIncrease, setAcceptFeeIncrease] = useState<boolean>(false);
  const [loadingAddrPreview, setLoadingAddrPreview] = useState<boolean>(false);
  const [submittingAddrUpdate, setSubmittingAddrUpdate] = useState<boolean>(false);
  const [addressInProgressLock, setAddressInProgressLock] = useState<boolean>(false);
  const [checkoutWarnings, setCheckoutWarnings] = useState<string[]>([]);
  const [addrUpdateFeedback, setAddrUpdateFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const loadProvincesForAddressForm = useCallback(async () => {
    setLoadingProvinces(true);
    setProvincesError(null);
    try {
      const res = await api<{ provinces?: GwProvince[] }>("/api/checkout/locations", {
        retryOn401: false,
      });
      setProvinces(res.provinces ?? []);
    } catch (err) {
      setProvincesError(
        err instanceof ApiError
          ? err.message
          : "Không thể tải danh sách tỉnh/thành phố lúc này. Vui lòng thử lại."
      );
    } finally {
      setLoadingProvinces(false);
    }
  }, []);

  useEffect(() => {
    if (!addressEditOpen || !addAddressOpen) return;
    if (provinces.length > 0 || loadingProvinces || provincesError) return;
    void loadProvincesForAddressForm();
  }, [
    addressEditOpen,
    addAddressOpen,
    provinces.length,
    loadingProvinces,
    provincesError,
    loadProvincesForAddressForm,
  ]);

  const handleOrderAddressAdded = (saved: AddressView) => {
    const merged = upsertOrderAddressOption(addresses, saved);
    setAddresses(merged.addresses);
    setSelectedNewAddrId(merged.selectedAddressId);
    setAddrPreview(null);
    setAddrPreviewForId("");
    setAcceptFeeIncrease(false);
    setAddrUpdateFeedback(null);
    setAddAddressOpen(false);
    showToast("Đã lưu địa chỉ mới. Bấm Xem trước phí vận chuyển mới để cập nhật đơn hàng.");
  };

  useEffect(() => {
    if (order?.id) {
      setCheckoutWarnings(readCheckoutWarnings({ orderId: order.id }));
    }
  }, [order?.id]);

  const copyValue = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Đã sao chép ${label}.`);
    } catch {
      showToast(`Không thể sao chép ${label}. Vui lòng thử lại.`);
    }
  };

  const handleReorder = async () => {
    if (order) await reorder(order, buildOrderDetailNextPath(order.id, autoReorder));
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setCancelError(null);
    setCancelling(true);
    try {
      const res = await api<{ order: OrderView }>(
        `/api/orders/${encodeURIComponent(order.id)}/cancel`,
        { method: "POST", body: { reason: cancelReason } }
      );
      setOrder(res.order);
      showToast(`Đã hủy đơn hàng ${res.order.orderCode}.`);
      router.refresh();
    } catch (err) {
      setCancelError(
        err instanceof ApiError
          ? err.message
          : "Không thể hủy đơn hàng lúc này. Vui lòng thử lại sau."
      );
    } finally {
      setCancelling(false);
    }
  };

  const handleConfirmReceived = async () => {
    if (!order || confirming) return;
    setConfirmError(null);
    setConfirming(true);
    try {
      const res = await api<{ order: OrderView }>(
        `/api/orders/${encodeURIComponent(order.id)}/confirm-received`,
        { method: "POST" }
      );
      setOrder(res.order);
      showToast("Đã xác nhận nhận hàng.");
      router.refresh();
    } catch (err) {
      setConfirmError(
        err instanceof ApiError ? err.message : "Không thể xác nhận lúc này. Vui lòng thử lại sau."
      );
    } finally {
      setConfirming(false);
      setConfirmReceivedOpen(false);
    }
  };

  const handleAdvanceReturnStep = () => {
    if (returnWizardStep === 1) {
      if (!isBuyerReturnReasonSelected(returnReason)) {
        setReturnError("Vui lòng chọn lý do trả hàng.");
        return;
      }
      if (
        returnType === "EXCHANGE" &&
        !findSelectableExchangeSkuOption(exchangeOptions, exchangeSkuId)
      ) {
        setReturnError("Vui lòng chọn phân loại sản phẩm thay thế để đổi hàng.");
        return;
      }
      if (returnDetail.trim().length < 5) {
        setReturnError("Vui lòng mô tả tình trạng sản phẩm (tối thiểu 5 ký tự).");
        return;
      }
      setReturnError(null);
      setReturnWizardStep(2);
      return;
    }
    if (returnWizardStep === 2) {
      setReturnError(null);
      setReturnWizardStep(3);
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || submittingReturn) return;
    if (resolveReturnWizardSubmitAction(returnWizardStep) !== "submit") {
      handleAdvanceReturnStep();
      return;
    }
    if (!isBuyerReturnReasonSelected(returnReason)) {
      setReturnError("Vui lòng chọn lý do trả hàng.");
      setReturnWizardStep(1);
      return;
    }
    if (
      returnType === "EXCHANGE" &&
      !findSelectableExchangeSkuOption(exchangeOptions, exchangeSkuId)
    ) {
      setReturnError("Vui lòng chọn phân loại sản phẩm thay thế để đổi hàng.");
      setReturnWizardStep(1);
      return;
    }
    const cleanNote = returnDetail.trim();
    if (cleanNote.length < 5) {
      setReturnError("Vui lòng mô tả tình trạng sản phẩm (tối thiểu 5 ký tự).");
      setReturnWizardStep(1);
      return;
    }

    const submittedReturnType = returnType;
    const submittedCopy = getBuyerReturnCopy(submittedReturnType);
    const combinedReason = `${returnReason}. ${cleanNote}`.slice(0, 500);
    setReturnError(null);
    setSubmittingReturn(true);
    try {
      const res = await api<{
        return_request?: GatewayReturnRequest | null;
        return_request_id?: string;
        order?: OrderView | null;
      }>(`/api/orders/${encodeURIComponent(order.id)}/return`, {
        method: "POST",
        body: {
          reason: combinedReason,
          return_type: submittedReturnType,
          ...(submittedReturnType === "EXCHANGE" ? { exchange_sku_id: exchangeSkuId } : {}),
          evidence_keys: returnEvidenceItems.map((it) => it.key),
        },
      });
      const resolvedReturnRequest = await resolveReturnRequest(res.return_request, () =>
        api<{ return_request?: GatewayReturnRequest | null }>(
          `/api/orders/${encodeURIComponent(order.id)}/return`
        )
      );
      if (resolvedReturnRequest) {
        setReturnRequest(resolvedReturnRequest);
      }
      if (res.order) {
        setOrder(res.order);
      } else {
        setOrder((prev) =>
          prev
            ? {
                ...prev,
                status: "yeu_cau_tra_hang",
                backendStatus: "RETURN_REQUESTED",
                canRequestReturn: false,
                canConfirmReceived: false,
              }
            : prev
        );
      }
      setReturnType("REFUND");
      setExchangeSkuId(getDefaultExchangeSkuId(exchangeOptions));
      setReturnReason(INITIAL_BUYER_RETURN_REASON);
      setReturnDetail("");
      setReturnEvidenceItems([]);
      setReturnWizardStep(1);
      setReturnSheetOpen(false);
      showToast(submittedCopy.submitSuccessToast(brandName));
      router.refresh();
    } catch (err) {
      setReturnError(err instanceof ApiError ? err.message : submittedCopy.submitErrorFallback);
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleEscalateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !returnRequest || escalating) return;
    const cleanReason = escalateReason.trim();
    if (cleanReason.length < 6) {
      setEscalateFeedback({
        ok: false,
        message: "Vui lòng nêu rõ lý do khiếu nại (tối thiểu 6 ký tự).",
      });
      return;
    }
    setEscalateFeedback(null);
    setEscalating(true);
    try {
      const res = await api<{ return_request?: GatewayReturnRequest | null }>(
        `/api/returns/${encodeURIComponent(returnRequest.id)}/escalate`,
        {
          method: "POST",
          body: {
            reason: cleanReason.slice(0, 1000),
            evidence_keys: escalateEvidenceItems.map((it) => it.key),
          },
        }
      );
      const resolvedReturnRequest = await resolveReturnRequest(res.return_request, () =>
        api<{ return_request?: GatewayReturnRequest | null }>(
          `/api/orders/${encodeURIComponent(order.id)}/return`
        )
      );
      if (resolvedReturnRequest) {
        setReturnRequest(resolvedReturnRequest);
      }
      setEscalateReason("");
      setEscalateEvidenceItems([]);
      setEscalateFeedback({ ok: true, message: "Đã gửi khiếu nại lên NexusMart." });
      const activeReturnExtras = returnRequest as GatewayReturnRequest & ReturnRequestB09Fields;
      showToast(getBuyerReturnCopy(activeReturnExtras.return_type).escalateSuccessToast);
      router.refresh();
    } catch (err) {
      setEscalateFeedback({
        ok: false,
        message:
          err instanceof ApiError
            ? err.message
            : "Không thể gửi khiếu nại lúc này. Vui lòng thử lại sau.",
      });
    } finally {
      setEscalating(false);
    }
  };

  const handleSubmitExtraEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || !returnRequest || submittingExtraEvidence) return;
    if (extraEvidenceItems.length === 0 && extraEvidenceNote.trim().length < 5) {
      setExtraEvidenceFeedback({
        ok: false,
        message: "Vui lòng nhập ghi chú (tối thiểu 5 ký tự) hoặc tải lên ít nhất 1 ảnh bằng chứng.",
      });
      return;
    }
    setExtraEvidenceFeedback(null);
    setSubmittingExtraEvidence(true);
    try {
      const res = await api<{ return_request?: GatewayReturnRequest | null }>(
        `/api/returns/${encodeURIComponent(returnRequest.id)}/evidence`,
        {
          method: "POST",
          body: {
            note: extraEvidenceNote.trim(),
            evidence_keys: extraEvidenceItems.map((it) => it.key),
          },
        }
      );
      const resolvedReturnRequest = await resolveReturnRequest(res.return_request, () =>
        api<{ return_request?: GatewayReturnRequest | null }>(
          `/api/orders/${encodeURIComponent(order.id)}/return`
        )
      );
      if (resolvedReturnRequest) {
        setReturnRequest(resolvedReturnRequest);
      }
      setExtraEvidenceNote("");
      setExtraEvidenceItems([]);
      setExtraEvidenceFeedback({ ok: true, message: "Đã bổ sung bằng chứng." });
      showToast("Đã gửi bằng chứng bổ sung.");
      router.refresh();
    } catch (err) {
      setExtraEvidenceFeedback({
        ok: false,
        message:
          err instanceof ApiError
            ? err.message
            : "Không thể gửi bằng chứng bổ sung lúc này. Vui lòng thử lại sau.",
      });
    } finally {
      setSubmittingExtraEvidence(false);
    }
  };

  const handleRequestRedelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || submittingRedelivery) return;
    setRedeliveryFeedback(null);
    setSubmittingRedelivery(true);
    try {
      const res = await api<{ shipment?: GatewayShipment }>(
        `/api/orders/${encodeURIComponent(order.id)}/redelivery`,
        {
          method: "POST",
          body: {
            preferred_date: redeliveryDate || undefined,
            note: redeliveryNote.trim() || undefined,
          },
        }
      );
      if (res.shipment) setShipment(res.shipment);
      setRedeliveryNote("");
      setRedeliveryFeedback({
        ok: true,
        message: "Đã gửi yêu cầu giao lại cho đơn vị vận chuyển.",
      });
      showToast("Đã gửi yêu cầu giao lại.");
      router.refresh();
    } catch (err) {
      setRedeliveryFeedback({
        ok: false,
        message:
          err instanceof ApiError
            ? err.message
            : "Không thể gửi yêu cầu giao lại lúc này. Vui lòng thử lại sau.",
      });
    } finally {
      setSubmittingRedelivery(false);
    }
  };

  const handleStartEditRefundBankAccount = (rf: GatewayRefund) => {
    setBankFormByRefund((prev) => ({
      ...prev,
      [rf.refund_id]: createRefundBankEditDraft(rf, order?.buyerName),
    }));
    setBankFeedbackByRefund((prev) => {
      if (!prev[rf.refund_id]) return prev;
      const next = { ...prev };
      delete next[rf.refund_id];
      return next;
    });
  };

  const handleCancelEditRefundBankAccount = (refundId: string) => {
    setBankFormByRefund((prev) => {
      if (!prev[refundId]) return prev;
      const next = { ...prev };
      delete next[refundId];
      return next;
    });
    setBankFeedbackByRefund((prev) => {
      if (!prev[refundId]) return prev;
      const next = { ...prev };
      delete next[refundId];
      return next;
    });
  };

  const handleSubmitSharedRefundBankAccount = async (
    e: React.FormEvent,
    targetLegs: ReadonlyArray<GatewayRefund>
  ) => {
    e.preventDefault();
    if (!order || submittingSharedBank || targetLegs.length === 0) return;
    const cleanNum = sharedBankDraft.accountNumber.replace(/\s+/g, "").trim();
    const cleanName = sharedBankDraft.accountName.trim();
    if (!validateBankAccountNumber(cleanNum)) {
      setSharedBankFeedback({
        ok: false,
        message: "Số tài khoản ngân hàng cần gồm 6–19 chữ số.",
      });
      return;
    }
    if (cleanName.length < 2) {
      setSharedBankFeedback({
        ok: false,
        message: "Vui lòng nhập đầy đủ tên chủ tài khoản nhận hoàn tiền.",
      });
      return;
    }

    setSubmittingSharedBank(true);
    setSharedBankFeedback(null);
    try {
      const result = await submitRefundBankAccountForLegs(
        targetLegs,
        {
          bank_code: sharedBankDraft.bankCode,
          bank_account_number: cleanNum,
          bank_account_name: cleanName,
        },
        async (leg, payload) => {
          const res = await api<{ refund?: GatewayRefund | null }>(
            `/api/refunds/${encodeURIComponent(leg.refund_id)}/bank-account`,
            {
              method: "POST",
              body: {
                order_id: order.id,
                bank_code: payload.bank_code,
                bank_account_number: payload.bank_account_number,
                bank_account_name: payload.bank_account_name,
              },
            }
          );
          return res.refund;
        },
        (err) =>
          err instanceof ApiError
            ? err.message
            : "Không thể lưu tài khoản ngân hàng lúc này. Vui lòng thử lại sau."
      );

      if (result.succeededIds.length > 0) {
        if (Object.keys(result.updatedById).length === result.succeededIds.length) {
          setRefunds((prev) => prev.map((item) => result.updatedById[item.refund_id] ?? item));
        } else {
          try {
            const refreshed = await api<{ items?: GatewayRefund[]; refunds?: GatewayRefund[] }>(
              `/api/orders/${encodeURIComponent(order.id)}/refunds?page=1&page_size=50`
            );
            const nextList = refreshed?.items ?? refreshed?.refunds;
            if (Array.isArray(nextList)) {
              setRefunds(nextList);
            }
          } catch {
            setRefunds((prev) => prev.map((item) => result.updatedById[item.refund_id] ?? item));
          }
        }
      }

      if (result.allSucceeded) {
        setSharedBankDraft((prev) => ({ ...prev, accountNumber: "" }));
        setSharedBankFeedback(null);
        showToast(
          targetLegs.length > 1
            ? `Đã lưu thông tin tài khoản hoàn tiền cho ${targetLegs.length} lệnh.`
            : "Đã lưu thông tin tài khoản hoàn tiền."
        );
        router.refresh();
      } else {
        setSharedBankFeedback({
          ok: false,
          message:
            result.errorMessage ??
            "Không thể lưu tài khoản ngân hàng cho tất cả lệnh hoàn. Vui lòng thử lại.",
        });
      }
    } finally {
      setSubmittingSharedBank(false);
    }
  };

  const handleSubmitRefundBankAccount = async (e: React.FormEvent, rf: GatewayRefund) => {
    e.preventDefault();
    const refundId = rf.refund_id;
    if (!order || submittingBankRefundId) return;
    const draft = bankFormByRefund[refundId] ?? createRefundBankEditDraft(rf, order.buyerName);
    const cleanNum = draft.accountNumber.replace(/\s+/g, "").trim();
    const cleanName = draft.accountName.trim();
    if (!validateBankAccountNumber(cleanNum)) {
      setBankFeedbackByRefund((prev) => ({
        ...prev,
        [refundId]: { ok: false, message: "Số tài khoản ngân hàng cần gồm 6–19 chữ số." },
      }));
      return;
    }
    if (cleanName.length < 2) {
      setBankFeedbackByRefund((prev) => ({
        ...prev,
        [refundId]: {
          ok: false,
          message: "Vui lòng nhập đầy đủ tên chủ tài khoản nhận hoàn tiền.",
        },
      }));
      return;
    }

    setSubmittingBankRefundId(refundId);
    setBankFeedbackByRefund((prev) => {
      const next = { ...prev };
      delete next[refundId];
      return next;
    });
    try {
      const res = await api<{ refund?: GatewayRefund | null }>(
        `/api/refunds/${encodeURIComponent(refundId)}/bank-account`,
        {
          method: "POST",
          body: {
            order_id: order.id,
            bank_code: draft.bankCode,
            bank_account_number: cleanNum,
            bank_account_name: cleanName,
          },
        }
      );
      const nextRefunds = await resolveListMutation(
        res.refund,
        refunds,
        (item) => item.refund_id === refundId,
        async () => {
          const fallback = await api<{ items?: GatewayRefund[]; refunds?: GatewayRefund[] }>(
            `/api/orders/${encodeURIComponent(order.id)}/refunds?page=1&page_size=50`
          );
          return fallback?.items ?? fallback?.refunds;
        }
      );
      setRefunds(nextRefunds);
      setBankFormByRefund((prev) => {
        if (!prev[refundId]) return prev;
        const next = { ...prev };
        delete next[refundId];
        return next;
      });
      setBankFeedbackByRefund((prev) => {
        if (!prev[refundId]) return prev;
        const next = { ...prev };
        delete next[refundId];
        return next;
      });
      showToast("Đã lưu thông tin tài khoản hoàn tiền.");
      router.refresh();
    } catch (err) {
      setBankFeedbackByRefund((prev) => ({
        ...prev,
        [refundId]: {
          ok: false,
          message:
            err instanceof ApiError
              ? err.message
              : "Không thể lưu tài khoản ngân hàng lúc này. Vui lòng thử lại sau.",
        },
      }));
    } finally {
      setSubmittingBankRefundId(null);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent, orderItemId: string) => {
    e.preventDefault();
    if (!order || submittingReviewItemId) return;
    const draft = reviewDraftByItem[orderItemId] ?? createEmptyReviewDraft();
    const validated = validateReviewDraft(draft);
    if (!validated.ok) {
      setReviewErrorByItem((prev) => ({
        ...prev,
        [orderItemId]: validated.error,
      }));
      return;
    }

    setSubmittingReviewItemId(orderItemId);
    setReviewErrorByItem((prev) => {
      const next = { ...prev };
      delete next[orderItemId];
      return next;
    });
    try {
      const res = await api<{ review?: GatewayProductReview | null }>(
        `/api/orders/${encodeURIComponent(order.id)}/reviews`,
        {
          method: "POST",
          body: {
            order_item_id: orderItemId,
            rating: validated.rating,
            comment: validated.comment,
            image_urls: validated.imageUrls,
          },
        }
      );
      const nextReviews = await resolveListMutation(
        res.review,
        reviews,
        (existing) =>
          Boolean(
            (res.review?.id && existing.id === res.review.id) ||
            (res.review?.order_item_id && existing.order_item_id === res.review.order_item_id)
          ),
        async () => {
          const fallback = await api<{ reviews?: GatewayProductReview[] }>(
            `/api/orders/${encodeURIComponent(order.id)}/reviews`
          );
          return fallback?.reviews;
        }
      );
      setReviews(nextReviews);
      showToast("Cảm ơn bạn đã gửi đánh giá sản phẩm.");
      router.refresh();
    } catch (err) {
      setReviewErrorByItem((prev) => ({
        ...prev,
        [orderItemId]:
          err instanceof ApiError
            ? err.message
            : "Không thể gửi đánh giá lúc này. Vui lòng thử lại sau.",
      }));
    } finally {
      setSubmittingReviewItemId(null);
    }
  };

  const handlePreviewAddressUpdate = async () => {
    if (!order || !selectedNewAddrId || loadingAddrPreview) return;
    setAddrUpdateFeedback(null);
    setAcceptFeeIncrease(false);
    setLoadingAddrPreview(true);
    try {
      const res = await api<UpdateOrderAddressResponseB26>(
        `/api/orders/${encodeURIComponent(order.id)}/address`,
        {
          method: "PATCH",
          body: { address_id: selectedNewAddrId, preview_only: true },
        }
      );
      setAddrPreview(res);
      setAddrPreviewForId(selectedNewAddrId);
    } catch (err) {
      setAddrPreview(null);
      setAddrPreviewForId("");
      if (isAddressUpdateInProgressError(err)) {
        setAddressInProgressLock(true);
      }
      setAddrUpdateFeedback({ ok: false, message: translateAddressUpdateError(err) });
    } finally {
      setLoadingAddrPreview(false);
    }
  };

  const handleConfirmAddressUpdate = async () => {
    if (
      !order ||
      !addrPreview ||
      !selectedNewAddrId ||
      submittingAddrUpdate ||
      addressInProgressLock
    )
      return;
    if (isAddressPreviewStale(addrPreviewForId, selectedNewAddrId)) {
      setAddrUpdateFeedback({
        ok: false,
        message:
          "Địa chỉ đã thay đổi sau khi xem trước. Vui lòng chọn lại Xem trước phí vận chuyển mới.",
      });
      return;
    }
    const cls = classifyAddressUpdatePreviewB26({
      paymentMethod: order.paymentMethodRaw,
      paymentStatus: order.paymentStatusRaw,
      orderStatus: order.backendStatus,
      preview: addrPreview,
    });
    if (cls === "prepaid_increase_blocked") {
      setAddrUpdateFeedback({
        ok: false,
        message:
          "Phí vận chuyển mới cao hơn đơn hàng đã thanh toán trước. Hiện chưa hỗ trợ thu thêm phụ phí.",
      });
      return;
    }
    if ((cls === "cod_increase" || cls === "pending_online_increase") && !acceptFeeIncrease) {
      setAddrUpdateFeedback({
        ok: false,
        message: "Vui lòng xác nhận đồng ý chênh lệch phí vận chuyển trước khi cập nhật.",
      });
      return;
    }

    const acceptFee =
      cls === "prepaid_surcharge_required"
        ? true
        : cls === "cod_increase" || cls === "pending_online_increase"
          ? acceptFeeIncrease
          : false;

    setAddrUpdateFeedback(null);
    setSubmittingAddrUpdate(true);
    try {
      const res = await api<UpdateOrderAddressResponseB26>(
        `/api/orders/${encodeURIComponent(order.id)}/address`,
        {
          method: "PATCH",
          body: {
            address_id: selectedNewAddrId,
            preview_only: false,
            accept_fee_increase: acceptFee,
            expected_new_shipping_fee_vnd: addrPreview.new_shipping_fee_vnd,
          },
        }
      );
      const surcharge = extractSurchargePaymentInfo(res);
      if (surcharge) {
        setPendingSurcharge(surcharge);
        setOrder((prev) =>
          prev ? { ...prev, pendingAddressChangePaymentId: surcharge.paymentId } : prev
        );
        setAddrPreview(null);
        setAddrPreviewForId("");
        setAcceptFeeIncrease(false);
        setAddrUpdateFeedback({
          ok: true,
          message: `Đã tạo giao dịch phụ phí ${formatVnd(surcharge.amountVnd)}. Địa chỉ cũ được giữ nguyên cho tới khi bạn hoàn tất thanh toán phụ phí.`,
        });
        showToast("Vui lòng thanh toán khoản phụ phí để hoàn tất đổi địa chỉ.");
        return;
      }
      if (res.resolved_address) {
        setOrder((prev) =>
          prev
            ? {
                ...prev,
                buyerName: res.resolved_address!.recipient_name,
                buyerPhone: res.resolved_address!.recipient_phone,
                shippingAddress: formatAddressLine(
                  res.resolved_address!.street_address,
                  res.resolved_address!.ward_name,
                  res.resolved_address!.province_name
                ),
                shippingFee: res.new_shipping_fee_vnd,
                total: res.new_total_payable_vnd,
              }
            : prev
        );
      }
      setPendingSurcharge(null);
      setAddrPreview(null);
      setAddrPreviewForId("");
      setAddrUpdateFeedback({ ok: true, message: "Đã cập nhật địa chỉ nhận hàng cho đơn hàng." });
      showToast("Đã cập nhật địa chỉ nhận hàng.");
      router.refresh();
    } catch (err) {
      if (isAddressUpdateInProgressError(err)) {
        setAddressInProgressLock(true);
      }
      if (err instanceof ApiError && err.code === "ADDRESS_FEE_CHANGED" && err.quote) {
        const updatedPreview = applyTopLevelAddressFeeQuoteB26({ quote: err.quote }, addrPreview);
        if (updatedPreview) {
          setAddrPreview(updatedPreview);
          setAcceptFeeIncrease(false);
        }
      }
      setAddrUpdateFeedback({ ok: false, message: translateAddressUpdateError(err) });
    } finally {
      setSubmittingAddrUpdate(false);
    }
  };

  const renderBreadcrumb = () => (
    <Breadcrumb className="w-full">
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <Link href="/orders">Đơn hàng của tôi</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage className="whitespace-nowrap tabular-nums">
            {order?.orderCode ?? orderId}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );

  if (viewState === "loading") {
    return (
      <div className={cn(SITE_PAGE_CONTAINER, "space-y-4")}>
        {renderBreadcrumb()}
        <DetailLoadingSkeleton />
      </div>
    );
  }

  if (viewState === "error" || initialError) {
    return (
      <div className={cn(SITE_PAGE_CONTAINER, "space-y-4")}>
        {renderBreadcrumb()}
        <ErrorState
          headingAs="h1"
          title="Không thể tải chi tiết đơn hàng"
          description={initialError ?? "Vui lòng thử lại sau."}
          retryHref="/orders"
          className="border border-border"
        />
      </div>
    );
  }

  if (viewState === "empty" || !order) {
    const emptyOrderCopy = resolveDeletedTargetState("order");
    return (
      <div className={cn(SITE_PAGE_CONTAINER, "space-y-4")}>
        {renderBreadcrumb()}
        <EmptyState
          icon={PackageSearch}
          title={emptyOrderCopy.title}
          description={emptyOrderCopy.description}
          action={
            <Button asChild className="min-h-10 sm:min-h-9">
              <Link href={emptyOrderCopy.primaryAction.href}>
                {emptyOrderCopy.primaryAction.label}
              </Link>
            </Button>
          }
          className="border border-border"
        />
      </div>
    );
  }

  const returnStatusNorm = returnRequest
    ? normalizeEnumSuffix(returnRequest.status, "RETURN_STATUS_")
    : "";
  const isRefundOnly = isRefundOnlyReturn(returnRequest);
  const refundContext = { returnStatus: returnRequest?.status, refunds };
  const pendingBankRefund = hasPendingBankTransferRefund(refunds);
  const statusMeta = getBuyerOrderDetailStatusMeta(order.backendStatus, {
    returnStatus: returnRequest?.status,
    isRefundOnly,
    refunds,
  });
  const headerOrderStatusTone =
    order.backendStatus === "RETURNED"
      ? badgeToneToStatusTone(statusMeta.tone)
      : orderStatusTone(order.backendStatus);
  const payMeta =
    order.paymentStatusRaw ||
    order.paymentMethodRaw === "COD" ||
    returnStatusNorm === "REFUNDING" ||
    refunds.length > 0
      ? getPaymentStatusInfo(
          order.paymentStatusRaw,
          order.paymentMethodRaw,
          order.backendStatus,
          refundContext
        )
      : null;
  const showOnlinePaymentBox = needsVietQrPayment({
    status: order.backendStatus,
    payment_method: order.paymentMethodRaw,
    payment_id: order.paymentId,
    payment_status: order.paymentStatusRaw,
    payment_expires_at: order.paymentExpiresAt,
  });
  const orderSteps = buildOrderSteps(order.backendStatus);
  const currentStepIdx = getOrderStepIndex(order.backendStatus);
  const isCompletedOrder = order.backendStatus.toUpperCase() === "COMPLETED";
  const isTerminalSpecial =
    order.backendStatus === "CANCELLED" ||
    order.backendStatus === "RETURN_REQUESTED" ||
    order.backendStatus === "RETURNED";
  const progressPercent = isCompletedOrder
    ? 100
    : currentStepIdx <= 0
      ? 12
      : Math.round((currentStepIdx / (orderSteps.length - 1)) * 100);

  const returnTracking = returnRequest?.return_tracking_code || returnShipment?.tracking_code || "";
  const returnLabelHref = buildShippingLabelHref(returnTracking, order.id);
  const returnStatusMeta = returnRequest ? getReturnStatusInfo(returnRequest.status) : null;
  const returnExtras = returnRequest as (GatewayReturnRequest & ReturnRequestB09Fields) | null;
  const returnRequestType = normalizeReturnType(returnExtras?.return_type);
  const returnRequestCopy = getBuyerReturnCopy(returnExtras?.return_type);
  const wizardReturnCopy = getBuyerReturnCopy(returnType);
  const isReturnReasonChosen = isBuyerReturnReasonSelected(returnReason);
  const canAdvanceReturnWizard = canAdvanceReturnWizardStep({
    step: returnWizardStep,
    reason: returnReason,
  });
  const returnConfirmationSummary = buildReturnConfirmationSummary({
    order,
    reason: returnReason,
    returnType,
    refunds,
  });
  const returnStatusDescription = getBuyerReturnStatusDescription({
    status: returnStatusNorm,
    returnType: returnExtras?.return_type,
    isRefundOnly,
    hasPendingBankRefund: pendingBankRefund,
    defaultDescription: returnStatusMeta?.description,
  });
  const returnRefundSummary = returnRequest
    ? resolveBuyerReturnRefundSummary(
        {
          status: returnRequest.status,
          return_type: returnExtras?.return_type,
          refund_amount_vnd: returnRequest.refund_amount_vnd,
          return_fee_vnd: returnRequest.return_fee_vnd,
          return_fee_bearer: returnRequest.return_fee_bearer,
        },
        refunds
      )
    : null;
  const replacementOrderId = (returnExtras?.replacement_order_id ?? "").trim();
  const buyerEvidenceKeys = Array.isArray(returnExtras?.evidence_keys)
    ? returnExtras.evidence_keys.filter(
        (k): k is string => typeof k === "string" && Boolean(k.trim())
      )
    : [];
  const sellerEvidenceKeys = Array.isArray(returnExtras?.seller_evidence_keys)
    ? returnExtras.seller_evidence_keys.filter(
        (k): k is string => typeof k === "string" && Boolean(k.trim())
      )
    : [];
  const selectableExchangeOptions = getSelectableExchangeSkuOptions(exchangeOptions);
  const selectedExchangeOption = findSelectableExchangeSkuOption(exchangeOptions, exchangeSkuId);
  const requestedExchangeOption = returnExtras?.exchange_sku_id
    ? (exchangeOptions.find((opt) => opt.skuId === returnExtras.exchange_sku_id) ?? null)
    : null;

  const returnProgress = returnRequest
    ? getReturnLifecycleProgress(returnRequest.status, {
        isRefundOnly,
        returnType: returnExtras?.return_type,
      })
    : null;
  const canRedeliver = canRequestRedelivery(shipment);
  const reviewableItems = order.items.filter((item) => !item.isGift);
  const hasGifts = reviewableItems.length < order.items.length;
  const canReview = canReviewOrderStatus(order.backendStatus);
  const canUpdateAddress = canBuyerUpdateOrderAddressB26({
    status: order.backendStatus,
    shipment_job_status: order.shipmentJobStatus,
  });
  const persistedSurchargeHref = !pendingSurcharge ? buildPendingAddressSurchargeHref(order) : null;
  const shippingGuidance = resolveShippingInTransitGuidance({
    orderStatus: order.backendStatus,
    canCancel: order.canCancel,
    canUpdateAddress,
    trackingCode: shipment?.tracking_code || order.trackingCode,
    carrierLabel: shipment?.carrier_code
      ? formatCarrierLabel(shipment.carrier_code)
      : order.carrier,
  });
  const existingReturnEvidenceCount =
    (returnRequest?.evidence_urls ?? []).filter((u) => u.trim()).length + buyerEvidenceKeys.length;
  const maxEscalateUploadSlots = Math.max(0, EVIDENCE_MAX_COUNT - existingReturnEvidenceCount);
  const addrPreviewCls = addrPreview
    ? classifyAddressUpdatePreviewB26({
        paymentMethod: order.paymentMethodRaw,
        paymentStatus: order.paymentStatusRaw,
        orderStatus: order.backendStatus,
        preview: addrPreview,
      })
    : null;

  const orderTimelineItems: TimelineItem[] = order.timeline
    .slice()
    .reverse()
    .map((ev, idx) => ({
      id: `${ev.timestamp}-${idx}`,
      at: ev.timestamp ? formatDateTimeVi(ev.timestamp) : "",
      title: ev.title,
      description: ev.note || undefined,
    }));

  const hasPrimaryHeaderAction = Boolean(
    (showOnlinePaymentBox && order.paymentId) || order.canConfirmReceived
  );

  const mainColumn = (
    <>
      {checkoutWarnings.length > 0 && (
        <Alert className="border-border">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>Lưu ý đơn hàng</AlertTitle>
          <AlertDescription>
            {checkoutWarnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </AlertDescription>
        </Alert>
      )}

      {showOnlinePaymentBox && order.paymentId && (
        <RetryPaymentBox
          paymentId={order.paymentId}
          order={{ ...order, carrier: undefined }}
          hasFlashSaleItem={order.hasFlashSaleItem}
          onPaymentChange={(nextPayment) =>
            setAwaitingTopupPaymentId(extractActiveAwaitingTopupPaymentId(nextPayment))
          }
          onPaymentReplaced={() => void reloadOrder()}
          onPaid={() => void reloadOrder()}
          onSwitchedToCod={() => void reloadOrder()}
        />
      )}

      {confirmError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{confirmError}</AlertDescription>
        </Alert>
      )}

      {/* Status progress + items */}
      <Card className="border border-border">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>Trạng thái đơn hàng</CardTitle>
          {order.updatedAt && (
            <CardAction>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatDateTimeVi(order.updatedAt)}
              </span>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {!isTerminalSpecial ? (
            <div className="space-y-3">
              <Progress value={progressPercent} aria-label="Tiến trình giao hàng" />
              <ol
                className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
                aria-label="Các bước xử lý đơn hàng"
              >
                {orderSteps.map((step, idx) => {
                  const done = isCompletedOrder || currentStepIdx > idx;
                  const current = !isCompletedOrder && currentStepIdx === idx;
                  return (
                    <li
                      key={step.key}
                      aria-current={current ? "step" : undefined}
                      className={cn(
                        "flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs",
                        done
                          ? "border-brand/40 bg-background text-foreground"
                          : current
                            ? "border-brand bg-background font-semibold text-foreground"
                            : "border-border bg-muted/40 text-muted-foreground"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-full text-xs",
                          done
                            ? "bg-brand text-brand-foreground"
                            : current
                              ? "border-2 border-brand text-brand"
                              : "border border-border text-muted-foreground"
                        )}
                      >
                        {done ? <Check className="size-3" /> : idx + 1}
                      </span>
                      <span className="truncate">{step.label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <Alert variant={order.backendStatus === "CANCELLED" ? "destructive" : "default"}>
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>{statusMeta.label}</AlertTitle>
              <AlertDescription>
                {order.returnReason ?? order.cancelReason ?? statusMeta.description}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {/* Order items */}
      <Card className="border border-border">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>Sản phẩm</CardTitle>
          <CardAction>
            <span className="text-xs text-muted-foreground tabular-nums">
              {order.items.length} mục
            </span>
          </CardAction>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {order.items.map((item, idx) => {
            const productHref = `/products/${item.productSlug || item.productId}`;
            return (
              <div
                key={`${item.skuCode}-${idx}`}
                className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
              >
                <Link
                  href={productHref}
                  className="block h-20 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-muted"
                >
                  <img
                    src={item.image || "/products/ao-thun-cotton-trang.png"}
                    alt={item.productName}
                    width={896}
                    height={1200}
                    className="size-full object-cover"
                  />
                </Link>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Link
                    href={productHref}
                    className="line-clamp-2 text-sm font-medium text-foreground hover:text-brand hover:underline"
                  >
                    {item.productName}
                  </Link>
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {item.isGift && <StatusBadge tone="success">Quà tặng</StatusBadge>}
                    {splitVariantParts(
                      item.variantLabel || [item.colorName, item.size].filter(Boolean).join(" · ")
                    ).map((part) => (
                      <Badge
                        key={part}
                        variant="secondary"
                        className="h-auto max-w-full shrink justify-start rounded-md text-left leading-snug font-normal whitespace-normal break-words"
                      >
                        {part}
                      </Badge>
                    ))}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {item.isGift ? "" : `${formatVnd(item.unitPrice)} `}× {item.quantity}
                    </span>
                  </div>
                </div>
                <Money
                  vnd={item.lineTotal}
                  compareAtVnd={item.isGift ? item.unitPrice * item.quantity : undefined}
                  size="sm"
                  className="shrink-0 justify-end pt-0.5"
                />
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Forward Shipment & Redelivery */}
      {shipment && (
        <Card className="border border-border" aria-label="Thông tin vận đơn">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>Vận đơn giao hàng</CardTitle>
            <CardAction>
              <StatusBadge tone={shipmentStatusTone(shipment.status)}>
                {getShipmentStatusInfo(shipment.status).label}
              </StatusBadge>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-foreground">
              Đơn vị vận chuyển: <strong>{formatCarrierLabel(shipment.carrier_code)}</strong> · Mã
              vận đơn:{" "}
              <strong className="font-mono tabular-nums">
                {shipment.tracking_code || "Đang cập nhật"}
              </strong>
            </p>

            {canRedeliver && (
              <form
                onSubmit={handleRequestRedelivery}
                className="space-y-3 rounded-xl border border-border bg-background p-4"
              >
                <p className="text-sm font-semibold text-foreground">
                  Giao hàng chưa thành công — yêu cầu giao lại
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="redelivery-date">Ngày hẹn giao lại</FieldLabel>
                    <Input
                      id="redelivery-date"
                      type="date"
                      min={getVietnamTodayIso()}
                      value={redeliveryDate}
                      onChange={(e) => setRedeliveryDate(e.target.value)}
                      disabled={submittingRedelivery}
                      className="h-10 bg-card"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="redelivery-note">Ghi chú cho bưu tá</FieldLabel>
                    <Input
                      id="redelivery-note"
                      type="text"
                      value={redeliveryNote}
                      onChange={(e) => setRedeliveryNote(e.target.value)}
                      placeholder="Ví dụ: Giao trong giờ hành chính, gọi trước 15 phút"
                      disabled={submittingRedelivery}
                      className="h-10 bg-card"
                    />
                  </Field>
                </div>
                {redeliveryFeedback && (
                  <Alert variant={redeliveryFeedback.ok ? "default" : "destructive"}>
                    <AlertDescription>{redeliveryFeedback.message}</AlertDescription>
                  </Alert>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={submittingRedelivery}
                  className="min-h-10 sm:min-h-8"
                >
                  {submittingRedelivery ? "Đang gửi..." : "Gửi yêu cầu giao lại"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {/* Return Request (10-status lifecycle + Escalate + Additional Evidence) */}
      {returnRequest && returnStatusMeta && returnProgress && (
        <Card className="border border-border" aria-label={returnRequestCopy.cardAriaLabel}>
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>{returnRequestCopy.cardTitle}</CardTitle>
            <CardAction>
              <StatusBadge tone={returnStatusTone(returnRequest.status)}>
                {returnStatusMeta.label}
              </StatusBadge>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2.5">
              <Progress
                value={returnProgress.percent}
                aria-label={returnRequestCopy.progressAriaLabel}
              />
              {!returnProgress.isDisputeBranch && !returnProgress.isClosed && (
                <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {returnProgress.milestones.map((step, idx) => {
                    const reached = idx <= returnProgress.stepIndex;
                    return (
                      <li
                        key={step.key}
                        className={cn(
                          "flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs",
                          reached
                            ? "border-brand/40 bg-background font-medium text-foreground"
                            : "border-border text-muted-foreground"
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded-full text-xs",
                            reached
                              ? "bg-brand text-brand-foreground"
                              : "border border-border text-muted-foreground"
                          )}
                        >
                          {idx < returnProgress.stepIndex ? (
                            <Check className="size-2.5" />
                          ) : (
                            idx + 1
                          )}
                        </span>
                        <span className="truncate">{step.label}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            <p className="text-sm text-muted-foreground">{returnStatusDescription}</p>

            {returnRequest.reason && (
              <p className="text-sm text-foreground">
                <strong>Lý do:</strong> {returnRequest.reason}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>Hình thức:</span>
              <Badge variant="outline" className="font-medium">
                {getReturnTypeLabel(returnExtras?.return_type)}
              </Badge>
              {returnRequestType === "EXCHANGE" && requestedExchangeOption && (
                <span className="text-foreground">· Đổi sang {requestedExchangeOption.label}</span>
              )}
            </div>

            {replacementOrderId && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/30 bg-badge-success-bg/30 px-3.5 py-2.5 text-sm">
                <span className="text-foreground">
                  Đơn thay thế đã được tạo sau khi yêu cầu đổi hàng được duyệt.
                </span>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/orders/${encodeURIComponent(replacementOrderId)}`}>
                    Xem đơn thay thế
                  </Link>
                </Button>
              </div>
            )}

            {returnRequest.deadline_at && (
              <p className="text-xs text-muted-foreground tabular-nums">
                Hạn xử lý:{" "}
                <strong className="text-foreground">
                  {formatDateTimeVi(returnRequest.deadline_at)}
                </strong>
              </p>
            )}

            {buyerEvidenceKeys.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted-foreground">
                  Ảnh bằng chứng của bạn
                </span>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {buyerEvidenceKeys.map((key, idx) => {
                    const href = buildEvidenceDownloadPath(order.id, key);
                    if (!href) return null;
                    return (
                      <a
                        key={key}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block aspect-square overflow-hidden rounded-md border border-border bg-muted"
                      >
                        <img
                          src={href}
                          alt={`Ảnh bằng chứng ${idx + 1}`}
                          className="size-full object-cover"
                        />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            {returnRequest.evidence_urls && returnRequest.evidence_urls.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted-foreground">
                  Liên kết bằng chứng của bạn
                </span>
                <div className="flex flex-wrap gap-2">
                  {returnRequest.evidence_urls.map((rawUrl, idx) => {
                    const parsed = parseSafeEvidenceUrl(rawUrl);
                    if (!parsed) return null;
                    return (
                      <a
                        key={parsed.href}
                        href={parsed.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-brand hover:underline"
                      >
                        <span>
                          Bằng chứng {idx + 1} ({parsed.hostname})
                        </span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            {sellerEvidenceKeys.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted-foreground">
                  Ảnh bằng chứng từ {brandName}
                </span>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {sellerEvidenceKeys.map((key, idx) => {
                    const href = buildEvidenceDownloadPath(order.id, key);
                    if (!href) return null;
                    return (
                      <a
                        key={key}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block aspect-square overflow-hidden rounded-md border border-border bg-muted"
                      >
                        <img
                          src={href}
                          alt={`Bằng chứng từ cửa hàng ${idx + 1}`}
                          className="size-full object-cover"
                        />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}

            {returnRefundSummary?.buyerPaysReturnFee ? (
              <div
                data-buyer-return-fee-summary="true"
                className="space-y-2 rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm"
              >
                <p className="text-xs text-muted-foreground tabular-nums">
                  Phí vận chuyển trả hàng (bạn chịu):{" "}
                  <strong className="font-semibold text-destructive">
                    -{formatVnd(returnRefundSummary.returnFeeVnd)}
                  </strong>
                </p>
                {returnRefundSummary.netRefundAmountVnd !== null && (
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                    <span className="text-muted-foreground">
                      {returnStatusNorm === "REFUNDED"
                        ? "Số tiền hoàn thực nhận (đã hoàn)"
                        : "Số tiền hoàn thực nhận"}
                    </span>
                    <Money vnd={returnRefundSummary.netRefundAmountVnd} size="md" />
                  </div>
                )}
              </div>
            ) : (
              <>
                {(returnRequest.refund_amount_vnd ?? 0) > 0 && (
                  <div className="flex items-center justify-between rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm">
                    <span className="text-muted-foreground">
                      {returnStatusNorm === "REFUNDED"
                        ? "Đã hoàn tiền"
                        : returnStatusNorm === "REFUNDING"
                          ? "Số tiền đang hoàn"
                          : "Số tiền hoàn dự kiến"}
                    </span>
                    <Money vnd={returnRequest.refund_amount_vnd} size="md" />
                  </div>
                )}

                {((returnRequest.return_fee_vnd ?? 0) > 0 || returnRequest.return_fee_bearer) && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Phí gửi hoàn:{" "}
                    <strong className="text-foreground">
                      {formatVnd(returnRequest.return_fee_vnd ?? 0)}
                    </strong>{" "}
                    ({getReturnFeeBearerLabel(returnRequest.return_fee_bearer)})
                  </p>
                )}
              </>
            )}

            {returnTracking && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground tabular-nums">
                  Vận đơn hoàn trả:{" "}
                  <strong className="font-mono text-foreground">{returnTracking}</strong>
                </p>
                {returnLabelHref && (
                  <Button asChild variant="outline" size="sm" className="min-h-10 sm:min-h-8">
                    <a href={returnLabelHref} target="_blank" rel="noopener noreferrer">
                      <Printer className="size-3.5" aria-hidden="true" />
                      <span>In / Lưu PDF</span>
                    </a>
                  </Button>
                )}
              </div>
            )}

            {returnRequest.seller_response && (
              <div className="rounded-xl border border-border bg-background p-3.5">
                <span className="block text-xs font-semibold text-muted-foreground">
                  Phản hồi từ {brandName}
                </span>
                <p className="mt-1 text-sm text-foreground">{returnRequest.seller_response}</p>
              </div>
            )}

            {returnRequest.admin_note && (
              <div className="rounded-xl border border-border bg-background p-3.5">
                <span className="block text-xs font-semibold text-muted-foreground">
                  Ghi chú từ NexusMart
                </span>
                <p className="mt-1 text-sm text-foreground">{returnRequest.admin_note}</p>
              </div>
            )}

            {returnStatusNorm === "REJECTED" && (
              <form
                onSubmit={handleEscalateReturn}
                className="space-y-3 rounded-xl border border-border bg-background p-4"
              >
                <Field>
                  <FieldLabel htmlFor="escalate-return-reason">
                    Không đồng ý với kết quả? Khiếu nại lên NexusMart
                  </FieldLabel>
                  <Textarea
                    id="escalate-return-reason"
                    aria-label={returnRequestCopy.escalateReasonAriaLabel}
                    value={escalateReason}
                    onChange={(e) => setEscalateReason(e.target.value)}
                    placeholder="Trình bày rõ lý do bạn yêu cầu NexusMart xem xét phân xử (tối thiểu 10 ký tự)..."
                    disabled={escalating}
                    className="bg-card"
                  />
                </Field>
                <EvidenceImageUploader
                  id="escalate-evidence-upload"
                  orderId={order.id}
                  label={`Ảnh bằng chứng bổ sung (tối đa ${EVIDENCE_MAX_COUNT} ảnh cho cả yêu cầu)`}
                  description={
                    maxEscalateUploadSlots <= 0
                      ? `Yêu cầu trả hàng đã đạt giới hạn ${EVIDENCE_MAX_COUNT} ảnh bằng chứng.`
                      : "Tải ảnh chụp thực tế tình trạng sản phẩm hoặc gói hàng để NexusMart xem xét."
                  }
                  items={escalateEvidenceItems}
                  onChange={setEscalateEvidenceItems}
                  maxItems={maxEscalateUploadSlots}
                  disabled={escalating}
                />
                {escalateFeedback && (
                  <Alert variant={escalateFeedback.ok ? "default" : "destructive"}>
                    <AlertDescription>{escalateFeedback.message}</AlertDescription>
                  </Alert>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={escalating}
                  className="min-h-10 sm:min-h-8"
                >
                  {escalating ? "Đang gửi..." : "Gửi khiếu nại lên NexusMart"}
                </Button>
              </form>
            )}

            {returnStatusNorm === "EVIDENCE_REQUESTED" && (
              <form
                onSubmit={handleSubmitExtraEvidence}
                className="space-y-3 rounded-xl border border-border bg-background p-4"
              >
                <Field>
                  <FieldLabel htmlFor="extra-evidence-note">
                    Bổ sung bằng chứng theo yêu cầu
                  </FieldLabel>
                  <Textarea
                    id="extra-evidence-note"
                    aria-label="Ghi chú bằng chứng bổ sung"
                    value={extraEvidenceNote}
                    onChange={(e) => setExtraEvidenceNote(e.target.value)}
                    placeholder="Mô tả bổ sung tình trạng sản phẩm..."
                    disabled={submittingExtraEvidence}
                    className="bg-card"
                  />
                </Field>
                <EvidenceImageUploader
                  id="extra-evidence-upload"
                  orderId={order.id}
                  label={`Ảnh bằng chứng bổ sung (tối đa ${EVIDENCE_MAX_COUNT} ảnh)`}
                  description="Tải thêm ảnh chụp sản phẩm hoặc hóa đơn gửi hàng theo yêu cầu của quản trị viên."
                  items={extraEvidenceItems}
                  onChange={setExtraEvidenceItems}
                  maxItems={EVIDENCE_MAX_COUNT}
                  disabled={submittingExtraEvidence}
                />
                {extraEvidenceFeedback && (
                  <Alert variant={extraEvidenceFeedback.ok ? "default" : "destructive"}>
                    <AlertDescription>{extraEvidenceFeedback.message}</AlertDescription>
                  </Alert>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={submittingExtraEvidence}
                  className="min-h-10 sm:min-h-8"
                >
                  {submittingExtraEvidence ? "Đang gửi..." : "Gửi bằng chứng bổ sung"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      {/* Refunds & Buyer Bank Account */}
      {refunds.length > 0 &&
        (() => {
          const refundSummary = summarizeBuyerOrderRefunds(refunds);
          const pendingLegs = refundSummary.pendingBankLegs;
          return (
            <Card className="border border-border" aria-label="Tiến trình hoàn tiền">
              <CardHeader className="border-b border-border pb-4">
                <CardTitle>Hoàn tiền</CardTitle>
                <CardAction>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    <span>{refundSummary.totalCount} lệnh</span>
                    {refundSummary.activeTotalVnd > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-foreground">
                          Tổng hoàn {formatVnd(refundSummary.activeTotalVnd)}
                        </span>
                      </>
                    )}
                  </div>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-4">
                {pendingLegs.length > 0 && (
                  <form
                    data-refund-bank-view="form"
                    onSubmit={(e) => void handleSubmitSharedRefundBankAccount(e, pendingLegs)}
                    className="space-y-3 rounded-xl border border-border bg-background p-4"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">
                        Cung cấp tài khoản ngân hàng nhận hoàn tiền
                      </p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {pendingLegs.length > 1
                          ? `Áp dụng cho toàn bộ ${pendingLegs.length} lệnh đang chờ chuyển khoản (${formatVnd(refundSummary.pendingBankTotalVnd)}): ${pendingLegs.map((leg) => getBuyerRefundLegLabel(leg)).join(", ")}.`
                          : "Thông tin tài khoản sẽ được dùng để chuyển khoản hoàn tiền cho đơn hàng này."}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="refund-bank-shared">Ngân hàng</FieldLabel>
                        <Select
                          value={sharedBankDraft.bankCode}
                          onValueChange={(value) =>
                            setSharedBankDraft((prev) => ({ ...prev, bankCode: value }))
                          }
                          disabled={submittingSharedBank}
                        >
                          <SelectTrigger id="refund-bank-shared" className="h-10 w-full bg-card">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {VN_BANK_OPTIONS.map((b) => (
                              <SelectItem key={b.code} value={b.code}>
                                {b.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="refund-acct-shared">
                          Số tài khoản (6–19 chữ số)
                        </FieldLabel>
                        <Input
                          id="refund-acct-shared"
                          type="text"
                          inputMode="numeric"
                          className="h-10 bg-card tabular-nums"
                          value={sharedBankDraft.accountNumber}
                          onChange={(e) =>
                            setSharedBankDraft((prev) => ({
                              ...prev,
                              accountNumber: e.target.value.replace(/\D/g, ""),
                            }))
                          }
                          placeholder="0123456789"
                          disabled={submittingSharedBank}
                        />
                      </Field>
                      <Field className="sm:col-span-2">
                        <FieldLabel htmlFor="refund-holder-shared">Tên chủ tài khoản</FieldLabel>
                        <Input
                          id="refund-holder-shared"
                          type="text"
                          className="h-10 bg-card"
                          value={sharedBankDraft.accountName}
                          onChange={(e) =>
                            setSharedBankDraft((prev) => ({
                              ...prev,
                              accountName: e.target.value,
                            }))
                          }
                          placeholder="NGUYEN VAN A"
                          disabled={submittingSharedBank}
                        />
                      </Field>
                    </div>
                    {sharedBankFeedback && (
                      <Alert variant={sharedBankFeedback.ok ? "default" : "destructive"}>
                        <AlertDescription>{sharedBankFeedback.message}</AlertDescription>
                      </Alert>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        disabled={submittingSharedBank}
                        className="min-h-10 sm:min-h-8"
                      >
                        {submittingSharedBank
                          ? "Đang lưu..."
                          : pendingLegs.length > 1
                            ? `Lưu tài khoản cho ${pendingLegs.length} lệnh hoàn`
                            : "Lưu tài khoản nhận hoàn tiền"}
                      </Button>
                    </div>
                  </form>
                )}

                {refundSummary.legs.map((rf) => {
                  const rfInfo = getRefundStatusInfo(rf.status, rf);
                  const legLabel = getBuyerRefundLegLabel(rf);
                  const needsBank = canSubmitBuyerRefundBankAccount(rf);
                  const walletRefund = isWalletRefund(rf);
                  const hasAccount = hasSavedRefundBankAccount(rf);
                  const editing = Object.prototype.hasOwnProperty.call(
                    bankFormByRefund,
                    rf.refund_id
                  );
                  const bankMode = resolveRefundBankAccountMode({ needsBank, hasAccount, editing });
                  const bankName = hasAccount ? resolveRefundBankName(rf.bank_code) : "";
                  const maskedAccount = hasAccount ? (rf.bank_account_masked ?? "").trim() : "";
                  const accountName = (rf.bank_account_name ?? "").trim();
                  const draft =
                    bankFormByRefund[rf.refund_id] ??
                    createRefundBankEditDraft(rf, order.buyerName);
                  const fb = bankFeedbackByRefund[rf.refund_id];

                  return (
                    <article
                      key={rf.refund_id}
                      className="space-y-3 rounded-xl border border-border bg-background p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">{legLabel}</span>
                          <StatusBadge tone={refundStatusTone(rf.status, rf)}>
                            {rfInfo.label}
                          </StatusBadge>
                        </div>
                        <Money vnd={rf.amount_vnd} size="md" />
                      </div>
                      {rf.reason && (
                        <p className="text-xs text-muted-foreground">
                          {localizeRefundReason(rf.reason)}
                        </p>
                      )}
                      {walletRefund && !rf.bank_code && (
                        <p className="text-xs text-muted-foreground">
                          Khoản hoàn đang được xử lý tự động về ví ZaloPay gốc.
                        </p>
                      )}

                      {needsBank && !hasAccount && (
                        <p className="text-xs text-muted-foreground">
                          Đang chờ thông tin tài khoản ngân hàng ở biểu mẫu phía trên.
                        </p>
                      )}

                      {bankMode === "readonly" && (
                        <p
                          data-refund-bank-view="readonly"
                          className="text-xs text-muted-foreground"
                        >
                          Tài khoản nhận hoàn:{" "}
                          <strong className="text-foreground">{bankName}</strong> ·{" "}
                          <span className="font-mono tabular-nums">{maskedAccount}</span>
                          {accountName ? ` (${accountName})` : ""}
                        </p>
                      )}

                      {bankMode === "received" && (
                        <div
                          data-refund-bank-view="received"
                          className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3"
                        >
                          <div className="flex min-w-0 items-start gap-2">
                            <Check
                              className="mt-0.5 size-4 shrink-0 text-badge-success-ink"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm text-foreground">
                                Đã nhận thông tin: <strong>{bankName}</strong>{" "}
                                <span className="font-mono tabular-nums">{maskedAccount}</span>
                              </p>
                              {accountName && (
                                <p className="text-xs text-muted-foreground">
                                  Chủ tài khoản: {accountName}
                                </p>
                              )}
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleStartEditRefundBankAccount(rf)}
                            className="min-h-10 sm:min-h-8"
                          >
                            Sửa
                          </Button>
                        </div>
                      )}

                      {bankMode === "form" && hasAccount && (
                        <form
                          data-refund-bank-view="form"
                          onSubmit={(e) => void handleSubmitRefundBankAccount(e, rf)}
                          className="space-y-3 border-t border-border pt-3"
                        >
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-foreground">
                              Cập nhật tài khoản ngân hàng nhận hoàn tiền
                            </p>
                            <p className="text-xs text-muted-foreground">
                              Tài khoản hiện tại:{" "}
                              <strong className="text-foreground">{bankName}</strong>{" "}
                              <span className="font-mono tabular-nums">{maskedAccount}</span>. Vui
                              lòng nhập lại số tài khoản để cập nhật.
                            </p>
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Field>
                              <FieldLabel htmlFor={`refund-bank-${rf.refund_id}`}>
                                Ngân hàng
                              </FieldLabel>
                              <Select
                                value={draft.bankCode}
                                onValueChange={(value) =>
                                  setBankFormByRefund((prev) => ({
                                    ...prev,
                                    [rf.refund_id]: { ...draft, bankCode: value },
                                  }))
                                }
                                disabled={submittingBankRefundId === rf.refund_id}
                              >
                                <SelectTrigger
                                  id={`refund-bank-${rf.refund_id}`}
                                  className="h-10 w-full bg-card"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {VN_BANK_OPTIONS.map((b) => (
                                    <SelectItem key={b.code} value={b.code}>
                                      {b.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </Field>
                            <Field>
                              <FieldLabel htmlFor={`refund-acct-${rf.refund_id}`}>
                                Số tài khoản (6–19 chữ số)
                              </FieldLabel>
                              <Input
                                id={`refund-acct-${rf.refund_id}`}
                                type="text"
                                inputMode="numeric"
                                className="h-10 bg-card tabular-nums"
                                value={draft.accountNumber}
                                onChange={(e) =>
                                  setBankFormByRefund((prev) => ({
                                    ...prev,
                                    [rf.refund_id]: {
                                      ...draft,
                                      accountNumber: e.target.value.replace(/\D/g, ""),
                                    },
                                  }))
                                }
                                placeholder="0123456789"
                                disabled={submittingBankRefundId === rf.refund_id}
                              />
                            </Field>
                            <Field className="sm:col-span-2">
                              <FieldLabel htmlFor={`refund-holder-${rf.refund_id}`}>
                                Tên chủ tài khoản
                              </FieldLabel>
                              <Input
                                id={`refund-holder-${rf.refund_id}`}
                                type="text"
                                className="h-10 bg-card"
                                value={draft.accountName}
                                onChange={(e) =>
                                  setBankFormByRefund((prev) => ({
                                    ...prev,
                                    [rf.refund_id]: { ...draft, accountName: e.target.value },
                                  }))
                                }
                                placeholder="NGUYEN VAN A"
                                disabled={submittingBankRefundId === rf.refund_id}
                              />
                            </Field>
                          </div>
                          {fb && (
                            <Alert variant={fb.ok ? "default" : "destructive"}>
                              <AlertDescription>{fb.message}</AlertDescription>
                            </Alert>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="submit"
                              size="sm"
                              disabled={submittingBankRefundId === rf.refund_id}
                              className="min-h-10 sm:min-h-8"
                            >
                              {submittingBankRefundId === rf.refund_id
                                ? "Đang lưu..."
                                : "Lưu tài khoản nhận hoàn tiền"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={submittingBankRefundId === rf.refund_id}
                              onClick={() => handleCancelEditRefundBankAccount(rf.refund_id)}
                              className="min-h-10 sm:min-h-8"
                            >
                              Hủy
                            </Button>
                          </div>
                        </form>
                      )}
                    </article>
                  );
                })}
              </CardContent>
            </Card>
          );
        })()}

      {/* Buyer Product Reviews (ONLY when backendStatus === COMPLETED) */}
      {canReview && (
        <Card className="border border-border" aria-label="Đánh giá sản phẩm">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>Đánh giá sản phẩm</CardTitle>
            <CardAction>
              <span className="text-xs text-muted-foreground tabular-nums">
                {reviews.length}/{reviewableItems.length}
              </span>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-4">
            {reviewableItems.map((item) => {
              const orderItemId = order.itemOrderIds[item.skuCode] || "";
              if (!orderItemId) return null;
              const alreadyReviewed = isOrderItemReviewed(orderItemId, reviews);
              const existingReview = reviews.find((r) => r.order_item_id === orderItemId);
              const draft = reviewDraftByItem[orderItemId] ?? createEmptyReviewDraft();
              const ratingSelected = isReviewRatingSelected(draft.rating);
              const itemError = reviewErrorByItem[orderItemId];

              return (
                <article
                  key={orderItemId}
                  className="space-y-3 rounded-xl border border-border bg-background p-4"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <strong className="text-sm font-semibold text-foreground">
                      {item.productName}
                    </strong>
                    <span className="text-xs text-muted-foreground">
                      {item.variantLabel || [item.colorName, item.size].filter(Boolean).join(" · ")}
                    </span>
                  </div>

                  {alreadyReviewed && existingReview ? (
                    <div className="space-y-2 rounded-md border border-border bg-card p-3">
                      <p className="flex items-center gap-1.5 text-sm text-foreground tabular-nums">
                        <strong>{existingReview.rating}/5 ★</strong>
                        {existingReview.created_at && (
                          <span className="text-xs text-muted-foreground">
                            · {formatDateTimeVi(existingReview.created_at)}
                          </span>
                        )}
                      </p>
                      {existingReview.comment && (
                        <p className="text-sm text-foreground">{existingReview.comment}</p>
                      )}
                      {existingReview.image_urls && existingReview.image_urls.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {existingReview.image_urls.map((rawUrl, idx) => {
                            const safe = parseSafeReviewImageUrl(rawUrl);
                            if (!safe) return null;
                            return (
                              <img
                                key={safe}
                                src={safe}
                                alt={`Ảnh đánh giá ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="size-16 rounded-md border border-border object-cover"
                                loading="lazy"
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => void handleSubmitReview(e, orderItemId)}
                      className="space-y-3"
                    >
                      <div className="space-y-1.5">
                        <div
                          className="flex flex-wrap gap-1.5"
                          role="radiogroup"
                          aria-label="Chọn số sao"
                        >
                          {[1, 2, 3, 4, 5].map((star) => {
                            const selected = draft.rating !== null && draft.rating >= star;
                            return (
                              <Button
                                key={star}
                                type="button"
                                role="radio"
                                aria-checked={draft.rating === star}
                                variant={selected ? "default" : "outline"}
                                size="sm"
                                className="min-h-10 sm:min-h-8"
                                onClick={() => {
                                  setReviewDraftByItem((prev) => ({
                                    ...prev,
                                    [orderItemId]: { ...draft, rating: star },
                                  }));
                                  setReviewErrorByItem((prev) => {
                                    if (!prev[orderItemId]) return prev;
                                    const next = { ...prev };
                                    delete next[orderItemId];
                                    return next;
                                  });
                                }}
                              >
                                <Star
                                  className={cn("size-3.5", selected && "fill-current")}
                                  aria-hidden="true"
                                />
                                <span>{star} ★</span>
                              </Button>
                            );
                          })}
                        </div>
                        {!ratingSelected && (
                          <p className="text-xs text-muted-foreground">
                            Vui lòng chọn số sao (1–5 sao) trước khi gửi đánh giá.
                          </p>
                        )}
                      </div>

                      <Field>
                        <FieldLabel htmlFor={`rev-comment-${orderItemId}`}>
                          Nhận xét của bạn
                        </FieldLabel>
                        <Textarea
                          id={`rev-comment-${orderItemId}`}
                          value={draft.comment}
                          maxLength={MAX_REVIEW_COMMENT_LEN}
                          onChange={(e) =>
                            setReviewDraftByItem((prev) => ({
                              ...prev,
                              [orderItemId]: { ...draft, comment: e.target.value },
                            }))
                          }
                          placeholder="Chất lượng sản phẩm, đóng gói, giao hàng..."
                          disabled={submittingReviewItemId === orderItemId}
                          className="bg-card"
                        />
                      </Field>

                      <Field>
                        <FieldLabel>
                          Ảnh thực tế (tùy chọn, tối đa {MAX_REVIEW_IMAGES} ảnh)
                        </FieldLabel>
                        <MediaUploader
                          endpoint={USER_MEDIA_UPLOAD_ENDPOINT}
                          maxFiles={MAX_REVIEW_IMAGES}
                          showPrimaryControls={false}
                          imageAltPrefix="Ảnh đánh giá"
                          value={draft.imageUrls}
                          disabled={submittingReviewItemId === orderItemId}
                          onChange={(nextUrls) => {
                            setReviewErrorByItem((prev) => {
                              if (!prev[orderItemId]) return prev;
                              const next = { ...prev };
                              delete next[orderItemId];
                              return next;
                            });
                            setReviewDraftByItem((prev) => ({
                              ...prev,
                              [orderItemId]: { ...draft, imageUrls: nextUrls },
                            }));
                          }}
                        />
                      </Field>

                      {itemError && <FieldError>{itemError}</FieldError>}

                      <Button
                        type="submit"
                        size="sm"
                        disabled={submittingReviewItemId === orderItemId || !ratingSelected}
                        className="min-h-10 sm:min-h-8"
                      >
                        {submittingReviewItemId === orderItemId ? "Đang gửi..." : "Gửi đánh giá"}
                      </Button>
                    </form>
                  )}
                </article>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* In-transit SHIPPING guidance (replaces hidden cancel & address-edit actions) */}
      {shippingGuidance && (
        <Alert className="border-border" role="status">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>{shippingGuidance.title}</AlertTitle>
          <AlertDescription className="space-y-1.5">
            <p>{shippingGuidance.summary}</p>
            <p>{shippingGuidance.returnHint}</p>
            <p>{shippingGuidance.carrierHint}</p>
            {shippingGuidance.trackingCode && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">Mã vận đơn:</span>
                <code className="rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground tabular-nums">
                  {shippingGuidance.trackingCode}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-10 sm:min-h-8"
                  onClick={() => void copyValue(shippingGuidance.trackingCode!, "mã vận đơn")}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Sao chép mã vận đơn</span>
                </Button>
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Persisted pending address surcharge link (visible after reloading /orders/[id]) */}
      {persistedSurchargeHref && (
        <Alert
          data-pending-address-surcharge-banner="true"
          className="border-brand/40 bg-card"
          role="status"
        >
          <AlertCircle className="size-4 text-brand" aria-hidden="true" />
          <AlertTitle>Đang chờ thanh toán phụ phí đổi địa chỉ</AlertTitle>
          <AlertDescription className="space-y-2.5">
            <p>
              Địa chỉ giao hàng cũ vẫn được giữ nguyên cho tới khi bạn hoàn tất thanh toán khoản phụ
              phí đổi địa chỉ.
            </p>
            <div>
              <Button asChild size="sm" className="min-h-10 sm:min-h-8">
                <Link href={persistedSurchargeHref}>Mở trang thanh toán phụ phí</Link>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* Pre-pickup Shipping Address Update */}
      {canUpdateAddress && (
        <Card className="border border-border py-0">
          <Collapsible
            open={addressEditOpen}
            onOpenChange={(open) => {
              setAddressEditOpen(open);
              if (open && shouldAutoOpenNewAddressForm(addresses)) {
                setAddAddressOpen(true);
              }
              if (!open) {
                setAddressInProgressLock(false);
                setAddAddressOpen(false);
              }
            }}
          >
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-foreground transition-colors hover:bg-accent/50 md:px-5"
              >
                <span>Sửa địa chỉ nhận hàng (trước khi lấy hàng)</span>
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform",
                    addressEditOpen && "rotate-180"
                  )}
                  aria-hidden="true"
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4 border-t border-border px-4 py-4 md:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {addresses.length > 0
                    ? "Chọn từ sổ địa chỉ đã lưu hoặc thêm địa chỉ mới ngay tại đây. "
                    : "Sổ địa chỉ hiện đang trống. Thêm địa chỉ mới bên dưới để cập nhật cho đơn hàng. "}
                  <Link
                    href="/account?tab=addresses"
                    className="font-medium text-brand hover:underline"
                  >
                    Quản lý sổ địa chỉ
                  </Link>
                  .
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-10 sm:min-h-8"
                  onClick={() => {
                    setProvincesError(null);
                    setAddAddressOpen((v) => !v);
                  }}
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>{addAddressOpen ? "Đóng biểu mẫu thêm địa chỉ" : "Thêm địa chỉ mới"}</span>
                </Button>
              </div>

              {addAddressOpen && (
                <div className="space-y-3 rounded-xl border border-border bg-background p-4">
                  <p className="text-sm font-semibold text-foreground">
                    Thêm địa chỉ nhận hàng mới
                  </p>
                  {loadingProvinces ? (
                    <div
                      className="space-y-3 py-1"
                      aria-busy="true"
                      aria-label="Đang tải danh sách tỉnh/thành phố"
                    >
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                  ) : provincesError ? (
                    <Alert variant="destructive">
                      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                        <span>{provincesError}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-9"
                          onClick={() => void loadProvincesForAddressForm()}
                        >
                          Thử lại
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <AccountAddressForm
                      defaultRecipientName={order.buyerName || ""}
                      defaultPhone={order.buyerPhone || ""}
                      provinces={provinces}
                      initialProvinceCode={provinces[0]?.code || "79"}
                      initialWards={[]}
                      submitLabel="Lưu và chọn địa chỉ này"
                      showReferenceShippingFee={false}
                      onSaved={handleOrderAddressAdded}
                      onCancel={addresses.length > 0 ? () => setAddAddressOpen(false) : undefined}
                    />
                  )}
                </div>
              )}

              {addresses.length > 0 && (
                <>
                  <Field>
                    <FieldLabel htmlFor="order-new-address">Chọn địa chỉ từ sổ địa chỉ</FieldLabel>
                    <Select
                      value={selectedNewAddrId}
                      onValueChange={(value) => {
                        setSelectedNewAddrId(value);
                        setAddrPreview(null);
                        setAddrPreviewForId("");
                        setAcceptFeeIncrease(false);
                        setAddrUpdateFeedback(null);
                      }}
                    >
                      <SelectTrigger id="order-new-address" className="h-10 w-full bg-background">
                        <SelectValue placeholder="Chọn địa chỉ" />
                      </SelectTrigger>
                      <SelectContent>
                        {addresses.map((addr) => (
                          <SelectItem key={addr.id} value={addr.id}>
                            {addr.recipient_name} · {addr.recipient_phone} —{" "}
                            {formatAddressLine(
                              addr.street_address,
                              addr.ward_name,
                              addr.province_name
                            )}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!selectedNewAddrId || loadingAddrPreview}
                      onClick={() => void handlePreviewAddressUpdate()}
                      className="min-h-10 sm:min-h-8"
                    >
                      {loadingAddrPreview ? "Đang kiểm tra phí..." : "Xem trước phí vận chuyển mới"}
                    </Button>
                  </div>
                </>
              )}

              {addrPreview && (
                <div className="space-y-3 rounded-xl border border-border bg-background p-4">
                  <div className="space-y-1 text-sm tabular-nums">
                    <p>
                      Phí vận chuyển: {formatVnd(addrPreview.old_shipping_fee_vnd)} →{" "}
                      <strong>{formatVnd(addrPreview.new_shipping_fee_vnd)}</strong>
                    </p>
                    <p>
                      Tổng thanh toán mới:{" "}
                      <strong>{formatVnd(addrPreview.new_total_payable_vnd)}</strong>
                    </p>
                  </div>

                  {addrPreviewCls === "prepaid_increase_blocked" ? (
                    <Alert variant="destructive">
                      <AlertDescription>
                        Phí vận chuyển mới cao hơn đơn hàng đã thanh toán trước. Hiện chưa hỗ trợ
                        thu thêm phụ phí.
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <>
                      {addrPreviewCls === "prepaid_surcharge_required" && (
                        <Alert className="border-border bg-badge-warning-bg/50">
                          <AlertDescription className="text-foreground">
                            <p>
                              Đơn hàng đã thanh toán trước. Phí vận chuyển mới tăng thêm{" "}
                              <strong className="tabular-nums">
                                {formatVnd(addrPreview.fee_delta_vnd)}
                              </strong>
                              . Địa chỉ cũ vẫn được giữ nguyên cho tới khi bạn hoàn tất thanh toán
                              khoản phụ phí này.
                            </p>
                          </AlertDescription>
                        </Alert>
                      )}
                      {(addrPreviewCls === "cod_increase" ||
                        addrPreviewCls === "pending_online_increase") && (
                        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                          <Checkbox
                            checked={acceptFeeIncrease}
                            onCheckedChange={(checked) => setAcceptFeeIncrease(checked === true)}
                            className="mt-0.5"
                          />
                          <span>
                            Tôi đồng ý trả thêm{" "}
                            <strong className="tabular-nums">
                              {formatVnd(addrPreview.fee_delta_vnd)}
                            </strong>{" "}
                            {addrPreviewCls === "cod_increase"
                              ? "chênh lệch phí vận chuyển khi nhận hàng (COD)."
                              : "chênh lệch phí vận chuyển cho đơn đang chờ thanh toán."}
                          </span>
                        </label>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={
                            submittingAddrUpdate ||
                            addressInProgressLock ||
                            ((addrPreviewCls === "cod_increase" ||
                              addrPreviewCls === "pending_online_increase") &&
                              !acceptFeeIncrease)
                          }
                          onClick={() => void handleConfirmAddressUpdate()}
                          className="min-h-10 sm:min-h-8"
                        >
                          {submittingAddrUpdate
                            ? "Đang cập nhật..."
                            : addrPreviewCls === "prepaid_surcharge_required"
                              ? `Trả thêm ${formatVnd(addrPreview.fee_delta_vnd)}`
                              : addrPreviewCls === "cod_increase" ||
                                  addrPreviewCls === "pending_online_increase"
                                ? "Xác nhận trả thêm"
                                : "Xác nhận đổi địa chỉ"}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="min-h-10 sm:min-h-8"
                          onClick={() => {
                            setAddrPreview(null);
                            setAddrPreviewForId("");
                            setAcceptFeeIncrease(false);
                            setAddressInProgressLock(false);
                          }}
                        >
                          Giữ địa chỉ cũ
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {pendingSurcharge && (
                <div
                  data-address-surcharge-panel="true"
                  className="space-y-3 rounded-xl border border-brand/40 bg-background p-4 text-sm"
                >
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">
                      Thanh toán phụ phí đổi địa chỉ:{" "}
                      <span className="text-brand tabular-nums">
                        {formatVnd(pendingSurcharge.amountVnd)}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Địa chỉ giao hàng cũ vẫn được giữ nguyên nếu bạn chưa hoàn tất khoản phụ phí
                      này.
                      {pendingSurcharge.expiresAt
                        ? ` Hạn thanh toán: ${formatDateTimeVi(pendingSurcharge.expiresAt)}.`
                        : ""}
                    </p>
                  </div>
                  {pendingSurcharge.qrUrl && (
                    <div className="flex flex-col items-start gap-2">
                      <img
                        src={pendingSurcharge.qrUrl}
                        alt="Mã QR thanh toán phụ phí đổi địa chỉ"
                        className="size-44 rounded-xl border border-border bg-white p-1.5 object-contain"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button asChild size="sm" className="min-h-10 sm:min-h-8">
                      <Link
                        href={`/checkout/pending/${encodeURIComponent(pendingSurcharge.paymentId)}?order=${encodeURIComponent(order.id)}`}
                      >
                        Mở trang thanh toán phụ phí
                      </Link>
                    </Button>
                    {pendingSurcharge.payUrl && (
                      <Button asChild variant="outline" size="sm" className="min-h-10 sm:min-h-8">
                        <a href={pendingSurcharge.payUrl} target="_blank" rel="noopener noreferrer">
                          Thanh toán qua cổng thanh toán
                        </a>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="min-h-10 sm:min-h-8"
                      onClick={() => setPendingSurcharge(null)}
                    >
                      Giữ địa chỉ cũ
                    </Button>
                  </div>
                </div>
              )}

              {addrUpdateFeedback && (
                <Alert variant={addrUpdateFeedback.ok ? "default" : "destructive"}>
                  <AlertDescription>{addrUpdateFeedback.message}</AlertDescription>
                </Alert>
              )}
            </CollapsibleContent>
          </Collapsible>
        </Card>
      )}

      {/* Read-only Order Timeline (always visible per A2) */}
      {orderTimelineItems.length > 0 && (
        <Card className="border border-border">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle>Nhật ký hành trình</CardTitle>
            <CardAction>
              <span className="text-xs text-muted-foreground tabular-nums">
                {orderTimelineItems.length} mốc
              </span>
            </CardAction>
          </CardHeader>
          <CardContent>
            <Timeline items={orderTimelineItems} />
          </CardContent>
        </Card>
      )}

      {/* Cancel Order Collapsible */}
      {order.canCancel && (
        <Card className="border border-border py-0">
          <Collapsible open={cancelOpen} onOpenChange={setCancelOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-destructive transition-colors hover:bg-accent/50 md:px-5"
              >
                <span>Hủy đơn hàng</span>
                <ChevronDown
                  className={cn("size-4 shrink-0 transition-transform", cancelOpen && "rotate-180")}
                  aria-hidden="true"
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className="border-t border-border px-4 py-4 md:px-5">
              <form className="space-y-4" onSubmit={handleCancelSubmit}>
                <Field>
                  <FieldLabel htmlFor="cancel-reason">Lý do hủy</FieldLabel>
                  <Select
                    value={cancelReason}
                    onValueChange={setCancelReason}
                    disabled={cancelling}
                  >
                    <SelectTrigger id="cancel-reason" className="h-10 w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CANCEL_REASONS.map((reason) => (
                        <SelectItem key={reason} value={reason}>
                          {reason}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                {cancelError && <FieldError>{cancelError}</FieldError>}
                <Button
                  type="submit"
                  variant="destructive"
                  size="sm"
                  disabled={cancelling}
                  className="min-h-10 sm:min-h-9"
                >
                  {cancelling ? "Đang hủy..." : "Xác nhận hủy đơn hàng"}
                </Button>
              </form>
            </CollapsibleContent>
          </Collapsible>
        </Card>
      )}
    </>
  );

  const asideColumn = (
    <>
      <Card className="border border-border">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>Địa chỉ nhận hàng</CardTitle>
          {order.shippingAddress && (
            <CardAction>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-10 sm:size-8"
                aria-label="Sao chép địa chỉ nhận hàng"
                onClick={() => void copyValue(order.shippingAddress, "địa chỉ")}
              >
                <Copy className="size-3.5" aria-hidden="true" />
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-2.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-foreground">{order.buyerName || "Người nhận"}</span>
            {order.buyerPhone && (
              <div className="flex items-center gap-1">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {order.buyerPhone}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-10 sm:size-7"
                  aria-label="Sao chép số điện thoại"
                  onClick={() => void copyValue(order.buyerPhone, "số điện thoại")}
                >
                  <Copy className="size-3" aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
          <p className="text-sm leading-5 text-muted-foreground">
            {order.shippingAddress || "Đang cập nhật địa chỉ"}
          </p>
          {order.trackingCode && (
            <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
              <span className="truncate tabular-nums">
                {order.carrier ? `${order.carrier} · ` : ""}
                Vận đơn: <strong className="text-foreground">{order.trackingCode}</strong>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-10 sm:size-7"
                aria-label="Sao chép mã vận đơn"
                onClick={() => void copyValue(order.trackingCode!, "mã vận đơn")}
              >
                <Copy className="size-3" aria-hidden="true" />
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border border-border">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle>Thanh toán</CardTitle>
          {payMeta && (
            <CardAction>
              <StatusBadge
                tone={paymentStatusTone(
                  order.paymentStatusRaw,
                  order.paymentMethodRaw,
                  order.backendStatus,
                  refundContext
                )}
              >
                {payMeta.label}
              </StatusBadge>
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="font-medium text-foreground">
            {getPaymentMethodLabel(order.paymentMethodRaw)}
          </p>

          <dl className="space-y-2 text-sm tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Tạm tính</dt>
              <dd className="text-foreground">{formatVnd(order.subtotal)}</dd>
            </div>
            {order.shopProgramDiscount > 0 && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Giảm giá chương trình cửa hàng</dt>
                <dd className="text-badge-success-ink">
                  {formatSignedVnd(-order.shopProgramDiscount)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Mã giảm giá</dt>
              <dd
                className={
                  order.shopVoucherDiscount > 0 ? "text-badge-success-ink" : "text-muted-foreground"
                }
              >
                {order.shopVoucherDiscount > 0 ? formatSignedVnd(-order.shopVoucherDiscount) : "0₫"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Phí vận chuyển</dt>
              <dd className="text-foreground">{formatVnd(order.shippingFee)}</dd>
            </div>
            {order.shopFreeshipDiscount > 0 && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Cửa hàng hỗ trợ phí vận chuyển</dt>
                <dd className="text-badge-success-ink">
                  {formatSignedVnd(-order.shopFreeshipDiscount)}
                </dd>
              </div>
            )}
          </dl>

          <Separator />

          <div className="flex items-baseline justify-between gap-2">
            <span className="font-semibold text-foreground">Tổng thanh toán</span>
            <Money vnd={order.total} size="lg" />
          </div>
          {hasOrderInvoice(order.backendStatus, order.paymentStatusRaw) && (
            <InvoiceDownloadButton
              endpoint={`/api/orders/${encodeURIComponent(order.id)}/invoice`}
              orderCode={order.orderCode}
              onError={showToast}
              className="min-h-10 w-full sm:min-h-9"
            />
          )}
        </CardContent>
      </Card>
    </>
  );

  return (
    <div className={cn(SITE_PAGE_CONTAINER, "space-y-6")}>
      {renderBreadcrumb()}

      <header className="flex w-full flex-col gap-4 border-b border-border pb-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground tabular-nums md:text-3xl">
              Chi tiết đơn hàng <span className="whitespace-nowrap">{order.orderCode}</span>
            </h1>
            <StatusBadge tone={headerOrderStatusTone}>{statusMeta.label}</StatusBadge>
            {payMeta && shouldShowSeparatePaymentBadge(statusMeta.label, payMeta.label) && (
              <StatusBadge
                tone={paymentStatusTone(
                  order.paymentStatusRaw,
                  order.paymentMethodRaw,
                  order.backendStatus,
                  refundContext
                )}
              >
                {payMeta.label}
              </StatusBadge>
            )}
          </div>
          <p className="text-sm text-muted-foreground tabular-nums">
            {brandName}
            {order.createdAt ? ` · ${formatDateTimeVi(order.createdAt)}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showOnlinePaymentBox && order.paymentId && (
            <Button asChild size="sm" className="min-h-10 sm:min-h-9">
              <Link
                href={resolveOrderContinuePaymentHref({
                  orderId: order.id,
                  paymentId: order.paymentId,
                  awaitingTopupPaymentId,
                })}
              >
                Tiếp tục thanh toán
              </Link>
            </Button>
          )}
          {order.canConfirmReceived && (
            <Button
              type="button"
              size="sm"
              disabled={confirming}
              onClick={() => {
                if (canOpenConfirmReceivedDialog(order, confirming)) {
                  setConfirmReceivedOpen(true);
                }
              }}
              className="min-h-10 sm:min-h-9"
            >
              {confirming
                ? CONFIRM_RECEIVED_DIALOG_COPY.submittingLabel
                : CONFIRM_RECEIVED_DIALOG_COPY.triggerLabel}
            </Button>
          )}
          {order.canRequestReturn && !returnRequest && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 sm:min-h-9"
              onClick={() => {
                setReturnError(null);
                setReturnReason(INITIAL_BUYER_RETURN_REASON);
                setReturnWizardStep(1);
                setReturnSheetOpen(true);
              }}
            >
              Yêu cầu trả hàng/hoàn tiền
            </Button>
          )}
          {chatEnabled && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                dispatchOpenSiteChat({
                  orderContext: {
                    id: order.id,
                    orderCode: order.orderCode,
                  },
                })
              }
              className="min-h-10 sm:min-h-9"
            >
              <MessageCircle className="size-4" aria-hidden="true" />
              <span>Chat với cửa hàng</span>
            </Button>
          )}
          <Button
            type="button"
            variant={hasPrimaryHeaderAction ? "secondary" : "default"}
            size="sm"
            disabled={reordering}
            onClick={() => void handleReorder()}
            className="min-h-10 sm:min-h-9"
          >
            {reordering ? "Đang thêm..." : "Mua lại"}
          </Button>
        </div>
      </header>

      <DetailLayout main={mainColumn} aside={asideColumn} className="max-w-none gap-6" />

      {suggestedProducts.length > 0 && (
        <ProductAddonStrip title={`Gợi ý từ ${brandName}`} products={suggestedProducts} />
      )}

      {/* Guided Return Request Sheet (step indicator + reason + evidence + confirm) */}
      {order.canRequestReturn && (
        <Sheet open={returnSheetOpen} onOpenChange={setReturnSheetOpen}>
          <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-lg">
            <SheetHeader className="border-b border-border px-5 py-4">
              <SheetTitle>{wizardReturnCopy.sheetTitle}</SheetTitle>
              <SheetDescription className="tabular-nums">
                Bước {returnWizardStep} / {RETURN_WIZARD_STEPS.length} · Đơn{" "}
                <span className="whitespace-nowrap">{order.orderCode}</span>
              </SheetDescription>
              <div className="space-y-2 pt-2">
                <Progress
                  value={Math.round((returnWizardStep / RETURN_WIZARD_STEPS.length) * 100)}
                  aria-label={`Bước ${returnWizardStep} trên ${RETURN_WIZARD_STEPS.length}`}
                />
                <ol className="grid grid-cols-3 gap-1.5">
                  {RETURN_WIZARD_STEPS.map((st) => {
                    const active = st.id === returnWizardStep;
                    const done = st.id < returnWizardStep;
                    return (
                      <li key={st.id} className="min-w-0">
                        <button
                          type="button"
                          disabled={st.id > returnWizardStep}
                          onClick={() => {
                            if (st.id < returnWizardStep) setReturnWizardStep(st.id);
                          }}
                          className={cn(
                            "flex w-full min-w-0 items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs transition-colors disabled:cursor-default",
                            active
                              ? "border-brand bg-background font-semibold text-foreground"
                              : done
                                ? "border-brand/40 bg-background text-foreground hover:bg-accent"
                                : "border-border text-muted-foreground opacity-70"
                          )}
                        >
                          <span
                            className={cn(
                              "flex size-4 shrink-0 items-center justify-center rounded-full text-xs",
                              done || active
                                ? "bg-brand text-brand-foreground"
                                : "border border-border"
                            )}
                          >
                            {done ? <Check className="size-2.5" /> : st.id}
                          </span>
                          <span className="truncate">{st.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </SheetHeader>

            <form className="flex min-h-0 flex-1 flex-col" onSubmit={handleReturnSubmit} noValidate>
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
                {returnWizardStep === 1 && (
                  <>
                    <Field>
                      <FieldLabel>Hình thức xử lý</FieldLabel>
                      <div
                        className="grid grid-cols-2 gap-2"
                        role="radiogroup"
                        aria-label="Hình thức xử lý"
                      >
                        {(
                          [
                            {
                              value: "REFUND" as const,
                              title: "Trả hàng hoàn tiền",
                              desc: "Gửi trả hàng và nhận lại tiền thanh toán",
                            },
                            {
                              value: "EXCHANGE" as const,
                              title: "Đổi hàng",
                              desc: "Đổi sang phân loại khác cùng sản phẩm",
                            },
                          ] as const
                        ).map((opt) => {
                          const active = returnType === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              disabled={submittingReturn}
                              onClick={() => {
                                setReturnType(opt.value);
                                if (
                                  opt.value === "EXCHANGE" &&
                                  !findSelectableExchangeSkuOption(exchangeOptions, exchangeSkuId)
                                ) {
                                  setExchangeSkuId(getDefaultExchangeSkuId(exchangeOptions));
                                }
                                if (returnError) setReturnError(null);
                              }}
                              className={cn(
                                "rounded-xl border p-3 text-left transition-colors",
                                active
                                  ? "border-brand bg-background ring-1 ring-brand/30"
                                  : "border-border bg-background hover:bg-muted/40"
                              )}
                            >
                              <span className="block text-sm font-medium text-foreground">
                                {opt.title}
                              </span>
                              <span className="mt-0.5 block text-xs text-muted-foreground">
                                {opt.desc}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </Field>

                    {returnType === "EXCHANGE" && (
                      <Field>
                        <FieldLabel htmlFor="return-exchange-sku">
                          Phân loại sản phẩm thay thế
                        </FieldLabel>
                        {selectableExchangeOptions.length > 0 ? (
                          <Select
                            value={exchangeSkuId}
                            onValueChange={(val) => {
                              if (!findSelectableExchangeSkuOption(exchangeOptions, val)) return;
                              setExchangeSkuId(val);
                              if (returnError) setReturnError(null);
                            }}
                            disabled={submittingReturn}
                          >
                            <SelectTrigger
                              id="return-exchange-sku"
                              className="h-10 w-full bg-background"
                            >
                              <SelectValue placeholder="Chọn phân loại thay thế" />
                            </SelectTrigger>
                            <SelectContent>
                              {exchangeOptions.map((opt) => (
                                <SelectItem
                                  key={opt.skuId}
                                  value={opt.skuId}
                                  disabled={opt.disabled}
                                  className="tabular-nums"
                                >
                                  {formatExchangeSkuOptionText(opt)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <Alert className="border-border">
                            <AlertCircle className="size-4" aria-hidden="true" />
                            <AlertDescription>
                              Sản phẩm hiện không còn phân loại thay thế phù hợp để đổi hàng. Vui
                              lòng chọn Trả hàng hoàn tiền.
                            </AlertDescription>
                          </Alert>
                        )}
                      </Field>
                    )}

                    <Field>
                      <FieldLabel htmlFor="return-reason">Lý do trả hàng/đổi hàng</FieldLabel>
                      <Select
                        value={returnReason}
                        onValueChange={(value) => {
                          setReturnReason(value);
                          if (returnError) setReturnError(null);
                        }}
                        disabled={submittingReturn}
                      >
                        <SelectTrigger
                          id="return-reason"
                          aria-describedby={
                            !isReturnReasonChosen ? "return-reason-hint" : undefined
                          }
                          className="h-10 w-full bg-background"
                        >
                          <SelectValue placeholder="Chọn lý do" />
                        </SelectTrigger>
                        <SelectContent>
                          {RETURN_REASONS.map((reason) => (
                            <SelectItem key={reason} value={reason}>
                              {reason}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!isReturnReasonChosen && (
                        <FieldDescription id="return-reason-hint">
                          {SELECT_RETURN_REASON_HINT}
                        </FieldDescription>
                      )}
                    </Field>

                    <Field data-invalid={Boolean(returnError) || undefined}>
                      <FieldLabel htmlFor="return-note">
                        Mô tả chi tiết tình trạng sản phẩm
                      </FieldLabel>
                      <Textarea
                        id="return-note"
                        rows={4}
                        aria-invalid={Boolean(returnError) || undefined}
                        aria-describedby={returnError ? "return-form-error" : undefined}
                        value={returnDetail}
                        onChange={(e) => {
                          setReturnDetail(e.target.value);
                          if (returnError) setReturnError(null);
                        }}
                        placeholder="Mô tả chi tiết tình trạng sản phẩm khi nhận và lý do trả hàng/đổi hàng..."
                        disabled={submittingReturn}
                        className="bg-background"
                      />
                      <FieldDescription>
                        Nêu rõ tình trạng sản phẩm hoặc lý do (tối thiểu 5 ký tự) để {brandName}{" "}
                        phản hồi nhanh hơn.
                      </FieldDescription>
                    </Field>
                  </>
                )}

                {returnWizardStep === 2 && (
                  <EvidenceImageUploader
                    id="return-evidence-upload"
                    orderId={order.id}
                    label={`Ảnh bằng chứng (tối đa ${EVIDENCE_MAX_COUNT} ảnh)`}
                    description="Tải ảnh chụp thực tế tình trạng sản phẩm hoặc tem nhãn. Ảnh được lưu riêng tư và chỉ hiển thị cho bạn, cửa hàng và quản trị viên."
                    items={returnEvidenceItems}
                    onChange={setReturnEvidenceItems}
                    maxItems={EVIDENCE_MAX_COUNT}
                    disabled={submittingReturn}
                  />
                )}

                {returnWizardStep === 3 && (
                  <div className="space-y-4">
                    <dl
                      data-return-confirmation-summary="true"
                      className="space-y-3 rounded-xl border border-border bg-background p-4 text-sm"
                    >
                      <div>
                        <div className="flex items-baseline justify-between gap-3">
                          <dt className="text-xs font-medium text-muted-foreground">
                            Số tiền hoàn dự kiến
                          </dt>
                          <dd className="shrink-0 tabular-nums">
                            <Money
                              vnd={returnConfirmationSummary.expectedRefundVnd ?? 0}
                              size="md"
                            />
                          </dd>
                        </div>
                        {returnConfirmationSummary.refundAmountNote && (
                          <p className="mt-1 text-xs leading-5 text-muted-foreground tabular-nums">
                            {returnConfirmationSummary.refundAmountNote}
                          </p>
                        )}
                      </div>
                      <Separator />
                      <div>
                        <dt className="text-xs font-medium text-muted-foreground">
                          Phí gửi trả và người chịu
                        </dt>
                        <dd className="mt-1 space-y-1">
                          <p className="font-medium text-foreground">
                            {returnConfirmationSummary.returnFeeHeadline}
                          </p>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {returnConfirmationSummary.returnFeeDetail}
                          </p>
                        </dd>
                      </div>
                      <Separator />
                      <div>
                        <dt className="text-xs font-medium text-muted-foreground">
                          Tiền hoàn về đâu
                        </dt>
                        <dd className="mt-1 space-y-1">
                          <p className="font-medium text-foreground">
                            {returnConfirmationSummary.refundDestinationHeadline}
                          </p>
                          <p className="text-xs leading-5 text-muted-foreground">
                            {returnConfirmationSummary.refundDestinationDetail}
                          </p>
                        </dd>
                      </div>
                    </dl>

                    <div className="space-y-2.5 rounded-xl border border-border bg-background p-4 text-sm">
                      <div>
                        <span className="text-xs font-medium text-muted-foreground">
                          Hình thức xử lý
                        </span>
                        <p className="font-medium text-foreground">
                          {getReturnTypeLabel(returnType)}
                          {returnType === "EXCHANGE" && selectedExchangeOption
                            ? ` · ${selectedExchangeOption.label} · ${formatVnd(selectedExchangeOption.priceVnd)}`
                            : ""}
                        </p>
                      </div>
                      <Separator />
                      <div>
                        <span className="text-xs font-medium text-muted-foreground">
                          Lý do trả hàng/đổi hàng
                        </span>
                        <p className="font-medium text-foreground">{returnReason}</p>
                      </div>
                      <Separator />
                      <div>
                        <span className="text-xs font-medium text-muted-foreground">
                          Mô tả tình trạng
                        </span>
                        <p className="break-words text-foreground">{returnDetail.trim()}</p>
                      </div>
                      <Separator />
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-muted-foreground">
                          Ảnh bằng chứng ({returnEvidenceItems.length}/{EVIDENCE_MAX_COUNT})
                        </span>
                        {returnEvidenceItems.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Chưa đính kèm ảnh bằng chứng.
                          </p>
                        ) : (
                          <div className="mt-2 grid grid-cols-4 gap-2">
                            {returnEvidenceItems.map((item, idx) => (
                              <div
                                key={item.key}
                                className="aspect-square overflow-hidden rounded-md border border-border bg-muted"
                              >
                                <img
                                  src={item.downloadPath}
                                  alt={`Ảnh bằng chứng ${idx + 1}`}
                                  className="size-full object-cover"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-xs leading-5 text-muted-foreground">
                      <p className="font-medium text-foreground">Quy trình xử lý sau khi gửi:</p>
                      <p className="mt-1">
                        {returnType === "EXCHANGE"
                          ? `${brandName} có 3 ngày phản hồi. Khi được duyệt đổi hàng, hệ thống sẽ tạo đơn thay thế với phân loại bạn đã chọn.`
                          : `${brandName} có 3 ngày phản hồi. Sau khi được duyệt, bạn bàn giao hàng hoàn theo vận đơn trong 5 ngày và nhận hoàn tiền sau khi cửa hàng kiểm tra xong.`}
                      </p>
                      {hasGifts && (
                        <p className="mt-1">
                          Đơn này có quà tặng. Khi gửi trả hàng, bạn gửi kèm cả quà tặng.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {returnError && <FieldError id="return-form-error">{returnError}</FieldError>}
              </div>

              <SheetFooter className="flex-col gap-2 border-t border-border px-5 py-4 sm:flex-row sm:flex-wrap sm:items-center">
                {returnWizardStep < 3 ? (
                  <Button
                    key="return-wizard-next"
                    type="button"
                    disabled={submittingReturn || !canAdvanceReturnWizard}
                    aria-describedby={
                      returnWizardStep === 1 && !isReturnReasonChosen
                        ? "return-reason-hint"
                        : undefined
                    }
                    onClick={handleAdvanceReturnStep}
                    className="order-1 min-h-10 w-full sm:order-3 sm:ml-auto sm:w-auto"
                  >
                    Tiếp theo
                  </Button>
                ) : (
                  <Button
                    key="return-wizard-submit"
                    type="submit"
                    disabled={submittingReturn}
                    className="order-1 min-h-10 w-full whitespace-normal sm:order-3 sm:w-auto"
                  >
                    {submittingReturn ? "Đang gửi..." : wizardReturnCopy.submitButtonLabel}
                  </Button>
                )}

                {returnWizardStep > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submittingReturn}
                    onClick={() => setReturnWizardStep((prev) => (prev === 3 ? 2 : 1))}
                    className="order-2 min-h-10 w-full sm:order-1 sm:w-auto"
                  >
                    Quay lại
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submittingReturn}
                    onClick={() => setReturnSheetOpen(false)}
                    className="order-2 min-h-10 w-full sm:order-1 sm:w-auto"
                  >
                    Đóng
                  </Button>
                )}

                {returnWizardStep === 3 && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={submittingReturn}
                    onClick={() => setReturnSheetOpen(false)}
                    className="order-3 min-h-10 w-full sm:order-2 sm:ml-auto sm:w-auto"
                  >
                    Hủy
                  </Button>
                )}
              </SheetFooter>
            </form>
          </SheetContent>
        </Sheet>
      )}

      <AlertDialog
        open={confirmReceivedOpen && order.canConfirmReceived}
        onOpenChange={(open) => {
          if (open || canCloseConfirmReceivedDialog(confirming)) {
            setConfirmReceivedOpen(open);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{CONFIRM_RECEIVED_DIALOG_COPY.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {CONFIRM_RECEIVED_DIALOG_COPY.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirming} className="min-h-10">
              {CONFIRM_RECEIVED_DIALOG_COPY.cancelLabel}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={confirming}
              className="min-h-10"
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmReceived();
              }}
            >
              {confirming
                ? CONFIRM_RECEIVED_DIALOG_COPY.submittingLabel
                : CONFIRM_RECEIVED_DIALOG_COPY.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={reorderConfirmOpen}
        onOpenChange={(open) => {
          if (!reordering) setReorderConfirmOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mua lại đơn hàng {order.orderCode}</AlertDialogTitle>
            <AlertDialogDescription>
              Đơn hàng này đã hủy. Chọn{" "}
              <strong className="font-semibold text-foreground">Mua lại</strong> để thêm{" "}
              <span className="tabular-nums">{reorderLines(order).length}</span> sản phẩm vào giỏ
              hàng và đặt hàng mới.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reordering} className="min-h-10">
              Đóng
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={reordering}
              className="min-h-10"
              onClick={(e) => {
                e.preventDefault();
                void handleReorder().then(() => setReorderConfirmOpen(false));
              }}
            >
              {reordering ? "Đang thêm..." : "Mua lại"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function OrderDetailClientView(props: OrderDetailClientViewProps) {
  return (
    <Suspense
      fallback={
        <div className={cn(SITE_PAGE_CONTAINER, "space-y-4")}>
          <DetailLoadingSkeleton />
        </div>
      }
    >
      <OrderDetailInner {...props} />
    </Suspense>
  );
}
