import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROOT_HOST, originOf } from "./lib/config.mjs";
import { Browser, expectStatus } from "./lib/http.mjs";
import { resetRateLimitKeys } from "./lib/redis.mjs";
import {
  SEEDED,
  assertNoInternalErrorLeak,
  assertNoTokenLeak,
  primarySiteHost,
  registerBuyer,
} from "./lib/fixtures.mjs";

const SITE_A_HOST = primarySiteHost(SEEDED.bachDang);

const SEEDED_COLLECTION_TARGETS = [
  { shop: SEEDED.bachDang, slug: "cotton-220gsm-bach-dang" },
  { shop: SEEDED.saiGon, slug: "chay-bo-sai-gon" },
  { shop: SEEDED.daNang, slug: "cong-so-soi-tu-nhien" },
  { shop: SEEDED.haNoi, slug: "combo-tat-cotton-ha-noi" },
];

/**
 * Parses the JSON payload of the first SSE `event: done` frame from an assistant stream.
 */
function parseSseDonePayload(sseText) {
  const frames = String(sseText || "")
    .replace(/\r\n/g, "\n")
    .split("\n\n");
  for (const frame of frames) {
    let eventName = "";
    const dataLines = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (eventName === "done" && dataLines.length > 0) {
      try {
        return JSON.parse(dataLines.join("\n"));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Extracts the CTA href ("Xem tất cả" / "Khám phá") from the homepage `data-section-type="collection"` block.
 */
function extractCollectionSectionCtaHref(html) {
  const sectionMatch = String(html || "").match(
    /<section\b[^>]*\bdata-section-type=["']collection["'][^>]*>([\s\S]*?)<\/section>/i
  );
  if (!sectionMatch) return null;
  const sectionHtml = sectionMatch[1];
  const anchorRe = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let fallbackCollectionHref = null;
  let m;
  while ((m = anchorRe.exec(sectionHtml)) !== null) {
    const href = m[1].replace(/&amp;/g, "&");
    const label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    if (label.includes("xem tất cả") || label.includes("khám phá")) {
      return href;
    }
    if (!fallbackCollectionHref && href.startsWith("/collections/")) {
      fallbackCollectionHref = href;
    }
  }
  return fallbackCollectionHref;
}

describe("24. Audit-14 Regressions (F-03, F-07, AI13, F-01)", () => {
  before(async () => {
    await resetRateLimitKeys();
    await resetRateLimitKeys("assistant:quota:tokens:*");
  });

  after(async () => {
    await resetRateLimitKeys();
  });

  it("F-03: POST /api/assistant/chat on site host accepts 5,000-char assistant history + new user prompt with 200 SSE stream", async () => {
    const anonSite = new Browser("reg-f03-site").at(SITE_A_HOST);
    const longAssistantReply = "Áo thun Cotton Compact 220gsm thoáng mát, giữ form. "
      .repeat(120)
      .slice(0, 5000);
    assert.equal(longAssistantReply.length, 5000, "test fixture assistant message must be 5,000 chars");

    const res = await anonSite.post(
      "/api/assistant/chat",
      {
        messages: [
          { role: "user", content: "Giới thiệu chi tiết dòng áo thun cotton của cửa hàng." },
          { role: "assistant", content: longAssistantReply },
          { role: "user", content: "Mình cao 1m72 nặng 68kg nên chọn size nào?" },
        ],
      },
      { headers: { accept: "text/event-stream" } }
    );

    expectStatus(res, 200, `POST ${SITE_A_HOST}/api/assistant/chat with 5000-char assistant history`);
    assert.match(
      String(res.headers["content-type"] || ""),
      /text\/event-stream/i,
      `expected text/event-stream, got ${res.headers["content-type"]}`
    );
    assert.match(
      res.text,
      /event:\s*token\b/,
      `SSE stream must begin emitting tokens:\n${res.text.slice(0, 500)}`
    );
    assert.match(
      res.text,
      /event:\s*done\b/,
      `SSE stream must complete with event: done:\n${res.text.slice(0, 500)}`
    );
    assertNoTokenLeak(res.text, "F-03 POST /api/assistant/chat");
    assertNoInternalErrorLeak(res.text, "F-03 POST /api/assistant/chat");
  });

  it("F-07: Buyer notifications BFF returns gateway snake_case on site host, marks all read with CSRF, rejects anon (401) & root host (404)", async () => {
    const anonRoot = new Browser("reg-f07-root").at(ROOT_HOST);
    const anonSite = new Browser("reg-f07-anon-site").at(SITE_A_HOST);

    // 1. Root host rejects buyer notification routes with 404.
    const rootGet = await anonRoot.get("/api/notifications");
    expectStatus(rootGet, 404, `GET ${ROOT_HOST}/api/notifications`);
    assertNoInternalErrorLeak(rootGet.text, "F-07 root GET /api/notifications");

    const rootPost = await anonRoot.post("/api/notifications/read", { mark_all: true });
    expectStatus(rootPost, 404, `POST ${ROOT_HOST}/api/notifications/read`);
    assertNoInternalErrorLeak(rootPost.text, "F-07 root POST /api/notifications/read");

    // 2. Unauthenticated requests on site host return 401.
    const unauthGet = await anonSite.get("/api/notifications");
    expectStatus(unauthGet, 401, `anon GET ${SITE_A_HOST}/api/notifications`);
    assertNoInternalErrorLeak(unauthGet.text, "F-07 anon GET /api/notifications");

    const unauthPost = await anonSite.post("/api/notifications/read", { mark_all: true });
    expectStatus(unauthPost, 401, `anon POST ${SITE_A_HOST}/api/notifications/read`);
    assertNoInternalErrorLeak(unauthPost.text, "F-07 anon POST /api/notifications/read");

    // 3. Dedicated freshly registered buyer on site host.
    const buyerBrowser = new Browser("reg-f07-buyer");
    const buyerSite = buyerBrowser.at(SITE_A_HOST);
    try {
      const buyer = await registerBuyer(buyerSite, "reg-f07");
      const secrets = [buyer.authCookies.access.value, buyer.authCookies.refresh.value];

      const listRes = await buyerSite.get("/api/notifications");
      const listData = expectStatus(listRes, 200, `GET ${SITE_A_HOST}/api/notifications`);
      assertNoTokenLeak(listRes.text, "F-07 GET /api/notifications", secrets);
      assertNoInternalErrorLeak(listRes.text, "F-07 GET /api/notifications");
      assert.ok(Array.isArray(listData?.items), "GET /api/notifications must include items array");
      assert.equal(
        typeof listData?.unread_count,
        "number",
        `GET /api/notifications must return numeric snake_case unread_count, got ${listRes.text}`
      );
      assert.equal(
        typeof listData?.total,
        "number",
        `GET /api/notifications must return numeric snake_case total, got ${listRes.text}`
      );

      // Cross-origin CSRF must be rejected with 403 BAD_ORIGIN.
      const badCsrf = await buyerSite.post(
        "/api/notifications/read",
        { mark_all: true },
        { origin: originOf(ROOT_HOST) }
      );
      expectStatus(badCsrf, 403, "F-07 CSRF POST /api/notifications/read");
      assert.equal(badCsrf.data?.error?.code, "BAD_ORIGIN");

      // Same-origin POST /api/notifications/read { mark_all: true } returns 200 and zeroes unread_count.
      const markRes = await buyerSite.post("/api/notifications/read", { mark_all: true });
      const markData = expectStatus(markRes, 200, `POST ${SITE_A_HOST}/api/notifications/read`);
      assertNoTokenLeak(markRes.text, "F-07 POST /api/notifications/read", secrets);
      assertNoInternalErrorLeak(markRes.text, "F-07 POST /api/notifications/read");
      assert.equal(markData?.unread_count, 0, `mark_all must return unread_count=0, got ${markRes.text}`);

      const afterRes = await buyerSite.get("/api/notifications");
      const afterData = expectStatus(afterRes, 200, `GET ${SITE_A_HOST}/api/notifications after read`);
      assert.equal(
        afterData?.unread_count,
        0,
        `GET /api/notifications after mark_all must have unread_count=0, got ${afterRes.text}`
      );
    } finally {
      await buyerSite.post("/api/auth/logout", {}).catch(() => {});
    }
  });

  it("AI13: POST /api/assistant/feedback submits real chat message_id/conversation_id (200), validates missing fields (400), rejects anon (401) & root host (404)", async () => {
    const anonRoot = new Browser("reg-ai13-root").at(ROOT_HOST);
    const anonSite = new Browser("reg-ai13-anon-site").at(SITE_A_HOST);

    // 1. Root host -> 404.
    const rootRes = await anonRoot.post("/api/assistant/feedback", {
      conversation_id: "conv-root-test",
      message_id: "msg-root-test",
      helpful: true,
    });
    expectStatus(rootRes, 404, `POST ${ROOT_HOST}/api/assistant/feedback`);
    assertNoInternalErrorLeak(rootRes.text, "AI13 root POST /api/assistant/feedback");

    // 2. Unauthenticated site host -> 401.
    const unauthRes = await anonSite.post("/api/assistant/feedback", {
      conversation_id: "conv-anon-test",
      message_id: "msg-anon-test",
      helpful: true,
    });
    expectStatus(unauthRes, 401, `anon POST ${SITE_A_HOST}/api/assistant/feedback`);
    assertNoInternalErrorLeak(unauthRes.text, "AI13 anon POST /api/assistant/feedback");

    // 3. Dedicated authenticated buyer: run a chat turn to obtain real conversation_id & message_id.
    const buyerBrowser = new Browser("reg-ai13-buyer");
    const buyerSite = buyerBrowser.at(SITE_A_HOST);
    try {
      const buyer = await registerBuyer(buyerSite, "reg-ai13");
      const secrets = [buyer.authCookies.access.value, buyer.authCookies.refresh.value];

      const chatRes = await buyerSite.post(
        "/api/assistant/chat",
        {
          messages: [{ role: "user", content: "Chính sách đổi trả của cửa hàng áp dụng bao lâu?" }],
        },
        { headers: { accept: "text/event-stream" } }
      );
      expectStatus(chatRes, 200, `POST ${SITE_A_HOST}/api/assistant/chat (for AI13 feedback)`);
      const doneData = parseSseDonePayload(chatRes.text);
      assert.ok(doneData, `assistant chat SSE must include valid JSON event: done payload`);
      const conversationId = String(doneData.conversation_id || "").trim();
      const messageId = String(doneData.message_id || "").trim();
      assert.ok(
        conversationId.length > 0 && messageId.length > 0,
        `event: done must carry non-empty conversation_id and message_id, got ${JSON.stringify(doneData)}`
      );

      // Missing required fields -> 400.
      const invalidPayloads = [
        {},
        { conversation_id: conversationId, helpful: true },
        { message_id: messageId, helpful: true },
        { conversation_id: conversationId, message_id: messageId },
      ];
      for (const badBody of invalidPayloads) {
        const badRes = await buyerSite.post("/api/assistant/feedback", badBody);
        expectStatus(
          badRes,
          400,
          `POST /api/assistant/feedback with missing fields ${JSON.stringify(badBody)}`
        );
        assertNoInternalErrorLeak(badRes.text, "AI13 missing fields");
      }

      // Cross-origin CSRF -> 403 BAD_ORIGIN.
      const csrfRes = await buyerSite.post(
        "/api/assistant/feedback",
        { conversation_id: conversationId, message_id: messageId, helpful: true },
        { origin: originOf(ROOT_HOST) }
      );
      expectStatus(csrfRes, 403, "AI13 CSRF POST /api/assistant/feedback");
      assert.equal(csrfRes.data?.error?.code, "BAD_ORIGIN");

      // Valid feedback -> 200.
      const okRes = await buyerSite.post("/api/assistant/feedback", {
        conversation_id: conversationId,
        message_id: messageId,
        helpful: true,
      });
      const okData = expectStatus(okRes, 200, `POST ${SITE_A_HOST}/api/assistant/feedback`);
      assertNoTokenLeak(okRes.text, "AI13 POST /api/assistant/feedback", secrets);
      assertNoInternalErrorLeak(okRes.text, "AI13 POST /api/assistant/feedback");
      assert.equal(okData?.ok, true, `expected { ok: true }, got ${okRes.text}`);
    } finally {
      await buyerSite.post("/api/auth/logout", {}).catch(() => {});
    }
  });

  it("F-01: All 4 seeded showcase homepages link their Collection section CTA to a live 200 page", async () => {
    for (const { shop, slug } of SEEDED_COLLECTION_TARGETS) {
      const host = primarySiteHost(shop);
      const visitor = new Browser(`reg-f01-${shop.sub}`).at(host);

      const homeRes = await visitor.page("/");
      expectStatus(homeRes, 200, `GET ${host}/`);
      assertNoInternalErrorLeak(homeRes.text, `F-01 ${host}/`);

      const ctaHref = extractCollectionSectionCtaHref(homeRes.text);
      assert.ok(
        ctaHref && ctaHref.startsWith("/"),
        `GET ${host}/ collection section must render a valid CTA link (expected /collections/${slug})`
      );

      const targetRes = await visitor.page(ctaHref);
      expectStatus(targetRes, 200, `GET ${host}${ctaHref} (from ${shop.sub} homepage collection section)`);
      assertNoInternalErrorLeak(targetRes.text, `F-01 ${host}${ctaHref}`);

      // Also assert the seeded collection slug itself resolves cleanly via both SSR and BFF API.
      const colPageRes = await visitor.page(`/collections/${encodeURIComponent(slug)}`);
      expectStatus(colPageRes, 200, `GET ${host}/collections/${slug}`);
      assertNoInternalErrorLeak(colPageRes.text, `F-01 ${host}/collections/${slug}`);

      const colApiRes = await visitor.get(`/api/collections/${encodeURIComponent(slug)}`);
      const colApiData = expectStatus(colApiRes, 200, `GET ${host}/api/collections/${slug}`);
      assert.equal(
        colApiData?.collection?.slug,
        slug,
        `${host}/api/collections/${slug} must return collection slug=${slug}`
      );
      assert.ok(
        Array.isArray(colApiData?.products) && colApiData.products.length > 0,
        `${host}/api/collections/${slug} must include seeded products of ${shop.sub}`
      );
    }
  });
});
