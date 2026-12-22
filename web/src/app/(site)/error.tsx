"use client";

import React from "react";
import { ErrorState } from "@/components/app/ErrorState";
import { UiScope } from "@/components/ui/ui-scope";

/**
 * Segment error boundary above `s/[host]/layout.tsx` (inside `(site)/layout.tsx`) so transient
 * gateway failures thrown while resolving a storefront host render a recoverable Vietnamese state
 * instead of a false 404. Never exposes raw error messages, stacks, or digests. Retry reloads the
 * page: Next.js `reset()` alone draws the failed server result again without asking the server.
 */
export default function SiteError() {
  return (
    <UiScope className="flex min-h-svh items-center justify-center bg-background px-4 py-12 text-foreground">
      <main className="w-full max-w-lg" aria-labelledby="site-error-title">
        <h1
          id="site-error-title"
          className="mb-4 text-center text-2xl font-semibold tracking-tight text-foreground"
        >
          Hệ thống đang tạm bận
        </h1>
        <ErrorState
          title="Không thể tải nội dung cửa hàng"
          description="Không thể tải nội dung cửa hàng lúc này. Vui lòng thử lại sau ít phút."
          onRetry={() => window.location.reload()}
          className="border border-border"
        />
      </main>
    </UiScope>
  );
}
