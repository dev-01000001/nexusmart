import React from "react";
import { SiteNavigationPending } from "@/features/site/SiteNavigationPending";

export default function SiteTemplate({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteNavigationPending />
      <div className="animate-in fade-in duration-200">{children}</div>
    </>
  );
}
