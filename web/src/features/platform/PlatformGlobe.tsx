"use client";

import { useEffect, useRef, useState } from "react";
import { Truck, Wallet } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { GlobeController, LandDot } from "./globeRenderer";

const LAND_DOTS_URL = "/globe/land-dots.json";

export function PlatformGlobe({ className }: { className?: string }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasReady, setCanvasReady] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;

    let disposed = false;
    let bootStarted = false;
    let isIntersecting = false;
    let controller: GlobeController | null = null;
    const abortController = new AbortController();

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const handleMotionChange = (event: MediaQueryListEvent) => {
      controller?.setReducedMotion(event.matches);
    };
    motionQuery?.addEventListener("change", handleMotionChange);

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            controller?.resize();
          })
        : null;
    resizeObserver?.observe(root);

    async function startGlobe() {
      if (bootStarted || disposed) return;
      bootStarted = true;
      try {
        const [{ createGlobeRenderer }, response] = await Promise.all([
          import("./globeRenderer"),
          fetch(LAND_DOTS_URL, { signal: abortController.signal }),
        ]);
        if (!response.ok || disposed || !canvas) return;
        const landDots = (await response.json()) as LandDot[];
        if (disposed || !Array.isArray(landDots) || landDots.length === 0) return;

        controller = createGlobeRenderer({
          canvas,
          landDots,
          reducedMotion: motionQuery?.matches ?? false,
          onFirstRender: () => {
            if (!disposed) setCanvasReady(true);
          },
        });
        controller.setVisible(isIntersecting);
      } catch {
        // Keep the static placeholder visible if fetch is aborted or unavailable.
      }
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          isIntersecting = entry.isIntersecting;
          if (entry.isIntersecting) {
            void startGlobe();
          }
          controller?.setVisible(isIntersecting);
        },
        { rootMargin: "200px 0px" }
      );
      intersectionObserver.observe(root);
    } else {
      isIntersecting = true;
      void startGlobe();
    }

    return () => {
      disposed = true;
      abortController.abort();
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      motionQuery?.removeEventListener("change", handleMotionChange);
      controller?.destroy();
    };
  }, []);

  return (
    <Card className={cn("gap-4 overflow-hidden border border-border p-4 sm:p-5", className)}>
      <div
        ref={rootRef}
        className="relative isolate aspect-square w-full overflow-hidden rounded-xl bg-topbar md:aspect-[760/720]"
      >
        <div
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-300 motion-reduce:transition-none",
            canvasReady && "opacity-0"
          )}
          aria-hidden="true"
        >
          <div className="size-3/4 rounded-full border border-topbar-input bg-topbar-input/40" />
        </div>
        <canvas
          ref={canvasRef}
          className={cn(
            "absolute inset-0 block size-full touch-pan-y transition-opacity duration-300 motion-reduce:transition-none",
            canvasReady
              ? "pointer-events-auto cursor-grab opacity-100"
              : "pointer-events-none opacity-0"
          )}
          aria-hidden="true"
        />
      </div>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <li className="flex items-start gap-3 rounded-xl border border-border bg-muted p-3">
          <span className="mt-0.5 inline-flex shrink-0 text-brand" aria-hidden="true">
            <Truck className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-semibold tracking-wide text-foreground uppercase">
              34 TỈNH THÀNH
            </span>
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              TÍNH PHÍ VẬN CHUYỂN THEO KHU VỰC
            </span>
          </span>
        </li>
        <li className="flex items-start gap-3 rounded-xl border border-border bg-muted p-3">
          <span className="mt-0.5 inline-flex shrink-0 text-brand" aria-hidden="true">
            <Wallet className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-semibold tracking-wide text-foreground uppercase">
              COD VÀ VIETQR
            </span>
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              TÍCH HỢP SẴN TRÊN MỌI CỬA HÀNG
            </span>
          </span>
        </li>
      </ul>
    </Card>
  );
}
