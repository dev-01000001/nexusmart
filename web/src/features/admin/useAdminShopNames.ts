"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAdminCapability } from "./AdminUserContext";
import { formatAdminShopLabel, parseAdminShopNameIds } from "./adminShopNames";

// null = already attempted and unresolved (403/404/error); avoid repeated fetches in the same session.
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
    const missing = parseAdminShopNameIds(idKey.split(",").filter((id) => !shopNameCache.has(id)));
    if (missing.length === 0) return;

    let cancelled = false;
    void api<{ names?: Record<string, string> }>(
      `/api/admin/shops/names?ids=${encodeURIComponent(missing.join(","))}`
    )
      .then((res) => {
        const added: Record<string, string> = {};
        for (const id of missing) {
          const name = res?.names?.[id]?.trim() || null;
          shopNameCache.set(id, name);
          if (name) added[id] = name;
        }
        if (!cancelled && Object.keys(added).length > 0) {
          setFetched((prev) => ({ ...prev, ...added }));
        }
      })
      .catch(() => {
        for (const id of missing) shopNameCache.set(id, null);
      });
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
