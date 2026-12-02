# QA explorer — rà từng luồng bằng trình duyệt thật, tìm lỗi vặt (đợt 3, 02/12)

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
  mẫu `<email_local>@nexusmart.local` / `SellerDemo123!` (email_local trong `tools/seed/data/shops/*.json` → `seller.email_local`).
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

## Đợt 3 (sau khi sửa ~60 mục) — luồng MỚI phải đi kỹ
Người mua (site): chọn/bỏ chọn từng món + chọn tất cả trong giỏ → thanh toán chỉ món đã chọn; bỏ chọn hết → Thanh toán khoá, mở thẳng `/checkout`
thì báo + nút về giỏ; chuông thông báo ở header (số chưa đọc, lọc nhóm, đánh dấu đã đọc/đọc tất cả, mở link); trang chủ site: khối Flash Sale (chỉ khi
có) + "Gợi ý hôm nay"; cây danh mục (danh mục cha gồm SP danh mục con, ở trang danh mục, tìm kiếm, khối trên PDP/giỏ); lưu mã trên PDP rồi thấy trong
`/account?tab=vouchers` mục "Ví mã đã lưu"; lịch sử tìm kiếm; đổi mật khẩu (tab Hồ sơ → bị đăng xuất → banner trên trang đăng nhập → email
"Mật khẩu … đã được thay đổi" trong Mailpit); ảnh đại diện bằng URL; trợ lý AI: hỏi SP, thêm giỏ + xác nhận bằng nút và bằng chữ ngắn ("có", "ok"),
câu hỏi bắt đầu bằng "Có…?" KHÔNG được tự xác nhận, tra đơn bằng mã `NM-…`, nút Hữu ích/Chưa đúng, "Gặp nhân viên" (mã yêu cầu `#HT-…`), link chính sách.
Người bán: `/seller/profile` đổi kho lấy hàng (địa chỉ thiếu phường/xã bị mờ, xác nhận, ghi chú), hộp chat tab "Chưa trả lời" + huy hiệu chưa đọc,
lịch sử tồn kho + lỗi nhập CSV theo dòng/cột, sinh mô tả AI khi thiếu thông tin.
Quản trị: `/admin` biểu đồ chọn chỉ số + bảng ngày (dính tiêu đề khi cuộn), flash sale/voucher sàn (tạo/sửa mã đã dùng chỉ đổi tên/quota PHẢI lưu được,
mã FIXED, tự làm mới 30 s), đối soát (cột thời gian, xuất CSV mở bằng Excel), nhật ký (lọc hành động/vai trò qua URL), từ khoá cấm nhóm "Vi phạm chung",
khiếu nại (danh sách SP trong đơn).

## Đã biết / ngoài phạm vi — KHÔNG báo
- Ảnh đại diện chưa gỡ được (đang hiện chú thích, backend đang thêm cờ xoá); người mua chưa tải ảnh lên được (chỉ dán URL) ở avatar/đổi trả/đánh giá/chat.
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
