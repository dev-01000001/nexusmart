import assert from "node:assert/strict";
import test from "node:test";
import {
  SSE_AUTH_PROBE_ERROR_THRESHOLD,
  decidePaymentSseErrorAction,
  extractActiveAwaitingTopupPaymentId,
  resolveOrderContinuePaymentHref,
  startPaymentSseLifecycle,
} from "./paymentSseLifecycle.ts";

function createFakeWindow() {
  let nextTimerId = 1;
  const timers = new Map();
  const pageHideListeners = new Set();
  const pageShowListeners = new Set();

  return {
    timers,
    pageHideListeners,
    pageShowListeners,
    windowObj: {
      addEventListener(type, listener) {
        if (type === "pagehide") pageHideListeners.add(listener);
        if (type === "pageshow") pageShowListeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === "pagehide") pageHideListeners.delete(listener);
        if (type === "pageshow") pageShowListeners.delete(listener);
      },
      setTimeout(fn, ms) {
        const id = nextTimerId++;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
    firePageHide(persisted = false) {
      for (const listener of Array.from(pageHideListeners)) {
        listener({ persisted });
      }
    },
    firePageShow(persisted = false) {
      for (const listener of Array.from(pageShowListeners)) {
        listener({ persisted });
      }
    },
    flushNextTimer() {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      timers.delete(id);
      entry.fn();
      return true;
    },
  };
}

test("Bug A: SSE error decision never triggers direct refresh and ignores closed/pagehide state", () => {
  // 1st disconnect while active: backoff reconnect only, NO direct refresh, NO immediate probe.
  const first = decidePaymentSseErrorAction({
    closed: false,
    consecutiveErrors: 0,
    probedDuringDisconnect: false,
  });
  assert.equal(first.action, "reconnect");
  assert.equal(first.shouldRefreshDirectly, false);
  assert.equal(first.shouldProbeViaApi, false);
  assert.equal(first.nextConsecutiveErrors, 1);
  assert.equal(first.nextProbedDuringDisconnect, false);
  assert.ok(first.delayMs >= 1000);

  // Repeated consecutive disconnect reaches threshold -> probe ONCE via regular api() GET (never direct refresh).
  const second = decidePaymentSseErrorAction({
    closed: false,
    consecutiveErrors: SSE_AUTH_PROBE_ERROR_THRESHOLD - 1,
    probedDuringDisconnect: false,
  });
  assert.equal(second.action, "reconnect");
  assert.equal(second.shouldRefreshDirectly, false);
  assert.equal(second.shouldProbeViaApi, true);
  assert.equal(second.nextProbedDuringDisconnect, true);

  // Subsequent error in the same disconnect streak does not spam api() probes.
  const third = decidePaymentSseErrorAction({
    closed: false,
    consecutiveErrors: second.nextConsecutiveErrors,
    probedDuringDisconnect: second.nextProbedDuringDisconnect,
  });
  assert.equal(third.action, "reconnect");
  assert.equal(third.shouldRefreshDirectly, false);
  assert.equal(third.shouldProbeViaApi, false);

  // Closed / pagehide / unmounted -> ignored completely.
  const closedDecision = decidePaymentSseErrorAction({
    closed: true,
    consecutiveErrors: 0,
    probedDuringDisconnect: false,
  });
  assert.equal(closedDecision.action, "ignore");
  assert.equal(closedDecision.shouldRefreshDirectly, false);
  assert.equal(closedDecision.shouldProbeViaApi, false);
});

test("Bug A: startPaymentSseLifecycle backs off, probes via api() only after repeated failures, and suppresses errors on pagehide/unmount", () => {
  // 1. Repeated disconnects -> backoff reconnect + single api() probe; onopen resets streak.
  {
    const fake = createFakeWindow();
    const sources = [];
    let probeCount = 0;
    let disconnectCount = 0;
    let connectCount = 0;

    const ctl = startPaymentSseLifecycle({
      windowObj: fake.windowObj,
      createSource: () => {
        const s = {
          onopen: null,
          onerror: null,
          closed: false,
          close() {
            this.closed = true;
          },
        };
        sources.push(s);
        return s;
      },
      onConnected: () => {
        connectCount += 1;
      },
      onDisconnected: () => {
        disconnectCount += 1;
      },
      onProbeViaApi: () => {
        probeCount += 1;
      },
    });

    assert.equal(sources.length, 1);
    sources[0].onerror?.();
    assert.equal(sources[0].closed, true);
    assert.equal(disconnectCount, 1);
    assert.equal(probeCount, 0, "first SSE error must NOT probe or refresh");
    assert.equal(fake.timers.size, 1);

    // Reconnect fires -> 2nd consecutive error triggers ONE api() probe.
    assert.equal(fake.flushNextTimer(), true);
    assert.equal(sources.length, 2);
    sources[1].onerror?.();
    assert.equal(probeCount, 1, "2nd consecutive SSE error probes via regular api() GET");

    // 3rd consecutive error does not duplicate probes.
    assert.equal(fake.flushNextTimer(), true);
    sources[2].onerror?.();
    assert.equal(probeCount, 1);

    // Successful reconnect resets streak cleanly.
    assert.equal(fake.flushNextTimer(), true);
    sources[3].onopen?.();
    assert.equal(connectCount, 1);

    ctl.dispose();
    assert.equal(fake.pageHideListeners.size, 0);
  }

  // 2. Navigating away (`pagehide`): closes stream, cancels timers, and ignores late onerror.
  {
    const fake = createFakeWindow();
    const sources = [];
    let probeCount = 0;
    let disconnectCount = 0;

    const ctl = startPaymentSseLifecycle({
      windowObj: fake.windowObj,
      createSource: () => {
        const s = {
          onopen: null,
          onerror: null,
          closed: false,
          close() {
            this.closed = true;
          },
        };
        sources.push(s);
        return s;
      },
      onDisconnected: () => {
        disconnectCount += 1;
      },
      onProbeViaApi: () => {
        probeCount += 1;
      },
    });

    assert.equal(sources.length, 1);
    fake.firePageHide();
    assert.equal(sources[0].closed, true);
    // Browser aborts the in-flight EventSource after pagehide and fires onerror.
    sources[0].onerror?.();
    assert.equal(disconnectCount, 0, "pagehide must suppress SSE disconnect handling");
    assert.equal(probeCount, 0, "pagehide must never trigger probe/refresh");
    assert.equal(fake.timers.size, 0, "pagehide must not schedule reconnects");

    ctl.dispose();
  }

  // 3. Component unmount (`dispose`): closes stream, clears pending timer, and ignores late onerror.
  {
    const fake = createFakeWindow();
    const sources = [];
    let probeCount = 0;
    let disconnectCount = 0;

    const ctl = startPaymentSseLifecycle({
      windowObj: fake.windowObj,
      createSource: () => {
        const s = {
          onopen: null,
          onerror: null,
          closed: false,
          close() {
            this.closed = true;
          },
        };
        sources.push(s);
        return s;
      },
      onDisconnected: () => {
        disconnectCount += 1;
      },
      onProbeViaApi: () => {
        probeCount += 1;
      },
    });

    sources[0].onerror?.();
    assert.equal(fake.timers.size, 1);
    ctl.dispose();
    assert.equal(fake.timers.size, 0, "dispose must clear pending reconnect timer");
    sources[0].onerror?.();
    assert.equal(disconnectCount, 1, "late onerror after unmount must be ignored");
    assert.equal(probeCount, 0);
    assert.equal(fake.pageHideListeners.size, 0);
    assert.equal(fake.pageShowListeners.size, 0);
  }
});

test("Run6 bfcache: pagehide -> pageshow(persisted=true) reconnects & resumes; pageshow(persisted=false) is a no-op", () => {
  const makeSourceFactory = (sources) => () => {
    const s = {
      onopen: null,
      onerror: null,
      closed: false,
      close() {
        this.closed = true;
      },
    };
    sources.push(s);
    return s;
  };

  // 1. Initial pageshow(persisted=false) does nothing; pagehide -> pageshow(persisted=true)
  //    resumes with a fresh EventSource, triggers onResume once, and re-enables error handling.
  {
    const fake = createFakeWindow();
    const sources = [];
    let resumeCount = 0;
    let disconnectCount = 0;
    let probeCount = 0;

    const ctl = startPaymentSseLifecycle({
      windowObj: fake.windowObj,
      createSource: makeSourceFactory(sources),
      onDisconnected: () => {
        disconnectCount += 1;
      },
      onProbeViaApi: () => {
        probeCount += 1;
      },
      onResume: () => {
        resumeCount += 1;
      },
    });

    assert.equal(sources.length, 1);

    // Non-bfcache pageshow (e.g. initial load) must be a no-op.
    fake.firePageShow(false);
    assert.equal(sources.length, 1);
    assert.equal(resumeCount, 0);

    // User switches to banking app / navigates away (bfcache save).
    fake.firePageHide(true);
    assert.equal(sources[0].closed, true);
    sources[0].onerror?.();
    assert.equal(disconnectCount, 0);
    assert.equal(probeCount, 0);
    assert.equal(fake.timers.size, 0);

    // Non-persisted pageshow while hidden must still do nothing.
    fake.firePageShow(false);
    assert.equal(sources.length, 1);
    assert.equal(resumeCount, 0);

    // Browser restores page from bfcache (pageshow with persisted=true).
    fake.firePageShow(true);
    assert.equal(resumeCount, 1, "bfcache restore must trigger onResume to refresh payment state");
    assert.equal(sources.length, 2, "bfcache restore must open a fresh EventSource");
    assert.equal(sources[1].closed, false);

    // Subsequent disconnect on the resumed stream works normally again (backoff, no direct refresh).
    sources[1].onerror?.();
    assert.equal(disconnectCount, 1);
    assert.equal(probeCount, 0);
    assert.equal(fake.timers.size, 1);

    ctl.dispose();
    assert.equal(fake.pageHideListeners.size, 0);
    assert.equal(fake.pageShowListeners.size, 0);
  }

  // 2. Terminal payment does NOT reconnect even on pageshow(persisted=true).
  {
    const fake = createFakeWindow();
    const sources = [];
    let resumeCount = 0;

    const ctl = startPaymentSseLifecycle({
      windowObj: fake.windowObj,
      createSource: makeSourceFactory(sources),
      onProbeViaApi: () => {},
      onResume: () => {
        resumeCount += 1;
      },
    });

    assert.equal(sources.length, 1);
    ctl.markTerminal();
    fake.firePageHide(true);
    fake.firePageShow(true);
    assert.equal(
      sources.length,
      1,
      "terminal payment must stay permanently stopped across bfcache"
    );
    assert.equal(resumeCount, 0);

    ctl.dispose();
  }
});

test("Bug D: resolveOrderContinuePaymentHref points header CTA to awaiting top-up payment when active", () => {
  const activeTopupId = extractActiveAwaitingTopupPaymentId({
    status: "PENDING",
    awaiting_topup: {
      topup_payment_id: "pay-topup-13k",
      shortfall_vnd: 13_000,
    },
  });
  assert.equal(activeTopupId, "pay-topup-13k");
  assert.equal(
    resolveOrderContinuePaymentHref({
      orderId: "ord-213",
      paymentId: "pay-orig-213",
      awaitingTopupPaymentId: activeTopupId,
    }),
    "/checkout/pending/pay-topup-13k?order=ord-213"
  );

  // Paid/terminal or absent awaiting_topup falls back to original order paymentId.
  assert.equal(
    extractActiveAwaitingTopupPaymentId({
      status: "SUCCEEDED",
      awaiting_topup: { topup_payment_id: "pay-topup-13k", shortfall_vnd: 13_000 },
    }),
    null
  );
  assert.equal(
    resolveOrderContinuePaymentHref({
      orderId: "ord-213",
      paymentId: "pay-orig-213",
      awaitingTopupPaymentId: null,
    }),
    "/checkout/pending/pay-orig-213?order=ord-213"
  );
});
