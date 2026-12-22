import React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "sites", label: "Website", href: "/admin/sites" },
  { key: "reviews", label: "Chờ duyệt", href: "/admin/sites/reviews" },
  { key: "rules", label: "Quy tắc duyệt", href: "/admin/sites/rules" },
] as const;

/** Links between the three screens of "Website cửa hàng". */
export function AdminSitesTabs({
  active,
  pendingCount,
}: {
  active: (typeof TABS)[number]["key"];
  pendingCount: number;
}) {
  return (
    <nav
      aria-label="Các mục của Website cửa hàng"
      className="flex items-center gap-1 overflow-x-auto border-b border-border"
    >
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-t-md border-b-2 px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
              isActive
                ? "border-primary font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground"
            )}
          >
            <span>{tab.label}</span>
            {tab.key === "reviews" && pendingCount > 0 ? (
              <span className="rounded-full bg-badge-attention-bg px-1.5 text-xs font-semibold text-badge-attention-ink tabular-nums">
                {pendingCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
