export function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanPhone(raw) {
  return String(raw || "").replace(/[^0-9+]/g, "");
}

export function stripImgPrefix(val) {
  const trimmed = String(val ?? "").trim();
  return trimmed.startsWith("img:") ? trimmed.slice(4).trim() : trimmed;
}

export async function listAllAdminShops(adminToken, apiFn) {
  const all = [];
  let page = 1;
  while (true) {
    const res = await apiFn("GET", `/api/v1/admin/shops?page=${page}&page_size=100`, {
      token: adminToken,
    });
    const items = Array.isArray(res.data?.items) ? res.data.items : [];
    all.push(...items);
    const total = Number(res.data?.total || items.length);
    if (all.length >= total || items.length === 0) break;
    page += 1;
  }
  return all;
}

export async function listAllSellerProducts(sellerToken, apiFn) {
  const all = [];
  let page = 1;
  while (true) {
    const res = await apiFn("GET", `/api/v1/seller/products?page=${page}&page_size=100`, {
      token: sellerToken,
    });
    const items = Array.isArray(res.data?.items)
      ? res.data.items
      : Array.isArray(res.data?.products)
        ? res.data.products
        : [];
    all.push(...items);
    const total = Number(res.data?.total || items.length);
    if (all.length >= total || items.length === 0) break;
    page += 1;
  }
  return all;
}

export async function pollOrderStatus(
  apiFn,
  token,
  orderId,
  allowedStatuses,
  { timeoutMs = 15000, intervalMs = 250 } = {}
) {
  const targetSet = new Set(allowedStatuses);
  const deadline = Date.now() + timeoutMs;
  let lastOrder = null;
  while (Date.now() <= deadline) {
    const res = await apiFn("GET", `/api/v1/orders/${encodeURIComponent(orderId)}`, { token });
    lastOrder = res.data?.order || null;
    if (lastOrder && targetSet.has(lastOrder.status)) {
      return lastOrder;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Timed out waiting for order ${orderId} status in [${[...targetSet].join(", ")}]; last=${lastOrder?.status}`
  );
}
