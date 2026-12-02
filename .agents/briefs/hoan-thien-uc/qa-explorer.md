# QA explorer — rà từng luồng bằng trình duyệt thật, tìm lỗi vặt (đợt 4, 02/12 chiều)

Đọc trước: `AGENTS.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md`, `docs/spec.md` (use case của vai trò bạn), `web/FEATURE_MATRIX.md`.
Chủ dự án yêu cầu: "đảm bảo từng luồng không có lỗi vặt gì". Bạn là người kiểm thử khó tính: đi hết từng luồng như người dùng thật, ở cả
390 px (điện thoại) và 1440 px, và ghi lại MỌI chỗ sai dù nhỏ. **Bạn KHÔNG sửa code** (manager xác minh rồi giao swarm khác sửa).

## Môi trường (stack dev chạy trên Mac, cổng đã tunnel về máy này)
- Host gốc: `http://nexusmart.localhost:43000` (giới thiệu nền tảng, /shops, đăng nhập, `/seller/*`, `/admin/*`).
- Site cửa hàng: `http://<subdomain>.nexusmart.localhost:43000` — lấy danh sách từ trang `/shops` (14 shop mẫu, vd `gom-men-lam`, `bep-nho-tien-ich`,
  `tra-ca-phe-cao-nguyen`, `linh-kien-so-pho-hue`, `nha-co-be`…).
- Mailpit (lấy OTP/email): `http://127.0.0.1:48025` (API `GET /api/v1/messages`, `GET /api/v1/message/<id>`).
- Tài khoản dev: admin `admin@nexusmart.local` / `AdminDevPassword123!`; người mua `b01@nexusmart.local` … `b20@nexusmart.local` / `BuyerDemo123!`
  (đã xác minh SĐT, có địa chỉ); `buyer@nexusmart.local` / `BuyerDemo123!`; người bán `seller@nexusmart.local` / `SellerDemo123!` và chủ các shop
  mẫu `<email_local>@shop-mau.nexusmart.invalid` / `SellerDemo123!` (email_local trong `tools/seed/data/shops/*.json` → `seller.email_local`,
  vd `gom-men-lam@shop-mau.nexusmart.invalid`). Phiên đăng nhập tách theo từng site cửa hàng và host gốc: đăng nhập lại ở mỗi site là đúng thiết kế.
  Muốn tài khoản mới thì tự đăng ký (email `qa-<ngẫu nhiên>@example.com`, OTP lấy từ Mailpit).
- Playwright: dùng bản có sẵn như `.runs/kiem-tra/crawl.mjs` (import từ `/home/tai/.npm/_npx/9833c18b2d85bc59/node_modules/playwright/index.mjs`,
  `chromium.launch({ channel: "chrome" })`). Đọc `.runs/kiem-tra/crawl.mjs` và `tests/ui-flows/lib.mjs`, `tests/ui-flows/journey.mjs` để dùng lại
  cách đăng nhập/chờ/chụp; KHÔNG sửa các file đó.
- Giới hạn tần suất: gateway 180 lượt/phút/người dùng. Mỗi luồng dùng tài khoản người mua riêng (bạn được giao dải tài khoản bên dưới), chờ giữa
  các thao tác, gặp màn "thao tác quá nhanh"/429 thì chờ 60 s rồi làm lại và KHÔNG tính là lỗi (trừ khi xuất hiện khi thao tác bình thường chậm rãi).

## Luật
- Chỉ ghi file trong thư mục của bạn: `.runs/hoan-thien-uc/qa/<tên swarm>/` (script, ảnh, log, báo cáo). Không sửa file nào khác của repo.
- Không chạy `make`/`nm-mac`/`docker`, không rebuild, không seed. Được tạo dữ liệu qua UI/API như người dùng thật (đơn, giỏ, đánh giá, chat,
  SP mới, voucher…) — đây là stack dev.
- Mỗi lệnh chạy xong trong ~2 phút: chia script theo luồng (`node <script> <luồng>`), không chạy một script dài cả giờ.
- Tự XEM ảnh chụp của mình (công cụ xem ảnh) để bắt lỗi hiển thị — đừng chỉ dựa vào console.

## Cái gì là lỗi (ghi hết)
- Chức năng: nút không làm gì, thao tác báo thành công mà dữ liệu không đổi (tải lại kiểm), số tiền/tồn/đếm sai hoặc lệch giữa các màn, trạng thái
  không cập nhật khi chưa tải lại, điều hướng sai/404/500, form nhận dữ liệu sai hoặc chặn dữ liệu đúng, mất dữ liệu đang nhập, double submit.
- Hiển thị: tràn ngang ở 390 px, chữ bị cắt/chồng, ảnh vỡ, layout nhảy, nút quá nhỏ (<40 px) trên điện thoại, trạng thái rỗng/đang tải/lỗi thiếu
  hoặc xấu, focus/ARIA rõ ràng hỏng (dialog không đóng bằng Esc, không bấm được bằng bàn phím).
- Chữ: tiếng Anh sót, mã kỹ thuật lộ (`SKU_INACTIVE`, `FAILED_PRECONDITION`, UUID thô, `undefined`, `NaN`, `null ₫`, `[object Object]`), sai
  thuật ngữ so với glossary, lỗi chính tả, câu cụt, định dạng tiền/ngày/SĐT sai.
- Console error / pageerror, request 4xx/5xx không chủ ý (401 khi chưa đăng nhập ở trang công khai là chủ ý thì thôi), request lặp vô ích.
- Bảo mật nhìn thấy được: xem/sửa được dữ liệu người khác (đổi id trên URL), trang cần đăng nhập mở được khi chưa đăng nhập.

## Đợt 4 — luồng tiền và vòng đời đơn (ít được đi nhất), cộng soát lại luồng vừa sửa
Mỗi luồng đi TRỌN từ đầu đến cuối qua nhiều vai trò (mở 2 trình duyệt/2 context: người mua ở site, người bán/quản trị ở host gốc) và đối chiếu số
liệu giữa các màn (giỏ ↔ checkout ↔ đơn ↔ email ↔ thông báo ↔ màn người bán ↔ đối soát/sổ cái quản trị).
- Đặt hàng: COD, VietQR (màn QR, hết hạn, đổi phương thức), mã giảm giá cửa hàng + mã sàn (điều kiện đơn tối thiểu, hết lượt), phí vận chuyển,
  Flash Sale (suất, giá, không cho COD nếu luật cấm), huỷ đơn khi chờ thanh toán / đã xác nhận, đơn từ 2 shop không trộn (mỗi site một giỏ).
- Vòng đời phía người bán: xác nhận → chuẩn bị → tạo vận đơn → giao → hoàn tất; số liệu "Tổng quan", "Đơn hàng", "Tài chính" (số dư, đối soát COD,
  yêu cầu rút tiền) khớp nhau; thông báo + email mỗi bước cho người mua (mã đơn `NM-…`, không UUID, không tiếng Anh).
- Trả hàng/hoàn tiền: người mua gửi yêu cầu (lý do, ảnh bằng URL) → người bán chấp nhận/từ chối (lý do gõ không dấu cũng phải hiện cho khách) →
  khiếu nại lên quản trị → quyết định; số tiền hoàn, trạng thái ở cả 3 vai trò, sổ cái.
- Đánh giá sau khi nhận hàng (1 lần/đơn-SP, hiện trên PDP và ở người bán), tra cứu đơn công khai `/track-order` (che thông tin).
- Người bán: tạo/sửa SP nhiều biến thể (giá, tồn, ảnh URL), ẩn/hiện, chương trình giảm giá, voucher, Flash Sale đăng ký → quản trị duyệt → hiện ở
  site; Thiết kế website (đổi mẫu, khối, xem trước, xuất bản) không vỡ ở 390.
- Quản trị: duyệt shop, khoá/mở người dùng, vai trò nội bộ, phê duyệt hoàn tiền 2 người, rút tiền người bán, báo cáo.
- Soát lại luồng vừa sửa (02/12 trưa): trợ lý thêm giỏ khi kẹp tồn (xin nhiều hơn tồn), nhập mã SKU không có chữ "SKU", "Gặp nhân viên" bấm/gõ nhiều
  lần (không tạo ticket/tin trùng trong 10 phút), chat người bán tab "Chưa trả lời" khi shop bật trả lời tự động, chuông thông báo liên cửa hàng,
  thẻ Flash Sale ↔ PDP `?sku=` (giá "từ", suất ≤ tồn), modal tìm kiếm 390.

## Đợt 5 (02/12 chiều) — người bán/quản trị sâu + soát lại bản sửa qa-order4
- `qa-ops4`: người bán tạo/sửa SP nhiều biến thể (giá, tồn, ảnh URL, ẩn/hiện, nhập CSV), chương trình giảm giá + voucher cửa hàng (sửa khi đã dùng), Flash Sale đăng ký →
  quản trị duyệt (tên SP/biến thể hiện đúng) → hiện ở site; Thiết kế website (đổi mẫu, khối, xem trước, xuất bản, tên miền) ở 390/1440; Tài chính (số dư, đối soát COD,
  rút tiền → quản trị duyệt → thông báo); quản trị: duyệt shop, khoá/mở người dùng, vai trò nội bộ, phê duyệt hoàn tiền 2 người, nhật ký, cài đặt thanh toán/vận chuyển.
- `qa-recheck5`: soát lại bản sửa hôm nay qua đủ vai trò —
  hoàn tiền VietQR chờ chuyển khoản phải hiện "Chờ chuyển khoản hoàn tiền"/"Đang hoàn tiền" (KHÔNG "Đã hoàn tiền", không email "Đã hoàn tiền") tới khi quản trị "Tất toán",
  sau đó mới "Đã hoàn tiền" + 1 thông báo; "Hoàn tiền ngay" (không cần gửi trả) không có chữ "hoàn về kho"/"cửa hàng đã nhận hàng", tiến độ 3 bước; huỷ đơn chờ thanh toán
  KHÔNG có "Thanh toán thất bại"; đơn website cửa hàng hoàn tất KHÔNG nhắc Xu; thông báo vận chuyển mỗi mốc 1 lần, có mã NM-, không lặp câu; thông báo cùng giây đúng thứ tự;
  nhật ký giao thất bại không lộ "[failed]"; `/track-order` không lặp mốc; hộp trả hàng 390 không tràn; đổi phương thức thanh toán (đơn Flash Sale không cho COD);
  `/seller` thẻ "Tổng giá trị đơn hàng" ghi số đơn hợp lệ; `/admin/disputes` 390 không cắt mã đơn; tên shop thay UUID ở quản trị; trợ lý: câu hỏi ("giá mã SKU X bao nhiêu",
  "thêm SKU X được không") KHÔNG thêm giỏ, "mã SALE50"/mã vận đơn KHÔNG thành SKU, "mua GML-AT02-B4" sau khi trợ lý liệt kê thì thêm đúng.

## Đợt 6 (02/12 tối, bản 5f465e8d = prod) — người mua ít được đi + giao diện 8 mẫu + soát lại bản sửa run12/qa-ops4
- `qa-buyer6` (người mua, 390 trước rồi 1440): tài khoản (sổ địa chỉ thêm/sửa/xoá/mặc định, đổi mật khẩu, cài đặt thông báo, OTP SĐT), tìm kiếm (gợi ý, lịch sử
  theo TỪNG cửa hàng — lịch sử shop A không hiện ở shop B, xoá lịch sử), lọc/sắp xếp danh mục, trang mã giảm giá (lưu mã → dùng ở checkout), đánh giá sau nhận hàng,
  chat với người bán (gửi SP/đơn), trợ lý (câu hỏi không dấu "?" như "Làm sao thêm SKU X vào giỏ", "Cho hỏi …" KHÔNG thêm giỏ), giỏ nhiều SKU + đổi số lượng vượt tồn,
  `/track-order`. Soát lại run12: danh sách `/orders` — đơn COD đã trả hàng chờ hoàn tiền và đơn VietQR đã thanh toán rồi huỷ phải hiện "Đang hoàn tiền" (không "Đã thu hộ COD"/"Đã thanh toán"),
  tải lại chi tiết đơn hoàn tiền không cần gửi trả vẫn không nói "cửa hàng đã nhận lại hàng"; soát lại qa-ops4: người bán ẩn SP ⇒ site hết hiện NGAY (≤ vài giây, không đợi 30s),
  PDP SP ngừng kinh doanh không gợi ý lại chính nó, nút "Mua ưu đãi (…)" Flash Sale 390 không tràn (cần quản trị mở khung + người bán đăng ký + duyệt nếu chưa có khung đang mở).
- `qa-site6` (giao diện, KHÔNG đặt hàng): 8 mẫu site (gồm 2 mẫu nền tối `sport-active`, `luxury-maison`) ở 390/768/1440 — trang chủ, danh sách SP, PDP, giỏ, checkout (tới bước
  chọn thanh toán, không bấm đặt), đăng nhập, tài khoản, đơn hàng, tìm kiếm modal, menu mobile, chuông thông báo, trợ lý/chat dock: chữ đọc được trên nền tối (tương phản),
  không tràn ngang, đúng 1 h1, nút icon có nhãn, vùng chạm ≥ 40px, overlay (Sheet/Dialog/Popover) đúng tông nền tối, không chữ tiếng Anh/UUID, font đúng mẫu.
  Người bán: đổi mẫu ở `/seller/site` + xem trước + xuất bản ⇒ site đổi ngay. Dùng shop RIÊNG (không dùng shop của qa-buyer6).

## Đã biết / ngoài phạm vi — KHÔNG báo
- Người mua chưa tải ảnh lên được (chỉ dán URL) ở avatar/đổi trả/đánh giá/chat. (Nút "Xem chi tiết" thông báo shop tên miền riêng đã sửa 513b1a83.) Thông báo cũ tạo trước 12:30 hôm nay có link `https://…:43000` (lỗi cấu hình dev đã sửa) — chỉ xét thông báo mới.
- Lọc "lý do" ở nhật ký và tìm ở hàng đợi đối soát chỉ lọc trong trang (có nhãn).
- Tính năng đặc tả ghi THIẾU hẳn (yêu thích SP backend, theo dõi shop, báo cáo vi phạm, xoá tài khoản, Google login, tìm bằng ảnh, biên nhận PDF,
  nhân viên shop, trả lời đánh giá, điểm phạt shop, hàng đợi CSKH, banner trang chủ sàn) — không báo là lỗi.

## Báo cáo
Ghi dần (đừng đợi cuối) vào `.runs/hoan-thien-uc/qa/<tên swarm>/findings.jsonl`, mỗi dòng một lỗi:
`{"id":"<swarm>-NN","flow":"...","role":"...","viewport":"390|1440|both","severity":"cao|vừa|thấp","title":"...","steps":["..."],
"expected":"...","actual":"...","evidence":["shots/xx.png","console: ...","GET /api/... 500"],"suspect":"web/src/...:dòng (nếu đoán được)"}`
- severity: cao = sai tiền/dữ liệu/bảo mật hoặc chặn hoàn tất luồng; vừa = luồng hoàn tất được nhưng sai rõ; thấp = lỗi vặt hiển thị/chữ.
- Tái hiện mỗi lỗi ít nhất 2 lần trước khi ghi (lỗi chập chờn thì ghi rõ tỉ lệ). Có thể đoán file nguồn bằng `rg` trong `web/src`, `services/`.
- Cuối phiên: `report.md` cùng thư mục — bảng luồng đã đi (đạt/có lỗi, khổ màn), số lỗi theo mức, luồng CHƯA đi được và vì sao.
- Câu trả lời cuối của bạn: tóm tắt bảng luồng + danh sách lỗi (id, mức, tiêu đề) — manager đọc từ đó.
