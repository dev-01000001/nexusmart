"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import {
  fitWithin,
  IMAGE_SEARCH_MAX_BYTES,
  IMAGE_SEARCH_MAX_EDGE,
  imageSearchMessage,
  normalizeImageSearchResponse,
  setLastImageSearch,
  type ImageSearchResponse,
} from "./imageSearch";

/** Tells a mounted ImageSearchStrip to read the last photo again (same phrase, new photo). */
export const IMAGE_SEARCH_EVENT = "nexusmart:image-search";

const UNREADABLE_MESSAGE = "Không đọc được ảnh này. Vui lòng chọn ảnh JPG, PNG hoặc WebP.";
const FAILED_MESSAGE = "Chưa tìm được bằng ảnh lúc này. Vui lòng thử lại hoặc tìm bằng từ khóa.";

/** Redraws the photo as a small JPEG, which also drops EXIF and GPS data. */
async function shrinkPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() =>
    // Older browsers reject the option value, and already apply EXIF rotation by default.
    createImageBitmap(file)
  );
  const { width, height } = fitWithin(bitmap.width, bitmap.height, IMAGE_SEARCH_MAX_EDGE);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.fillStyle = "white"; // JPEG has no transparency
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const encode = (quality: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))),
        "image/jpeg",
        quality
      );
    });
  const photo = await encode(0.85);
  return photo.size > IMAGE_SEARCH_MAX_BYTES ? encode(0.6) : photo;
}

export function useImageSearch(onFound: (result: ImageSearchResponse) => void) {
  const controllerRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => () => controllerRef.current?.abort(), []);

  /** Drops the pending photo and its message, e.g. when the buyer types a keyword instead. */
  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setBusy(false);
    setMessage("");
  }, []);

  const search = async (file: Blob) => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setMessage("");

    let nextMessage = "";
    try {
      const photo = await shrinkPhoto(file).catch(() => null);
      if (controller.signal.aborted) return;
      if (!photo) {
        nextMessage = UNREADABLE_MESSAGE;
        return;
      }
      const raw = await api<unknown>("/api/search/image", {
        method: "POST",
        body: photo,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const result = normalizeImageSearchResponse(raw);
      nextMessage = imageSearchMessage(result.status);
      if (result.status === "ok") {
        setLastImageSearch({
          previewUrl: URL.createObjectURL(photo),
          q: result.q,
          category: result.category,
          alternatives: result.alternatives,
        });
        window.dispatchEvent(new Event(IMAGE_SEARCH_EVENT));
        onFound(result);
      }
    } catch (err) {
      nextMessage = err instanceof ApiError && err.status === 429 ? err.message : FAILED_MESSAGE;
    } finally {
      if (!controller.signal.aborted) {
        controllerRef.current = null;
        setBusy(false);
        setMessage(nextMessage);
      }
    }
  };

  return { busy, message, search, cancel };
}

export function ImageSearchButton({
  busy,
  onPick,
}: {
  busy: boolean;
  onPick: (file: File) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // lets the buyer pick the same photo again
          if (file) onPick(file);
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-10 text-muted-foreground hover:text-foreground"
        aria-label="Tìm bằng hình ảnh"
        title="Tìm bằng hình ảnh"
        aria-busy={busy}
        aria-disabled={busy}
        onClick={() => {
          if (!busy) fileRef.current?.click();
        }}
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        ) : (
          <Camera className="size-5" aria-hidden="true" />
        )}
      </Button>
    </>
  );
}
