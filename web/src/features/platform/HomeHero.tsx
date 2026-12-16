import React from "react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { HomeHeroVideo } from "./HomeHeroVideo";
import {
  HOME_HERO_H1,
  HOME_PILL_OUTLINE_DARK,
  HOME_PILL_PRIMARY_DARK,
  PLATFORM_CONTAINER,
} from "./platformStyles";

export function HomeHero() {
  return (
    <section
      data-home-hero=""
      className="relative z-0 -mt-16 flex min-h-svh flex-col justify-end overflow-hidden bg-foreground text-background"
      aria-labelledby="platform-hero-heading"
    >
      <Image
        src="/atmosphere/jacquard-loom-poster.jpg"
        alt=""
        fill
        priority
        sizes="100vw"
        className="pointer-events-none object-cover object-center"
        aria-hidden="true"
      />

      <HomeHeroVideo />

      <div className={`${PLATFORM_CONTAINER} relative z-10 pt-40 pb-24 md:pt-48 md:pb-24`}>
        <div className="flex max-w-4xl flex-col items-start gap-6">
          <h1 id="platform-hero-heading" className={`${HOME_HERO_H1} lines`}>
            <span className="line">
              <span data-line="" style={{ ["--i" as string]: 0 }}>
                Cửa hàng{" "}
              </span>
            </span>
            <span className="line">
              <span data-line="" style={{ ["--i" as string]: 1 }}>
                mang tên bạn
              </span>
            </span>
          </h1>

          <p
            className="max-w-xl text-lg leading-relaxed text-background md:text-xl"
            data-rise=""
            style={{ ["--i" as string]: 2 }}
          >
            Khởi tạo website cửa hàng mang tên thương hiệu. Giao diện tùy biến, tích hợp COD và
            VietQR.
          </p>

          <div
            className="flex w-full flex-col gap-3 pt-2 sm:w-auto sm:flex-row sm:items-center"
            data-rise=""
            style={{ ["--i" as string]: 3 }}
          >
            <Button size="lg" className={HOME_PILL_PRIMARY_DARK} asChild>
              <Link href="/register?role=seller">Mở cửa hàng</Link>
            </Button>
            <Button variant="outline" size="lg" className={HOME_PILL_OUTLINE_DARK} asChild>
              <a href="#shop-directory">Xem các cửa hàng</a>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
