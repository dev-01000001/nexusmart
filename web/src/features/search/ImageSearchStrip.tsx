"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { matchLastImageSearch, setLastImageSearch, type LastImageSearch } from "./imageSearch";
import { IMAGE_SEARCH_EVENT } from "./ImageSearchButton";

export interface ImageSearchStripProps {
  query: string;
  category: string;
  categoryName?: string;
  onSelectQuery: (query: string) => void;
}

export function ImageSearchStrip({
  query,
  category,
  categoryName,
  onSelectQuery,
}: ImageSearchStripProps) {
  // The photo lives only in this tab: read it after mount so that the server HTML matches.
  const [last, setLast] = useState<LastImageSearch | null>(null);

  useEffect(() => {
    const sync = () => setLast(matchLastImageSearch(query, category));
    sync();
    window.addEventListener(IMAGE_SEARCH_EVENT, sync);
    return () => window.removeEventListener(IMAGE_SEARCH_EVENT, sync);
  }, [query, category]);

  if (!last) return null;

  const current = query.trim();
  const others = [last.q, ...last.alternatives].filter((q) => q && q !== current);

  return (
    <section
      aria-label="Kết quả theo ảnh của bạn"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-card"
    >
      <img
        src={last.previewUrl}
        alt="Ảnh bạn dùng để tìm"
        width={56}
        height={56}
        className="size-14 shrink-0 rounded-md border border-border object-cover"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">Kết quả theo ảnh của bạn</p>
        <p className="truncate text-sm text-muted-foreground">
          {current ? `Từ khóa: ${current}` : `Danh mục: ${categoryName || category}`}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-10"
        onClick={() => {
          setLastImageSearch(null);
          setLast(null);
        }}
      >
        <X className="size-4" aria-hidden="true" />
        Bỏ ảnh
      </Button>
      {others.length > 0 && (
        <div className="flex basis-full flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Thử từ khóa khác:</span>
          {others.map((q) => (
            <Button
              key={q}
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 max-w-full"
              onClick={() => onSelectQuery(q)}
            >
              <span className="truncate">{q}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
