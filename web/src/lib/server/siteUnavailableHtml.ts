// Self-contained Vietnamese HTML page for unavailable/suspended shop sites returned
// directly from middleware with HTTP 404 and no external asset dependencies.

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizeOrigin(rawOrigin: string): string {
  const cleaned = rawOrigin.trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // Fall back to relative links if origin is malformed.
  }
  return "";
}

/**
 * Renders the platform-styled Vietnamese unavailable storefront page.
 * Intentionally uses neutral wording for suspended, draft, and unknown hosts
 * so neither existence nor moderation reasons are disclosed.
 */
export function renderSiteUnavailableHtml(rootOrigin: string): string {
  const safeOrigin = sanitizeOrigin(rootOrigin);
  const homeHref = escapeHtmlAttr(safeOrigin ? `${safeOrigin}/` : "/");
  const shopsHref = escapeHtmlAttr(safeOrigin ? `${safeOrigin}/shops` : "/shops");

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Cửa hàng tạm ngưng hoạt động · NexusMart</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #02090a;
      --surface: #0a181a;
      --ink: #ffffff;
      --ink-2: #c5d0d2;
      --ink-3: #8a9b9e;
      --accent: #66ccd7;
      --border: rgba(255, 255, 255, 0.12);
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body {
      display: flex;
      flex-direction: column;
      min-height: 100svh;
      background:
        radial-gradient(ellipse 56% 44% at 50% 34%, rgba(102, 204, 215, 0.14), transparent 64%),
        var(--bg);
      color: var(--ink);
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
      line-height: 1.55;
    }
    header {
      width: 100%;
      border-bottom: 1px solid var(--border);
      padding: 18px 24px;
    }
    .header-inner {
      max-width: 1120px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      color: var(--ink);
      text-decoration: none;
      font-size: 16px;
      font-weight: 600;
      letter-spacing: -0.015em;
    }
    main {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 40px 20px 64px;
    }
    .card {
      width: 100%;
      max-width: 520px;
      border: 1px solid var(--border);
      border-radius: 20px;
      background: var(--surface);
      padding: 36px 28px;
      text-align: center;
    }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 4px 12px;
      border-radius: 999px;
      border: 1px solid rgba(102, 204, 215, 0.34);
      background: rgba(102, 204, 215, 0.1);
      color: var(--accent);
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      margin-bottom: 18px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: clamp(24px, 4.5vw, 32px);
      line-height: 1.2;
      font-weight: 600;
      letter-spacing: -0.02em;
      color: var(--ink);
    }
    p {
      margin: 0 0 28px;
      font-size: 15px;
      color: var(--ink-2);
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 12px;
    }
    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding: 0 24px;
      border-radius: 999px;
      background: var(--ink);
      color: var(--bg);
      text-decoration: none;
      font-size: 14px;
      font-weight: 600;
    }
    .btn-primary:hover { opacity: 0.92; }
    .btn-secondary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding: 0 20px;
      border-radius: 999px;
      border: 1px solid var(--border);
      color: var(--ink);
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
    }
    .btn-secondary:hover { background: rgba(255, 255, 255, 0.06); }
    footer {
      border-top: 1px solid var(--border);
      padding: 18px 24px;
      text-align: center;
      font-size: 13px;
      color: var(--ink-3);
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <a class="brand" href="${homeHref}">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 19V5L14.5 19V5" stroke="currentColor" stroke-width="2.1" stroke-linecap="square" stroke-linejoin="miter" />
          <path d="M19 5V19" stroke="#66ccd7" stroke-width="2.1" stroke-linecap="square" />
        </svg>
        <span>NexusMart</span>
      </a>
    </div>
  </header>
  <main>
    <section class="card" aria-labelledby="site-unavailable-title">
      <span class="eyebrow">Thông báo</span>
      <h1 id="site-unavailable-title">Cửa hàng tạm ngưng hoạt động</h1>
      <p>Cửa hàng này hiện không khả dụng hoặc đang tạm ngưng hoạt động. Bạn có thể xem các cửa hàng khác đang mở bán trên NexusMart.</p>
      <div class="actions">
        <a class="btn-primary" href="${shopsHref}">Xem danh sách cửa hàng</a>
        <a class="btn-secondary" href="${homeHref}">Về trang chủ</a>
      </div>
    </section>
  </main>
  <footer>Vận hành trên NexusMart</footer>
</body>
</html>`;
}
