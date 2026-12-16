"use client";

import React from "react";
import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface CollageTile {
  src: string;
  aspect: string;
  position: string;
}

interface CollageColumn {
  id: string;
  reverse?: boolean;
  tiles: readonly CollageTile[];
}

export const AUTH_COLLAGE_COLUMNS: readonly CollageColumn[] = [
  {
    id: "col-left",
    tiles: [
      {
        src: "/models/model-ao-thun-trang.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
      {
        src: "/banners/vietnam-workshop.jpg",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
      {
        src: "/models/model-polo-xanh-da.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
      {
        src: "/atmosphere/cotton-twill-slate.jpg",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
    ],
  },
  {
    id: "col-center",
    reverse: true,
    tiles: [
      {
        src: "/banners/campaign-everyday.jpg",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
      {
        src: "/models/model-ao-khoac-gio.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
      {
        src: "/atmosphere/cotton-boll-harvest.jpg",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
      {
        src: "/models/model-short-linen-xam.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
    ],
  },
  {
    id: "col-right",
    tiles: [
      {
        src: "/models/model-polo-det-kim-den.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
      {
        src: "/banners/campaign-green-fiber.jpg",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
      {
        src: "/models/model-ao-thun-xam-da.jpg",
        aspect: "aspect-[3/4]",
        position: "object-top",
      },
      {
        src: "/atmosphere/cotton-jersey-drape.webp",
        aspect: "aspect-[4/3]",
        position: "object-center",
      },
    ],
  },
];

export interface PublicAuthCollageProps {
  roleLabel: string;
  roleTone: "seller" | "buyer";
  caption: string;
}

function CollageTrack({
  tiles,
  duplicate = false,
}: {
  tiles: readonly CollageTile[];
  duplicate?: boolean;
}) {
  return (
    <div
      className={cn("flex flex-col gap-3 pb-3", duplicate && "motion-reduce:hidden")}
      aria-hidden={duplicate ? true : undefined}
      inert={duplicate ? true : undefined}
    >
      {tiles.map((tile) => (
        <div
          key={duplicate ? `dup-${tile.src}` : tile.src}
          className={cn(
            "relative w-full shrink-0 overflow-hidden rounded-xl border border-border bg-card shadow-card",
            tile.aspect
          )}
        >
          <Image
            src={tile.src}
            alt=""
            fill
            loading="lazy"
            sizes="(min-width: 1024px) 18vw, 1px"
            className={cn("object-cover", tile.position)}
          />
        </div>
      ))}
    </div>
  );
}

export function PublicAuthCollage({ roleLabel, roleTone, caption }: PublicAuthCollageProps) {
  return (
    <div className="hidden p-3 lg:block">
      <div className="nm-marquee-pause relative flex h-full min-h-120 w-full flex-col justify-end overflow-hidden rounded-xl border border-border bg-muted">
        <div
          className="pointer-events-none absolute -inset-12 grid -rotate-6 grid-cols-3 gap-3"
          aria-hidden="true"
        >
          {AUTH_COLLAGE_COLUMNS.map((col) => (
            <div key={col.id} className="min-w-0 overflow-hidden">
              <div
                className={cn(
                  "flex flex-col nm-marquee-y motion-reduce:animate-none",
                  col.reverse && "nm-marquee-reverse"
                )}
              >
                <CollageTrack tiles={col.tiles} />
                <CollageTrack tiles={col.tiles} duplicate />
              </div>
            </div>
          ))}
        </div>

        <div className="relative z-10 m-4 rounded-xl border border-border bg-card/95 p-5 shadow-overlay">
          <div className="mb-2.5 flex items-center gap-2">
            <Badge variant={roleTone === "seller" ? "info" : "neutral"}>{roleLabel}</Badge>
          </div>
          <p className="border-l-2 border-brand pl-4 text-sm leading-relaxed font-medium text-foreground">
            {caption}
          </p>
        </div>
      </div>
    </div>
  );
}
