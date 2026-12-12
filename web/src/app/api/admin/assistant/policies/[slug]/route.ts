import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  validatePolicyDocInput,
  validatePolicySlug,
  type AdminPolicyDeleteResponse,
  type AdminPolicyUpsertResponse,
} from "@/features/admin/adminAssistantHelpers";

interface RouteCtx {
  params: Promise<{ slug: string }>;
}

const POLICY_ERROR_MESSAGES: Record<string, string> = {
  INVALID_POLICY_SLUG:
    "Mã chính sách (slug) chỉ gồm chữ thường a-z, số 0-9 và dấu gạch nối, tối đa 80 ký tự.",
  POLICY_BODY_TOO_LARGE: "Nội dung chính sách vượt quá giới hạn 100.000 ký tự.",
  POLICY_DOC_NOT_FOUND: "Không tìm thấy tài liệu chính sách này.",
  BUILTIN_POLICY_READONLY: "Không thể xóa tài liệu gốc của hệ thống.",
};

function rethrowKnownPolicyError(err: unknown): never {
  if (err instanceof GatewayError) {
    const upper = `${err.code} ${err.detail}`.toUpperCase();
    if (upper.includes("INVALID_POLICY_SLUG")) {
      throw new GatewayError("invalid", "INVALID_POLICY_SLUG", "", err.traceId, {
        safeMessage: POLICY_ERROR_MESSAGES.INVALID_POLICY_SLUG,
        safeMessageSpecific: true,
      });
    }
    if (upper.includes("POLICY_BODY_TOO_LARGE")) {
      throw new GatewayError("invalid", "POLICY_BODY_TOO_LARGE", "", err.traceId, {
        safeMessage: POLICY_ERROR_MESSAGES.POLICY_BODY_TOO_LARGE,
        safeMessageSpecific: true,
      });
    }
    if (upper.includes("BUILTIN_POLICY_READONLY")) {
      throw new GatewayError("conflict", "BUILTIN_POLICY_READONLY", "", err.traceId, {
        safeMessage: POLICY_ERROR_MESSAGES.BUILTIN_POLICY_READONLY,
        safeMessageSpecific: true,
      });
    }
    if (upper.includes("POLICY_DOC_NOT_FOUND")) {
      throw new GatewayError("not_found", "POLICY_DOC_NOT_FOUND", "", err.traceId, {
        safeMessage: POLICY_ERROR_MESSAGES.POLICY_DOC_NOT_FOUND,
        safeMessageSpecific: true,
      });
    }
  }
  throw err;
}

export const PUT = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertCapability("assistant_policies.write");
    const { slug: rawSlug } = await ctx.params;
    const slugCheck = validatePolicySlug(rawSlug);
    if (!slugCheck.ok) {
      throw new GatewayError("invalid", slugCheck.code, "", "", {
        safeMessage: slugCheck.error,
        safeMessageSpecific: true,
      });
    }

    const rawBody = await readJson<Record<string, unknown>>(req);
    const bodyCheck = validatePolicyDocInput({
      title: rawBody?.title,
      body_markdown: rawBody?.body_markdown,
    });
    if (!bodyCheck.ok) {
      throw new GatewayError("invalid", bodyCheck.code, "", "", {
        safeMessage: bodyCheck.error,
        safeMessageSpecific: true,
      });
    }

    try {
      const data = await gw<AdminPolicyUpsertResponse>(
        `/api/v1/admin/assistant/policies/${encodeURIComponent(slugCheck.value)}`,
        {
          method: "PUT",
          body: bodyCheck.value,
        }
      );
      return Response.json(data, {
        status: data.created ? 201 : 200,
        headers: { "Cache-Control": "no-store" },
      });
    } catch (err) {
      rethrowKnownPolicyError(err);
    }
  },
  { messages: POLICY_ERROR_MESSAGES }
);

export const DELETE = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertCapability("assistant_policies.write");
    const { slug: rawSlug } = await ctx.params;
    const slugCheck = validatePolicySlug(rawSlug);
    if (!slugCheck.ok) {
      throw new GatewayError("invalid", slugCheck.code, "", "", {
        safeMessage: slugCheck.error,
        safeMessageSpecific: true,
      });
    }

    try {
      const data = await gw<AdminPolicyDeleteResponse>(
        `/api/v1/admin/assistant/policies/${encodeURIComponent(slugCheck.value)}`,
        { method: "DELETE" }
      );
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      rethrowKnownPolicyError(err);
    }
  },
  { messages: POLICY_ERROR_MESSAGES }
);
