// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/components/app/chartTicks.ta1712.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { formatCompactVnd, formatInt } from "../../lib/format.ts";
import { computeChartLeftPad, computeRoundTicks } from "./chartTicks.ts";

test("computeRoundTicks(0, 1) returns strictly increasing unique integer ticks", () => {
  const ticks = computeRoundTicks(0, 1, 4);
  assert.ok(ticks.length >= 2);
  assert.ok(ticks[0] <= 0);
  assert.ok(ticks[ticks.length - 1] >= 1);
  for (let i = 0; i < ticks.length; i++) {
    assert.ok(Number.isInteger(ticks[i]), `tick ${ticks[i]} should be an integer`);
    if (i > 0) {
      assert.ok(ticks[i] > ticks[i - 1], `ticks should strictly increase: ${ticks}`);
    }
  }
  const formatted = ticks.map((v) => `${Math.trunc(v)}₫`);
  assert.equal(new Set(formatted).size, formatted.length);
});

test("computeRoundTicks(0, 10) avoids fractional 2.5 steps for counts and VND", () => {
  const ticks = computeRoundTicks(0, 10, 4);
  for (const tick of ticks) {
    assert.ok(Number.isInteger(tick), `tick ${tick} should be an integer`);
  }
  assert.equal(new Set(ticks).size, ticks.length);
});

test("computeRoundTicks(0, 1_000_000) keeps the round ticks as before", () => {
  const ticks = computeRoundTicks(0, 1_000_000, 4);
  assert.deepEqual(ticks, [0, 250_000, 500_000, 750_000, 1_000_000, 1_250_000]);
});

test("computeChartLeftPad leaves room for short VND ticks and long compact labels", () => {
  assert.ok(computeChartLeftPad(["0₫", "1₫", "2₫"]) >= 52);
  assert.ok(computeChartLeftPad(["0₫", "750k₫", "1,3 tr₫"]) >= 7 * 8 + 18);
});

test("no two axis ticks print the same label, for counts or VND", () => {
  const maxima = [];
  for (let max = 0; max <= 2_000; max++) maxima.push(max);
  for (let max = 2_000; max <= 5_000_000_000; max = Math.ceil(max * 1.07)) maxima.push(max);
  for (const max of maxima) {
    const ticks = computeRoundTicks(0, max, 4);
    for (const format of [formatInt, formatCompactVnd]) {
      const labels = ticks.map(format);
      assert.equal(new Set(labels).size, labels.length, `max ${max}: ${labels.join(" | ")}`);
    }
  }
});
