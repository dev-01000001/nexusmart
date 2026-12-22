// Pure validation and display helpers for Admin CSKH Support Tickets (/admin/support, UC-AI12).
// Zero I/O, zero DOM — safe for server components, BFF routes, client components, and Node tests.
import type { StatusTone } from "../../components/app/statusTone.ts";
import { SUPPORT_STAFF_SENDER_LABEL } from "../chat/chatTypes.ts";
import type {
  GatewaySupportTicket,
  GatewayUpdateSupportTicketRequest,
} from "../../lib/gateway-types.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESOLUTION_NOTE_LENGTH = 2000;

export const ALLOWED_SUPPORT_STATUS_FILTERS = new Set([
  "active",
  "open",
  "connected",
  "queued_offline",
  "in_progress",
  "resolved",
  "closed",
]);

export const SUPPORT_TICKET_UPDATE_STATUSES = ["in_progress", "resolved", "closed"] as const;
export type SupportTicketUpdateStatus = (typeof SUPPORT_TICKET_UPDATE_STATUSES)[number];

export interface SupportTicketStatusMeta {
  label: string;
  tone: StatusTone;
}

export function getSupportTicketStatusMeta(
  status: string | null | undefined
): SupportTicketStatusMeta {
  const norm = (status ?? "").trim().toLowerCase();
  switch (norm) {
    case "open":
      return { label: "Mới tạo", tone: "warning" };
    case "connected":
      return { label: "Đã kết nối chat", tone: "info" };
    case "queued_offline":
      return { label: "Chờ ngoài giờ", tone: "warning" };
    case "in_progress":
      return { label: "Đang xử lý", tone: "info" };
    case "resolved":
      return { label: "Đã giải quyết", tone: "success" };
    case "closed":
      return { label: "Đã đóng", tone: "neutral" };
    default:
      return { label: status?.trim() || "Không rõ", tone: "neutral" };
  }
}

export function isWaitingSupportTicket(status: string | null | undefined): boolean {
  const norm = (status ?? "").trim().toLowerCase();
  return norm === "open" || norm === "connected" || norm === "queued_offline";
}

export function canMutateSupportTicket(status: string | null | undefined): boolean {
  return (status ?? "").trim().toLowerCase() !== "closed";
}

export function parseSupportTicketId(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").trim();
  return UUID_RE.test(clean) ? clean : null;
}

export type SupportTicketValidationResult =
  | { ok: true; value: GatewayUpdateSupportTicketRequest }
  | { ok: false; code: string; message: string };

export function validateUpdateSupportTicketInput(raw: unknown): SupportTicketValidationResult {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

  const statusRaw = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
  const assignedTo = typeof obj.assigned_to === "string" ? obj.assigned_to.trim() : "";
  const resolutionNote = typeof obj.resolution_note === "string" ? obj.resolution_note.trim() : "";

  if (!statusRaw && !assignedTo && !resolutionNote) {
    return {
      ok: false,
      code: "EMPTY_UPDATE",
      message: "Cần chọn trạng thái hoặc nhập ghi chú xử lý trước khi lưu.",
    };
  }

  let status: SupportTicketUpdateStatus | undefined;
  if (statusRaw) {
    if (!(SUPPORT_TICKET_UPDATE_STATUSES as readonly string[]).includes(statusRaw)) {
      return {
        ok: false,
        code: "INVALID_STATUS",
        message: "Trạng thái phiếu hỗ trợ chỉ hỗ trợ: Đang xử lý, Đã giải quyết hoặc Đã đóng.",
      };
    }
    status = statusRaw as SupportTicketUpdateStatus;
  }

  if (Array.from(resolutionNote).length > MAX_RESOLUTION_NOTE_LENGTH) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú xử lý tối đa 2.000 ký tự.",
    };
  }

  if (assignedTo.length > 128) {
    return {
      ok: false,
      code: "INVALID_ASSIGNEE",
      message: "Mã người phụ trách không hợp lệ.",
    };
  }

  return {
    ok: true,
    value: {
      ...(status ? { status } : {}),
      ...(assignedTo ? { assigned_to: assignedTo } : {}),
      ...(resolutionNote ? { resolution_note: resolutionNote } : {}),
    },
  };
}

export function filterSupportTicketsLocally(
  items: readonly GatewaySupportTicket[],
  query: string
): GatewaySupportTicket[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter((item) => {
    const haystack = [
      item.ticket_code,
      item.id,
      item.reason,
      item.summary,
      item.shop_id,
      item.user_id,
      item.assigned_to,
      item.resolution_note,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export { SUPPORT_STAFF_SENDER_LABEL };
const MAX_SUPPORT_MESSAGE_RUNES = 2000;

export interface AdminSupportChatMessage {
  id: string;
  conversation_id?: string;
  seq?: number;
  sender_id: string;
  sender_role: string;
  kind: string;
  body: string;
  ref_id?: string;
  metadata?: Record<string, unknown>;
  is_auto_reply?: boolean;
  created_at?: string;
}

export interface AdminSupportMessagesResponse {
  conversation?: { id?: string; buyer_id?: string; shop_id?: string } | null;
  items: AdminSupportChatMessage[];
  next_before?: string;
  latest_cursor?: string;
  has_more?: boolean;
}

export interface AdminSupportSendMessagePayload {
  client_msg_id?: string;
  kind: "text" | "image";
  body: string;
  ref_id?: string;
  metadata?: Record<string, unknown>;
}

export type SupportMessageValidationResult =
  | { ok: true; value: AdminSupportSendMessagePayload }
  | { ok: false; code: string; message: string };

export function canStaffChatInSupportTicket(
  ticket: Pick<GatewaySupportTicket, "status" | "assigned_to" | "chat_conversation_id"> | null,
  currentUserId: string | null | undefined,
  canWrite: boolean
): { canRead: boolean; canSend: boolean; reason: string } {
  if (!ticket) {
    return { canRead: false, canSend: false, reason: "" };
  }
  const status = (ticket.status ?? "").trim().toLowerCase();
  if (status === "closed") {
    return {
      canRead: false,
      canSend: false,
      reason: "Phiếu hỗ trợ đã đóng, không thể tiếp tục nhắn tin.",
    };
  }
  if (!(ticket.chat_conversation_id ?? "").trim()) {
    return {
      canRead: false,
      canSend: false,
      reason: "Phiếu hỗ trợ này chưa có hội thoại tin nhắn liên kết.",
    };
  }
  const me = (currentUserId ?? "").trim();
  const assignee = (ticket.assigned_to ?? "").trim();
  if (!me || !assignee || assignee !== me) {
    return {
      canRead: false,
      canSend: false,
      reason:
        "Chỉ nhân viên được phân công xử lý phiếu hỗ trợ mới có quyền xem và nhắn tin trong hội thoại này.",
    };
  }
  return {
    canRead: true,
    canSend: Boolean(canWrite),
    reason: "",
  };
}

export function formatSupportMessageSenderLabel(
  msg: Pick<AdminSupportChatMessage, "sender_id" | "sender_role" | "is_auto_reply">,
  currentUserId?: string | null
): string {
  const role = (msg.sender_role ?? "").trim().toLowerCase();
  const me = (currentUserId ?? "").trim();
  if (role === "support" || (me && (msg.sender_id ?? "").trim() === me)) {
    return SUPPORT_STAFF_SENDER_LABEL;
  }
  if (role === "buyer") return "Khách hàng";
  if (role === "seller") return msg.is_auto_reply ? "Cửa hàng (Tự động)" : "Cửa hàng";
  return "Hệ thống";
}

export function validateSupportMessageInput(raw: unknown): SupportMessageValidationResult {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawKind = typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "text";
  const kind = rawKind || "text";
  if (kind !== "text" && kind !== "image") {
    return {
      ok: false,
      code: "INVALID_MESSAGE_KIND",
      message: "Chỉ hỗ trợ gửi tin nhắn văn bản hoặc hình ảnh trong phiếu hỗ trợ.",
    };
  }
  const body = typeof obj.body === "string" ? obj.body.trim() : "";
  if (!body) {
    return {
      ok: false,
      code: "EMPTY_MESSAGE",
      message: "Vui lòng nhập nội dung tin nhắn trước khi gửi.",
    };
  }
  if (kind === "text" && Array.from(body).length > MAX_SUPPORT_MESSAGE_RUNES) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LONG",
      message: "Nội dung tin nhắn tối đa 2.000 ký tự.",
    };
  }
  if (
    kind === "image" &&
    !(
      (body.startsWith("/media/") && !body.includes("..") && !/[\s\\]/.test(body)) ||
      /^https:\/\/[^\s\\]{3,500}$/i.test(body)
    )
  ) {
    return {
      ok: false,
      code: "INVALID_IMAGE_URL",
      message: "Đường dẫn hình ảnh không hợp lệ.",
    };
  }
  const clientMsgId = typeof obj.client_msg_id === "string" ? obj.client_msg_id.trim() : "";
  if (clientMsgId.length > 64) {
    return {
      ok: false,
      code: "INVALID_CLIENT_MSG_ID",
      message: "Mã tin nhắn phía trình duyệt không hợp lệ.",
    };
  }
  const refId = typeof obj.ref_id === "string" ? obj.ref_id.trim() : "";
  const metadata =
    obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : undefined;
  return {
    ok: true,
    value: {
      ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
      kind,
      body,
      ...(refId ? { ref_id: refId } : {}),
      ...(metadata ? { metadata } : {}),
    },
  };
}

export function mergeSupportMessages(
  existing: readonly AdminSupportChatMessage[],
  incoming: readonly AdminSupportChatMessage[]
): AdminSupportChatMessage[] {
  const byId = new Map<string, AdminSupportChatMessage>();
  for (const m of existing) {
    if (m?.id) byId.set(m.id, m);
  }
  for (const m of incoming) {
    if (m?.id) byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const seqA = typeof a.seq === "number" ? a.seq : Number.MAX_SAFE_INTEGER;
    const seqB = typeof b.seq === "number" ? b.seq : Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) return seqA - seqB;
    const tA = a.created_at ? Date.parse(a.created_at) : 0;
    const tB = b.created_at ? Date.parse(b.created_at) : 0;
    if (tA !== tB) return tA - tB;
    return a.id.localeCompare(b.id);
  });
}
