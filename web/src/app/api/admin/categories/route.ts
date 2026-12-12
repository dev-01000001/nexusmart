import { roleHasCapability } from "@/lib/admin-rbac";
import type { GatewayCategory } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  parseEntityId,
  validateAdminCategoryPayload,
} from "@/features/admin/AdminConfigValidators";

const DEFAULT_CATEGORY_COMMISSION_BPS = 500;

export const GET = apiRoute(
  async (req) => {
    await assertCapability("categories.read");
    const rawParentId = (req.nextUrl.searchParams.get("parent_id") ?? "").trim();
    let parentId: string | undefined;
    if (rawParentId) {
      const valid = parseEntityId(rawParentId);
      if (!valid) throw new GatewayError("invalid", "INVALID_PARENT_ID");
      parentId = valid;
    }

    const data = await gw<{ categories: GatewayCategory[] }>("/api/v1/admin/categories", {
      query: { parent_id: parentId },
    });
    return Response.json(
      { categories: data.categories ?? [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_PARENT_ID: "Mã danh mục cha không hợp lệ.",
    },
  }
);

export const POST = apiRoute(
  async (req) => {
    const session = await assertCapability("categories.write");
    const raw = await readJson<unknown>(req);
    const rawObj =
      raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const hasExplicitBps = rawObj.commission_rate_bps !== undefined;
    const canWriteFee = roleHasCapability(session.user.role, "fees.category.write");

    if (
      hasExplicitBps &&
      typeof rawObj.commission_rate_bps === "number" &&
      Number.isInteger(rawObj.commission_rate_bps) &&
      rawObj.commission_rate_bps !== DEFAULT_CATEGORY_COMMISSION_BPS &&
      !canWriteFee
    ) {
      throw new GatewayError("forbidden", "PERMISSION_DENIED", "", "", {
        safeMessage: "Bạn không có quyền thiết lập phí hoa hồng danh mục.",
        safeMessageSpecific: true,
      });
    }

    const parsed = validateAdminCategoryPayload(
      hasExplicitBps ? rawObj : { ...rawObj, commission_rate_bps: DEFAULT_CATEGORY_COMMISSION_BPS }
    );
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, "", "", { safeMessage: parsed.message });
    }
    if (parsed.value.commission_rate_bps !== DEFAULT_CATEGORY_COMMISSION_BPS && !canWriteFee) {
      throw new GatewayError("forbidden", "PERMISSION_DENIED", "", "", {
        safeMessage: "Bạn không có quyền thiết lập phí hoa hồng danh mục.",
        safeMessageSpecific: true,
      });
    }

    const body: Record<string, unknown> = {
      name: parsed.value.name,
      slug: parsed.value.slug,
      parent_id: parsed.value.parent_id,
      sort_order: parsed.value.sort_order,
      is_prohibited: parsed.value.is_prohibited,
    };
    if (hasExplicitBps) {
      body.commission_rate_bps = parsed.value.commission_rate_bps;
    }

    const data = await gw<{ category: GatewayCategory }>("/api/v1/admin/categories", {
      method: "POST",
      body,
    });
    return Response.json(data, { status: 201, headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_CATEGORY_NAME: "Tên danh mục cần từ 2 đến 120 ký tự.",
      INVALID_CATEGORY_SLUG:
        "Đường dẫn danh mục chỉ gồm chữ thường không dấu, số và dấu gạch ngang.",
      INVALID_PARENT_ID: "Mã danh mục cha không hợp lệ.",
      INVALID_COMMISSION_BPS: "Phí hoa hồng phải là số nguyên từ 0 đến 5.000 bps (0% đến 50%).",
      INVALID_SORT_ORDER: "Thứ tự hiển thị phải là số nguyên không âm.",
      INVALID_IS_PROHIBITED: "Trạng thái danh mục hàng cấm không hợp lệ.",
    },
  }
);
