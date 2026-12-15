import type { Metadata } from "next";
import React from "react";
import { directoryContext, loadSiteDirectory } from "@/features/platform/directory.server";
import { PlatformHome } from "@/features/platform/PlatformHome";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    absolute: "NexusMart: cửa hàng mang tên bạn",
  },
};

export default async function HomePage() {
  const ctx = await directoryContext();
  const directory = await loadSiteDirectory(1, undefined, ctx);

  return <PlatformHome directory={directory} rootDomain={ctx.rootDomain} />;
}
