// Server-only site page loader stubs for Wave 2 (W2-0b).
// W2-C replaces these stubs with real Gateway calls without touching shared page/editor wiring.
import type { GatewayPublicSitePageSummary, GatewaySitePage } from "@/lib/gateway-types";

export async function loadSellerSitePagesServer(): Promise<GatewaySitePage[]> {
  return [];
}

export async function loadPublicSitePagesByHostServer(
  host: string
): Promise<GatewayPublicSitePageSummary[]> {
  void host;
  return [];
}
