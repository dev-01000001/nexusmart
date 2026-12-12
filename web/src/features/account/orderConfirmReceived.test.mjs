// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/orderConfirmReceived.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIRM_RECEIVED_DIALOG_COPY,
  canCloseConfirmReceivedDialog,
  canOpenConfirmReceivedDialog,
} from "./orderConfirmReceived.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("L2: CONFIRM_RECEIVED_DIALOG_COPY explains completion, payout, no-return consequence, and follows glossary", () => {
  assert.equal(CONFIRM_RECEIVED_DIALOG_COPY.triggerLabel, "Đã nhận được hàng");
  assert.equal(CONFIRM_RECEIVED_DIALOG_COPY.title, "Xác nhận đã nhận được hàng?");
  assert.equal(CONFIRM_RECEIVED_DIALOG_COPY.cancelLabel, "Quay lại");
  assert.equal(CONFIRM_RECEIVED_DIALOG_COPY.confirmLabel, "Xác nhận đã nhận hàng");
  assert.equal(CONFIRM_RECEIVED_DIALOG_COPY.submittingLabel, "Đang xác nhận...");

  const desc = CONFIRM_RECEIVED_DIALOG_COPY.description;
  assert.ok(desc.includes("Hoàn tất"), "description must mention Hoàn tất");
  assert.ok(desc.includes("cửa hàng"), "description must use glossary term cửa hàng");
  assert.ok(
    desc.includes("không thể yêu cầu trả hàng/hoàn tiền"),
    "description must warn return/refund will no longer be available"
  );
  assert.ok(
    desc.includes("chọn Yêu cầu trả hàng/hoàn tiền"),
    "description must guide buyer to Yêu cầu trả hàng/hoàn tiền using 'chọn'"
  );
  assert.equal(/\bgian hàng\b|\bshop\b|\bbấm\b|\bnhấn\b/i.test(desc), false);
});

test("L2: canOpenConfirmReceivedDialog and canCloseConfirmReceivedDialog guard dialog transitions", () => {
  assert.equal(canOpenConfirmReceivedDialog({ canConfirmReceived: true }, false), true);
  assert.equal(canOpenConfirmReceivedDialog({ canConfirmReceived: true }, true), false);
  assert.equal(canOpenConfirmReceivedDialog({ canConfirmReceived: false }, false), false);
  assert.equal(canOpenConfirmReceivedDialog(null, false), false);
  assert.equal(canOpenConfirmReceivedDialog(undefined, false), false);

  assert.equal(canCloseConfirmReceivedDialog(false), true);
  assert.equal(canCloseConfirmReceivedDialog(true), false);
});

test("L2: OrderDetailClientView gates confirm-received behind AlertDialog instead of calling API directly", () => {
  const detailSrc = readFileSync(resolve(__dirname, "OrderDetailClientView.tsx"), "utf8");

  // Isolate the header trigger button block for "Đã nhận được hàng"
  const triggerStart = detailSrc.indexOf("{order.canConfirmReceived && (");
  const triggerEnd = detailSrc.indexOf(
    "{order.canRequestReturn && !returnRequest && (",
    triggerStart
  );
  assert.ok(triggerStart > 0 && triggerEnd > triggerStart, "locate confirm-received button block");
  const triggerBlock = detailSrc.slice(triggerStart, triggerEnd);

  // Old L2 bug: header button invoked handleConfirmReceived() directly on first click
  assert.equal(
    triggerBlock.includes("handleConfirmReceived"),
    false,
    "trigger button must open confirmation AlertDialog, not call handleConfirmReceived directly"
  );
  assert.ok(
    triggerBlock.includes("setConfirmReceivedOpen(true)"),
    "trigger button must open confirmReceivedOpen AlertDialog"
  );

  // Verify AlertDialog renders the confirmation copy and calls handleConfirmReceived only on confirm action
  const dialogStart = detailSrc.indexOf("open={confirmReceivedOpen && order.canConfirmReceived}");
  assert.ok(dialogStart > 0, "OrderDetailClientView must render confirm-received AlertDialog");
  const dialogEnd = detailSrc.indexOf("</AlertDialog>", dialogStart);
  assert.ok(dialogEnd > dialogStart, "locate closing </AlertDialog>");
  const dialogBlock = detailSrc.slice(dialogStart, dialogEnd);

  assert.ok(dialogBlock.includes("CONFIRM_RECEIVED_DIALOG_COPY.title"));
  assert.ok(dialogBlock.includes("CONFIRM_RECEIVED_DIALOG_COPY.description"));
  assert.ok(dialogBlock.includes("CONFIRM_RECEIVED_DIALOG_COPY.cancelLabel"));
  assert.ok(dialogBlock.includes("CONFIRM_RECEIVED_DIALOG_COPY.confirmLabel"));
  assert.ok(dialogBlock.includes("AlertDialogCancel"));
  assert.ok(dialogBlock.includes("AlertDialogAction"));
  assert.ok(dialogBlock.includes("handleConfirmReceived()"));
  assert.ok(dialogBlock.includes("disabled={confirming}"));

  // Orders list view must not expose an unguarded confirm-received call
  const listSrc = readFileSync(resolve(__dirname, "OrdersClientView.tsx"), "utf8");
  assert.equal(listSrc.includes("confirm-received"), false);
});
