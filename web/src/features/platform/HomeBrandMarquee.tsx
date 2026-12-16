import React from "react";
import type { DirectoryResult } from "./directory.server";
import { filterHomeDirectorySites, type DirectorySite } from "./directoryModel";
import { shouldAnimateMarquee } from "./homeModel";
import { HOME_DARK_FOCUS, PLATFORM_CONTAINER } from "./platformStyles";

export interface HomeBrandMarqueeProps {
  directory: DirectoryResult;
}

function BrandItem({
  site,
  duplicate = false,
  animated = true,
}: {
  site: DirectorySite;
  duplicate?: boolean;
  animated?: boolean;
}) {
  const logo = (
    <span className="size-9 shrink-0 overflow-hidden rounded-full border border-background/20 bg-background/10">
      {site.logoUrl ? (
        <img
          src={site.logoUrl}
          alt=""
          width={36}
          height={36}
          loading="lazy"
          className="size-full object-cover"
          aria-hidden="true"
        />
      ) : (
        <span
          className="flex size-full items-center justify-center text-sm font-medium text-background"
          aria-hidden="true"
        >
          {site.name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );

  const label = <span className="whitespace-nowrap">{site.name}</span>;

  return (
    <li className={animated ? "shrink-0 px-5 motion-reduce:px-0 md:px-7" : "min-w-0 shrink-0"}>
      {duplicate ? (
        <span className="inline-flex min-h-11 items-center gap-3.5 text-lg font-normal text-background/75 md:text-xl">
          {logo}
          {label}
        </span>
      ) : (
        <a
          href={site.origin}
          className={`group inline-flex min-h-11 items-center gap-3.5 rounded-md text-lg font-normal text-background/75 transition-colors hover:text-background md:text-xl ${HOME_DARK_FOCUS}`}
        >
          {logo}
          {label}
        </a>
      )}
    </li>
  );
}

export function HomeBrandMarquee({ directory }: HomeBrandMarqueeProps) {
  const brandStripSites = directory.ok ? filterHomeDirectorySites(directory.sites, 8) : [];

  if (brandStripSites.length === 0) {
    return null;
  }

  const animate = shouldAnimateMarquee(brandStripSites.length);

  return (
    <section
      className="border-t border-background/15 bg-foreground py-10 text-background md:py-12"
      aria-labelledby="platform-active-brands-heading"
    >
      <div className={PLATFORM_CONTAINER}>
        <p id="platform-active-brands-heading" className="text-xs font-medium text-background/70">
          Đang bán trên NexusMart
        </p>
      </div>

      {animate ? (
        <div className="nm-marquee-pause mt-6 w-full overflow-hidden">
          <div className="nm-marquee-x flex w-max items-center motion-reduce:mx-auto motion-reduce:w-full motion-reduce:max-w-7xl motion-reduce:px-4 motion-reduce:md:px-6 motion-reduce:lg:px-8">
            <ul className="flex shrink-0 items-center motion-reduce:flex-wrap motion-reduce:gap-x-10 motion-reduce:gap-y-4">
              {brandStripSites.map((site) => (
                <BrandItem key={site.siteId} site={site} animated />
              ))}
            </ul>
            <ul
              aria-hidden="true"
              inert={true}
              className="flex shrink-0 items-center motion-reduce:hidden"
            >
              {brandStripSites.map((site) => (
                <BrandItem key={`dup-${site.siteId}`} site={site} duplicate animated />
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className={PLATFORM_CONTAINER}>
          <ul className="mt-6 flex flex-wrap items-center gap-x-10 gap-y-4">
            {brandStripSites.map((site) => (
              <BrandItem key={site.siteId} site={site} animated={false} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
