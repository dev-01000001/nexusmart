import { resolveLegacyProductUrl } from "@/features/platform/legacy.server";
import {
  legacyNotFound,
  legacyRedirect,
  legacyUnavailable,
  safeDecode,
} from "@/features/platform/legacyResponse";

export const dynamic = "force-dynamic";

/** Old marketplace product page: 308 to the product on its shop's PUBLISHED site, otherwise 404. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const target = await resolveLegacyProductUrl(safeDecode(slug), req);
    return target ? legacyRedirect(target) : legacyNotFound();
  } catch {
    return legacyUnavailable();
  }
}
