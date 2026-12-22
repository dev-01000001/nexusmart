# Brief: sổ luật nghiệp vụ NexusMart cho test_agent (17/12/2026)

test_agent (bộ thử: agy soạn kịch bản rồi chạy trên trình duyệt thật) vừa thêm hệ `nexusmart`, chạy trên prod `https://nexusmartai.store`.
Kịch bản chỉ được duyệt khi mục «Nguồn» có ít nhất một dòng NGHIỆP VỤ, tức là trích nguyên văn một luật trong sổ luật của hệ.
Hệ nexusmart chưa có sổ luật. Việc của em: viết sổ luật `so-luat/nexusmart.md`.

Em CHỈ đọc repo và viết một tệp. KHÔNG sửa mã, KHÔNG chạy stack, KHÔNG mở trình duyệt, KHÔNG gọi prod.

## Ra
Tệp duy nhất: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/so-luat-nexusmart.md`.

## Nội dung
- Luật hành vi nghiệp vụ mà người dùng THẤY được trên trình duyệt: ai làm được gì, ở màn nào, điều kiện, giới hạn số, trạng thái chuyển ra sao,
  hệ thống chặn gì và báo chữ gì. Ví dụ dạng luật: đơn ở trạng thái nào thì người mua còn hủy được; một đơn áp mấy mã giảm giá; Flash Sale giới hạn
  mỗi người mua bao nhiêu; người bán chỉ thấy đơn của cửa hàng mình; vai nào thấy mục menu nào ở `/admin`; trả hàng trong bao nhiêu ngày;
  sản phẩm mới tạo ở trạng thái nào trước khi kiểm duyệt; COD bị chặn khi nào.
- Phủ 47 chức năng ở mục «Chức năng» của bản khai hệ (danh sách dưới). Nhóm luật theo H2 khớp các nhóm: Trang nền tảng; Website cửa hàng (xem, tìm,
  giỏ, thanh toán, đơn, tra cứu, tài khoản, hỗ trợ); Kênh Người Bán (từng màn); Trang quản trị (từng màn, theo vai). 120–200 luật, mỗi chức năng ≥ 2.
- Thêm H2 «Người dùng trả lời»: quyết định nghiệp vụ của chủ dự án ghi trong `.claude/memory/*.md` (ví dụ `ship08-platform-absorbs-fee.md`)
  và trong `docs/spec.md`, chỉ những gì thấy được trên giao diện.

## Luật viết (bắt buộc)
- Mỗi luật một gạch đầu dòng, một hai câu, tiếng Việt thường, đúng thuật ngữ `.agents/briefs/thuat-ngu-chuan/glossary.md`.
  Chữ trên giao diện để trong «», NGUYÊN VĂN như trong `web/src` (i18n hoặc JSX). Số liệu lấy từ mã/cấu hình, không ước.
- Cuối mỗi luật: `(nguồn: \`<đường dẫn từ gốc repo>\`[, \`<đường dẫn>\`]; kiểm lần cuối: 2026-12-17)`. Ví dụ `web/src/app/(site)/s/[host]/cart/page.tsx`,
  `services/order/internal/statemachine/statemachine.go`, `pkg/common/auth/capabilities.json`, `docs/spec.md`.
- MỌI luật em phải tự kiểm trên mã ở HEAD hiện tại (32ca5883): đọc đúng chỗ thực thi (backend chặn + web hiển thị). Đặc tả nói một đằng mà mã làm
  một nẻo thì ghi theo MÃ và thêm luật đó vào mục cuối «Lệch đặc tả» (một dòng: đặc tả nói gì, mã làm gì, `tệp:dòng`).
- Giá trị đọc từ biến môi trường: ghi tên biến + mặc định trong mã, và nói rõ «mặc định» (prod có thể đặt khác).
- Không luật chung chung về UI (sổ `_chung.md` đã lo), không luật về hạ tầng người dùng không thấy (NATS, outbox…), không bịa.
- Không viết tài khoản, mật khẩu, email thật hay dữ liệu cá nhân.
- Không dùng ký tự « · ».

## Mẫu (sổ cms, khác hệ, chỉ xem dạng)
```
# Sổ luật: cms

## Người dùng trả lời

- Trong hộp thoại chuyên mục, hệ thống bắt buộc nhập «Chuyên mục» và «Thứ tự» từ 1 đến 99, nếu sai thì chặn lưu kèm lỗi dưới ô. (nguồn: so-luat/cms.md, kich-ban/cms/…md; kiểm lần cuối: 2026-11-28)
- Mọi vai đăng nhập đều mở được `/folder` để tải và sửa ảnh của mình. Mục «Đưa vào thùng rác» chỉ hiện với người sở hữu ảnh và quản trị viên. (nguồn: …; kiểm lần cuối: 2026-11-28)
```
Tệp của em bắt đầu bằng `# Sổ luật: nexusmart`, rồi một đoạn 2 dòng nói sổ này đối chiếu mã ở commit 32ca5883.

## 47 chức năng (theo bản khai hệ)
Trang nền tảng (/ , /shops, /about, /help); Tài khoản nền tảng (/register, /login, /forgot-password); Website cửa hàng: Xem và tìm sản phẩm, Danh mục (/products),
Chi tiết sản phẩm, Tìm kiếm (/search, có dấu/không dấu), Bộ sưu tập (/collections), Ưu đãi (/flash-sale, /vouchers), Giỏ hàng (/cart), Thanh toán (/checkout: địa chỉ,
đơn vị vận chuyển, COD/VietQR/ZaloPay), Đơn hàng của người mua (/orders: theo dõi, hủy, xác nhận nhận hàng, trả hàng, đánh giá), Tra cứu đơn (/track-order),
Tài khoản người mua (/account: hồ sơ, sổ địa chỉ, mã đã lưu, yêu thích), Hỗ trợ (Trợ lý AI + nhắn tin cửa hàng), Trang thông tin (/about, /policies, /pages);
Kênh Người Bán: Tổng quan, Xử lý đơn (/seller/orders), Trả hàng (/seller/returns), Sản phẩm (/seller/products, CSV), Thêm/sửa sản phẩm, Bộ sưu tập, Khuyến mãi
(/seller/promotions: mã, chương trình, Flash Sale), Tài chính (/seller/finance: số dư, sổ cái, ngân hàng, rút), Khách hàng, Tin nhắn, Đánh giá, Thiết kế website,
Trang nội dung, Tên miền riêng, Cấu hình Trợ lý AI, Cài đặt cửa hàng; Trang quản trị: Tổng quan, Duyệt cửa hàng (/admin/shops), Kiểm duyệt sản phẩm + từ khoá
cấm, Khiếu nại (/admin/disputes), Hỗ trợ CSKH (/admin/support), Chính sách Trợ lý AI (/admin/policies), Quản lý website (/admin/sites), Flash Sale
(/admin/flash-sale), Đối soát và sổ cái (/admin/reconciliation), Cài đặt nền tảng (/admin/settings, phê duyệt 2 người), Nhật ký hoạt động (/admin/audit-log).

## Đọc trước
`docs/spec.md`, `docs/contracts.md` (máy trạng thái đơn, kênh bán, REST), `web/FEATURE_MATRIX.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md`,
`pkg/common/auth/capabilities.json`, `.claude/memory/MEMORY.md`. Tìm mã bằng skill `codebase-memory` hoặc `rg`.

## Báo cuối (≤ 15 dòng)
Số luật theo nhóm, số chức năng còn < 2 luật (kèm lý do), số mục «Lệch đặc tả», chỗ chưa chắc.
