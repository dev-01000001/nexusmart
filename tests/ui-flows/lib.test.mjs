import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { substituteRoutePlaceholders } from "./lib.mjs";

const ROUTES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "routes");
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe("substituteRoutePlaceholders", () => {
  it("replaces placeholders from object or Map and preserves static routes", () => {
    assert.equal(substituteRoutePlaceholders("/seller/orders", {}), "/seller/orders");
    assert.equal(
      substituteRoutePlaceholders("/seller/orders/{order}", { order: "ord-123" }),
      "/seller/orders/ord-123",
    );
    assert.equal(
      substituteRoutePlaceholders(
        "/seller/products/collections/{collection}",
        new Map([["collection", "col-456"]]),
      ),
      "/seller/products/collections/col-456",
    );
    assert.equal(
      substituteRoutePlaceholders("/seller/orders/{order}?tab=1", { order: "a/b c" }),
      "/seller/orders/a%2Fb%20c?tab=1",
    );
  });

  it("returns null when any placeholder is missing, empty, or inherited", () => {
    assert.equal(substituteRoutePlaceholders("/seller/orders/{order}", {}), null);
    assert.equal(substituteRoutePlaceholders("/seller/orders/{order}", { order: "   " }), null);
    assert.equal(substituteRoutePlaceholders("/a/{x}/b/{y}", { x: "1" }), null);
    assert.equal(substituteRoutePlaceholders("/seller/{toString}", {}), null);
  });
});

describe("routes/*.txt", () => {
  it("contains no hardcoded UUIDs", () => {
    const files = fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith(".txt")).sort();
    assert.ok(files.length > 0);
    for (const file of files) {
      const routes = fs
        .readFileSync(path.join(ROUTES_DIR, file), "utf8")
        .split(/\r?\n/)
        .map((l) => l.replace(/#.*/, "").trim())
        .filter(Boolean);
      for (const route of routes) {
        assert.equal(UUID_RE.test(route), false, `${file} contains hardcoded UUID: ${route}`);
      }
    }
  });
});
