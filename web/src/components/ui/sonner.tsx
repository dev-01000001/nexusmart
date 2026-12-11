"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ position = "bottom-right", toastOptions, ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="light"
      position={position}
      className="toaster group"
      containerAriaLabel="Thông báo"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        closeButtonAriaLabel: "Đóng thông báo",
        ...toastOptions,
        classNames: {
          toast:
            "group toast bg-primary text-primary-foreground border border-primary-foreground/10 shadow-overlay rounded-xl px-4 py-3 text-sm",
          title: "text-primary-foreground font-medium",
          description: "text-primary-foreground/80 text-xs",
          actionButton:
            "bg-primary-foreground text-primary font-medium rounded-md px-2.5 py-1 text-xs hover:bg-primary-foreground/90",
          cancelButton:
            "bg-primary-foreground/15 text-primary-foreground font-medium rounded-md px-2.5 py-1 text-xs hover:bg-primary-foreground/25",
          closeButton:
            "bg-primary text-primary-foreground border-primary-foreground/20 hover:bg-primary-foreground/15",
          ...toastOptions?.classNames,
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
