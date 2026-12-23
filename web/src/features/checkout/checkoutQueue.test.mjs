import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_CHECKOUT_QUEUE_CHECK, toCheckoutQueueStatus } from "./checkoutQueue.ts";

test("toCheckoutQueueStatus keeps only the place and never polls faster than once a second", () => {
  assert.deepEqual(
    toCheckoutQueueStatus({
      status: "WAITING",
      position: 4,
      total_waiting: 9,
      retry_after_ms: 500,
      admission_token: "secret",
    }),
    { status: "WAITING", position: 4, total_waiting: 9, retry_after_ms: 1000 }
  );
});

test("an unknown answer ends the wait, so the page sends the order again", () => {
  assert.equal(toCheckoutQueueStatus(null).status, "NOT_IN_QUEUE");
  assert.equal(FIRST_CHECKOUT_QUEUE_CHECK.status, "WAITING");
});
