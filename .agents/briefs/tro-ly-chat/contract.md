# Hợp đồng chung — Sửa logic và UI/UX khung Trợ lý AI trên site cửa hàng (12/12/2026)

Hai swarm chạy song song, cùng theo hợp đồng này. Không swarm nào được đổi hợp đồng; thấy cần đổi thì dừng phần đó và ghi vào báo cáo.

## Bối cảnh (đã tái hiện bằng LLM thật, Sonnet 4.6, trên stack audit)

Khách đang ở `/cart` của "Nhà Có Bé", giỏ có hàng, cột phải hiện sẵn 2 mã `MEVABE25`, `NHACOBE10`.

1. Hỏi "Cửa hàng mình đang có mã giảm giá nào vậy?" → trợ lý trả một bài dài về chính sách chung, kết bằng "Trợ lý AI không có quyền truy cập
   danh sách mã giảm giá cụ thể… vui lòng kiểm tra tại trang website cửa hàng". Lý do: không có tool đọc mã giảm giá, chỉ có `search_policies`.
2. Hỏi tiếp "add cho tao vào đơn luôn đê" (ý: áp mã vào đơn) → trợ lý hiểu thành thêm sản phẩm vào giỏ, hỏi lại tên sản phẩm. Guardrail còn
   chặn dòng vì coi nhãn in đậm "Phân loại", "Số lượng" là tên sản phẩm bịa (log `ungrounded product name: Phân loại`).
3. Câu trả lời có `###` kèm emoji, `---`, `>` trích khối: widget hiện thô các ký hiệu này. Bảng markdown cũng hiện thô.
4. Cache câu trả lời một lượt (`hashCacheKey("chat", promptVersion, shop, role, query)`) không gồm model, nên câu trả lời mock cũ được phát lại
   sau khi đổi sang LLM thật.
5. Widget không gửi ngữ cảnh trang. `SiteSupportDock` không truyền `productContext` cho widget trợ lý nên dải "Đang xem" và gợi ý theo sản
   phẩm là code chết.
6. UI: "Gặp nhân viên" xuất hiện ở header, footer và hộp lỗi; dòng "Gợi ý theo dữ liệu cửa hàng" thừa; nguồn trích dẫn lặp 2–3 lần và không
   bấm được; mobile 390 px là thẻ 320 px lơ lửng; tự cuộn kéo xuống đáy cả khi khách đang đọc phía trên; ô nhập không tự giãn và bị khoá khi
   đang trả lời; nút thích/không thích có chữ chiếm một hàng dưới mỗi câu.

## H1. Ngữ cảnh trang trong yêu cầu chat

`POST /api/assistant/chat` (web BFF) → `POST /api/v1/assistant/chat` (gateway, reverse proxy chuyển nguyên body) → `POST /assistant/chat`
(service `assistant`) nhận thêm trường tuỳ chọn:

```json
"page": { "kind": "cart", "product_slug": "bo-but-chi-mau-go-24-sac" }
```

- `kind` ∈ `home | catalog | product | cart | checkout | orders | account | other`. Giá trị khác → `other`.
- `product_slug`: chỉ khi `kind = "product"`, khớp `^[a-z0-9]+(?:-[a-z0-9]+)*$`, dài ≤ 120. Không khớp thì bỏ trường, giữ `kind`.
- Web tính từ đường dẫn site (không có tiền tố `/s/[host]`): `/` → home; `/products`, `/collections/*`, `/search`, `/flash-sale`, `/vouchers`
  → catalog; `/products/<slug>` → product; `/cart` → cart; `/checkout*` → checkout; `/orders*`, `/track-order` → orders; `/account*` → account;
  còn lại → other.
- BFF và service đều kiểm lại theo đúng luật trên (không tin client). Service chỉ đưa vào system prompt câu cố định sinh từ `kind` (và slug đã
  kiểm), không chèn chuỗi tự do của client.
- Thiếu `page` → xử lý như hiện nay.

## H2. Tool chỉ-đọc `list_vouchers`

- Tên: `list_vouchers`. Input schema: object rỗng (không tham số). Mô tả cho LLM: liệt kê mã giảm giá đang hoạt động của chính cửa hàng này,
  kèm điều kiện và (nếu khách đã đăng nhập) mức đủ điều kiện theo giỏ hàng hiện tại.
- Chỉ chạy khi có `shop_id` của site (`CallContext.ShopID`); không có thì `ok=false`, lỗi "Chỉ tra cứu mã giảm giá trên website cửa hàng.".
- Nguồn dữ liệu: gateway `GET /api/v1/vouchers?shop_id=<shop>&scope=SHOP&sales_channel=STOREFRONT&storefront_shop_id=<shop>` (thêm
  `order_amount_vnd` khi tính được tạm tính giỏ). Có JWT người mua thì gửi kèm, không có thì gọi không xác thực.
- Khách đã đăng nhập: đọc giỏ qua gateway `GET /api/v1/cart?shop_id=<shop>` bằng JWT của khách, `cart_subtotal_vnd` = tổng (đơn giá × số lượng)
  các dòng còn bán được của shop này. Lỗi giỏ → bỏ `cart_subtotal_vnd`, vẫn trả danh sách mã.
- Chỉ giữ mã `scope = SHOP`, `is_active = true`, `shop_id` = shop của site. Sắp xếp: đủ điều kiện trước, rồi theo mức giảm lớn. Tối đa 8 mã.
- `tool_result.data`:

```json
{
  "vouchers": [
    {
      "id": "…", "code": "NHACOBE10", "name": "…",
      "discount_type": "PERCENT", "value_vnd": 0, "discount_percent": 10, "max_discount_vnd": 40000,
      "min_order_vnd": 250000, "starts_at": "…", "ends_at": "…", "remaining_quota": 120, "saved": false,
      "eligible": true, "ineligible_reason": "",
      "shortfall_vnd": 0,
      "estimated_discount_vnd": 40000
    }
  ],
  "cart_subtotal_vnd": 990000
}
```

  - Tên trường trùng `GwVoucher` (`web/src/features/commerce/types.ts`) để web dùng lại `formatVoucherHeadline`.
  - `shortfall_vnd`: chỉ khi có `cart_subtotal_vnd` và tạm tính < `min_order_vnd`, bằng hiệu số; còn lại 0.
  - `estimated_discount_vnd`: chỉ khi có `cart_subtotal_vnd` và mã đủ điều kiện: FIXED → `value_vnd`; PERCENT → `subtotal × pct / 100`
    (chia nguyên), chặn bởi `max_discount_vnd` nếu > 0; còn lại 0. Đây là ước tính, giỏ hàng tính số cuối cùng (Flash Sale, giảm giá cửa hàng).
  - `cart_subtotal_vnd` chỉ có khi tính được. Kết quả có `cart_subtotal_vnd` là dữ liệu riêng của khách (`Private`).
- Lượt chat có gọi `list_vouchers` không được ghi cache.
- Mọi số tiền trong kết quả (`value_vnd`, `max_discount_vnd`, `min_order_vnd`, `cart_subtotal_vnd`, `shortfall_vnd`,
  `estimated_discount_vnd`) là số tiền đã có căn cứ với guardrail grounding, để câu "Giảm 25.000₫" hay "mua thêm 5.000₫" không bị cắt.
- Trợ lý không tự áp mã. Áp mã do khách bấm trên thẻ mã ở widget (H3).

## H3. Thẻ mã giảm giá trong widget và thao tác áp mã

- Widget đọc `tool_result` tên `list_vouchers` → gắn `vouchers` vào tin nhắn trợ lý của lượt đó (tối đa 4 thẻ, giữ thứ tự server).
- Mỗi thẻ: mã (font mono, đậm), dòng giảm (`formatVoucherHeadline`), dòng điều kiện ("Đơn từ X · HSD dd/mm"), trạng thái đủ điều kiện
  ("Mua thêm X để dùng" khi `shortfall_vnd > 0`, hoặc `ineligible_reason`), nút "Áp dụng".
- "Áp dụng": chưa đăng nhập → hiện link "Đăng nhập để áp dụng mã". Đã đăng nhập → `POST /api/vouchers/validate` body `{ "code": "<code>" }`
  (route có sẵn, dùng giỏ phía server). `valid=true` → `useStore().setSelectedVoucher(voucher.id)`, thẻ hiện "Đã áp dụng, giảm X"
  (`discount_vnd`), kèm link "Xem giỏ hàng" khi không ở `/cart` hoặc `/checkout`. `valid=false` → hiện `reason` trên thẻ, không chọn mã.
- Thẻ có `id === selectedVoucherId` hiện "Đang áp dụng" và nút "Bỏ chọn" (`setSelectedVoucher(null)`).
- Trang giỏ và thanh toán đọc `selectedVoucherId` từ `StoreContext`, nên tự tính lại khi mã đổi từ widget.

## H4. Luật trả lời mới trong system prompt (service)

- Hỏi mã giảm giá/ưu đãi đang có, hoặc muốn áp mã → gọi `list_vouchers`, nêu mã thật kèm điều kiện, nhắc khách bấm "Áp dụng" trên thẻ mã
  hiển thị ngay dưới câu trả lời. Không bao giờ nói không truy cập được danh sách mã. Câu hỏi về quy định chung (kết hợp mã, hoàn mã khi huỷ)
  vẫn dùng `search_policies`.
- Câu ngắn tham chiếu lượt trước ("add vào đơn", "lấy cái đó", "áp luôn") hiểu theo chủ đề lượt trước: vừa nói về mã giảm giá thì là áp mã.
- Khi khách yêu cầu việc trợ lý không làm (áp mã, đặt hàng, thanh toán): một câu nói rõ khách tự làm bằng nút nào trên thẻ/trang, không xin lỗi
  dài.
- Định dạng: ngắn (mặc định ≤ 120 từ), không tiêu đề `#`, không bảng, không emoji, không đường kẻ `---`, không trích khối `>`; dùng gạch đầu
  dòng ngắn. Khi đã có thẻ sản phẩm/thẻ mã, không chép lại toàn bộ thông tin thẻ; nêu tối đa 3 lựa chọn nổi bật, mỗi lựa chọn một dòng.
- Dùng ngữ cảnh trang (H1): đang ở `cart`/`checkout` thì không bảo khách "vào trang giỏ hàng"; đang ở `product` thì "sản phẩm này" là sản phẩm
  có slug tương ứng (gọi `search_products` với từ khoá lấy từ slug).

## H5. Phân quyền thư mục

| Swarm | Được sửa | Cấm |
|---|---|---|
| A — backend | `services/assistant/**`, `services/gateway/**` (chỉ khi cần cho H1/H2), `evals/assistant/**`, `docs/contracts.md` | `web/**`, `tests/**`, `proto/`, `gen/` |
| B — web | `web/src/features/assistant/**`, `web/src/features/site/SiteSupportDock.tsx`, `web/src/app/api/assistant/**`, `tests/e2e-web/06_search_chat_assistant.test.mjs` | `services/**`, `evals/**`, `docs/**`, mọi file web khác (cần đổi thì ghi báo cáo) |

Không worker nào commit, chạy `make up|seed|e2e|e2e-web|test-db` hay rebuild container: manager làm. Build web dùng `NEXT_DIST_DIR` riêng và
hoàn nguyên `web/tsconfig.json`.
