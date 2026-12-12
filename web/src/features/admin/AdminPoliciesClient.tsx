"use client";

import React, { useCallback, useMemo, useState } from "react";
import { BookOpen, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, Trash2 } from "lucide-react";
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
import { AdminConfirmActionDialog } from "./ops/AdminOpsPrimitives";
import {
  countRunes,
  getPolicySourceMeta,
  MAX_POLICY_BODY_RUNES,
  MAX_POLICY_TITLE_RUNES,
  normalizePolicyDocSource,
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
  const [builtinEditing, setBuiltinEditing] = useState(false);
  const [draftSlug, setDraftSlug] = useState("");
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [editorTab, setEditorTab] = useState<"edit" | "preview">("edit");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<AdminPolicyDoc | null>(null);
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
    setBuiltinEditing(false);
    setEditingMeta(null);
    setDraftSlug("");
    setDraftTitle("");
    setDraftBody("");
    setEditorTab("edit");
    setFormError(null);
    setSheetOpen(true);
  };

  const openEditSheet = (doc: AdminPolicyDoc, opts: { editBuiltin?: boolean } = {}) => {
    const docSource = normalizePolicyDocSource(doc.source);
    const startBuiltinReadOnly = docSource === "builtin" && !opts.editBuiltin;
    setIsCreating(false);
    setBuiltinEditing(docSource === "builtin" && Boolean(opts.editBuiltin));
    setEditingMeta(doc);
    setDraftSlug(doc.slug);
    setDraftTitle(doc.title);
    setDraftBody(doc.body_markdown);
    setEditorTab(startBuiltinReadOnly ? "preview" : "edit");
    setFormError(null);
    setSheetOpen(true);
  };

  const editingSourceMeta = editingMeta ? getPolicySourceMeta(editingMeta.source) : null;
  const isBuiltinReadOnly =
    !isCreating && editingSourceMeta?.source === "builtin" && !builtinEditing;
  const fieldsEditable = canWrite && !isBuiltinReadOnly;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldsEditable) return;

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
        const wasBuiltin = editingSourceMeta?.source === "builtin";
        const savedDoc: AdminPolicyDoc = {
          ...res.doc,
          source:
            res.doc.source ??
            (wasBuiltin ? "builtin_overridden" : (editingMeta?.source ?? "custom")),
        };
        setDocs((prev) => {
          const exists = prev.some((item) => item.slug === savedDoc.slug);
          if (exists) {
            return prev.map((item) => (item.slug === savedDoc.slug ? savedDoc : item));
          }
          return [savedDoc, ...prev];
        });
        setEditingMeta(savedDoc);
        setIsCreating(false);
        setBuiltinEditing(false);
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

  const handleConfirmDeleteOrRestore = async () => {
    if (!canWrite || !confirmTarget) return;
    const meta = getPolicySourceMeta(confirmTarget.source);
    if (!meta.canDelete) {
      setConfirmTarget(null);
      return;
    }

    setDeleting(true);
    setFormError(null);
    try {
      const res = await api<AdminPolicyDeleteResponse>(
        `/api/admin/assistant/policies/${encodeURIComponent(confirmTarget.slug)}`,
        { method: "DELETE" }
      );
      if (meta.isRestoreOnDelete) {
        showToast(
          res.rag_reloaded
            ? "Đã khôi phục bản gốc và nạp lại cơ sở tri thức cho Trợ lý AI."
            : "Đã khôi phục bản gốc của tài liệu chính sách."
        );
        setConfirmTarget(null);
        if (editingMeta?.slug === confirmTarget.slug) {
          setSheetOpen(false);
        }
        await fetchDocs();
      } else {
        setDocs((prev) => prev.filter((item) => item.slug !== confirmTarget.slug));
        setRagReloadedAt(new Date().toISOString());
        showToast(
          res.rag_reloaded
            ? "Đã xóa tài liệu chính sách và nạp lại chỉ mục cho Trợ lý AI."
            : "Đã xóa tài liệu chính sách."
        );
        setConfirmTarget(null);
        if (editingMeta?.slug === confirmTarget.slug) {
          setSheetOpen(false);
        }
      }
    } catch (err) {
      const msg = getErrorMessage(
        err,
        meta.isRestoreOnDelete
          ? "Không thể khôi phục tài liệu gốc."
          : "Không thể xóa tài liệu chính sách."
      );
      if (sheetOpen) {
        setFormError(msg);
      } else {
        setLoadError(msg);
      }
      setConfirmTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const bodyRuneCount = countRunes(draftBody);
  const titleRuneCount = countRunes(draftTitle);
  const confirmMeta = confirmTarget ? getPolicySourceMeta(confirmTarget.source) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chính sách Trợ lý AI"
        subtitle="Quản lý tài liệu chính sách và câu hỏi thường gặp dạng Markdown. Khi lưu thay đổi, Trợ lý AI sẽ nạp lại chỉ mục ngay lập tức."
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
          <AlertDescription className="text-sm">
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
                className="h-8 pl-8 text-sm"
                aria-label="Tìm kiếm tài liệu chính sách"
              />
            </div>
          }
        >
          {visibleDocs.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={
                docs.length === 0
                  ? "Chưa có tài liệu chính sách nào"
                  : "Không tìm thấy tài liệu phù hợp"
              }
              description={
                docs.length > 0 && searchQuery
                  ? "Thử từ khóa khác để tìm theo mã tài liệu, tiêu đề hoặc nội dung."
                  : "Thêm tài liệu Markdown đầu tiên để Trợ lý AI trích dẫn chính xác quy định nền tảng."
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-48">Mã tài liệu (slug)</TableHead>
                    <TableHead>Tiêu đề</TableHead>
                    <TableHead className="w-36">Nguồn</TableHead>
                    <TableHead className="w-28 text-right">Độ dài</TableHead>
                    <TableHead className="w-44">Cập nhật lúc</TableHead>
                    <TableHead className="w-48 text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleDocs.map((doc) => {
                    const sourceMeta = getPolicySourceMeta(doc.source);
                    return (
                      <TableRow
                        key={doc.slug}
                        className="cursor-pointer"
                        onClick={() => openEditSheet(doc)}
                      >
                        <TableCell className="font-mono text-xs font-medium text-foreground">
                          {doc.slug}
                        </TableCell>
                        <TableCell className="min-w-56">
                          <div className="font-medium text-foreground">{doc.title}</div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                            {doc.body_markdown.replace(/\s+/g, " ").slice(0, 120)}
                          </p>
                        </TableCell>
                        <TableCell>
                          <StatusBadge tone={sourceMeta.tone}>{sourceMeta.label}</StatusBadge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatInt(countRunes(doc.body_markdown))} ký tự
                        </TableCell>
                        <TableCell className="text-xs tabular-nums text-muted-foreground">
                          {doc.updated_at ? formatDateTimeVi(doc.updated_at) : EMPTY_DASH}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {canWrite ? (
                              <>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditSheet(doc, {
                                      editBuiltin: sourceMeta.source === "builtin",
                                    });
                                  }}
                                >
                                  Chỉnh sửa
                                </Button>
                                {sourceMeta.isRestoreOnDelete && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setConfirmTarget(doc);
                                    }}
                                  >
                                    Khôi phục bản gốc
                                  </Button>
                                )}
                              </>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditSheet(doc);
                                }}
                              >
                                Xem
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </IndexTable>
      )}

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle>
                {isCreating
                  ? "Thêm tài liệu chính sách mới"
                  : fieldsEditable
                    ? `Chỉnh sửa: ${editingMeta?.title || draftSlug}`
                    : editingMeta?.title || draftSlug}
              </SheetTitle>
              {!isCreating && editingSourceMeta && (
                <StatusBadge tone={editingSourceMeta.tone}>{editingSourceMeta.label}</StatusBadge>
              )}
            </div>
            <SheetDescription>
              {isCreating
                ? "Tài liệu Markdown sẽ được nạp ngay vào bộ tìm kiếm của Trợ lý AI sau khi lưu."
                : editingSourceMeta?.source === "builtin"
                  ? "Tài liệu gốc nhúng sẵn trong hệ thống (chỉ đọc). Khi chỉnh sửa và lưu, hệ thống tạo bản ghi đè và không thể xóa tài liệu gốc."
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
                className="font-mono text-sm"
                disabled={!isCreating || !fieldsEditable || saving}
                required
              />
              <FieldDescription>
                Chỉ dùng chữ thường a-z, chữ số 0-9 và dấu gạch nối (tối đa 80 ký tự).
              </FieldDescription>
            </Field>

            <Field>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor="policy-title">Tiêu đề</FieldLabel>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatInt(titleRuneCount)} / {formatInt(MAX_POLICY_TITLE_RUNES)}
                </span>
              </div>
              <Input
                id="policy-title"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Chính sách trả hàng/hoàn tiền"
                disabled={!fieldsEditable || saving}
                required
              />
            </Field>

            <Tabs value={editorTab} onValueChange={(v) => setEditorTab(v as "edit" | "preview")}>
              <div className="flex items-center justify-between gap-2">
                <TabsList>
                  <TabsTrigger value="edit">Soạn Markdown</TabsTrigger>
                  <TabsTrigger value="preview">Xem trước nội dung</TabsTrigger>
                </TabsList>
                <span className="text-xs tabular-nums text-muted-foreground">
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
                    className="font-mono text-sm leading-relaxed"
                    disabled={!fieldsEditable || saving}
                    required
                  />
                  <FieldDescription>
                    Lưu thành công sẽ tự động nạp lại chỉ mục để Trợ lý AI sử dụng ngay.
                  </FieldDescription>
                </Field>
              </TabsContent>

              <TabsContent value="preview" className="mt-2">
                <div className="min-h-80 rounded-xl border border-border bg-muted/20 p-4">
                  <div className="mb-3 flex items-center justify-between gap-2 border-b border-border pb-2">
                    <span className="text-sm font-semibold text-foreground">
                      {draftTitle.trim() || "Chưa có tiêu đề"}
                    </span>
                    <StatusBadge tone="info">Markdown</StatusBadge>
                  </div>
                  {draftBody.trim() ? (
                    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
                      {draftBody}
                    </pre>
                  ) : (
                    <p className="text-sm text-muted-foreground">Chưa có nội dung.</p>
                  )}
                </div>
              </TabsContent>
            </Tabs>

            {formError && <FieldError>{formError}</FieldError>}

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                {canWrite && !isCreating && editingMeta && editingSourceMeta?.canDelete && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || deleting}
                    onClick={() => setConfirmTarget(editingMeta)}
                  >
                    {editingSourceMeta.isRestoreOnDelete ? (
                      <>
                        <RotateCcw className="mr-1.5 size-3.5" aria-hidden="true" />
                        Khôi phục bản gốc
                      </>
                    ) : (
                      <>
                        <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
                        Xóa tài liệu
                      </>
                    )}
                  </Button>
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
                {canWrite && isBuiltinReadOnly ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setBuiltinEditing(true);
                      setEditorTab("edit");
                    }}
                  >
                    <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                    Chỉnh sửa
                  </Button>
                ) : (
                  fieldsEditable && (
                    <Button type="submit" size="sm" disabled={saving || deleting}>
                      <Save className="mr-1.5 size-3.5" aria-hidden="true" />
                      {saving
                        ? "Đang lưu..."
                        : editingSourceMeta?.source === "builtin"
                          ? "Lưu bản ghi đè"
                          : "Lưu và áp dụng ngay"}
                    </Button>
                  )
                )}
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      <AdminConfirmActionDialog
        open={Boolean(confirmTarget)}
        title={
          confirmMeta?.isRestoreOnDelete ? "Khôi phục tài liệu gốc?" : "Xóa tài liệu chính sách?"
        }
        description={
          confirmMeta?.isRestoreOnDelete
            ? `Bản chỉnh sửa cho "${confirmTarget?.title || confirmTarget?.slug || ""}" sẽ bị xóa và Trợ lý AI sẽ quay lại dùng nội dung gốc của hệ thống ngay lập tức.`
            : `Tài liệu "${confirmTarget?.title || confirmTarget?.slug || ""}" sẽ bị xóa khỏi cơ sở tri thức của Trợ lý AI.`
        }
        confirmLabel={confirmMeta?.isRestoreOnDelete ? "Khôi phục bản gốc" : "Xóa tài liệu"}
        confirmVariant="destructive"
        busy={deleting}
        onConfirm={() => void handleConfirmDeleteOrRestore()}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
