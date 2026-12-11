"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export function DirectoryErrorState() {
  const router = useRouter();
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
