import { IMAGE_SEARCH_MAX_BYTES, type ImageSearchResponse } from "@/features/search/imageSearch";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { readBoundedBody } from "@/lib/server/proxy-security";
import { searchShopProductsWithFallback } from "@/lib/server/shopSearch";
import { requireRequestSite } from "@/lib/server/sites";
import { mapAssistantUpstreamError } from "../../assistant/_rateLimit";
import { pickImageSearch, sniffImageType } from "./pickQuery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DESCRIBE_PATH = "/api/v1/assistant/search-image";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_CATEGORIES = 60;
const MAX_PHRASES = 3;
const TRIAL_PAGE_SIZE = 5;
const RATE_LIMITED_MESSAGE = "Bạn tìm bằng ảnh quá nhanh. Vui lòng thử lại sau ít phút.";

interface DescribeResult {
  status?: string;
  queries?: unknown;
  category_slug?: unknown;
}

/** Asks with the buyer session when it is valid, else as a visitor. Never log `body`: it has the photo. */
async function describeImage(body: unknown): Promise<DescribeResult> {
  const ask = (auth: "user" | "none") =>
    gw<DescribeResult>(DESCRIBE_PATH, { method: "POST", body, auth, timeoutMs: 45_000 });
  try {
    return await ask("user").catch((err: unknown) => {
      if (err instanceof GatewayError && err.kind === "unauthenticated") return ask("none");
      throw err;
    });
  } catch (err) {
    return mapAssistantUpstreamError(err, RATE_LIMITED_MESSAGE);
  }
}

const reply = (result: ImageSearchResponse) =>
  Response.json(result, { headers: { "Cache-Control": "no-store" } });

export const POST = apiRoute(
  async (req) => {
    const { shopId } = await requireRequestSite(req);

    const declaredType = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!IMAGE_TYPES.has(declaredType)) {
      throw new GatewayError("unsupported_media", "UNSUPPORTED_MEDIA_TYPE");
    }
    const read = await readBoundedBody(req, IMAGE_SEARCH_MAX_BYTES);
    if (!read.ok) throw new GatewayError("payload_too_large", "PAYLOAD_TOO_LARGE");
    if (read.body.byteLength === 0) throw new GatewayError("invalid", "INVALID_IMAGE");
    if (!sniffImageType(read.body)) {
      throw new GatewayError("unsupported_media", "UNSUPPORTED_MEDIA_TYPE");
    }

    // Always anonymous: these are our own lookups, not searches for the history of the buyer.
    const search = (q: string, pageSize: number) =>
      searchShopProductsWithFallback({ shopId, q, page: 1, pageSize, authMode: "none" });

    // The facets list only categories that have products in this shop. The photo works without them.
    const categories = await search("", 1).then(
      ({ facets }) => facets.categories.filter((c) => c.count > 0).slice(0, MAX_CATEGORIES),
      () => []
    );

    const described = await describeImage({
      shop_id: shopId,
      image_base64: Buffer.from(read.body).toString("base64"),
      categories: categories.map((c) => ({ slug: c.value, name: c.label })),
    });
    if (described?.status !== "ok") {
      const status = described?.status === "unsafe" ? "unsafe" : "unclear";
      return reply({ status, q: "", category: "", alternatives: [] });
    }

    const phrases = (Array.isArray(described.queries) ? described.queries : [])
      .filter((q): q is string => typeof q === "string" && q.trim() !== "")
      .map((q) => q.trim());
    const settled = await Promise.allSettled(
      [...new Set(phrases)].slice(0, MAX_PHRASES).map(async (phrase) => ({
        phrase,
        items: (await search(phrase, TRIAL_PAGE_SIZE)).items,
      }))
    );
    const stockedCategory =
      categories.find((c) => c.value === described.category_slug)?.value ?? "";
    const result = pickImageSearch(
      settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : [])),
      stockedCategory
    );
    // Do not say "no such product" when the search itself failed.
    const failed = settled.find((s) => s.status === "rejected");
    if (result.status === "no_match" && failed) throw failed.reason;
    return reply(result);
  },
  {
    messages: {
      INVALID_IMAGE: "Ảnh không hợp lệ. Vui lòng chọn ảnh khác.",
      not_found: "Không tìm thấy cửa hàng tương ứng.",
      payload_too_large: "Ảnh vượt quá 1 MB. Vui lòng chọn ảnh nhỏ hơn.",
      rate_limited: RATE_LIMITED_MESSAGE,
      unavailable: "Chưa tìm được bằng ảnh lúc này. Vui lòng thử lại hoặc tìm bằng từ khóa.",
    },
  }
);
