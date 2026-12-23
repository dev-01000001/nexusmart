"use client";

import React, { memo } from "react";
import type { SiteTemplateConfig } from "./siteEditorTypes";
import { SitePreviewContent } from "./SitePreviewContent";
import { SitePreviewFrame, type DevicePreviewWidth } from "./SitePreviewFrame";

export interface SiteHomeProps {
  shopName: string;
  config: SiteTemplateConfig;
}

/** The home page of a shop with nothing on sale yet. Memoized: slow to draw, in a frame that often moves. */
export const SiteHome = memo(function SiteHome({ shopName, config }: SiteHomeProps) {
  return (
    // The class wins once the frame has its stylesheet, so the page is never seen without one.
    <div className="visible!" style={{ visibility: "hidden" }}>
      {/* Drawn small, a scrollbar is a white stripe along the page. */}
      <style>{"html { scrollbar-width: none; }"}</style>
      <SitePreviewContent
        config={config}
        page="home"
        shop={{ id: "new-shop", name: shopName, description: "", status: "ACTIVE" }}
        products={[]}
        categories={[]}
        vouchers={[]}
        hasFlashSale={false}
        platformOrigin={window.location.origin}
      />
    </div>
  );
});

/** A phone shows the phone layout, because a desktop page is unreadable at that size. */
export function deviceInHand(): DevicePreviewWidth {
  return window.matchMedia("(min-width: 48rem)").matches ? "1440" : "390";
}

/** The home page drawn small. */
export function SiteThumbnail({ height, ...site }: SiteHomeProps & { height: number }) {
  return (
    <div inert>
      <SitePreviewFrame
        device="1440"
        title={`Trang chủ của ${site.shopName}`}
        viewportHeight={height}
      >
        <SiteHome {...site} />
      </SitePreviewFrame>
    </div>
  );
}
