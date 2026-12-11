"use client";

import * as React from "react";
import Link from "next/link";
import { UiScope } from "@/components/ui/ui-scope";
import { cn } from "@/lib/utils";

export interface AuthSplitProps {
  variant: "standalone" | "embedded";
  brand: {
    name: string;
    href: string;
    logo?: React.ReactNode;
  };
  title: string;
  subtitle?: React.ReactNode;
  aside?: {
    imageSrc: string;
    caption: string;
  };
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function AuthSplit({
  variant,
  brand,
  title,
  subtitle,
  aside,
  footer,
  children,
  className,
}: AuthSplitProps) {
  const cardContent = (
    <div
      className={cn(
        "mx-auto grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-card",
        aside ? "lg:grid-cols-2" : "",
        className
      )}
    >
      <div className="flex flex-col justify-between p-6 sm:p-8 lg:p-10">
        <div>
          <Link
            href={brand.href}
            className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-foreground"
          >
            {brand.logo ? <span className="shrink-0">{brand.logo}</span> : null}
            <span className="truncate">{brand.name}</span>
          </Link>

          <div className="mx-auto mt-8 w-full max-w-md lg:mt-10">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
            {subtitle ? (
              <div className="mt-1.5 text-sm text-muted-foreground">{subtitle}</div>
            ) : null}

            <div className="mt-6">{children}</div>
          </div>
        </div>

        {footer ? (
          <div className="mx-auto mt-8 w-full max-w-md border-t border-border pt-4 text-xs text-muted-foreground">
            {footer}
          </div>
        ) : null}
      </div>

      {aside ? (
        <div className="hidden p-3 lg:block">
          <div className="relative flex h-full min-h-96 w-full flex-col justify-end overflow-hidden rounded-xl border border-border bg-muted">
            <img
              src={aside.imageSrc}
              alt=""
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="relative z-10 m-4 rounded-xl border border-border bg-card/95 p-4 text-card-foreground shadow-card">
              <p className="text-sm font-medium text-foreground">{aside.caption}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );

  if (variant === "standalone") {
    return (
      <UiScope className="flex min-h-svh w-full items-center justify-center bg-muted px-4 py-8 text-sm text-foreground md:px-6 lg:px-8">
        {cardContent}
      </UiScope>
    );
  }

  return cardContent;
}
