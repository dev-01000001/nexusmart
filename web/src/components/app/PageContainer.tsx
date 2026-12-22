import * as React from "react";
import { cn } from "@/lib/utils";

export type PageContainerSize = "detail" | "settings";

const PAGE_CONTAINER_CLASSES: Record<PageContainerSize, string> = {
  detail: "w-full max-w-5xl space-y-4",
  settings: "w-full max-w-3xl space-y-6",
};

export interface PageContainerProps {
  size: PageContainerSize;
  className?: string;
  children: React.ReactNode;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * Left-aligned narrow page wrapper inside `AppShell` (`x = 272px` at 1440px when the sidebar is
 * expanded). Wraps both `PageHeader` and the page body (`DetailLayout` or settings cards) so `h1`
 * shares one consistent left axis across all seller/admin routes and `PageHeader` primary actions
 * align flush-right with the body column.
 */
export function PageContainer({ size, className, children, ref }: PageContainerProps) {
  return (
    <div ref={ref} className={cn(PAGE_CONTAINER_CLASSES[size], className)}>
      {children}
    </div>
  );
}
