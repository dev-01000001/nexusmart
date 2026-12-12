// Pure copy and state-guard helpers for buyer "Đã nhận được hàng" confirmation dialog (UC-B17).
// Safe for client components and `node --test` (type stripping).

export const CONFIRM_RECEIVED_DIALOG_COPY = {
  triggerLabel: "Đã nhận được hàng",
  title: "Xác nhận đã nhận được hàng?",
  description:
    "Đơn hàng sẽ chuyển sang Hoàn tất và tiền được chuyển cho cửa hàng. Sau khi xác nhận, bạn không thể yêu cầu trả hàng/hoàn tiền cho đơn này. Nếu sản phẩm có vấn đề, hãy chọn Yêu cầu trả hàng/hoàn tiền.",
  cancelLabel: "Quay lại",
  confirmLabel: "Xác nhận đã nhận hàng",
  submittingLabel: "Đang xác nhận...",
} as const;

export function canOpenConfirmReceivedDialog(
  order: { canConfirmReceived?: boolean } | null | undefined,
  confirming: boolean
): boolean {
  return Boolean(order?.canConfirmReceived) && !confirming;
}

export function canCloseConfirmReceivedDialog(confirming: boolean): boolean {
  return !confirming;
}
