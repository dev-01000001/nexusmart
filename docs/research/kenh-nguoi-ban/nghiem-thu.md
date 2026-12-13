# Phiên 3 – Kênh Người Bán: nghiệm thu bước 5

Nhánh: `feat/r2-kenh-nguoi-ban`.

- Phần lớn số trong file đo trên build `web/` của `c18ddd8d` (cổng 43310).
- `c8c316bc` chỉ thêm bản sửa C3 (ẩn dòng của tab cũ khi tab mới đang tải), sửa 6 file trong `web/src/features/seller/`. Trên build của `c8c316bc` (cổng 43317) đã đo lại: C3, ô tìm, Làm mới, việc 1 và C9. Kết quả ở mục 2, 3 và 4.
- `0f9b1708` vá thêm đường lỗi của C3 (xem dòng C3). Trên build của `0f9b1708` đã đo lại: bài lỗi rồi Thử lại, đổi tab, Làm mới cùng tab và ô tìm ở 390 px.
- Cả hai build nối vào gateway của stack audit (`127.0.0.1:48080`).

Căn cứ: `de-xuat.md` (lỗi L*, cải tiến C*, tiêu chí nghiệm thu) và quyết định của chủ dự án ở mục 10 của file đó.

Cách kiểm:
- Đi luồng bằng Playwright trên Chrome thật, ở 390 px và 1440 px. Script ở `.runs/kenh-nguoi-ban/steps/acc/`, kết quả ở `.runs/kenh-nguoi-ban/final-acc*.log` và `final-admin.log`.
- Đối chiếu với `order_db`, `product_db`, `shipping_db` và Mailpit.
- Shop Bạch Đằng: chỉ xem.
- Shop Sài Gòn: có đổi dữ liệu, chỉ trên đơn và sản phẩm do phiên 3 tạo (`.runs/kenh-nguoi-ban/created-ids.txt`). 3 sản phẩm đã ẩn để kiểm thì đều đã hiện lại.

Dữ liệu trên stack thay đổi liên tục vì các phiên khác cũng kiểm thử, nên số trong bảng là số tại lúc đo.

## 1. Lỗi

| # | Trước | Sau | Kết quả |
|---|---|---|---|
| L1 | Bạch Đằng: Tổng quan ghi 19 đơn mới, DB có 76; menu ghi 78 | Tổng quan "Đơn mới cần xử lý" 82, "Đang chuẩn bị" 2. Badge menu 84 = 82 + 2. Thanh tab đáy di động cũng dùng cùng số. Có unit test. | Đạt |
| L2 | "Chuẩn bị hàng (n)" đổi cả trang chỉ bằng 1 click | "Chuẩn bị 14 đơn" mở hộp "Chuẩn bị 14 đơn hàng?". Bấm "Hủy": không có request ghi nào, DB vẫn 14 đơn CONFIRMED. Trang không có đơn chuẩn bị được thì không hiện nút. | Đạt |
| L3 | Form mới tự chọn ngành rác; 580 mục, không có ô tìm | Ô "Danh mục" để trống. Bấm Lưu khi chưa chọn: không gửi request, lỗi "Vui lòng chọn danh mục." hiện ngay dưới ô (`aria-invalid`, focus về ô). Gõ "áo thun" rồi chọn: 2 click. | Đạt |
| L4 | SKU của khung cũ ghi "Khung giờ #id", "Sắp diễn ra", "Còn 2 suất" | Không còn tên "#id". Khung cũ ghi "Khung giờ đã kết thúc". Khung R2 đã kết thúc ghi "Đã kết thúc · Đã bán 1/3". | Đạt. Tên thật của khung cũ cần backend (L4b, phiên 6). |
| L5 | 390 px: icon tìm kiếm đè huy hiệu khu vực ở `/seller` và `/admin` | 390 px: huy hiệu ẩn, có chữ cho trình đọc màn hình. Đo 18 trang và tab `/admin`: bản đang chạy trên stack đè cả 18, bản nhánh không đè trang nào. | Đạt |
| L6 | Đơn đã hủy có mã vận đơn vẫn có nút in | Đơn `NM-20261212-499EE3C3` (đã hủy): 0 nút in. Đơn có vận đơn: nút "In vận đơn" mở "Phiếu vận đơn MOCK-…". | Đạt |
| L8 | Badge Tin nhắn đếm số tin, bộ lọc đếm hội thoại | Web đọc `unread_conversations_count` của `GET /api/v1/seller/shell` nếu có, không có thì dùng số tin như cũ (có unit test). Phiên 6 đã thêm trường này ở `c70531dc` trên `feat/r2-on-dinh-dong-goi`. | **Chưa đạt trên nhánh này**: chờ nhánh phiên 6 merge rồi đi lại trình duyệt |
| L14 | Tạo mô tả AI lỗi nhưng bản nháp cũ vẫn bấm "Áp dụng" được | Lần 1 (tên hợp lệ): có bản nháp, 1 nút "Áp dụng vào mô tả". Lần 2 (tên có câu chèn lệnh) trả 400: 0 nút "Áp dụng", có thông báo lỗi. Có unit test. | Đạt. Câu lỗi còn chung chung: "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.". Câu này đến từ BFF: `error-map.ts` không biết mã `GUARDRAIL_BLOCKED` của assistant nên đổi thành câu chung. Phiên 5 (chủ `error-map.ts`) sửa. |
| L15 | Media 409 `SHOP_SUSPENDED` bị đổi thành 503 | BFF giữ 409, có câu riêng khi cửa hàng bị khóa. Có unit test. | Đạt ở unit test. Không đi trình duyệt vì phải khóa một shop trên stack dùng chung. |
| L-20 (phiên 6 chuyển) | Tài chính ghi "10 đơn hoàn tất", báo cáo ghi 56 | Bạch Đằng: "80 đơn hoàn tất" = COMPLETED trong DB. Mẫu 100 đơn không đủ thì không hiện tổng phí tính trên mẫu. Có test tái hiện ca 10/56. | Đạt |
| Mới: khoá prototype | (tìm ra khi rà bảo mật) `/seller/products?sort=constructor` hoặc `?sort=__proto__` làm trang lỗi render | Cả hai ra trang Sản phẩm bình thường; `sort_by` lạ không còn được chuyển lên gateway. Có unit test cho "constructor", "__proto__", "toString", "hasOwnProperty". | Đạt |

## 2. Cải tiến

| # | Tiêu chí | Đo được | Kết quả |
|---|---|---|---|
| C1 | 390 px: việc cần làm nằm trong 844 px đầu; bấm số thì ra danh sách đã lọc | Khối việc cần làm ở y=172 (390 px) và y=145 (1440 px). "Xem n đơn cần xử lý" dẫn tới `/seller/orders?status=CONFIRMED`. Hướng dẫn thiết lập thu thành 1 dòng. | Đạt |
| C2 | 390 px: đơn đầu tiên trong màn hình đầu, tab không cắt chữ; 1440 px bộ lọc mở sẵn | Mã đơn đầu tiên ở y=325 (390 px) và y=316 (1440 px); 0 tab bị cắt; 390 px bộ lọc đóng, 1440 px mở. | Đạt |
| C3 | Tổng các tab bằng tab Tất cả; đơn hủy chỉ ở tab Đã hủy | 82+2+1+80+0+698+64 = 927 = Tất cả. Tab Đã hủy khi tải xong chỉ có "Đã hủy". Lúc đang tải tab mới, các dòng của tab cũ không còn hiện (đo với mạng trễ 1500 ms ở 390 và 1440 px, Bạch Đằng, chỉ đọc). `c18ddd8d`: 20/20 đơn và 8/8 sản phẩm của tab cũ còn hiện thêm khoảng 1 giây sau khi bấm tab. `c8c316bc`: 0 dòng cũ, thay bằng khung chờ có `role="status"`. Vá thêm ở `0f9b1708`: tab mới trả lỗi rồi bấm "Thử lại". Bài tái hiện: Playwright `page.route` cho request danh sách của tab mới trả 503 một lần, rồi bấm Thử lại với mạng trễ 1500 ms (`steps/acc/stale-err.mjs`). Trên `c8c316bc`, 20/20 đơn và 8/8 sản phẩm của tab cũ hiện lại dưới tab mới, nút thao tác vẫn bấm được. Trên `0f9b1708`: 0 dòng cũ, ở cả 390 và 1440 px. Luật sửa: chỉ ghi khoá của view khi dữ liệu mới về thành công. Có test nối dây trong 2 file test. | Đạt |
| C4 | Hủy đơn bằng lý do có sẵn mất 3 click; DB và email có lý do | 3 click. `cancel_reason` = "Hết hàng". Email người mua: "Lý do: Hết hàng." (đơn `NM-20261212-5AFFB64E`, do phiên 3 đặt). | Đạt |
| C5 | Chọn "Tồn thấp nhất" thì SKU tồn ít nhất lên đầu; lựa chọn giữ trên URL | 6 kiểu sắp xếp, giữ trên URL (`?sort=price_asc`). **Không có "Tồn thấp nhất"**: API `sort_by` không hỗ trợ. | Đạt một phần |
| C6 | Gõ mã đơn trong ⌘K rồi Enter ra đúng đơn | ⌘K hiện "Tìm đơn hàng …" và "Tìm sản phẩm …". Enter ra `?q=NM-20261212-ECD4FF3D`, "Hiển thị 1–1 / 1". | Đạt |
| C7 | Gõ "R2TEST" ra đúng 1 mã; tab Đã hết hạn không có mã đang chạy | Ra đúng `R2TEST20`. Có 5 tab: Tất cả, Đang chạy, Sắp chạy, Đã hết hạn, Đã tắt; giữ trên URL. | Đạt |
| C8 | 390 px: sản phẩm đầu tiên trong màn hình đầu | Ô chọn của sản phẩm đầu ở y=481. | Đạt |
| C9 | Chọn 3 → Ẩn → cả 3 ẩn trên site; có hộp xác nhận; `/admin` không đổi | Hộp "Ẩn 3 sản phẩm?". Toast "Đã ẩn 3 sản phẩm.". DB `HIDDEN`, API công khai trả 404. Tab "Đang ẩn" → "Chọn tất cả" → Hiện: DB `APPROVED`, API 200. `/admin`: xem mục 4. | Đạt |
| C10 | Menu không còn "Thông báo & đánh giá"; mở thông báo ≤ 2 click | Menu và h1 là "Đánh giá". Chuông trên header dẫn tới `?tab=notifications` (1 click). Chuông chưa có badge. | Đạt |
| C11 | Ảnh mẫu thu sau liên kết "Dùng ảnh mẫu" | Lưới ẩn, nút "Dùng ảnh mẫu" mở ra; số click đăng sản phẩm không đổi. | Đạt |
| C12 | — | Không làm, theo quyết định của chủ dự án. | — |
| Menu (mục 5) | 14 mục còn 12, không bỏ tính năng | Nhóm Vận hành: Tổng quan, Đơn hàng (con: Trả hàng/Hoàn tiền), Sản phẩm, Khuyến mãi, Tài chính. Nhóm Khách hàng: Khách hàng, Tin nhắn, Đánh giá. Nhóm Cửa hàng: Thiết kế website, Xem website, Báo cáo AI, Cài đặt. "Báo cáo AI" giữ nguyên chờ nhánh phiên 2. | Đạt |

## 3. Số click 5 việc hằng ngày

| Việc | Trước | Mục tiêu | Sau | Đường đi đã đo |
|---|---|---|---|---|
| 1. Xử lý một đơn mới đến khi in vận đơn | 4 | 4 | 4 | "Xem n đơn cần xử lý" → "Tạo vận đơn" (trên dòng) → "Xác nhận tạo vận đơn" → "In vận đơn" (trên cùng dòng). Đo trên `c18ddd8d` với đơn `NM-20261212-9592F854`, mở "Phiếu vận đơn MOCK-5B1FD7D2A10D". Đo lại trên `c8c316bc` với 2 đơn mới `NM-20261212-3B17BE09` và `NM-20261212-1D77C731`: vẫn 4 click, dòng vẫn ở tab sau 16 giây polling, số trên tab cập nhật ngay. Mọi đơn đều do phiên 3 đặt. |
| 1b. Chuẩn bị hàng loạt các đơn trên trang | 1 | 2 | 2 | Thêm hộp xác nhận theo Q2. |
| 2. Đăng sản phẩm 2 tuỳ chọn × 2 giá trị | 16 | 16–17 | 16 | 1 (mở form) + 14 trong form + 1 (đăng). Ô danh mục: mở, gõ, chọn = 2 click. |
| 3. Sửa tồn 1 SKU | 4 | 4 | không đo lại | Luồng này không đổi. |
| 4. Tạo mã giảm giá | 6 | 6 | không đo lại | Form tạo mã không đổi; chỉ thêm tab và ô tìm ở danh sách. |
| 5. Xử lý yêu cầu trả hàng | 3 (+2) | 3 (+2) | không đo lại | Chỉ đổi nhãn "Yêu cầu gửi hàng về". |

Lần đo giữa chừng (bản `2d68ea6d`) việc 1 mất 5 click: sau khi tạo vận đơn, đơn rời khỏi tab "Đã xác nhận", người bán phải chuyển tab mới in được. Lỗi này đã sửa ở `c18ddd8d`.

Sau khi in, bấm sang tab khác rồi quay lại "Đã xác nhận": 1 trong 2 lần đo, đúng lúc vừa quay lại, đơn đã tạo vận đơn còn hiện. Lý do: nếu tab vừa bấm chưa tải xong đã quay lại thì danh sách vẫn là của chính tab "Đã xác nhận", gồm dòng ghim, đến khi tải lại xong. Lần đo kia, ở cả 4 mốc từ 0 đến 6 giây sau khi quay lại, đơn không còn. Tải mới trang thì đơn không có trong tab "Đã xác nhận". DB ghi đơn sang PREPARING 15 giây sau khi tạo, tức lúc tạo vận đơn.

## 4. Review, bảo mật, `/admin`

**`code-review`.** Phát hiện "ô tìm có thể mất ký tự khi gõ" là suy đoán và **không tái hiện được**. Phép thử: gõ 8 ký tự, mỗi ký tự cách 350 ms (debounce là 250 ms), mạng trễ 700 ms qua CDP, ở Đơn hàng, Sản phẩm và Mã giảm giá. Cả bản trước khi sửa (`ea028e6b`) lẫn bản sửa đều giữ đủ chuỗi trong ô nhập và trên `?q`; router của Next 15 huỷ lần điều hướng cũ. Cách sửa (`history.replaceState` thay `router.replace`) vẫn được giữ vì có tác dụng đo được: trong lúc gõ, bản cũ gửi **8 request RSC** (trang động render lại ở server sau mỗi lần debounce, mỗi lần tải lại 100 đơn), bản sửa gửi **0**. Bảy điểm nhỏ khác đã sửa:
- toast hiện trước khi tải lại;
- `sales_channel` đọc theo URL;
- `?status=OTHER` về "Tất cả";
- banner trạng thái website hiện ở mọi trạng thái;
- bỏ tiền tố `ORDER_STATUS_`;
- `IndexTable` bắt buộc truyền `rows`;
- helper khuyến mãi chuyển vào `features`.

**Kiểm hồi quy của bản sửa C3 trên `c8c316bc`.**
- Ô tìm: gõ 8 ký tự với mạng trễ 700 ms ở Đơn hàng, Sản phẩm và Mã giảm giá, ở cả 390 và 1440 px. Ô nhập giữ đủ chuỗi và giữ focus, `?q` đúng, 0 request RSC.
- Làm mới trên cùng tab (mạng trễ 1500 ms): Đơn hàng giữ 20/20 dòng, Sản phẩm giữ 16/16 dòng, không hiện khung chờ.
- C9 trên shop Sài Gòn: chọn 3 → Ẩn → hộp "Ẩn 3 sản phẩm?" → toast "Đã ẩn 3 sản phẩm." (DB: 3 HIDDEN). Tab "Đang ẩn" → Chọn tất cả → Hiện → toast "Đã hiện 3 sản phẩm." (DB: 6 APPROVED như trước).

**Lỗi phiên 1 báo qua phiên điều phối ("huy hiệu Người bán chạm biểu tượng tìm kiếm ở 390 px").** Đây chính là L5, đã sửa trên nhánh này. Đo ở 390 px trên 5 trang seller, gồm `/seller/site`:
- Stack đang chạy bản `main`: huy hiệu ở x 88–163 đè nút tìm kiếm ở x 141–181.
- Build `c8c316bc`: huy hiệu ẩn, nút tìm kiếm ở x 115–155.
- Ảnh header 390 px: trước ở `.runs/kenh-nguoi-ban/shots/badge-main-390.png` (chữ "Người bán" dính icon tìm kiếm), sau ở `badge-branch-390.png` (huy hiệu ẩn; icon tìm kiếm và chuông cách đều). Phiên 6 báo cùng lỗi này lần thứ hai.

**`ponytail-review`.** Đã xoá `findUnmappedOrderStatuses` (chỉ test gọi) và gộp biểu thức `checkedState` bị lặp trong `IndexTable`. Bản thứ 6 của hàm bỏ dấu tiếng Việt chưa gộp, vì 5 bản kia đã có từ trước.

**Lỗi tìm ra khi đi trình duyệt, đã sửa.**
- Badge "Đơn hàng" cộng cả yêu cầu trả hàng: 80 so với 78.
- Nút "Chuẩn bị 0 đơn" bị khoá nhưng vẫn chiếm đầu trang ở 390 px.
- Việc 1 mất 5 click.

**Bảo mật.** Skill `security-review` không dùng được ở đây: nó chạy diff từ thư mục `main` (ra rỗng), và cần subagent Claude, mà CLAUDE.md cấm. Thay vào đó, một tiến trình agy riêng rà `git diff main...HEAD -- web/` theo 5 trọng tâm: BFF, loader server, phạm vi shop, URL phía client, component dùng chung. Báo cáo đầy đủ ở `.agents/briefs/sau-trinh-bay-1212/kenh-nguoi-ban/security-review.md`.
- Kết quả: 0 HIGH, 0 MEDIUM, 1 LOW (tin cậy 10/10): khoá prototype trong allowlist `sort_by`. Đã sửa và đã kiểm trên trình duyệt (mục 1).
- Đã xét và loại vì tin cậy dưới 8:
  - media 409 không lộ thông báo gốc của gateway;
  - link ⌘K là đường dẫn cố định cộng `encodeURIComponent`;
  - phân trang Flash Sale có trần, log không có PII;
  - `replaceState` chỉ ghi URL cùng origin.
- Không chỗ nào gửi `shop_id` từ client. Diff không có `dangerouslySetInnerHTML` hay `innerHTML`.

**`/admin` (`AppShell` và `IndexTable` dùng chung).** So bản nhánh với bản đang chạy trên stack ở 390 và 1440 px, trên 18 trang và tab: tổng quan, shops, flash-sale, audit-log, sites, support, policies, reconciliation, disputes, moderation (gồm tab từ khoá cấm), và 7 tab của Cài đặt (cổng thanh toán, phê duyệt 2 người, biểu phí, đơn vị vận chuyển, danh mục, người dùng, mã giảm giá nền tảng).
- h1, số dòng và cuộn ngang giống nhau, trừ 2 chỗ: số dòng Flash Sale ở 390 px lệch 566/568 do dữ liệu đang đổi; `/admin` 1440 px của bản stack không tải được lúc đo ("This site can't be reached"), nên ô đó không có số so sánh.
- `/admin/returns` không có trong danh sách: trang này trả 404 ở cả hai bản.
- Không trang admin nào dùng chế độ chọn dòng mới.

**Đối chiếu kiến trúc.**
- Chỉ sửa `web/`, cộng `tests/ui-flows` (phiên 6, chủ `tests/**`, đã đồng ý).
- Không đổi API, proto hay migration.
- `AppShell` chỉ thêm prop tuỳ chọn (`headerActions`, `searchActions`). `IndexTable` thêm chế độ chọn dòng, chế độ cũ giữ nguyên. `SetupGuide` thêm `defaultCollapsed`, mặc định giữ hành vi cũ.

## 5. Gate

| Lệnh | Kết quả |
|---|---|
| `npm run lint`, `format:check`, `check:data`, `build` | đạt trên `c18ddd8d`. Trên `c8c316bc`: lint, format:check và build đạt. |
| `npm run test:unit` | `c18ddd8d`: 1276/1276. `c8c316bc`: agy chạy 1278/1278. `0f9b1708`: 1278/1278, lint, format:check và build đạt. |
| `make lint`, `make test` | exit 0 (chạy trên worktree lúc `ea028e6b`; từ đó tới `c18ddd8d` chỉ đổi `web/`, `tests/ui-flows` và tài liệu, hai lệnh này không quét các phần đó) |
| `make test-db`, `make e2e`, `make e2e-web` | chưa chạy trên nhánh này, xem mục 7 |

Có một lần `test:unit` lỗi ở `features/assistant/assistant.test.mjs:954`. Test này đo thời gian, giới hạn < 500 ms, đo được 891 ms, trong khi load average của máy là 164–211. Chạy riêng thì đạt (199 ms). Phiên 3 không sửa file này.

## 6. Chưa đạt và việc chuyển đi

- **L8:** đã hoàn tất và nghiệm thu ở tàu 2 trên `3ec51fce` (xem mục 8).

Phiên điều phối quyết định không giữ merge vì 3 mục dưới. Cả 3 thành việc làm tiếp sau merge, xếp P2:

- **L4b:** tên thật của khung Flash Sale đã kết thúc cần API lấy khung giờ theo ID (phiên 6).
- **C5:** không có sắp xếp "Tồn thấp nhất", vì API không hỗ trợ.
- **Chuông thông báo:** chưa có badge.

Các mục khác:

- **L14:** câu lỗi chung chung do `error-map.ts` không map `GUARDRAIL_BLOCKED`. Phiên điều phối đã giao phiên 5 thêm mã này để câu tiếng Việt của backend ("Tên sản phẩm chứa nội dung không hợp lệ.") hiện thẳng ra UI. Phiên 3 không sửa. Assistant chưa kiểm từ cấm của quản trị: AI gợi ý được cả chữ "hàng nhái". Phiên 2 nhận F7, cần D11 của phiên 6 merge trước.
- **Dữ liệu e2e lẫn vào shop:** 11 khung Flash Sale "0 SKU" của e2e hiện trên dải khung giờ của shop Sài Gòn (L11, phiên 6).
- **Sự cố khi đo:** script đo việc 1 bấm "Chuẩn bị hàng" vào đơn `NM-20261212-2E06B9EF` do e2e-web trong gate của phiên 5 tạo. Phiên 5 xác nhận không cần trả về trạng thái cũ. Sau sự cố, phiên 3 chỉ thao tác trên đơn tự đặt.

### Việc phải làm khi đưa nhánh lên `main` mới (sau 6 → 5 → 4)

Ai gộp nhánh (phiên 3 hoặc "tàu" của phiên điều phối) cũng phải làm 3 việc sau:

- Gộp xung đột ở `web/scripts/w2a-web.test.mjs`, test 7, theo cách phiên 4 gửi: thêm nhánh `features/account/OrderDetailClientView.tsx` ("In / Lưu PDF", không có "Ctrl+P") ngay trước nhánh else "phiếu vận đơn".
- Đi lại trình duyệt để kiểm L8: badge Tin nhắn phải bằng số hội thoại ở bộ lọc "Chưa đọc".
- Chạy gate đầy đủ trên đúng sha fast-forward, `testdb` phải bằng 0. Đi lại trình duyệt ở 390 và 1440 px, rồi gửi phiên điều phối đủ 5 mục theo `COMMON.md`.

## 7. Kết quả snap-gate

Gate đầy đủ (`up`, `testdb`, `e2e`, `e2eweb`) chưa chạy trên nhánh này, và sẽ không chạy riêng cho nhánh này. Lý do:
- Nhánh chưa có bản sửa chat của phiên 6 (L-01), nên `testdb` chắc chắn đỏ ở chat. Theo luật mới của phiên điều phối, gate xin push phải có `testdb` bằng 0.
- Gate chiếm stack 1–1,5 giờ đúng lúc stack đang là chỗ chặn đường của mọi phiên.

Theo đó, phiên 3 đã dừng hai vòng chờ đã xếp, cho `c18ddd8d` (knb5) và `b6aae35a` (knb6). Cả hai đều chưa lấy khoá lần nào.

Phiên điều phối sẽ gộp các nhánh theo cách "tàu" và chạy gate trên sha đã gộp. Kết quả gate của bản sửa phiên 3 sẽ nằm trong gate của tàu đó.

## 8. Tàu 2

### Commit và gate

Commit của phiên 3 trong tàu 2:

- `20e3b441`: `AlertDescription` trải nội dung inline theo luồng văn bản; lỗi rút tiền vượt hạn mức hiện đúng mức tối đa.
- `1936b26f`: gateway trả `unread_conversations` toàn cửa hàng trên danh sách hội thoại người bán; nhãn tab "Chưa đọc" dùng trường này.
- `e46ace59`: gộp `release/r2-t2`.
- `8074e59f`: sửa lỗi trừ badge Tin nhắn.
- `7d04d46a`: chốt câu lỗi rút tiền vượt hạn mức cùng phiên 5.

Đầu tàu `3ec51fce` qua đủ gate xanh (`testdb`, `e2e`, `e2e-web` 97/97, `lint`, `test`, `web`). Đã đi trình duyệt trên stack `3ec51fce` ở 390 px và 1440 px; phiên điều phối nghiệm thu ngày 13/12.

### L8 – Badge Tin nhắn và tab "Chưa đọc"

| Mốc / Shop | Đo được | Kết quả |
|---|---|---|
| Trước (`f1b7e1f8`) – Bạch Đằng | Badge 70 nhưng tab ghi "Chưa đọc (17)" vì trang chỉ đếm trên 20 hội thoại đã tải. | Lỗi cũ |
| Sau (`3ec51fce`) – Bạch Đằng (server 74) | Nhãn = `unread_conversations` từ server + lượt đọc cục bộ. Mở trang: 73 = badge 73 (hội thoại đầu tự chọn và đọc); tab "Chưa đọc": 73 = 73 với 16 dòng; đọc thêm 1 hội thoại: 72 = 72. | Đạt (390 & 1440 px) |
| Sau (`3ec51fce`) – Sài Gòn (server 2) | Mở trang: 2 = 2; tab "Chưa đọc": 2 = 2 với 2 dòng; đọc một hội thoại có 2 tin chưa đọc: 1 = 1. | Đạt (390 & 1440 px) |

Cả 4 lượt chạy (2 shop × 2 khổ) đều Đạt. Lượt đọc được giả lập bằng phản hồi 200 giả trên `/read` và chặn `ws-ticket`, nên DB không đổi (số từ server giữ nguyên 74 và 2 qua các lượt).

- Script: `.runs/kenh-nguoi-ban/steps/acc/l8b.mjs`.
- Ảnh: `shots/l8b-{bachdang,saigon}-{open,read-one,read-one-thread}-{390,1440}.png`.
- Ghi chú script: lượt chạy L8 đầu tiên ở 390 px thất bại do script (số badge nằm trước chữ ở thanh đáy, và màn chi tiết hội thoại ẩn tab trên di động); đã sửa script và chạy lại đủ 4 lượt.

**Lỗi phát hiện khi kiểm lại L8.** Lỗi do phiên 3 đưa vào ở tàu 1 (`ea028e6b`, đã có trên `main`): badge trên thanh bên đếm số hội thoại nhưng khi đọc một hội thoại lại trừ đi số tin chưa đọc của hội thoại đó. Ví dụ ở Sài Gòn, mở hội thoại có 2 tin chưa đọc làm badge tụt từ 2 xuống 0 trong khi nhãn tab đi từ 2 xuống 1. Đã sửa ở `8074e59f` (badge giảm đúng 1 hội thoại), kèm unit test tái hiện ca này và đã xác nhận lại trên trình duyệt (badge 2 → 1). Script trình duyệt của tàu 1 chặn `/read`, nên tàu 1 không bắt được lỗi này.

### `AlertDescription`

- Trước: class dùng `grid` kèm `justify-items-start`, nên chữ đi cùng `<strong>`/`<a>` bị tách mỗi mảnh một dòng (6 dòng trong phép thử hộp thoại rút tiền).
- Sau: chuyển sang luồng `block` với `space-y-1`: còn 2 dòng ở 390 px và 1 dòng ở 1440 px cho cùng phép thử.
- Đo trên `3ec51fce`: Alert chỉ có đoạn văn ("Sản phẩm bị từ chối", Bạch Đằng, chỉ đọc) là `block`, đoạn văn chiếm đủ chiều rộng (296 px ở 390 px, 962 px ở 1440 px); Alert có nút trong hộp thoại rút tiền là `block` và cả hai nút giữ chiều rộng tự nhiên 232 px và 162 px (khung chứa 246 / 400 px).
- Ảnh: `shots/alert-inline-{stack,branch}-{390,1440}.png` và `shots/alert-t2-{p-only,payout}-*.png`.

### Câu lỗi rút tiền vượt hạn mức

- Khi gateway trả `available_vnd`: `"Số dư khả dụng không đủ. Cửa hàng rút được tối đa 1.250.000₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này."`.
- Khi không có `available_vnd`: giữ câu sẵn có từ `error-map.ts:552`.
- **Chưa kiểm trên trình duyệt**: trên stack không có cửa hàng nào có tài khoản ngân hàng đã xác minh nên hộp thoại rút tiền không nhận nhập số tiền; không gửi POST thử để tránh đổi dữ liệu. Chỉ kiểm bằng unit test (`route.test.mjs` 6/6).

### Việc chuyển sang tàu 3 (P2)

- `AlertTitle` bị cắt chữ ở 390 px.
- Dấu `..` sau lý do từ chối.
- Badge Tin nhắn không tăng khi người mua nhắn vào hội thoại đã đọc trong lúc trang Tin nhắn đang mở (chỉ giảm cho đến khi tải lại trang).
- Mục "Có thể rút" theo `withdrawable_vnd` chờ phiên 6.

## 9. Tàu 3

Commit của phiên 3: `94705027` (mục 8), `0c7e588c` (`AlertTitle`), `86f70574` (dấu câu sau lý do từ chối), `698aaff5` (badge Tin nhắn). Gate trên nhánh xanh: lint, format, tsc, `check:data`, unit 1494/1494, build. Tàu lên `main` ở `784df0c4` ngày 13/12.

| Việc | Trước | Sau (`784df0c4`, 390 & 1440 px) |
|---|---|---|
| Badge Tin nhắn khi người mua nhắn vào hội thoại đã đọc lúc trang Tin nhắn đang mở | Nhãn tab lên 1, badge vẫn 0 (script `l8c` FAIL trên bản tàu 2) | Trang Tin nhắn gửi số hội thoại chưa đọc tuyệt đối qua sự kiện `nm:seller-chat-unread-sync`, thanh bên đặt đúng số đó; `l8c` PASS. Bỏ cơ chế trừ dần (`SELLER_CHAT_READ_EVENT`). |
| `AlertTitle` ở 390 px | Tiêu đề dài bị cắt một dòng (`line-clamp-1`) | Tiêu đề xuống 2 dòng, không mất chữ. |
| Lý do từ chối sản phẩm | Lý do đã có dấu chấm thì hiện `..` | Chỉ thêm dấu chấm khi lý do chưa kết thúc bằng dấu câu (`endsWithSentencePunctuation`, có unit test). |

Script: `steps/acc/l8c.mjs` (WebSocket giả bằng `routeWebSocket`, DB không đổi), `steps/acc/alert-title.mjs`.

## 10. Tàu 4

Commit của phiên 3: `879d4491`, `929540ff`, `c1c9d3df`, `86e03c98`, `3c69fe33` (vào tàu qua `f47f4a83`, `8b11e1a6`). Gate tàu 4 trên `8b11e1a6` xanh; tàu lên `main` ngày 13/12.

- **Chuông thông báo.** Gateway `GET /api/v1/seller/shell` trả thêm `unread_notifications_count` (loader thứ 6, lỗi thì ghi `notifications` vào `degraded`, có test 3 ca). Badge có ngay khi mở trang. Bạch Đằng: server 3070, badge "99+", aria-label "Thông báo, 3070 chưa đọc". Sài Gòn: 93. Đánh dấu đã đọc (phản hồi giả) giảm còn 3069 và 92. Badge không đè icon chuông hay nút tài khoản: đo va chạm trong header PASS 6/6; bản đầu đè 2–11 px lên nút tài khoản, đã chừa lề theo số ký tự.
- **"Có thể rút".** Thẻ số dư dùng `withdrawable_vnd` (T31 của phiên 6) cho số hiển thị, kiểm tra sẵn sàng, số mặc định và mức tối đa khi nhập. Số thật: Bạch Đằng 8.599.518₫, Sài Gòn 559.250₫, Đà Nẵng 516.210₫. Không shop nào nợ phí, nên dòng "Đã trừ X phí còn nợ từ số dư khả dụng Y" và Alert "Chưa có số dư có thể rút" được kiểm bằng phản hồi giả: PASS.
- **Câu trong hộp Rút tiền.** "Số tiền muốn rút (₫)", "Rút tối đa X", và lỗi phía client khi nhập vượt mức: "Số tiền rút vượt quá số dư có thể rút (X). Vui lòng nhập số tiền nhỏ hơn hoặc bằng mức này." PASS ở 3 shop × 2 khổ, dùng tài khoản ngân hàng VERIFIED giả, chặn POST payouts. Đây là lần đầu câu lỗi vượt mức được xem trên trình duyệt (mục 8 ghi chưa kiểm).
- **Bỏ "bạn" ở màn mở cửa hàng.** 2 câu khi shop ACTIVE hiển thị đúng. Trạng thái PENDING được xem sau, trên bản tàu 5 (`5101f345`), ở 390 và 1440 px. Tài khoản người mua chưa có shop điền form; `POST /api/shops/register` và `GET /api/shops/me` được trả giả trong trình duyệt, các yêu cầu ghi khác bị chặn. Sau lượt chạy, `GET /api/shops/me` thật vẫn trả `{"shop":null}`.
  - PENDING thường: "Hồ sơ mở cửa hàng đã được ghi nhận và đang chờ quản trị viên xét duyệt. Trang sẽ tự động cập nhật khi cửa hàng được duyệt, hoặc chọn Kiểm tra lại trạng thái." Đạt.
  - PENDING có lý do (yêu cầu bổ sung): "Quản trị viên yêu cầu bổ sung hoặc chỉnh sửa hồ sơ cửa hàng. Vui lòng cập nhật hồ sơ để được xét duyệt lại." Đạt.
  - Câu PENDING thường trong `getShopStatusInfo` ("Hồ sơ đăng ký cửa hàng đã được gửi…") không hiện ở đâu trên UI. Màn mở cửa hàng chỉ dùng `statusMeta.description` khi yêu cầu bổ sung hoặc bị từ chối. Câu ACTIVE trong hàm này cũng vậy.
  - Script: `steps/acc/t5pend.mjs`. Ảnh: `shots/t5-pending-{390,1440}.png`, `shots/t5-pending-info-{390,1440}.png`.

Script: `steps/acc/{t4pass,t4debt,bell-layout}.mjs`. Ảnh: `shots/t4-*.png`.

## 11. Tàu 5

Commit `a20dba0f`, chỉ đổi trang Tài chính:

- Lịch sử rút tiền khi trống: "Khi có số dư có thể rút và tài khoản ngân hàng đã xác minh, chọn Tạo yêu cầu rút tiền để rút về ngân hàng."
- Hộp Rút tiền khi chưa có ngân hàng: "Cần liên kết tài khoản ngân hàng nhận tiền và xác thực bằng mã OTP trước khi tạo yêu cầu rút tiền."
- Dòng phụ dưới "Có thể rút": trước đây luôn ghi "Có thể tạo lệnh rút về ngân hàng", kể cả khi số dư 0₫. Nay `resolveWithdrawableHint` chọn theo thứ tự: chưa đồng bộ, còn nợ phí, lớn hơn 0 ("Có thể tạo yêu cầu rút tiền về ngân hàng"), bằng 0 ("Chưa có số dư có thể rút"); unit test phủ đủ 4 nhánh.

Gate nhánh: lint, format, tsc, `check:data` 12/12, unit 1533/1533, build. Gate tàu 5 trên `5101f345` xanh. Trình duyệt trên `5101f345`: 16/16 lượt PASS (Sài Gòn, Đà Nẵng × 390, 1440 × 4 điểm). Số dư > 0 và hộp chưa có ngân hàng là dữ liệu thật. Lịch sử trống và số dư 0 dùng phản hồi giả. Mọi yêu cầu ghi bị chặn (`blocked_writes=0`).

Script: `steps/acc/t5fin.mjs`. Ảnh: `shots/t5-*.png`.
