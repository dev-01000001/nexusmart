import { resolveLegacyShopUrl } from "@/features/platform/legacy.server";
import {
  legacyNotFound,
  legacyRedirect,
  legacyUnavailable,
  safeDecode,
} from "@/features/platform/legacyResponse";

export const dynamic = "force-dynamic";

/** Old marketplace shop page: 308 to the shop's own PUBLISHED site, otherwise 404. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const target = await resolveLegacyShopUrl(safeDecode(slug), req);
    return target ? legacyRedirect(target) : legacyNotFound();
  } catch {
    return legacyUnavailable();
  }
}
