import React from "react";
import { SiteDeletedContentView } from "@/features/site/SiteDeletedContentView";

/**
 * Storefront-scoped 404 rendered inside SiteShell's `<main>` (avoids nesting root NotFoundView's
 * `<header>` and `<main>` when a storefront page calls `notFound()`).
 */
export default function SiteNotFound() {
  return <SiteDeletedContentView kind="generic" />;
}
