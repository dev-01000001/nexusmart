"use client";

import * as React from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface DiscardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names what is lost, e.g. "Các thay đổi chưa được lưu trong biểu mẫu mã giảm giá sẽ bị mất." */
  description: string;
  onDiscard: () => void;
}

/** Asks before unsaved form changes are thrown away. */
export function DiscardDialog({ open, onOpenChange, description, onDiscard }: DiscardDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Bỏ thay đổi?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Tiếp tục chỉnh sửa</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            Bỏ thay đổi
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
