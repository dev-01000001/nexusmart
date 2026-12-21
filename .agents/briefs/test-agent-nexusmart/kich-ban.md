# Brief: viết kịch bản test_agent cho NexusMart (17/12/2026)

test_agent là bộ thử: agy đọc kịch bản Markdown rồi tự làm theo trên trình duyệt thật, một bộ chấm đối chiếu «Phải đúng» với ảnh chụp từng bước.
Hệ `nexusmart` vừa được thêm, chạy thẳng trên prod `https://nexusmartai.store`. Em viết kịch bản cho CỤM chức năng được giao (cuối tệp).
Em CHỈ đọc repo (worktree = commit 32ca5883) và viết tệp vào thư mục ra. KHÔNG sửa mã, KHÔNG chạy stack, KHÔNG gọi prod, KHÔNG commit.

## Đọc trước (bắt buộc)
- Bản khai hệ: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/he-thong-nexusmart.md`. Mục «Chạy thử trên prod»
  là LUẬT CỨNG: ca ghi dữ liệu chỉ ở «Cửa hàng Thử nghiệm» `https://thu-nghiem.nexusmartai.store`, chỉ COD, AI hạn chế, admin chỉ sửa đối tượng thử…
- Sổ luật nghiệp vụ: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/so-luat-nexusmart.md`.
- Sổ luật chung UI: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/mau/so-luat__chung.md`.
- Mẫu kịch bản đã duyệt (hệ khác, chỉ xem dạng): `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/mau/cms__*.md`.

## Dạng tệp (giống hệt mẫu)
```
---
he-thong: nexusmart
moi-truong: prod
trang-thai: nhap
nhom: <tên nhóm, câu tiếng Việt>
nhanh: <tên nhánh, câu ngắn>
chuc-nang: <đúng tên ở mục «Chức năng» của bản khai, nhiều tên cách nhau «, »>
---
# <tiêu đề: một câu nói kịch bản kiểm gì>

## <Vai> (mỗi lần đổi vai một H2; «Khách» = không đăng nhập)
1. Đăng nhập bằng vai «Người bán».
2. Mở https://nexusmartai.store/seller. Chờ tiêu đề «…» hiện ra trong vòng 15 giây.
…
## Phải đúng
- Ngay sau bước N, …  (mỗi điều kiện nói rõ bước, thấy được trên màn hình)
## Nguồn
- [đk 1] `so-luat/nexusmart.md`: "<một luật trích NGUYÊN VĂN, kể cả phần (nguồn: …)>"   ← cách viết y hệt mẫu cms với `so-luat/_chung.md`
- [đk 1] `web/src/…/page.tsx`: "<câu trích NGUYÊN VĂN một dòng mã>"
- [đk 2] `so-luat/_chung.md`: "<luật UI trích nguyên văn>"
- Chưa kiểm: <phần mới đối chiếu mã, chưa chạy thử trên prod>.
```
- Tên tệp: `<slug nhóm>--<slug nhánh>.md`, chữ thường không dấu, nối «-»; slug nhóm ≤ 48 ký tự, slug nhánh ≤ 40, cắt ở ranh giới từ. Các nhánh cùng nhóm
  dùng chung slug nhóm và chung dòng `nhom:`.
- Vai đăng nhập ĐÚNG tên hồ sơ: «Người bán», «Người mua», «Người mua 2», «Quản trị viên», «Kiểm duyệt viên», «Chăm sóc khách hàng», «Kế toán», «Vận hành».
  Người bán và vai quản trị đăng nhập ở `https://nexusmartai.store/login`; người mua ở `https://thu-nghiem.nexusmartai.store/login`.
- Mỗi bước một hành động thấy được: mở địa chỉ đầy đủ, bấm «nhãn», nhập «giá trị» vào ô «nhãn», chọn, chờ «chữ» hiện ra trong vòng N giây.
  Có nhánh tuỳ trạng thái thì viết «Nếu … thì …» trong bước (xem mẫu). ≤ 25 bước mỗi tệp. Không mô tả cách dùng mã/selector.
- Mọi chữ trong «» là chữ NGUYÊN VĂN người dùng thấy, lấy từ `web/src` (JSX, i18n). Không đoán nhãn: không tìm thấy trong mã thì không dùng.
- Dữ liệu kịch bản tự tạo mang `<mã riêng>` (bộ chạy thay bằng mã ngẫu nhiên) và được dọn ở bước cuối nếu giao diện có nút xoá.
- Sản phẩm của Cửa hàng Thử nghiệm: 6 sản phẩm, tên đều chứa «thử nghiệm», 2 sản phẩm có chọn màu + cỡ, tồn 500. Không ghi tên cố định: viết
  «bấm sản phẩm đầu tiên trong lưới», «sản phẩm có ô chọn màu», hoặc tìm «thử nghiệm».
- Ca chỉ xem trên cửa hàng mẫu: dùng `https://bachdang-cotton.nexusmartai.store` (hoặc host khác trong bản khai), chỉ xem.
- Mỗi kịch bản ≥ 1 dòng Nguồn trích `so-luat/nexusmart.md` (dòng nghiệp vụ; thiếu thì test_agent không cho duyệt). Mỗi điều kiện ≥ 1 dòng Nguồn.
  Đường dẫn mã viết từ GỐC REPO (`web/src/…`, `services/…`, `pkg/…`), trích một dòng có thật nguyên văn (test_agent tự soát, lệch là hỏng).
- Mỗi chức năng trong cụm: 2–4 kịch bản: luồng chính đi hết, nhập sai/bỏ trống bị chặn, phân quyền (vai không được làm thấy gì), và
  trạng thái rỗng/biên nếu có. Tổng cụm khoảng 25–40 tệp.
- Không được làm trên prod (bản khai): đăng ký tài khoản mới, bấm «Quên mật khẩu» rồi gửi, đổi mật khẩu/email/số điện thoại hồ sơ thử, VietQR/ZaloPay,
  sửa Cài đặt nền tảng, chạy đối soát/nhập CSV/duyệt chi trả, sửa Chính sách Trợ lý AI, thao tác ghi trên cửa hàng mẫu. Muốn kiểm form đăng ký /
  quên mật khẩu thì chỉ kiểm lỗi nhập (bỏ trống, sai định dạng) KHÔNG gửi được.
- AI tốn tiền: hỏi Trợ lý AI chỉ trong «Hỗ trợ trên website» và «Cấu hình Trợ lý AI», ≤ 2 câu mỗi kịch bản. «Nhờ AI gợi ý mô tả», tóm tắt đánh giá,
  báo cáo AI: ≤ 1 lần mỗi kịch bản, chỉ trong kịch bản của chính chức năng đó.
- Luồng cần bên ngoài không làm được trên trình duyệt (ví dụ đơn vị vận chuyển cập nhật «Đã giao» qua webhook): đọc mã xem prod có cách nào trên giao diện
  không. Không có thì KHÔNG viết kịch bản giả; ghi vào báo cáo «không kiểm được trên prod» kèm lý do `tệp:dòng`.
- Không dùng ký tự « · ». Không bịa. Không ghi email, mật khẩu.

## Ra
- Tệp kịch bản: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/kich-ban/nexusmart/<tên>.md`.
- Báo cáo: `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/kich-ban/bao-cao-<cụm>.md`: bảng tệp → chức năng → kiểm gì;
  mục «Không kiểm được trên prod»; mục «Luật thiếu trong sổ» (luật nghiệp vụ em cần mà sổ chưa có, kèm `tệp:dòng`, để manager bổ sung sổ).
- Tự soát trước khi báo xong: chạy `python3 /Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/cong-cu/soat_kb.py <thư mục kịch bản> <gốc repo>`
  (nếu có) hoặc tự grep từng câu trích trong tệp nguồn. 0 lệch mới báo xong.
- Trả lời cuối ≤ 15 dòng: số tệp, chức năng nào chưa đủ 2 kịch bản và lý do, chỗ chưa chắc.

## Cụm (mỗi agy một cụm, không viết tệp của cụm khác)
- A khách: Trang nền tảng; Trang chủ nền tảng; Danh sách cửa hàng; Tài khoản nền tảng (chỉ đăng nhập/đăng xuất/sai mật khẩu/chuyển `/login?next=`, form
  đăng ký và quên mật khẩu chỉ kiểm lỗi nhập); Website cửa hàng; Xem và tìm sản phẩm; Danh mục sản phẩm; Chi tiết sản phẩm; Tìm kiếm sản phẩm;
  Bộ sưu tập trên website; Ưu đãi trên website (chỉ xem, lưu mã chỉ ở Cửa hàng Thử nghiệm); Trang thông tin cửa hàng; Tra cứu đơn hàng (đơn của
  Cửa hàng Thử nghiệm; tra sai mã/sai số điện thoại bị từ chối). URL tiếng Việt cũ 308.
- B người mua: Giỏ hàng; Thanh toán (COD); Đơn hàng của người mua; Tài khoản người mua; Hỗ trợ trên website (Trợ lý AI ≤ 2 câu, nhắn tin cửa hàng và
  «Người bán» trả lời ở /seller/chat). Có kịch bản liên vai: «Người mua» đặt COD → «Người bán» «Chuẩn bị hàng»/«Tạo vận đơn» → «Người mua» xem trạng thái;
  hủy đơn khi còn được hủy; «Người mua 2» không thấy đơn của «Người mua».
- C người bán: Kênh Người Bán; Tổng quan cửa hàng; Xử lý đơn hàng; Trả hàng và hoàn tiền; Quản lý sản phẩm (CSV: chỉ kiểm tệp sai bị chặn nếu không có tệp
  mẫu đính kèm được); Thêm và sửa sản phẩm; Quản lý bộ sưu tập; Khuyến mãi; Tài chính (không tạo lệnh rút thật nếu nó chuyển tiền thật: đọc mã);
  Khách hàng; Tin nhắn; Đánh giá; Thiết kế website (sửa rồi trả lại như cũ, không làm hỏng website thử); Trang nội dung; Tên miền riêng (chỉ thêm tên miền
  `<mã riêng>.invalid` rồi xoá); Cấu hình Trợ lý AI; Cài đặt cửa hàng (sửa rồi trả lại). Người bán chỉ thấy dữ liệu cửa hàng mình.
- D quản trị: Trang quản trị; Tổng quan nền tảng; Duyệt cửa hàng; Kiểm duyệt sản phẩm (sản phẩm `<mã riêng>` do «Người bán» vừa tạo; từ khoá cấm `<mã riêng>`
  thêm rồi xoá); Khiếu nại; Hỗ trợ CSKH; Chính sách Trợ lý AI (chỉ xem); Quản lý website cửa hàng (khoá/mở khoá CHỈ website thử, mở lại ở cuối); Quản lý
  Flash Sale (khung giờ `<mã riêng>` ở tương lai, chỉ sản phẩm thử, xoá ở cuối nếu được); Đối soát và sổ cái (chỉ xem, lọc); Cài đặt nền tảng (chỉ xem);
  Nhật ký hoạt động. Menu `/admin` của từng vai đúng `pkg/common/auth/capabilities.json`; vai không có quyền mở thẳng địa chỉ bị chặn.
