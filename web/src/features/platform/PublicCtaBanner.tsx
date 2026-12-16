import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PLATFORM_CONTAINER, PLATFORM_LEAD, PLATFORM_SECTION_H2 } from "./platformStyles";

export interface PublicCtaAction {
  label: string;
  href: string;
  variant?: "default" | "outline" | "secondary";
}

export interface PublicCtaBannerProps {
  headingId: string;
  sectionLabel?: string;
  heading: string;
  description?: string;
  imageSrc: string;
  imageAlt: string;
  surface?: "background" | "muted";
  actions: readonly PublicCtaAction[];
}

export function PublicCtaBanner({
  headingId,
  sectionLabel,
  heading,
  description,
  imageSrc,
  imageAlt,
  surface = "muted",
  actions,
}: PublicCtaBannerProps) {
  return (
    <section
      className={`border-t border-border ${surface === "background" ? "bg-background" : "bg-muted"} py-12 md:py-16 lg:py-20`}
      aria-labelledby={headingId}
      aria-label={sectionLabel}
    >
      <div className={PLATFORM_CONTAINER}>
        <div
          className="relative overflow-hidden rounded-xl border border-border bg-card shadow-card"
          data-reveal="scale"
        >
          <Image
            src={imageSrc}
            alt={imageAlt}
            fill
            loading="lazy"
            sizes="(max-width: 1280px) calc(100vw - 2rem), 1216px"
            className="object-cover object-center"
          />

          <div className="relative z-10 flex min-h-80 items-end p-4 pt-40 sm:p-6 sm:pt-48 lg:min-h-96 lg:items-center lg:p-10">
            <div className="flex w-full flex-col items-start gap-5 rounded-xl border border-border bg-card/95 p-6 shadow-overlay sm:p-8 lg:max-w-xl">
              <div className="flex flex-col gap-3">
                <h2 id={headingId} className={`${PLATFORM_SECTION_H2} max-w-lg`}>
                  {heading}
                </h2>
                {description ? (
                  <p className={`${PLATFORM_LEAD} max-w-prose text-sm md:text-base`}>
                    {description}
                  </p>
                ) : null}
              </div>

              <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                {actions.map((action) => (
                  <Button
                    key={`${action.href}-${action.label}`}
                    variant={action.variant ?? "default"}
                    size="lg"
                    asChild
                  >
                    <Link href={action.href}>{action.label}</Link>
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
