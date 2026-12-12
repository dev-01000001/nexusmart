// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/assistant/assistant.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createSseParser } from "./sseParser.ts";
import {
  extractAssistantMarkdownLinkHrefs,
  filterDisplayCitations,
  renderAssistantMarkdown,
  sanitizeAssistantLinkUrl,
} from "./assistantMarkdown.ts";
import { formatVoucherHeadline } from "../commerce/cartEnrich.ts";
import { formatPriceRangeVnd } from "../../lib/format.ts";
import { cn } from "../../lib/utils.ts";
import {
  deriveAssistantPageContext,
  getHandoffReasonForPage,
  getStarterPromptsForPage,
  getSupportDockDesktopSide,
  isAboveMobileStickyBar,
  resolveStarterPromptsForPage,
  sanitizeAssistantPageContext,
  shouldShowSupportLauncher,
} from "./pageContext.ts";
import {
  clearPublicAssistantProfileCache,
  fetchPublicAssistantProfile,
  normalizePublicAssistantProfile,
  resolveAssistantDisplayName,
  resolveEffectiveSupportChannels,
} from "./publicProfile.ts";
import {
  buildBuyerAssistantChatPayload,
  executeBuyerHandoffOnce,
  formatBuyerHandoffReceipt,
  formatCartFailureReason,
  formatHandoffCompletedMessage,
  isHandoffOfferToolResult,
  isNearTranscriptBottom,
  prepareAssistantRetryTurn,
  reconcilePendingCartActionsAfterToolResult,
  resolveCartCardsAfterToolResult,
  resolveHandoffOfferButtonState,
} from "./buyerChatRequest.ts";
import {
  extractToolCardData,
  filterDisplayProductCards,
  formatAssistantVoucherCondition,
  formatAssistantVoucherEligibility,
  getAssistantOrderStatusLabel,
  getToolActivityLabel,
  isShopChatFallbackErrorCode,
  normalizeDescribeProduct,
  normalizeReviewSummary,
  normalizeSellerReport,
  resolveAssistantRateLimitCode,
  sanitizeAssistantError,
  shouldDisplayReviewSummary,
  shouldRefreshCartAfterToolResult,
  validateAssistantFeedbackInput,
  validateAssistantMessages,
  validateDescribeProductInput,
  validateSellerReportInput,
} from "./assistantTypes.ts";

// ---- 1. SSE Parser tests ----

test("createSseParser parses token, tool_call, tool_result, done, and error events", () => {
  const events = [];
  const parser = createSseParser((ev) => events.push(ev));

  const stream = [
    ": heartbeat\n\n",
    'event: tool_call\ndata: {"id":"tc_1","name":"search_products","arguments":{"query":"áo mát"}}\n\n',
    'event: tool_result\ndata: {"id":"tc_1","name":"search_products","ok":true,"data":{"products":[{"id":"p1","name":"Áo Dry-Fit","min_price_vnd":229000,"in_stock":true}]}}\n\n',
    'event: token\ndata: {"text":"Mình gợi ý "}\n\n',
    'event: token\ndata: {"text":"Áo Dry-Fit thoáng mát."}\n\n',
    'event: done\ndata: {"conversation_id":"conv_9","message_id":"msg_9"}\n\n',
  ].join("");

  parser.feed(stream);
  parser.flush();

  assert.equal(events.length, 5);
  assert.equal(events[0].type, "tool_call");
  assert.equal(events[0].name, "search_products");
  assert.deepEqual(events[0].arguments, { query: "áo mát" });

  assert.equal(events[1].type, "tool_result");
  assert.equal(events[1].ok, true);
  assert.equal(events[1].name, "search_products");

  assert.equal(events[2].type, "token");
  assert.equal(events[2].text, "Mình gợi ý ");
  assert.equal(events[3].type, "token");
  assert.equal(events[3].text, "Áo Dry-Fit thoáng mát.");

  assert.equal(events[4].type, "done");
  assert.equal(events[4].conversationId, "conv_9");
});

test("createSseParser handles arbitrary chunk splits, CRLF split across chunks, and multi-line data", () => {
  const events = [];
  const parser = createSseParser((ev) => events.push(ev));

  const payload =
    'event: token\r\ndata: {"text":"Xin chào"}\r\n\r\n' +
    "event: token\ndata: Dòng 1\ndata: Dòng 2\n\n" +
    'event: error\r\ndata: {"code":"RATE_LIMITED","message":"Quá nhanh"}';

  // Feed 3 characters at a time to force splits mid-CRLF, mid-field, and mid-JSON.
  for (let i = 0; i < payload.length; i += 3) {
    parser.feed(payload.slice(i, i + 3));
  }
  parser.flush();

  assert.equal(events.length, 3);
  assert.deepEqual(events[0], { type: "token", text: "Xin chào" });
  assert.deepEqual(events[1], { type: "token", text: "Dòng 1\nDòng 2" });
  assert.equal(events[2].type, "error");
  assert.equal(events[2].code, "RATE_LIMITED");
  assert.equal(events[2].message, "Quá nhanh");
});

test("createSseParser falls back gracefully for plain-text token data without explicit event header", () => {
  const events = [];
  const parser = createSseParser((ev) => events.push(ev));
  parser.feed("data: Xin chào bạn\n\ndata:  từ cửa hàng!\n\n");
  parser.flush();

  assert.deepEqual(events, [
    { type: "token", text: "Xin chào bạn" },
    { type: "token", text: " từ cửa hàng!" },
  ]);
});

// ---- 2. Tool Card Extraction tests (aligned with real gateway DTO & assistant tools schemas) ----

test("extractToolCardData parses real search_products ProductHit & gateway searchProductHitDTO and sanitizes unsafe URLs", () => {
  // Real retriever.ProductHit shape from services/assistant/internal/tools/registry.go (search_products)
  // plus real gateway searchProductHitDTO shape (thumbnail_url, slug, default_sku_id).
  const extracted = extractToolCardData({
    type: "tool_result",
    id: "tc_prod",
    name: "search_products",
    ok: true,
    data: {
      shop_id: "shop-a",
      total: 3,
      count: 3,
      products: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          shop_id: "shop-a",
          shop_name: "Xưởng Dệt Hà Nội",
          category_id: "cat-1",
          category: "Áo thun",
          name: "Áo thun Cotton Compact",
          min_price_vnd: 199000,
          max_price_vnd: 229000,
          image_url: "/products/ao-thun-cotton-trang.png",
          in_stock: true,
          score: 0.91,
          skus: [
            {
              id: "sku-cotton-m",
              sku_code: "ATC-TRG-M",
              name: "Trắng / M",
              price_vnd: 199000,
              available_stock: 14,
              attributes: { color: "Trắng", size: "M" },
            },
          ],
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          shop_id: "shop-a",
          slug: "ao-polo",
          name: "Áo Polo Pique",
          min_price_vnd: 289000,
          max_price_vnd: 289000,
          thumbnail_url: "/products/ao-polo-pique.png",
          in_stock: false,
          default_sku_id: "sku-polo-1",
        },
        {
          id: "prod-xss",
          slug: "ao-so-mi",
          name: "Áo Sơ Mi Linen",
          min_price_vnd: 349000,
          image_url: "javascript:alert(1)",
          href: "javascript:alert(2)",
          in_stock: false,
        },
      ],
    },
  });

  assert.equal(extracted.products.length, 3);
  assert.equal(extracted.products[0].href, "/products/11111111-1111-4111-8111-111111111111");
  assert.equal(extracted.products[0].priceVnd, 199000);
  assert.equal(extracted.products[0].image, "/products/ao-thun-cotton-trang.png");
  assert.equal(extracted.products[0].stockLabel, "Còn hàng");
  assert.equal(extracted.products[0].skuId, "sku-cotton-m");

  assert.equal(extracted.products[1].href, "/products/ao-polo");
  assert.equal(extracted.products[1].priceVnd, 289000);
  assert.equal(extracted.products[1].image, "/products/ao-polo-pique.png");
  assert.equal(extracted.products[1].stockLabel, "Hết hàng");
  assert.equal(extracted.products[1].skuId, "sku-polo-1");

  assert.equal(extracted.products[2].href, "/products/ao-so-mi");
  assert.equal(extracted.products[2].image, undefined);
  assert.equal(extracted.products[2].stockLabel, "Hết hàng");
});

test("extractToolCardData handles real add_to_cart confirmation, completed cartDTO, and errors", () => {
  // 1. Unconfirmed add_to_cart from services/assistant/internal/tools/registry.go
  const confirmResult = extractToolCardData({
    type: "tool_result",
    id: "tc_cart_confirm",
    name: "add_to_cart",
    ok: true,
    requiresConfirmation: true,
    data: {
      action: "add_to_cart",
      sku_id: "sku-99",
      quantity: 2,
      product_name: "Áo thun Dry-Fit Cổ Vịt",
      price_vnd: 249000,
      message: "Vui lòng xác nhận thêm 2 sản phẩm (SKU sku-99) vào giỏ hàng của bạn.",
    },
  });
  assert.equal(confirmResult.pendingCartActions.length, 1);
  assert.equal(confirmResult.pendingCartActions[0].skuId, "sku-99");
  assert.equal(confirmResult.pendingCartActions[0].quantity, 2);
  assert.equal(confirmResult.pendingCartActions[0].priceVnd, 249000);
  assert.equal(confirmResult.pendingCartActions[0].status, "pending");

  // 2. Confirmed add_to_cart returning real gateway cartDTO (handlers_cart.go)
  const addedResult = extractToolCardData({
    type: "tool_result",
    id: "tc_cart_added",
    name: "add_to_cart",
    ok: true,
    requiresConfirmation: false,
    data: {
      sku_id: "sku-99",
      quantity: 5,
      clamped_to_stock: true,
      cart_url: "/cart",
      cart: {
        user_id: "buyer-1",
        total_items: 3,
        total_vnd: 747000,
        shop_groups: [
          {
            shop_id: "shop-a",
            shop_name: "Xưởng Dệt Hà Nội",
            subtotal_vnd: 747000,
            total_weight_grams: 750,
            items: [
              {
                sku_id: "sku-99",
                product_id: "prod-99",
                shop_id: "shop-a",
                product_name: "Áo thun Dry-Fit Cổ Vịt",
                sku_name: "Xanh cổ vịt / L",
                image_url: "/products/ao-dryfit.png",
                price_vnd: 249000,
                quantity: 3,
                available_stock: 3,
                selected: true,
                unavailable: false,
              },
            ],
          },
        ],
      },
    },
  });
  assert.equal(addedResult.pendingCartActions.length, 1);
  assert.equal(addedResult.pendingCartActions[0].status, "added");
  assert.equal(addedResult.pendingCartActions[0].productId, "prod-99");
  assert.equal(addedResult.pendingCartActions[0].productName, "Áo thun Dry-Fit Cổ Vịt");
  assert.equal(addedResult.pendingCartActions[0].variantLabel, "Xanh cổ vịt / L");
  assert.equal(addedResult.pendingCartActions[0].priceVnd, 249000);
  assert.equal(addedResult.pendingCartActions[0].quantity, 3);
  assert.match(addedResult.pendingCartActions[0].statusMessage ?? "", /tối đa/);

  // 3. Failed add_to_cart must NOT render a pending confirmation card
  const failedCart = extractToolCardData({
    type: "tool_result",
    id: "tc_cart_fail",
    name: "add_to_cart",
    ok: false,
    error: "sản phẩm tạm hết hàng",
    data: { sku_id: "sku-99", quantity: 1 },
  });
  assert.equal(failedCart.pendingCartActions.length, 0);
});

test("extractToolCardData parses real gateway orderDTO with total_payable_vnd, canonical statuses, and valid site routes", () => {
  // Real gateway orderDTO from services/gateway/internal/router/handlers_order.go
  // returned by get_order_status (both list `orders` and single `order`).
  const listResult = extractToolCardData({
    type: "tool_result",
    id: "tc_order_list",
    name: "get_order_status",
    ok: true,
    requiresAuth: true,
    data: {
      count: 2,
      orders: [
        {
          id: "ord-42",
          order_code: "NM20260042",
          shop_id: "shop-a",
          sales_channel: "STOREFRONT",
          storefront_shop_id: "shop-a",
          status: "PREPARING",
          payment_method: "VIETQR",
          subtotal_vnd: 300000,
          shop_voucher_discount_vnd: 50000,
          shipping_fee_vnd: 30000,
          total_payable_vnd: 280000,
          tracking_code: "GHN88291",
          updated_at: "2026-11-26T01:00:00Z",
        },
        {
          id: "",
          order_code: "NM20260043",
          status: "RETURNED",
          subtotal_vnd: 199000,
          total_payable_vnd: 0,
        },
      ],
    },
  });
  assert.equal(listResult.requiresAuth, true);
  assert.equal(listResult.orders.length, 2);
  assert.equal(listResult.orders[0].totalVnd, 280000);
  assert.equal(listResult.orders[0].statusLabel, "Đang chuẩn bị");
  assert.equal(listResult.orders[0].trackingCode, "GHN88291");
  assert.equal(listResult.orders[0].href, "/orders/ord-42");

  // Zero payable order (fully discounted) must display 0, not subtotal_vnd; fallback route must be real `/orders`.
  assert.equal(listResult.orders[1].totalVnd, 0);
  assert.equal(listResult.orders[1].statusLabel, "Trả hàng/Hoàn tiền");
  assert.equal(listResult.orders[1].href, "/orders");

  // Single order shape (`data.order`) with PENDING status
  const singleResult = extractToolCardData({
    type: "tool_result",
    id: "tc_order_one",
    name: "get_order_status",
    ok: true,
    data: {
      order: {
        id: "ord-99",
        order_code: "NM20260099",
        status: "PENDING",
        subtotal_vnd: 450000,
        shipping_fee_vnd: 25000,
        total_payable_vnd: 475000,
      },
    },
  });
  assert.equal(singleResult.orders.length, 1);
  assert.equal(singleResult.orders[0].totalVnd, 475000);
  assert.equal(singleResult.orders[0].statusLabel, "Chờ thanh toán");
  assert.equal(singleResult.orders[0].href, "/orders/ord-99");

  assert.equal(getAssistantOrderStatusLabel("PENDING"), "Chờ thanh toán");
  assert.equal(getAssistantOrderStatusLabel("PREPARING"), "Đang chuẩn bị");
  assert.equal(getAssistantOrderStatusLabel("RETURNED"), "Trả hàng/Hoàn tiền");
});

test("extractToolCardData maps real search_policies /policies/* citations to real site /policies route", () => {
  // Real policy.Chunk + citations[] from services/assistant/internal/tools/registry.go (search_policies)
  // and services/assistant/internal/policy/rag.go.
  const policyResult = extractToolCardData({
    type: "tool_result",
    id: "tc_policy",
    name: "search_policies",
    ok: true,
    data: {
      count: 3,
      citations: [
        "/policies/returns#thoi-han-va-dieu-kien-doi-tra",
        "/policies/shipping#hang-van-chuyen-tich-hop-ghn-va-ghtk",
      ],
      chunks: [
        {
          id: "returns#thoi-han-va-dieu-kien-doi-tra",
          doc_slug: "returns",
          doc_title: "Chính sách Đổi trả & Hoàn tiền",
          section: "Thời hạn và điều kiện đổi trả",
          citation: "/policies/returns#thoi-han-va-dieu-kien-doi-tra",
          content: "Người mua có quyền gửi yêu cầu đổi trả trong vòng 7 ngày.",
          score: 0.0328,
        },
        {
          id: "shipping#hang-van-chuyen-tich-hop-ghn-va-ghtk",
          doc_slug: "shipping",
          doc_title: "Chính sách Vận chuyển & Địa chỉ",
          section: "Hãng vận chuyển tích hợp (GHN và GHTK)",
          citation: "/policies/shipping#hang-van-chuyen-tich-hop-ghn-va-ghtk",
          content: "NexusMart hợp tác với GHN và GHTK.",
          score: 0.025,
        },
        {
          doc_title: "Liên kết không hợp lệ",
          citation: "javascript:void(0)",
          doc_slug: "returns",
        },
        {
          doc_title: "Route không tồn tại",
          citation: "/unknown-404-route",
        },
      ],
    },
  });
  assert.equal(policyResult.citations.length, 2);
  assert.equal(policyResult.citations[0].href, "/policies#info-policies");
  assert.equal(policyResult.citations[0].title, "Chính sách Đổi trả & Hoàn tiền");
  assert.equal(policyResult.citations[1].href, "/policies#info-policies");
  assert.equal(policyResult.citations[1].title, "Chính sách Vận chuyển & Địa chỉ");

  assert.equal(getToolActivityLabel("search_policies"), "Đang kiểm tra chính sách của cửa hàng...");
  assert.equal(getToolActivityLabel("handoff_to_agent"), "Đang kết nối với nhân viên cửa hàng...");
  assert.equal(getToolActivityLabel("get_seller_report"), "Đang tổng hợp báo cáo kinh doanh...");
});

// ---- 3. Review Summary normalizer tests ----

test("normalizeReviewSummary & shouldDisplayReviewSummary enforce >= 10 reviews and non-empty content", () => {
  const valid = normalizeReviewSummary({
    product_id: "prod-1",
    available: true,
    review_count: 18,
    min_reviews_required: 10,
    average_rating: 4.76,
    summary: "Khách hàng đánh giá cao độ thoáng mát và giữ phom sau nhiều lần giặt.",
    pros: ["Vải cotton mềm mát", "Đường may chắc chắn"],
    cons: ["Form hơi rộng so với bảng size chuẩn"],
    ai_generated: true,
  });
  assert.equal(shouldDisplayReviewSummary(valid), true);
  assert.equal(valid.reviewCount, 18);
  assert.equal(valid.averageRating, 4.8);
  assert.equal(valid.pros.length, 2);
  assert.equal(valid.cons.length, 1);

  const tooFew = normalizeReviewSummary({
    product_id: "prod-2",
    available: true,
    review_count: 9,
    summary: "Chưa đủ mẫu đánh giá.",
    pros: ["Đẹp"],
  });
  assert.equal(shouldDisplayReviewSummary(tooFew), false);

  const emptyContent = normalizeReviewSummary({
    product_id: "prod-3",
    available: true,
    review_count: 25,
    summary: "",
    pros: [],
    cons: [],
  });
  assert.equal(shouldDisplayReviewSummary(emptyContent), false);
});

// ---- 4. Seller Report, Describe Product & Suggest Reply normalizers ----

test("normalizeSellerReport maps real gateway/assistant metrics, stays idempotent across BFF+client, and handles sellerReportDTO", () => {
  // Real POST /api/v1/seller/assistant/report response (handlers_assistant.go:443-458)
  const protoStyle = normalizeSellerReport(
    {
      shop_id: "shop-a",
      period: "7d",
      answer:
        "Doanh thu 7 ngày qua tăng ổn định.\n- Áo thun dẫn đầu lượt bán.\n- Tỷ lệ hủy ở mức thấp.",
      metrics: {
        total_orders: 42,
        completed_orders: 38,
        cancelled_orders: 2,
        cancel_rate_pct: 4.8,
        gross_revenue_vnd: 12540000,
        available_balance_vnd: 9800000,
        pending_balance_vnd: 2300000,
        top_products: [
          {
            product_id: "p1",
            product_name: "Áo thun Cotton Compact",
            units_sold: 24,
            revenue_vnd: 4776000,
          },
        ],
      },
      usage: { input_tokens: 120, output_tokens: 180, total_tokens: 300, cost_vnd: 12 },
    },
    { question: "Sản phẩm bán chạy nhất 7 ngày qua" }
  );

  assert.equal(protoStyle.period, "7d");
  assert.equal(protoStyle.kpis.length, 4);
  assert.equal(protoStyle.kpis[0].value, "12.540.000₫");
  assert.equal(protoStyle.kpis[3].value, "9.800.000₫");
  assert.equal(protoStyle.kpis[3].caption, "Chờ đối soát: 2.300.000₫");
  assert.equal(protoStyle.rows.length, 1);
  assert.equal(protoStyle.rows[0].unitsSold, 24);
  assert.equal(protoStyle.rows[0].revenueVnd, 4776000);

  // Double-normalization: SellerAiReportClient calls normalizeSellerReport on JSON from BFF
  const bffJson = JSON.parse(JSON.stringify(protoStyle));
  const reNormalized = normalizeSellerReport(bffJson, {
    period: "7d",
    question: "Sản phẩm bán chạy nhất 7 ngày qua",
  });
  assert.deepEqual(reNormalized.rows, protoStyle.rows);
  assert.equal(reNormalized.genericRows, undefined);
  assert.equal(reNormalized.tableColumns, undefined);
  assert.deepEqual(reNormalized.kpis, protoStyle.kpis);

  // Real GET /api/v1/seller/reports shape (handlers_order.go:1543-1560: gmv_vnd + cancel_rate_bps)
  const orderReportStyle = normalizeSellerReport({
    report: {
      shop_id: "shop-a",
      from_date: "2026-11-20",
      to_date: "2026-11-26",
      gmv_vnd: 15450000,
      total_orders: 18,
      completed_orders: 14,
      cancelled_orders: 3,
      cancel_rate_bps: 1666,
      top_products: [
        {
          product_id: "prod-1",
          product_name: "Áo Linen",
          units_sold: 12,
          revenue_vnd: 8400000,
          order_count: 9,
        },
      ],
    },
  });
  assert.equal(orderReportStyle.kpis[0].value, "15.450.000₫");
  assert.equal(orderReportStyle.kpis[2].value, "16,7%");
  assert.equal(orderReportStyle.kpis[2].tone, "neg");
  assert.equal(orderReportStyle.rows.length, 1);
  assert.equal(orderReportStyle.rows[0].unitsSold, 12);

  const genericStyle = normalizeSellerReport({
    period: "invalid-period",
    narrative: "Tồn kho 2 SKU đang thấp.",
    kpis: [{ label: "SKU sắp hết", value: 2, tone: "warn" }],
    rows: [{ name: "Áo Polo Kem / L", quantity: 3, revenue_vnd: 867000, status: "Cần nhập" }],
  });
  assert.equal(genericStyle.period, "30d");
  assert.equal(genericStyle.kpis[0].value, "2");
  assert.equal(genericStyle.rows[0].extra, "Cần nhập");
});

test("normalizeDescribeProduct handles object payloads and deduplicates highlights", () => {
  const desc = normalizeDescribeProduct({
    title_suggestion: "Áo thun Cotton Compact 220gsm mặc mát hằng ngày",
    description: "Vải cotton chải kỹ 220gsm giúp đứng phom và thấm hút mồ hôi tốt.",
    highlights: ["Cotton 220gsm thoáng khí", "Bo cổ bền dáng", "Cotton 220gsm thoáng khí"],
    ai_generated: true,
  });
  assert.equal(desc.highlights.length, 2);
  assert.equal(desc.aiGenerated, true);
});

// ---- 5. Validators & buyer-safe error sanitizer ----

test("validators reject malformed inputs and sanitizeAssistantError hides technical jargon", () => {
  assert.equal(validateAssistantMessages([]).ok, false);
  assert.equal(validateAssistantMessages([{ role: "system", content: "hack" }]).ok, false);
  assert.equal(validateAssistantMessages([{ role: "user", content: "   " }]).ok, false);
  const longUser = validateAssistantMessages([{ role: "user", content: "a".repeat(2001) }]);
  assert.equal(longUser.ok, false);
  if (!longUser.ok) {
    assert.equal(longUser.code, "INVALID_MESSAGES");
  }
  const okMsgs = validateAssistantMessages([{ role: "user", content: "  Áo nào mặc mát? " }]);
  assert.equal(okMsgs.ok, true);
  if (okMsgs.ok) {
    assert.equal(okMsgs.messages[0].content, "Áo nào mặc mát?");
  }

  // F-03: long assistant reply in history (>2000 chars) must be truncated instead of blocking follow-up turns.
  const longAssistantReply = "Chính sách đổi trả: " + "a".repeat(5000);
  const followUp = validateAssistantMessages([
    { role: "user", content: "Chính sách đổi trả thế nào?" },
    { role: "assistant", content: longAssistantReply },
    { role: "user", content: "Đổi size có mất phí không?" },
  ]);
  assert.equal(followUp.ok, true);
  if (followUp.ok) {
    assert.equal(followUp.messages.length, 3);
    assert.equal(followUp.messages[1].role, "assistant");
    assert.ok(followUp.messages[1].content.length <= 2000);
    assert.ok(followUp.messages[1].content.startsWith("Chính sách đổi trả: "));
    assert.equal(followUp.messages[2].content, "Đổi size có mất phí không?");
  }

  assert.equal(validateDescribeProductInput({ name: "Áo" }).ok, false);
  const okDesc = validateDescribeProductInput({
    name: "Áo thun Cotton",
    category_name: "Áo thun",
    colors: ["Trắng", "Xám đá"],
    sizes: ["M", "L"],
    price_vnd: 199000.9,
  });
  assert.equal(okDesc.ok, true);
  if (okDesc.ok) {
    assert.equal(okDesc.data.price_vnd, 199000);
    assert.equal(okDesc.data.attributes.colors, "Trắng, Xám đá");
  }

  assert.equal(validateSellerReportInput({ question: "ab", period: "7d" }).ok, false);
  const okRep = validateSellerReportInput({ question: "Doanh thu 7 ngày", period: "7d" });
  assert.equal(okRep.ok, true);

  const sanitized = sanitizeAssistantError("INTERNAL", "pgvector RAG SSE token error");
  assert.equal(/jwt|sse|rag|pgvector|token/i.test(sanitized), false);
  assert.match(sanitizeAssistantError("BUDGET_EXCEEDED"), /giới hạn/);

  // Non-Vietnamese raw SSE/backend error strings (no Vietnamese diacritics) must fall back to Vietnamese.
  const englishErr = sanitizeAssistantError("UPSTREAM_ERROR", "context deadline exceeded");
  assert.equal(
    englishErr,
    "Trợ lý AI hiện không thể trả lời. Vui lòng hỏi lại hoặc nhắn trực tiếp với nhân viên cửa hàng."
  );
  assert.equal(
    sanitizeAssistantError("INTERNAL", "upstream service unavailable"),
    "Trợ lý AI hiện không thể trả lời. Vui lòng hỏi lại hoặc nhắn trực tiếp với nhân viên cửa hàng."
  );
  // Clean Vietnamese error message passes through intact.
  assert.equal(
    sanitizeAssistantError("BAD_REQUEST", "Cửa hàng hiện tạm ngừng nhận đơn."),
    "Cửa hàng hiện tạm ngừng nhận đơn."
  );

  // Raw SKU sentinel "Default" must never surface in assistant cart confirmation cards.
  const defaultSkuCart = extractToolCardData({
    type: "tool_result",
    id: "tc_cart_default",
    name: "add_to_cart",
    ok: true,
    requiresConfirmation: true,
    data: {
      sku_id: "sku-def",
      quantity: 1,
      product_name: "Bình giữ nhiệt",
      sku_name: "Default",
      size: "Default",
    },
  });
  assert.equal(defaultSkuCart.pendingCartActions.length, 1);
  assert.equal(defaultSkuCart.pendingCartActions[0].variantLabel, undefined);
  assert.equal(defaultSkuCart.pendingCartActions[0].size, undefined);
});

test("extractToolCardData handles gateway productDTO (images + skus stock) and normalizeSellerReport preserves genericRows on double-normalization", () => {
  const fromProductDto = extractToolCardData({
    type: "tool_result",
    id: "tc_product_dto",
    name: "search_products",
    ok: true,
    data: {
      products: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          shop_id: "shop-a",
          name: "Quần Short Thể Thao",
          slug: "quan-short-the-thao",
          images: ["/products/quan-short.png"],
          status: "APPROVED",
          min_price_vnd: 179000,
          max_price_vnd: 199000,
          skus: [
            {
              id: "sku-qs-1",
              name: "Đen / L",
              price_vnd: 179000,
              available_stock: 8,
              is_active: true,
            },
          ],
        },
        {
          id: "44444444-4444-4444-8444-444444444444",
          shop_id: "shop-a",
          name: "Áo Khoác Gió",
          slug: "ao-khoac-gio",
          images: [],
          status: "OUT_OF_STOCK",
          min_price_vnd: 420000,
          skus: [],
        },
      ],
    },
  });
  assert.equal(fromProductDto.products.length, 2);
  assert.equal(fromProductDto.products[0].image, "/products/quan-short.png");
  assert.equal(fromProductDto.products[0].stockLabel, "Còn hàng");
  assert.equal(fromProductDto.products[0].skuId, "sku-qs-1");
  assert.equal(fromProductDto.products[0].href, "/products/quan-short-the-thao");
  assert.equal(fromProductDto.products[1].stockLabel, "Hết hàng");

  const firstPass = normalizeSellerReport({
    period: "30d",
    answer: "Tổng hợp tồn kho theo danh mục.",
    rows: [{ category: "Áo thun", low_stock_skus: 3 }],
  });
  assert.deepEqual(firstPass.tableColumns, ["category", "low_stock_skus"]);
  assert.deepEqual(firstPass.genericRows, [{ category: "Áo thun", low_stock_skus: 3 }]);

  const secondPass = normalizeSellerReport(firstPass, { period: "30d" });
  assert.deepEqual(secondPass.tableColumns, firstPass.tableColumns);
  assert.deepEqual(secondPass.genericRows, firstPass.genericRows);
});

test("Mục 5: shouldRefreshCartAfterToolResult returns true only when add_to_cart returns status added and SiteAssistantWidget calls refreshCart", () => {
  // Real confirmed add_to_cart tool_result SSE payload (with gateway cartDTO)
  const addedExtracted = extractToolCardData({
    type: "tool_result",
    id: "tc_add_1",
    name: "add_to_cart",
    ok: true,
    requiresConfirmation: false,
    data: {
      sku_id: "sku-99",
      quantity: 2,
      clamped_to_stock: false,
      cart: {
        user_id: "buyer-1",
        total_items: 2,
        total_vnd: 498000,
        shop_groups: [
          {
            shop_id: "shop-a",
            shop_name: "Shop A",
            subtotal_vnd: 498000,
            total_weight_grams: 400,
            items: [
              {
                sku_id: "sku-99",
                product_id: "prod-99",
                shop_id: "shop-a",
                product_name: "Áo thun Dry-Fit",
                sku_name: "Trắng / L",
                price_vnd: 249000,
                quantity: 2,
                available_stock: 10,
                selected: true,
              },
            ],
          },
        ],
      },
    },
  });
  assert.equal(shouldRefreshCartAfterToolResult(addedExtracted), true);

  // Unconfirmed add_to_cart (status: "pending") must NOT trigger refreshCart
  const pendingExtracted = extractToolCardData({
    type: "tool_result",
    id: "tc_add_2",
    name: "add_to_cart",
    ok: true,
    requiresConfirmation: true,
    data: { sku_id: "sku-99", quantity: 1, product_name: "Áo thun Dry-Fit" },
  });
  assert.equal(shouldRefreshCartAfterToolResult(pendingExtracted), false);

  // Failed add_to_cart or unrelated tool must NOT trigger refreshCart
  const failedExtracted = extractToolCardData({
    type: "tool_result",
    id: "tc_add_3",
    name: "add_to_cart",
    ok: false,
    error: "out of stock",
    data: { sku_id: "sku-99", quantity: 1 },
  });
  assert.equal(shouldRefreshCartAfterToolResult(failedExtracted), false);

  // Verify SiteAssistantWidget wires refreshCart from useStore() in tool_result handler
  const widgetPath = resolve(
    fileURLToPath(new URL(".", import.meta.url)),
    "SiteAssistantWidget.tsx"
  );
  const widgetSrc = readFileSync(widgetPath, "utf8");
  assert.match(widgetSrc, /useStore\(\)/);
  assert.match(widgetSrc, /refreshCart/);
  assert.ok(widgetSrc.includes("shouldRefreshCartAfterToolResult"));
  assert.match(widgetSrc, /void\s+refreshCart\(\)/);
});

// ---- 6. Assistant markdown parser & safe React renderer tests ----

test("renderAssistantMarkdown formats bold, bullet lists, plain inline code, and strips buyer UUIDs", () => {
  const input = [
    "Dưới đây là các sản phẩm phù hợp:",
    "- **Áo thun Cotton Compact 220gsm Trắng** (Mã: `6b57d22d-1234-4567-89ab-cdef01234567`) — Giá: 199.000₫ (Còn hàng) | Phân loại: Trắng / M [11111111-2222-4333-8444-555555555555, tồn: 14]",
    "- **Áo Polo Pique** — Mã đơn `NM20260042` và mã SKU `ATC-M`",
    "- Mã SKU: `aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`",
    "Liên hệ trực tiếp hoặc xem mã 99999999-8888-4777-8666-555555555555 nếu cần hỗ trợ.",
  ].join("\n");

  const html = renderToStaticMarkup(renderAssistantMarkdown(input, { stripUuids: true }));

  assert.match(html, /<p>Dưới đây là các sản phẩm phù hợp:<\/p>/);
  assert.match(
    html,
    /<ul><li><strong>Áo thun Cotton Compact 220gsm Trắng<\/strong> — Giá: 199\.000₫ \(Còn hàng\) \| Phân loại: Trắng \/ M \[tồn: 14\]<\/li>/
  );
  // Inline `code` becomes plain text (no <code> tag and no backticks)
  assert.match(
    html,
    /<li><strong>Áo Polo Pique<\/strong> — Mã đơn NM20260042 và mã SKU ATC-M<\/li><\/ul>/
  );
  assert.equal(html.includes("<code"), false);
  assert.equal(html.includes("`"), false);
  // Empty bullet after stripping UUID-only line is omitted
  assert.equal((html.match(/<li>/g) ?? []).length, 2);
  // Bare UUID and (Mã: `uuid`) are completely removed
  assert.equal(html.includes("6b57d22d"), false);
  assert.equal(html.includes("11111111"), false);
  assert.equal(html.includes("aaaaaaaa"), false);
  assert.equal(html.includes("99999999"), false);
  assert.equal(html.includes("(Mã:"), false);
  assert.match(html, /<p>Liên hệ trực tiếp hoặc xem mã nếu cần hỗ trợ\.<\/p>/);

  // With stripUuids: false, UUIDs are preserved while markdown still renders cleanly
  const sellerHtml = renderToStaticMarkup(
    renderAssistantMarkdown("Gian hàng **Xưởng Dệt** (`6b57d22d-1234-4567-89ab-cdef01234567`)", {
      stripUuids: false,
    })
  );
  assert.match(
    sellerHtml,
    /<p>Gian hàng <strong>Xưởng Dệt<\/strong> \(6b57d22d-1234-4567-89ab-cdef01234567\)<\/p>/
  );
});

test("renderAssistantMarkdown allows only real site internal links, preserves UUID in href, rewrites /policies/<slug> to /policies#info-policies, and renders unknown routes and https/XSS/javascript: as plain text", () => {
  assert.equal(sanitizeAssistantLinkUrl("/products/ao-thun"), "/products/ao-thun");
  assert.equal(sanitizeAssistantLinkUrl("/products/ao-thun?a=1#b"), "/products/ao-thun?a=1#b");
  assert.equal(sanitizeAssistantLinkUrl("/collections/bst-he"), "/collections/bst-he");
  assert.equal(sanitizeAssistantLinkUrl("/orders/ord-123"), "/orders/ord-123");
  assert.equal(sanitizeAssistantLinkUrl("/cart"), "/cart");
  assert.equal(sanitizeAssistantLinkUrl("/gio-hang"), "/cart");
  assert.equal(
    sanitizeAssistantLinkUrl("/pages/huong-dan-chon-size"),
    "/pages/huong-dan-chon-size"
  );
  assert.equal(sanitizeAssistantLinkUrl("/policies#returns"), "/policies#returns");
  // UC-AI11: Policy RAG links /policies/<slug>#<anchor> rewrite to the real storefront /policies#info-policies route
  assert.equal(
    sanitizeAssistantLinkUrl("/policies/returns#thoi-han-va-dieu-kien-doi-tra"),
    "/policies#info-policies"
  );
  assert.equal(sanitizeAssistantLinkUrl("/policies/shipping#ghn"), "/policies#info-policies");
  assert.equal(sanitizeAssistantLinkUrl("/policies/warranty"), "/policies#info-policies");
  // Non-existent internal routes (including multi-segment /policies/a/b) must render as plain text
  for (const nonSiteInternal of [
    "/policies/returns/nested",
    "/p/ok?a=1#b",
    "/products/a/b/c",
    "/seller/orders",
    "/admin/sites",
    "/s/bach-dang/products",
    "/api/cart",
    "/unknown-route",
  ]) {
    assert.equal(
      sanitizeAssistantLinkUrl(nonSiteInternal),
      "",
      `expected non-site route rejected: ${nonSiteInternal}`
    );
  }
  // External URLs (including https), dot-normalization bypasses, and unsafe schemes are rejected
  for (const bad of [
    "https://nexusmart.vn/huong-dan?a=1#size",
    "http://insecure.example.com",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.com",
    "/.//evil.com",
    "/a/..//evil.com",
    "/%2e//evil.com",
    "/../admin",
    "/\\evil.com",
    "/\t/evil.com",
  ]) {
    assert.equal(sanitizeAssistantLinkUrl(bad), "", `expected unsafe URL rejected: ${bad}`);
  }

  const safeInput =
    "Xem [Áo thun (Mã: `6b57d22d-1234-4567-89ab-cdef01234567`)](/products/6b57d22d-1234-4567-89ab-cdef01234567) hoặc [Link ngoài](https://phish.example.com/login).";
  const safeHtml = renderToStaticMarkup(renderAssistantMarkdown(safeInput, { stripUuids: true }));
  assert.match(safeHtml, /<a href="\/products\/6b57d22d-1234-4567-89ab-cdef01234567">Áo thun<\/a>/);
  // https link rendered as plain text (no <a>, no URL leak)
  assert.match(safeHtml, /hoặc Link ngoài\.<\/p>/);
  assert.equal(safeHtml.includes("phish.example.com"), false);

  const xssInput = [
    '<script>alert("xss")</script> <img src=x onerror=alert(1)>',
    "- [Nhấn ngay](javascript:void0)",
    "- [Link ngoặc lồng](javascript:alert(1))",
    "- [Data link](data:text/html,<h1>x</h1>)",
    "- [Data ngoặc](data:text/html,<script>alert(3)</script>)",
    "- [HTTPS ngoài](https://evil.example/pay) và [Proto-rel](//evil.com/x)",
    "- [Chuẩn hoá lách](/.//evil.com)",
  ].join("\n");
  const xssHtml = renderToStaticMarkup(renderAssistantMarkdown(xssInput));

  assert.equal(xssHtml.includes("<script>"), false);
  assert.equal(xssHtml.includes("<img"), false);
  assert.equal(xssHtml.includes("<a "), false);
  assert.equal(xssHtml.includes("evil.example"), false);
  assert.match(xssHtml, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
  assert.match(xssHtml, /<li>Nhấn ngay<\/li>/);
  // Nested-paren link stays plain escaped text (no <a>)
  assert.match(xssHtml, /<li>\[Link ngoặc lồng\]\(javascript:alert\(1\)\)<\/li>/);
  assert.match(xssHtml, /<li>Data link<\/li>/);
  assert.match(
    xssHtml,
    /<li>\[Data ngoặc\]\(data:text\/html,&lt;script&gt;alert\(3\)&lt;\/script&gt;\)<\/li>/
  );
  assert.match(xssHtml, /<li>HTTPS ngoài và Proto-rel<\/li>/);
  assert.match(xssHtml, /<li>Chuẩn hoá lách<\/li>/);

  // UC-AI11: Policy RAG citation markdown links (/policies/<slug>#<anchor>) rewrite to real storefront /policies#info-policies instead of 404
  const policyMd =
    "Nguồn tham khảo: [Chính sách đổi trả – Điều kiện đổi trả](/policies/returns#dieu-kien-doi-tra). Xem thêm tại [Giỏ hàng](/cart).";
  const policyHtml = renderToStaticMarkup(renderAssistantMarkdown(policyMd));
  assert.equal(policyHtml.includes("/policies/returns"), false);
  assert.match(
    policyHtml,
    /<a href="\/policies#info-policies">Chính sách đổi trả – Điều kiện đổi trả<\/a>\./
  );
  assert.match(policyHtml, /<a href="\/cart">Giỏ hàng<\/a>/);

  // Unknown multi-segment policy paths or non-existent routes still render as plain text
  const invalidPolicyHtml = renderToStaticMarkup(
    renderAssistantMarkdown(
      "Xem [Đường dẫn lạ](/policies/returns/extra) hoặc [Trang lạ](/khong-ton-tai)."
    )
  );
  assert.equal(invalidPolicyHtml.includes("<a "), false);
  assert.match(invalidPolicyHtml, /Đường dẫn lạ hoặc Trang lạ\./);
});

/**
 * Measures the minimum synchronous CPU time (in ms) over `runs` invocations using
 * `process.cpuUsage()` so OS scheduler preemption under heavy host load does not
 * distort complexity-scaling checks. Stops early if every run so far exceeds `safetyLimitMs`.
 */
function measureMinCpuMs(fn, runs = 5, safetyLimitMs = 5_000) {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = process.cpuUsage();
    fn();
    const diff = process.cpuUsage(start);
    const ms = (diff.user + diff.system) / 1000;
    if (ms < best) best = ms;
    if (best >= safetyLimitMs) break;
  }
  return best;
}

/**
 * Measures O(n) vs O(n^2) scaling by comparing min-of-runs CPU time at `n` and `4n`.
 * Linear algorithms scale by ~4x; quadratic algorithms scale by ~16x.
 * Guards against tiny denominators by doubling `n` while `t(n) < minBaseMs` (up to `maxN`)
 * and flooring the denominator with `Math.max(tN, 1)`.
 */
function measureScalingRatio(
  buildInput,
  fn,
  { baseN = 5_000, maxN = 20_000, minBaseMs = 2, runs = 5, safetyLimitMs = 5_000 } = {}
) {
  const warmInput = buildInput(Math.min(baseN, 2_000));
  for (let i = 0; i < 3; i++) fn(warmInput);

  let n = baseN;
  let inputN = buildInput(n);
  let tN = measureMinCpuMs(() => fn(inputN), runs, safetyLimitMs);
  while (tN < minBaseMs && n * 2 <= maxN) {
    n *= 2;
    inputN = buildInput(n);
    tN = measureMinCpuMs(() => fn(inputN), runs, safetyLimitMs);
  }

  if (tN >= safetyLimitMs) {
    return { n, tN, t4N: tN, ratio: Infinity };
  }

  const input4N = buildInput(n * 4);
  const t4N = measureMinCpuMs(() => fn(input4N), runs, safetyLimitMs);
  const ratio = t4N / Math.max(tN, 1);
  return { n, tN, t4N, ratio };
}

test("measureScalingRatio catches quadratic O(n^2) growth (ratio > 10)", () => {
  let sink = 0;
  const quadraticWork = (s) => {
    let acc = 0;
    for (let i = 0; i < s.length; i++) {
      const ci = s.charCodeAt(i);
      for (let j = i; j < s.length; j++) {
        acc = (acc + (ci ^ s.charCodeAt(j))) | 0;
      }
    }
    sink = (sink + acc) | 0;
    return acc;
  };

  const { n, tN, t4N, ratio } = measureScalingRatio((size) => "a".repeat(size), quadraticWork, {
    baseN: 500,
    maxN: 8_000,
  });
  assert.equal(typeof sink, "number");
  assert.ok(
    ratio > 10,
    `Expected quadratic helper self-test to report ratio > 10, got t(${n})=${tN.toFixed(2)}ms, t(${n * 4})=${t4N.toFixed(2)}ms, ratio=${ratio.toFixed(2)}`
  );
});

test("renderAssistantMarkdown scales linearly (t(4n)/t(n) < 10) on adversarial ReDoS inputs", () => {
  const cases = [
    ["unclosed link", (n) => `[x](${"a".repeat(n)}`],
    ["unclosed bold", (n) => `**${"a".repeat(n)}`],
    ["unclosed backtick", (n) => `\`${"a".repeat(n)}`],
    ["open brackets", (n) => "[".repeat(n)],
    ["open paren spaces", (n) => `(${" ".repeat(n)}`],
    ["partial id label", (n) => `(mã: ${"a".repeat(n)}`],
    ["partial id spaces", (n) => `(mã: ${" ".repeat(n)}z`],
    ["repeated bullet star", (n) => "* ".repeat(Math.floor(n / 2))],
    ["repeated trailing stars", (n) => `${"*".repeat(n)}a`],
    ["repeated bold token", (n) => "**a".repeat(Math.ceil(n / 3)).slice(0, n)],
  ];

  const safetyLimitMs = 5_000;
  for (const [name, buildSample] of cases) {
    for (const streaming of [true, false]) {
      const { n, tN, t4N, ratio } = measureScalingRatio(
        buildSample,
        (sample) => renderAssistantMarkdown(sample, { stripUuids: true, streaming }),
        { safetyLimitMs }
      );
      assert.ok(
        tN < safetyLimitMs && t4N < safetyLimitMs,
        `ReDoS safety limit exceeded for "${name}" (streaming=${streaming}): t(${n})=${tN.toFixed(1)}ms, t(${n * 4})=${t4N.toFixed(1)}ms`
      );
      assert.ok(
        ratio < 10,
        `Super-linear scaling detected for "${name}" (streaming=${streaming}): t(${n})=${tN.toFixed(2)}ms, t(${n * 4})=${t4N.toFixed(2)}ms, ratio=${ratio.toFixed(2)}`
      );
    }
  }
});

test("renderAssistantMarkdown strips unclosed ** and streaming partial markers without flicker", () => {
  // Unclosed ** strips raw symbols instead of leaking **
  const unclosedHtml = renderToStaticMarkup(
    renderAssistantMarkdown("Gợi ý: **Áo thun Cotton Compact")
  );
  assert.equal(unclosedHtml, "<p>Gợi ý: Áo thun Cotton Compact</p>");
  assert.equal(unclosedHtml.includes("**"), false);

  // Streaming trailing markers (*, **, closing single *, unclosed backtick, unclosed link URL)
  assert.equal(
    renderToStaticMarkup(renderAssistantMarkdown("Gợi ý: *", { streaming: true })),
    "<p>Gợi ý: </p>"
  );
  assert.equal(
    renderToStaticMarkup(renderAssistantMarkdown("Gợi ý: **", { streaming: true })),
    "<p>Gợi ý: </p>"
  );
  assert.equal(
    renderToStaticMarkup(renderAssistantMarkdown("Gợi ý: **Áo thun*", { streaming: true })),
    "<p>Gợi ý: Áo thun</p>"
  );
  assert.equal(
    renderToStaticMarkup(renderAssistantMarkdown("Mã: `ATC-M", { streaming: true })),
    "<p>Mã: ATC-M</p>"
  );
  assert.equal(
    renderToStaticMarkup(renderAssistantMarkdown("Xem [Giỏ hàng](/gio-ha", { streaming: true })),
    "<p>Xem Giỏ hàng</p>"
  );

  // Prefix-by-prefix streaming sweep on real assistant product line:
  // never throws, never flickers raw **, `, or UUID across any chunk boundary.
  const fullLine =
    "- **Áo thun Cotton Compact** (Mã: `6b57d22d-1234-4567-89ab-cdef01234567`) — Giá: 199.000₫";
  for (let k = 1; k <= fullLine.length; k++) {
    const prefix = fullLine.slice(0, k);
    const rendered = renderToStaticMarkup(
      renderAssistantMarkdown(prefix, { stripUuids: true, streaming: true })
    );
    assert.equal(rendered.includes("**"), false, `raw ** leaked at prefix ${k}: ${rendered}`);
    assert.equal(rendered.includes("`"), false, `raw backtick leaked at prefix ${k}: ${rendered}`);
    assert.equal(rendered.includes("6b57d22d"), false, `UUID leaked at prefix ${k}: ${rendered}`);
  }
});

test("SiteAssistantWidget & seller AI reports share renderAssistantMarkdown safely without dangerouslySetInnerHTML", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  const sellerReportSrc = readFileSync(
    resolve(dir, "../seller/assistant/AssistantReportsPanel.tsx"),
    "utf8"
  );

  assert.equal(widgetSrc.includes("dangerouslySetInnerHTML"), false);
  assert.equal(sellerReportSrc.includes("dangerouslySetInnerHTML"), false);
  assert.ok(widgetSrc.includes("renderAssistantMarkdown"));
  assert.ok(sellerReportSrc.includes("renderAssistantMarkdown"));
  // Raw msg.content still passed unchanged to backend history and aria-live="polite" preserved
  assert.match(widgetSrc, /aria-live="polite"/);
  assert.match(widgetSrc, /content:\s*m\.content\.trim\(\)/);
});

test("AI13: validateAssistantFeedbackInput enforces required fields, types, and 1000-char comment cap", () => {
  // Missing or empty required fields -> rejected
  assert.equal(validateAssistantFeedbackInput(null).ok, false);
  assert.equal(validateAssistantFeedbackInput({}).ok, false);
  assert.equal(validateAssistantFeedbackInput({ message_id: "msg-1", helpful: true }).ok, false);
  assert.equal(
    validateAssistantFeedbackInput({ conversation_id: "conv-1", helpful: true }).ok,
    false
  );
  assert.equal(
    validateAssistantFeedbackInput({ conversation_id: "   ", message_id: "msg-1", helpful: true })
      .ok,
    false
  );
  assert.equal(
    validateAssistantFeedbackInput({ conversation_id: "conv-1", message_id: "msg-1" }).ok,
    false
  );
  // Wrong types -> rejected
  assert.equal(
    validateAssistantFeedbackInput({
      conversation_id: "conv-1",
      message_id: "msg-1",
      helpful: "true",
    }).ok,
    false
  );
  assert.equal(
    validateAssistantFeedbackInput({
      conversation_id: "conv-1",
      message_id: "msg-1",
      helpful: true,
      comment: 123,
    }).ok,
    false
  );
  // Comment > 1000 chars -> rejected
  const overComment = validateAssistantFeedbackInput({
    conversation_id: "conv-1",
    message_id: "msg-1",
    helpful: false,
    comment: "x".repeat(1001),
  });
  assert.equal(overComment.ok, false);

  // Valid without comment
  const okNoComment = validateAssistantFeedbackInput({
    conversation_id: " conv-1 ",
    message_id: " msg-1 ",
    helpful: true,
  });
  assert.equal(okNoComment.ok, true);
  if (okNoComment.ok) {
    assert.deepEqual(okNoComment.data, {
      conversation_id: "conv-1",
      message_id: "msg-1",
      helpful: true,
      comment: "",
    });
  }

  // Valid with 1000-char comment
  const okWithComment = validateAssistantFeedbackInput({
    conversation_id: "conv-2",
    message_id: "msg-2",
    helpful: false,
    comment: "  " + "a".repeat(1000) + "  ",
  });
  assert.equal(okWithComment.ok, true);
  if (okWithComment.ok) {
    assert.equal(okWithComment.data.helpful, false);
    assert.equal(okWithComment.data.comment.length, 1000);
  }
});

test("v-10: handoff_to_agent tool_result only surfaces handoff_offer button, triggers /api/assistant/handoff once, and stays locked in preview", async () => {
  const events = [];
  const parser = createSseParser((ev) => events.push(ev));

  parser.feed(
    [
      `event: tool_result\ndata: ${JSON.stringify({
        id: "tc_handoff_offer",
        name: "handoff_to_agent",
        ok: true,
        data: { handoff_offer: true },
      })}\n\n`,
      `event: tool_result\ndata: ${JSON.stringify({
        id: "tc_handoff_legacy",
        name: "handoff_to_agent",
        ok: true,
        data: {
          ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
          ticket_code: "#HT-141740AB",
          status: "open",
        },
      })}\n\n`,
      `event: tool_result\ndata: ${JSON.stringify({
        id: "tc_handoff_unauth",
        name: "handoff_to_agent",
        ok: false,
        requires_auth: true,
        error: "Bạn cần đăng nhập.",
      })}\n\n`,
    ].join("")
  );
  parser.flush();

  assert.equal(events.length, 3);
  assert.equal(isHandoffOfferToolResult(events[0]), true);
  // Legacy ticket_code/status payload without handoff_offer: true MUST NOT trigger offer or auto-receipt
  assert.equal(isHandoffOfferToolResult(events[1]), false);
  assert.equal(isHandoffOfferToolResult(events[2]), false);
  assert.equal(
    isHandoffOfferToolResult({ name: "search_products", ok: true, data: { handoff_offer: true } }),
    false
  );
  assert.equal(
    isHandoffOfferToolResult({
      name: "handoff_to_agent",
      ok: true,
      data: { handoff_offer: false },
    }),
    false
  );

  // Ready state on storefront
  assert.deepEqual(
    resolveHandoffOfferButtonState({ isPreview: false, handoffBusy: false, handoffReceipt: null }),
    { label: "Chuyển cho nhân viên", disabled: false, helperText: null }
  );

  // Preview mode: button renders but is locked with storefront-only note
  assert.deepEqual(
    resolveHandoffOfferButtonState({ isPreview: true, handoffBusy: false, handoffReceipt: null }),
    {
      label: "Chuyển cho nhân viên",
      disabled: true,
      helperText: "Chỉ hoạt động trên website cửa hàng.",
    }
  );

  // Clicking the handoff button invokes /api/assistant/handoff at most ONCE (even under rapid double-click + post-complete repeat)
  const inFlightRef = { current: false };
  let completedReceipt = null;
  let handoffCalls = 0;

  // Preview click -> blocked, 0 calls
  const previewOutcome = await executeBuyerHandoffOnce({
    isPreview: true,
    isAuthenticated: true,
    inFlightRef,
    completedReceipt,
    sendRequest: async () => {
      handoffCalls += 1;
      return {};
    },
  });
  assert.deepEqual(previewOutcome, { kind: "blocked_preview" });
  assert.equal(handoffCalls, 0);

  // Unauthenticated click -> requires_auth, 0 calls
  const guestOutcome = await executeBuyerHandoffOnce({
    isPreview: false,
    isAuthenticated: false,
    inFlightRef,
    completedReceipt,
    sendRequest: async () => {
      handoffCalls += 1;
      return {};
    },
  });
  assert.deepEqual(guestOutcome, { kind: "requires_auth" });
  assert.equal(handoffCalls, 0);

  // Concurrent double-click on storefront -> exactly 1 API call
  let releaseFetch;
  const firstPromise = executeBuyerHandoffOnce({
    isPreview: false,
    isAuthenticated: true,
    inFlightRef,
    completedReceipt,
    sendRequest: async () => {
      handoffCalls += 1;
      await new Promise((r) => {
        releaseFetch = r;
      });
      return {
        ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
        conversation_id: "chat-conv-42",
        status: "open",
        within_business_hours: true,
      };
    },
  });
  const secondConcurrent = await executeBuyerHandoffOnce({
    isPreview: false,
    isAuthenticated: true,
    inFlightRef,
    completedReceipt,
    sendRequest: async () => {
      handoffCalls += 1;
      return {};
    },
  });
  assert.deepEqual(secondConcurrent, { kind: "already_handled" });
  releaseFetch();
  const firstOutcome = await firstPromise;
  assert.equal(firstOutcome.kind, "ok");
  assert.equal(handoffCalls, 1);

  if (firstOutcome.kind === "ok") {
    completedReceipt = firstOutcome.receipt;
    assert.equal(completedReceipt.ticketCode, "#HT-141740AB");
    assert.equal(
      formatHandoffCompletedMessage(completedReceipt.ticketCode),
      "Đã chuyển cho nhân viên cửa hàng (phiếu #HT-141740AB). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn."
    );
    assert.deepEqual(
      resolveHandoffOfferButtonState({
        isPreview: false,
        handoffBusy: false,
        handoffReceipt: completedReceipt,
      }),
      {
        label: "Chuyển cho nhân viên",
        disabled: true,
        helperText:
          "Đã chuyển cho nhân viên cửa hàng (phiếu #HT-141740AB). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn.",
      }
    );
  }

  // Subsequent click after completion -> already_handled, still 1 call total
  const afterComplete = await executeBuyerHandoffOnce({
    isPreview: false,
    isAuthenticated: true,
    inFlightRef,
    completedReceipt,
    sendRequest: async () => {
      handoffCalls += 1;
      return {};
    },
  });
  assert.deepEqual(afterComplete, { kind: "already_handled" });
  assert.equal(handoffCalls, 1);

  // formatBuyerHandoffReceipt still formats HTTP /api/assistant/handoff responses cleanly
  const offline = formatBuyerHandoffReceipt({
    ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
    summary: "Hỏi đổi trả buổi tối.",
    status: "queued_offline",
    within_business_hours: false,
  });
  assert.equal(offline.ticketCode, "#HT-141740AB");
  assert.equal(offline.isOfflineQueue, true);
});

test("run8 #3: reconcilePendingCartActionsAfterToolResult keeps pending cards untouched on non-added tool results and updates on cartAdded", () => {
  const pendingMessages = [
    {
      id: "u1",
      role: "user",
      content: "Thêm bộ ấm chén vào giỏ",
    },
    {
      id: "a1",
      role: "assistant",
      content: "Xác nhận thêm sản phẩm vào giỏ?",
      pendingCartActions: [
        {
          id: "cart-1",
          skuId: "sku-1",
          productName: "Bộ ấm chén men lam",
          quantity: 1,
          status: "pending",
        },
      ],
    },
  ];

  // 1. Failed add_to_cart (cartAdded: false) leaves existing pending card untouched (no server-side confirmation turn)
  const otherProductFail = reconcilePendingCartActionsAfterToolResult(
    pendingMessages,
    {
      name: "add_to_cart",
      ok: false,
      error: "Sản phẩm B hiện đã hết hàng, không thể thêm vào giỏ hàng.",
    },
    { cartAdded: false }
  );
  assert.equal(otherProductFail, pendingMessages);
  assert.equal(otherProductFail[1].pendingCartActions[0].status, "pending");

  // 2. Success (cartAdded: true) transitions matching pending card to "added"
  const addedMessages = reconcilePendingCartActionsAfterToolResult(
    pendingMessages,
    { name: "add_to_cart", ok: true, data: { cart: {} } },
    { cartAdded: true }
  );
  assert.equal(addedMessages[1].pendingCartActions[0].status, "added");
  assert.equal(addedMessages[1].pendingCartActions[0].statusMessage, "Đã thêm vào giỏ hàng.");

  // 3. Unrelated tool failure or new requiresConfirmation leaves pending messages untouched by reference
  assert.equal(
    reconcilePendingCartActionsAfterToolResult(
      pendingMessages,
      { name: "search_products", ok: false, error: "Lỗi tìm kiếm" },
      { cartAdded: false }
    ),
    pendingMessages
  );
  assert.equal(
    reconcilePendingCartActionsAfterToolResult(
      pendingMessages,
      { name: "add_to_cart", ok: false, requiresConfirmation: true },
      { cartAdded: false }
    ),
    pendingMessages
  );

  // 4. formatCartFailureReason handles empty/technical/Vietnamese inputs cleanly
  assert.equal(
    formatCartFailureReason(""),
    "Không thể thêm sản phẩm vào giỏ hàng lúc này. Vui lòng thử lại sau."
  );
  assert.equal(
    formatCartFailureReason("", true),
    "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
  );
  assert.equal(
    formatCartFailureReason("không tìm thấy phân loại sản phẩm (SKU) hợp lệ"),
    "Không tìm thấy phân loại sản phẩm (SKU) hợp lệ."
  );
});

test("round 18: resolveCartCardsAfterToolResult preserves extracted product/cart cards and reconciles prior pending cards", () => {
  const addedCard = {
    id: "cart-2",
    skuId: "sku-at02-b4",
    productName: "Ấm trà men lam Bát Tràng",
    variantLabel: "Xanh ngọc",
    priceVnd: 450000,
    quantity: 1,
    status: "added",
    statusMessage: "Đã thêm vào giỏ hàng.",
  };
  const extractedProducts = [
    {
      id: "prod-at02",
      slug: "am-tra-men-lam",
      name: "Ấm trà men lam Bát Tràng",
      priceVnd: 450000,
      href: "/products/am-tra-men-lam",
    },
  ];
  const addOkEvent = {
    name: "add_to_cart",
    ok: true,
    data: { sku_id: "sku-at02-b4", quantity: 1, cart: {} },
  };

  const messagesWithPending = [
    { id: "u1", role: "user", content: "Thêm mã SKU GML-AT02-B4 vào giỏ" },
    {
      id: "a1",
      role: "assistant",
      content: "Bạn xác nhận thêm sản phẩm này vào giỏ nhé?",
      pendingCartActions: [
        {
          id: "cart-1",
          skuId: "sku-at02-b4",
          productName: "Ấm trà men lam Bát Tràng",
          variantLabel: "Xanh ngọc",
          priceVnd: 450000,
          quantity: 1,
          status: "pending",
        },
      ],
    },
    { id: "u2", role: "user", content: "có" },
    { id: "a2", role: "assistant", content: "" },
  ];

  // 1. When cartAdded is true, updates prior pending card while keeping extracted cards (no confirmed-turn suppression)
  const addedWithPending = resolveCartCardsAfterToolResult(messagesWithPending, addOkEvent, {
    cartAdded: true,
    extractedProducts,
    extractedPendingCartActions: [addedCard],
  });
  assert.equal(addedWithPending.messages[1].pendingCartActions[0].status, "added");
  assert.equal(
    addedWithPending.messages[1].pendingCartActions[0].statusMessage,
    "Đã thêm vào giỏ hàng."
  );
  assert.deepEqual(addedWithPending.cartActionsForCurrentTurn, [addedCard]);
  assert.deepEqual(addedWithPending.productsForCurrentTurn, extractedProducts);

  // Clamped-to-stock message is preserved on the updated prior card
  const clampedCard = {
    ...addedCard,
    statusMessage: "Đã thêm số lượng tối đa còn sẵn vào giỏ hàng.",
  };
  const addedClamped = resolveCartCardsAfterToolResult(messagesWithPending, addOkEvent, {
    cartAdded: true,
    extractedProducts,
    extractedPendingCartActions: [clampedCard],
  });
  assert.equal(
    addedClamped.messages[1].pendingCartActions[0].statusMessage,
    "Đã thêm số lượng tối đa còn sẵn vào giỏ hàng."
  );

  // 2. Without prior pending card -> keeps result card on current reply
  const messagesNoPending = [
    { id: "u2", role: "user", content: "có" },
    { id: "a2", role: "assistant", content: "" },
  ];
  const withoutPending = resolveCartCardsAfterToolResult(messagesNoPending, addOkEvent, {
    cartAdded: true,
    extractedProducts,
    extractedPendingCartActions: [addedCard],
  });
  assert.equal(withoutPending.messages, messagesNoPending);
  assert.deepEqual(withoutPending.cartActionsForCurrentTurn, [addedCard]);
  assert.deepEqual(withoutPending.productsForCurrentTurn, extractedProducts);

  // 3. Unrelated tool (e.g. search_products) preserves extracted cards
  const searchTurn = resolveCartCardsAfterToolResult(
    messagesWithPending,
    { name: "search_products", ok: true, data: {} },
    {
      cartAdded: false,
      extractedProducts,
      extractedPendingCartActions: [],
    }
  );
  assert.deepEqual(searchTurn.productsForCurrentTurn, extractedProducts);
});

test("run9 #3(a): clamped-to-stock add_to_cart updates prior pending card quantity to data.quantity and clarifies clamp in statusMessage", () => {
  const messagesWithQty5 = [
    { id: "u1", role: "user", content: "Thêm 5 ấm trà vào giỏ" },
    {
      id: "a1",
      role: "assistant",
      content: "Bạn xác nhận thêm 5 sản phẩm vào giỏ?",
      pendingCartActions: [
        {
          id: "cart-qty-5",
          skuId: "sku-at02-b4",
          productName: "Ấm trà men lam Bát Tràng",
          quantity: 5,
          priceVnd: 450000,
          status: "pending",
        },
      ],
    },
    { id: "u2", role: "user", content: "Đồng ý" },
    { id: "a2", role: "assistant", content: "" },
  ];

  const clampedEvent = {
    name: "add_to_cart",
    ok: true,
    data: {
      sku_id: "sku-at02-b4",
      quantity: 2,
      cart_quantity: 2,
      available_stock: 2,
      requested_quantity: 5,
      clamped_to_stock: true,
      cart: {},
    },
  };
  const extractedAdded = [
    {
      id: "cart-confirmed",
      skuId: "sku-at02-b4",
      productName: "Ấm trà men lam Bát Tràng",
      quantity: 2,
      priceVnd: 450000,
      status: "added",
      statusMessage: "Đã thêm số lượng tối đa còn sẵn vào giỏ hàng.",
    },
  ];

  const result = resolveCartCardsAfterToolResult(messagesWithQty5, clampedEvent, {
    cartAdded: true,
    extractedProducts: [],
    extractedPendingCartActions: extractedAdded,
  });

  const updated = result.messages[1].pendingCartActions[0];
  assert.equal(updated.status, "added");
  assert.equal(updated.quantity, 2);
  assert.match(updated.statusMessage ?? "", /2/);
  assert.match(updated.statusMessage ?? "", /tối đa|tồn kho/i);
  assert.deepEqual(result.cartActionsForCurrentTurn, extractedAdded);
  assert.deepEqual(result.productsForCurrentTurn, []);
});

test("run9 #3(b): only newest pending card matching sku_id gets added while older pending cards expire, and a new pending card expires prior ones", () => {
  const twoPendingMessages = [
    { id: "u1", role: "user", content: "Thêm SKU A" },
    {
      id: "a1",
      role: "assistant",
      content: "Xác nhận thêm sản phẩm A?",
      pendingCartActions: [
        {
          id: "cart-a",
          skuId: "sku-A",
          productName: "Sản phẩm A",
          quantity: 1,
          status: "pending",
        },
      ],
    },
    { id: "u2", role: "user", content: "Thôi đổi sang SKU B" },
    {
      id: "a2",
      role: "assistant",
      content: "Xác nhận thêm sản phẩm B?",
      pendingCartActions: [
        {
          id: "cart-b",
          skuId: "sku-B",
          productName: "Sản phẩm B",
          quantity: 2,
          status: "pending",
        },
      ],
    },
    { id: "u3", role: "user", content: "Đồng ý" },
    { id: "a3", role: "assistant", content: "" },
  ];

  // 1. add_to_cart succeeds for sku-B -> ONLY B becomes "added", A becomes "expired"
  const addedB = resolveCartCardsAfterToolResult(
    twoPendingMessages,
    {
      name: "add_to_cart",
      ok: true,
      data: { sku_id: "sku-B", quantity: 2, cart: {} },
    },
    {
      cartAdded: true,
      extractedProducts: [],
      extractedPendingCartActions: [
        {
          id: "cart-b-done",
          skuId: "sku-B",
          productName: "Sản phẩm B",
          quantity: 2,
          status: "added",
          statusMessage: "Đã thêm vào giỏ hàng.",
        },
      ],
    }
  );
  assert.equal(addedB.messages[1].pendingCartActions[0].status, "expired");
  assert.match(addedB.messages[1].pendingCartActions[0].statusMessage ?? "", /hết hiệu lực/i);
  assert.equal(addedB.messages[3].pendingCartActions[0].status, "added");
  assert.equal(addedB.messages[3].pendingCartActions[0].quantity, 2);

  // 2. Explicit data.sku_id matching older sku-A picks sku-A and expires sku-B
  const matchedA = reconcilePendingCartActionsAfterToolResult(
    twoPendingMessages,
    {
      name: "add_to_cart",
      ok: true,
      data: { sku_id: "sku-A", quantity: 1, cart: {} },
    },
    { cartAdded: true }
  );
  assert.equal(matchedA[1].pendingCartActions[0].status, "added");
  assert.equal(matchedA[3].pendingCartActions[0].status, "expired");

  // 3. Non-matching data.sku_id must NOT mutate unrelated pending cards
  const unmatchedOk = resolveCartCardsAfterToolResult(
    twoPendingMessages,
    {
      name: "add_to_cart",
      ok: true,
      data: { sku_id: "sku-C", quantity: 1, cart: {} },
    },
    {
      cartAdded: true,
      extractedProducts: [],
      extractedPendingCartActions: [
        {
          id: "cart-c-done",
          skuId: "sku-C",
          productName: "Sản phẩm C",
          quantity: 1,
          status: "added",
          statusMessage: "Đã thêm vào giỏ hàng.",
        },
      ],
    }
  );
  assert.equal(unmatchedOk.messages, twoPendingMessages);
  assert.equal(unmatchedOk.messages[1].pendingCartActions[0].status, "pending");
  assert.equal(unmatchedOk.messages[3].pendingCartActions[0].status, "pending");
  assert.equal(unmatchedOk.cartActionsForCurrentTurn.length, 1);
  assert.equal(unmatchedOk.cartActionsForCurrentTurn[0].skuId, "sku-C");

  // 4. Turn 2 receiving a new pending card B immediately expires Turn 1's older pending card A while keeping B for current turn
  const turn1Only = twoPendingMessages.slice(0, 2);
  const newPendingB = {
    id: "cart-b-new",
    skuId: "sku-B",
    productName: "Sản phẩm B",
    quantity: 2,
    status: "pending",
  };
  const replacedPending = resolveCartCardsAfterToolResult(
    turn1Only,
    {
      name: "add_to_cart",
      ok: true,
      requiresConfirmation: true,
      data: { sku_id: "sku-B", quantity: 2 },
    },
    {
      cartAdded: false,
      extractedProducts: [],
      extractedPendingCartActions: [newPendingB],
    }
  );
  assert.equal(replacedPending.messages[1].pendingCartActions[0].status, "expired");
  assert.deepEqual(replacedPending.cartActionsForCurrentTurn, [newPendingB]);
});

test("manager-06: extractToolCardData preserves maxPriceVnd for multi-price products and SiteAssistantWidget formats range with formatPriceRangeVnd", () => {
  const res = extractToolCardData({
    type: "tool_result",
    id: "tc_price_range",
    name: "search_products",
    ok: true,
    data: {
      products: [
        {
          id: "prod-range",
          slug: "bo-am-chen-men-lam",
          name: "Bộ ấm chén men lam bàn trà",
          min_price_vnd: 760000,
          max_price_vnd: 980000,
          in_stock: true,
        },
        {
          id: "prod-sku-range",
          slug: "bo-am-chen-gom-moc",
          name: "Bộ ấm chén gốm mộc",
          min_price_vnd: 520000,
          in_stock: true,
          skus: [
            { id: "sku-s", price_vnd: 520000, available_stock: 4, is_active: true },
            { id: "sku-l", price_vnd: 680000, available_stock: 2, is_active: true },
            { id: "sku-old", price_vnd: 990000, available_stock: 0, is_active: false },
          ],
        },
        {
          id: "prod-single",
          slug: "lo-cam-hoa",
          name: "Lọ cắm hoa",
          min_price_vnd: 390000,
          max_price_vnd: 390000,
          in_stock: true,
        },
      ],
    },
  });

  assert.equal(res.products.length, 3);
  assert.equal(res.products[0].priceVnd, 760000);
  assert.equal(res.products[0].maxPriceVnd, 980000);
  assert.equal(
    formatPriceRangeVnd(res.products[0].priceVnd, res.products[0].maxPriceVnd),
    "760.000₫ – 980.000₫"
  );

  assert.equal(res.products[1].priceVnd, 520000);
  assert.equal(res.products[1].maxPriceVnd, 680000);
  assert.equal(
    formatPriceRangeVnd(res.products[1].priceVnd, res.products[1].maxPriceVnd),
    "520.000₫ – 680.000₫"
  );

  assert.equal(res.products[2].priceVnd, 390000);
  assert.equal(res.products[2].maxPriceVnd, undefined);
  assert.equal(
    formatPriceRangeVnd(res.products[2].priceVnd, res.products[2].maxPriceVnd),
    "390.000₫"
  );

  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  assert.match(widgetSrc, /formatPriceRangeVnd\(prod\.priceVnd,\s*prod\.maxPriceVnd\)/);
});

// ---- 7. Tro-ly-chat (H1 page context, H2/H3 list_vouchers, Markdown, Citations, Retry, Auto-scroll, UI/UX) ----

test("H1: deriveAssistantPageContext maps all storefront paths accurately and sanitizeAssistantPageContext enforces enum & slug rules", () => {
  assert.deepEqual(deriveAssistantPageContext("/"), { kind: "home" });
  assert.deepEqual(deriveAssistantPageContext("/s/nha-co-be"), { kind: "home" });
  assert.deepEqual(deriveAssistantPageContext("/s/nha-co-be/"), { kind: "home" });

  for (const catalogPath of [
    "/products",
    "/products/",
    "/collections",
    "/collections/do-dung-an-dam",
    "/collections/be-ngu-ngon?sort=price",
    "/search",
    "/search?q=ta+bim",
    "/flash-sale",
    "/vouchers",
    "/s/nha-co-be/vouchers",
  ]) {
    assert.deepEqual(
      deriveAssistantPageContext(catalogPath),
      { kind: "catalog" },
      `expected catalog for ${catalogPath}`
    );
  }

  assert.deepEqual(deriveAssistantPageContext("/products/bo-but-chi-mau-go-24-sac"), {
    kind: "product",
    product_slug: "bo-but-chi-mau-go-24-sac",
  });
  assert.deepEqual(
    deriveAssistantPageContext("/s/nha-co-be/products/bo-but-chi-mau-go-24-sac/?ref=home#specs"),
    { kind: "product", product_slug: "bo-but-chi-mau-go-24-sac" }
  );
  // Invalid product slug keeps kind="product" and omits product_slug
  assert.deepEqual(deriveAssistantPageContext("/products/BAD_SLUG"), { kind: "product" });
  assert.deepEqual(deriveAssistantPageContext(`/products/${"a".repeat(121)}`), { kind: "product" });
  assert.deepEqual(deriveAssistantPageContext(`/products/${"a".repeat(120)}`), {
    kind: "product",
    product_slug: "a".repeat(120),
  });

  assert.deepEqual(deriveAssistantPageContext("/cart"), { kind: "cart" });
  assert.deepEqual(deriveAssistantPageContext("/cart/"), { kind: "cart" });
  assert.deepEqual(deriveAssistantPageContext("/checkout"), { kind: "checkout" });
  assert.deepEqual(deriveAssistantPageContext("/checkout/pending/pay-1"), { kind: "checkout" });
  assert.deepEqual(deriveAssistantPageContext("/checkout/mock-zalopay"), { kind: "checkout" });
  assert.deepEqual(deriveAssistantPageContext("/orders"), { kind: "orders" });
  assert.deepEqual(deriveAssistantPageContext("/orders/ord-123"), { kind: "orders" });
  assert.deepEqual(deriveAssistantPageContext("/track-order"), { kind: "orders" });
  assert.deepEqual(deriveAssistantPageContext("/account"), { kind: "account" });
  assert.deepEqual(deriveAssistantPageContext("/account/addresses"), { kind: "account" });

  for (const otherPath of ["/about", "/policies", "/pages/gioi-thieu", "/login", "/products/a/b"]) {
    assert.deepEqual(
      deriveAssistantPageContext(otherPath),
      { kind: "other" },
      `expected other for ${otherPath}`
    );
  }

  // sanitizeAssistantPageContext
  assert.equal(sanitizeAssistantPageContext(undefined), undefined);
  assert.equal(sanitizeAssistantPageContext(null), undefined);
  assert.deepEqual(sanitizeAssistantPageContext("cart"), { kind: "other" });
  assert.deepEqual(sanitizeAssistantPageContext([]), { kind: "other" });
  assert.deepEqual(sanitizeAssistantPageContext({ kind: "unknown" }), { kind: "other" });
  assert.deepEqual(sanitizeAssistantPageContext({ kind: "cart", product_slug: "valid-slug" }), {
    kind: "cart",
  });
  assert.deepEqual(
    sanitizeAssistantPageContext({ kind: "product", product_slug: "valid-slug-24" }),
    { kind: "product", product_slug: "valid-slug-24" }
  );
  assert.deepEqual(
    sanitizeAssistantPageContext({ kind: "product", product_slug: "invalid--slug" }),
    { kind: "product" }
  );
  assert.deepEqual(
    sanitizeAssistantPageContext({ kind: "product", product_slug: "-leading-dash" }),
    { kind: "product" }
  );
  assert.deepEqual(
    sanitizeAssistantPageContext({ kind: "product", product_slug: "trailing-dash-" }),
    { kind: "product" }
  );
});

test("Brief items 3 & 9: starter prompts and handoff reasons vary cleanly by page.kind", () => {
  assert.deepEqual(getStarterPromptsForPage("cart"), [
    "Mã giảm giá đang có",
    "Phí vận chuyển",
    "Chính sách đổi trả",
  ]);
  assert.deepEqual(getStarterPromptsForPage("checkout"), [
    "Mã giảm giá đang có",
    "Phí vận chuyển",
    "Chính sách đổi trả",
  ]);
  assert.deepEqual(getStarterPromptsForPage("product"), [
    "Tư vấn phân loại sản phẩm này",
    "Sản phẩm này còn hàng không?",
    "Chính sách đổi trả",
  ]);
  assert.deepEqual(getStarterPromptsForPage("orders"), [
    "Kiểm tra đơn gần nhất",
    "Cách yêu cầu trả hàng/hoàn tiền",
  ]);
  for (const kind of ["home", "catalog", "account", "other"]) {
    assert.deepEqual(getStarterPromptsForPage(kind), [
      "Gợi ý sản phẩm dưới 300.000₫",
      "Chính sách đổi trả",
      "Kiểm tra đơn gần nhất",
    ]);
  }

  assert.match(getHandoffReasonForPage({ kind: "cart" }), /giỏ hàng/i);
  assert.match(getHandoffReasonForPage({ kind: "checkout" }), /thanh toán/i);
  assert.match(
    getHandoffReasonForPage({ kind: "product", product_slug: "bo-but-chi" }),
    /sản phẩm/i
  );
  assert.match(getHandoffReasonForPage({ kind: "orders" }), /đơn hàng/i);
  assert.match(getHandoffReasonForPage({ kind: "account" }), /tài khoản/i);
  assert.match(getHandoffReasonForPage({ kind: "home" }), /nhân viên/i);
});

test("H2/H3: extractToolCardData parses list_vouchers (max 4, server order), works with formatVoucherHeadline, and formats condition & eligibility", () => {
  assert.equal(getToolActivityLabel("list_vouchers"), "Đang kiểm tra mã giảm giá của cửa hàng...");

  // Mock H2 list_vouchers response with 5 vouchers -> capped at 4 in exact server order
  const extracted = extractToolCardData({
    type: "tool_result",
    id: "tc_vouchers_1",
    name: "list_vouchers",
    ok: true,
    data: {
      cart_subtotal_vnd: 200000,
      vouchers: [
        {
          id: "v-1",
          code: "NHACOBE10",
          name: "Giảm 10% cho mẹ và bé",
          discount_type: "PERCENT",
          value_vnd: 0,
          discount_percent: 10,
          max_discount_vnd: 40000,
          min_order_vnd: 250000,
          starts_at: "2026-12-01T00:00:00Z",
          ends_at: "2027-12-02T10:00:00Z",
          remaining_quota: 120,
          saved: false,
          eligible: false,
          ineligible_reason: "",
          shortfall_vnd: 50000,
          estimated_discount_vnd: 0,
        },
        {
          id: "v-2",
          code: "MEVABE25",
          name: "Giảm 25k đơn từ 150k",
          discount_type: "FIXED",
          value_vnd: 25000,
          discount_percent: 0,
          max_discount_vnd: 0,
          min_order_vnd: 150000,
          starts_at: "2026-12-01T00:00:00Z",
          ends_at: "2026-12-25T05:00:00Z",
          remaining_quota: 45,
          saved: true,
          eligible: true,
          ineligible_reason: "",
          shortfall_vnd: 0,
          estimated_discount_vnd: 25000,
        },
        {
          id: "v-2",
          code: "MEVABE25",
          name: "Duplicate should be skipped",
          discount_type: "FIXED",
          value_vnd: 25000,
        },
        {
          id: "v-3",
          code: "LIMIT1",
          name: "Mã giới hạn lượt",
          discount_type: "FIXED",
          value_vnd: 15000,
          min_order_vnd: 0,
          eligible: false,
          ineligible_reason: "Bạn đã dùng hết lượt áp dụng mã này.",
          shortfall_vnd: 0,
          estimated_discount_vnd: 0,
        },
        {
          id: "v-4",
          code: "GIAM30K",
          name: "Giảm 30k",
          discount_type: "FIXED",
          value_vnd: 30000,
          min_order_vnd: 300000,
          shortfall_vnd: 100000,
        },
        {
          id: "v-5",
          code: "FIFTH_CAPPED",
          name: "Mã thứ 5 bị cắt",
          discount_type: "FIXED",
          value_vnd: 50000,
        },
      ],
    },
  });

  assert.equal(extracted.vouchers.length, 4);
  assert.deepEqual(
    extracted.vouchers.map((v) => v.code),
    ["NHACOBE10", "MEVABE25", "LIMIT1", "GIAM30K"]
  );
  assert.equal(extracted.products.length, 0);

  // Directly compatible with formatVoucherHeadline from @/features/commerce/cartEnrich
  assert.equal(formatVoucherHeadline(extracted.vouchers[0]), "Giảm 10% (tối đa 40.000₫)");
  assert.equal(formatVoucherHeadline(extracted.vouchers[1]), "Giảm 25.000₫");

  // Voucher condition line includes full year: "Đơn từ X · Hạn sử dụng: dd/mm/yyyy" (Review round 1 #2 + tàu 3)
  assert.equal(
    formatAssistantVoucherCondition(extracted.vouchers[0]),
    "Đơn từ 250.000₫ · Hạn sử dụng: 02/12/2027"
  );
  assert.equal(
    formatAssistantVoucherCondition(extracted.vouchers[1]),
    "Đơn từ 150.000₫ · Hạn sử dụng: 25/12/2026"
  );
  assert.equal(formatAssistantVoucherCondition(extracted.vouchers[2]), "Áp dụng toàn cửa hàng");

  // Eligibility line shows shortfall hint or raw server Vietnamese ineligible_reason verbatim (Review round 1 #3)
  assert.equal(
    formatAssistantVoucherEligibility(extracted.vouchers[0]),
    "Mua thêm 50.000₫ để dùng"
  );
  assert.equal(formatAssistantVoucherEligibility(extracted.vouchers[1]), null);
  assert.equal(
    formatAssistantVoucherEligibility(extracted.vouchers[2]),
    "Bạn đã dùng hết lượt áp dụng mã này."
  );
  assert.equal(
    formatAssistantVoucherEligibility({
      shortfall_vnd: 0,
      ineligible_reason: "Chỉ áp dụng cho khách mới.",
    }),
    "Chỉ áp dụng cho khách mới."
  );

  // Failed list_vouchers tool_result produces no voucher cards
  const failedVouchers = extractToolCardData({
    type: "tool_result",
    id: "tc_vouchers_fail",
    name: "list_vouchers",
    ok: false,
    error: "Chỉ tra cứu mã giảm giá trên website cửa hàng.",
    data: { vouchers: [{ id: "v-1", code: "NHACOBE10" }] },
  });
  assert.equal(failedVouchers.vouchers.length, 0);
});

test("Brief item 10: renderAssistantMarkdown supports headings, horizontal rules, blockquotes, ordered lists, GFM tables, and real contract excerpts", () => {
  // 1. Headings #..###### render as semibold text-sm paragraphs (never h1..h6)
  const headingHtml = renderToStaticMarkup(
    renderAssistantMarkdown(
      [
        "# Tiêu đề 1",
        "### 🔗 Chính sách áp dụng mã giảm giá",
        "###### Ghi chú nhỏ (Mã: `6b57d22d-1234-4567-89ab-cdef01234567`)",
      ].join("\n"),
      { stripUuids: true }
    )
  );
  assert.equal(/<h[1-6]\b/.test(headingHtml), false);
  assert.equal(headingHtml.includes("###"), false);
  assert.equal(headingHtml.includes("6b57d22d"), false);
  assert.match(headingHtml, /<p class="[^"]*font-semibold[^"]*">Tiêu đề 1<\/p>/);
  assert.match(
    headingHtml,
    /<p class="[^"]*font-semibold[^"]*">🔗 Chính sách áp dụng mã giảm giá<\/p>/
  );
  assert.match(headingHtml, /<p class="[^"]*font-semibold[^"]*">Ghi chú nhỏ<\/p>/);

  // Streaming partial heading suppresses raw ### flicker
  assert.equal(renderToStaticMarkup(renderAssistantMarkdown("### ", { streaming: true })), "");

  // 2. Horizontal rules ---, ***, ___
  const hrHtml = renderToStaticMarkup(
    renderAssistantMarkdown(["Đoạn 1", "---", "Đoạn 2", "***", "Đoạn 3", "___"].join("\n"))
  );
  assert.equal((hrHtml.match(/<hr\b/g) ?? []).length, 3);
  assert.equal(hrHtml.includes("---"), false);
  assert.equal(hrHtml.includes("***"), false);
  assert.equal(hrHtml.includes("___"), false);

  // 3. Blockquotes >
  const bqHtml = renderToStaticMarkup(
    renderAssistantMarkdown(
      [
        "> **Lưu ý:** Không áp dụng đồng thời nhiều mã giảm giá.",
        "> Xem thêm tại [Chính sách](/policies/vouchers#dieu-kien) hoặc [Link xấu](javascript:void0).",
      ].join("\n")
    )
  );
  assert.match(
    bqHtml,
    /<blockquote class="[^"]*border-l-2[^"]*pl-3[^"]*text-muted-foreground[^"]*">/
  );
  assert.match(bqHtml, /<strong>Lưu ý:<\/strong> Không áp dụng đồng thời nhiều mã giảm giá\./);
  assert.match(bqHtml, /<a href="\/policies#info-policies">Chính sách<\/a>/);
  assert.match(bqHtml, /hoặc Link xấu\.<\/blockquote>/);
  assert.equal(bqHtml.includes("javascript:"), false);
  assert.equal(bqHtml.includes("&gt;"), false);

  // 4. Ordered lists
  const olHtml = renderToStaticMarkup(
    renderAssistantMarkdown(
      ["1. Chọn sản phẩm vào giỏ", "2. Nhấn **Áp dụng** trên thẻ mã"].join("\n")
    )
  );
  assert.match(
    olHtml,
    /<ol class="[^"]*list-decimal[^"]*"><li>Chọn sản phẩm vào giỏ<\/li><li>Nhấn <strong>Áp dụng<\/strong> trên thẻ mã<\/li><\/ol>/
  );

  // 5. GFM tables (including exact contract excerpt)
  const contractExcerpt = [
    "### 🔗 Phương thức hỗ trợ tại Nhà Có Bé",
    "",
    "---",
    "",
    "| **Phương thức thanh toán** | COD |",
    "|---|---|",
    "| VietQR | Chuyển khoản qua mã QR (`6b57d22d-1234-4567-89ab-cdef01234567`) |",
    "| ZaloPay | [Xem chính sách](/policies/payment#zalopay) |",
    "",
    "> **Lưu ý:** Đơn hàng COD thanh toán khi nhận hàng.",
  ].join("\n");
  const excerptHtml = renderToStaticMarkup(
    renderAssistantMarkdown(contractExcerpt, { stripUuids: true })
  );
  assert.match(
    excerptHtml,
    /<p class="[^"]*font-semibold[^"]*">🔗 Phương thức hỗ trợ tại Nhà Có Bé<\/p>/
  );
  assert.match(excerptHtml, /<hr\b/);
  assert.match(
    excerptHtml,
    /<div class="[^"]*overflow-x-auto[^"]*"><table class="[^"]*text-xs[^"]*">/
  );
  assert.match(
    excerptHtml,
    /<thead><tr><th[^>]*><strong>Phương thức thanh toán<\/strong><\/th><th[^>]*>COD<\/th><\/tr><\/thead>/
  );
  assert.match(
    excerptHtml,
    /<tbody><tr><td[^>]*>VietQR<\/td><td[^>]*>Chuyển khoản qua mã QR<\/td><\/tr>/
  );
  assert.match(excerptHtml, /<a href="\/policies#info-policies">Xem chính sách<\/a>/);
  assert.match(
    excerptHtml,
    /<blockquote[^>]*><strong>Lưu ý:<\/strong> Đơn hàng COD thanh toán khi nhận hàng\.<\/blockquote>/
  );
  assert.equal(excerptHtml.includes("|---|"), false);
  assert.equal(excerptHtml.includes("###"), false);
  assert.equal(excerptHtml.includes("6b57d22d"), false);

  // 6. Linear-time ReDoS check on new block constructs
  const n = 20_000;
  for (const [label, sample] of [
    ["many pipes", "|".repeat(n)],
    ["broken hr", `${"-".repeat(n)}a`],
    ["many headings", `${"#".repeat(n)} title`],
    ["many blockquotes", "> ".repeat(n / 2)],
  ]) {
    const t0 = performance.now();
    renderAssistantMarkdown(sample, { stripUuids: true, streaming: false });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `ReDoS check failed for "${label}": ${elapsed.toFixed(1)}ms`);
  }
});

test("Brief item 8d: filterDisplayCitations sanitizes links, deduplicates, and drops citations already linked in body", () => {
  const citations = [
    { title: "Chính sách Đổi trả", section: "Thời hạn", href: "/policies/returns#thoi-han" },
    { title: "Chính sách Đổi trả", section: "Phí đổi trả", href: "/policies/returns#phi" },
    { title: "Chính sách Vận chuyển", href: "/policies/shipping#ghn" },
    { title: "Link ngoài không hợp lệ", href: "https://evil.example/policy" },
    { title: "Link XSS", href: "javascript:alert(1)" },
  ];

  // Body has no links -> 2 unique safe policy links kept (duplicates & unsafe dropped)
  const filteredNoBodyLinks = filterDisplayCitations(
    citations,
    "Cửa hàng hỗ trợ đổi trả trong 7 ngày."
  );
  assert.deepEqual(filteredNoBodyLinks, [
    { title: "Chính sách Đổi trả", href: "/policies#info-policies" },
    { title: "Chính sách Vận chuyển", href: "/policies#info-policies" },
  ]);

  // Body already links to /policies/returns#... (rewritten to /policies#info-policies) -> citations with same href dropped -> empty!
  const bodyWithPolicyLink = "Xem chi tiết tại [Chính sách đổi trả](/policies/returns#dieu-kien).";
  assert.deepEqual(
    [...extractAssistantMarkdownLinkHrefs(bodyWithPolicyLink)],
    ["/policies#info-policies"]
  );
  assert.deepEqual(filterDisplayCitations(citations, bodyWithPolicyLink), []);

  // Distinct non-policy hrefs stay unless body links to them
  const mixed = [
    { title: "Trang giỏ hàng", href: "/cart" },
    { title: "Giỏ hàng trùng href", href: "/gio-hang" },
    { title: "Trang đơn hàng", href: "/orders" },
  ];
  assert.deepEqual(filterDisplayCitations(mixed, "Vào [Giỏ hàng](/cart) để xem."), [
    { title: "Trang đơn hàng", href: "/orders" },
  ]);
});

test("Brief items 4 & 11: prepareAssistantRetryTurn avoids duplicate user messages and isNearTranscriptBottom enforces 80px threshold", () => {
  const conv = [
    { id: "u1", role: "user", content: "Thêm ấm trà vào giỏ" },
    {
      id: "a1",
      role: "assistant",
      content: "Bạn xác nhận thêm vào giỏ?",
      pendingCartActions: [
        { id: "c1", skuId: "sku-1", productName: "Ấm trà", quantity: 1, status: "pending" },
      ],
    },
    { id: "u2", role: "user", content: "Đồng ý" },
    { id: "a2", role: "assistant", content: "", error: "Không thể kết nối" },
  ];

  const retry = prepareAssistantRetryTurn(conv, "a2");
  assert.ok(retry);
  assert.equal(retry.retryText, "Đồng ý");
  assert.equal(retry.replaceIndex, 3);
  // Prior messages stop strictly before u2 so u2 is NOT duplicated in API history, while a1 pending cart card is preserved
  assert.deepEqual(
    retry.priorMessages.map((m) => m.id),
    ["u1", "a1"]
  );

  assert.equal(prepareAssistantRetryTurn(conv, "missing-id"), null);
  assert.equal(
    prepareAssistantRetryTurn([{ id: "a0", role: "assistant", content: "", error: "err" }], "a0"),
    null
  );

  // Auto-scroll threshold: <= 80px sticks to bottom, > 80px does not yank user
  assert.equal(
    isNearTranscriptBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }),
    true
  );
  assert.equal(
    isNearTranscriptBottom({ scrollHeight: 1000, scrollTop: 520, clientHeight: 400 }),
    true
  );
  assert.equal(
    isNearTranscriptBottom({ scrollHeight: 1000, scrollTop: 519, clientHeight: 400 }),
    false
  );
  assert.equal(
    isNearTranscriptBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 400 }),
    true
  );
});

test("Brief items 1-11: SiteAssistantWidget & SiteSupportDock static UI/UX and logic invariants", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  const dockSrc = readFileSync(resolve(dir, "../site/SiteSupportDock.tsx"), "utf8");

  // Dead code removed (item 3)
  assert.equal(widgetSrc.includes("productContext"), false);
  assert.equal(widgetSrc.includes("Đang xem:"), false);

  // Single handoff button in header; footer clutter & error handoff link removed (items 4 & 5)
  assert.equal((widgetSrc.match(/Chuyển cho nhân viên/g) ?? []).length, 1);
  assert.equal(widgetSrc.includes("Gặp nhân viên"), false);
  assert.equal(widgetSrc.includes("Gợi ý theo dữ liệu cửa hàng"), false);
  assert.equal(widgetSrc.includes("Đang trả lời..."), false);
  assert.equal(widgetSrc.includes("Gặp nhân viên cửa hàng"), false);
  assert.ok(widgetSrc.includes("Thử lại"));
  assert.ok(widgetSrc.includes("prepareAssistantRetryTurn"));

  // Composer: auto-sizing, not disabled while streaming, stop button with Square & aria-label (item 6)
  assert.ok(widgetSrc.includes("field-sizing-content"));
  assert.ok(widgetSrc.includes("max-h-32"));
  assert.equal(/<Textarea[\s\S]*?disabled=\{streaming\}/.test(widgetSrc), false);
  assert.ok(widgetSrc.includes('aria-label="Dừng trả lời"'));

  // Mobile fullscreen sheet & design tokens (item 7 + Review round 1 #5)
  assert.ok(widgetSrc.includes("max-sm:inset-0"));
  assert.ok(widgetSrc.includes("overscroll-contain"));
  assert.ok(widgetSrc.includes("sm:rounded-xl"));
  assert.equal(widgetSrc.includes("max-sm:top-16"), false);
  assert.equal(widgetSrc.includes("rounded-none"), false);
  assert.equal(/text-\[/.test(widgetSrc), false);
  assert.equal(/rounded-\[/.test(widgetSrc), false);
  assert.ok(dockSrc.includes("max-sm:inset-0"));
  assert.equal(dockSrc.includes("max-sm:top-16"), false);
  assert.ok(dockSrc.includes('mode === "assistant" && "max-sm:hidden"'));
  assert.ok(dockSrc.includes('from "@/features/assistant/pageContext"'));
  assert.equal(dockSrc.includes("assistantTypes"), false);
  assert.ok(dockSrc.includes("page={assistantPage}"));

  // Message bubbles, waiting dots, icon-only feedback, inline citations, product filtering, voucher cards, auto-scroll
  assert.ok(widgetSrc.includes("bg-muted text-foreground"));
  assert.ok(widgetSrc.includes("Trợ lý đang trả lời"));
  assert.ok(widgetSrc.includes("motion-safe:animate-pulse"));
  assert.ok(widgetSrc.includes('aria-label="Câu trả lời hữu ích"'));
  assert.ok(widgetSrc.includes('aria-label="Câu trả lời chưa đúng"'));
  assert.ok(widgetSrc.includes("Cảm ơn phản hồi của bạn."));
  assert.ok(widgetSrc.includes("filterDisplayCitations"));
  assert.ok(widgetSrc.includes("filterDisplayProductCards"));
  assert.ok(widgetSrc.includes("formatVoucherHeadline"));
  assert.ok(widgetSrc.includes("/api/vouchers/validate"));
  assert.ok(widgetSrc.includes("setSelectedVoucher"));
  assert.ok(widgetSrc.includes("selectedVoucherId"));
  assert.ok(widgetSrc.includes("Đăng nhập để áp dụng mã"));
  assert.ok(widgetSrc.includes("Đang áp dụng"));
  assert.ok(widgetSrc.includes("Bỏ chọn"));
  assert.ok(widgetSrc.includes("isNearTranscriptBottom"));
});

test("Review round 1 #1: resolveAssistantRateLimitCode & sanitizeAssistantError distinguish BUDGET_EXCEEDED, QUOTA_EXCEEDED, ABUSE_LOCKED, HANDOFF_IN_PROGRESS, and RATE_LIMITED", () => {
  assert.equal(resolveAssistantRateLimitCode("BUDGET_EXCEEDED"), "BUDGET_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("QUOTA_EXCEEDED"), "QUOTA_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("USER_QUOTA_EXCEEDED"), "USER_QUOTA_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("TOKEN_QUOTA_EXCEEDED"), "TOKEN_QUOTA_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("DAILY_QUOTA_EXCEEDED"), "DAILY_QUOTA_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("ABUSE_LOCKED"), "ABUSE_LOCKED");
  assert.equal(resolveAssistantRateLimitCode("HANDOFF_IN_PROGRESS"), "HANDOFF_IN_PROGRESS");
  assert.equal(resolveAssistantRateLimitCode("RATE_LIMITED"), "RATE_LIMITED");
  assert.equal(resolveAssistantRateLimitCode("INTERNAL_UNKNOWN_429"), "RATE_LIMITED");
  assert.equal(
    resolveAssistantRateLimitCode("RESOURCE_EXHAUSTED", "daily cost budget exceeded"),
    "BUDGET_EXCEEDED"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RESOURCE_EXHAUSTED",
      "Hệ thống Trợ lý AI đã đạt giới hạn ngân sách ngày hôm nay. Vui lòng thử lại sau."
    ),
    "BUDGET_EXCEEDED"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RESOURCE_EXHAUSTED",
      "Hệ thống Trợ lý AI đã đạt giới hạn sử dụng ngày hôm nay. Vui lòng thử lại sau."
    ),
    "BUDGET_EXCEEDED"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RESOURCE_EXHAUSTED",
      "Hệ thống Trợ lý AI đã đạt giới hạn sử dụng tối đa ngày hôm nay. Vui lòng thử lại sau."
    ),
    "BUDGET_EXCEEDED"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RATE_LIMITED",
      "Bạn đã đạt hạn mức sử dụng Trợ lý AI trong ngày. Vui lòng thử lại sau."
    ),
    "QUOTA_EXCEEDED"
  );

  const budgetMsg = sanitizeAssistantError("BUDGET_EXCEEDED");
  const quotaMsg = sanitizeAssistantError("QUOTA_EXCEEDED");
  const abuseMsg = sanitizeAssistantError("ABUSE_LOCKED");
  const handoffMsg = sanitizeAssistantError("HANDOFF_IN_PROGRESS");
  const rateMsg = sanitizeAssistantError("RATE_LIMITED");

  // All 5 messages are distinct, Vietnamese, and accurately describe their cause
  const uniqueMsgs = new Set([budgetMsg, quotaMsg, abuseMsg, handoffMsg, rateMsg]);
  assert.equal(uniqueMsgs.size, 5);
  assert.match(budgetMsg, /giới hạn sử dụng/i);
  assert.match(quotaMsg, /hạn mức/i);
  assert.equal(sanitizeAssistantError("USER_QUOTA_EXCEEDED"), quotaMsg);
  assert.equal(sanitizeAssistantError("TOKEN_QUOTA_EXCEEDED"), quotaMsg);
  assert.match(abuseMsg, /tạm khóa/i);
  assert.match(handoffMsg, /đang được xử lý/i);
  assert.match(rateMsg, /quá nhanh/i);
});

test("Review round 1 #4: filterDisplayProductCards hides cards while streaming, filters to mentioned cards accent-insensitively, and falls back to all when none mentioned", () => {
  const cards = [
    {
      id: "p1",
      slug: "bo-but-chi-mau-go-24-sac",
      name: "Bộ Bút Chì Màu Gỗ 24 Sắc",
      priceVnd: 120000,
      href: "/products/bo-but-chi-mau-go-24-sac",
    },
    {
      id: "p2",
      slug: "xep-hinh-go-50-chi-tiet",
      name: "Xếp Hình Gỗ 50 Chi Tiết",
      priceVnd: 240000,
      href: "/products/xep-hinh-go-50-chi-tiet",
    },
    {
      id: "p3",
      slug: "binh-nuoc-ong-hut",
      name: "Bình Nước Ống Hút",
      priceVnd: 185000,
      href: "/products/binh-nuoc-ong-hut",
    },
    {
      id: "p4",
      slug: "khan-sua-organic",
      name: "Khăn Sữa Organic",
      priceVnd: 95000,
      href: "/products/khan-sua-organic",
    },
    {
      id: "p5",
      slug: "yem-an-dam-silicone",
      name: "Yếm Ăn Dặm Silicone",
      priceVnd: 89000,
      href: "/products/yem-an-dam-silicone",
    },
    { id: "p6", slug: "ao", name: "Áo", priceVnd: 150000, href: "/products/ao" },
  ];

  // 1. While streaming -> never display product cards (prevents UI jump)
  assert.deepEqual(
    filterDisplayProductCards(cards, "**Bộ Bút Chì Màu Gỗ 24 Sắc** hiện đang còn hàng.", true),
    []
  );

  // 2. Finished streaming, 1 product mentioned (accent-folded & lowercase) -> only that 1 card
  const singleMention = filterDisplayProductCards(
    cards,
    "Sản phẩm bo but chi mau go 24 sac hiện còn sẵn hàng tại cửa hàng.",
    false
  );
  assert.deepEqual(
    singleMention.map((p) => p.id),
    ["p1"]
  );

  // 3. Finished streaming, 2 products mentioned with markdown bold -> only those 2 in original order
  const multiMention = filterDisplayProductCards(
    cards,
    "- **Yếm ăn dặm silicone** giá 89.000₫\n- **Xếp hình gỗ 50 chi tiết** giá 240.000₫",
    false
  );
  assert.deepEqual(
    multiMention.map((p) => p.id),
    ["p2", "p5"]
  );

  // 4. Short name "Áo" does NOT false-match inside "Báo cáo" -> none mentioned -> falls back to all 6
  const noMention = filterDisplayProductCards(
    cards,
    "Báo cáo tồn kho cho thấy cửa hàng hiện có nhiều sản phẩm còn hàng.",
    false
  );
  assert.equal(noMention.length, 6);

  // 5. Empty content after stream -> falls back to all 6
  assert.equal(filterDisplayProductCards(cards, "", false).length, 6);
  assert.deepEqual(filterDisplayProductCards([], "Bộ Bút Chì Màu Gỗ 24 Sắc", false), []);
});

test("Review round 2: shouldShowSupportLauncher hides dock only when closed on /checkout, shows on /cart above sticky CTA bar, and stays visible when already open", () => {
  // Closed mode: hidden ONLY on /checkout (including trailing slash, query, /s/[host] prefix)
  assert.equal(shouldShowSupportLauncher("/checkout", "closed"), false);
  assert.equal(shouldShowSupportLauncher("/checkout/", "closed"), false);
  assert.equal(shouldShowSupportLauncher("/checkout?step=1", "closed"), false);
  assert.equal(shouldShowSupportLauncher("/s/nha-co-be/checkout", "closed"), false);

  // Closed mode: visible on /cart and all other storefront pages
  for (const visiblePath of [
    "/cart",
    "/cart/",
    "/s/nha-co-be/cart",
    "/",
    "/products",
    "/products/bo-but-chi-mau-go-24-sac",
    "/vouchers",
    "/orders",
    "/checkout/pending/pay-1",
  ]) {
    assert.equal(
      shouldShowSupportLauncher(visiblePath, "closed"),
      true,
      `expected launcher visible when closed on ${visiblePath}`
    );
  }

  // Open modes (chooser / assistant / chat): always stay visible even when navigating to /checkout or /cart
  for (const openMode of ["chooser", "assistant", "chat"]) {
    assert.equal(shouldShowSupportLauncher("/checkout", openMode), true);
    assert.equal(shouldShowSupportLauncher("/cart", openMode), true);
  }

  // Mobile sticky CTA lift applies on /cart, /checkout*, and /products/*
  assert.equal(isAboveMobileStickyBar("/cart"), true);
  assert.equal(isAboveMobileStickyBar("/s/nha-co-be/cart/"), true);
  assert.equal(isAboveMobileStickyBar("/checkout"), true);
  assert.equal(isAboveMobileStickyBar("/products/bo-but-chi-mau-go-24-sac"), true);
  assert.equal(isAboveMobileStickyBar("/"), false);
  assert.equal(isAboveMobileStickyBar("/products"), false);
  assert.equal(isAboveMobileStickyBar("/vouchers"), false);

  // Verify SiteSupportDock wires shouldShowSupportLauncher, isAboveMobileStickyBar, data-above-sticky, and mobile/tablet lift on /cart
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const dockSrc = readFileSync(resolve(dir, "../site/SiteSupportDock.tsx"), "utf8");
  const uiCss = readFileSync(resolve(dir, "../../styles/ui.css"), "utf8");
  assert.ok(dockSrc.includes("shouldShowSupportLauncher(pathname, mode)"));
  assert.ok(dockSrc.includes("isAboveMobileStickyBar(pathname)"));
  assert.ok(dockSrc.includes('data-above-sticky={aboveStickyBar ? "true" : undefined}'));
  assert.ok(dockSrc.includes('isCartPage && "md:bottom-22 lg:bottom-5"'));
  assert.match(
    uiCss,
    /\[data-ui="site-support-dock"\]\[data-above-sticky="true"\]\s*\{[^}]*bottom:\s*calc\(5\.5rem/
  );
});

test("Review round 3: filterDisplayProductCards narrows unmentioned PDP replies to current product_slug while preserving mentioned-name and non-PDP branches", () => {
  const pdpCards = [
    {
      id: "p-goi",
      slug: "bo-goi-tua-lung-va-goi-om-me-bau-cotton",
      name: "Bộ Gối Tựa Lưng Và Gối Ôm Mẹ Bầu Cotton",
      priceVnd: 490000,
      href: "/products/bo-goi-tua-lung-va-goi-om-me-bau-cotton",
    },
    {
      id: "p-thu",
      slug: "thu-bong-tho-tai-dai-cotton",
      name: "Thú Bông Thỏ Tai Dài Cotton",
      priceVnd: 195000,
      href: "/products/thu-bong-tho-tai-dai-cotton",
    },
    {
      id: "p-bat",
      slug: "bo-bat-an-dam-silicone",
      name: "Bộ Bát Ăn Dặm Silicone",
      priceVnd: 230000,
      href: "/products/bo-bat-an-dam-silicone",
    },
  ];
  const pdpPage = {
    kind: "product",
    product_slug: "bo-goi-tua-lung-va-goi-om-me-bau-cotton",
  };

  // Branch 1: On PDP, reply discusses variants without repeating full product name -> keep ONLY matching product_slug card
  const pdpUnmentioned = filterDisplayProductCards(
    pdpCards,
    "Sản phẩm hiện có 2 phân loại: Hồng phấn và Xanh pastel. Mẹ bầu 7 tháng nên chọn mẫu vỏ cotton thoáng mát.",
    false,
    pdpPage
  );
  assert.deepEqual(
    pdpUnmentioned.map((p) => p.slug),
    ["bo-goi-tua-lung-va-goi-om-me-bau-cotton"]
  );

  // Branch 2: On PDP, reply explicitly mentions another product by name -> keep ONLY mentioned card(s), do not override with PDP slug
  const pdpMentionedOther = filterDisplayProductCards(
    pdpCards,
    "Ngoài ra bạn có thể tham khảo **Bộ Bát Ăn Dặm Silicone** đang sẵn hàng.",
    false,
    pdpPage
  );
  assert.deepEqual(
    pdpMentionedOther.map((p) => p.slug),
    ["bo-bat-an-dam-silicone"]
  );

  // Branch 3: Not on PDP (or PDP slug not present in search results) with no product named -> keep all cards as before
  const nonPdp = filterDisplayProductCards(
    pdpCards,
    "Cửa hàng có nhiều mẫu cotton an toàn cho mẹ và bé.",
    false,
    { kind: "catalog" }
  );
  assert.equal(nonPdp.length, 3);

  const pdpSlugAbsent = filterDisplayProductCards(
    pdpCards.slice(1),
    "Cửa hàng có nhiều mẫu cotton an toàn cho mẹ và bé.",
    false,
    pdpPage
  );
  assert.equal(pdpSlugAbsent.length, 2);

  // Verify SiteAssistantWidget passes resolvedPage to filterDisplayProductCards
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  assert.match(
    widgetSrc,
    /filterDisplayProductCards\(\s*msg\.products,\s*msg\.content,\s*Boolean\(msg\.streaming\),\s*resolvedPage\s*\)/
  );
});

test("Review round 4: getSupportDockDesktopSide anchors dock left on /cart at lg+ without altering mobile/tablet or other routes", () => {
  // Cart paths -> left on desktop (lg+) so #site-assistant-panel never overlaps the right-hand order summary
  for (const cartPath of [
    "/cart",
    "/cart/",
    "/cart?voucher=SALE10",
    "/cart#summary",
    "/s/nha-co-be/cart",
    "/s/nha-co-be/cart/",
    "/s/nha-co-be/cart?utm=1",
    "/cart/items",
  ]) {
    assert.equal(
      getSupportDockDesktopSide(cartPath),
      "left",
      `expected desktop side "left" on ${cartPath}`
    );
  }

  // Non-cart paths (including /checkout, PDP, prefix lookalikes, empty/nullish) -> default right
  for (const rightPath of [
    "/",
    "/products",
    "/products/bo-but-chi-mau-go-24-sac",
    "/products/cart",
    "/cart-items",
    "/checkout",
    "/checkout/",
    "/s/nha-co-be/checkout",
    "/checkout/pending/pay-1",
    "/vouchers",
    "/orders",
    "/orders/ord-1",
    "/account",
    "/search",
    "/flash-sale",
    "",
    null,
    undefined,
  ]) {
    assert.equal(
      getSupportDockDesktopSide(rightPath),
      "right",
      `expected desktop side "right" on ${String(rightPath)}`
    );
  }

  // Verify SiteSupportDock wires getSupportDockDesktopSide and applies lg-only left anchoring
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const dockSrc = readFileSync(resolve(dir, "../site/SiteSupportDock.tsx"), "utf8");
  assert.ok(dockSrc.includes("const dockDesktopSide = getSupportDockDesktopSide(pathname);"));
  assert.ok(
    dockSrc.includes('dockDesktopSide === "left" && "lg:right-auto lg:left-5 lg:items-start"')
  );
  assert.ok(dockSrc.includes("data-desktop-side={dockDesktopSide}"));

  // Verify tailwind-merge keeps responsive right->left and bottom->lg:bottom overrides intact on /cart
  const mergedCartClasses = cn(
    "fixed right-3 bottom-4 z-40 flex flex-col items-end justify-end gap-2.5 font-sans text-foreground md:right-5 md:bottom-5",
    "bottom-22 md:bottom-5",
    "md:bottom-22 lg:bottom-5",
    "lg:right-auto lg:left-5 lg:items-start",
    "z-50",
    "pointer-events-none sm:top-16"
  );
  const tokens = new Set(mergedCartClasses.split(/\s+/));
  for (const required of [
    "fixed",
    "right-3",
    "md:right-5",
    "lg:right-auto",
    "lg:left-5",
    "items-end",
    "lg:items-start",
    "bottom-22",
    "md:bottom-22",
    "lg:bottom-5",
    "sm:top-16",
    "z-50",
  ]) {
    assert.ok(tokens.has(required), `expected merged cart dock classes to include "${required}"`);
  }
});

test("Review round 4b: parseProductCard overlays lowest in-stock Flash Sale SKU price + originalPriceVnd + badge, ignores OOS/inactive sale SKUs, and preserves regular cards", () => {
  const res = extractToolCardData({
    type: "tool_result",
    id: "tc_flash_sale_cards",
    name: "search_products",
    ok: true,
    data: {
      products: [
        // 1. Multiple in-stock Flash Sale SKUs + regular SKU -> pick lowest in-stock flash_price_vnd + its original_price_vnd
        {
          id: "prod-flash-multi",
          slug: "bo-goi-bau-cotton",
          name: "Bộ gối bầu cotton",
          min_price_vnd: 450000,
          max_price_vnd: 590000,
          flash_sale_ends_at: "2026-12-12T18:00:00Z",
          in_stock: true,
          skus: [
            { id: "sku-reg", price_vnd: 450000, available_stock: 8 },
            {
              id: "sku-fs-hi",
              price_vnd: 590000,
              flash_price_vnd: 420000,
              original_price_vnd: 590000,
              available_stock: 5,
            },
            {
              id: "sku-fs-lo",
              price_vnd: 490000,
              flash_price_vnd: 369000,
              original_price_vnd: 490000,
              available_stock: 3,
            },
          ],
        },
        // 2. Flash Sale SKU is OUT OF STOCK -> skip it, keep regular price range & no Flash Sale badge
        {
          id: "prod-flash-oos",
          slug: "yem-an-dam-silicone",
          name: "Yếm ăn dặm silicone",
          min_price_vnd: 120000,
          max_price_vnd: 150000,
          flash_sale_ends_at: "2026-12-12T18:00:00Z",
          in_stock: true,
          skus: [
            {
              id: "sku-fs-oos",
              price_vnd: 120000,
              flash_price_vnd: 79000,
              original_price_vnd: 120000,
              available_stock: 0,
            },
            { id: "sku-reg-in", price_vnd: 150000, available_stock: 6 },
          ],
        },
        // 3. Cheaper OOS & inactive Flash Sale SKUs skipped -> pick pricier active in-stock Flash Sale SKU
        {
          id: "prod-flash-partial-oos",
          slug: "khan-sua-organic",
          name: "Khăn sữa organic",
          min_price_vnd: 180000,
          max_price_vnd: 240000,
          flash_sale_ends_at: "2026-12-12T19:00:00Z",
          in_stock: true,
          skus: [
            {
              id: "sku-fs-zero",
              price_vnd: 180000,
              flash_price_vnd: 99000,
              original_price_vnd: 180000,
              available_stock: 0,
            },
            {
              id: "sku-fs-inactive",
              price_vnd: 200000,
              flash_price_vnd: 110000,
              original_price_vnd: 200000,
              available_stock: 10,
              inactive: true,
            },
            {
              id: "sku-fs-live",
              price_vnd: 240000,
              flash_price_vnd: 165000,
              original_price_vnd: 240000,
              available_stock: 4,
            },
          ],
        },
        // 4. Regular product without Flash Sale -> unchanged behavior (keeps range, no isFlashSale)
        {
          id: "prod-regular",
          slug: "binh-nuoc-ong-hut",
          name: "Bình nước ống hút",
          min_price_vnd: 185000,
          max_price_vnd: 215000,
          in_stock: true,
          skus: [
            { id: "sku-r1", price_vnd: 185000, available_stock: 5 },
            { id: "sku-r2", price_vnd: 215000, available_stock: 3 },
          ],
        },
      ],
    },
  });

  assert.equal(res.products.length, 4);

  // Branch 1: active in-stock Flash Sale -> lowest flash_price_vnd + matching original_price_vnd, single price (no maxPriceVnd)
  const flashMulti = res.products[0];
  assert.equal(flashMulti.priceVnd, 369000);
  assert.equal(flashMulti.maxPriceVnd, undefined);
  assert.equal(flashMulti.originalPriceVnd, 490000);
  assert.equal(flashMulti.isFlashSale, true);
  assert.equal(flashMulti.flashSaleEndsAt, "2026-12-12T18:00:00Z");
  assert.equal(formatPriceRangeVnd(flashMulti.priceVnd, flashMulti.maxPriceVnd), "369.000₫");

  // Branch 2: Flash Sale SKU out of stock -> ignored completely, behaves like regular product
  const flashOos = res.products[1];
  assert.equal(flashOos.priceVnd, 120000);
  assert.equal(flashOos.maxPriceVnd, 150000);
  assert.equal(flashOos.originalPriceVnd, undefined);
  assert.equal(flashOos.isFlashSale, undefined);
  assert.equal(flashOos.flashSaleEndsAt, undefined);
  assert.equal("isFlashSale" in flashOos, false);

  // Branch 3: OOS + inactive cheaper Flash Sale SKUs ignored -> live in-stock Flash Sale SKU wins
  const flashPartial = res.products[2];
  assert.equal(flashPartial.priceVnd, 165000);
  assert.equal(flashPartial.maxPriceVnd, undefined);
  assert.equal(flashPartial.originalPriceVnd, 240000);
  assert.equal(flashPartial.isFlashSale, true);
  assert.equal(flashPartial.flashSaleEndsAt, "2026-12-12T19:00:00Z");

  // Branch 4: regular non-sale product unchanged
  const regular = res.products[3];
  assert.equal(regular.priceVnd, 185000);
  assert.equal(regular.maxPriceVnd, 215000);
  assert.equal(regular.originalPriceVnd, undefined);
  assert.equal(regular.isFlashSale, undefined);
  assert.equal("isFlashSale" in regular, false);

  // Verify SiteAssistantWidget renders strikethrough originalPriceVnd and design-system Flash Sale badge
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  assert.ok(widgetSrc.includes("formatVnd(prod.originalPriceVnd)"));
  assert.ok(widgetSrc.includes("text-muted-foreground line-through"));
  assert.ok(widgetSrc.includes("prod.isFlashSale"));
  assert.match(widgetSrc, /<Badge variant="warning"[^>]*>\s*Flash Sale\s*<\/Badge>/);
});

test("R2 Swarm C: resolveStarterPromptsForPage uses shop starter_prompts only on home page and preserves contextual prompts elsewhere", () => {
  const custom = ["Áo khoác chống nước nào tốt?", "Giao hỏa tốc nội thành không?"];

  // Home page with custom starter_prompts -> uses custom prompts
  assert.deepEqual(resolveStarterPromptsForPage("home", custom), custom);

  // Home page with empty / blank starter_prompts -> falls back to default home prompts
  assert.deepEqual(resolveStarterPromptsForPage("home", []), getStarterPromptsForPage("home"));
  assert.deepEqual(resolveStarterPromptsForPage("home", ["   "]), getStarterPromptsForPage("home"));

  // Non-home pages always preserve contextual prompts from pageContext.ts
  for (const kind of ["product", "cart", "checkout", "orders", "catalog", "account", "other"]) {
    assert.deepEqual(
      resolveStarterPromptsForPage(kind, custom),
      getStarterPromptsForPage(kind),
      `expected contextual prompts for page kind=${kind}`
    );
  }
});

test("R2 Swarm C: maps ASSISTANT_DISABLED, SHOP_BUDGET_EXCEEDED, and CONVERSATION_LIMIT to exact contract copy and chat fallback flag", () => {
  assert.equal(
    sanitizeAssistantError("ASSISTANT_DISABLED"),
    "Cửa hàng chưa bật Trợ lý AI. Bạn có thể nhắn tin cho cửa hàng."
  );
  assert.equal(
    sanitizeAssistantError("SHOP_BUDGET_EXCEEDED"),
    "Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng."
  );
  assert.equal(
    sanitizeAssistantError("CONVERSATION_LIMIT"),
    "Hội thoại đã dài. Vui lòng đăng nhập hoặc tạo hội thoại mới."
  );

  assert.equal(resolveAssistantRateLimitCode("SHOP_BUDGET_EXCEEDED"), "SHOP_BUDGET_EXCEEDED");
  assert.equal(resolveAssistantRateLimitCode("CONVERSATION_LIMIT"), "CONVERSATION_LIMIT");
  assert.equal(
    resolveAssistantRateLimitCode(
      "RESOURCE_EXHAUSTED",
      "SHOP_BUDGET_EXCEEDED: shop hit daily limit"
    ),
    "SHOP_BUDGET_EXCEEDED"
  );
  assert.equal(
    resolveAssistantRateLimitCode("RATE_LIMITED", "CONVERSATION_LIMIT reached"),
    "CONVERSATION_LIMIT"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RATE_LIMITED",
      "Cuộc trò chuyện đã dài. Hãy đăng nhập hoặc bắt đầu cuộc trò chuyện mới."
    ),
    "CONVERSATION_LIMIT"
  );
  assert.equal(
    resolveAssistantRateLimitCode(
      "RATE_LIMITED",
      "Hội thoại đã dài. Vui lòng đăng nhập hoặc tạo hội thoại mới."
    ),
    "CONVERSATION_LIMIT"
  );

  assert.equal(isShopChatFallbackErrorCode("ASSISTANT_DISABLED"), true);
  assert.equal(isShopChatFallbackErrorCode("SHOP_BUDGET_EXCEEDED"), true);
  assert.equal(isShopChatFallbackErrorCode("CONVERSATION_LIMIT"), true);
  assert.equal(isShopChatFallbackErrorCode("RATE_LIMITED"), false);
  assert.equal(isShopChatFallbackErrorCode(null), false);
});

test("R2 Swarm C: preview mode payload, public profile deduplication, dock channel gating, and plain-text / terminology invariants", async () => {
  // 1. Chat body includes preview ONLY when mode="preview"
  assert.equal(
    "preview" in
      buildBuyerAssistantChatPayload({
        messages: [{ role: "user", content: "Xin chào" }],
        mode: "site",
      }),
    false
  );
  assert.equal(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Xin chào" }],
      mode: "preview",
    }).preview,
    true
  );

  // 2. Dock hides assistant when profile.enabled = false (and hides whole dock when chat also disabled)
  assert.deepEqual(
    resolveEffectiveSupportChannels({ showChat: true, showAssistant: true, profileEnabled: false }),
    { showChat: true, showAssistant: false, showDock: true }
  );
  assert.deepEqual(
    resolveEffectiveSupportChannels({
      showChat: false,
      showAssistant: true,
      profileEnabled: false,
    }),
    { showChat: false, showAssistant: false, showDock: false }
  );
  assert.deepEqual(
    resolveEffectiveSupportChannels({ showChat: true, showAssistant: false, profileEnabled: true }),
    { showChat: true, showAssistant: false, showDock: true }
  );
  assert.deepEqual(
    resolveEffectiveSupportChannels({ showChat: true, showAssistant: true, profileEnabled: true }),
    { showChat: true, showAssistant: true, showDock: true }
  );

  // 3. Public profile normalizer & shared single-fetch cache
  const normalized = normalizePublicAssistantProfile({
    enabled: false,
    display_name: "  Trợ lý Xưởng Gốm  ",
    greeting: "Chào mừng đến cửa hàng!",
    starter_prompts: ["  Gợi ý quà tặng ", "Gợi ý quà tặng", "Đổi trả", "3", "4", "5"],
  });
  assert.equal(normalized.enabled, false);
  assert.equal(normalized.displayName, "Trợ lý Xưởng Gốm");
  assert.equal(normalized.greeting, "Chào mừng đến cửa hàng!");
  assert.equal(normalized.starterPrompts.length, 4);
  assert.equal(resolveAssistantDisplayName(normalized), "Trợ lý Xưởng Gốm");
  assert.equal(resolveAssistantDisplayName({ displayName: "" }), "Trợ lý AI");

  clearPublicAssistantProfileCache();
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return new Response(
      JSON.stringify({
        enabled: true,
        display_name: "Bé Gốm",
        greeting: "Hỏi gì cũng đáp.",
        starter_prompts: ["Gợi ý bình hoa"],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };
  try {
    const [p1, p2] = await Promise.all([
      fetchPublicAssistantProfile("shop-cache-1"),
      fetchPublicAssistantProfile("shop-cache-1"),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(p1.displayName, "Bé Gốm");
    assert.equal(p2.displayName, "Bé Gốm");

    // Preview mode bypasses cache to read latest settings
    await fetchPublicAssistantProfile("shop-cache-1", { bypassCache: true });
    assert.equal(fetchCount, 2);

    // Fetch error falls back to defaults without blocking widget
    clearPublicAssistantProfileCache();
    globalThis.fetch = async () => {
      throw new Error("network down");
    };
    const fallback = await fetchPublicAssistantProfile("shop-err-1");
    assert.equal(fallback.enabled, true);
    assert.equal(fallback.displayName, "");
  } finally {
    globalThis.fetch = origFetch;
    clearPublicAssistantProfileCache();
  }

  // 4. Static invariants on SiteAssistantWidget & SiteSupportDock
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const widgetSrc = readFileSync(resolve(dir, "SiteAssistantWidget.tsx"), "utf8");
  const dockSrc = readFileSync(resolve(dir, "../site/SiteSupportDock.tsx"), "utf8");

  assert.ok(widgetSrc.includes("Cửa hàng có thể xem lại hội thoại này để cải thiện câu trả lời."));
  assert.ok(widgetSrc.includes("Chạy thử"));
  assert.ok(widgetSrc.includes("Nhắn tin cho cửa hàng"));
  assert.ok(widgetSrc.includes("min-h-120"));
  assert.ok(widgetSrc.includes("isHandoffOfferToolResult"));
  assert.ok(widgetSrc.includes("resolveHandoffOfferButtonState"));
  assert.ok(widgetSrc.includes("executeBuyerHandoffOnce"));
  assert.equal(widgetSrc.includes("extractHandoffToolResult"), false);
  assert.equal(widgetSrc.includes("isConfirmedTurn"), false);
  assert.equal(widgetSrc.includes("dangerouslySetInnerHTML"), false);
  assert.equal(widgetSrc.includes("nhân viên hỗ trợ"), false);
  assert.equal(dockSrc.includes("nhân viên hỗ trợ"), false);
  assert.equal(dockSrc.includes("assistantTypes"), false);
  assert.ok(dockSrc.includes("resolveEffectiveSupportChannels"));
  assert.ok(dockSrc.includes("onOpenShopChat"));
});
