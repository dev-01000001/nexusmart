// Pure validation and display helpers for Admin CSKH Support Tickets (/admin/support, UC-AI12).
// Zero I/O, zero DOM — safe for server components, BFF routes, client components, and Node tests.
import type { StatusTone } from "../../components/app/statusTone.ts";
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
