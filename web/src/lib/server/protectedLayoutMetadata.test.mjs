import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

const state = setupRouteTestLoader();

const {
  ADMIN_ROLES,
  ROOT_NOT_FOUND_LAYOUT_METADATA,
  ROOT_NOT_FOUND_METADATA,
  ROOT_NOT_FOUND_TITLE,
  SELLER_PORTAL_ROLES,
  resolveProtectedLayoutMetadata,
} = await import("./session.ts");

const SELLER_ALLOWED_METADATA = {
  title: {
    default: "Kênh Người Bán",
    template: "%s · Kênh Người Bán · NexusMart",
  },
};

const ADMIN_ALLOWED_METADATA = {
  title: {
    default: "Quản trị",
    template: "%s · Quản trị · NexusMart",
  },
};

const originalFetch = globalThis.fetch;

function mockUsersMe(role, status = 200) {
  state.cookieJar.clear();
  state.cookieJar.set("nm_at", "test-access-token");
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (!href.includes("/api/v1/users/me")) {
      throw new Error(`Unexpected fetch: ${href}`);
    }
    if (status !== 200) {
      return new Response(JSON.stringify({ error: "gateway error" }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        user: {
          id: `user-${role}`,
          full_name: `User ${role}`,
          email: `${role}@nexusmart.local`,
          role,
          status: "ACTIVE",
          shop_id: role === "seller" ? "shop-1" : "",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
}

describe("Root 404 & protected layout metadata resolution", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
    state.cookieJar.clear();
  });

  it("ROOT_NOT_FOUND_METADATA uses exact absolute title and layout 404 template has no %s placeholder", () => {
    assert.equal(ROOT_NOT_FOUND_TITLE, "Không tìm thấy trang · NexusMart");
    assert.deepEqual(ROOT_NOT_FOUND_METADATA, {
      title: { absolute: "Không tìm thấy trang · NexusMart" },
    });
    assert.deepEqual(ROOT_NOT_FOUND_LAYOUT_METADATA, {
      title: {
        default: "Không tìm thấy trang",
        template: "Không tìm thấy trang · NexusMart",
      },
    });
    const template = ROOT_NOT_FOUND_LAYOUT_METADATA.title.template;
    assert.equal(template.includes("%s"), false);
    assert.equal(template.replace(/%s/g, "Tổng quan"), "Không tìm thấy trang · NexusMart");
    assert.equal(template.replace(/%s/g, "Sản phẩm"), "Không tìm thấy trang · NexusMart");
    assert.equal(template.replace(/%s/g, "Duyệt cửa hàng"), "Không tìm thấy trang · NexusMart");
  });

  it("returns ROOT_NOT_FOUND_LAYOUT_METADATA when admin staff opens seller routes", async () => {
    for (const role of ["admin", "super_admin", "moderator", "cskh", "accountant", "ops"]) {
      mockUsersMe(role);
      const meta = await resolveProtectedLayoutMetadata(
        SELLER_PORTAL_ROLES,
        SELLER_ALLOWED_METADATA
      );
      assert.equal(
        meta,
        ROOT_NOT_FOUND_LAYOUT_METADATA,
        `expected 404 layout metadata for ${role} on seller layout`
      );
    }
  });

  it("returns seller metadata for seller and buyer roles on seller layout", async () => {
    for (const role of ["seller", "buyer"]) {
      mockUsersMe(role);
      const meta = await resolveProtectedLayoutMetadata(
        SELLER_PORTAL_ROLES,
        SELLER_ALLOWED_METADATA
      );
      assert.equal(meta, SELLER_ALLOWED_METADATA, `expected seller metadata for ${role}`);
    }
  });

  it("returns ROOT_NOT_FOUND_LAYOUT_METADATA when seller or buyer opens admin routes", async () => {
    for (const role of ["seller", "buyer"]) {
      mockUsersMe(role);
      const meta = await resolveProtectedLayoutMetadata(ADMIN_ROLES, ADMIN_ALLOWED_METADATA);
      assert.equal(
        meta,
        ROOT_NOT_FOUND_LAYOUT_METADATA,
        `expected 404 layout metadata for ${role} on admin layout`
      );
    }
  });

  it("returns admin metadata for all admin staff roles on admin layout", async () => {
    for (const role of ["admin", "super_admin", "moderator", "cskh", "accountant", "ops"]) {
      mockUsersMe(role);
      const meta = await resolveProtectedLayoutMetadata(ADMIN_ROLES, ADMIN_ALLOWED_METADATA);
      assert.equal(meta, ADMIN_ALLOWED_METADATA, `expected admin metadata for ${role}`);
    }
  });

  it("preserves allowedMetadata when unauthenticated or when gateway fails transiently", async () => {
    state.cookieJar.clear();
    const anonMeta = await resolveProtectedLayoutMetadata(ADMIN_ROLES, ADMIN_ALLOWED_METADATA);
    assert.equal(anonMeta, ADMIN_ALLOWED_METADATA);

    mockUsersMe("admin", 503);
    const errMeta = await resolveProtectedLayoutMetadata(
      SELLER_PORTAL_ROLES,
      SELLER_ALLOWED_METADATA
    );
    assert.equal(errMeta, SELLER_ALLOWED_METADATA);
  });
});
