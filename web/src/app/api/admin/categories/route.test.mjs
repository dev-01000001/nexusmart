// Unit tests for POST /api/admin/categories and PUT /api/admin/categories/[id] (v-01).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/categories/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const { cookieJar } = setupRouteTestLoader();

const { POST } = await import("./route.ts");
const { PUT } = await import("./[id]/route.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeMutateReq(method, url, body) {
  const req = new Request(url, {
    method,
    headers: {
      host: "nexusmart.localhost",
      origin: "http://nexusmart.localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(url) });
  return req;
}

function installGatewayMock(role, existingCategories = []) {
  const origFetch = globalThis.fetch;
  const calls = [];
  cookieJar.clear();
  cookieJar.set("nm_at", `token-${role}`);

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, pathname: url.pathname, body });

    if (url.pathname === "/api/v1/users/me") {
      return jsonRes({
        user: { id: `user-${role}`, role, status: "ACTIVE" },
      });
    }
    if (url.pathname === "/api/v1/admin/categories" && method === "GET") {
      return jsonRes({ categories: existingCategories });
    }
    if (url.pathname === "/api/v1/admin/categories" && method === "POST") {
      return jsonRes(
        {
          category: {
            id: "cat-new-1",
            name: body?.name ?? "",
            slug: body?.slug ?? "",
            parent_id: body?.parent_id ?? "",
            commission_rate_bps: body?.commission_rate_bps ?? 500,
            sort_order: body?.sort_order ?? 0,
            is_prohibited: Boolean(body?.is_prohibited),
          },
        },
        201
      );
    }
    if (url.pathname.startsWith("/api/v1/admin/categories/") && method === "PUT") {
      const id = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const existing = existingCategories.find((c) => c.id === id);
      return jsonRes({
        category: {
          id,
          name: body?.name ?? existing?.name ?? "",
          slug: body?.slug ?? existing?.slug ?? "",
          parent_id: body?.parent_id ?? "",
          commission_rate_bps:
            body?.commission_rate_bps !== undefined
              ? body.commission_rate_bps
              : (existing?.commission_rate_bps ?? 500),
          sort_order: body?.sort_order ?? 0,
          is_prohibited: Boolean(body?.is_prohibited),
        },
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: "unexpected route" } }, 404);
  };

  return {
    calls,
    restore() {
      globalThis.fetch = origFetch;
    },
  };
}

test("v-01 POST /api/admin/categories blocks moderator and ops from setting non-default commission_rate_bps", async () => {
  for (const role of ["moderator", "ops"]) {
    const mock = installGatewayMock(role);
    try {
      for (const badBps of [0, 250, 1200, 10000]) {
        const res = await POST(
          makeMutateReq("POST", "http://nexusmart.localhost/api/admin/categories", {
            name: "Gốm sứ thử",
            slug: "gom-su-thu",
            parent_id: "",
            commission_rate_bps: badBps,
            sort_order: 10,
            is_prohibited: false,
          })
        );
        assert.equal(res.status, 403, `${role} creating with bps=${badBps} must return 403`);
      }
      assert.equal(
        mock.calls.some((c) => c.pathname === "/api/v1/admin/categories" && c.method === "POST"),
        false,
        `${role} must be rejected at BFF before calling gateway POST`
      );

      // Omitted commission_rate_bps succeeds (uses default 500).
      const okOmit = await POST(
        makeMutateReq("POST", "http://nexusmart.localhost/api/admin/categories", {
          name: "Gốm sứ mặc định",
          slug: "gom-su-mac-dinh",
          parent_id: "",
          sort_order: 10,
          is_prohibited: false,
        })
      );
      assert.equal(okOmit.status, 201, `${role} creating without commission_rate_bps must succeed`);

      // Explicit default 500 bps also succeeds.
      const okDefault = await POST(
        makeMutateReq("POST", "http://nexusmart.localhost/api/admin/categories", {
          name: "Gốm sứ 500",
          slug: "gom-su-500",
          parent_id: "",
          commission_rate_bps: 500,
          sort_order: 10,
          is_prohibited: false,
        })
      );
      assert.equal(okDefault.status, 201, `${role} creating with default 500 bps must succeed`);
    } finally {
      mock.restore();
    }
  }
});

test("v-01 PUT /api/admin/categories/[id] blocks moderator and ops from changing commission_rate_bps while allowing rename", async () => {
  const existing = [
    {
      id: "cat-1",
      name: "Thời trang",
      slug: "thoi-trang",
      parent_id: "",
      commission_rate_bps: 500,
      sort_order: 1,
      is_prohibited: false,
    },
  ];
  const ctx = { params: Promise.resolve({ id: "cat-1" }) };

  for (const role of ["moderator", "ops"]) {
    const mock = installGatewayMock(role, existing);
    try {
      for (const badBps of [0, 800, 10000]) {
        const res = await PUT(
          makeMutateReq("PUT", "http://nexusmart.localhost/api/admin/categories/cat-1", {
            name: "Thời trang mới",
            slug: "thoi-trang-moi",
            parent_id: "",
            commission_rate_bps: badBps,
            sort_order: 1,
            is_prohibited: false,
          }),
          ctx
        );
        assert.equal(res.status, 403, `${role} changing bps to ${badBps} must return 403`);
      }
      assert.equal(
        mock.calls.some((c) => c.method === "PUT"),
        false,
        `${role} fee change must be rejected at BFF before calling gateway PUT`
      );

      // Renaming without commission_rate_bps succeeds.
      const okRename = await PUT(
        makeMutateReq("PUT", "http://nexusmart.localhost/api/admin/categories/cat-1", {
          name: "Thời trang Nam",
          slug: "thoi-trang-nam",
          parent_id: "",
          sort_order: 2,
          is_prohibited: false,
        }),
        ctx
      );
      assert.equal(okRename.status, 200, `${role} renaming without commission_rate_bps must succeed`);
      const lastPut = mock.calls.filter((c) => c.method === "PUT").pop();
      assert.equal(
        "commission_rate_bps" in (lastPut?.body ?? {}),
        false,
        "omitted commission_rate_bps must stay omitted in gateway PUT payload"
      );

      // Renaming with unchanged commission_rate_bps (500) succeeds.
      const okSameBps = await PUT(
        makeMutateReq("PUT", "http://nexusmart.localhost/api/admin/categories/cat-1", {
          name: "Thời trang Nữ",
          slug: "thoi-trang-nu",
          parent_id: "",
          commission_rate_bps: 500,
          sort_order: 2,
          is_prohibited: false,
        }),
        ctx
      );
      assert.equal(okSameBps.status, 200, `${role} updating with unchanged 500 bps must succeed`);
    } finally {
      mock.restore();
    }
  }
});

test("v-01 admin can change commission_rate_bps while accountant is denied on category CRUD", async () => {
  const existing = [
    {
      id: "cat-1",
      name: "Thời trang",
      slug: "thoi-trang",
      parent_id: "",
      commission_rate_bps: 500,
      sort_order: 1,
      is_prohibited: false,
    },
  ];
  const ctx = { params: Promise.resolve({ id: "cat-1" }) };

  const adminMock = installGatewayMock("admin", existing);
  try {
    const createRes = await POST(
      makeMutateReq("POST", "http://nexusmart.localhost/api/admin/categories", {
        name: "Đồ điện tử",
        slug: "do-dien-tu",
        parent_id: "",
        commission_rate_bps: 750,
        sort_order: 5,
        is_prohibited: false,
      })
    );
    assert.equal(createRes.status, 201);

    const updateRes = await PUT(
      makeMutateReq("PUT", "http://nexusmart.localhost/api/admin/categories/cat-1", {
        name: "Thời trang Cao cấp",
        slug: "thoi-trang-cao-cap",
        parent_id: "",
        commission_rate_bps: 800,
        sort_order: 1,
        is_prohibited: false,
      }),
      ctx
    );
    assert.equal(updateRes.status, 200);
  } finally {
    adminMock.restore();
  }

  const accMock = installGatewayMock("accountant", existing);
  try {
    const createRes = await POST(
      makeMutateReq("POST", "http://nexusmart.localhost/api/admin/categories", {
        name: "Danh mục Kế toán",
        slug: "danh-muc-ke-toan",
        parent_id: "",
        commission_rate_bps: 500,
        sort_order: 1,
        is_prohibited: false,
      })
    );
    assert.equal(createRes.status, 403);

    const updateRes = await PUT(
      makeMutateReq("PUT", "http://nexusmart.localhost/api/admin/categories/cat-1", {
        name: "Thời trang Kế toán",
        slug: "thoi-trang",
        parent_id: "",
        commission_rate_bps: 650,
        sort_order: 1,
        is_prohibited: false,
      }),
      ctx
    );
    assert.equal(updateRes.status, 403);
  } finally {
    accMock.restore();
  }
});
