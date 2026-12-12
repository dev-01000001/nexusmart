import { permanentRedirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function SellerAiReportRedirectPage() {
  permanentRedirect("/seller/assistant?tab=reports");
}
