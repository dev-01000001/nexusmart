"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminCapability } from "./AdminUserContext";
import {
  applyAdminShopNameLookupResult,
  chunkAdminShopNameIds,
  formatAdminShopLabel,
  parseAdminShopNameIds,
} from "./adminShopNames";

// null = confirmed 404 from upstream (`missing`); transient errors are never cached so later renders retry.
const shopNameCache = new Map<string, string | null>();

export function useAdminShopNames(
  shopIds: readonly (string | null | undefined)[],
  opts?: { initialNames?: Readonly<Record<string, string>> | null; enabled?: boolean }
) {
  const canReadShops = useAdminCapability("shops.read");
  const enabled = (opts?.enabled ?? true) && canReadShops;
  const [fetched, setFetched] = useState<Record<string, string>>({});

  const idKey = useMemo(() => parseAdminShopNameIds(shopIds, Infinity).sort().join(","), [shopIds]);

  useEffect(() => {
    for (const [id, name] of Object.entries(opts?.initialNames ?? {})) {
      if (id && name.trim()) shopNameCache.set(id, name.trim());
    }
    if (!enabled || !idKey) return;
    const uncached = idKey.split(",").filter((id) => !shopNameCache.has(id));
    if (uncached.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const batch of chunkAdminShopNameIds(uncached)) {
        if (cancelled) break;
        try {
          const res = await api<{ names?: Record<string, string>; missing?: string[] }>(
            `/api/admin/shops/names?ids=${encodeURIComponent(batch.join(","))}`
          );
          const added = applyAdminShopNameLookupResult(shopNameCache, res ?? {});
          if (!cancelled && Object.keys(added).length > 0) {
            setFetched((prev) => ({ ...prev, ...added }));
          }
        } catch {
          // Transient/auth error: leave cache untouched so resolved names stay intact and missing IDs retry later.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, idKey, opts?.initialNames]);

  const shopNames = useMemo(() => {
    const out: Record<string, string> = { ...(opts?.initialNames ?? {}), ...fetched };
    for (const id of idKey ? idKey.split(",") : []) {
      const cached = shopNameCache.get(id);
      if (cached) out[id] = cached;
    }
    return out;
  }, [fetched, idKey, opts?.initialNames]);

  const getShopName = useCallback(
    (shopId: string | null | undefined, formatOpts?: { prefix?: boolean }) =>
      formatAdminShopLabel(shopId, shopNames, formatOpts),
    [shopNames]
  );

  return { shopNames, getShopName };
}
