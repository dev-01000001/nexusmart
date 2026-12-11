import type { NextConfig } from "next";
import { resolveChatWsOrigin } from "./src/lib/server/config";

const chatWsOrigin = resolveChatWsOrigin();
const connectSrc = chatWsOrigin ? `'self' ${chatWsOrigin}` : "'self'";

const nextConfig: NextConfig = {
  // Each worker/CI job may build into its own dir (e.g. NEXT_DIST_DIR=.next-qa)
  // so parallel builds never overwrite a running `next start`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: "standalone",
  serverExternalPackages: [
    "@opentelemetry/api",
    "@opentelemetry/context-async-hooks",
    "@opentelemetry/core",
    "@opentelemetry/exporter-trace-otlp-grpc",
    "@opentelemetry/resources",
    "@opentelemetry/sdk-trace",
    "@grpc/grpc-js",
  ],
  images: {
    unoptimized: true,
  },
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // Apply site-wide minimal CSP only to non-/api and non-/media routes so BFF routes such as
        // /api/shipping/labels/:code and /media/* preserve their own strict Content-Security-Policy.
        source: "/((?!api(?:/|$)|media(?:/|$)).*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' https: data: blob:; connect-src ${connectSrc}`,
          },
        ],
      },
      {
        source: "/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      {
        source: "/s/:host/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
