"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { UserCheck, UserPlus, Users } from "lucide-react";
import { useSession } from "@/components/SessionProvider";
import { ApiError, api } from "@/lib/api";
import { formatInt } from "@/lib/format";
import { sanitizeNextPath } from "@/lib/redirect";
import { cn } from "@/lib/utils";
import { normalizeShopFollowState, type ShopFollowState } from "./shopTrustSignals";

export interface ShopFollowButtonProps {
  initialFollowerCount?: number | null;
  tone?: "default" | "on-band";
  previewMode?: boolean;
  className?: string;
}

function normalizeSiteRelativeNext(pathname: string | null, search: string): string {
  const rawPath = (pathname || "/").replace(/^\/s\/[^/]+(?=\/|$)/, "") || "/";
  return sanitizeNextPath(`${rawPath}${search}`, "/");
}

/**
 * Interactive storefront follow toggle + live follower count pill (UC-B21).
 * Unauthenticated clicks redirect to `/login?next=...` on the current site host.
 */
export function ShopFollowButton({
  initialFollowerCount = null,
  tone = "default",
  previewMode = false,
  className,
}: ShopFollowButtonProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated } = useSession();

  const [following, setFollowing] = useState(false);
  const [followerCount, setFollowerCount] = useState<number | null>(
    typeof initialFollowerCount === "number" &&
      Number.isInteger(initialFollowerCount) &&
      initialFollowerCount >= 0
      ? initialFollowerCount
      : null
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (previewMode) return;
    let active = true;
    void api<ShopFollowState>("/api/auth/shop-follow")
      .then((res) => {
        if (!active) return;
        const normalized = normalizeShopFollowState(res);
        if (!normalized) return;
        setFollowing(normalized.following);
        setFollowerCount(normalized.follower_count);
      })
      .catch(() => {
        // Keep initial SSR follower count if live sync fails transiently.
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, previewMode]);

  const handleToggle = async () => {
    if (previewMode || busy) return;
    const search = typeof window !== "undefined" ? window.location.search : "";
    const nextTarget = normalizeSiteRelativeNext(pathname, search);
    if (!isAuthenticated) {
      router.push(`/login?next=${encodeURIComponent(nextTarget)}`);
      return;
    }

    setBusy(true);
    try {
      const res = await api<ShopFollowState>("/api/auth/shop-follow", {
        method: following ? "DELETE" : "POST",
      });
      const normalized = normalizeShopFollowState(res);
      if (normalized) {
        setFollowing(normalized.following);
        setFollowerCount(normalized.follower_count);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.push(`/login?next=${encodeURIComponent(nextTarget)}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const isOnBand = tone === "on-band";
  const pillCls = isOnBand
    ? "border-current/25 bg-transparent text-inherit"
    : "border-border bg-card text-foreground";
  const mutedCls = isOnBand ? "opacity-85" : "text-muted-foreground";
  const btnCls = isOnBand
    ? following
      ? "border-current/40 bg-current/15 text-inherit hover:bg-current/25"
      : "border-current/40 bg-transparent text-inherit hover:bg-current/15"
    : following
      ? "border-border bg-secondary text-secondary-foreground hover:bg-accent"
      : "border-primary bg-primary text-primary-foreground hover:opacity-90";

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      {followerCount !== null && followerCount > 0 && (
        <span
          className={cn(
            "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1",
            pillCls
          )}
        >
          <Users className={cn("size-3.5 shrink-0", mutedCls)} aria-hidden="true" />
          <span className={mutedCls}>
            <strong className="font-medium text-current tabular-nums">
              {formatInt(followerCount)}
            </strong>{" "}
            người theo dõi
          </span>
        </span>
      )}

      {!previewMode && (
        <button
          type="button"
          onClick={() => void handleToggle()}
          disabled={busy}
          aria-pressed={following}
          className={cn(
            "inline-flex min-h-10 min-w-10 cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-8 sm:min-w-0",
            btnCls
          )}
        >
          {following ? (
            <UserCheck className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <UserPlus className="size-4 shrink-0" aria-hidden="true" />
          )}
          <span>{busy ? "Đang cập nhật..." : following ? "Đang theo dõi" : "Theo dõi"}</span>
        </button>
      )}
    </span>
  );
}
