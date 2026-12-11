// BFF route behavioral tests for UC-B22 (forwarding new_user_only on seller voucher POST/PUT).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/vouchers/b22-vouchers.route.test.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/cache") {
      return { shortCircuit: true, url: "virtual:b22-next-cache" };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:b22-next-cache") {
      return {
        shortCircuit: true,
        format: "module",
        source: "export function revalidateTag() {} export function revalidatePath() {}",
      };
    }
    return nextLoad(url, context);
  },
});

const { POST: postVoucher } = await import("./route.ts");
const { PUT: putVoucher } = await import("./[id]/route.ts");

const HOST = "nexusmart.localhost";
const SHOP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VOUCHER_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function makeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: SELLER_ID,
      role: "seller",
      shop_id: SHOP_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "POST", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt());
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, {
    method,
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("UC-B22: POST /api/seller/vouchers forwards new_user_only and rejects non-boolean values", async () => {
  const origFetch = globalThis.fetch;
  const capturedBodies = [];

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: SELLER_ID, role: "seller", shop_id: SHOP_ID, status: "ACTIVE" },
        });
      }
      if (url.pathname === "/api/v1/seller/site") {
        return jsonRes({ site: null }, 404);
      }
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      capturedBodies.push(parsed);
      return jsonRes(
        { voucher: { id: VOUCHER_ID, code: parsed.code, new_user_only: parsed.new_user_only } },
        201
      );
    };

    const resTrue = await postVoucher(
      makeReq("/api/seller/vouchers", {
        method: "POST",
        body: {
          code: "NEWBUYER",
          name: "Khách mới",
          discount_type: "FIXED",
          value_vnd: 20000,
          quota: 50,
          new_user_only: true,
        },
      })
    );
    assert.equal(resTrue.status, 201);
    assert.equal(capturedBodies[0].new_user_only, true);

    const resDefault = await postVoucher(
      makeReq("/api/seller/vouchers", {
        method: "POST",
        body: {
          code: "ALLBUYER",
          name: "Mọi khách",
          discount_type: "FIXED",
          value_vnd: 10000,
          quota: 20,
        },
      })
    );
    assert.equal(resDefault.status, 201);
    assert.equal(capturedBodies[1].new_user_only, false);

    const badType = await postVoucher(
      makeReq("/api/seller/vouchers", {
        method: "POST",
        body: {
          code: "BADTYPE",
          discount_type: "FIXED",
          value_vnd: 10000,
          quota: 20,
          new_user_only: "false",
        },
      })
    );
    assert.equal(badType.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-B22: PUT /api/seller/vouchers/[id] forwards new_user_only only when provided and rejects non-boolean", async () => {
  const origFetch = globalThis.fetch;
  const capturedBodies = [];

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: SELLER_ID, role: "seller", shop_id: SHOP_ID, status: "ACTIVE" },
        });
      }
      if (url.pathname === "/api/v1/seller/site") {
        return jsonRes({ site: null }, 404);
      }
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      capturedBodies.push(parsed);
      return jsonRes({ voucher: { id: VOUCHER_ID, ...parsed } });
    };

    const resWithFlag = await putVoucher(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, {
        method: "PUT",
        body: { name: "Cập nhật", quota: 80, new_user_only: true },
      }),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(resWithFlag.status, 200);
    assert.equal(capturedBodies[0].new_user_only, true);

    const resOmitted = await putVoucher(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, {
        method: "PUT",
        body: { name: "Chỉ tăng lượt", quota: 90 },
      }),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(resOmitted.status, 200);
    assert.equal("new_user_only" in capturedBodies[1], false);

    const resBad = await putVoucher(
      makeReq(`/api/seller/vouchers/${VOUCHER_ID}`, {
        method: "PUT",
        body: { name: "Sai kiểu", new_user_only: "yes" },
      }),
      { params: Promise.resolve({ id: VOUCHER_ID }) }
    );
    assert.equal(resBad.status, 400);
  } finally {
    globalThis.fetch = origFetch;
  }
});
