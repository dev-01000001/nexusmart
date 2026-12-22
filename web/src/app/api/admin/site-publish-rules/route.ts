import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import { MAX_LOOKBACK_DAYS, SITE_PUBLISH_RULE_COPY, type SitePublishRule } from "@/lib/site/review";

function parseRule(raw: unknown): SitePublishRule {
  const r = (raw ?? {}) as Record<string, unknown>;
  const approvals = r.required_approvals;
  const days = r.lookback_days;
  if (
    typeof r.rule !== "string" ||
    !Object.hasOwn(SITE_PUBLISH_RULE_COPY, r.rule) ||
    typeof r.enabled !== "boolean" ||
    (approvals !== 1 && approvals !== 2) ||
    !Number.isInteger(days) ||
    (days as number) < 1 ||
    (days as number) > MAX_LOOKBACK_DAYS
  ) {
    throw new GatewayError("invalid", "INVALID_RULES");
  }
  return {
    rule: r.rule as SitePublishRule["rule"],
    enabled: r.enabled,
    required_approvals: approvals,
    lookback_days: days as number,
  };
}

export const PUT = apiRoute(
  async (req) => {
    await assertCapability("sites.publish_rules.write");
    const raw = await readJson<{ rules?: unknown }>(req);
    if (!Array.isArray(raw.rules) || raw.rules.length === 0 || raw.rules.length > 4) {
      throw new GatewayError("invalid", "INVALID_RULES");
    }
    const data = await gw<{ rules: SitePublishRule[] }>("/api/v1/admin/site-publish-rules", {
      method: "PUT",
      body: { rules: raw.rules.map(parseRule) },
    });
    return Response.json({ rules: data.rules }, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: { INVALID_RULES: "Quy tắc duyệt không hợp lệ. Vui lòng kiểm tra lại." } }
);
