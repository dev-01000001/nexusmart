import React from "react";
import type { Metadata } from "next";
import { ROOT_NOT_FOUND_METADATA } from "@/lib/server/session";
import { NotFoundView } from "@/features/platform/NotFoundView";

export const metadata: Metadata = ROOT_NOT_FOUND_METADATA;

export default function NotFound() {
  return <NotFoundView />;
}
