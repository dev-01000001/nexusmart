"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import { ArrowRight, Globe, Store } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { RegisterForm } from "@/features/account/AuthForms";
import { PublicAuthCollage } from "../PublicAuthCollage";
import { resolveAfterRegisterHref, suggestSubdomain } from "../subdomain";

export type AuthRoleStage = "seller" | "buyer";

export interface PlatformAuthFrameProps {
  mode: "login" | "register" | "recovery";
  title: string;
  subtitle?: string;
  initialRole?: AuthRoleStage;
  suggestedShopName?: string;
  rootDomain?: string;
  showRoleSwitch?: boolean;
  onRoleChange?: (role: AuthRoleStage) => void;
  children: React.ReactNode;
}

const ROLE_STAGE = {
  seller: {
    label: "Người bán",
    caption:
      "Cửa hàng mang tên bạn, tồn kho đồng bộ theo từng SKU, thanh toán COD và VietQR minh bạch.",
    loginSubtitle: "Vào Kênh Người Bán hoặc Trang quản trị trên nền tảng NexusMart.",
    registerSubtitle:
      "Khởi tạo website cửa hàng trên tên miền riêng để bán hàng trực tiếp tới khách hàng.",
  },
  buyer: {
    label: "Khách hàng",
    caption: "Mỗi cửa hàng giữ giỏ hàng và đơn hàng riêng theo từng thương hiệu bạn chọn mua.",
    loginSubtitle:
      "Khách hàng chọn thương hiệu trong danh sách cửa hàng để mua sắm và theo dõi đơn hàng.",
    registerSubtitle:
      "Tạo tài khoản NexusMart để theo dõi đơn hàng tại các cửa hàng bạn yêu thích.",
  },
} as const;

export function PlatformAuthFrame({
  mode,
  title,
  subtitle,
  initialRole = "seller",
  suggestedShopName = "",
  rootDomain = "",
  showRoleSwitch = mode !== "recovery",
  onRoleChange,
  children,
}: PlatformAuthFrameProps) {
  const [role, setRole] = useState<AuthRoleStage>(initialRole);

  const handleSelectRole = (nextRole: AuthRoleStage) => {
    setRole(nextRole);
    onRoleChange?.(nextRole);
  };

  const stage = ROLE_STAGE[role];
  const suggestedSlug = suggestedShopName ? suggestSubdomain(suggestedShopName) : "";
  const displayTitle =
    mode === "register" && showRoleSwitch
      ? role === "seller"
        ? "Mở cửa hàng"
        : "Tạo tài khoản"
      : title;
  const resolvedSubtitle =
    subtitle ??
    (mode === "login"
      ? stage.loginSubtitle
      : mode === "register"
        ? stage.registerSubtitle
        : undefined);

  return (
    <div className="flex w-full flex-1 items-center bg-muted py-8 text-foreground md:py-12">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-6 lg:px-8">
        <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-card lg:grid-cols-2">
          {/* Left column: Form card (always first on mobile) */}
          <div className="flex flex-col justify-between p-6 sm:p-8 lg:p-10">
            <div className="mx-auto w-full max-w-md">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground md:text-3xl">
                {displayTitle}
              </h1>

              {resolvedSubtitle ? (
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {resolvedSubtitle}
                </p>
              ) : null}

              {suggestedShopName && role === "seller" ? (
                <div
                  className="mt-4 rounded-xl border border-brand/30 bg-badge-info-bg/60 p-4 text-foreground"
                  role="status"
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-card text-brand shadow-card">
                      <Store className="size-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs font-medium text-badge-info-ink">Tên cửa hàng gợi ý</p>
                      <p className="truncate text-base font-semibold text-foreground">
                        {suggestedShopName}
                      </p>
                      {suggestedSlug && rootDomain ? (
                        <p className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground">
                          <Globe className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
                          <span className="truncate">
                            {suggestedSlug}.{rootDomain}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="mt-6 space-y-6">
                {showRoleSwitch ? (
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-muted-foreground">
                      {mode === "register"
                        ? "Bạn đăng ký với vai trò"
                        : "Bạn đăng nhập với vai trò"}
                    </span>
                    <ToggleGroup
                      type="single"
                      spacing={1}
                      value={role}
                      onValueChange={(value) => {
                        if (value === "seller" || value === "buyer") {
                          handleSelectRole(value);
                        }
                      }}
                      aria-label="Chọn vai trò"
                      className="grid w-full grid-cols-2 gap-1 rounded-md bg-secondary p-1"
                    >
                      <ToggleGroupItem
                        value="seller"
                        className="h-10 w-full rounded-md border-0 bg-transparent text-sm font-medium text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-card"
                      >
                        {ROLE_STAGE.seller.label}
                      </ToggleGroupItem>
                      <ToggleGroupItem
                        value="buyer"
                        className="h-10 w-full rounded-md border-0 bg-transparent text-sm font-medium text-muted-foreground shadow-none transition-colors hover:bg-transparent hover:text-foreground data-[state=on]:bg-card data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-card"
                      >
                        {ROLE_STAGE.buyer.label}
                      </ToggleGroupItem>
                    </ToggleGroup>

                    {role === "buyer" ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted px-4 py-3 text-xs text-muted-foreground">
                        <span>Mỗi cửa hàng giữ giỏ hàng và đơn hàng riêng.</span>
                        <Link
                          href="/shops"
                          className="inline-flex min-h-10 items-center gap-1 font-medium text-brand hover:underline"
                        >
                          Xem danh sách cửa hàng
                          <ArrowRight className="size-4" aria-hidden="true" />
                        </Link>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div>{children}</div>
              </div>
            </div>

            <div className="mx-auto mt-8 flex w-full max-w-md flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
              <Link
                href="/shops"
                className="inline-flex min-h-10 items-center transition-colors hover:text-foreground hover:underline"
              >
                Danh sách cửa hàng
              </Link>
              <div className="flex items-center gap-4">
                <Link
                  href="/help"
                  className="inline-flex min-h-10 items-center transition-colors hover:text-foreground hover:underline"
                >
                  Trợ giúp
                </Link>
                <Link
                  href="/about"
                  className="inline-flex min-h-10 items-center transition-colors hover:text-foreground hover:underline"
                >
                  Về NexusMart
                </Link>
              </div>
            </div>
          </div>

          {/* Right column: Tilted 3-column marquee photography stage + role caption (desktop only) */}
          <PublicAuthCollage roleLabel={stage.label} roleTone={role} caption={stage.caption} />
        </div>
      </div>
    </div>
  );
}

export interface PlatformRegisterFrameProps {
  initialRole?: AuthRoleStage;
  suggestedShopName?: string;
  rootDomain?: string;
  initialStep?: "register" | "otp";
}

export function PlatformRegisterFrame({
  initialRole = "seller",
  suggestedShopName = "",
  rootDomain = "",
  initialStep = "register",
}: PlatformRegisterFrameProps) {
  const [selectedRole, setSelectedRole] = useState<AuthRoleStage>(initialRole);
  const [step, setStep] = useState<"register" | "otp">(initialStep);

  const handleStepChange = useCallback((nextStep: "register" | "otp") => {
    setStep(nextStep);
  }, []);

  const afterRegisterHref = resolveAfterRegisterHref(selectedRole, suggestedShopName);

  return (
    <PlatformAuthFrame
      mode="register"
      title={
        step === "otp"
          ? "Xác thực email"
          : selectedRole === "seller"
            ? "Mở cửa hàng"
            : "Tạo tài khoản"
      }
      subtitle={step === "otp" ? "Nhập mã xác thực 6 chữ số đã gửi tới email của bạn." : undefined}
      initialRole={initialRole}
      suggestedShopName={suggestedShopName}
      rootDomain={rootDomain}
      showRoleSwitch={step === "register"}
      onRoleChange={setSelectedRole}
    >
      <RegisterForm
        variant="platform"
        buyerHref="/"
        loginHref="/login"
        afterRegisterHref={afterRegisterHref}
        onStepChange={handleStepChange}
      />
    </PlatformAuthFrame>
  );
}
