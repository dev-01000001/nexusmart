# Phiên 3 – Kênh Người Bán: nghiệm thu bước 5

Nhánh: `feat/r2-kenh-nguoi-ban`. Bản nghiệm thu là `c18ddd8d`: mọi số trong file này đo lại trên build `web/` của commit đó. Build chạy ở cổng 43310, nối vào gateway của stack audit (`127.0.0.1:48080`).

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
| L14 | Tạo mô tả AI lỗi nhưng bản nháp cũ vẫn bấm "Áp dụng" được | Lần 1 (tên hợp lệ): có bản nháp, 1 nút "Áp dụng vào mô tả". Lần 2 (tên có câu chèn lệnh) trả 400: 0 nút "Áp dụng", có thông báo lỗi. Có unit test. | Đạt. Câu lỗi còn chung chung: "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại." |
| L15 | Media 409 `SHOP_SUSPENDED` bị đổi thành 503 | BFF giữ 409, có câu riêng khi cửa hàng bị khóa. Có unit test. | Đạt ở unit test. Không đi trình duyệt vì phải khóa một shop trên stack dùng chung. |
| L-20 (phiên 6 chuyển) | Tài chính ghi "10 đơn hoàn tất", báo cáo ghi 56 | Bạch Đằng: "80 đơn hoàn tất" = COMPLETED trong DB. Mẫu 100 đơn không đủ thì không hiện tổng phí tính trên mẫu. Có test tái hiện ca 10/56. | Đạt |
| Mới: khoá prototype | (tìm ra khi rà bảo mật) `/seller/products?sort=constructor` hoặc `?sort=__proto__` làm trang lỗi render | Cả hai ra trang Sản phẩm bình thường; `sort_by` lạ không còn được chuyển lên gateway. Có unit test cho "constructor", "__proto__", "toString", "hasOwnProperty". | Đạt |

## 2. Cải tiến

| # | Tiêu chí | Đo được | Kết quả |
|---|---|---|---|
| C1 | 390 px: việc cần làm nằm trong 844 px đầu; bấm số thì ra danh sách đã lọc | Khối việc cần làm ở y=172 (390 px) và y=145 (1440 px). "Xem n đơn cần xử lý" dẫn tới `/seller/orders?status=CONFIRMED`. Hướng dẫn thiết lập thu thành 1 dòng. | Đạt |
| C2 | 390 px: đơn đầu tiên trong màn hình đầu, tab không cắt chữ; 1440 px bộ lọc mở sẵn | Mã đơn đầu tiên ở y=325 (390 px) và y=316 (1440 px); 0 tab bị cắt; 390 px bộ lọc đóng, 1440 px mở. | Đạt |
| C3 | Tổng các tab bằng tab Tất cả; đơn hủy chỉ ở tab Đã hủy | 82+2+1+80+0+698+64 = 927 = Tất cả. Tab Đã hủy khi tải xong chỉ có "Đã hủy". | Đạt. Ngay sau khi bấm tab, danh sách cũ còn hiện thoáng trong lúc tải: 1 lần ở 390 px, tab Đã hủy còn thấy đơn "Đã xác nhận", 3 giây sau thì đúng. Đây là lỗi hiển thị, không làm thao tác ghi nhắm sai đơn: nút trên mỗi dòng tác động đúng đơn đang hiện (mã và trạng thái hiện trên dòng), nút "Chuẩn bị n đơn" bị khoá trong lúc tải, còn trang Sản phẩm xoá lựa chọn khi đổi tab. Nên hiện skeleton khi đổi tab. |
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
| 1. Xử lý một đơn mới đến khi in vận đơn | 4 | 4 | 4 | "Xem n đơn cần xử lý" → "Tạo vận đơn" (trên dòng) → "Xác nhận tạo vận đơn" → "In vận đơn" (trên cùng dòng), mở "Phiếu vận đơn MOCK-5B1FD7D2A10D". Đơn `NM-20261212-9592F854` do phiên 3 đặt. Dòng vẫn ở tab sau 16 giây polling; đổi tab thì dòng mất. Số trên tab cập nhật ngay (Đã xác nhận 14, Đang chuẩn bị 4). |
| 1b. Chuẩn bị hàng loạt các đơn trên trang | 1 | 2 | 2 | Thêm hộp xác nhận theo Q2. |
| 2. Đăng sản phẩm 2 tuỳ chọn × 2 giá trị | 16 | 16–17 | 16 | 1 (mở form) + 14 trong form + 1 (đăng). Ô danh mục: mở, gõ, chọn = 2 click. |
| 3. Sửa tồn 1 SKU | 4 | 4 | không đo lại | Luồng này không đổi. |
| 4. Tạo mã giảm giá | 6 | 6 | không đo lại | Form tạo mã không đổi; chỉ thêm tab và ô tìm ở danh sách. |
| 5. Xử lý yêu cầu trả hàng | 3 (+2) | 3 (+2) | không đo lại | Chỉ đổi nhãn "Yêu cầu gửi hàng về". |

Lần đo giữa chừng (bản `2d68ea6d`) việc 1 mất 5 click: sau khi tạo vận đơn, đơn rời khỏi tab "Đã xác nhận", người bán phải chuyển tab mới in được. Lỗi này đã sửa ở `c18ddd8d`.

## 4. Review, bảo mật, `/admin`

**`code-review`.** Phát hiện "ô tìm có thể mất ký tự khi gõ" là suy đoán và **không tái hiện được**. Phép thử: gõ 8 ký tự, mỗi ký tự cách 350 ms (debounce là 250 ms), mạng trễ 700 ms qua CDP, ở Đơn hàng, Sản phẩm và Mã giảm giá. Cả bản trước khi sửa (`ea028e6b`) lẫn bản sửa đều giữ đủ chuỗi trong ô nhập và trên `?q`; router của Next 15 huỷ lần điều hướng cũ. Cách sửa (`history.replaceState` thay `router.replace`) vẫn được giữ vì có tác dụng đo được: trong lúc gõ, bản cũ gửi **8 request RSC** (trang động render lại ở server sau mỗi lần debounce, mỗi lần tải lại 100 đơn), bản sửa gửi **0**. Bảy điểm nhỏ khác đã sửa:
- toast hiện trước khi tải lại;
- `sales_channel` đọc theo URL;
- `?status=OTHER` về "Tất cả";
- banner trạng thái website hiện ở mọi trạng thái;
- bỏ tiền tố `ORDER_STATUS_`;
- `IndexTable` bắt buộc truyền `rows`;
- helper khuyến mãi chuyển vào `features`.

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

| Lệnh | Kết quả trên `c18ddd8d` |
|---|---|
| `npm run lint`, `format:check`, `check:data`, `build` | đạt |
| `npm run test:unit` | 1276/1276 |
| `make lint`, `make test` | exit 0 (chạy trên worktree lúc `ea028e6b`; từ đó tới `c18ddd8d` chỉ đổi `web/`, `tests/ui-flows` và tài liệu, hai lệnh này không quét các phần đó) |
| `make test-db`, `make e2e`, `make e2e-web` | snap-gate `knb5`: đang chờ khoá stack, xem mục 7 |

Có một lần `test:unit` lỗi ở `features/assistant/assistant.test.mjs:954`. Test này đo thời gian, giới hạn < 500 ms, đo được 891 ms, trong khi load average của máy là 164–211. Chạy riêng thì đạt (199 ms). Phiên 3 không sửa file này.

## 6. Chưa đạt và việc chuyển đi

- **L8:** backend đã có ở `c70531dc` (phiên 6, chưa merge). Sau khi gộp hai nhánh, cần đi lại trình duyệt để kiểm badge Tin nhắn bằng số hội thoại ở bộ lọc "Chưa đọc".
- **L4b:** tên thật của khung Flash Sale đã kết thúc cần API lấy khung giờ theo ID (phiên 6).
- **C5:** không có sắp xếp "Tồn thấp nhất", vì API không hỗ trợ.
- **Chuông thông báo:** chưa có badge.
- **L14:** câu lỗi còn chung chung. Assistant chưa kiểm từ cấm của quản trị: AI gợi ý được cả chữ "hàng nhái". Phiên 2 nhận F7, cần D11 của phiên 6 merge trước.
- **C3:** danh sách cũ hiện thoáng khi đổi tab trong lúc tải.
- **Dữ liệu e2e lẫn vào shop:** 11 khung Flash Sale "0 SKU" của e2e hiện trên dải khung giờ của shop Sài Gòn (L11, phiên 6).
- **Sự cố khi đo:** script đo việc 1 bấm "Chuẩn bị hàng" vào đơn `NM-20261212-2E06B9EF` do e2e-web trong gate của phiên 5 tạo. Phiên 5 xác nhận không cần trả về trạng thái cũ. Sau sự cố, phiên 3 chỉ thao tác trên đơn tự đặt.

## 7. Kết quả snap-gate

(điền sau khi chạy)
