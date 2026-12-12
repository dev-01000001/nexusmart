import * as React from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ErrorStateHeadingLevel = "h1" | "h2" | "h3";

export interface ErrorStateProps {
  title?: string;
  description: string;
  onRetry?: () => void;
  retryHref?: string;
  headingAs?: ErrorStateHeadingLevel;
  className?: string;
}

export function ErrorState({
  title = "Không thể tải dữ liệu",
  description,
  onRetry,
  retryHref,
  headingAs = "h3",
  className,
}: ErrorStateProps) {
  const Heading = headingAs;

  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-xl bg-card px-6 py-10 text-center shadow-card",
        className
      )}
    >
      <div className="mb-3 flex size-10 items-center justify-center rounded-full bg-badge-critical-bg text-badge-critical-ink">
        <AlertCircle className="size-5" aria-hidden="true" />
      </div>
      <Heading className="text-sm font-semibold text-foreground">{title}</Heading>
      <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{description}</p>
      {onRetry ? (
        <div className="mt-4">
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Thử lại
          </Button>
        </div>
      ) : retryHref ? (
        <div className="mt-4">
          <Button variant="outline" size="sm" asChild>
            <Link href={retryHref}>Thử lại</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
