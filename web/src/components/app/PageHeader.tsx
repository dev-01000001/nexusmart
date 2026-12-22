"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface PageHeaderMoreAction {
  label: string;
  href?: string;
  onSelect?: () => void;
  destructive?: boolean;
}

export interface PageHeaderProps {
  title: string;
  backHref?: string;
  badges?: React.ReactNode;
  subtitle?: React.ReactNode;
  secondaryActions?: React.ReactNode;
  moreActions?: PageHeaderMoreAction[];
  pager?: { prevHref?: string; nextHref?: string };
  primaryAction?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  backHref,
  badges,
  subtitle,
  secondaryActions,
  moreActions,
  pager,
  primaryAction,
  className,
}: PageHeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const hasMoreDesktop = Boolean(moreActions && moreActions.length > 0);
  const hasMobileOverflow = Boolean(
    hasMoreDesktop || secondaryActions || pager?.prevHref || pager?.nextHref
  );

  return (
    <header className={cn("flex flex-col gap-1", className)}>
      {backHref ? (
        <div>
          <Link
            href={backHref}
            aria-label="Quay lại"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-6"
          >
            <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Quay lại</span>
          </Link>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="min-w-0 truncate text-xl font-semibold text-foreground">{title}</h1>
            {badges ? <div className="flex flex-wrap items-center gap-1.5">{badges}</div> : null}
          </div>
          {subtitle ? <div className="mt-0.5 text-sm text-muted-foreground">{subtitle}</div> : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 max-md:[&_[data-slot=button]]:min-h-10 max-md:[&_[data-slot=button]]:min-w-10">
          {/* Desktop secondary + more + pager */}
          <div className="hidden items-center gap-2 md:flex">
            {secondaryActions}
            {hasMoreDesktop ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="secondary" size="sm">
                    <span>Thêm thao tác</span>
                    <ChevronDown className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {moreActions?.map((action) =>
                    action.href ? (
                      <DropdownMenuItem
                        key={action.label}
                        asChild
                        variant={action.destructive ? "destructive" : "default"}
                      >
                        <Link href={action.href}>{action.label}</Link>
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        key={action.label}
                        onSelect={action.onSelect}
                        variant={action.destructive ? "destructive" : "default"}
                      >
                        {action.label}
                      </DropdownMenuItem>
                    )
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            {pager ? (
              <div className="inline-flex items-center gap-1">
                {pager.prevHref ? (
                  <Button variant="outline" size="icon-sm" asChild>
                    <Link href={pager.prevHref} aria-label="Mục trước">
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    disabled
                    aria-label="Không có mục trước"
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  </Button>
                )}
                {pager.nextHref ? (
                  <Button variant="outline" size="icon-sm" asChild>
                    <Link href={pager.nextHref} aria-label="Mục tiếp theo">
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    disabled
                    aria-label="Không có mục tiếp theo"
                  >
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ) : null}
          </div>

          {/* Mobile overflow menu (< 768px): keeps primaryAction outside */}
          {hasMobileOverflow ? (
            <div className="md:hidden">
              <DropdownMenu open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="max-md:min-h-10 max-md:min-w-10"
                  >
                    <span>Thêm thao tác</span>
                    <ChevronDown className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {secondaryActions ? (
                    // Plain buttons, not menu items: without this the menu stays open over the page.
                    <div
                      className="flex flex-col gap-1 p-1"
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      {secondaryActions}
                    </div>
                  ) : null}
                  {secondaryActions && (hasMoreDesktop || pager) ? <DropdownMenuSeparator /> : null}
                  {moreActions?.map((action) =>
                    action.href ? (
                      <DropdownMenuItem
                        key={action.label}
                        asChild
                        variant={action.destructive ? "destructive" : "default"}
                      >
                        <Link href={action.href}>{action.label}</Link>
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        key={action.label}
                        onSelect={action.onSelect}
                        variant={action.destructive ? "destructive" : "default"}
                      >
                        {action.label}
                      </DropdownMenuItem>
                    )
                  )}
                  {pager?.prevHref || pager?.nextHref ? (
                    <>
                      {hasMoreDesktop ? <DropdownMenuSeparator /> : null}
                      {pager.prevHref ? (
                        <DropdownMenuItem asChild>
                          <Link href={pager.prevHref}>Mục trước</Link>
                        </DropdownMenuItem>
                      ) : null}
                      {pager.nextHref ? (
                        <DropdownMenuItem asChild>
                          <Link href={pager.nextHref}>Mục tiếp theo</Link>
                        </DropdownMenuItem>
                      ) : null}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}

          {primaryAction}
        </div>
      </div>
    </header>
  );
}
