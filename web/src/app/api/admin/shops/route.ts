import { roleHasCapability } from "@/lib/admin-rbac";
import type { GatewayShop } from "@/lib/gateway-types";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import {
  ALLOWED_SHOP_STATUSES,
  parseOptionalPositiveInt,
} from "@/features/admin/AdminConfigValidators";
import {
  ADMIN_SHOPS_MAX_KEYWORD_LEN,
  ADMIN_SHOP_STATUS_TABS,
  countUnicodeRunes,
  parseAdminShopSort,
  type ShopFilterTab,
  type ShopTabCounts,
} from "@/features/admin/AdminShopsHelpers";

interface GwAdminShopsPage {
  items: GatewayShop[];
  page: number;
  page_size: number;
  total: number;
}

function parseAdminShopsKeyword(raw: string | null): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return undefined;
  if (countUnicodeRunes(trimmed) > ADMIN_SHOPS_MAX_KEYWORD_LEN) {
    throw new GatewayError("invalid", "INVALID_KEYWORD");
  }
  return trimmed;
}

async function fetchShopTabCounts(
  canReadBank: boolean,
  keyword?: string
): Promise<Partial<ShopTabCounts>> {
  const counts: Partial<ShopTabCounts> = {};
  const specs: Array<{ key: ShopFilterTab; query: Record<string, string | number | undefined> }> = [
    { key: "all", query: { keyword, page: 1, page_size: 1 } },
    ...ADMIN_SHOP_STATUS_TABS.map((status) => ({
      key: status as ShopFilterTab,
      query: { status, keyword, page: 1, page_size: 1 },
    })),
    ...(canReadBank
      ? [
          {
            key: "BANK_REVIEW_PENDING" as ShopFilterTab,
            query: { bank_review_pending: "true", keyword, page: 1, page_size: 1 },
          },
        ]
      : []),
  ];

  const outcomes = await Promise.allSettled(
    specs.map((spec) => gw<GwAdminShopsPage>("/api/v1/admin/shops", { query: spec.query }))
  );
  let fulfilledCount = 0;
  let firstError: unknown = null;
  outcomes.forEach((outcome, idx) => {
    const key = specs[idx].key;
    if (outcome.status === "fulfilled" && typeof outcome.value?.total === "number") {
      counts[key] = Math.max(0, Math.trunc(outcome.value.total));
      fulfilledCount += 1;
    } else if (outcome.status === "rejected" && firstError === null) {
      firstError = outcome.reason;
    }
  });
  if (fulfilledCount === 0) {
    if (firstError instanceof GatewayError) {
      throw firstError;
    }
    throw new GatewayError("unavailable");
  }
  return counts;
}

export const GET = apiRoute(
  async (req) => {
    const session = await assertCapability("shops.read");
    const q = req.nextUrl.searchParams;
    const keyword = parseAdminShopsKeyword(q.get("keyword"));

    if (q.get("tab_counts_only") === "true") {
      const canReadBank = roleHasCapability(session.user.role, "shops.bank.read");
      const tabCounts = await fetchShopTabCounts(canReadBank, keyword);
      return Response.json({ tab_counts: tabCounts }, { headers: { "Cache-Control": "no-store" } });
    }

    const parsedSort = parseAdminShopSort(q.get("sort"));
    if (!parsedSort.ok) {
      throw new GatewayError("invalid", "INVALID_SORT");
    }

    const rawStatus = (q.get("status") ?? "").trim().toUpperCase();
    const status = (ALLOWED_SHOP_STATUSES as readonly string[]).includes(rawStatus)
      ? rawStatus
      : undefined;

    const rawBankPending = (q.get("bank_review_pending") ?? "").trim().toLowerCase();
    const bankReviewPending =
      rawBankPending === "true" || rawBankPending === "1" ? "true" : undefined;
    if (bankReviewPending && !roleHasCapability(session.user.role, "shops.bank.read")) {
      throw new GatewayError("forbidden");
    }

    const data = await gw<GwAdminShopsPage>("/api/v1/admin/shops", {
      query: {
        status,
        bank_review_pending: bankReviewPending,
        keyword,
        sort: parsedSort.value,
        page: parseOptionalPositiveInt(q.get("page"), 10000),
        page_size: parseOptionalPositiveInt(q.get("page_size"), 100),
      },
    });
    return Response.json(
      {
        items: data.items ?? [],
        page: data.page ?? 1,
        page_size: data.page_size ?? 20,
        total: data.total ?? 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_KEYWORD: "Từ khóa tìm kiếm không được vượt quá 100 ký tự.",
      INVALID_SORT: "Tùy chọn sắp xếp cửa hàng không hợp lệ.",
    },
  }
);
