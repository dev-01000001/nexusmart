"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { SitePreviewFrame } from "./SitePreviewFrame";
import { deviceInHand, SiteHome, type SiteHomeProps } from "./SiteThumbnail";

function arrive(delay: number, from: Record<`--${string}`, string | number> = {}) {
  return { "--delay": `${delay}ms`, "--from-y": "0.75rem", ...from } as React.CSSProperties;
}

/** The website that was just saved puts itself together, piece by piece. */
export function SiteCreatedDialog({ onClose, ...site }: SiteHomeProps & { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const [device] = useState(deviceInHand);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-11/12 flex-col gap-0 overflow-x-hidden overflow-y-auto p-0 text-center sm:max-w-2xl"
        onCloseAutoFocus={() => {
          if (!open) onClose();
        }}
      >
        {/* In a low window the website gives way to the text and the button. */}
        <div className="relative flex min-h-0 flex-col bg-muted/60 px-6 pt-6 pb-12">
          <div inert className="min-h-0 overflow-hidden">
            <SitePreviewFrame
              device={device}
              title={`Trang chủ của ${site.shopName}`}
              viewportHeight={360}
            >
              <div className="nm-site-build">
                <SiteHome {...site} />
              </div>
            </SitePreviewFrame>
          </div>
          <div className="absolute inset-x-0 -bottom-7 flex justify-center">
            <span
              className="nm-arrive flex size-14 items-center justify-center rounded-full bg-brand text-brand-foreground"
              style={arrive(600, {
                "--from-y": "0px",
                "--from-scale": 0.4,
                "--spring": "var(--ui-spring-bouncy)",
              })}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-7 fill-none stroke-current"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path
                  className="nm-tick"
                  d="m5 12.5 4.5 4.5L19 7.5"
                  pathLength={1}
                  style={{ "--delay": "780ms" } as React.CSSProperties}
                />
              </svg>
            </span>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center px-6 pt-12 pb-6">
          <DialogTitle
            className="nm-arrive w-full text-xl leading-7 wrap-anywhere text-foreground"
            style={arrive(660)}
          >
            Đã tạo bản nháp website cho {site.shopName}
          </DialogTitle>
          <DialogDescription className="nm-arrive mt-2 max-w-md" style={arrive(720)}>
            Đã gửi hồ sơ đăng ký cửa hàng. Sau khi được duyệt, cửa hàng có thể chỉnh sửa và xuất bản
            website.
          </DialogDescription>
          <DialogClose asChild>
            <Button
              type="button"
              className="nm-arrive mt-5 h-10 w-full sm:w-40"
              style={arrive(780)}
            >
              Đóng
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
