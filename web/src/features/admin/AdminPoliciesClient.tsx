"use client";

import React, { useCallback, useMemo, useState } from "react";
import { BookOpen, Plus, RefreshCw, Save, Search, Trash2 } from "lucide-react";
import {
  EmptyState,
  ErrorState,
  IndexTable,
  MetricStrip,
  PageHeader,
  StatusBadge,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, getErrorMessage } from "@/lib/api";
import { roleHasCapability } from "@/lib/admin-rbac";
import { formatDateTimeVi, formatInt } from "@/lib/format";
import { EMPTY_DASH, formatShortTimeDateVi } from "./adminMeta";
import { useAdminContext } from "./AdminShell";
import {
  countRunes,
  MAX_POLICY_BODY_RUNES,
  MAX_POLICY_TITLE_RUNES,
  validatePolicyDocInput,
  validatePolicySlug,
  type AdminPolicyDeleteResponse,
  type AdminPolicyDoc,
  type AdminPolicyListResponse,
  type AdminPolicyUpsertResponse,
} from "./adminAssistantHelpers";

export interface AdminPoliciesClientProps {
  initialDocs: AdminPolicyDoc[];
  initialRagReloadedAt: string;
  loadError: string | null;
}

export function AdminPoliciesClient({
  initialDocs,
  initialRagReloadedAt,
  loadError: initialLoadError,
}: AdminPoliciesClientProps) {
  const { user, showToast } = useAdminContext();
  const canWrite = roleHasCapability(user.role, "assistant_policies.write");

  const [docs, setDocs] = useState<AdminPolicyDoc[]>(initialDocs);
  const [ragReloadedAt, setRagReloadedAt] = useState(initialRagReloadedAt);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(initialLoadError);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [draftSlug, setDraftSlug] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [editorTab, setEditorTab] = useState<"edit" | "preview">("edit");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingMeta, setEditingMeta] = useState<AdminPolicyDoc | null>(null);

  const visibleDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (doc) =>
        doc.slug.toLowerCase().includes(q) ||
        doc.title.toLowerCase().includes(q) ||
        doc.body_markdown.toLowerCase().includes(q)
    );
  }, [docs, searchQuery]);

  const fetchDocs = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api<AdminPolicyListResponse>("/api/admin/assistant/policies");
      setDocs(res.docs ?? []);
      setRagReloadedAt(res.rag_reloaded_at ?? "");
    } catch (err) {
      setLoadError(getErrorMessage(err, "Không thể tải danh sách chính sách Trợ lý AI."));
    } finally {
      setLoading(false);
    }
  }, []);

  const openCreateSheet = () => {
    setIsCreating(true);
    setEditingMeta(null);
    setDraftSlug("");
    setDraftTitle("");
    setDraftBody("");
    setEditorTab("edit");
    setFormError(null);
    setConfirmDelete(false);
    setSheetOpen(true);
  };

  const openEditSheet = (doc: AdminPolicyDoc) => {
    setIsCreating(false);
    setEditingMeta(doc);
    setDraftSlug(doc.slug);
    setDraftTitle(doc.title);
    setDraftBody(doc.body_markdown);
    setEditorTab("edit");
    setFormError(null);
    setConfirmDelete(false);
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;

    const slugCheck = validatePolicySlug(draftSlug);
    if (!slugCheck.ok) {
      setFormError(slugCheck.error);
      return;
    }
    const bodyCheck = validatePolicyDocInput({
      title: draftTitle,
      body_markdown: draftBody,
    });
    if (!bodyCheck.ok) {
      setFormError(bodyCheck.error);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const res = await api<AdminPolicyUpsertResponse>(
        `/api/admin/assistant/policies/${encodeURIComponent(slugCheck.value)}`,
        {
          method: "PUT",
          body: bodyCheck.value,
        }
      );
      if (res.doc) {
        setDocs((prev) => {
          const exists = prev.some((item) => item.slug === res.doc.slug);
          if (exists) {
            return prev.map((item) => (item.slug === res.doc.slug ? res.doc : item));
          }
          return [res.doc, ...prev];
        });
        setEditingMeta(res.doc);
        setIsCreating(false);
      }
      setRagReloadedAt(new Date().toISOString());
      showToast(
        res.rag_reloaded
          ? "Đã lưu chính sách và nạp lại cơ sở tri thức cho Trợ lý AI."
          : "Đã lưu tài liệu chính sách."
      );
      setSheetOpen(false);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể lưu tài liệu chính sách."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !editingMeta) return;
    setDeleting(true);
    setFormError(null);
    try {
      const res = await api<AdminPolicyDeleteResponse>(
        `/api/admin/assistant/policies/${encodeURIComponent(editingMeta.slug)}`,
        { method: "DELETE" }
      );
      setDocs((prev) => prev.filter((item) => item.slug !== editingMeta.slug));
      setRagReloadedAt(new Date().toISOString());
      showToast(
        res.rag_reloaded
          ? "Đã xóa tài liệu chính sách và nạp lại chỉ mục cho Trợ lý AI."
          : "Đã xóa tài liệu chính sách."
      );
      setSheetOpen(false);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể xóa tài liệu chính sách."));
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const bodyRuneCount = countRunes(draftBody);
  const titleRuneCount = countRunes(draftTitle);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chính sách Trợ lý AI"
        subtitle="Quản lý tài liệu chính sách và FAQ dạng Markdown. Khi lưu thay đổi, Trợ lý AI sẽ nạp lại chỉ mục RAG ngay lập tức."
        secondaryActions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchDocs()}
            disabled={loading}
          >
            <RefreshCw
              className={`mr-1.5 size-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Làm mới
          </Button>
        }
        primaryAction={
          canWrite ? (
            <Button type="button" size="sm" onClick={openCreateSheet}>
              <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
              Thêm chính sách
            </Button>
          ) : undefined
        }
      />

      <MetricStrip
        items={[
          {
            label: "Tài liệu chính sách",
            value: formatInt(docs.length),
            hint: "Đang được nạp vào cơ sở tri thức",
          },
          {
            label: "Nạp chỉ mục gần nhất",
            value: ragReloadedAt ? formatShortTimeDateVi(ragReloadedAt) : EMPTY_DASH,
            hint: ragReloadedAt ? formatDateTimeVi(ragReloadedAt) : "Chưa ghi nhận",
          },
          {
            label: "Cơ chế cập nhật",
            value: "Tức thì",
            hint: "Lưu hoặc xóa sẽ nạp lại RAG ngay",
          },
        ]}
      />

      {!canWrite && (
        <Alert>
          <AlertDescription className="text-[13px]">
            Tài khoản của bạn hiện chỉ có quyền xem tài liệu chính sách. Liên hệ quản trị viên để
            chỉnh sửa nội dung.
          </AlertDescription>
        </Alert>
      )}

      {loadError ? (
        <ErrorState
          title="Không thể tải danh sách chính sách"
          description={loadError}
          onRetry={() => void fetchDocs()}
        />
      ) : (
        <IndexTable
          toolbar={
            <div className="relative w-full md:w-80">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã slug, tiêu đề, nội dung..."
                className="h-8 pl-8 text-[13px]"
                aria-label="Tìm kiếm tài liệu chính sách"
              />
            </div>
          }
        >
          {visibleDocs.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title="Chưa có tài liệu chính sách nào"
              description={
                searchQuery
                  ? "Không tìm thấy tài liệu phù hợp với từ khóa tìm kiếm."
                  : "Thêm tài liệu Markdown đầu tiên để Trợ lý AI trích dẫn chính xác quy định nền tảng."
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[220px]">Mã tài liệu (slug)</TableHead>
                  <TableHead>Tiêu đề</TableHead>
                  <TableHead className="w-[130px] text-right">Độ dài</TableHead>
                  <TableHead className="w-[170px]">Cập nhật lúc</TableHead>
                  <TableHead className="w-[110px] text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleDocs.map((doc) => (
                  <TableRow
                    key={doc.slug}
                    className="cursor-pointer"
                    onClick={() => openEditSheet(doc)}
                  >
                    <TableCell className="font-mono text-[12.5px] font-medium text-foreground">
                      {doc.slug}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-foreground">{doc.title}</div>
                      <p className="mt-0.5 line-clamp-1 text-[12px] text-muted-foreground">
                        {doc.body_markdown.replace(/\s+/g, " ").slice(0, 120)}
                      </p>
                    </TableCell>
                    <TableCell className="text-right font-mono text-[12.5px] tabular-nums text-muted-foreground">
                      {formatInt(countRunes(doc.body_markdown))} ký tự
                    </TableCell>
                    <TableCell className="text-[12.5px] tabular-nums text-muted-foreground">
                      {doc.updated_at ? formatDateTimeVi(doc.updated_at) : EMPTY_DASH}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditSheet(doc);
                        }}
                      >
                        {canWrite ? "Chỉnh sửa" : "Xem"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </IndexTable>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>
              {isCreating
                ? "Thêm tài liệu chính sách mới"
                : canWrite
                  ? `Chỉnh sửa: ${editingMeta?.title || draftSlug}`
                  : editingMeta?.title || draftSlug}
            </SheetTitle>
            <SheetDescription>
              {isCreating
                ? "Tài liệu Markdown sẽ được nạp ngay vào bộ tìm kiếm RAG của Trợ lý AI sau khi lưu."
                : editingMeta?.updated_at
                  ? `Cập nhật lần cuối: ${formatDateTimeVi(editingMeta.updated_at)}${editingMeta.updated_by ? ` · Người sửa: ${editingMeta.updated_by}` : ""}`
                  : "Nội dung Markdown cho cơ sở tri thức của Trợ lý AI."}
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleSave} className="mt-5 space-y-4">
            <Field>
              <FieldLabel htmlFor="policy-slug">Mã tài liệu (slug)</FieldLabel>
              <Input
                id="policy-slug"
                value={draftSlug}
                onChange={(e) => setDraftSlug(e.target.value.toLowerCase())}
                placeholder="vd: chinh-sach-doi-tra"
                className="font-mono text-[13px]"
                disabled={!isCreating || !canWrite || saving}
                required
              />
              <FieldDescription>
                Chỉ dùng chữ thường a-z, chữ số 0-9 và dấu gạch nối (tối đa 80 ký tự).
              </FieldDescription>
            </Field>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="policy-title">Tiêu đề</FieldLabel>
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {formatInt(titleRuneCount)} / {formatInt(MAX_POLICY_TITLE_RUNES)}
                </span>
              </div>
              <Input
                id="policy-title"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Chính sách trả hàng/hoàn tiền"
                disabled={!canWrite || saving}
                required
              />
            </Field>

            <Tabs value={editorTab} onValueChange={(v) => setEditorTab(v as "edit" | "preview")}>
              <div className="flex items-center justify-between gap-2">
                <TabsList>
                  <TabsTrigger value="edit">Soạn Markdown</TabsTrigger>
                  <TabsTrigger value="preview">Xem trước nội dung</TabsTrigger>
                </TabsList>
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {formatInt(bodyRuneCount)} / {formatInt(MAX_POLICY_BODY_RUNES)} ký tự
                </span>
              </div>

              <TabsContent value="edit" className="mt-2">
                <Field>
                  <FieldLabel htmlFor="policy-markdown" className="sr-only">
                    Nội dung Markdown
                  </FieldLabel>
                  <Textarea
                    id="policy-markdown"
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    placeholder="# Quy định chính sách&#10;&#10;Viết nội dung rõ ràng bằng Markdown..."
                    rows={16}
                    className="font-mono text-[13px] leading-relaxed"
                    disabled={!canWrite || saving}
                    required
                  />
                  <FieldDescription>
                    Lưu thành công sẽ tự động nạp lại chỉ mục RAG để Trợ lý AI sử dụng ngay.
                  </FieldDescription>
                </Field>
              </TabsContent>

              <TabsContent value="preview" className="mt-2">
                <div className="min-h-[320px] rounded-md border border-border bg-muted/20 p-4">
                  <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                    <span className="text-[14px] font-semibold text-foreground">
                      {draftTitle.trim() || "Chưa có tiêu đề"}
                    </span>
                    <StatusBadge tone="info">Markdown</StatusBadge>
                  </div>
                  {draftBody.trim() ? (
                    <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] leading-relaxed text-foreground">
                      {draftBody}
                    </pre>
                  ) : (
                    <p className="text-[13px] text-muted-foreground">Chưa có nội dung.</p>
                  )}
                </div>
              </TabsContent>
            </Tabs>

            {formError && <FieldError>{formError}</FieldError>}

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                {canWrite && !isCreating && editingMeta && (
                  <>
                    {confirmDelete ? (
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={deleting || saving}
                          onClick={() => void handleDelete()}
                        >
                          {deleting ? "Đang xóa..." : "Xác nhận xóa"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={deleting}
                          onClick={() => setConfirmDelete(false)}
                        >
                          Hủy
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={saving}
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                        Xóa tài liệu
                      </Button>
                    )}
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSheetOpen(false)}
                  disabled={saving || deleting}
                >
                  Đóng
                </Button>
                {canWrite && (
                  <Button type="submit" size="sm" disabled={saving || deleting}>
                    <Save className="mr-1.5 size-3.5" aria-hidden="true" />
                    {saving ? "Đang lưu & nạp RAG..." : "Lưu và áp dụng ngay"}
                  </Button>
                )}
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
