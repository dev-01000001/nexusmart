"use client";

import React, { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, RefreshCw, UserX, X } from "lucide-react";
import {
  DetailLayout,
  EmptyState,
  ErrorState,
  IndexRowCard,
  MetricStrip,
  Money,
  PageHeader,
  SaveBar,
  StatusBadge,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatDateVi, formatInt } from "@/lib/format";
import type {
  GatewayGetShopCustomerResponse,
  GatewayShopCustomer,
  GatewayShopCustomerOrderSummary,
  GatewayUpdateShopCustomerCRMResponse,
} from "@/lib/gateway-types";
import { resolveSellerOrderTone } from "../ops/sellerTone";
import { getSellerOrderStatusMeta } from "../sellerApiTypes";
import { useSellerContext } from "../SellerShell";
import { parseUiState } from "../types";
import {
  CUSTOMER_MAX_TAGS,
  CUSTOMER_NOTE_MAX_RUNES,
  CUSTOMER_TAG_MAX_RUNES,
  SELLER_CUSTOMER_ORDERS_PAGE_SIZE,
  areTagListsEqual,
  countRunes,
  formatCustomerAddress,
  mergePendingTagInput,
  validateCustomerNote,
} from "./customerUtils";

const EMPTY_DASH = "—";

export interface SellerCustomerDetailClientProps {
  buyerId: string;
  initialCustomer: GatewayShopCustomer | null;
  initialOrders: GatewayShopCustomerOrderSummary[];
  initialOrdersPage?: number;
  initialOrdersTotal: number;
  loadError: string | null;
}

export function SellerCustomerDetailClient({
  buyerId,
  initialCustomer,
  initialOrders,
  initialOrdersPage = 1,
  initialOrdersTotal,
  loadError,
}: SellerCustomerDetailClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const uiState = parseUiState(searchParams.get("state"));
  const { showToast } = useSellerContext();

  const [customer, setCustomer] = useState<GatewayShopCustomer | null>(initialCustomer);
  const [orders, setOrders] = useState<GatewayShopCustomerOrderSummary[]>(initialOrders);
  const [ordersPage, setOrdersPage] = useState<number>(initialOrdersPage);
  const [ordersTotal, setOrdersTotal] = useState<number>(initialOrdersTotal);
  const [errorMsg, setErrorMsg] = useState<string | null>(loadError);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  // Editable CRM fields
  const [noteDraft, setNoteDraft] = useState<string>(initialCustomer?.note ?? "");
  const [tagsDraft, setTagsDraft] = useState<string[]>(initialCustomer?.tags ?? []);
  const [tagInput, setTagInput] = useState<string>("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [tagError, setTagError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  const savedNote = (customer?.note ?? "").trim();
  const savedTags = useMemo(() => customer?.tags ?? [], [customer?.tags]);

  const isDirty = Boolean(
    customer &&
    (noteDraft.trim() !== savedNote ||
      !areTagListsEqual(tagsDraft, savedTags) ||
      tagInput.trim().length > 0)
  );

  const noteRuneCount = useMemo(() => countRunes(noteDraft), [noteDraft]);

  const fetchDetail = useCallback(
    async (targetOrdersPage: number, opts?: { preserveDraft?: boolean }) => {
      const isPageChange = opts?.preserveDraft === true;
      if (isPageChange) {
        setOrdersLoading(true);
        setOrdersError(null);
      } else {
        setRefreshing(true);
        setErrorMsg(null);
      }
      try {
        const res = await api<GatewayGetShopCustomerResponse>(
          `/api/seller/customers/${encodeURIComponent(buyerId)}?orders_page=${targetOrdersPage}&orders_page_size=${SELLER_CUSTOMER_ORDERS_PAGE_SIZE}`
        );
        setCustomer(res.customer);
        setOrders(res.orders ?? []);
        setOrdersPage(res.orders_page ?? targetOrdersPage);
        setOrdersTotal(res.orders_total ?? 0);
        if (!isPageChange) {
          setNoteDraft(res.customer.note ?? "");
          setTagsDraft(res.customer.tags ?? []);
          setTagInput("");
          setNoteError(null);
          setTagError(null);
          setSaveError(null);
        }
      } catch (err) {
        const msg = getErrorMessage(err, "Không thể tải hồ sơ khách hàng. Vui lòng thử lại sau.");
        if (isPageChange) {
          setOrdersError(msg);
        } else {
          setErrorMsg(msg);
        }
      } finally {
        if (isPageChange) {
          setOrdersLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [buyerId]
  );

  const handleAddTagsFromInput = () => {
    if (!tagInput.trim()) return;
    const merged = mergePendingTagInput(tagsDraft, tagInput);
    if (!merged.ok) {
      setTagError(merged.message);
      return;
    }
    setTagsDraft(merged.value);
    setTagInput("");
    setTagError(null);
    setSaveError(null);
  };

  const handleRemoveTag = (target: string) => {
    setTagsDraft((prev) => prev.filter((item) => item !== target));
    setTagError(null);
    setSaveError(null);
  };

  const handleDiscard = () => {
    setNoteDraft(customer?.note ?? "");
    setTagsDraft(customer?.tags ?? []);
    setTagInput("");
    setNoteError(null);
    setTagError(null);
    setSaveError(null);
  };

  const handleSave = async () => {
    if (!customer || saving) return;

    const noteRes = validateCustomerNote(noteDraft);
    if (!noteRes.ok) {
      setNoteError(noteRes.message);
      return;
    }

    const tagsRes = mergePendingTagInput(tagsDraft, tagInput);
    if (!tagsRes.ok) {
      setTagError(tagsRes.message);
      return;
    }

    setNoteError(null);
    setTagError(null);
    setSaveError(null);
    setSaving(true);
    try {
      const res = await api<GatewayUpdateShopCustomerCRMResponse>(
        `/api/seller/customers/${encodeURIComponent(customer.buyer_id)}`,
        {
          method: "PATCH",
          body: {
            note: noteRes.value,
            tags: tagsRes.value,
          },
        }
      );
      if (res.customer) {
        setCustomer(res.customer);
        setNoteDraft(res.customer.note ?? "");
        setTagsDraft(res.customer.tags ?? []);
      }
      setTagInput("");
      router.refresh();
      showToast("Đã lưu ghi chú và tag khách hàng.");
    } catch (err) {
      setSaveError(
        getErrorMessage(err, "Không thể lưu ghi chú và tag khách hàng. Vui lòng thử lại.")
      );
    } finally {
      setSaving(false);
    }
  };

  if (uiState === "loading") {
    return (
      <div className="mx-auto max-w-[1000px] space-y-4">
        <PageHeader title="Hồ sơ khách hàng" backHref="/seller/customers" />
        <Card role="status" aria-label="Đang tải hồ sơ khách hàng...">
          <CardContent className="space-y-3 py-6">
            <Skeleton className="h-6 w-52" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-36 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (uiState === "error" || (errorMsg && !customer)) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-4">
        <PageHeader title="Hồ sơ khách hàng" backHref="/seller/customers" />
        <ErrorState
          title="Không thể tải hồ sơ khách hàng"
          description={errorMsg ?? "Hệ thống tạm thời chưa phản hồi. Vui lòng thử lại sau."}
          onRetry={() => void fetchDetail(ordersPage)}
        />
      </div>
    );
  }

  if (uiState === "empty" || !customer) {
    return (
      <div className="mx-auto max-w-[1000px] space-y-4">
        <PageHeader title="Không tìm thấy khách hàng" backHref="/seller/customers" />
        <EmptyState
          icon={UserX}
          title="Không tìm thấy khách hàng này tại cửa hàng"
          description="Khách hàng chưa từng phát sinh đơn hàng tại cửa hàng của bạn hoặc đường dẫn không hợp lệ."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link href="/seller/customers">Quay lại danh sách khách hàng</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const displayName = customer.display_name.trim() || "Khách hàng";
  const subtitleParts: string[] = [];
  if (customer.first_order_at) {
    subtitleParts.push(`Khách hàng từ ${formatDateVi(customer.first_order_at)}`);
  }
  if (customer.last_order_at) {
    subtitleParts.push(`mua gần nhất lúc ${formatDateTimeVi(customer.last_order_at)}`);
  }
  const subtitle = subtitleParts.join(", ") || undefined;

  const fullAddress = formatCustomerAddress(customer.last_shipping_address);
  const recipientName = customer.last_shipping_address?.recipient_name?.trim() || "";
  const recipientPhoneMasked = customer.last_shipping_address?.recipient_phone?.trim() || "";

  const ordersTotalPages = Math.max(1, Math.ceil(ordersTotal / SELLER_CUSTOMER_ORDERS_PAGE_SIZE));
  const ordersStart =
    ordersTotal === 0 ? 0 : (ordersPage - 1) * SELLER_CUSTOMER_ORDERS_PAGE_SIZE + 1;
  const ordersEnd = Math.min(
    ordersTotal,
    (ordersPage - 1) * SELLER_CUSTOMER_ORDERS_PAGE_SIZE + orders.length
  );

  return (
    <div className="mx-auto max-w-[1000px] space-y-4">
      <SaveBar
        visible={isDirty}
        saving={saving}
        message="Thay đổi ghi chú và tag chưa lưu"
        onDiscard={handleDiscard}
        onSave={() => void handleSave()}
      />

      <PageHeader
        title={displayName}
        backHref="/seller/customers"
        subtitle={subtitle}
        secondaryActions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={refreshing}
            onClick={() => void fetchDetail(ordersPage)}
          >
            <RefreshCw
              className={refreshing ? "size-3.5 animate-spin" : "size-3.5"}
              aria-hidden="true"
            />
            <span>Làm mới</span>
          </Button>
        }
      />

      {errorMsg ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      ) : null}

      <MetricStrip
        items={[
          {
            label: "Tổng chi tiêu",
            value: <Money vnd={customer.total_spent_vnd} size="lg" />,
            hint: "Trừ đơn chờ thanh toán, hủy và trả hàng",
          },
          {
            label: "Tổng số đơn",
            value: formatInt(customer.orders_count),
            hint: `${formatInt(customer.completed_orders_count)} hoàn tất`,
          },
          {
            label: "Đơn hủy / trả hàng",
            value: `${formatInt(customer.cancelled_orders_count)} / ${formatInt(customer.returned_orders_count)}`,
            hint: "Đã hủy / Đã trả",
          },
          {
            label: "Đơn gần nhất",
            value: customer.last_order_at ? formatDateVi(customer.last_order_at) : EMPTY_DASH,
            hint: customer.last_order_code || undefined,
          },
        ]}
      />

      <DetailLayout
        main={
          <Card aria-label="Lịch sử đơn hàng tại cửa hàng">
            <CardHeader>
              <CardTitle>Đơn hàng tại cửa hàng</CardTitle>
              <CardDescription className="tabular-nums">
                {ordersTotal === 0
                  ? "Chưa có đơn hàng nào."
                  : `Hiển thị ${formatInt(ordersStart)}–${formatInt(ordersEnd)} trên tổng ${formatInt(ordersTotal)} đơn hàng (mới nhất trước).`}
              </CardDescription>
            </CardHeader>

            <CardContent className="px-0 md:px-0">
              {ordersError ? (
                <div className="px-4 pb-3 md:px-5">
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" aria-hidden="true" />
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                      <span>{ordersError}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void fetchDetail(ordersPage, { preserveDraft: true })}
                      >
                        Thử lại
                      </Button>
                    </AlertDescription>
                  </Alert>
                </div>
              ) : null}

              {ordersLoading ? (
                <div
                  role="status"
                  aria-label="Đang tải danh sách đơn hàng..."
                  className="space-y-2.5 px-4 py-2 md:px-5"
                >
                  {Array.from({ length: 4 }).map((_, idx) => (
                    <Skeleton key={idx} className="h-11 w-full" />
                  ))}
                </div>
              ) : orders.length === 0 ? (
                <p className="px-4 py-6 text-center text-[13px] text-muted-foreground md:px-5">
                  Chưa có đơn hàng nào để hiển thị.
                </p>
              ) : (
                <>
                  {/* Desktop Orders Table */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="pl-5">Đơn hàng</TableHead>
                          <TableHead>Trạng thái</TableHead>
                          <TableHead className="text-right">Thanh toán</TableHead>
                          <TableHead className="pr-5 text-right">Đã hoàn tiền</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {orders.map((order) => {
                          const orderHref = `/seller/orders/${encodeURIComponent(order.order_id)}`;
                          const statusMeta = getSellerOrderStatusMeta(order.status);
                          const statusTone = resolveSellerOrderTone(order.status);
                          return (
                            <TableRow key={order.order_id}>
                              <TableCell className="pl-5">
                                <Link
                                  href={orderHref}
                                  className="block font-medium text-foreground underline-offset-4 hover:text-brand hover:underline"
                                >
                                  {order.order_code}
                                </Link>
                                <div className="text-xs text-muted-foreground tabular-nums">
                                  {order.created_at
                                    ? formatDateTimeVi(order.created_at)
                                    : EMPTY_DASH}
                                </div>
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                <StatusBadge tone={statusTone}>{statusMeta.label}</StatusBadge>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                <Money vnd={order.total_payable_vnd} size="sm" />
                              </TableCell>
                              <TableCell className="pr-5 text-right tabular-nums">
                                {order.refunded_vnd > 0 ? (
                                  <Money
                                    vnd={order.refunded_vnd}
                                    size="sm"
                                    className="[&>span:first-child]:text-destructive"
                                  />
                                ) : (
                                  <span className="text-muted-foreground">{EMPTY_DASH}</span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile Orders List (< 768px) */}
                  <div className="md:hidden">
                    {orders.map((order) => {
                      const orderHref = `/seller/orders/${encodeURIComponent(order.order_id)}`;
                      const statusMeta = getSellerOrderStatusMeta(order.status);
                      const statusTone = resolveSellerOrderTone(order.status);
                      return (
                        <IndexRowCard
                          key={order.order_id}
                          href={orderHref}
                          title={order.order_code}
                          badge={<StatusBadge tone={statusTone}>{statusMeta.label}</StatusBadge>}
                          meta={
                            <>
                              <span className="tabular-nums">
                                {order.created_at ? formatDateTimeVi(order.created_at) : EMPTY_DASH}
                              </span>
                              <Money vnd={order.total_payable_vnd} size="sm" />
                              {order.refunded_vnd > 0 ? (
                                <span className="text-destructive tabular-nums">
                                  Hoàn tiền <Money vnd={order.refunded_vnd} size="sm" />
                                </span>
                              ) : null}
                            </>
                          }
                        />
                      );
                    })}
                  </div>
                </>
              )}
            </CardContent>

            {ordersTotalPages > 1 ? (
              <CardFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border text-[13px] text-muted-foreground">
                <span className="tabular-nums">
                  Trang {formatInt(ordersPage)} / {formatInt(ordersTotalPages)}
                </span>
                <div className="flex items-center gap-1.5" aria-label="Phân trang đơn hàng">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={ordersPage <= 1 || ordersLoading}
                    onClick={() =>
                      void fetchDetail(Math.max(1, ordersPage - 1), { preserveDraft: true })
                    }
                  >
                    Trang trước
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={ordersPage >= ordersTotalPages || ordersLoading}
                    onClick={() =>
                      void fetchDetail(Math.min(ordersTotalPages, ordersPage + 1), {
                        preserveDraft: true,
                      })
                    }
                  >
                    Trang sau
                  </Button>
                </div>
              </CardFooter>
            ) : null}
          </Card>
        }
        aside={
          <>
            {/* Contact & Masked Latest Address Card */}
            <Card aria-label="Thông tin liên hệ khách hàng">
              <CardHeader>
                <CardTitle>Thông tin liên hệ</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-[13px]">
                <div>
                  <div className="font-medium text-foreground">Số điện thoại</div>
                  <div className="mt-0.5 text-muted-foreground tabular-nums">
                    {customer.phone_masked || EMPTY_DASH}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Số điện thoại đã được che một phần để bảo vệ thông tin khách hàng.
                  </p>
                </div>

                <Separator />

                <div>
                  <div className="font-medium text-foreground">Địa chỉ giao hàng gần nhất</div>
                  <div className="mt-0.5 text-muted-foreground">{fullAddress || EMPTY_DASH}</div>
                  {recipientName || recipientPhoneMasked ? (
                    <div className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                      {recipientName ? <div>Người nhận: {recipientName}</div> : null}
                      {recipientPhoneMasked ? (
                        <div className="tabular-nums">
                          Số điện thoại nhận hàng: {recipientPhoneMasked}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            {/* Note & Tags Card (saved via SaveBar) */}
            <Card aria-label="Ghi chú và tag khách hàng">
              <CardHeader>
                <CardTitle>Ghi chú &amp; tag</CardTitle>
                {customer.note_updated_at ? (
                  <CardDescription className="tabular-nums">
                    Cập nhật lúc {formatDateTimeVi(customer.note_updated_at)}
                  </CardDescription>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                <Field data-invalid={Boolean(noteError)}>
                  <FieldLabel htmlFor="customer-note-input">Ghi chú</FieldLabel>
                  <Textarea
                    id="customer-note-input"
                    value={noteDraft}
                    onChange={(e) => {
                      setNoteDraft(e.target.value);
                      setNoteError(null);
                      setSaveError(null);
                    }}
                    placeholder="Ví dụ: Khách thân thiết, ưu tiên đóng gói chống sốc..."
                    rows={4}
                    aria-invalid={Boolean(noteError)}
                  />
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                    <span>Chỉ hiển thị nội bộ trong cửa hàng.</span>
                    <span
                      className={
                        noteRuneCount > CUSTOMER_NOTE_MAX_RUNES
                          ? "font-medium text-destructive"
                          : undefined
                      }
                    >
                      {formatInt(noteRuneCount)} / {formatInt(CUSTOMER_NOTE_MAX_RUNES)}
                    </span>
                  </div>
                  {noteError ? <FieldError>{noteError}</FieldError> : null}
                </Field>

                <Separator />

                <Field data-invalid={Boolean(tagError)}>
                  <FieldLabel htmlFor="customer-tag-input">Tag</FieldLabel>
                  <div className="flex items-center gap-2">
                    <Input
                      id="customer-tag-input"
                      type="text"
                      value={tagInput}
                      onChange={(e) => {
                        setTagInput(e.target.value);
                        setTagError(null);
                        setSaveError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === ",") {
                          e.preventDefault();
                          handleAddTagsFromInput();
                        }
                      }}
                      placeholder="Nhập tag (ví dụ: vip) rồi chọn Thêm"
                      aria-invalid={Boolean(tagError)}
                      className="h-9 flex-1 text-[13px]"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={saving || !tagInput.trim() || tagsDraft.length >= CUSTOMER_MAX_TAGS}
                      onClick={handleAddTagsFromInput}
                    >
                      Thêm
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                    <span>
                      Tối đa {CUSTOMER_MAX_TAGS} tag, mỗi tag 1–{CUSTOMER_TAG_MAX_RUNES} ký tự.
                    </span>
                    <span>
                      {formatInt(tagsDraft.length)} / {CUSTOMER_MAX_TAGS}
                    </span>
                  </div>
                  {tagError ? <FieldError>{tagError}</FieldError> : null}

                  {tagsDraft.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Danh sách tag đã gắn">
                      {tagsDraft.map((tag) => (
                        <Badge
                          key={tag}
                          variant="secondary"
                          className="max-w-full gap-1 rounded-sm pr-1 text-xs break-all whitespace-normal"
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveTag(tag)}
                            aria-label={`Xóa tag ${tag}`}
                            className="inline-flex size-4 shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Chưa gắn tag nào.</p>
                  )}
                </Field>

                {saveError ? (
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" aria-hidden="true" />
                    <AlertDescription>{saveError}</AlertDescription>
                  </Alert>
                ) : null}
              </CardContent>
            </Card>
          </>
        }
      />
    </div>
  );
}
