export type DeletedTargetKind = "order" | "product" | "generic";

export interface DeletedTargetAction {
  label: string;
  href: string;
}

export interface DeletedTargetState {
  heading: string;
  title: string;
  description: string;
  primaryAction: DeletedTargetAction;
  secondaryAction: DeletedTargetAction;
}

export const DELETED_CONTENT_TITLE = "Nội dung này không còn tồn tại";

const DELETED_TARGET_STATES: Record<DeletedTargetKind, DeletedTargetState> = {
  order: {
    heading: "Đơn hàng không khả dụng",
    title: DELETED_CONTENT_TITLE,
    description:
      "Đơn hàng bạn mở có thể đã bị xóa, thay đổi hoặc không thuộc tài khoản hiện tại tại cửa hàng này.",
    primaryAction: { label: "Về danh sách đơn hàng", href: "/orders" },
    secondaryAction: { label: "Về trang chủ", href: "/" },
  },
  product: {
    heading: "Sản phẩm không khả dụng",
    title: DELETED_CONTENT_TITLE,
    description:
      "Sản phẩm bạn truy cập có thể đã bị xóa hoặc hiện không còn hiển thị tại cửa hàng này.",
    primaryAction: { label: "Xem tất cả sản phẩm", href: "/products" },
    secondaryAction: { label: "Về trang chủ", href: "/" },
  },
  generic: {
    heading: "Trang này không tồn tại",
    title: DELETED_CONTENT_TITLE,
    description:
      "Liên kết bạn truy cập có thể đã bị xóa, thay đổi hoặc hiện không còn hiển thị tại cửa hàng này.",
    primaryAction: { label: "Về trang chủ", href: "/" },
    secondaryAction: { label: "Xem sản phẩm", href: "/products" },
  },
};

export function resolveDeletedTargetState(kind: DeletedTargetKind): DeletedTargetState {
  return DELETED_TARGET_STATES[kind];
}

export type OrderDetailErrorOutcome = "redirect_login" | "not_found" | "error";

/**
 * Classifies gateway error kinds on the storefront order detail page so deleted,
 * inaccessible, or malformed order links render the clear deleted-content EmptyState (404)
 * while transient failures still render ErrorState.
 */
export function classifyOrderDetailErrorKind(kind: string): OrderDetailErrorOutcome {
  if (kind === "unauthenticated") return "redirect_login";
  if (kind === "not_found" || kind === "forbidden" || kind === "invalid") return "not_found";
  return "error";
}
