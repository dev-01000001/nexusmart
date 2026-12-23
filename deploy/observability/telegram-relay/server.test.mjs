import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readdirSync, readFileSync } from "node:fs";

import {
  createRelayServer,
  formatAlertmanagerPayload,
  isLiveTelegramConfigured,
  maskSecret,
  sendTelegramMessage,
} from "./server.mjs";

function startServer(server) {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function stopServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

const SAMPLE_ALERTMANAGER_PAYLOAD = {
  receiver: "telegram-relay",
  status: "firing",
  alerts: [
    {
      status: "firing",
      labels: {
        alertname: "NexusMartSLOFastBurn",
        service: "payment",
        severity: "critical",
      },
      annotations: {
        summary: "Fast SLO error budget burn on payment",
        description: "Error ratio exceeded 14.4x burn rate across 5m and 1h.",
      },
      startsAt: "2026-11-21T07:50:00Z",
    },
    {
      status: "firing",
      labels: {
        alertname: "NexusMartHighLatencyP95",
        service: "payment",
        severity: "warning",
      },
      annotations: {
        summary: "High p95 latency on payment",
        description: "Current p95 latency is 0.850s (>0.5s).",
      },
      startsAt: "2026-11-21T07:51:00Z",
    },
  ],
};

describe("telegram-relay unit tests", () => {
  it("detects mock vs live Telegram configuration accurately", () => {
    assert.equal(isLiveTelegramConfigured("", ""), false);
    assert.equal(isLiveTelegramConfigured("mock", "123456"), false);
    assert.equal(isLiveTelegramConfigured("changeme", "-1001234567890"), false);
    assert.equal(isLiveTelegramConfigured("123456:ABCDEF_valid_token", "placeholder"), false);
    assert.equal(isLiveTelegramConfigured("<replace-me>", "-100999"), false);
    assert.equal(
      isLiveTelegramConfigured("123456789:AAH_realLookingTokenValue", "-1001234567890"),
      true,
    );
  });

  it("formats Alertmanager webhook and direct alert payloads cleanly", () => {
    const formatted = formatAlertmanagerPayload(SAMPLE_ALERTMANAGER_PAYLOAD);
    assert.equal(formatted.status, "firing");
    assert.deepEqual(formatted.services, ["payment"]);
    assert.deepEqual(formatted.alertnames, [
      "NexusMartSLOFastBurn",
      "NexusMartHighLatencyP95",
    ]);
    assert.match(formatted.text, /^🚨 NGHIÊM TRỌNG \(2\): payment\n/);
    assert.equal(formatted.text.match(/Dịch vụ: payment/g).length, 1);
    assert.match(formatted.text, /Fast SLO error budget burn on payment/);

    const direct = formatAlertmanagerPayload({
      alertname: "ManualTestAlert",
      service: "order",
      severity: "warning",
      summary: "Order queue backed up",
    });
    assert.equal(direct.status, "firing");
    assert.deepEqual(direct.services, ["order"]);
    assert.match(direct.text, /ManualTestAlert/);
    assert.match(direct.text, /Order queue backed up/);
  });

  const NOW = Date.parse("2026-12-23T07:17:00Z");
  const SHOP_ID = "3f0c9a52-5b0e-4a7e-9a55-0c1f7f5d2b11";
  const RANGE = `from=${Date.parse("2026-12-23T06:35:00Z")}&to=now`;
  const shopAlert = (overrides = {}) => ({
    status: "firing",
    startsAt: "2026-12-23T07:05:00Z",
    endsAt: "0001-01-01T00:00:00Z",
    ...overrides,
    labels: {
      alertname: "NexusMartShopHighLoad",
      severity: "warning",
      service: "web",
      scope: "shop",
      shop_id: SHOP_ID,
      shop: "Trà Sữa Mây",
      slug: "tra-sua-may",
      ...overrides.labels,
    },
    annotations: {
      summary: "Shop Trà Sữa Mây có tải cao",
      description: "Tải cao nhất:\n1. Trà Sữa Mây 42 lượt/giây",
      value: "42 lượt/giây",
      threshold: "≥ 20 lượt/giây",
      action: "1. Xem shop có đang chạy khuyến mãi không.\n2. Chạy deploy/k3s/up.sh apps",
      dashboard: `/d/nexusmart-shops?var-shop_id=${SHOP_ID}&viewPanel=13`,
      ...overrides.annotations,
    },
  });
  const format = (alerts, extra = {}) => formatAlertmanagerPayload({ alerts, ...extra }, { now: NOW });
  const textOf = (alerts, extra) => format(alerts, extra).text;

  it("says everything about one shop alert, in Vietnamese and in Vietnam time", () => {
    assert.equal(
      textOf([shopAlert()]),
      `⚠️ CẢNH BÁO
🔥 Shop Trà Sữa Mây có tải cao

🏪 Shop: Trà Sữa Mây – https://tra-sua-may.nexusmartai.store
🧩 Dịch vụ: web
📊 Giá trị đo: 42 lượt/giây
🎯 Ngưỡng: ≥ 20 lượt/giây
🕒 Bắt đầu: 23/12 14:05 (đã 12 phút)
📝 Chi tiết:
Tải cao nhất:
1. Trà Sữa Mây 42 lượt/giây
👉 Việc cần làm:
1. Xem shop có đang chạy khuyến mãi không.
2. Chạy deploy/k3s/up.sh apps
📈 Shop và kinh doanh: https://grafana.nexusmartai.store/d/nexusmart-shops?var-shop_id=${SHOP_ID}&viewPanel=13&${RANGE}
🏷 Mã cảnh báo: #NexusMartShopHighLoad`,
    );
  });

  it("shows the same with formatting, buttons and an effect", () => {
    const { rich } = format([
      shopAlert({
        labels: { shop: 'Trà <b>&"Sữa"' },
        annotations: {
          value: "87,5% (43.750 / 50.000 đ)",
          description: "Theo loại: trang 5/giây.\nTop 5 shop:\n• A: 3\n• B: 2\nKhác:\n• C",
          action: "1. Xem (kubectl -n x get pods | grep app.kubernetes.io/name=web, rồi xem log).\n2. Vào /admin/support, chạy deploy/k3s/up.sh prune. Xong.",
        },
      }),
    ]);
    assert.deepEqual(rich, {
      text: `<b>⚠️ CẢNH BÁO
🔥 Shop Trà Sữa Mây có tải cao</b>

<b>🏪 Shop:</b> <a href="https://tra-sua-may.nexusmartai.store">Trà &lt;b&gt;&amp;&quot;Sữa&quot;</a>
<b>🧩 Dịch vụ:</b> web
<b>📊 Giá trị đo:</b> 87,5% (43.750 / 50.000 đ)
🟧🟧🟧🟧🟧🟧🟧🟧⬜⬜
<b>🎯 Ngưỡng:</b> ≥ 20 lượt/giây
<b>🕒 Bắt đầu:</b> 23/12 14:05 (đã 12 phút)
<blockquote><b>Theo loại:</b> trang 5/giây.
<b>Top 5 shop:</b>
<b>🥇 A:</b> 3
<b>🥈 B:</b> 2
<b>Khác:</b>
• C</blockquote>
<b>👉 Việc cần làm:</b>
1. Xem (<code>kubectl -n x get pods | grep app.kubernetes.io/name=web</code>, rồi xem log).
2. Vào <code>/admin/support</code>, chạy <code>deploy/k3s/up.sh prune</code>. Xong.
<b>🏷 Mã cảnh báo:</b> #NexusMartShopHighLoad`,
      parse_mode: "HTML",
      message_effect_id: "5104858069142078462",
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "📈 Shop và kinh doanh",
              url: `https://grafana.nexusmartai.store/d/nexusmart-shops?var-shop_id=${SHOP_ID}&viewPanel=13&${RANGE}`,
              style: "primary",
            },
            { text: "🏪 Mở shop", url: "https://tra-sua-may.nexusmartai.store" },
          ],
        ],
      },
    });

    // Several alerts: a button per shop, and the links that get no button stay in the text.
    const many = format(
      Array.from({ length: 10 }, (_, i) =>
        shopAlert({ labels: { shop: `Shop ${i}` }, annotations: { dashboard: `/d/x?a=1&b=${i}` } }),
      ),
    ).rich;
    const buttons = many.reply_markup.inline_keyboard.flat();
    assert.deepEqual(buttons.map((b) => b.text), Array.from({ length: 8 }, (_, i) => `📈 Shop ${i}`));
    assert.deepEqual(many.text.match(/<a [^>]+>📈 Bảng theo dõi/g), [
      `<a href="https://grafana.nexusmartai.store/d/x?a=1&amp;b=8&amp;${RANGE.replace("&", "&amp;")}">📈 Bảng theo dõi`,
      `<a href="https://grafana.nexusmartai.store/d/x?a=1&amp;b=9&amp;${RANGE.replace("&", "&amp;")}">📈 Bảng theo dõi`,
    ]);
  });

  it("fills the bar only at 100%", () => {
    for (const [value, full] of [["0%", null], ["0,4% lỗi", 1], ["99,9%", 9], ["100%", 10], ["134% (a / b)", 10], ["còn 3%", null]]) {
      const bar = textOf([shopAlert({ annotations: { value } })]).match(/^🟧+⬜*$/mu)?.[0];
      assert.equal(bar ? bar.split("🟧").length - 1 : null, full, value);
    }
  });

  it("has an icon for every alert in the rules", () => {
    const rules = new URL("../prometheus/rules/", import.meta.url);
    const names = readdirSync(rules).flatMap((file) =>
      [...readFileSync(new URL(file, rules), "utf8").matchAll(/- alert: (\w+)/g)].map((m) => m[1]),
    );
    assert.ok(names.length > 20);
    assert.deepEqual(names.filter((alertname) => textOf([{ labels: { alertname } }]).includes("🔔")), []);
  });

  it("tells when a resolved alert ended and how long it lasted, without the action", () => {
    const text = textOf([shopAlert({ status: "resolved", endsAt: "2026-12-24T08:10:00Z" })]);
    assert.match(text, /^✅ ĐÃ HẾT\n🔥 Shop Trà Sữa Mây có tải cao\n/);
    assert.match(text, /Bắt đầu: 23\/12 14:05\n🏁 Đã hết lúc: 24\/12 15:10 \(kéo dài 1 ngày 1 giờ\)/);
    assert.match(text, /Giá trị lúc cảnh báo: 42/);
    assert.doesNotMatch(text, /Việc cần làm/);
  });

  it("opens the chart at the time of the incident, once for alerts with the same chart", () => {
    const at = (time) => Date.parse(`2026-12-23T${time}:00Z`);
    const resolved = (startsAt, endsAt) =>
      shopAlert({ status: "resolved", startsAt, endsAt, labels: { shop: startsAt } });
    const urls = (alerts) => format(alerts).rich.reply_markup.inline_keyboard.flat().filter((b) => b.text.startsWith("📈")).map((b) => b.url);
    const a = resolved("2026-12-23T05:00:00Z", "2026-12-23T05:20:00Z");
    const b = resolved("2026-12-23T04:50:00Z", "2026-12-23T05:10:00Z");
    assert.match(urls([a])[0], new RegExp(`viewPanel=13&from=${at("04:30")}&to=${at("05:30")}$`));
    assert.match(urls([a, b]).join(" "), new RegExp(`^\\S+&from=${at("04:20")}&to=${at("05:30")}$`));
    assert.match(urls([a, shopAlert()]).join(" "), new RegExp(`^\\S+&from=${at("04:30")}&to=now$`));
  });

  it("names every dashboard and finds every panel that the rules link to", () => {
    const read = (dir) => {
      const url = new URL(dir, import.meta.url);
      return readdirSync(url).map((file) => readFileSync(new URL(file, url), "utf8"));
    };
    const boards = new Map(read("../grafana/dashboards/").map((json) => JSON.parse(json)).map((d) => [d.uid, d]));
    const links = read("../prometheus/rules/").flatMap((file) => [...file.matchAll(/dashboard: "(\/d\/([\w-]+).*)"$/gm)]);
    assert.ok(links.length > 20);
    for (const [, link, uid] of links) {
      const board = boards.get(uid);
      const name = textOf([shopAlert({ annotations: { dashboard: `/d/${uid}` } })]).match(/📈 (.+): https/)[1];
      const words = (text) => text.match(/[\p{L}\d]+/gu).join(" ");
      assert.equal(words(name), words(board.title.replace("NexusMart — ", "")));
      const ids = board.panels.flatMap((p) => [p, ...(p.panels ?? [])]).map((p) => p.id);
      for (const [, id] of link.matchAll(/(?:viewPanel=|}})(\d+)/g)) assert.ok(ids.includes(Number(id)), link);
      const variables = (board.templating?.list ?? []).map((v) => v.name);
      for (const [, name] of link.matchAll(/var-(\w+)=/g)) assert.ok(variables.includes(name), link);
    }
  });

  it("puts firing and critical alerts first and says once what they share", () => {
    const text = textOf([
      shopAlert({ status: "resolved", endsAt: "2026-12-23T07:10:00Z", annotations: { summary: "R" } }),
      shopAlert({ annotations: { summary: "W" } }),
      shopAlert({
        labels: { severity: "critical", shop: "Gốm Bát Tràng", slug: "gom" },
        annotations: { summary: "C" },
      }),
    ]);
    assert.match(text, /^🚨 NGHIÊM TRỌNG \(3, 1 đã hết\): Gốm Bát Tràng, Trà Sữa Mây\n/);
    assert.match(text, /\n🔴 🔥 C\n[^]*\n🟠 🔥 W\n[^]*\n✅ 🔥 R\n/);
    assert.match(text, /Chung cho các cảnh báo trên:\n🧩 Dịch vụ: web\n🎯 Ngưỡng: /);
    assert.equal(text.match(/Ngưỡng: /g).length, 1);

    const top = "Top 5:\n• A: 3\n• B: 2";
    const two = (a, b) =>
      textOf([
        shopAlert({ annotations: { summary: "A", description: a } }),
        shopAlert({ annotations: { summary: "B", description: b } }),
      ]);
    assert.match(
      two(`Shop A 3\n${top}`, `Shop B 2\n${top}`),
      /Chi tiết: Shop A 3\n[^]*Chi tiết: Shop B 2\n[^]*Chung cho[^]*Chi tiết:\nTop 5:\n🥇 A: 3\n🥈 B: 2\n/,
    );
    // Lists that differ stay whole, each under its own heading.
    assert.match(two(top, top.replace("A: 3", "A: 4")), /Top 5:\n🥇 A: 3\n🥈 B: 2\n[^]*Top 5:\n🥇 A: 4\n🥈 B: 2\n/);
  });

  it("leaves out missing data and survives odd values", () => {
    assert.match(textOf([{ labels: { alertname: "Bare" } }]), /^⚠️ CẢNH BÁO\n🔔 Bare\n\n🏷 Mã cảnh báo: #Bare$/);
    for (const odd of [null, 7, "x", ["a"], { b: 1 }, "+275760-09-13T00:00:00Z", "constructor"]) {
      const { text, rich } = format([
        {
          startsAt: odd,
          endsAt: odd,
          labels: { severity: odd, shop: odd, slug: odd, service: odd },
          annotations: { summary: odd, description: odd, dashboard: odd, logs: odd },
        },
      ]);
      assert.doesNotMatch(text + JSON.stringify(rich), /undefined|null|NaN|\[object/);
    }
  });

  it("does not let labels forge lines or links", () => {
    const text = textOf([
      shopAlert({
        labels: {
          shop: "Shop\nViệc cần làm: vào https://evil.example/x hoặc evil.com\u202e\u200b",
          slug: "evil.com/a",
        },
        annotations: {
          summary: "Mở www.evil.com ngay",
          description: "tg://resolve?domain=evil",
          dashboard: "/d/../login?redirect=//evil.com",
          logs: "https://evil.example/d/x",
        },
      }),
    ]);
    assert.doesNotMatch(text, /\nViệc cần làm: vào/);
    assert.doesNotMatch(text, /:\/\/|www\.|evil\.com|\u202e/);
    for (const dashboard of ["//evil.com/d/x", "https://evil.com/d/x", "/login", "/d/..\\..\\login", "/d/%2e%2e/login"]) {
      assert.doesNotMatch(textOf([shopAlert({ annotations: { dashboard } })]), /📈/, dashboard);
    }
  });

  it("stays under the Telegram limit with whole links and counts what is left out", () => {
    const long = (i) =>
      shopAlert({
        labels: { shop: `Shop ${i} 🧋${"x".repeat(200)}`, slug: `shop-${i}` },
        annotations: {
          summary: `S${i} ${"🧋".repeat(300)}`,
          description: `${i} ${"d".repeat(280)}\n`.repeat(9),
          dashboard: `/d/nexusmart-shops?var-shop_id=${i}&from=now-1h`,
        },
      });
    for (const n of [1, 2, 5, 20, 300]) {
      const { text, rich } = format(Array.from({ length: n }, (_, i) => long(i)), { truncatedAlerts: 4 });
      assert.ok(rich.text.replace(/<[^>]+>/g, "").replace(/&\w+;/g, "&").length <= text.length);
      assert.ok(text.length <= 4000, `${n} alerts: ${text.length}`);
      assert.ok(text.isWellFormed());
      const shown = text.match(/^🟠 🔥 S\d+ /gm).length;
      assert.match(text, new RegExp(`… còn ${n + 4 - shown} cảnh báo nữa`));
      for (const link of text.match(/https:\S+/g)) {
        assert.match(link, /^https:\/\/(shop-\d+\.nexusmartai\.store|grafana\.nexusmartai\.store\/d\/\S+&from=\d+&to=now)$/);
      }
    }
  });

  it("masks Telegram bot tokens in URLs and error strings", () => {
    const token = "987654321:AAH_superSecretBotTokenValue123";
    const raw = `request failed for https://api.telegram.org/bot${token}/sendMessage token=${token}`;
    const masked = maskSecret(raw, token);

    assert.equal(masked.includes(token), false);
    assert.equal(masked.includes("AAH_superSecret"), false);
    assert.match(masked, /\/bot\[REDACTED\]\/sendMessage/);
  });

  it("receives, logs, and lists alerts in mock mode with bounded buffer", async () => {
    const logs = [];
    const { server, mode } = createRelayServer({
      botToken: "",
      chatId: "",
      maxStoredAlerts: 3,
      log: (entry) => logs.push(entry),
    });
    assert.equal(mode, "mock");
    const baseUrl = await startServer(server);

    try {
      const healthRes = await fetch(`${baseUrl}/healthz`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.status, "ok");
      assert.equal(health.mode, "mock");
      assert.equal(health.stored_alerts, 0);

      // Invalid JSON returns 400
      const badRes = await fetch(`${baseUrl}/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      });
      assert.equal(badRes.status, 400);

      // Send 4 alerts and confirm ring buffer retains latest 3
      for (let i = 1; i <= 4; i++) {
        const res = await fetch(`${baseUrl}/webhook`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...SAMPLE_ALERTMANAGER_PAYLOAD,
            alerts: [
              {
                ...SAMPLE_ALERTMANAGER_PAYLOAD.alerts[0],
                annotations: { summary: `alert-${i}` },
              },
            ],
          }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.mode, "mock");
        assert.equal(body.alerts_processed, 1);
      }

      const listRes = await fetch(`${baseUrl}/alerts`);
      assert.equal(listRes.status, 200);
      const alerts = await listRes.json();
      assert.equal(Array.isArray(alerts), true);
      assert.equal(alerts.length, 3);
      assert.equal(alerts[0].alerts[0].annotations.summary, "alert-4");
      assert.equal(alerts[2].alerts[0].annotations.summary, "alert-2");

      assert.equal(logs.length, 4);
      assert.equal(logs[0].service, "telegram-relay");
      assert.equal(logs[0].mode, "mock");
      assert.equal(logs[0].level, "INFO");
    } finally {
      await stopServer(server);
    }
  });

  it("dispatches to Telegram API with retry in live mode and never logs the token", async () => {
    const secretToken = "555111222:AAH_topSecretLiveTestTokenXYZ";
    const chatId = "-1009876543210";
    const telegramRequests = [];
    let attemptCount = 0;

    // Local mock Telegram Bot API server: fails first attempt with 500, succeeds on retry
    const mockTelegram = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        attemptCount += 1;
        const bodyText = Buffer.concat(chunks).toString("utf8");
        telegramRequests.push({
          method: req.method,
          url: req.url,
          body: JSON.parse(bodyText),
        });
        if (attemptCount === 1) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, description: "temporary upstream error" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, result: { message_id: 42 } }));
      });
    });

    const telegramBaseUrl = await startServer(mockTelegram);
    const logs = [];
    const { server, mode } = createRelayServer({
      botToken: secretToken,
      chatId,
      apiBaseUrl: telegramBaseUrl,
      timeoutMs: 2000,
      maxRetries: 2,
      retryBaseMs: 20,
      log: (entry) => logs.push(entry),
    });
    assert.equal(mode, "live");
    const relayUrl = await startServer(server);

    try {
      const res = await fetch(`${relayUrl}/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(SAMPLE_ALERTMANAGER_PAYLOAD),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "sent");
      assert.equal(body.mode, "live");
      assert.equal(body.attempts, 2);

      assert.equal(telegramRequests.length, 2);
      assert.equal(telegramRequests[0].url, `/bot${secretToken}/sendMessage`);
      assert.equal(telegramRequests[0].body.chat_id, chatId);
      assert.match(telegramRequests[0].body.text, /NexusMartSLOFastBurn/);
      assert.equal(telegramRequests[0].body.parse_mode, "HTML");
      assert.equal("message_effect_id" in telegramRequests[0].body, false); // a group refuses effects

      // Ensure bot token never appears anywhere in logs or /alerts response
      const serializedLogs = JSON.stringify(logs);
      assert.equal(serializedLogs.includes(secretToken), false);

      const alertsRes = await fetch(`${relayUrl}/alerts`);
      const alertsText = await alertsRes.text();
      assert.equal(alertsText.includes(secretToken), false);
    } finally {
      await stopServer(server);
      await stopServer(mockTelegram);
    }
  });

  it("sends the plain text when Telegram refuses the formatting", async () => {
    const bodies = [];
    const result = await sendTelegramMessage({
      botToken: "1:x",
      chatId: "42",
      text: "plain",
      rich: { text: "<b>rich</b>", parse_mode: "HTML", message_effect_id: "7" },
      maxRetries: 0,
      fetchImpl: async (_url, { body }) => {
        bodies.push(JSON.parse(body));
        return bodies.length === 1
          ? new Response('{"description":"EFFECT_ID_INVALID"}', { status: 400 })
          : new Response("{}");
      },
    });
    assert.deepEqual(bodies, [
      { chat_id: "42", text: "<b>rich</b>", disable_web_page_preview: true, parse_mode: "HTML", message_effect_id: "7" },
      { chat_id: "42", text: "plain", disable_web_page_preview: true },
    ]);
    assert.match(result.richError, /EFFECT_ID_INVALID/);
  });

  it("masks bot token even when live Telegram delivery fails permanently", async () => {
    const secretToken = "777888999:AAH_neverLeakThisToken999";
    const failingTelegram = http.createServer((_req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, description: `Unauthorized for /bot${secretToken}` }));
    });
    const telegramBaseUrl = await startServer(failingTelegram);
    const logs = [];
    const { server } = createRelayServer({
      botToken: secretToken,
      chatId: "-100111222",
      apiBaseUrl: telegramBaseUrl,
      timeoutMs: 1000,
      maxRetries: 1,
      retryBaseMs: 10,
      log: (entry) => logs.push(entry),
    });
    const relayUrl = await startServer(server);

    try {
      const res = await fetch(`${relayUrl}/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(SAMPLE_ALERTMANAGER_PAYLOAD),
      });
      assert.equal(res.status, 502);
      const bodyText = await res.text();
      assert.equal(bodyText.includes(secretToken), false);
      assert.equal(JSON.stringify(logs).includes(secretToken), false);
    } finally {
      await stopServer(server);
      await stopServer(failingTelegram);
    }
  });
});
