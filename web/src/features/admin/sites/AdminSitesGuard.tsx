import React from "react";
import { ErrorState, PageHeader } from "@/components/app";
import { GatewayError } from "@/lib/server/errors";
import { requireCapability, type Session } from "@/lib/server/session";
import { resolveAdminSessionError } from "@/features/admin/adminSessionError";

/** Checks `sites.read` for a storefront admin page; `denied` is what to render instead. */
export async function guardAdminSitesPage(
  title: string,
  retryHref: string
): Promise<{ session: Session; denied: null } | { session: null; denied: React.ReactElement }> {
  try {
    return { session: await requireCapability("sites.read"), denied: null };
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    const copy = resolveAdminSessionError(err);
    return {
      session: null,
      denied: (
        <div className="space-y-5">
          <PageHeader title={title} />
          <ErrorState title={copy.title} description={copy.description} retryHref={retryHref} />
        </div>
      ),
    };
  }
}
