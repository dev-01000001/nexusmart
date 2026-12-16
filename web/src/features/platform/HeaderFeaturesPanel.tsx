"use client";

import React from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight,
  Banknote,
  Bot,
  ClipboardList,
  Eye,
  Globe,
  LayoutTemplate,
  MessageSquare,
  Package,
  QrCode,
  Sparkles,
  Tag,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { NavigationMenuLink } from "@/components/ui/navigation-menu";
import { cn } from "@/lib/utils";
import {
  HEADER_FEATURE_GROUPS,
  HEADER_FEATURE_SPOTLIGHT,
  type HeaderFeatureIconKey,
} from "./headerNav";
import { HOME_DARK_FOCUS, PLATFORM_CONTAINER } from "./platformStyles";

export const HEADER_FEATURE_ICONS: Record<HeaderFeatureIconKey, LucideIcon> = {
  templates: LayoutTemplate,
  domain: Globe,
  preview: Eye,
  sku: Package,
  promotion: Tag,
  assistant: Bot,
  cod: Banknote,
  vietqr: QrCode,
  shipping: Truck,
  orders: ClipboardList,
  "ai-reports": Sparkles,
  messages: MessageSquare,
};

export interface HeaderFeaturesPanelProps {
  dark: boolean;
  onNavigate: () => void;
}

export function HeaderFeaturesPanel({ dark, onNavigate }: HeaderFeaturesPanelProps) {
  return (
    <div className={`${PLATFORM_CONTAINER} max-h-[calc(100svh-5rem)] overflow-y-auto py-8`}>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-7 lg:col-span-9 xl:grid-cols-4">
          {HEADER_FEATURE_GROUPS.map((group) => (
            <div key={group.id} className="flex min-w-0 flex-col">
              <p
                className={cn(
                  "border-b pb-2 text-xs font-semibold",
                  dark ? "border-background/15 text-topbar-foreground" : "border-border text-brand"
                )}
              >
                {group.title}
              </p>

              <ul className="mt-3 flex flex-col gap-1">
                {group.items.map((item) => {
                  const Icon = HEADER_FEATURE_ICONS[item.icon];
                  return (
                    <li key={item.id}>
                      <NavigationMenuLink asChild>
                        <Link
                          href={item.href}
                          onClick={onNavigate}
                          className={cn(
                            "group/item -mx-2 flex min-h-10 flex-row items-start gap-2.5 rounded-md p-2 transition-colors",
                            dark
                              ? `text-background hover:bg-background/10 hover:text-background focus:bg-background/10 focus:text-background ${HOME_DARK_FOCUS}`
                              : "text-foreground hover:bg-accent hover:text-foreground focus:bg-accent focus:text-foreground"
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md border",
                              dark
                                ? "border-background/15 bg-background/10 text-topbar-foreground"
                                : "border-border bg-muted text-brand"
                            )}
                            aria-hidden="true"
                          >
                            <Icon className="size-4 text-current" />
                          </span>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="text-sm leading-snug font-medium">{item.title}</span>
                            <span
                              className={cn(
                                "text-xs leading-relaxed",
                                dark ? "text-background/70" : "text-muted-foreground"
                              )}
                            >
                              {item.description}
                            </span>
                          </span>
                        </Link>
                      </NavigationMenuLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>

        <div
          className={cn(
            "min-w-0 lg:col-span-3 lg:border-l lg:pl-7",
            dark ? "lg:border-background/15" : "lg:border-border"
          )}
        >
          <NavigationMenuLink asChild>
            <Link
              href={HEADER_FEATURE_SPOTLIGHT.href}
              onClick={onNavigate}
              className={cn(
                "group/card flex h-full flex-col gap-3 rounded-xl border p-3 transition-colors",
                dark
                  ? `border-background/15 bg-background/10 text-background hover:border-background/30 hover:bg-background/15 focus:bg-background/15 focus:text-background ${HOME_DARK_FOCUS}`
                  : "border-border bg-muted/60 text-foreground hover:border-brand/40 hover:bg-accent focus:bg-accent focus:text-foreground"
              )}
            >
              <div
                className={cn(
                  "relative aspect-[16/10] w-full overflow-hidden rounded-xl",
                  dark ? "bg-background/10" : "bg-muted"
                )}
              >
                <Image
                  src={HEADER_FEATURE_SPOTLIGHT.imageSrc}
                  alt={HEADER_FEATURE_SPOTLIGHT.imageAlt}
                  fill
                  loading="lazy"
                  sizes="(min-width: 1280px) 260px, (min-width: 1024px) 220px, 100vw"
                  className="object-cover transition-transform duration-300 group-hover/card:scale-105 motion-reduce:transition-none"
                />
              </div>

              <div className="flex flex-1 flex-col gap-1 px-1">
                <span className="text-sm font-semibold">{HEADER_FEATURE_SPOTLIGHT.title}</span>
                <span
                  className={cn(
                    "text-xs leading-relaxed",
                    dark ? "text-background/75" : "text-muted-foreground"
                  )}
                >
                  {HEADER_FEATURE_SPOTLIGHT.description}
                </span>
                <span
                  className={cn(
                    "mt-auto inline-flex items-center gap-1 pt-2 text-xs font-semibold",
                    dark ? "text-background" : "text-brand"
                  )}
                >
                  {HEADER_FEATURE_SPOTLIGHT.ctaLabel}
                  <ArrowUpRight
                    className="size-3.5 text-current transition-transform group-hover/card:translate-x-0.5 group-hover/card:-translate-y-0.5 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </Link>
          </NavigationMenuLink>
        </div>
      </div>
    </div>
  );
}
