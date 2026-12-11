"use client";

import React, { useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import {
  EVIDENCE_MAX_BYTES,
  EVIDENCE_MAX_COUNT,
  mapEvidenceUploadError,
  normalizeEvidenceMimeType,
  type UploadedEvidenceItem,
} from "./orderReturnExchangeB09";

export interface EvidenceImageUploaderProps {
  id: string;
  orderId: string;
  label: string;
  description?: string;
  items: UploadedEvidenceItem[];
  onChange: (next: UploadedEvidenceItem[]) => void;
  maxItems?: number;
  disabled?: boolean;
}

export function EvidenceImageUploader({
  id,
  orderId,
  label,
  description,
  items,
  onChange,
  maxItems = EVIDENCE_MAX_COUNT,
  disabled = false,
}: EvidenceImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remaining = Math.max(0, maxItems - items.length);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || disabled || uploading) return;
    setError(null);

    const selected = Array.from(fileList);
    if (selected.length > remaining) {
      setError(`Bạn chỉ có thể tải thêm tối đa ${remaining} ảnh bằng chứng.`);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    for (const file of selected) {
      if (!normalizeEvidenceMimeType(file.type)) {
        setError("Chỉ hỗ trợ ảnh định dạng JPEG, PNG hoặc WebP.");
        if (inputRef.current) inputRef.current.value = "";
        return;
      }
      if (file.size <= 0 || file.size > EVIDENCE_MAX_BYTES) {
        setError("Mỗi ảnh bằng chứng cần có dung lượng tối đa 5 MB.");
        if (inputRef.current) inputRef.current.value = "";
        return;
      }
    }

    setUploading(true);
    const uploaded: UploadedEvidenceItem[] = [...items];
    const existingKeys = new Set(uploaded.map((it) => it.key));

    try {
      for (const file of selected) {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/evidence`, {
          method: "POST",
          body: formData,
        });
        const body = (await res.json().catch(() => null)) as {
          key?: string;
          download_path?: string;
          content_type?: string;
          bytes?: number;
          error?: { code?: string; message?: string };
        } | null;

        if (!res.ok || !body?.key || !body?.download_path) {
          setError(body?.error?.message || mapEvidenceUploadError(res.status, body?.error?.code));
          break;
        }
        if (!existingKeys.has(body.key)) {
          existingKeys.add(body.key);
          uploaded.push({
            key: body.key,
            downloadPath: body.download_path,
            contentType: body.content_type,
            bytes: body.bytes,
          });
        }
      }
      onChange(uploaded);
    } catch {
      setError("Không thể tải ảnh bằng chứng lúc này. Vui lòng thử lại sau.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {description && <FieldDescription>{description}</FieldDescription>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          disabled={disabled || uploading || remaining <= 0}
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-10 gap-1.5 shadow-none"
          disabled={disabled || uploading || remaining <= 0}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              <span>Đang tải ảnh...</span>
            </>
          ) : (
            <>
              <ImagePlus className="size-4" aria-hidden="true" />
              <span>Chọn ảnh bằng chứng</span>
            </>
          )}
        </Button>
        <span className="text-xs text-muted-foreground tabular-nums">
          {items.length}/{maxItems} ảnh · JPEG, PNG, WebP ≤ 5 MB
        </span>
      </div>

      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}

      {items.length > 0 && (
        <div className="grid grid-cols-3 gap-2 pt-2 sm:grid-cols-5">
          {items.map((item, idx) => (
            <div
              key={item.key}
              className="group relative overflow-hidden rounded-lg border border-border bg-card"
            >
              <a
                href={item.downloadPath}
                target="_blank"
                rel="noopener noreferrer"
                className="block aspect-square overflow-hidden bg-muted"
              >
                <img
                  src={item.downloadPath}
                  alt={`Ảnh bằng chứng ${idx + 1}`}
                  className="size-full object-cover"
                />
              </a>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={`Xóa ảnh bằng chứng ${idx + 1}`}
                disabled={disabled || uploading}
                onClick={() => {
                  onChange(items.filter((x) => x.key !== item.key));
                  setError(null);
                }}
                className="absolute top-1 right-1 size-7 rounded-full bg-background/90 text-destructive hover:bg-background hover:text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </Field>
  );
}
