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

  // Stabilize initialNames by content so unstable inline objects never retrigger effects or memos.
  const initialNamesSerialized = useMemo(() => {
    const entries: Array<[string, string]> = [];
    for (const [rawId, rawName] of Object.entries(opts?.initialNames ?? {})) {
      const id = rawId.trim();
      const name = typeof rawName === "string" ? rawName.trim() : "";
      if (id && name) entries.push([id, name]);
    }
    if (entries.length === 0) return "";
    entries.sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(entries);
  }, [opts?.initialNames]);

  const stableInitialNames = useMemo<Record<string, string>>(() => {
    if (!initialNamesSerialized) return {};
    const entries = JSON.parse(initialNamesSerialized) as Array<[string, string]>;
    const out: Record<string, string> = {};
    for (const [id, name] of entries) out[id] = name;
    return out;
  }, [initialNamesSerialized]);

  useEffect(() => {
    for (const [id, name] of Object.entries(stableInitialNames)) {
      if (id && name) shopNameCache.set(id, name);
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
          // Stop batch loop immediately on transient/auth error so remaining batches are not sent.
          break;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, idKey, stableInitialNames]);

  const shopNames = useMemo(() => {
    const out: Record<string, string> = { ...stableInitialNames, ...fetched };
    for (const id of idKey ? idKey.split(",") : []) {
      const cached = shopNameCache.get(id);
      if (cached) out[id] = cached;
    }
    return out;
  }, [fetched, idKey, stableInitialNames]);

  const getShopName = useCallback(
    (shopId: string | null | undefined, formatOpts?: { prefix?: boolean }) =>
      formatAdminShopLabel(shopId, shopNames, formatOpts),
    [shopNames]
  );

  return { shopNames, getShopName };
}
