import test from "node:test";
import assert from "node:assert/strict";
import {
  DELETED_CONTENT_TITLE,
  classifyOrderDetailErrorKind,
  resolveDeletedTargetState,
} from "./deletedTargetCopy.ts";

test("resolveDeletedTargetState returns clear deleted-content EmptyState copy for order, product, and generic targets", () => {
  const orderState = resolveDeletedTargetState("order");
  assert.equal(orderState.title, DELETED_CONTENT_TITLE);
  assert.equal(orderState.title, "Nội dung này không còn tồn tại");
  assert.equal(orderState.primaryAction.href, "/orders");
  assert.match(orderState.description, /Đơn hàng/);

  const productState = resolveDeletedTargetState("product");
  assert.equal(productState.title, "Nội dung này không còn tồn tại");
  assert.equal(productState.primaryAction.href, "/products");
  assert.match(productState.description, /Sản phẩm/);

  const genericState = resolveDeletedTargetState("generic");
  assert.equal(genericState.title, "Nội dung này không còn tồn tại");
  assert.equal(genericState.primaryAction.href, "/");
});

test("classifyOrderDetailErrorKind routes missing, forbidden, and malformed order IDs to not_found while keeping transient errors distinct", () => {
  assert.equal(classifyOrderDetailErrorKind("unauthenticated"), "redirect_login");
  assert.equal(classifyOrderDetailErrorKind("not_found"), "not_found");
  assert.equal(classifyOrderDetailErrorKind("forbidden"), "not_found");
  assert.equal(classifyOrderDetailErrorKind("invalid"), "not_found");
  assert.equal(classifyOrderDetailErrorKind("unavailable"), "error");
  assert.equal(classifyOrderDetailErrorKind("server"), "error");
  assert.equal(classifyOrderDetailErrorKind("rate_limited"), "error");
});
