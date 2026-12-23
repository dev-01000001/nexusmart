import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SLO_RULES_PATH = path.join(__dirname, "rules", "slo.yml");
const TRAFFIC_DASHBOARD_PATH = path.join(
  __dirname,
  "..",
  "grafana",
  "dashboards",
  "traffic-logs.json"
);
const AIOPS_DETECTOR_PATH = path.join(
  __dirname,
  "..",
  "..",
  "..",
  "services",
  "aiops",
  "src",
  "detector.rs"
);

const SERVER_ERROR_CODE_REGEX =
  "Internal|Unavailable|DeadlineExceeded|Unknown|Aborted|ResourceExhausted";

function extractMetricSelectors(text, metricName) {
  const re = new RegExp(`\\b${metricName}(?:\\{([^}]*)\\})?`, "g");
  const matches = [];
  for (const m of text.matchAll(re)) {
    matches.push({ full: m[0], labels: m[1] ?? "" });
  }
  return matches;
}

describe("UC-OPS07 SLO Prometheus rules & error ratio dashboard", () => {
  const sloText = fs
    .readFileSync(SLO_RULES_PATH, "utf8")
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");

  it("matches AIOps detector server-side gRPC error code filter", () => {
    const detectorText = fs.readFileSync(AIOPS_DETECTOR_PATH, "utf8");
    assert.ok(
      detectorText.includes(`code=~"${SERVER_ERROR_CODE_REGEX}"`),
      "AIOps detector should still define the canonical server error code regex"
    );
  });

  it("filters every grpc_errors_total selector in slo.yml to server-side codes and job=nexusmart-services", () => {
    const selectors = extractMetricSelectors(sloText, "grpc_errors_total");
    assert.equal(selectors.length, 7, "expected 7 grpc_errors_total selectors in slo.yml");
    for (const sel of selectors) {
      assert.ok(
        sel.labels.includes(`code=~"${SERVER_ERROR_CODE_REGEX}"`),
        `grpc_errors_total selector missing server-side code filter: ${sel.full}`
      );
      assert.ok(
        sel.labels.includes('job="nexusmart-services"'),
        `grpc_errors_total selector missing job="nexusmart-services" (prevents OTel double-count): ${sel.full}`
      );
    }
  });

  it("filters all HTTP and gRPC RED recording selectors in slo.yml to job=nexusmart-services", () => {
    for (const metric of [
      "http_requests_total",
      "http_request_duration_seconds_bucket",
      "grpc_requests_total",
      "grpc_request_duration_seconds_bucket",
    ]) {
      const selectors = extractMetricSelectors(sloText, metric);
      assert.ok(selectors.length > 0, `expected ${metric} selectors in slo.yml`);
      for (const sel of selectors) {
        assert.ok(
          sel.labels.includes('job="nexusmart-services"'),
          `${metric} selector missing job="nexusmart-services": ${sel.full}`
        );
      }
    }
  });

  it("filters the gRPC error ratio panel in traffic-logs.json to server-side codes and job=nexusmart-services", () => {
    const dashboard = JSON.parse(fs.readFileSync(TRAFFIC_DASHBOARD_PATH, "utf8"));
    const panel = dashboard.panels.flatMap((p) => p.panels ?? [p]).find((p) => p.title === "Tỷ lệ lỗi gRPC");
    assert.ok(panel, "Tỷ lệ lỗi gRPC panel must exist in traffic-logs.json");
    const expr = panel.targets[0].expr;
    const selectors = extractMetricSelectors(expr, "grpc_errors_total");
    assert.equal(selectors.length, 1);
    assert.ok(
      selectors[0].labels.includes(`code=~"${SERVER_ERROR_CODE_REGEX}"`),
      `dashboard gRPC Error Ratio missing server-side code filter: ${expr}`
    );
    assert.ok(
      selectors[0].labels.includes('job="nexusmart-services"'),
      `dashboard gRPC Error Ratio missing job="nexusmart-services": ${expr}`
    );
  });

  it("covers web availability (5xx + transport error), latency p95, and no-data in slo.yml", () => {
    assert.ok(
      sloText.includes('status=~"5..|error"'),
      'slo.yml HTTP error recording rules should include both 5xx and web "error" status class'
    );
    assert.ok(
      sloText.includes('service="web"'),
      'slo.yml must include latency and no-data SLO coverage for service="web"'
    );
    assert.ok(
      sloText.includes('absent(up{job="nexusmart-services", service="web"})'),
      "NexusMartServiceNoData must monitor web"
    );
  });

  it("judges memory per container, so the old and new pods of a rollout are not added up", () => {
    const expr = sloText.match(/alert: NexusMartHighMemory\s+expr: (.+)/)?.[1] ?? "";
    assert.match(expr, /^max by \(service\) \(container_memory_working_set_bytes\{/);
  });
});
