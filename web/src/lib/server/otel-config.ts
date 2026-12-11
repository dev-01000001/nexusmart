// Pure OpenTelemetry runtime configuration resolver for the Next.js Node.js server (UC-OPS01).
// Zero SDK/network side effects so it can be unit-tested cleanly without starting exporters.

export interface WebOtelConfig {
  enabled: true;
  serviceName: string;
  endpoint: string;
  insecure: boolean;
}

const SCHEME_RE = /^https?:\/\//i;

/**
 * Resolve OpenTelemetry OTLP exporter settings from environment variables.
 * Returns `null` when `OTEL_EXPORTER_OTLP_ENDPOINT` is missing/blank so startup is a silent no-op.
 * Note: the `process.env.NEXT_RUNTIME === "nodejs"` check MUST stay as a literal expression in
 * `src/instrumentation.ts` so Next.js's webpack DefinePlugin can inline it for standalone builds.
 */
export function resolveWebOtelConfig(
  env: Record<string, string | undefined> = process.env
): WebOtelConfig | null {
  const rawEndpoint = (env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "").trim();
  if (!rawEndpoint) {
    return null;
  }

  const serviceName = (env.OTEL_SERVICE_NAME ?? "").trim() || "web";
  const rawInsecure = (env.OTEL_EXPORTER_OTLP_INSECURE ?? "").trim().toLowerCase();
  const hasScheme = SCHEME_RE.test(rawEndpoint);

  let insecure: boolean;
  let endpoint: string;

  if (rawInsecure === "true" || rawInsecure === "1") {
    insecure = true;
    endpoint = hasScheme ? rawEndpoint.replace(/^https:\/\//i, "http://") : `http://${rawEndpoint}`;
  } else if (rawInsecure === "false" || rawInsecure === "0") {
    insecure = false;
    endpoint = hasScheme
      ? rawEndpoint.replace(/^http:\/\//i, "https://")
      : `https://${rawEndpoint}`;
  } else if (hasScheme) {
    insecure = rawEndpoint.toLowerCase().startsWith("http://");
    endpoint = rawEndpoint;
  } else {
    // Match Go/Rust backend defaults: bare host:port (e.g. otel-collector:4317) uses plaintext gRPC.
    insecure = true;
    endpoint = `http://${rawEndpoint}`;
  }

  return {
    enabled: true,
    serviceName,
    endpoint,
    insecure,
  };
}
