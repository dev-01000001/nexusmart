import React from "react";
import { ArrowUpRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { DirectoryResult } from "./directory.server";
import { homeDirectoryPageHref } from "./directoryHref";
import type { DirectorySite } from "./directoryModel";
import { PLATFORM_CONTAINER, PLATFORM_SECTION_H2 } from "./platformStyles";
import {
  SiteDirectoryCard,
  SiteDirectoryEmpty,
  SiteDirectoryErrorBlock,
  SiteDirectoryOutOfRange,
  SiteDirectoryPagination,
} from "./SiteDirectoryShared";

export interface SiteDirectorySectionProps {
  directory: DirectoryResult;
}

function RealSiteShowcase({ doors, extra }: { doors: DirectorySite[]; extra: DirectorySite[] }) {
  return (
    <>
      <div
        className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
        data-total={doors.length}
        data-reveal="rows"
      >
        {doors.map((site, idx) => (
          <SiteDirectoryCard key={site.siteId} site={site} fallbackIndex={idx} />
        ))}
      </div>

      {extra.length > 0 && (
        <ul className="flex flex-col gap-3" data-reveal="rows">
          {extra.map((site) => (
            <li key={site.siteId}>
              <a href={site.origin} className="group block">
                <Card className="flex-col items-start justify-between gap-2 border border-border px-5 py-4 transition-colors hover:border-brand/50 sm:flex-row sm:items-center sm:gap-4">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {site.name}
                    </span>
                    {site.tagline && (
                      <span className="truncate text-xs text-muted-foreground">{site.tagline}</span>
                    )}
                  </div>

                  <div className="inline-flex shrink-0 items-center gap-2">
                    <span className="text-xs text-muted-foreground">{site.host}</span>
                    <ArrowUpRight
                      className="size-4 text-brand transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </Card>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function SiteDirectorySection({ directory }: SiteDirectorySectionProps) {
  const hasRealSites = directory.ok && directory.sites.length > 0;
  const isOutOfRangePage = directory.ok && directory.total > 0 && directory.sites.length === 0;
  const doors = hasRealSites ? directory.sites.slice(0, 6) : [];
  const extra = hasRealSites ? directory.sites.slice(6) : [];

  return (
    <section
      id="shop-directory"
      className="w-full scroll-mt-20 border-t border-border bg-muted py-12 text-foreground md:py-16 lg:py-20"
      aria-labelledby="platform-directory-heading"
    >
      <span id="danh-ba-gian-hang" aria-hidden="true" className="sr-only" />
      <div className={`${PLATFORM_CONTAINER} flex flex-col gap-8`}>
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <h2
            id="platform-directory-heading"
            className={`${PLATFORM_SECTION_H2} max-w-3xl`}
            data-reveal=""
          >
            <span className="text-foreground">Kinh doanh trên tên miền riêng.</span>{" "}
            <span className="text-muted-foreground">
              Giao diện riêng. Tập khách hàng riêng. Giỏ hàng và thanh toán ngay trên website.
            </span>
          </h2>

          {directory.ok && directory.total > 0 && (
            <p className="text-sm font-medium whitespace-nowrap text-muted-foreground tabular-nums">
              {directory.total} cửa hàng
            </p>
          )}
        </div>

        {!directory.ok ? (
          <SiteDirectoryErrorBlock />
        ) : isOutOfRangePage ? (
          <SiteDirectoryOutOfRange firstPageHref={homeDirectoryPageHref(1)} />
        ) : !hasRealSites ? (
          <SiteDirectoryEmpty />
        ) : (
          <div className="flex flex-col gap-6">
            <RealSiteShowcase doors={doors} extra={extra} />
            <SiteDirectoryPagination
              page={directory.page}
              totalPages={directory.totalPages}
              pageHref={homeDirectoryPageHref}
            />
          </div>
        )}
      </div>
    </section>
  );
}
