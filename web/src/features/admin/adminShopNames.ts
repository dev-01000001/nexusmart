// Pure shop-name batching and display helpers shared across Admin Portal (manager-14).
// Zero React/Next/DOM imports so it runs in Server Components, BFF routes, Client Components, and node --test.
import type { GwAuditLog } from "./adminApiTypes.ts";
import { isValidAdminPathId } from "./AdminReturnsHelpers.ts";

export const ADMIN_SHOP_NAMES_MAX_IDS = 50;

export function parseAdminShopNameIds(
  rawValues: readonly (string | null | undefined)[],
  maxIds = ADMIN_SHOP_NAMES_MAX_IDS
): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const raw of rawValues) {
    if (typeof raw !== "string") continue;
    for (const part of raw.split(",")) {
      const id = part.trim();
      if (!id || seen.has(id) || !isValidAdminPathId(id)) continue;
      seen.add(id);
      ids.push(id);
      if (ids.length >= maxIds) return ids;
    }
  }
  return ids;
}

export function formatAdminShopLabel(
  shopId: string | null | undefined,
  names?: Readonly<Record<string, string>> | Map<string, string> | null,
  opts?: { prefix?: boolean }
): string {
  const id = (shopId ?? "").trim();
  if (!id) return "";
  const resolved = names instanceof Map ? names.get(id) : names?.[id];
  const cleanName = typeof resolved === "string" ? resolved.trim() : "";
  if (cleanName) return cleanName;
  const shortId = id.slice(0, 8);
  return opts?.prefix === false ? shortId : `Cửa hàng ${shortId}`;
}

function readAuditSnapshotName(rawJson: string | null | undefined): string {
  const raw = (rawJson ?? "").trim();
  if (!raw || raw === "{}" || raw === "null") return "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
    const rec = parsed as Record<string, unknown>;
    for (const key of ["name", "title", "shop_name"]) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim().slice(0, 120);
      }
    }
  } catch {
    return "";
  }
  return "";
}

export function extractAuditLogTargetName(
  log: Pick<GwAuditLog, "target_type" | "target_id" | "after_json" | "before_json">,
  shopNames?: Readonly<Record<string, string>> | null
): string {
  const targetType = (log.target_type ?? "").trim().toLowerCase();
  const targetId = (log.target_id ?? "").trim();
  if (targetType === "shop" && targetId && shopNames?.[targetId]?.trim()) {
    return shopNames[targetId].trim();
  }
  return readAuditSnapshotName(log.after_json) || readAuditSnapshotName(log.before_json);
}
