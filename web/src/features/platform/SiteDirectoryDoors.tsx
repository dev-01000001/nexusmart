"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HOME_PILL_OUTLINE_DARK_SM } from "./platformStyles";

export interface DirectoryErrorStateProps {
  tone?: "light" | "dark";
}

export function DirectoryErrorState({ tone = "light" }: DirectoryErrorStateProps) {
  const router = useRouter();
  if (tone === "dark") {
    return (
      <div
        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-background/15 bg-background/5 p-6 text-background"
        role="alert"
      >
        <div className="inline-flex items-center gap-3">
          <AlertCircle className="size-5 shrink-0 text-background" aria-hidden="true" />
          <p className="text-sm font-medium text-background">
            Không thể tải danh sách cửa hàng. Vui lòng thử lại.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          className={HOME_PILL_OUTLINE_DARK_SM}
          onClick={() => router.refresh()}
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Thử lại</span>
        </Button>
      </div>
    );
  }

  return (
    <Card className="border border-border" role="alert">
      <CardContent className="flex flex-wrap items-center justify-between gap-4 py-1">
        <div className="inline-flex items-center gap-3">
          <AlertCircle className="size-5 shrink-0 text-destructive" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">
            Không thể tải danh sách cửa hàng. Vui lòng thử lại.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => router.refresh()}>
          <RefreshCw className="size-4" aria-hidden="true" />
          <span>Thử lại</span>
        </Button>
      </CardContent>
    </Card>
  );
}
