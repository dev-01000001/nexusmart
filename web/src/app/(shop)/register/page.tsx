import type { Metadata } from "next";
import React from "react";
import { PlatformRegisterFrame } from "@/features/platform/auth/PlatformAuthFrame";
import { directoryContext } from "@/features/platform/directory.server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Đăng ký mở cửa hàng",
  description:
    "Tạo tài khoản trên nền tảng NexusMart để mở cửa hàng, tùy chỉnh giao diện và kinh doanh trên tên miền riêng.",
};

interface PlatformRegisterPageProps {
  searchParams?: Promise<{
    role?: string | string[];
    name?: string | string[];
    ten?: string | string[];
    step?: string | string[];
    email?: string | string[];
  }>;
}

function firstParam(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
}

export default async function PlatformRegisterPage({ searchParams }: PlatformRegisterPageProps) {
  const [params, ctx] = await Promise.all([
    searchParams
      ? searchParams
      : Promise.resolve<{
          role?: string | string[];
          name?: string | string[];
          ten?: string | string[];
          step?: string | string[];
          email?: string | string[];
        }>({}),
    directoryContext(),
  ]);
  const roleParam = firstParam(params.role).toLowerCase();
  const isSellerIntent = roleParam !== "buyer";
  const suggestedShopName = (firstParam(params.name) || firstParam(params.ten)).slice(0, 64);
  const initialStep =
    firstParam(params.step).toLowerCase() === "otp" && Boolean(firstParam(params.email))
      ? "otp"
      : "register";

  return (
    <PlatformRegisterFrame
      initialRole={isSellerIntent ? "seller" : "buyer"}
      suggestedShopName={suggestedShopName}
      rootDomain={ctx.rootDomain}
      initialStep={initialStep}
    />
  );
}
