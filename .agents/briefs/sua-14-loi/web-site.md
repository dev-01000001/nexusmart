# Swarm `web-site` — F-03, B06, F-01 (renderer), F-05, F-07, F-08, AI13, F-06

Đọc trước `.agents/briefs/sua-14-loi/common.md`, `web/CLAUDE.md`, skill `design-system`.

**Được sửa**: `web/src/app/(site)/**`, `web/src/app/api/**` TRỪ `api/admin/**` và `api/seller/**`,
`web/src/features/{assistant,account,checkout,commerce,site,chat,search,product}/**`, `web/src/lib/**`, `web/src/components/**`,
`web/src/context/**`.
**Cấm sửa**: `web/src/features/{admin,seller,platform}/**`, `web/src/app/{(admin),(seller),(shop)}/**`, `web/src/app/api/{admin,seller}/**`,
`services/**`, `tests/**`, `tools/**`, `web/tsconfig.json`, `web/next-env.d.ts`, `web/package*.json`.
Swarm khác đang sửa phần admin/seller của web cùng lúc: không đổi chữ ký export dùng chung trong `web/src/lib/**` hay `web/src/components/**`
mà phần admin/seller đang import (chỉ thêm, không đổi/xoá).

## 1. F-03 — Trợ lý AI kẹt sau một câu trả lời dài
- Tái hiện: trên site, hỏi trợ lý "chính sách đổi trả thế nào?" ⇒ câu trả lời dài hơn 2.000 ký tự ⇒ mọi câu hỏi tiếp bị BFF trả 400
  `INVALID_MESSAGES`, thông báo sai "tối đa 2.000 ký tự"; phải tải lại trang.
- Nguyên nhân: `web/src/features/assistant/assistantTypes.ts:976-1010` (`validateAssistantMessages`) từ chối MỌI tin dài hơn
  `MAX_CHAT_MESSAGE_LENGTH`, kể cả tin `assistant` trong lịch sử client gửi kèm. Backend `services/assistant/internal/service/chat.go:23,545-555`
  chỉ cắt tin dài (`maxAssistantMsgRunes`), không từ chối.
- Cần: giới hạn độ dài chỉ áp cho tin `user`; tin `assistant` trong lịch sử được cắt (giữ phần đầu, không vượt giới hạn backend) trước khi gửi
  và/hoặc khi BFF kiểm, không bao giờ làm hỏng lượt hỏi mới. Đọc `chat.go` để khớp giới hạn số tin/độ dài backend nhận. Tin `user` quá dài vẫn
  bị từ chối với thông báo đúng.
- Test: `node --test` cho hàm kiểm/cắt: lịch sử có tin assistant 5.000 ký tự + câu hỏi mới ⇒ hợp lệ, tin assistant ≤ giới hạn;
  tin user 2.001 ký tự ⇒ bị từ chối đúng mã.

## 2. B06 — Checkout báo "đã bỏ qua" món ngừng bán nhưng thật ra từ chối cả đơn
- Nguyên nhân: `web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx:941` luôn gửi `from_cart: true`; dòng 1268-1280 hiện
  "…không khả dụng trong giỏ hàng đã được bỏ qua". Backend order cố ý từ chối cả đơn 409 `SKU_INACTIVE` ("never silently drop") — KHÔNG đổi
  backend, KHÔNG đổi `from_cart`.
- Cần: khi giỏ có món không khả dụng, hiện cảnh báo nêu tên từng món, nút "Xoá các sản phẩm này khỏi giỏ" (dùng BFF giỏ hàng có sẵn), khoá nút
  "Đặt hàng" tới khi giỏ hết món hỏng; bỏ câu "đã được bỏ qua". Nếu vẫn nhận 409 `SKU_INACTIVE` (món vừa ngừng bán), hiện thông báo dễ hiểu và nạp
  lại giỏ.
- Test: tách hàm thuần (vd. tính danh sách món hỏng + trạng thái khoá nút) và viết `node --test`.

## 3. F-01 (phần renderer) — khối Bộ sưu tập dẫn tới trang 404
- Nguyên nhân: `web/src/features/site/SiteRenderer.tsx:316-320` tạo link `/collections/<slug>` hễ `collection_slug` khác rỗng, kể cả khi shop
  không có bộ sưu tập đó (seed của 4 site mẫu gán slug mà không tạo bộ sưu tập; phần seed do swarm `web-ops` sửa).
- Cần: chỉ link tới bộ sưu tập khi bộ sưu tập tồn tại và công khai (dựa vào dữ liệu server đã nạp cho khối; đọc cách khối lấy sản phẩm theo bộ
  sưu tập); không thì rơi về nhánh `category_slug` / `/products` sẵn có.
- Test: `node --test` cho hàm chọn href.

## 4. F-05 — Một cú bấm gửi đánh giá 5★ rỗng
- Nguyên nhân: `web/src/features/account/OrderDetailClientView.tsx:829` và `:1867` khởi tạo `rating: 5`.
- Cần: không chọn sẵn sao; nút "Gửi đánh giá" khoá tới khi chọn 1–5 sao; có lời nhắc chọn số sao. Giữ phần dán URL ảnh như cũ (tải ảnh lên
  ngoài phạm vi đợt này).
- Test: `node --test` cho hàm kiểm bản nháp đánh giá (chưa chọn sao ⇒ lỗi).

## 5. F-07 — Người mua không có trung tâm thông báo
- Hiện trạng: web không có route BFF danh sách thông báo (`/api/notifications` trả 404). Gateway đã có `GET /api/v1/notifications`
  (phân trang, `unread_count`, `total`) và `POST /api/v1/notifications/read` (`notification_ids` hoặc `mark_all`) —
  `services/gateway/internal/router/router.go:351-355`, hợp đồng ở `docs/contracts.md`. Mẫu BFF: `web/src/app/api/notifications/preferences/route.ts`.
- Cần:
  - BFF `GET /api/notifications` và `POST /api/notifications/read` trên host site, cùng mẫu bảo vệ với route preferences (phiên, CSRF cho POST,
    chỉ host site đã xuất bản, mọi Buyer API vẫn 404 trên host gốc).
  - UI: tab "Thông báo" trong `/account` (danh sách mới nhất trước, đã đọc/chưa đọc, đánh dấu đã đọc từng cái và tất cả, trạng thái rỗng,
    trạng thái lỗi, số chưa đọc trên nhãn tab). KHÔNG thêm huy hiệu/đếm ở đầu trang site (mỗi lượt xem trang sẽ tốn thêm một request vào hạn
    mức người dùng và dễ lộ dữ liệu người dùng nếu nằm trong phần layout được cache).
  - Hợp đồng phản hồi (swarm `web-ops` viết e2e theo đúng các điểm này, không đổi):
    `GET /api/notifications` chuyển nguyên JSON gateway (snake_case, có `unread_count`, `total`); `POST /api/notifications/read` trả 200;
    chưa đăng nhập ⇒ 401; host gốc ⇒ 404.
  - Thông báo không có `shop_id` (xem `proto/nexusmart/notification/v1/notification.proto`): hiện mọi thông báo của chính người dùng; `link`
    chỉ render thành link khi là đường dẫn tương đối hợp lệ trên site.
  - Công tắc push trong cài đặt thông báo: đọc `services/notification` xem kênh push có gửi thật không; nếu không, ẩn công tắc push ở UI người
    mua (không đổi backend) và ghi lại trong báo cáo.
- Test: `node --test` cho hàm chuẩn hoá danh sách/đếm chưa đọc; swarm `web-ops` viết e2e-web cho 2 route BFF theo đúng đường dẫn trên.

## 6. F-08 — Link trích dẫn chính sách của trợ lý trả 404
- Nguyên nhân: câu trả lời có link Markdown `/policies/<slug>#<anchor>` (định dạng ở `services/assistant/internal/policy/rag.go:429`), site chỉ
  có trang `/policies` (chính sách riêng của shop); Next prefetch link này nên console còn báo lỗi.
- Quyết định của manager: hiển thị trích dẫn chính sách dạng chữ, không link (vd. "Nguồn: Chính sách đổi trả – Điều kiện đổi trả"). Trong bộ
  dựng Markdown của tin trợ lý, chỉ cho link nội bộ tới các route có thật trên site (sản phẩm, bộ sưu tập, đơn hàng, giỏ, …); link nội bộ khác
  hiện dạng chữ; link ngoài giữ cách xử lý an toàn hiện có. Không đổi backend.
- Test: `node --test` cho hàm lọc/dựng link.

## 7. AI13 — Phản hồi về câu trả lời không được lưu
- Hiện trạng: nút "Hữu ích"/"Chưa đúng" chỉ đổi state trên trình duyệt; `web/src/app/api/assistant/` chỉ có `chat`, `handoff`. Gateway đã có
  `POST /api/v1/assistant/feedback` nhận `{conversation_id, message_id, helpful, comment}`
  (`services/gateway/internal/router/handlers_assistant.go:165,366-400`); luồng chat đã trả `message_id` (`web/src/features/assistant/sseParser.ts:145`).
- Cần: BFF `POST /api/assistant/feedback` (phiên, CSRF, host site, kiểm kiểu dữ liệu, `comment` ≤ 1.000 ký tự) và nối nút trong widget: gửi một
  lần mỗi tin, hiện trạng thái đã gửi/lỗi, không gửi khi thiếu `message_id`/`conversation_id` (widget đã giữ `conversationIdRef`,
  `SiteAssistantWidget.tsx:167,377`).
- Hợp đồng phản hồi (e2e của `web-ops` dựa vào): body `{conversation_id, message_id, helpful, comment?}`; thành công ⇒ 200; thiếu trường ⇒ 400;
  chưa đăng nhập ⇒ 401; host gốc ⇒ 404.
- Test: `node --test` cho hàm kiểm payload.

## 8. F-06 — Đổi SĐT xong vẫn báo "đã xác minh"
- Tái hiện: `/account`, đổi sang SĐT mới ⇒ trang vẫn báo SĐT mới "đã xác minh" cho tới khi tải lại (tải lại mới đúng là chưa xác minh).
- Nguyên nhân: state hồ sơ sau khi lưu SĐT không cập nhật cờ xác minh (xem `web/src/features/account/AccountClientView.tsx` quanh phần SĐT/OTP).
- Cần: sau khi đổi SĐT thành công, UI phản ánh ngay "chưa xác minh" (lấy theo phản hồi API hoặc nạp lại hồ sơ), hiện lối xác minh OTP.
- Test: `node --test` nếu tách được hàm thuần; không thì nêu cách manager kiểm trên trình duyệt.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
`cd web && npx eslint <các file đã sửa> && npx prettier --check <các file đã sửa> && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <các file test của bạn>`.
Manager chạy sau: `npm run lint`, `npm run test:unit`, `npm run build`, ui-flows, ảnh 3 khổ, e2e-web, trình duyệt thật.
