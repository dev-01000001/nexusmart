import http from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const DEFAULT_PORT = 8099;
const DEFAULT_API_BASE_URL = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_MS = 250;
const MAX_STORED_ALERTS = 200;
const MAX_BODY_BYTES = 1024 * 1024;
const TELEGRAM_MAX_MESSAGE_LEN = 4000;
const DEFAULT_GRAFANA_URL = "https://grafana.nexusmartai.store";
const DEFAULT_SITE_ROOT_DOMAIN = "nexusmartai.store";

const PLACEHOLDER_VALUES = new Set([
  "mock",
  "changeme",
  "change-me",
  "change_me",
  "placeholder",
  "dummy",
  "fake",
  "none",
  "null",
  "unset",
  "test",
  "your_bot_token",
  "your-bot-token",
  "your_chat_id",
  "your-chat-id",
  "telegram_bot_token",
  "telegram_chat_id",
]);

function isPlaceholder(value) {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_VALUES.has(lower)) return true;
  if (lower.startsWith("<") || lower.startsWith("replace")) return true;
  return false;
}

export function isLiveTelegramConfigured(botToken, chatId) {
  return !isPlaceholder(botToken) && !isPlaceholder(chatId);
}

export function maskSecret(input, secretToken = "") {
  let out = typeof input === "string" ? input : String(input ?? "");
  if (secretToken && secretToken.trim()) {
    out = out.split(secretToken.trim()).join("[REDACTED]");
  }
  out = out.replace(/\/bot[^/\s?#]+/gi, "/bot[REDACTED]");
  out = out.replace(/\bbot\d+:[A-Za-z0-9_-]{8,}/gi, "bot[REDACTED]");
  out = out.replace(/\b\d{6,}:[A-Za-z0-9_-]{16,}/g, "[REDACTED]");
  return out;
}

function normalizeAlerts(payload) {
  if (payload && Array.isArray(payload.alerts) && payload.alerts.length > 0) {
    return {
      status: String(payload.status || payload.alerts[0]?.status || "firing").toLowerCase(),
      receiver: String(payload.receiver || "telegram-relay"),
      alerts: payload.alerts.map((a) => ({
        status: String(a?.status || payload.status || "firing").toLowerCase(),
        labels: a?.labels && typeof a.labels === "object" ? a.labels : {},
        annotations: a?.annotations && typeof a.annotations === "object" ? a.annotations : {},
        startsAt: a?.startsAt || "",
        endsAt: a?.endsAt || "",
      })),
    };
  }

  // Direct alert JSON fallback (e.g. from AIOps or ad-hoc tests)
  const labels = {
    ...(payload?.labels && typeof payload.labels === "object" ? payload.labels : {}),
  };
  if (payload?.alertname && !labels.alertname) labels.alertname = String(payload.alertname);
  if (payload?.service && !labels.service) labels.service = String(payload.service);
  if (payload?.severity && !labels.severity) labels.severity = String(payload.severity);

  const annotations = {
    ...(payload?.annotations && typeof payload.annotations === "object" ? payload.annotations : {}),
  };
  if (payload?.summary && !annotations.summary) annotations.summary = String(payload.summary);
  if (payload?.title && !annotations.summary) annotations.summary = String(payload.title);
  if (payload?.description && !annotations.description) {
    annotations.description = String(payload.description);
  }
  if (payload?.message && !annotations.description) {
    annotations.description = String(payload.message);
  }
  if (payload?.text && !annotations.description) annotations.description = String(payload.text);

  return {
    status: String(payload?.status || "firing").toLowerCase(),
    receiver: String(payload?.receiver || "direct"),
    alerts: [
      {
        status: String(payload?.status || "firing").toLowerCase(),
        labels,
        annotations,
        startsAt: payload?.startsAt || new Date().toISOString(),
        endsAt: payload?.endsAt || "",
      },
    ],
  };
}

// "effect" is the animation Telegram plays when the message arrives (private chats only): 🔥, 👎, 👍, 🎉.
// "style" is the colour of the first button.
const CRITICAL = { rank: 0, icon: "🔴", word: "🚨 NGHIÊM TRỌNG", bar: "🟥", style: "danger", effect: "5104841245755180586" };
const WARNING = { rank: 1, icon: "🟠", word: "⚠️ CẢNH BÁO", bar: "🟧", style: "primary", effect: "5104858069142078462" };
const INFO = { rank: 2, icon: "🔵", word: "ℹ️ THÔNG TIN", bar: "🟦", style: "primary", effect: "5107584321108051014" };
const RESOLVED = { rank: 3, icon: "✅", word: "✅ ĐÃ HẾT", bar: "🟩", style: "success", effect: "5046509860389126442" };

// By name of the alert, first match wins. The test checks that every alert in prometheus/rules has one.
const ICONS = [
  [/AIQuotaHigh/, "🪫"],
  [/AIQuotaExhausted|^AIOps_(rca_error|unknown)/, "🤖"],
  [/HighLoad|FastBurn/, "🔥"],
  [/ErrorsHigh/, "💥"],
  [/SlowBurn/, "🕯️"],
  [/Slow|Latency|TTFT/i, "🐢"],
  [/Backup|Archiving/, "🗄️"],
  [/PostgresConnections|database_error/, "🐘"],
  [/LongTransaction/, "🔒"],
  [/Outbox|message_broker/, "📮"],
  [/DeadLetter/, "☠️"],
  [/MetricsExporter|MetricsQuery|NoData/, "📡"],
  [/Cost/, "💸"],
  [/Tokens/, "🧮"],
  [/Guardrail/, "🛡️"],
  [/NotReady/, "📦"],
  [/Restarting|^AIOps_restart/, "🔄"],
  [/^AIOps_scale/, "🚀"],
  [/NodeDown/, "🖥️"],
  [/Disk/, "💽"],
  [/Memory/i, "🧠"],
  [/CPU/i, "🥵"],
  [/DependencyDown/, "🔌"],
  [/ServiceDown|service_unavailable/, "💀"],
  [/deploy/, "🚢"],
];
const MEDALS = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];

// Shop names come from sellers and causes from an LLM: no control or invisible characters,
// and nothing that Telegram would turn into a link, because the relay builds the real ones itself.
// A zero-width space after the dot does that; our own script name stays without it, so that its command can be copied.
function cleanText(value, maxLen) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const text = String(value)
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*|\bwww\.\S+/gi, "[liên kết đã bỏ]")
    .replace(/(?<=[\p{L}\p{N}_-])(?<!deploy\/k3s\/up)\.(?=\p{L}{2})/gu, ".\u200b")
    .trim();
  return shorten(text, maxLen);
}

function shorten(text, maxLen) {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

function cleanLines(value, maxLen) {
  if (typeof value !== "string") return "";
  let out = "";
  for (const raw of value.split(/\r\n|\r|\n/)) {
    const line = cleanText(raw, 300);
    if (!line) continue;
    if (out.length + line.length > maxLen) return `${out}\n…`;
    out += out ? `\n${line}` : line;
  }
  return out;
}

// Alertmanager sends year 1 as the end of an alert that still fires.
function parseTime(value) {
  const ms = Date.parse(value);
  return ms > 0 && ms < 4e12 ? ms : null;
}

// Vietnam is UTC+7 all year.
function vnTime(ms) {
  const iso = new Date(ms + 7 * 3600 * 1000).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;
}

function vnDuration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "dưới 1 phút";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [
    days && `${days} ngày`,
    hours && `${hours} giờ`,
    !days && minutes % 60 && `${minutes % 60} phút`,
  ]
    .filter(Boolean)
    .join(" ");
}

function dashboardLink(base, path, range = {}) {
  if (typeof path !== "string" || !path.startsWith("/d/")) return "";
  try {
    // URL resolves "..": check after that, so that the link cannot leave the dashboards. Too long is left out, never cut.
    const url = new URL(base + path);
    for (const [key, value] of Object.entries(range)) url.searchParams.set(key, value);
    const { href } = url;
    return href.startsWith(`${base}/d/`) && href.length <= 350 ? href : "";
  } catch {
    return "";
  }
}

// The titles of the dashboards in ../grafana/dashboards, without "NexusMart — ".
const BOARDS = {
  "nexusmart-shops": "Shop và kinh doanh",
  "nexusmart-traffic-logs": "Dịch vụ, lưu lượng và log",
  "nexusmart-k3s-aiops": "Máy chủ, database và AIOps",
  "nexusmart-assistant-llm": "AI (chi phí, hạn mức, chất lượng)",
};
const boardName = (url) => BOARDS[url.match(/\/d\/([\w-]+)/)?.[1]] ?? "Bảng theo dõi";

const labelled = (label, text) => (text ? `${label}:${text.includes("\n") ? "\n" : " "}${text}` : "");

// "87% (…)" also as ten blocks. Only 100% fills them all.
function percentBar(value, block) {
  const percent = parseFloat(/^(\d+(?:,\d+)?)%/.exec(value)?.[1].replace(",", "."));
  if (!(percent > 0)) return "";
  const full = Math.min(10, Math.max(1, Math.floor(percent / 10)));
  return `\n${block.repeat(full)}${"⬜".repeat(10 - full)}`;
}

// The lines after "Top 5 …:" are sorted, so they get medals in place of bullets.
function withMedals(lines) {
  let place = MEDALS.length;
  return lines.map((line) => {
    if (/^Top \d/.test(line)) place = 0;
    else if (!line.startsWith("• ")) place = MEDALS.length;
    else if (place < MEDALS.length) return `${MEDALS[place++]}${line.slice(1)}`;
    return line;
  });
}

const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const boldLabel = (html) => html.replace(/^\P{L}*\p{L}[^:\n]{0,60}:(?=\s|$)/u, "<b>$&</b>");

// A line that ends in a link: only the relay writes those, cleanText removes all others.
const richField = (line) =>
  boldLabel(escapeHtml(line))
    .replace(/^(<b>.+<\/b> )(.+) – (https:\/\/\S+)$/, '$1<a href="$3">$2</a>')
    .replace(/^<b>(.+):<\/b> (https:\/\/\S+)$/, '<a href="$2">$1</a>');

// Commands and paths become code: one tap copies them, without the zero-width spaces of cleanText.
const richAction = (text) =>
  boldLabel(escapeHtml(text)).replace(
    /\b(?:kubectl|deploy\/k3s\/up\.sh)(?: (?:\| )?[\w\u200b./=:@%&;-]*\w)+|(?<=[\s(])\/(?:admin|d)\/[\w/-]*\w/g,
    (command) => `<code>${command.replaceAll("\u200b", "")}</code>`,
  );

// The lines of one alert in reading order: about, details, next. A line without data is left out.
function describeAlert({ status, labels, annotations, startsAt, endsAt }, { now, range, grafanaUrl, siteRoot }) {
  const firing = status !== "resolved";
  const slug = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(labels.slug) ? labels.slug : "";
  const shop = cleanText(labels.shop, 80) || cleanText(labels.shop_id, 40);
  const service = cleanText(labels.service || labels.dependency, 60);
  const alertname = cleanText(labels.alertname, 80);
  const summary = cleanText(annotations.summary, 200);
  const details = cleanLines(annotations.description, 1000);
  const start = parseTime(startsAt);
  const end = firing ? now : parseTime(endsAt);
  const lasted = start && end >= start ? end - start : null;
  const severity = String(labels.severity).toLowerCase();
  const burning = severity === "critical" ? CRITICAL : severity === "info" ? INFO : WARNING;
  const level = firing ? burning : RESOLVED;
  const icon = ICONS.find(([pattern]) => pattern.test(alertname))?.[1] ?? "🔔";
  const value = cleanText(annotations.value, 200);
  const site = slug && `https://${slug}.${siteRoot}`;
  const logs = firing ? dashboardLink(grafanaUrl, annotations.logs) : "";
  const dashboard = dashboardLink(grafanaUrl, annotations.dashboard, range);

  return {
    level,
    title: `${icon} ${summary || [alertname || "NexusMart", service].filter(Boolean).join(" – ")}`,
    subject: shop || service,
    about: [
      labelled("🏪 Shop", [shop, site].filter(Boolean).join(" – ")),
      labelled("🧩 Dịch vụ", service),
      // A resolved alert keeps the annotations of its last firing evaluation.
      value && labelled(`📊 Giá trị ${firing ? "đo" : "lúc cảnh báo"}`, value) + percentBar(value, level.bar),
      labelled("🎯 Ngưỡng", cleanText(annotations.threshold, 200)),
      start && `🕒 Bắt đầu: ${vnTime(start)}${firing && lasted >= 60000 ? ` (đã ${vnDuration(lasted)})` : ""}`,
      !firing && end && `🏁 Đã hết lúc: ${vnTime(end)}${lasted === null ? "" : ` (kéo dài ${vnDuration(lasted)})`}`,
    ].filter(Boolean),
    details: details && details !== summary ? details.split("\n") : [],
    action: firing ? labelled("👉 Việc cần làm", cleanLines(annotations.action, 600)) : "",
    links: [
      labelled("📜 Log", logs),
      labelled(`📈 ${boardName(dashboard)}`, dashboard),
      // As a hashtag: a tap lists all earlier messages of this alert.
      labelled("🏷 Mã cảnh báo", alertname && alertname.replace(/^\w+$/, "#$&")),
    ].filter(Boolean),
    urls: { site, logs, dashboard },
  };
}

// Links as buttons, two in a row. The ones that do not fit stay in the text.
function makeButtons(items) {
  const buttons = new Map();
  const add = (url, text, style) => {
    if (url && !buttons.has(url) && buttons.size < 8) buttons.set(url, { text, url, ...(style && { style }) });
  };
  for (const { urls, subject, level } of items) {
    const alone = items.every((i) => i.urls.dashboard === urls.dashboard);
    add(urls.dashboard, `📈 ${(!alone && shorten(subject, 28)) || boardName(urls.dashboard)}`, level.style);
    if (items.length > 1) continue;
    add(urls.logs, "📜 Xem log");
    add(urls.site, "🏪 Mở shop");
  }
  return buttons;
}

// One alert, or what several share. The rich form says the same as the plain one, so it is never longer on the screen.
function renderBlock(heading, { about, details, action, links }, buttons) {
  const lines = withMedals(details);
  if (!buttons) return [heading, ...about, labelled("📝 Chi tiết", lines.join("\n")), action, ...links].filter(Boolean).join("\n");
  const quote = lines.map((line) => boldLabel(escapeHtml(line))).join("\n");
  return [
    heading && `<b>${escapeHtml(heading)}</b>`,
    ...about.map(richField),
    quote && `<blockquote${lines.length > 12 ? " expandable" : ""}>${quote}</blockquote>`,
    richAction(action),
    ...links.filter((line) => !buttons.has(line.slice(line.indexOf("https://")))).map(richField),
  ]
    .filter(Boolean)
    .join("\n");
}

// The message as plain text, and as the fields that make Telegram show it with formatting, buttons and an effect.
function renderMessage(items, notSent) {
  const total = items.length + notSent;
  const [first] = items;
  const head = first.level;
  const result = (render, shown) => {
    const buttons = makeButtons(items.slice(0, shown));
    const all = [...buttons.values()];
    const rows = all.flatMap((_, i) => (i % 2 ? [] : [all.slice(i, i + 2)]));
    return {
      text: render(),
      rich: {
        text: render(buttons),
        parse_mode: "HTML",
        message_effect_id: head.effect,
        ...(rows.length && { reply_markup: { inline_keyboard: rows } }),
      },
    };
  };
  if (total === 1) {
    return result((buttons) => {
      const title = buttons ? `<b>${head.word}\n${escapeHtml(first.title)}</b>` : `${head.word}\n${first.title}`;
      return `${title}\n\n${renderBlock("", first, buttons)}`;
    }, 1);
  }

  const subjects = [...new Set(items.map((i) => i.subject).filter(Boolean))];
  const resolved = items.filter((i) => i.level === RESOLVED).length;
  const count = resolved && head !== RESOLVED ? `${total}, ${resolved} đã hết` : total;
  const header =
    `${head.word} (${count})` +
    (subjects.length ? `: ${subjects.slice(0, 3).join(", ")}` : "") +
    (subjects.length > 3 ? ` và ${subjects.length - 3} nơi khác` : "");

  // What all alerts share is said once. Descriptions often end in the same list (top 5 shops): that part moves with its heading.
  const several = items.length > 1;
  const inAll = (key) => first[key].filter((line) => several && items.every((i) => i[key].includes(line)));
  let tail = 0;
  while (several && tail < first.details.length && items.every((i) => i.details.at(-1 - tail) === first.details.at(-1 - tail))) {
    tail += 1;
  }
  while (tail && /^[•-]/.test(first.details.at(-tail))) tail -= 1;
  const common = {
    about: inAll("about"),
    details: first.details.slice(first.details.length - tail),
    action: several && items.every((i) => i.action === first.action) ? first.action : "",
    links: inAll("links"),
  };
  const renderOne = (item, short, buttons) =>
    renderBlock(
      `${item.level.icon} ${item.title}`,
      {
        about: item.about.filter((line) => !common.about.includes(line)),
        details: short ? [] : item.details.slice(0, item.details.length - tail),
        action: short || common.action ? "" : item.action,
        links: item.links.filter((line) => !common.links.includes(line)),
      },
      buttons,
    );

  // Too long: first shorten the last alerts, then leave them out. Whole lines only, so a link is never cut.
  // ponytail: renders again after every step, so at most 50 alerts are looked at.
  let shown = Math.min(items.length, 50);
  let short = 0;
  const render = (buttons) => {
    const missing = total - shown;
    const shared = renderBlock("", common, buttons);
    const sharedHeading = "🔗 Chung cho các cảnh báo trên:";
    return [
      buttons ? `<b>${escapeHtml(header)}</b>` : header,
      ...items.slice(0, shown).map((item, i) => renderOne(item, i >= shown - short, buttons)),
      shared && `${buttons ? `<b>${sharedHeading}</b>` : sharedHeading}\n${shared}`,
      missing && `… còn ${missing} cảnh báo nữa không hiển thị ở đây.`,
    ]
      .filter(Boolean)
      .join("\n\n");
  };
  while (render().length > TELEGRAM_MAX_MESSAGE_LEN && short < shown) short += 1;
  while (render().length > TELEGRAM_MAX_MESSAGE_LEN && shown > 1) {
    shown -= 1;
    short = Math.min(short, shown);
  }
  return result(render, shown);
}

// The time of the incident, so that a message read hours later still opens the right part of the chart.
// One range for the whole message: alerts with the same chart then share one button.
function chartRange(alerts) {
  const starts = alerts.map((a) => parseTime(a.startsAt)).filter(Boolean);
  const ends = alerts.map((a) => a.status === "resolved" && parseTime(a.endsAt));
  if (!starts.length) return {};
  return { from: Math.min(...starts) - 30 * 60000, to: ends.every(Boolean) ? Math.max(...ends) + 10 * 60000 : "now" };
}

export function formatAlertmanagerPayload(payload, options = {}) {
  const normalized = normalizeAlerts(payload);
  const context = {
    now: options.now ?? Date.now(),
    range: chartRange(normalized.alerts),
    grafanaUrl: (process.env.GRAFANA_PUBLIC_URL || DEFAULT_GRAFANA_URL).trim().replace(/\/+$/, ""),
    siteRoot: (process.env.SITE_ROOT_DOMAIN || DEFAULT_SITE_ROOT_DOMAIN).trim(),
  };
  const items = normalized.alerts
    .map((alert) => describeAlert(alert, context))
    .sort((a, b) => a.level.rank - b.level.rank);
  const truncated = Number.isSafeInteger(payload?.truncatedAlerts) ? Math.max(0, payload.truncatedAlerts) : 0;

  return {
    status: normalized.status,
    receiver: normalized.receiver,
    services: [
      ...new Set(normalized.alerts.map((a) => a.labels.service || a.labels.dependency || "unknown")),
    ],
    alertnames: [...new Set(normalized.alerts.map((a) => a.labels.alertname || "NexusMartAlert"))],
    alerts: normalized.alerts,
    ...renderMessage(items, truncated),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  text,
  rich = null,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  retryBaseMs = DEFAULT_RETRY_BASE_MS,
  fetchImpl = fetch,
}) {
  const base = apiBaseUrl.replace(/\/+$/, "");
  const endpoint = `${base}/bot${botToken}/sendMessage`;
  // Groups and channels have negative ids or names, and refuse effects.
  let extra = rich && { ...rich, message_effect_id: Number(chatId) > 0 ? rich.message_effect_id : undefined };
  let richError;

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...extra }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.ok) {
        return { ok: true, status: resp.status, attempts: attempt + 1, richError };
      }

      const errBody = await resp.text().catch(() => "");
      const sanitized = maskSecret(
        `telegram HTTP ${resp.status}: ${errBody.slice(0, 200)}`,
        botToken,
      );
      lastError = new Error(sanitized);

      // Telegram did not accept the formatting, a button or the effect: an alert must arrive, so send the plain text.
      if (resp.status === 400 && extra) {
        extra = null;
        richError = sanitized;
        attempt -= 1;
        continue;
      }

      // Do not retry non-429 4xx responses (e.g. bad chat_id / unauthorized)
      if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
        break;
      }
    } catch (err) {
      lastError = new Error(maskSecret(err?.message || String(err), botToken));
    }

    if (attempt < maxRetries) {
      const backoffMs = retryBaseMs * 2 ** attempt;
      await sleep(backoffMs);
    }
  }

  throw lastError || new Error("telegram delivery failed");
}

function defaultLog(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function sendJSON(res, statusCode, body) {
  const data = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
  });
  res.end(data);
}

function readBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error("payload_too_large");
        err.code = "PAYLOAD_TOO_LARGE";
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export function createRelayServer(options = {}) {
  const botToken = String(options.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const chatId = String(options.chatId ?? process.env.TELEGRAM_CHAT_ID ?? "").trim();
  const apiBaseUrl = String(
    options.apiBaseUrl ?? process.env.TELEGRAM_API_BASE_URL ?? DEFAULT_API_BASE_URL,
  ).trim();
  const timeoutMs = Number(options.timeoutMs ?? process.env.TELEGRAM_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const maxRetries = Number(
    options.maxRetries ?? process.env.TELEGRAM_MAX_RETRIES ?? DEFAULT_MAX_RETRIES,
  );
  const retryBaseMs = Number(
    options.retryBaseMs ?? process.env.TELEGRAM_RETRY_BASE_MS ?? DEFAULT_RETRY_BASE_MS,
  );
  const maxStoredAlerts = Number(options.maxStoredAlerts ?? MAX_STORED_ALERTS);
  const log = options.log ?? defaultLog;
  const fetchImpl = options.fetchImpl ?? fetch;

  const liveMode = isLiveTelegramConfigured(botToken, chatId);
  const mode = liveMode ? "live" : "mock";
  const store = [];

  const emitLog = (level, fields) => {
    const safeFields = {};
    for (const [k, v] of Object.entries(fields)) {
      safeFields[k] = typeof v === "string" ? maskSecret(v, botToken) : v;
    }
    log({
      time: new Date().toISOString(),
      level,
      service: "telegram-relay",
      mode,
      ...safeFields,
    });
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/healthz") {
      return sendJSON(res, 200, {
        status: "ok",
        service: "telegram-relay",
        mode,
        stored_alerts: store.length,
      });
    }

    if (req.method === "GET" && url.pathname === "/alerts") {
      return sendJSON(res, 200, store);
    }

    if (req.method === "POST" && url.pathname === "/webhook") {
      let rawBody;
      try {
        rawBody = await readBody(req);
      } catch (err) {
        if (err?.code === "PAYLOAD_TOO_LARGE") {
          return sendJSON(res, 413, { error: "payload_too_large" });
        }
        emitLog("ERROR", { event: "read_body_failed", error: err?.message || String(err) });
        return sendJSON(res, 400, { error: "invalid_request_body" });
      }

      let payload;
      try {
        payload = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        return sendJSON(res, 400, { error: "invalid_json" });
      }
      if (!payload || typeof payload !== "object") {
        return sendJSON(res, 400, { error: "json_object_required" });
      }

      const formatted = formatAlertmanagerPayload(payload);
      const record = {
        id: randomUUID(),
        received_at: new Date().toISOString(),
        mode,
        status: formatted.status,
        receiver: formatted.receiver,
        services: formatted.services,
        alertnames: formatted.alertnames,
        alert_count: formatted.alerts.length,
        alerts: formatted.alerts,
        formatted_text: formatted.text,
        delivery_status: liveMode ? "pending" : "mock_stored",
      };

      store.unshift(record);
      if (store.length > maxStoredAlerts) {
        store.length = maxStoredAlerts;
      }

      if (!liveMode) {
        emitLog("INFO", {
          event: "alert_received",
          alert_id: record.id,
          status: record.status,
          alert_count: record.alert_count,
          services: record.services,
          alertnames: record.alertnames,
        });
        return sendJSON(res, 200, {
          status: "accepted",
          mode,
          alert_id: record.id,
          alerts_processed: record.alert_count,
        });
      }

      try {
        const result = await sendTelegramMessage({
          botToken,
          chatId,
          text: formatted.text,
          rich: formatted.rich,
          apiBaseUrl,
          timeoutMs,
          maxRetries,
          retryBaseMs,
          fetchImpl,
        });
        record.delivery_status = "sent";
        emitLog(result.richError ? "WARN" : "INFO", {
          event: "telegram_sent",
          alert_id: record.id,
          status: record.status,
          alert_count: record.alert_count,
          services: record.services,
          alertnames: record.alertnames,
          attempts: result.attempts,
          rich_error: result.richError,
        });
        return sendJSON(res, 200, {
          status: "sent",
          mode,
          alert_id: record.id,
          alerts_processed: record.alert_count,
          attempts: result.attempts,
        });
      } catch (err) {
        record.delivery_status = "failed";
        const safeErr = maskSecret(err?.message || String(err), botToken);
        emitLog("ERROR", {
          event: "telegram_send_failed",
          alert_id: record.id,
          status: record.status,
          services: record.services,
          alertnames: record.alertnames,
          error: safeErr,
        });
        return sendJSON(res, 502, {
          status: "delivery_failed",
          mode,
          alert_id: record.id,
          error: safeErr,
        });
      }
    }

    if (url.pathname === "/healthz" || url.pathname === "/alerts" || url.pathname === "/webhook") {
      return sendJSON(res, 405, { error: "method_not_allowed" });
    }

    return sendJSON(res, 404, { error: "not_found" });
  });

  return { server, store, mode, emitLog };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const { server, mode, emitLog } = createRelayServer();

  server.listen(port, "0.0.0.0", () => {
    emitLog("INFO", {
      event: "server_started",
      port,
      message: `telegram-relay listening on :${port} (${mode} mode)`,
    });
  });

  const shutdown = (signal) => {
    emitLog("INFO", { event: "server_stopping", signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
