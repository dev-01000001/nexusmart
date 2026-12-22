"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  DetailLayout,
  EmptyState,
  ErrorState,
  PageContainer,
  PageHeader,
  SaveBar,
  SingleMediaUploadButton,
  StatusBadge,
  productStatusTone,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, getErrorMessage } from "@/lib/api";
import { formatDateTimeVi, formatInt, formatVnd } from "@/lib/format";
import type {
  GatewayCollection,
  GatewayCollectionMutationResponse,
  GatewayCollectionRuleMatch,
  GatewayCollectionSortOrder,
  GatewayCollectionType,
  GatewayDeleteCollectionResponse,
  GatewayGetCollectionResponse,
  GatewayProduct,
} from "@/lib/gateway-types";
import { cn } from "@/lib/utils";
import { focusAndShakeInvalid } from "@/features/commerce/formFeedback";
import { LeaveGuard } from "../LeaveGuard";
import { useSellerContext } from "../SellerShell";
import {
  getSellerProductStatusMeta,
  type GwCategory,
  type GwSellerProduct,
} from "../sellerApiTypes";
import {
  MAX_COLLECTION_CATEGORY_IDS,
  MAX_COLLECTION_DESCRIPTION_LEN,
  MAX_COLLECTION_MANUAL_PRODUCTS,
  MAX_COLLECTION_SLUG_LEN,
  MAX_COLLECTION_TITLE_LEN,
  buildCategoryTree,
  buildCreateCollectionPayload,
  buildUpdateCollectionPayload,
  getCollectionSortOptions,
  moveItemInList,
  parseCollectionPriceVndInput,
  slugifyCollectionTitle,
  validateCollectionForm,
  type CollectionFormErrors,
  type CollectionFormValues,
} from "./collectionUtils";

interface ProductSummary {
  id: string;
  name: string;
  image: string;
  minPriceVnd: number;
  maxPriceVnd: number;
  status: string;
}

function toProductSummary(p: GwSellerProduct | GatewayProduct): ProductSummary {
  const image =
    p.images?.[0] ||
    p.skus?.find((s) => Boolean(s.image_url))?.image_url ||
    "/banners/fabric-closeup.jpg";
  return {
    id: p.id,
    name: p.name,
    image,
    minPriceVnd: p.min_price_vnd ?? 0,
    maxPriceVnd: p.max_price_vnd ?? p.min_price_vnd ?? 0,
    status: p.status ?? "APPROVED",
  };
}

function formatPriceRange(minVnd: number, maxVnd: number): string {
  if (!maxVnd || maxVnd <= minVnd) return formatVnd(minVnd);
  return `${formatVnd(minVnd)} – ${formatVnd(maxVnd)}`;
}

function createInitialValues(col: GatewayCollection | null): CollectionFormValues {
  if (!col) {
    return {
      title: "",
      slug: "",
      description: "",
      coverImageUrl: "",
      type: "MANUAL",
      sortOrder: "MANUAL",
      isVisible: true,
      position: "0",
      manualProductIds: [],
      smartMatch: "ALL",
      smartCategoryIds: [],
      smartMinPriceInput: "",
      smartMaxPriceInput: "",
      smartInStockOnly: false,
    };
  }
  const type: GatewayCollectionType = col.type === "SMART" ? "SMART" : "MANUAL";
  const rawSort = (col.sort_order ||
    (type === "SMART" ? "NEWEST" : "MANUAL")) as GatewayCollectionSortOrder;
  const sortOrder: GatewayCollectionSortOrder =
    type === "SMART" && rawSort === "MANUAL" ? "NEWEST" : rawSort;
  const rules = col.smart_rules;
  return {
    title: col.title ?? "",
    slug: col.slug ?? "",
    description: col.description ?? "",
    coverImageUrl: col.cover_image_url ?? "",
    type,
    sortOrder,
    isVisible: col.is_visible !== false,
    position: String(col.position ?? 0),
    manualProductIds: [...(col.manual_product_ids ?? [])],
    smartMatch: rules?.match === "ANY" ? "ANY" : "ALL",
    smartCategoryIds: [...(rules?.category_ids ?? [])],
    smartMinPriceInput:
      rules && rules.min_price_vnd > 0 ? String(Math.trunc(rules.min_price_vnd)) : "",
    smartMaxPriceInput:
      rules && rules.max_price_vnd > 0 ? String(Math.trunc(rules.max_price_vnd)) : "",
    smartInStockOnly: Boolean(rules?.in_stock_only),
  };
}

function serializeValues(v: CollectionFormValues): string {
  return JSON.stringify(v);
}

export interface CollectionFormClientProps {
  mode: "create" | "edit";
  initialCollection?: GatewayCollection | null;
  initialCollectionProducts?: GatewayProduct[];
  categories: GwCategory[];
  initialProducts: GwSellerProduct[];
  loadError: string | null;
}

export function CollectionFormClient({
  mode,
  initialCollection = null,
  initialCollectionProducts = [],
  categories,
  initialProducts,
  loadError,
}: CollectionFormClientProps) {
  const router = useRouter();
  const { site, showToast } = useSellerContext();

  const [savedCollection, setSavedCollection] = useState<GatewayCollection | null>(
    initialCollection
  );
  const [savedSnapshot, setSavedSnapshot] = useState<CollectionFormValues>(() =>
    createInitialValues(initialCollection)
  );
  const [values, setValues] = useState<CollectionFormValues>(() =>
    createInitialValues(initialCollection)
  );
  const [fieldErrors, setFieldErrors] = useState<CollectionFormErrors>({});
  const formRef = useRef<HTMLDivElement | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Manual product search state
  const [productQuery, setProductQuery] = useState<string>("");
  const [searchingProducts, setSearchingProducts] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<ProductSummary[]>(() =>
    initialProducts.map(toProductSummary)
  );
  const [productLookup, setProductLookup] = useState<Record<string, ProductSummary>>(() => {
    const map: Record<string, ProductSummary> = {};
    for (const p of initialProducts) map[p.id] = toProductSummary(p);
    for (const p of initialCollectionProducts) map[p.id] = toProductSummary(p);
    return map;
  });

  // Smart collection preview products & category filter
  const [smartPreviewProducts, setSmartPreviewProducts] = useState<ProductSummary[]>(() =>
    initialCollection?.type === "SMART" ? initialCollectionProducts.map(toProductSummary) : []
  );
  const [categoryQuery, setCategoryQuery] = useState<string>("");

  const searchAbortRef = useRef<AbortController | null>(null);

  const isDirty = useMemo(
    () => serializeValues(values) !== serializeValues(savedSnapshot),
    [values, savedSnapshot]
  );

  const categoryTree = useMemo(() => buildCategoryTree(categories), [categories]);
  const categoryById = useMemo(
    () => new Map(categoryTree.map((node) => [node.id, node])),
    [categoryTree]
  );

  const filteredCategoryTree = useMemo(() => {
    const q = categoryQuery.trim().toLowerCase();
    if (!q) return categoryTree;
    return categoryTree.filter(
      (node) =>
        node.name.toLowerCase().includes(q) ||
        node.pathLabel.toLowerCase().includes(q) ||
        node.slug.toLowerCase().includes(q)
    );
  }, [categoryTree, categoryQuery]);

  // Debounced live product search for manual collections
  useEffect(() => {
    if (values.type !== "MANUAL") return;
    const trimmed = productQuery.trim();
    if (!trimmed) {
      setSearchResults(initialProducts.map(toProductSummary));
      setSearchingProducts(false);
      return;
    }

    const timer = window.setTimeout(async () => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;
      setSearchingProducts(true);
      try {
        const qs = new URLSearchParams({
          keyword: trimmed,
          page: "1",
          page_size: "50",
        });
        const res = await api<{ items: GwSellerProduct[] }>(
          `/api/seller/products?${qs.toString()}`,
          { signal: ctrl.signal }
        );
        const mapped = (res.items ?? []).map(toProductSummary);
        setSearchResults(mapped);
        setProductLookup((prev) => {
          const next = { ...prev };
          for (const item of mapped) next[item.id] = item;
          return next;
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Fallback to local filter on initialProducts if request fails transiently
        const qLower = trimmed.toLowerCase();
        setSearchResults(
          initialProducts.filter((p) => p.name.toLowerCase().includes(qLower)).map(toProductSummary)
        );
      } finally {
        setSearchingProducts(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [productQuery, values.type, initialProducts]);

  const updateField = <K extends keyof CollectionFormValues>(
    key: K,
    nextVal: CollectionFormValues[K]
  ) => {
    setValues((prev) => ({ ...prev, [key]: nextVal }));
    setFormError(null);
  };

  const handleTypeChange = (nextType: GatewayCollectionType) => {
    if (mode === "edit") return;
    setValues((prev) => ({
      ...prev,
      type: nextType,
      sortOrder:
        nextType === "SMART" && prev.sortOrder === "MANUAL"
          ? "NEWEST"
          : nextType === "MANUAL" && prev.sortOrder === "NEWEST"
            ? "MANUAL"
            : prev.sortOrder,
    }));
    setFieldErrors({});
    setFormError(null);
  };

  const handleAddManualProduct = (prod: ProductSummary) => {
    if (values.manualProductIds.includes(prod.id)) return;
    if (values.manualProductIds.length >= MAX_COLLECTION_MANUAL_PRODUCTS) {
      setFieldErrors((prev) => ({
        ...prev,
        manualProductIds: `Bộ sưu tập thủ công chứa tối đa ${MAX_COLLECTION_MANUAL_PRODUCTS} sản phẩm.`,
      }));
      return;
    }
    setProductLookup((prev) => ({ ...prev, [prod.id]: prod }));
    updateField("manualProductIds", [...values.manualProductIds, prod.id]);
    setFieldErrors((prev) => ({ ...prev, manualProductIds: undefined }));
  };

  const handleRemoveManualProduct = (productId: string) => {
    updateField(
      "manualProductIds",
      values.manualProductIds.filter((id) => id !== productId)
    );
  };

  const handleMoveManualProduct = (index: number, delta: -1 | 1) => {
    updateField("manualProductIds", moveItemInList(values.manualProductIds, index, delta));
  };

  const handleToggleSmartCategory = (categoryId: string, checked: boolean) => {
    if (checked) {
      if (values.smartCategoryIds.includes(categoryId)) return;
      if (values.smartCategoryIds.length >= MAX_COLLECTION_CATEGORY_IDS) {
        setFieldErrors((prev) => ({
          ...prev,
          smartCategoryIds: `Chọn tối đa ${MAX_COLLECTION_CATEGORY_IDS} danh mục.`,
        }));
        return;
      }
      updateField("smartCategoryIds", [...values.smartCategoryIds, categoryId]);
      setFieldErrors((prev) => ({
        ...prev,
        smartCategoryIds: undefined,
        smartRules: undefined,
      }));
    } else {
      updateField(
        "smartCategoryIds",
        values.smartCategoryIds.filter((id) => id !== categoryId)
      );
    }
  };

  const handleDiscard = () => {
    setValues(savedSnapshot);
    setFieldErrors({});
    setFormError(null);
  };

  const handleSave = async () => {
    const check = validateCollectionForm(values);
    setFieldErrors(check.errors);
    if (!check.valid) {
      setFormError("Vui lòng kiểm tra các trường thông tin được đánh dấu trước khi lưu.");
      requestAnimationFrame(() => focusAndShakeInvalid(formRef.current));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (mode === "create") {
        const body = buildCreateCollectionPayload(values, {
          minPriceVnd: check.minPriceVnd,
          maxPriceVnd: check.maxPriceVnd,
          position: check.position,
        });
        const res = await api<GatewayCollectionMutationResponse>("/api/seller/collections", {
          method: "POST",
          body,
        });
        showToast(`Đã tạo bộ sưu tập "${res.collection.title}".`);
        router.push(`/seller/products/collections/${res.collection.id}`);
        router.refresh();
        return;
      }

      if (!savedCollection) return;

      const updateBody = buildUpdateCollectionPayload(values, {
        minPriceVnd: check.minPriceVnd,
        maxPriceVnd: check.maxPriceVnd,
        position: check.position,
      });

      const metaRes = await api<GatewayCollectionMutationResponse>(
        `/api/seller/collections/${encodeURIComponent(savedCollection.id)}`,
        {
          method: "PUT",
          body: updateBody,
        }
      );

      let latestCollection = metaRes.collection;

      const manualChanged =
        values.type === "MANUAL" &&
        JSON.stringify(values.manualProductIds) !== JSON.stringify(savedSnapshot.manualProductIds);

      if (manualChanged) {
        const prodRes = await api<GatewayCollectionMutationResponse>(
          `/api/seller/collections/${encodeURIComponent(savedCollection.id)}/products`,
          {
            method: "PUT",
            body: { product_ids: values.manualProductIds },
          }
        );
        latestCollection = prodRes.collection;
      }

      setSavedCollection(latestCollection);
      const nextSnap = createInitialValues(latestCollection);
      setSavedSnapshot(nextSnap);
      setValues(nextSnap);
      showToast(`Đã lưu bộ sưu tập "${latestCollection.title}".`);

      if (latestCollection.type === "SMART") {
        try {
          const refreshed = await api<GatewayGetCollectionResponse>(
            `/api/seller/collections/${encodeURIComponent(latestCollection.id)}?include_products=true&page=1&page_size=20`
          );
          setSmartPreviewProducts((refreshed.products ?? []).map(toProductSummary));
        } catch {
          // Non-fatal preview refresh
        }
      }
      router.refresh();
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể lưu bộ sưu tập. Vui lòng thử lại."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!savedCollection) return;
    setDeleting(true);
    try {
      await api<GatewayDeleteCollectionResponse>(
        `/api/seller/collections/${encodeURIComponent(savedCollection.id)}`,
        { method: "DELETE" }
      );
      showToast(`Đã xóa bộ sưu tập "${savedCollection.title}".`);
      router.push("/seller/products/collections");
      router.refresh();
    } catch (err) {
      showToast(getErrorMessage(err, "Không thể xóa bộ sưu tập."));
      setDeleteDialogOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  if (mode === "edit" && loadError) {
    return (
      <PageContainer size="detail">
        <PageHeader
          title="Bộ sưu tập"
          backHref="/seller/products/collections"
          subtitle="Quay lại danh sách bộ sưu tập của cửa hàng."
        />
        <ErrorState
          title="Không thể tải thông tin bộ sưu tập"
          description={loadError}
          retryHref="/seller/products/collections"
        />
      </PageContainer>
    );
  }

  if (mode === "edit" && !savedCollection) {
    return (
      <PageContainer size="detail">
        <PageHeader title="Không tìm thấy bộ sưu tập" backHref="/seller/products/collections" />
        <EmptyState
          icon={Layers}
          title="Bộ sưu tập không tồn tại"
          description="Bộ sưu tập đã bị xóa hoặc không thuộc cửa hàng."
          action={
            <Button size="sm" asChild>
              <Link href="/seller/products/collections">Quay lại danh sách bộ sưu tập</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const sortOptions = getCollectionSortOptions(values.type);
  const selectedManualSet = new Set(values.manualProductIds);
  const slugPreview = values.slug.trim() || slugifyCollectionTitle(values.title) || "bo-suu-tap";
  const siteBaseUrl = site.url ? site.url.replace(/\/+$/, "") : "";
  const publicUrl =
    mode === "edit" && savedCollection && savedCollection.is_visible && siteBaseUrl
      ? `${siteBaseUrl}/collections/${encodeURIComponent(savedCollection.slug)}`
      : "";

  const parsedMinPreview = parseCollectionPriceVndInput(values.smartMinPriceInput);
  const parsedMaxPreview = parseCollectionPriceVndInput(values.smartMaxPriceInput);

  return (
    <PageContainer size="detail" ref={formRef}>
      <SaveBar
        visible={isDirty}
        saving={saving}
        onDiscard={handleDiscard}
        onSave={() => void handleSave()}
        message={mode === "create" ? "Bộ sưu tập mới chưa được lưu" : "Thay đổi chưa lưu"}
      />
      <LeaveGuard
        dirty={isDirty}
        description="Các thay đổi chưa được lưu của bộ sưu tập sẽ bị mất khi bạn rời trang."
      />

      <PageHeader
        title={
          mode === "create" ? "Tạo bộ sưu tập" : savedCollection?.title || "Chỉnh sửa bộ sưu tập"
        }
        backHref="/seller/products/collections"
        badges={
          mode === "edit" && savedCollection ? (
            <>
              <Badge variant={savedCollection.type === "SMART" ? "info" : "neutral"}>
                {savedCollection.type === "SMART" ? "Tự động" : "Thủ công"}
              </Badge>
              <StatusBadge tone={savedCollection.is_visible ? "success" : "neutral"}>
                {savedCollection.is_visible ? "Hiển thị" : "Đang ẩn"}
              </StatusBadge>
            </>
          ) : undefined
        }
        subtitle={
          mode === "create"
            ? "Tạo bộ sưu tập sản phẩm để hiển thị trên trang chủ và trang danh mục của website cửa hàng."
            : `/collections/${savedCollection?.slug ?? ""}`
        }
        secondaryActions={
          publicUrl ? (
            <Button variant="outline" size="sm" asChild>
              <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span>Xem trên website</span>
              </a>
            </Button>
          ) : undefined
        }
        moreActions={
          mode === "edit"
            ? [
                {
                  label: "Xóa bộ sưu tập",
                  destructive: true,
                  onSelect: () => setDeleteDialogOpen(true),
                },
              ]
            : undefined
        }
        primaryAction={
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Đang lưu...</span>
              </>
            ) : (
              <span>{mode === "create" ? "Tạo bộ sưu tập" : "Lưu thay đổi"}</span>
            )}
          </Button>
        }
      />

      {mode === "create" && loadError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      ) : null}

      {formError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <DetailLayout
        main={
          <>
            {/* Card 1: Basic Info */}
            <Card>
              <CardHeader>
                <CardTitle>Thông tin chung</CardTitle>
                <CardDescription>
                  Tên, đường dẫn và mô tả hiển thị trên trang bộ sưu tập của website cửa hàng.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field data-invalid={Boolean(fieldErrors.title)}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="collection-title">Tên bộ sưu tập</FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {values.title.length}/{MAX_COLLECTION_TITLE_LEN}
                    </span>
                  </div>
                  <Input
                    id="collection-title"
                    value={values.title}
                    maxLength={MAX_COLLECTION_TITLE_LEN}
                    placeholder="Ví dụ: Sản phẩm mới nhất"
                    aria-invalid={Boolean(fieldErrors.title)}
                    onChange={(e) => {
                      updateField("title", e.target.value);
                      if (fieldErrors.title) {
                        setFieldErrors((prev) => ({ ...prev, title: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.title ? <FieldError>{fieldErrors.title}</FieldError> : null}
                </Field>

                <Field data-invalid={Boolean(fieldErrors.slug)}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="collection-slug">Đường dẫn</FieldLabel>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="h-6 px-2 text-xs text-muted-foreground"
                      onClick={() => {
                        const generated = slugifyCollectionTitle(values.title);
                        if (generated) {
                          updateField("slug", generated);
                          setFieldErrors((prev) => ({ ...prev, slug: undefined }));
                        }
                      }}
                    >
                      Tạo từ tên
                    </Button>
                  </div>
                  <Input
                    id="collection-slug"
                    value={values.slug}
                    maxLength={MAX_COLLECTION_SLUG_LEN}
                    placeholder={slugifyCollectionTitle(values.title) || "bo-suu-tap-moi"}
                    aria-invalid={Boolean(fieldErrors.slug)}
                    onChange={(e) => {
                      updateField("slug", e.target.value.toLowerCase());
                      if (fieldErrors.slug) {
                        setFieldErrors((prev) => ({ ...prev, slug: undefined }));
                      }
                    }}
                  />
                  <FieldDescription>
                    Địa chỉ trên website:{" "}
                    <span className="font-medium">/collections/{slugPreview}</span>
                    {mode === "create" ? " (để trống để tự động tạo từ tên)." : "."}
                  </FieldDescription>
                  {fieldErrors.slug ? <FieldError>{fieldErrors.slug}</FieldError> : null}
                </Field>

                <Field data-invalid={Boolean(fieldErrors.description)}>
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="collection-description">Mô tả</FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {values.description.length}/{MAX_COLLECTION_DESCRIPTION_LEN}
                    </span>
                  </div>
                  <Textarea
                    id="collection-description"
                    rows={4}
                    maxLength={MAX_COLLECTION_DESCRIPTION_LEN}
                    placeholder="Giới thiệu ngắn về các sản phẩm trong bộ sưu tập..."
                    value={values.description}
                    aria-invalid={Boolean(fieldErrors.description)}
                    onChange={(e) => {
                      updateField("description", e.target.value);
                      if (fieldErrors.description) {
                        setFieldErrors((prev) => ({ ...prev, description: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.description ? (
                    <FieldError>{fieldErrors.description}</FieldError>
                  ) : null}
                </Field>
              </CardContent>
            </Card>

            {/* Card 2: Collection Type */}
            <Card>
              <CardHeader>
                <CardTitle>Loại bộ sưu tập</CardTitle>
                <CardDescription>
                  {mode === "create"
                    ? "Chọn cách thêm sản phẩm vào bộ sưu tập. Không thể đổi loại sau khi tạo."
                    : "Loại bộ sưu tập cố định sau khi tạo."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {mode === "create" ? (
                  <RadioGroup
                    value={values.type}
                    onValueChange={(val) => handleTypeChange(val === "SMART" ? "SMART" : "MANUAL")}
                    aria-label="Loại bộ sưu tập"
                    className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                  >
                    <label
                      htmlFor="collection-type-manual"
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors",
                        values.type === "MANUAL"
                          ? "border-primary bg-primary/5"
                          : "border-border bg-card hover:bg-muted/40"
                      )}
                    >
                      <RadioGroupItem
                        id="collection-type-manual"
                        value="MANUAL"
                        className="mt-0.5"
                      />
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-foreground">Thủ công</div>
                        <p className="text-xs text-muted-foreground">
                          Tự chọn từng sản phẩm của cửa hàng và sắp xếp thứ tự hiển thị (tối đa{" "}
                          {formatInt(MAX_COLLECTION_MANUAL_PRODUCTS)} sản phẩm).
                        </p>
                      </div>
                    </label>

                    <label
                      htmlFor="collection-type-smart"
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors",
                        values.type === "SMART"
                          ? "border-primary bg-primary/5"
                          : "border-border bg-card hover:bg-muted/40"
                      )}
                    >
                      <RadioGroupItem id="collection-type-smart" value="SMART" className="mt-0.5" />
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                          <span>Tự động</span>
                          <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Tự động lọc sản phẩm theo danh mục, khoảng giá và tình trạng còn hàng.
                        </p>
                      </div>
                    </label>
                  </RadioGroup>
                ) : (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5">
                    <div className="flex items-center gap-2">
                      <Badge variant={values.type === "SMART" ? "info" : "neutral"}>
                        {values.type === "SMART" ? "Tự động" : "Thủ công"}
                      </Badge>
                      <span className="text-sm text-muted-foreground">
                        {values.type === "SMART"
                          ? "Sản phẩm được cập nhật tự động theo điều kiện bên dưới."
                          : "Sản phẩm được chọn và sắp xếp trực tiếp bên dưới."}
                      </span>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Card 3: Products (MANUAL) OR Rules (SMART) */}
            {values.type === "MANUAL" ? (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Sản phẩm trong bộ sưu tập</CardTitle>
                      <CardDescription>
                        Tìm và chọn sản phẩm của cửa hàng, sau đó sắp xếp thứ tự bằng nút lên/xuống.
                      </CardDescription>
                    </div>
                    <Badge variant="neutral" className="tabular-nums">
                      {formatInt(values.manualProductIds.length)}/
                      {formatInt(MAX_COLLECTION_MANUAL_PRODUCTS)} sản phẩm
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Product picker search */}
                  <Field>
                    <FieldLabel htmlFor="collection-product-search">
                      Tìm sản phẩm của cửa hàng
                    </FieldLabel>
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        id="collection-product-search"
                        type="search"
                        value={productQuery}
                        onChange={(e) => setProductQuery(e.target.value)}
                        placeholder="Tìm tên sản phẩm để thêm"
                        className="pl-9"
                      />
                    </div>
                  </Field>

                  {/* Search results picker list */}
                  <div className="max-h-64 overflow-y-auto rounded-lg border border-border bg-muted/20">
                    {searchingProducts ? (
                      <div
                        className="flex items-center justify-center gap-2 p-4 text-xs text-muted-foreground"
                        role="status"
                      >
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        <span>Đang tìm sản phẩm...</span>
                      </div>
                    ) : searchResults.length === 0 ? (
                      <div className="p-4 text-center text-xs text-muted-foreground">
                        {productQuery.trim()
                          ? "Không tìm thấy sản phẩm khớp từ khóa."
                          : "Cửa hàng chưa có sản phẩm nào."}
                      </div>
                    ) : (
                      <ul className="divide-y divide-border">
                        {searchResults.map((prod) => {
                          const alreadyAdded = selectedManualSet.has(prod.id);
                          const statusMeta = getSellerProductStatusMeta(prod.status);
                          const reachedMax =
                            values.manualProductIds.length >= MAX_COLLECTION_MANUAL_PRODUCTS;
                          return (
                            <li
                              key={prod.id}
                              className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-accent/40"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <img
                                  src={prod.image}
                                  alt={prod.name}
                                  width={36}
                                  height={36}
                                  className="size-9 shrink-0 rounded-md border border-border bg-muted object-cover"
                                />
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-medium text-foreground">
                                    {prod.name}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                                    <span>
                                      {formatPriceRange(prod.minPriceVnd, prod.maxPriceVnd)}
                                    </span>
                                    <span>•</span>
                                    <span>{statusMeta.label}</span>
                                  </div>
                                </div>
                              </div>
                              {alreadyAdded ? (
                                <Badge variant="success" className="shrink-0 gap-1">
                                  <Check className="size-3" aria-hidden="true" />
                                  <span>Đã chọn</span>
                                </Badge>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  disabled={reachedMax}
                                  aria-label={`Thêm ${prod.name}`}
                                  onClick={() => handleAddManualProduct(prod)}
                                  className="h-7 shrink-0 gap-1"
                                >
                                  <Plus className="size-3.5" aria-hidden="true" />
                                  <span>Thêm</span>
                                </Button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {fieldErrors.manualProductIds ? (
                    <FieldError tabIndex={-1}>{fieldErrors.manualProductIds}</FieldError>
                  ) : null}

                  <Separator />

                  {/* Selected ordered products */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        Danh sách sản phẩm đã chọn
                      </h3>
                      {values.manualProductIds.length > 0 ? (
                        <span className="text-xs text-muted-foreground">
                          Dùng mũi tên lên/xuống để đổi thứ tự hiển thị
                        </span>
                      ) : null}
                    </div>

                    {values.manualProductIds.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 py-8 text-center">
                        <Package className="mb-2 size-7 text-muted-foreground" aria-hidden="true" />
                        <p className="text-sm font-medium text-foreground">
                          Chưa chọn sản phẩm nào
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Chọn nút Thêm ở danh sách phía trên để đưa sản phẩm vào bộ sưu tập.
                        </p>
                      </div>
                    ) : (
                      <ol className="divide-y divide-border rounded-lg border border-border bg-card">
                        {values.manualProductIds.map((pid, idx) => {
                          const info = productLookup[pid];
                          const name = info?.name || `Sản phẩm ${pid.slice(0, 8)}`;
                          const statusMeta = info ? getSellerProductStatusMeta(info.status) : null;
                          const hiddenFromPublic =
                            info && info.status !== "APPROVED" && info.status !== "OUT_OF_STOCK";
                          return (
                            <li
                              key={pid}
                              className="flex items-center justify-between gap-2 px-3 py-2.5"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="w-7 shrink-0 text-center text-xs font-medium text-muted-foreground tabular-nums">
                                  #{idx + 1}
                                </span>
                                {info ? (
                                  <img
                                    src={info.image}
                                    alt={name}
                                    width={40}
                                    height={40}
                                    className="size-10 shrink-0 rounded-md border border-border bg-muted object-cover"
                                  />
                                ) : (
                                  <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground">
                                    <Package className="size-4" aria-hidden="true" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="truncate text-sm font-medium text-foreground">
                                    {name}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                                    {info ? (
                                      <span>
                                        {formatPriceRange(info.minPriceVnd, info.maxPriceVnd)}
                                      </span>
                                    ) : null}
                                    {statusMeta ? (
                                      <StatusBadge tone={productStatusTone(info?.status)}>
                                        {statusMeta.label}
                                      </StatusBadge>
                                    ) : null}
                                    {hiddenFromPublic ? (
                                      <span className="text-muted-foreground">
                                        (chưa hiển thị công khai)
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled={idx === 0}
                                  aria-label={`Đưa ${name} lên trên`}
                                  onClick={() => handleMoveManualProduct(idx, -1)}
                                >
                                  <ArrowUp className="size-4" aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  disabled={idx === values.manualProductIds.length - 1}
                                  aria-label={`Đưa ${name} xuống dưới`}
                                  onClick={() => handleMoveManualProduct(idx, 1)}
                                >
                                  <ArrowDown className="size-4" aria-hidden="true" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  className="text-muted-foreground hover:text-destructive"
                                  aria-label={`Xóa ${name} khỏi bộ sưu tập`}
                                  onClick={() => handleRemoveManualProduct(pid)}
                                >
                                  <Trash2 className="size-4" aria-hidden="true" />
                                </Button>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                <Card>
                  <CardHeader>
                    <CardTitle>Điều kiện tự động</CardTitle>
                    <CardDescription>
                      Cần thiết lập ít nhất một điều kiện. Khi chọn danh mục cha, toàn bộ danh mục
                      con trực thuộc cũng tự động được bao gồm.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    {fieldErrors.smartRules ? (
                      <FieldError tabIndex={-1}>{fieldErrors.smartRules}</FieldError>
                    ) : null}

                    {/* Match mode */}
                    <Field>
                      <FieldLabel>Cách khớp điều kiện</FieldLabel>
                      <RadioGroup
                        value={values.smartMatch}
                        onValueChange={(val) =>
                          updateField(
                            "smartMatch",
                            (val === "ANY" ? "ANY" : "ALL") as GatewayCollectionRuleMatch
                          )
                        }
                        aria-label="Cách khớp điều kiện"
                        className="flex flex-wrap gap-4"
                      >
                        <div className="flex items-center gap-2">
                          <RadioGroupItem id="smart-match-all" value="ALL" />
                          <Label htmlFor="smart-match-all" className="cursor-pointer font-normal">
                            Khớp tất cả điều kiện
                          </Label>
                        </div>
                        <div className="flex items-center gap-2">
                          <RadioGroupItem id="smart-match-any" value="ANY" />
                          <Label htmlFor="smart-match-any" className="cursor-pointer font-normal">
                            Khớp bất kỳ điều kiện nào
                          </Label>
                        </div>
                      </RadioGroup>
                    </Field>

                    <Separator />

                    {/* In-stock condition */}
                    <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-muted/30 p-3.5">
                      <div className="space-y-0.5">
                        <Label htmlFor="collection-in-stock" className="cursor-pointer font-medium">
                          Còn hàng
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          Chỉ bao gồm sản phẩm đang bán có ít nhất một biến thể còn tồn kho khả
                          dụng.
                        </p>
                      </div>
                      <Switch
                        id="collection-in-stock"
                        checked={values.smartInStockOnly}
                        onCheckedChange={(checked) => {
                          updateField("smartInStockOnly", checked);
                          if (checked) {
                            setFieldErrors((prev) => ({ ...prev, smartRules: undefined }));
                          }
                        }}
                      />
                    </div>

                    {/* Price range condition (int64 VND) */}
                    <div className="space-y-2">
                      <div className="text-sm font-medium text-foreground">Khoảng giá (₫)</div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Field data-invalid={Boolean(fieldErrors.smartMinPrice)}>
                          <FieldLabel htmlFor="collection-min-price">Giá tối thiểu (₫)</FieldLabel>
                          <Input
                            id="collection-min-price"
                            type="text"
                            inputMode="numeric"
                            placeholder="Không giới hạn"
                            value={values.smartMinPriceInput}
                            aria-invalid={Boolean(fieldErrors.smartMinPrice)}
                            className="tabular-nums"
                            onChange={(e) => {
                              updateField("smartMinPriceInput", e.target.value);
                              setFieldErrors((prev) => ({
                                ...prev,
                                smartMinPrice: undefined,
                                smartMaxPrice: undefined,
                                smartRules: undefined,
                              }));
                            }}
                          />
                          {parsedMinPreview.ok && parsedMinPreview.value > 0 ? (
                            <FieldDescription className="tabular-nums">
                              Từ {formatVnd(parsedMinPreview.value)}
                            </FieldDescription>
                          ) : null}
                          {fieldErrors.smartMinPrice ? (
                            <FieldError>{fieldErrors.smartMinPrice}</FieldError>
                          ) : null}
                        </Field>

                        <Field data-invalid={Boolean(fieldErrors.smartMaxPrice)}>
                          <FieldLabel htmlFor="collection-max-price">Giá tối đa (₫)</FieldLabel>
                          <Input
                            id="collection-max-price"
                            type="text"
                            inputMode="numeric"
                            placeholder="Không giới hạn"
                            value={values.smartMaxPriceInput}
                            aria-invalid={Boolean(fieldErrors.smartMaxPrice)}
                            className="tabular-nums"
                            onChange={(e) => {
                              updateField("smartMaxPriceInput", e.target.value);
                              setFieldErrors((prev) => ({
                                ...prev,
                                smartMinPrice: undefined,
                                smartMaxPrice: undefined,
                                smartRules: undefined,
                              }));
                            }}
                          />
                          {parsedMaxPreview.ok && parsedMaxPreview.value > 0 ? (
                            <FieldDescription className="tabular-nums">
                              Đến {formatVnd(parsedMaxPreview.value)}
                            </FieldDescription>
                          ) : null}
                          {fieldErrors.smartMaxPrice ? (
                            <FieldError>{fieldErrors.smartMaxPrice}</FieldError>
                          ) : null}
                        </Field>
                      </div>
                    </div>

                    <Separator />

                    {/* Category tree condition */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="collection-category-search" className="text-sm font-medium">
                          Danh mục sản phẩm
                        </Label>
                        <Badge variant="neutral" className="tabular-nums">
                          {formatInt(values.smartCategoryIds.length)}/
                          {formatInt(MAX_COLLECTION_CATEGORY_IDS)} danh mục
                        </Badge>
                      </div>

                      {values.smartCategoryIds.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {values.smartCategoryIds.map((catId) => {
                            const node = categoryById.get(catId);
                            const label = node?.name || catId.slice(0, 8);
                            return (
                              <Badge
                                key={catId}
                                variant="secondary"
                                className="gap-1 rounded-md py-1 pr-1.5 pl-2.5 text-xs"
                              >
                                <span>{label}</span>
                                <button
                                  type="button"
                                  aria-label={`Bỏ chọn danh mục ${label}`}
                                  onClick={() => handleToggleSmartCategory(catId, false)}
                                  className="inline-flex size-4 items-center justify-center rounded-md hover:bg-background/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <X className="size-3" aria-hidden="true" />
                                </button>
                              </Badge>
                            );
                          })}
                        </div>
                      ) : null}

                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <Input
                          id="collection-category-search"
                          type="search"
                          value={categoryQuery}
                          onChange={(e) => setCategoryQuery(e.target.value)}
                          placeholder="Tìm danh mục..."
                          className="h-8 pl-9 text-sm"
                        />
                      </div>

                      <div className="max-h-60 overflow-y-auto rounded-lg border border-border bg-muted/20 p-2">
                        {filteredCategoryTree.length === 0 ? (
                          <div className="p-3 text-center text-xs text-muted-foreground">
                            Không tìm thấy danh mục phù hợp.
                          </div>
                        ) : (
                          <ul className="space-y-1">
                            {filteredCategoryTree.map((node) => {
                              const checked = values.smartCategoryIds.includes(node.id);
                              const disabled =
                                !checked &&
                                values.smartCategoryIds.length >= MAX_COLLECTION_CATEGORY_IDS;
                              const checkboxId = `collection-cat-${node.id}`;
                              return (
                                <li
                                  key={node.id}
                                  style={{ paddingLeft: `${Math.min(node.depth, 4) * 16}px` }}
                                >
                                  <div className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent/50">
                                    <Checkbox
                                      id={checkboxId}
                                      checked={checked}
                                      disabled={disabled}
                                      onCheckedChange={(state) =>
                                        handleToggleSmartCategory(node.id, state === true)
                                      }
                                    />
                                    <Label
                                      htmlFor={checkboxId}
                                      className="min-w-0 flex-1 cursor-pointer truncate text-sm font-normal text-foreground"
                                    >
                                      {node.name}
                                    </Label>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      {fieldErrors.smartCategoryIds ? (
                        <FieldError tabIndex={-1}>{fieldErrors.smartCategoryIds}</FieldError>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>

                {/* Preview of matching products in edit mode for SMART */}
                {mode === "edit" && savedCollection ? (
                  <Card>
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <CardTitle>Sản phẩm khớp điều kiện hiện tại</CardTitle>
                          <CardDescription>
                            Danh sách cập nhật tự động sau khi lưu thay đổi điều kiện.
                          </CardDescription>
                        </div>
                        <Badge variant="neutral" className="tabular-nums">
                          {formatInt(savedCollection.product_count)} sản phẩm
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {smartPreviewProducts.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          Hiện chưa có sản phẩm đang bán nào khớp với bộ điều kiện này.
                        </p>
                      ) : (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {smartPreviewProducts.slice(0, 10).map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center justify-between gap-3 px-3 py-2"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <img
                                  src={item.image}
                                  alt={item.name}
                                  width={36}
                                  height={36}
                                  className="size-9 shrink-0 rounded-md border border-border bg-muted object-cover"
                                />
                                <span className="truncate text-sm font-medium text-foreground">
                                  {item.name}
                                </span>
                              </div>
                              <span className="shrink-0 text-sm font-medium text-foreground tabular-nums">
                                {formatPriceRange(item.minPriceVnd, item.maxPriceVnd)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                ) : null}
              </>
            )}
          </>
        }
        aside={
          <>
            {/* Aside Card 1: Visibility & Sort */}
            <Card>
              <CardHeader>
                <CardTitle>Hiển thị &amp; sắp xếp</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="collection-visible" className="cursor-pointer font-medium">
                      Hiển thị trên website
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Cho phép khách hàng xem trang bộ sưu tập này.
                    </p>
                  </div>
                  <Switch
                    id="collection-visible"
                    checked={values.isVisible}
                    onCheckedChange={(checked) => updateField("isVisible", checked)}
                  />
                </div>

                <Separator />

                <Field>
                  <FieldLabel htmlFor="collection-sort-order">Thứ tự sắp xếp mặc định</FieldLabel>
                  <Select
                    value={values.sortOrder}
                    onValueChange={(v) => updateField("sortOrder", v as GatewayCollectionSortOrder)}
                  >
                    <SelectTrigger id="collection-sort-order" className="w-full bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sortOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field data-invalid={Boolean(fieldErrors.position)}>
                  <FieldLabel htmlFor="collection-position">Thứ tự ưu tiên</FieldLabel>
                  <Input
                    id="collection-position"
                    type="number"
                    min={0}
                    step={1}
                    value={values.position}
                    aria-invalid={Boolean(fieldErrors.position)}
                    className="tabular-nums"
                    onChange={(e) => {
                      updateField("position", e.target.value);
                      if (fieldErrors.position) {
                        setFieldErrors((prev) => ({ ...prev, position: undefined }));
                      }
                    }}
                  />
                  <FieldDescription>Số nhỏ hơn hiển thị trước trong danh sách.</FieldDescription>
                  {fieldErrors.position ? <FieldError>{fieldErrors.position}</FieldError> : null}
                </Field>
              </CardContent>
            </Card>

            {/* Aside Card 2: Cover Image */}
            <Card>
              <CardHeader>
                <CardTitle>Ảnh bìa</CardTitle>
                <CardDescription>
                  Hiển thị làm ảnh đại diện đầu trang bộ sưu tập (tỷ lệ ngang 16:9).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {values.coverImageUrl.trim() && !fieldErrors.coverImageUrl ? (
                  <div className="space-y-2">
                    <div className="aspect-video overflow-hidden rounded-lg border border-border bg-muted">
                      <img
                        src={values.coverImageUrl.trim()}
                        alt={values.title.trim() || "Ảnh bìa bộ sưu tập"}
                        width={640}
                        height={360}
                        className="block size-full object-cover"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        updateField("coverImageUrl", "");
                        setFieldErrors((prev) => ({ ...prev, coverImageUrl: undefined }));
                      }}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>Xóa ảnh bìa</span>
                    </Button>
                  </div>
                ) : (
                  <div className="flex aspect-video flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-muted/30 p-4 text-center text-xs text-muted-foreground">
                    <ImageIcon className="size-6" aria-hidden="true" />
                    <span>Chưa có ảnh bìa</span>
                  </div>
                )}

                <SingleMediaUploadButton
                  label="Tải ảnh lên"
                  disabled={saving}
                  onUploaded={(url) => {
                    updateField("coverImageUrl", url);
                    setFieldErrors((prev) => ({ ...prev, coverImageUrl: undefined }));
                    showToast("Đã tải ảnh bìa lên.");
                  }}
                />

                <Field data-invalid={Boolean(fieldErrors.coverImageUrl)}>
                  <FieldLabel htmlFor="collection-cover-url" className="text-xs">
                    Đường dẫn ảnh bìa (tùy chọn)
                  </FieldLabel>
                  <Input
                    id="collection-cover-url"
                    type="text"
                    value={values.coverImageUrl}
                    placeholder="/media/shops/... hoặc /banners/..."
                    aria-invalid={Boolean(fieldErrors.coverImageUrl)}
                    className="h-8 text-xs"
                    onChange={(e) => {
                      updateField("coverImageUrl", e.target.value);
                      if (fieldErrors.coverImageUrl) {
                        setFieldErrors((prev) => ({ ...prev, coverImageUrl: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.coverImageUrl ? (
                    <FieldError>{fieldErrors.coverImageUrl}</FieldError>
                  ) : null}
                </Field>
              </CardContent>
            </Card>

            {/* Aside Card 3: Metadata summary in Edit mode */}
            {mode === "edit" && savedCollection ? (
              <Card>
                <CardHeader>
                  <CardTitle>Thông tin bổ sung</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Số sản phẩm công khai</span>
                    <span className="font-medium text-foreground tabular-nums">
                      {formatInt(savedCollection.product_count)}
                    </span>
                  </div>
                  {savedCollection.created_at ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Ngày tạo</span>
                      <span className="text-foreground tabular-nums">
                        {formatDateTimeVi(savedCollection.created_at)}
                      </span>
                    </div>
                  ) : null}
                  {savedCollection.updated_at ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Cập nhật gần nhất</span>
                      <span className="text-foreground tabular-nums">
                        {formatDateTimeVi(savedCollection.updated_at)}
                      </span>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}
          </>
        }
      />

      <AlertDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!deleting) setDeleteDialogOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Xóa bộ sưu tập &ldquo;{savedCollection?.title}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Bộ sưu tập &ldquo;{savedCollection?.title}&rdquo; sẽ bị xóa vĩnh viễn. Các sản phẩm
              bên trong không bị xóa khỏi cửa hàng.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void handleDelete();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Đang xóa..." : "Xóa"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
}
