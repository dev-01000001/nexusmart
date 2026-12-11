import React from "react";
import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PlatformFooter } from "./PlatformFooter";
import { PlatformHeader } from "./PlatformHeader";
import { PLATFORM_PUBLIC_VARS, PLATFORM_SHELL_ROOT } from "./platformStyles";

export function NotFoundView() {
  return (
    <div style={PLATFORM_PUBLIC_VARS} className={PLATFORM_SHELL_ROOT}>
      <PlatformHeader />

      <main
        id="main-content"
        tabIndex={-1}
        className="flex w-full min-w-0 flex-1 items-center justify-center bg-muted px-4 py-16 md:px-6 lg:px-8 focus:outline-none"
      >
        <Card className="w-full max-w-md border border-border text-center">
          <CardContent className="flex flex-col items-center gap-4 py-8">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <FileQuestion className="size-5" aria-hidden="true" />
            </div>

            <p
              className="text-4xl font-semibold tracking-tight text-foreground tabular-nums"
              aria-hidden="true"
            >
              404
            </p>

            <h1 className="text-xl font-semibold text-foreground">Trang này không tồn tại</h1>

            <div className="pt-2">
              <Button size="lg" asChild>
                <Link href="/">Về trang chủ</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>

      <PlatformFooter />
    </div>
  );
}
