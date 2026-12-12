import { cookies } from "next/headers";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/server/config";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSession } from "@/lib/server/session";
import type { GwProvince, GwWard } from "@/features/commerce/types";
import { assertValidId } from "@/features/seller/sellerServer";

function hasSessionAuthHeader(req: Request): boolean {
  if (req.headers.get("authorization")?.trim()) return true;
  const rawCookie = req.headers.get("cookie") ?? "";
  if (!rawCookie) return false;
  return rawCookie
    .split(";")
    .map((part) => part.trim())
    .some((part) => {
      const eq = part.indexOf("=");
      if (eq <= 0) return false;
      const name = part.slice(0, eq).trim();
      const val = part.slice(eq + 1).trim();
      return (
        val.length > 0 &&
        (name === ACCESS_COOKIE ||
          name === REFRESH_COOKIE ||
          name === "nm_at" ||
          name === "__Host-nm_at" ||
          name === "nm_rt" ||
          name === "__Host-nm_rt")
      );
    });
}

function buildLocationsResponse(payload: unknown, hasSession: boolean): Response {
  const res = Response.json(payload);
  const hasSetCookie = Boolean(res.headers.get("set-cookie"));
  res.headers.set(
    "Cache-Control",
    hasSession || hasSetCookie ? "private, no-store" : "public, max-age=300"
  );
  res.headers.set("Vary", "Cookie");
  return res;
}

export const GET = apiRoute(async (req) => {
  const cookieStore = await cookies();
  const hasStoreSessionCookie = Boolean(
    cookieStore.get(ACCESS_COOKIE)?.value || cookieStore.get(REFRESH_COOKIE)?.value
  );
  const hasSession = hasStoreSessionCookie || hasSessionAuthHeader(req);
  if (hasStoreSessionCookie) {
    await assertSession();
  }

  const q = req.nextUrl.searchParams;
  const rawProvinceCode = (q.get("province_code") ?? "").trim();
  const query = (q.get("query") ?? "").trim() || undefined;

  if (rawProvinceCode) {
    const provinceCode = assertValidId(rawProvinceCode, "INVALID_PROVINCE_CODE");
    const data = await gw<{ wards: GwWard[] }>(
      `/api/v1/shipping/provinces/${encodeURIComponent(provinceCode)}/wards`,
      { auth: "none", query: { query } }
    );
    return buildLocationsResponse({ wards: data.wards ?? [] }, hasSession);
  }

  const data = await gw<{ provinces: GwProvince[] }>("/api/v1/shipping/provinces", {
    auth: "none",
    query: { query },
  });
  return buildLocationsResponse({ provinces: data.provinces ?? [] }, hasSession);
});
