import React from "react";
import Link from "next/link";
import { FileQuestion, PackageSearch, PackageX } from "lucide-react";
import { EmptyState } from "@/components/app/EmptyState";
import { Button } from "@/components/ui/button";
import { SITE_PX } from "@/features/site/shell/siteStyleVars";
import { cn } from "@/lib/utils";
import { resolveDeletedTargetState, type DeletedTargetKind } from "./deletedTargetCopy";

const ICONS = {
  order: PackageSearch,
  product: PackageX,
  generic: FileQuestion,
} as const;

/**
 * Storefront-scoped 404 / deleted-content view rendered inside SiteShell's `<main>`.
 * Preserves HTTP 404 via segment `not-found.tsx` boundaries while showing clear buyer copy
 * when a notification or bookmark points to an order, product, or page that no longer exists.
 */
export function SiteDeletedContentView({ kind }: { kind: DeletedTargetKind }) {
  const copy = resolveDeletedTargetState(kind);
  const Icon = ICONS[kind];

  return (
    <section
      className={cn("w-full py-[clamp(48px,7vw,96px)]", SITE_PX)}
      aria-labelledby="site-not-found-title"
    >
      <div className="mx-auto max-w-[600px]">
        <h1
          id="site-not-found-title"
          className="mb-4 text-center text-2xl font-semibold tracking-tight text-foreground"
        >
          {copy.heading}
        </h1>
        <EmptyState
          icon={Icon}
          title={copy.title}
          description={copy.description}
          className="border border-border shadow-none"
          action={
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button asChild size="lg" className="min-h-11 shadow-none">
                <Link href={copy.primaryAction.href}>{copy.primaryAction.label}</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className="min-h-11 shadow-none">
                <Link href={copy.secondaryAction.href}>{copy.secondaryAction.label}</Link>
              </Button>
            </div>
          }
        />
      </div>
    </section>
  );
}
