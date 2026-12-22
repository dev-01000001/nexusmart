"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  EyeOff,
  Globe,
  Plus,
  Trash2,
} from "lucide-react";
import {
  DetailLayout,
  ErrorState,
  PageContainer,
  PageHeader,
  SaveBar,
  SingleMediaUploadButton,
  StatusBadge,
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
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type { GatewayPublishSitePageResponse, GatewaySitePage } from "@/lib/gateway-types";
import { buildSitePageMetadata, collectText, shownTitle } from "@/lib/site/seo";
import { LeaveGuard } from "@/features/seller/LeaveGuard";
import { useSellerContext } from "@/features/seller/SellerShell";
import { SeoSuggestPanel } from "../SeoSuggestPanel";
import { SiteReviewNotice } from "../SiteReviewNotice";
import type { GwSite } from "../siteEditorTypes";
import { SitePageBlockEditor } from "./SitePageBlockEditor";
import {
  MAX_PAGE_META_DESC_RUNES,
  MAX_PAGE_META_TITLE_RUNES,
  MAX_PAGE_SLUG_LENGTH,
  MAX_PAGE_TITLE_RUNES,
  SYSTEM_PAGE_CARDS,
  cleanPageBlocksPayload,
  createDefaultPageBlock,
  ensurePageBlockIds,
  getPublicPathForPageSlug,
  getSitePageStatusMeta,
  isSystemPageSlug,
  slugifyPageTitle,
  validateSitePageDraftClient,
  type SitePageBlockWithId,
  type SystemPageSlug,
} from "./pageBlockUtils";

export interface SellerSitePageEditorClientProps {
  mode: "create" | "edit";
  initialPage: GatewaySitePage | null;
  systemSlug?: SystemPageSlug | null;
  site: GwSite | null;
  publicSiteOrigin: string;
  loadError: string | null;
}

interface EditorFormState {
  title: string;
  slug: string;
  meta_title: string;
  meta_description: string;
  og_image_url: string;
  blocks: SitePageBlockWithId[];
}

function buildInitialForm(
  page: GatewaySitePage | null,
  systemSlug?: SystemPageSlug | null
): EditorFormState {
  if (page) {
    return {
      title: page.title ?? "",
      slug: page.slug ?? "",
      meta_title: page.meta_title ?? "",
      meta_description: page.meta_description ?? "",
      og_image_url: page.og_image_url ?? "",
      blocks: ensurePageBlockIds(page.blocks ?? []),
    };
  }
  if (systemSlug) {
    const meta = SYSTEM_PAGE_CARDS.find((c) => c.slug === systemSlug);
    return {
      title: meta?.defaultTitle ?? (systemSlug === "about" ? "Giới thiệu" : "Chính sách bán hàng"),
      slug: systemSlug,
      meta_title: "",
      meta_description: "",
      og_image_url: "",
      blocks: [createDefaultPageBlock("paragraph", new Set())],
    };
  }
  return {
    title: "",
    slug: "",
    meta_title: "",
    meta_description: "",
    og_image_url: "",
    blocks: [],
  };
}

export function SellerSitePageEditorClient({
  mode,
  initialPage,
  systemSlug = null,
  site,
  publicSiteOrigin,
  loadError,
}: SellerSitePageEditorClientProps) {
  const router = useRouter();
  const { shop, showToast } = useSellerContext();

  const [savedPage, setSavedPage] = useState<GatewaySitePage | null>(initialPage);
  const [form, setForm] = useState<EditorFormState>(() =>
    buildInitialForm(initialPage, systemSlug)
  );
  const [slugTouched, setSlugTouched] = useState<boolean>(Boolean(initialPage || systemSlug));
  const [dirty, setDirty] = useState<boolean>(false);
  const [saveRefused, setSaveRefused] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [unpublishing, setUnpublishing] = useState<boolean>(false);
  const [deleting, setDeleting] = useState<boolean>(false);
  const [deleteOpen, setDeleteOpen] = useState<boolean>(false);

  const isSystem = Boolean(savedPage?.is_system || systemSlug || isSystemPageSlug(form.slug));
  const isSuspended = (site?.status ?? "").toUpperCase() === "SUSPENDED";
  const isPublished = (savedPage?.status ?? "").toUpperCase() === "PUBLISHED";
  const busy = saving || publishing || unpublishing || deleting;
  const hostDisplay = site?.primary_host || "cua-hang.nexusmart.localhost";
  const publicPath = getPublicPathForPageSlug(form.slug || "trang-moi");
  const publicUrl =
    isPublished && publicSiteOrigin && (site?.status ?? "").toUpperCase() === "PUBLISHED"
      ? `${publicSiteOrigin}${publicPath}`
      : "";

  const statusMeta = useMemo(
    () =>
      savedPage
        ? getSitePageStatusMeta(savedPage.status)
        : { label: "Trang mới", tone: "info" as const },
    [savedPage]
  );

  const draft = useMemo(
    () => ({
      slug: form.slug.trim().toLowerCase(),
      title: form.title.trim(),
      meta_title: form.meta_title.trim(),
      meta_description: form.meta_description.trim(),
      og_image_url: form.og_image_url.trim(),
      blocks: cleanPageBlocksPayload(form.blocks),
    }),
    [form]
  );
  const validation = useMemo(
    () => validateSitePageDraftClient({ ...draft, isSystem, shopId: site?.shop_id }),
    [draft, isSystem, site?.shop_id]
  );
  // Shown once a save was refused, then judged on the current input so a corrected field clears.
  const fieldErrors = saveRefused ? validation.errors : {};

  const patchForm = (patch: Partial<EditorFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setFormError(null);
  };

  const handleTitleChange = (nextTitle: string) => {
    setForm((prev) => {
      const nextSlug =
        !isSystem && !slugTouched && !savedPage ? slugifyPageTitle(nextTitle) : prev.slug;
      return { ...prev, title: nextTitle, slug: nextSlug };
    });
    setDirty(true);
    setFormError(null);
  };

  const handleDiscard = () => {
    setForm(buildInitialForm(savedPage, systemSlug));
    setDirty(false);
    setSaveRefused(false);
    setFormError(null);
  };

  const persistDraft = async (): Promise<GatewaySitePage | null> => {
    setSaveRefused(!validation.ok);
    if (!validation.ok) {
      setFormError(validation.firstError || "Vui lòng kiểm tra lại thông tin trang nội dung.");
      return null;
    }

    setFormError(null);
    setSaving(true);
    try {
      const isCreate = !savedPage?.id;
      const res = await api<{ page: GatewaySitePage | null }>(
        isCreate
          ? "/api/seller/site/pages"
          : `/api/seller/site/pages/${encodeURIComponent(savedPage.id)}`,
        {
          method: isCreate ? "POST" : "PUT",
          body: draft,
        }
      );
      if (!res.page) {
        setFormError("Không nhận được dữ liệu trang sau khi lưu. Vui lòng thử lại.");
        return null;
      }
      // Saving a draft leaves a waiting or rejected request as it was; the save response omits it.
      setSavedPage((prev) => ({ latest_review: prev?.latest_review, ...res.page! }));
      setForm(buildInitialForm(res.page, systemSlug));
      setSlugTouched(true);
      setDirty(false);
      if (isCreate && mode === "create") {
        router.replace(`/seller/site/pages/${res.page.id}`);
      }
      return res.page;
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể lưu bản nháp trang nội dung. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraftClick = async () => {
    const saved = await persistDraft();
    if (saved) {
      showToast("Đã lưu bản nháp trang nội dung.");
      router.refresh();
    }
  };

  const handlePublishClick = async () => {
    if (isSuspended || busy) return;
    let targetPage = savedPage;
    if (!targetPage || dirty) {
      targetPage = await persistDraft();
      if (!targetPage) return;
    }

    setPublishing(true);
    setFormError(null);
    try {
      const res = await api<GatewayPublishSitePageResponse>(
        `/api/seller/site/pages/${encodeURIComponent(targetPage.id)}/publish`,
        { method: "POST" }
      );
      if (res.page) {
        setSavedPage(res.page);
        setForm(buildInitialForm(res.page, systemSlug));
        setDirty(false);
      }
      const title = res.page?.title || targetPage.title;
      showToast(
        res.outcome === "PENDING_REVIEW"
          ? `Đã gửi duyệt trang "${title}".`
          : `Đã xuất bản trang "${title}".`
      );
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể xuất bản trang nội dung. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublishClick = async () => {
    if (!savedPage || isSuspended || busy) return;
    setUnpublishing(true);
    setFormError(null);
    try {
      const res = await api<{ page: GatewaySitePage | null }>(
        `/api/seller/site/pages/${encodeURIComponent(savedPage.id)}/unpublish`,
        { method: "POST" }
      );
      if (res.page) {
        setSavedPage(res.page);
      }
      showToast(`Đã ẩn trang "${savedPage.title}" khỏi website.`);
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể ẩn trang nội dung. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
    } finally {
      setUnpublishing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!savedPage || isSystem || isSuspended) return;
    setDeleting(true);
    setFormError(null);
    try {
      await api<{ ok: boolean }>(`/api/seller/site/pages/${encodeURIComponent(savedPage.id)}`, {
        method: "DELETE",
      });
      setDeleteOpen(false);
      showToast(`Đã xóa trang "${savedPage.title}".`);
      router.push("/seller/site/pages");
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể xóa trang nội dung. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
      setDeleting(false);
    }
  };

  if (loadError) {
    return (
      <PageContainer size="detail">
        <PageHeader title="Trang nội dung" backHref="/seller/site/pages" />
        <ErrorState
          title="Không thể tải trang nội dung"
          description={loadError}
          onRetry={() => router.refresh()}
        />
      </PageContainer>
    );
  }

  const pageTitleHeading = savedPage
    ? savedPage.title || "Chỉnh sửa trang nội dung"
    : systemSlug === "about"
      ? "Tùy chỉnh trang Giới thiệu"
      : systemSlug === "policies"
        ? "Tùy chỉnh trang Chính sách bán hàng"
        : "Tạo trang nội dung mới";

  const siteConfig = site?.published_config ?? site?.draft_config;
  const brandName =
    siteConfig?.theme.brand_name.trim() || shop?.name || site?.shop_name || "Cửa hàng";
  // The same function builds the real page, so the preview cannot drift from it.
  const seoPreview = buildSitePageMetadata({
    config: {
      theme: { brand_name: brandName, tagline: siteConfig?.theme.tagline },
      sections: [],
      seo: siteConfig?.seo,
    },
    page: { ...form, title: form.title.trim() || "Tiêu đề trang" },
    pathname: publicPath,
  });

  return (
    <PageContainer size="detail">
      <SaveBar
        visible={dirty && !isSuspended}
        saving={saving}
        message="Có thay đổi chưa lưu trong bản nháp trang"
        onDiscard={handleDiscard}
        onSave={() => void handleSaveDraftClick()}
      />
      <LeaveGuard
        dirty={dirty && !isSuspended}
        description="Các thay đổi chưa được lưu của trang nội dung sẽ bị mất khi bạn rời trang."
      />

      <PageHeader
        title={pageTitleHeading}
        backHref="/seller/site/pages"
        subtitle={
          <span className="font-mono text-xs">
            {publicPath}
            {isSystem ? " · Trang hệ thống" : ""}
          </span>
        }
        badges={
          <>
            <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
            {savedPage?.latest_review?.status === "PENDING" ? (
              <StatusBadge tone="attention">Chờ duyệt</StatusBadge>
            ) : null}
          </>
        }
        secondaryActions={
          <>
            {isPublished ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSuspended || busy}
                onClick={() => void handleUnpublishClick()}
              >
                <EyeOff className="size-3.5" aria-hidden="true" />
                <span>{unpublishing ? "Đang ẩn..." : "Ẩn trang"}</span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isSuspended || busy}
              onClick={() => void handleSaveDraftClick()}
            >
              {saving ? "Đang lưu..." : "Lưu nháp"}
            </Button>
          </>
        }
        moreActions={
          savedPage && !isSystem
            ? [
                {
                  label: "Xóa trang",
                  destructive: true,
                  onSelect: () => setDeleteOpen(true),
                },
              ]
            : undefined
        }
        primaryAction={
          <Button
            type="button"
            size="sm"
            disabled={isSuspended || busy}
            onClick={() => void handlePublishClick()}
          >
            {publishing ? "Đang xuất bản..." : "Xuất bản"}
          </Button>
        }
      />

      {isSuspended ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertTitle>Website cửa hàng hiện đang bị tạm khóa</AlertTitle>
          <AlertDescription>
            Không thể lưu hoặc xuất bản trang nội dung cho tới khi website được mở khóa lại.
          </AlertDescription>
        </Alert>
      ) : null}

      <SiteReviewNotice
        review={savedPage?.latest_review}
        liveText={
          isPublished
            ? "Khách vẫn thấy nội dung đã xuất bản trước đó."
            : "Trang chưa hiển thị cho khách."
        }
        onWithdrawn={() => {
          setSavedPage((prev) => prev && { ...prev, latest_review: undefined });
          showToast("Đã rút yêu cầu duyệt.");
          router.refresh();
        }}
        onError={showToast}
      />

      {formError ? (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <DetailLayout
        main={
          <>
            {/* Basic Info Card */}
            <Card>
              <CardHeader>
                <CardTitle>Thông tin chung</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <Field className="gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="page-title" className="text-xs font-medium">
                      Tiêu đề trang
                    </FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {Array.from(form.title).length}/{MAX_PAGE_TITLE_RUNES}
                    </span>
                  </div>
                  <Input
                    id="page-title"
                    aria-invalid={Boolean(fieldErrors.title)}
                    type="text"
                    value={form.title}
                    maxLength={MAX_PAGE_TITLE_RUNES}
                    disabled={isSuspended || busy}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    placeholder="Ví dụ: Hướng dẫn bảo quản"
                    className="bg-card"
                  />
                  {fieldErrors.title ? (
                    <FieldError className="text-xs">{fieldErrors.title}</FieldError>
                  ) : null}
                </Field>

                <Field className="gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="page-slug" className="text-xs font-medium">
                      Đường dẫn (slug)
                    </FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {form.slug.length}/{MAX_PAGE_SLUG_LENGTH}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="shrink-0 rounded-md border border-border bg-muted px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
                      {isSystem ? "/" : "/pages/"}
                    </span>
                    <Input
                      id="page-slug"
                      aria-invalid={Boolean(fieldErrors.slug)}
                      type="text"
                      value={form.slug}
                      maxLength={MAX_PAGE_SLUG_LENGTH}
                      disabled={isSystem || isSuspended || busy}
                      onChange={(e) => {
                        setSlugTouched(true);
                        patchForm({ slug: e.target.value.toLowerCase() });
                      }}
                      placeholder="huong-dan-bao-quan"
                      className="bg-card font-mono text-xs"
                    />
                  </div>
                  <FieldDescription className="text-xs">
                    {isSystem
                      ? "Đường dẫn của trang hệ thống được cố định để đồng bộ với địa chỉ website."
                      : "Chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-)."}
                  </FieldDescription>
                  {fieldErrors.slug ? (
                    <FieldError className="text-xs">{fieldErrors.slug}</FieldError>
                  ) : null}
                </Field>
              </CardContent>
            </Card>

            {/* 5-Block Safe Content Editor */}
            <SitePageBlockEditor
              blocks={form.blocks}
              errors={fieldErrors}
              disabled={isSuspended || busy}
              onChange={(nextBlocks) => patchForm({ blocks: nextBlocks })}
            />
          </>
        }
        aside={
          <>
            {/* Status & Publication Info */}
            <Card>
              <CardHeader>
                <CardTitle>Trạng thái hiển thị</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Trạng thái</span>
                  <StatusBadge tone={statusMeta.tone}>{statusMeta.label}</StatusBadge>
                </div>

                {savedPage?.has_unpublished_changes ? (
                  <p className="rounded-md bg-badge-warning-bg px-2.5 py-2 font-medium text-badge-warning-ink">
                    Bản nháp có thay đổi mới chưa xuất bản. Chọn Xuất bản để cập nhật lên website.
                  </p>
                ) : null}

                <div className="space-y-1 border-t border-border pt-2.5">
                  <span className="text-muted-foreground">Địa chỉ công khai</span>
                  <p className="font-mono break-all text-foreground">{publicPath}</p>
                </div>

                {savedPage?.published_at ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Xuất bản lần cuối</span>
                    <span className="text-foreground tabular-nums">
                      {formatDateTimeVi(savedPage.published_at)}
                    </span>
                  </div>
                ) : null}

                {savedPage?.updated_at ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Cập nhật nháp</span>
                    <span className="text-foreground tabular-nums">
                      {formatDateTimeVi(savedPage.updated_at)}
                    </span>
                  </div>
                ) : null}

                {publicUrl ? (
                  <Button variant="outline" size="sm" asChild className="w-full">
                    <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      <span>Xem trên website</span>
                    </a>
                  </Button>
                ) : null}

                {isPublished && savedPage?.slug?.trim() ? (
                  <Button variant="outline" size="sm" asChild className="w-full">
                    <Link
                      href={`/seller/site?tab=navigation&add_page=${encodeURIComponent(savedPage.slug.trim())}`}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Thêm vào menu đầu trang</span>
                    </Link>
                  </Button>
                ) : null}

                {savedPage && !isSystem ? (
                  <div className="border-t border-border pt-2.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSuspended || busy}
                      onClick={() => setDeleteOpen(true)}
                      className="w-full justify-start text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>Xóa trang nội dung</span>
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>

            {/* Page SEO Card */}
            <Card>
              <CardHeader>
                <CardTitle>Tối ưu tìm kiếm</CardTitle>
                <CardDescription>
                  Tùy chọn ghi đè tiêu đề, mô tả và ảnh chia sẻ riêng cho trang này.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3.5">
                <SeoSuggestPanel
                  shopName={brandName}
                  pageTitle={form.title}
                  summary={collectText(form.blocks)}
                  disabled={isSuspended || busy}
                  onApply={({ title, description }) =>
                    patchForm({ meta_title: title, meta_description: description })
                  }
                />

                <Field className="gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="page-meta-title" className="text-xs font-medium">
                      Tiêu đề tìm kiếm
                    </FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {Array.from(form.meta_title).length}/{MAX_PAGE_META_TITLE_RUNES}
                    </span>
                  </div>
                  <Input
                    id="page-meta-title"
                    aria-invalid={Boolean(fieldErrors.meta_title)}
                    type="text"
                    value={form.meta_title}
                    maxLength={MAX_PAGE_META_TITLE_RUNES}
                    disabled={isSuspended || busy}
                    onChange={(e) => patchForm({ meta_title: e.target.value })}
                    placeholder={form.title || "Mặc định dùng tiêu đề trang"}
                    className="h-8 bg-card text-xs"
                  />
                  {fieldErrors.meta_title ? (
                    <FieldError className="text-xs">{fieldErrors.meta_title}</FieldError>
                  ) : null}
                </Field>

                <Field className="gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="page-meta-description" className="text-xs font-medium">
                      Mô tả tìm kiếm
                    </FieldLabel>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {Array.from(form.meta_description).length}/{MAX_PAGE_META_DESC_RUNES}
                    </span>
                  </div>
                  <Textarea
                    id="page-meta-description"
                    aria-invalid={Boolean(fieldErrors.meta_description)}
                    value={form.meta_description}
                    maxLength={MAX_PAGE_META_DESC_RUNES}
                    rows={3}
                    disabled={isSuspended || busy}
                    onChange={(e) =>
                      patchForm({ meta_description: e.target.value.replace(/[\r\n]+/g, " ") })
                    }
                    placeholder="Tóm tắt ngắn gọn nội dung trang (tối đa 160 ký tự)"
                    className="bg-card text-xs"
                  />
                  {fieldErrors.meta_description ? (
                    <FieldError className="text-xs">{fieldErrors.meta_description}</FieldError>
                  ) : null}
                </Field>

                <Field className="gap-1.5">
                  <FieldLabel htmlFor="page-og-image" className="text-xs font-medium">
                    Ảnh chia sẻ (OG Image)
                  </FieldLabel>
                  <Input
                    id="page-og-image"
                    aria-invalid={Boolean(fieldErrors.og_image_url)}
                    type="text"
                    value={form.og_image_url}
                    maxLength={500}
                    disabled={isSuspended || busy}
                    onChange={(e) => patchForm({ og_image_url: e.target.value })}
                    placeholder="/media/shops/... hoặc https://..."
                    className="h-8 bg-card text-xs"
                  />
                  <SingleMediaUploadButton
                    label="Tải ảnh chia sẻ"
                    disabled={isSuspended || busy}
                    onUploaded={(url) => patchForm({ og_image_url: url })}
                  />
                  {fieldErrors.og_image_url ? (
                    <FieldError className="text-xs">{fieldErrors.og_image_url}</FieldError>
                  ) : null}
                </Field>

                {/* Compact Search Snippet Preview */}
                <div className="space-y-1 rounded-xl border border-border bg-background p-3">
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Globe className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      https://{hostDisplay}
                      {publicPath}
                    </span>
                  </div>
                  <p className="line-clamp-1 text-sm font-semibold text-brand">
                    {shownTitle(seoPreview)}
                  </p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {seoPreview.description}
                  </p>
                </div>

                {savedPage ? (
                  <p className="text-xs text-muted-foreground">
                    Muốn đưa trang này lên thanh menu?{" "}
                    <Link
                      href="/seller/site?tab=navigation"
                      className="font-medium text-brand hover:underline"
                    >
                      Mở Menu điều hướng
                    </Link>
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </>
        }
      />

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!deleting) setDeleteOpen(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Xóa trang &quot;{savedPage?.title || form.title}&quot;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Hành động này không thể hoàn tác. Trang nội dung sẽ bị xóa khỏi website cửa hàng và sơ
              đồ trang.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Hủy</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmDelete();
              }}
            >
              {deleting ? "Đang xóa..." : "Xóa trang"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
}
