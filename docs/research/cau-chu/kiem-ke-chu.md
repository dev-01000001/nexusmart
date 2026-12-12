# Kiểm kê chữ hiển thị — NexusMart

- **Ngày kiểm kê:** 12/12/2026 (worktree `nexusmart-cau-chu`, chỉ đọc code, không sửa file nguồn).
- **Chuẩn đối chiếu:** `.agents/briefs/thuat-ngu-chuan/glossary.md` (§2, §3, §4), `.agents/briefs/sau-trinh-bay-1212/COMMON.md` (bảng sở hữu file bước 5), `.agents/briefs/thuat-ngu-chuan/t-text.md`.
- **Phạm vi quét:** `web/src` (736 tệp, bỏ `*.test.*` và `web/src/data/**`), `services/*/internal` và `services/*/src` (13 service, bỏ `*_test.go`, `tests/`, `testdata/`, `migrations/`). Bỏ qua `node_modules`, `.next*`, `gen/go`, identifier, key JSON, enum nội bộ, URL, log nội bộ, comment và dữ liệu mẫu (glossary §4).
- **Quy ước phiên sở hữu (theo `COMMON.md`):** Phiên 1 (`trinh-sua-website`), Phiên 2 (`tro-ly-ai`), Phiên 3 (`kenh-nguoi-ban`), Phiên 4 (`website-cua-hang`), Phiên 5 (`cau-chu` — gồm `web/src/app/(shop)/**`, `web/src/features/platform/**`, mẫu email/thông báo ở `services/notification`, câu báo lỗi backend các service mà phiên 1 và 2 không đụng), Phiên 6 (`on-dinh-dong-goi`), và `chưa có chủ` (các file dùng chung ngoài bảng `COMMON.md` như `web/src/lib/format.ts`, `web/src/lib/server/error-map.ts`, `web/src/context/*`, `web/src/app/layout.tsx`).

---

## A. Số liệu nền (2 lệnh `rg` nguyên văn từ `t-text.md`)

Hai lệnh chạy nguyên văn (dùng `rg` 13.0.0):

1. **Lệnh 1 (`RG1`):** `rg -n -i 'gian hàng|site riêng|site gian|site bán|danh bạ|cổng quản trị|hệ thống quản trị|cấu hình sàn|nhật ký kiểm toán|khách mua|lên kệ|tệp khách|nhé|bạn vui lòng|huỷ|xoá|khoá|hoá|hãng vận chuyển|phí ship|freeship|Flash sale' <phạm vi>`
2. **Lệnh 2 (`RG2`):** `rg -n -P '["'"'"'`>][^"'"'"'`<>]*\b([Ss]hop|[Ss]ite|[Vv]oucher|[Ss]àn)\b[^"'"'"'`<>]*[À-ỹ][^"'"'"'`<>]*["'"'"'`<]|["'"'"'`>][^"'"'"'`<>]*[À-ỹ][^"'"'"'`<>]*\b([Ss]hop|[Ss]ite|[Vv]oucher|[Ss]àn)\b' <phạm vi>`

| Lệnh & khu vực | Khớp nguyên văn toàn thư mục | Khớp trong phạm vi (bỏ test & `data/`) | Thật sự vi phạm (sau lọc tay) | Lý do các dòng bị loại khi lọc tay |
|---|---:|---:|---:|---|
| `RG1` trên `web/src` | 760 | 472 | **0** | Cờ `-i` khớp `Flash Sale` viết hoa đúng chuẩn, identifier `freeship_discount_vnd`/`freeShip*`, từ tiếng Việt chứa chuỗi con (`Khoái Châu`, `áo khoác`, `Trưng bày thoáng`), `website riêng` (chứa `site riêng`), comment & matcher lọc chuỗi. |
| `RG2` trên `web/src` | 94 | 40 | **0** | 33 dòng là biến nội suy JS `${voucher.code}`, `${site.name}`, `${shop.suspended_at}`; 6 dòng là ngoại lệ hợp lệ `"Sàn NexusMart"` (nhãn kênh `MARKETPLACE`); 1 dòng `"sàn thương mại điện tử"` (so sánh chung, `PlatformHome.tsx:121`); 1 dòng tiền tố kỹ thuật `admin.shop.` (`AdminAuditLogClient.tsx:347`). |
| `RG1` trên `services` | 1.285 | 571 | **1** | **1 vi phạm thật:** `services/assistant/internal/service/chat.go:32` (`"Xin lỗi, ... Bạn vui lòng..."`). Phần còn lại là `flash sale`/`freeship` trong code/comment/lỗi tiếng Anh, danh sách chuẩn hóa đầu vào `đã huỷ` (miễn đổi theo §4 ở `notification.go:3444`, `carrier.go:411,414`), và prompt cấm LLM dùng `"nhé"` (`chat.go:1504`, `seller.go:755`). |
| `RG2` trên `services` | 105 | 2 | **0** | Cả 2 dòng trong phạm vi đều nằm ở fixture `services/assistant/internal/llm/testdata/*.sse`; 103 dòng còn lại nằm trong `*_test.go`. |

**Nhận xét nền:** Đợt rà `thuat-ngu-chuan` (27–28/11) đã dọn gần như sạch tuyệt đối nhóm từ khóa của 2 lệnh `rg` gốc. Tuy nhiên, quét mở rộng toàn bộ quy tắc trong `glossary.md` (§2, §3 và bản bổ sung 28/11) cho thấy còn **153 chỗ vi phạm glossary/giọng văn** trên UI & thông báo, **191 chuỗi tiếng Anh / thuật ngữ kỹ thuật / enum thô / mã lỗi** lọt ra UI web, **31 chuỗi tiếng Anh trong payload 200 OK** (vượt qua lớp dịch lỗi BFF), và **1.908 câu báo lỗi backend tiếng Anh** (non-Internal).

---

## B. Bảng vi phạm glossary (ngoài 2 lệnh `rg` nền)

### B.1. Phiên 5 (`cau-chu`) — ghi đầy đủ (**58 chỗ**) & kiểm tra nhóm form đăng nhập/đăng ký

> **Ghi chú nhóm `web/src/features/account/auth*` (thuộc Phiên 4 theo `COMMON.md`, dùng chung cho host gốc Phiên 5):** Đã đọc toàn bộ `AuthForms.tsx`, `SiteAuthFrame.tsx`, `googleOAuthErrors.ts`, `PlatformAuthFrame.tsx`. Không có vi phạm thuật ngữ glossary và không lọt tiếng Anh. Chỉ có **1 điểm lệch giọng văn nhẹ** tại `web/src/features/account/AuthForms.tsx:1166` (`"...chúng tôi đã gửi liên kết đặt lại mật khẩu..."` — dùng ngôi thứ nhất `"chúng tôi"` thay vì giọng trung tính `"hệ thống đã gửi..."`, đưa vào bảng Phiên 4 bên dưới).

| `file:dòng` | Chuỗi hiện tại | Vi phạm gì | Đề xuất chữ mới | Phiên |
|---|---|---|---|---|
| `web/src/app/(shop)/(public)/help/page.tsx:94` | `Chọn thương hiệu trong Danh sách cửa hàng trên trang chủ...` | Viết hoa kiểu Title Case giữa câu | `Chọn thương hiệu trong danh sách cửa hàng trên trang chủ...` | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:61` | `Hà Nội · P. Hoàn Kiếm` | Viết tắt trên nhãn (`P.`) | `Hà Nội · Phường Hoàn Kiếm` | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:62` | `Đà Nẵng · P. Hải Châu` | Viết tắt trên nhãn (`P.`) | `Đà Nẵng · Phường Hải Châu` | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:63` | `TP.HCM · P. Bến Nghé` | Viết tắt trên nhãn (`P.`) | `TP.HCM · Phường Bến Nghé` | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:64` | `Cần Thơ · P. Ninh Kiều` | Viết tắt trên nhãn (`P.`) | `Cần Thơ · Phường Ninh Kiều` | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:524` | `...In nhãn và theo dõi hành trình giao hàng trong Kênh Người Bán.` | Không chuẩn thuật ngữ (`in nhãn` thay vì `vận đơn`) | `...In vận đơn và theo dõi hành trình giao hàng trong Kênh Người Bán.` | Phiên 5 |
| `web/src/features/platform/PlatformGlobe.tsx:135` | `34 TỈNH THÀNH` | Viết hoa toàn bộ cứng trong chữ (đã có CSS `uppercase`) | `34 tỉnh thành` | Phiên 5 |
| `web/src/features/platform/PlatformGlobe.tsx:138` | `TÍNH PHÍ VẬN CHUYỂN THEO KHU VỰC` | Viết hoa toàn bộ cứng trong chữ | `Tính phí vận chuyển theo khu vực` | Phiên 5 |
| `web/src/features/platform/PlatformGlobe.tsx:148` | `COD VÀ VIETQR` | Viết hoa toàn bộ cứng trong chữ | `COD và VietQR` | Phiên 5 |
| `web/src/features/platform/PlatformGlobe.tsx:151` | `TÍCH HỢP SẴN TRÊN MỌI CỬA HÀNG` | Viết hoa toàn bộ cứng trong chữ | `Tích hợp sẵn trên mọi cửa hàng` | Phiên 5 |
| `services/notification/internal/service/notification.go:1562` | `Đã đặt đơn hàng %s với hình thức thanh toán khi nhận hàng...` | Thuật ngữ bị loại (`đặt đơn`) | `Đã đặt hàng %s với hình thức thanh toán khi nhận hàng...` | Phiên 5 |
| `services/notification/internal/service/notification.go:1563` | `NexusMart - Đã đặt đơn hàng %s (thanh toán khi nhận hàng)` | Thuật ngữ bị loại (`đặt đơn`) | `NexusMart - Xác nhận đặt hàng %s (thanh toán khi nhận hàng)` | Phiên 5 |
| `services/notification/internal/service/notification.go:1565` | `Đã đặt đơn hàng %s` | Thuật ngữ bị loại (`đặt đơn`, lệch với dòng 1561 `Đã đặt hàng`) | `Đã đặt hàng %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:1572` | `NexusMart - Đã đặt đơn hàng %s` | Thuật ngữ bị loại (`đặt đơn`) | `NexusMart - Xác nhận đặt hàng %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:1913` | `Đơn hàng %s đã hoàn tất. Bạn nhận được %s Xu thưởng.` | Viết hoa kiểu Title Case (`Xu thưởng`) | `Đơn hàng %s đã hoàn tất. Bạn nhận được %s xu thưởng.` | Phiên 5 |
| `services/notification/internal/service/notification.go:1915` | `Đơn hàng %s đã hoàn tất. Cảm ơn bạn đã mua sắm tại NexusMart.` | Sai mô hình cửa hàng độc lập (khách mua tại cửa hàng, không phải sàn chung) | `Đơn hàng %s đã hoàn tất. Cảm ơn bạn đã mua sắm tại cửa hàng.` | Phiên 5 |
| `services/notification/internal/service/notification.go:2510` | `...Nếu không phải bạn, hãy đặt lại mật khẩu ngay.` | Giọng văn không đồng nhất (`hãy` thay vì `vui lòng`) | `...Nếu không phải bạn thực hiện, vui lòng đặt lại mật khẩu ngay.` | Phiên 5 |
| `services/notification/internal/service/notification.go:2954` | `NexusMart - Chấp nhận trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Chấp nhận trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:2957` | `Yêu cầu trả hàng đơn %s đã chuyển sang trạng thái chờ khách hàng gửi hàng trả về kho.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền đơn %s đã chuyển sang trạng thái chờ khách hàng gửi hàng trả về kho.` | Phiên 5 |
| `services/notification/internal/service/notification.go:3011` | `NexusMart - Từ chối trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Từ chối trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3013` | `Đã từ chối yêu cầu trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đã từ chối yêu cầu trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3014` | `Bạn đã từ chối yêu cầu trả hàng cho đơn %s.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Cửa hàng đã từ chối yêu cầu trả hàng/hoàn tiền cho đơn %s.` | Phiên 5 |
| `services/notification/internal/service/notification.go:3015` | `NexusMart - Cập nhật trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Cập nhật trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3033` | `Khoản hoàn tiền trả hàng đơn %s cần xem xét lại` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Khoản hoàn tiền cho yêu cầu trả hàng/hoàn tiền đơn %s cần xem xét lại` | Phiên 5 |
| `services/notification/internal/service/notification.go:3046` | `Yêu cầu trả hàng đơn %s đang được khiếu nại` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền đơn %s đang được khiếu nại` | Phiên 5 |
| `services/notification/internal/service/notification.go:3047` | `Khiếu nại trả hàng cho đơn %s đã được chuyển tới quản trị viên...` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Khiếu nại trả hàng/hoàn tiền cho đơn %s đã được chuyển tới quản trị viên...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3048` | `NexusMart - Khiếu nại trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Khiếu nại trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3050` | `Đơn %s có khiếu nại trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đơn %s có khiếu nại trả hàng/hoàn tiền` | Phiên 5 |
| `services/notification/internal/service/notification.go:3051` | `Yêu cầu trả hàng cho đơn %s đã chuyển sang trạng thái khiếu nại...` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã chuyển sang trạng thái khiếu nại...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3052` | `NexusMart - Khiếu nại trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Khiếu nại trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3066` | `Quản trị viên yêu cầu bạn bổ sung bằng chứng cho khiếu nại trả hàng đơn %s.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `...cho khiếu nại trả hàng/hoàn tiền đơn %s.` | Phiên 5 |
| `services/notification/internal/service/notification.go:3070` | `Quản trị viên đã yêu cầu khách hàng bổ sung bằng chứng cho khiếu nại trả hàng đơn %s.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `...cho khiếu nại trả hàng/hoàn tiền đơn %s.` | Phiên 5 |
| `services/notification/internal/service/notification.go:3148` | `Đơn %s đang chờ phê duyệt hoàn tiền trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đơn %s đang chờ phê duyệt trả hàng/hoàn tiền` | Phiên 5 |
| `services/notification/internal/service/notification.go:3150` | `NexusMart - Chờ phê duyệt hoàn tiền trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Chờ phê duyệt trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3153` | `Yêu cầu trả hàng cho đơn %s đã được chấp thuận. Hệ thống đang tiến hành hoàn tiền cho bạn.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp thuận...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3156` | `Đơn %s đang xử lý hoàn tiền trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đơn %s đang xử lý trả hàng/hoàn tiền` | Phiên 5 |
| `services/notification/internal/service/notification.go:3157` | `Yêu cầu trả hàng cho đơn %s đang được xử lý hoàn tiền cho khách hàng.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đang được xử lý hoàn tiền cho khách hàng.` | Phiên 5 |
| `services/notification/internal/service/notification.go:3158` | `NexusMart - Đang hoàn tiền trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Đang xử lý trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3161` | `Yêu cầu trả hàng cho đơn %s đã được chấp thuận, khoản hoàn đang được xử lý.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp thuận...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3164` | `Đơn %s đang xử lý hoàn tiền trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đơn %s đang xử lý trả hàng/hoàn tiền` | Phiên 5 |
| `services/notification/internal/service/notification.go:3165` | `Yêu cầu trả hàng cho đơn %s đã được chấp thuận, khoản hoàn đang được xử lý cho khách hàng.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được chấp thuận...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3166` | `NexusMart - Đang xử lý hoàn tiền trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Đang xử lý trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3191` | `Yêu cầu trả hàng cho đơn %s đã được hoàn tiền...` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã được hoàn tiền...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3192` | `NexusMart - Hoàn tất trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Hoàn tất trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3196` | `NexusMart - Hoàn tất trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Hoàn tất trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3208` | `Yêu cầu trả hàng đơn %s đã đóng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền đơn %s đã đóng` | Phiên 5 |
| `services/notification/internal/service/notification.go:3209` | `Yêu cầu trả hàng cho đơn %s đã đóng và đơn hàng chuyển sang trạng thái hoàn tất.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã đóng...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3210` | `NexusMart - Đóng yêu cầu trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Đóng yêu cầu trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3212` | `Yêu cầu trả hàng đơn %s đã đóng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền đơn %s đã đóng` | Phiên 5 |
| `services/notification/internal/service/notification.go:3213` | `Yêu cầu trả hàng cho đơn %s đã đóng và đơn hàng đã hoàn tất.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền cho đơn %s đã đóng...` | Phiên 5 |
| `services/notification/internal/service/notification.go:3214` | `NexusMart - Đóng yêu cầu trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Đóng yêu cầu trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3227` | `Cập nhật yêu cầu trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3229` | `NexusMart - Cập nhật trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Cập nhật trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3231` | `Cập nhật yêu cầu trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Cập nhật yêu cầu trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3233` | `NexusMart - Cập nhật trả hàng đơn %s` | Thiếu chuẩn `trả hàng/hoàn tiền` | `NexusMart - Cập nhật trả hàng/hoàn tiền đơn %s` | Phiên 5 |
| `services/notification/internal/service/notification.go:3935` | `Hoàn tiền trả hàng cho đơn hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Hoàn tiền cho yêu cầu trả hàng/hoàn tiền` | Phiên 5 |
| `services/notification/internal/mailer/mailer.go:189` | `Nếu không phải bạn, hãy đặt lại mật khẩu ngay` | Giọng văn không đồng nhất (`hãy` thay vì `vui lòng`) | `Nếu không phải bạn thực hiện, vui lòng đặt lại mật khẩu ngay` | Phiên 5 |
| `services/notification/internal/mailer/mailer.go:198` | `Mật khẩu tài khoản NexusMart đã được thay đổi` | Thiếu tiền tố tiêu đề thư `NexusMart - ...` như các mẫu khác | `NexusMart - Mật khẩu tài khoản đã được thay đổi` | Phiên 5 |

### B.2. Các phiên khác & `chưa có chủ` (tổng **95 chỗ** — tất cả các phiên đều ≤ 40 dòng nên liệt kê đủ)

| `file:dòng` | Chuỗi hiện tại | Vi phạm gì | Đề xuất chữ mới | Phiên |
|---|---|---|---|---|
| `web/src/features/seller/site/SellerSiteEditorClient.tsx:979` | `Chọn Màu nhấn` | Viết hoa kiểu Title Case (`Màu nhấn`) | `Chọn màu nhấn` | Phiên 1 |
| `web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:225` | `Hãy chọn mẫu giao diện và lưu bản nháp website trước khi tạo...` | Giọng văn (`Hãy`) | `Chọn mẫu giao diện và lưu bản nháp website trước khi tạo...` | Phiên 1 |
| `web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:590` | `...nếu bạn chỉ muốn tạm ngừng hiển thị, hãy chọn thao tác Ẩn trang.` | Giọng văn (`hãy`) | `...vui lòng chọn thao tác Ẩn trang.` | Phiên 1 |
| `services/assistant/internal/service/chat.go:32` | `Xin lỗi, Trợ lý AI hiện đang bận... Bạn vui lòng thử tìm trực tiếp...` | Giọng văn §3: `Xin lỗi` + `Bạn vui lòng` | `Trợ lý AI hiện đang bận... Vui lòng thử tìm trực tiếp...` | Phiên 2 |
| `services/assistant/internal/llm/mock.go:1567` | `Bạn bấm "Áp dụng" trên thẻ mã bên dưới để dùng cho đơn hàng.` | Giọng văn §3: `bấm` thay vì `chọn` | `Chọn "Áp dụng" trên thẻ mã bên dưới để dùng cho đơn hàng.` | Phiên 2 |
| `services/assistant/internal/llm/mock.go:2752` | `Đã trả hàng` | Lệch nhãn trạng thái `RETURNED` | `Trả hàng/Hoàn tiền` | Phiên 2 |
| `web/src/features/assistant/assistantTypes.ts:231` | `Yêu cầu trả hàng` | Thiếu chuẩn `Trả hàng/Hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền` | Phiên 2 |
| `web/src/features/assistant/assistantTypes.ts:232` | `Đã duyệt trả hàng` | Thiếu chuẩn `Trả hàng/Hoàn tiền` | `Đã duyệt trả hàng/hoàn tiền` | Phiên 2 |
| `web/src/features/admin/AdminPoliciesClient.tsx:388` | `vd: chinh-sach-doi-tra` | Viết tắt bị cấm (`vd`) | `Ví dụ: chinh-sach-doi-tra` | Phiên 2 |
| `web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1446` | `...Thời gian phản hồi TB: ...` | Viết tắt trên nhãn (`TB`) | `...Thời gian phản hồi trung bình: ...` | Phiên 3 |
| `web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1911` | `HSD: {formatDateTimeVi(card.endsAt)}` | Viết tắt bị cấm (`HSD`) | `Hạn sử dụng: {formatDateTimeVi(card.endsAt)}` | Phiên 3 |
| `web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx:601` | `...có đơn hàng, yêu cầu trả hàng hoặc tin nhắn mới...` | Thiếu chuẩn `trả hàng/hoàn tiền` | `...yêu cầu trả hàng/hoàn tiền hoặc tin nhắn mới...` | Phiên 3 |
| `web/src/features/seller/SellerOrderDetailClient.tsx:446` | `In nhãn (Ctrl+P)` | Không chuẩn thuật ngữ (`in nhãn`) + phím tắt Windows | `In vận đơn` | Phiên 3 |
| `web/src/features/seller/SellerOrderDetailClient.tsx:537` | `Thông tin yêu cầu trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Thông tin yêu cầu trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/SellerOrderDetailClient.tsx:553` | `Đơn hàng có hồ sơ trả hàng đang được xử lý tại mục Trả hàng/Hoàn tiền.` | Thiếu chuẩn (`hồ sơ trả hàng`) | `Đơn hàng có yêu cầu trả hàng/hoàn tiền đang được xử lý tại mục Trả hàng/Hoàn tiền.` | Phiên 3 |
| `web/src/features/seller/SellerOrderQuickDrawer.tsx:215` | `In nhãn vận đơn` | Không chuẩn thuật ngữ (`nhãn vận đơn`) | `In vận đơn` | Phiên 3 |
| `web/src/features/seller/SellerOrdersClient.tsx:1090` | `In nhãn gộp PDF (...)` | Không chuẩn thuật ngữ (`in nhãn`) | `In vận đơn gộp PDF (...)` | Phiên 3 |
| `web/src/features/seller/SellerOrdersClient.tsx:1470` | `In nhãn` | Không chuẩn thuật ngữ (`in nhãn`) | `In vận đơn` | Phiên 3 |
| `web/src/features/seller/SellerOrdersClient.tsx:1660` | `In nhãn` | Không chuẩn thuật ngữ (`in nhãn`) | `In vận đơn` | Phiên 3 |
| `web/src/features/seller/SellerOverviewClient.tsx:493` | `Yêu cầu trả hàng` | Thiếu chuẩn `Trả hàng/Hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/SellerPromotionsClient.tsx:1507` | `Chỉ khách hàng chưa từng đặt đơn thành công tại cửa hàng...` | Thuật ngữ bị loại (`đặt đơn`) | `Chỉ khách hàng chưa từng đặt hàng thành công tại cửa hàng...` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:564` | `Đang tải danh sách yêu cầu trả hàng...` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đang tải danh sách yêu cầu trả hàng/hoàn tiền...` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:575` | `Không thể tải danh sách trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Không thể tải danh sách trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:584` | `Chưa có yêu cầu trả hàng nào` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Chưa có yêu cầu trả hàng/hoàn tiền nào` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:585` | `Khi khách hàng gửi yêu cầu trả hàng, hồ sơ sẽ hiển thị tại đây.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Khi khách hàng gửi yêu cầu trả hàng/hoàn tiền, hồ sơ sẽ hiển thị tại đây.` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:616` | `Tìm yêu cầu trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Tìm yêu cầu trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:625` | `Chưa có yêu cầu trả hàng nào.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Chưa có yêu cầu trả hàng/hoàn tiền nào.` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:626` | `Không có yêu cầu trả hàng nào khớp bộ lọc hiện tại.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Không có yêu cầu trả hàng/hoàn tiền nào khớp bộ lọc hiện tại.` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:880` | `In nhãn trả hàng` | Không chuẩn thuật ngữ (`in nhãn`) | `In vận đơn trả hàng` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:1270` | `Yêu cầu trả hàng về` | Thiếu rõ ràng/ngắn gọn | `Chấp nhận và yêu cầu gửi trả hàng` | Phiên 3 |
| `web/src/features/seller/SellerReturnsClient.tsx:1288` | `Yêu cầu trả hàng về` | Thiếu rõ ràng/ngắn gọn | `Chấp nhận và yêu cầu gửi trả hàng` | Phiên 3 |
| `web/src/features/seller/sellerApiTypes.ts:664,666` | `Đã duyệt trả hàng` / `Yêu cầu trả hàng đã được duyệt...` | Thiếu chuẩn `trả hàng/hoàn tiền` (2 dòng) | `Đã duyệt trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/sellerApiTypes.ts:670,672` | `Từ chối trả hàng` / `Yêu cầu trả hàng đã bị từ chối.` | Thiếu chuẩn `trả hàng/hoàn tiền` (2 dòng) | `Từ chối trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/types.ts:59,60` | `Đã duyệt trả hàng` / `Từ chối trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` (2 dòng) | `Đã duyệt trả hàng/hoàn tiền` / `Từ chối trả hàng/hoàn tiền` | Phiên 3 |
| `web/src/features/seller/types.ts:91,92` | `Gói Tiêu chuẩn` / `Gói Giao nhanh` | Viết hoa kiểu Title Case (2 dòng) | `Gói tiêu chuẩn` / `Gói giao nhanh` | Phiên 3 |
| `web/src/app/api/shipping/labels/batch/route.ts:58` | `Vui lòng chọn ít nhất một mã vận đơn hợp lệ để in nhãn gộp.` | Không chuẩn thuật ngữ (`in nhãn`) | `Vui lòng chọn ít nhất một mã vận đơn hợp lệ để in vận đơn gộp.` | Phiên 4 |
| `web/src/app/api/orders/[id]/return/route.ts:175` | `...Vui lòng chọn Trả hàng hoàn tiền hoặc Đổi hàng.` | Thiếu dấu `/` trong `Trả hàng/Hoàn tiền` | `...Vui lòng chọn Trả hàng/Hoàn tiền hoặc Đổi hàng.` | Phiên 4 |
| `web/src/features/checkout/messages.ts:410` | `...Vui lòng đặt đơn hàng mới từ giỏ hàng hoặc trang sản phẩm.` | Thuật ngữ bị loại (`đặt đơn`) | `...Vui lòng đặt hàng lại từ giỏ hàng hoặc trang sản phẩm.` | Phiên 4 |
| `web/src/features/site/SiteInfoView.tsx:86` | `Giao hàng toàn quốc qua đối tác vận chuyển NexusMart...` | Không chuẩn thuật ngữ (`đối tác vận chuyển`) | `Giao hàng toàn quốc qua đơn vị vận chuyển của NexusMart...` | Phiên 4 |
| `web/src/features/site/templateCatalog.ts:30,176,359,517,884,1058,1272` | `Studio Tối Giản`, `Ấn Phẩm Cửa Hàng`, `Kho Sẵn Giao Nhanh`, `Xưởng Thủ Công`, `Maison Tuyển Chọn`, `Bộ Sưu Tập Ra Mắt`, `Tổng Kho Đa SKU` | Viết hoa kiểu Title Case (7 tên mẫu giao diện) | Viết hoa kiểu câu (`Tối giản`, `Ấn phẩm cửa hàng`, `Kho sẵn giao nhanh`...) | Phiên 4 |
| `web/src/features/account/AccountClientView.tsx:1325` | `Tùy chọn. Tải ảnh từ thiết bị rồi bấm Lưu thay đổi để cập nhật ảnh đại diện.` | Giọng văn §3: `bấm` thay vì `chọn` | `Tùy chọn. Tải ảnh từ thiết bị rồi chọn Lưu thay đổi...` | Phiên 4 |
| `web/src/features/account/AuthForms.tsx:1166` | `...chúng tôi đã gửi liên kết đặt lại mật khẩu có hiệu lực trong 15 phút.` | Giọng văn ngôi thứ nhất (`chúng tôi`, không nhất quán với giọng trung tính) | `...hệ thống đã gửi liên kết đặt lại mật khẩu có hiệu lực trong 15 phút.` | Phiên 4 |
| `web/src/features/account/OrderDetailClientView.tsx:575` | `Đã lưu địa chỉ mới. Bấm Xem trước phí vận chuyển mới để cập nhật đơn hàng.` | Giọng văn §3: `Bấm` thay vì `Chọn` | `Đã lưu địa chỉ mới. Chọn Xem trước phí vận chuyển mới để cập nhật đơn hàng.` | Phiên 4 |
| `web/src/features/account/OrderDetailClientView.tsx:1949` | `Yêu cầu trả hàng đã đạt giới hạn ... ảnh bằng chứng.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Yêu cầu trả hàng/hoàn tiền đã đạt giới hạn ... ảnh bằng chứng.` | Phiên 4 |
| `web/src/features/account/OrderDetailClientView.tsx:3119` | `Trả hàng hoàn tiền` | Thiếu dấu `/` trong `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` | Phiên 4 |
| `web/src/features/account/orderConfirmReceived.ts:8` | `...Nếu sản phẩm có vấn đề, hãy gửi yêu cầu trả hàng/hoàn tiền trước.` | Giọng văn (`hãy`) | `...vui lòng gửi yêu cầu trả hàng/hoàn tiền trước.` | Phiên 4 |
| `web/src/features/account/orderMeta.ts:73` | `Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm tại NexusMart.` | Sai mô hình cửa hàng độc lập | `Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm tại cửa hàng.` | Phiên 4 |
| `web/src/features/account/orderMeta.ts:100` | `{ key: "RETURN_REQUESTED", label: "Yêu cầu trả hàng" }` | Thiếu chuẩn `Trả hàng/Hoàn tiền` (lệch với dòng 81 trong cùng file) | `Yêu cầu trả hàng/hoàn tiền` | Phiên 4 |
| `web/src/features/account/orderMeta.ts:462,702,718,721,727,749,752,757,758,1186,1586` | `yêu cầu trả hàng`, `khiếu nại trả hàng`, `trả hàng và hoàn tiền`, `yêu cầu trả hàng/đổi hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` (11 dòng trong cùng file) | Thống nhất `trả hàng/hoàn tiền` | Phiên 4 |
| `web/src/features/account/orderMeta.ts:1846` | `Trừ Xu NexusMart` | Viết hoa kiểu Title Case (`Xu`) | `Trừ xu NexusMart` | Phiên 4 |
| `web/src/features/account/orderReturnExchangeB09.ts:148,174` | `Trả hàng hoàn tiền` (2 dòng) | Thiếu dấu `/` trong `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` | Phiên 4 |
| `web/src/app/api/admin/flash-sale-items/[id]/approve/route.ts:43` | `Quyết định duyệt sản phẩm Flash Sale không hợp lệ.` | Thuật ngữ bị loại (`duyệt sản phẩm`) | `Quyết định kiểm duyệt sản phẩm Flash Sale không hợp lệ.` | Phiên 6 |
| `web/src/app/(admin)/admin/support/page.tsx:11,41` | `Hỗ trợ CSKH` / `...phiếu hỗ trợ CSKH.` | Viết tắt trên nhãn (`CSKH`, 2 dòng) | `Hỗ trợ khách hàng` / `...phiếu hỗ trợ khách hàng.` | Phiên 6 |
| `web/src/features/admin/AdminAuditHelpers.ts:344` | `Cộng Xu thành viên` | Viết hoa kiểu Title Case (`Xu`) | `Cộng xu thành viên` | Phiên 6 |
| `web/src/features/admin/AdminOverviewClient.tsx:1001` | `Khiếu nại trả hàng` | Thiếu chuẩn `trả hàng/hoàn tiền` | `Khiếu nại trả hàng/hoàn tiền` | Phiên 6 |
| `web/src/features/admin/AdminPaymentMethodsPanel.tsx:418` | `Kiểm tra lại dịch vụ thanh toán hoặc nhấn Làm mới để tải lại danh sách.` | Giọng văn §3: `nhấn` thay vì `chọn` | `Kiểm tra lại dịch vụ thanh toán hoặc chọn Làm mới...` | Phiên 6 |
| `web/src/features/admin/AdminReconciliationClient.tsx:3803` | `Mã TT:` | Viết tắt trên nhãn (`TT`) | `Mã thanh toán:` | Phiên 6 |
| `web/src/features/admin/AdminReturnsClient.tsx:140` | `Trả hàng và hoàn tiền` | Lệch chuẩn `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` | Phiên 6 |
| `web/src/features/admin/AdminReturnsClient.tsx:1021` | `In nhãn vận đơn` | Không chuẩn thuật ngữ (`in nhãn`) | `In vận đơn` | Phiên 6 |
| `web/src/features/admin/AdminReturnsClient.tsx:1726,1734,1934` | `yêu cầu trả hàng` / `khiếu nại trả hàng` (3 dòng) | Thiếu chuẩn `trả hàng/hoàn tiền` | `trả hàng/hoàn tiền` | Phiên 6 |
| `web/src/features/admin/AdminReturnsHelpers.ts:125,255` | `Trả hàng và hoàn tiền` / `Lý do khách hàng yêu cầu trả hàng` (2 dòng) | Lệch chuẩn `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` / `...yêu cầu trả hàng/hoàn tiền` | Phiên 6 |
| `web/src/features/admin/AdminSupportTicketsClient.tsx:379,424,483` | `Hỗ trợ CSKH & Trợ lý AI` / `Nhân viên CSKH...` (3 dòng) | Viết tắt trên nhãn (`CSKH`) | `Hỗ trợ khách hàng` / `Nhân viên hỗ trợ...` | Phiên 6 |
| `web/src/features/admin/adminApiTypes.ts:147,149` | `Đã duyệt trả hàng` / `Từ chối trả hàng` (2 dòng) | Thiếu chuẩn `trả hàng/hoàn tiền` | `Đã duyệt trả hàng/hoàn tiền` / `Từ chối trả hàng/hoàn tiền` | Phiên 6 |
| `web/src/features/admin/shell/nav.ts:83` | `Hỗ trợ CSKH` | Viết tắt trên menu (`CSKH`) | `Hỗ trợ khách hàng` | Phiên 6 |
| `web/src/lib/format.ts:128` | `` `${sign}${formatGroupedInteger(val)}k₫` `` (xuất `450k₫`) | Tiền viết tắt kiểu `k` (glossary §2 cấm `200k`) | Dùng đầy đủ `450.000₫` hoặc `450 nghìn ₫` trên trục biểu đồ | chưa có chủ |
| `web/src/lib/server/error-map.ts:441` | `Cửa hàng đã nhận hàng trả nên không thể gửi yêu cầu trả hàng lại.` | Thiếu chuẩn `trả hàng/hoàn tiền` | `...không thể gửi yêu cầu trả hàng/hoàn tiền lại.` | chưa có chủ |
| `web/src/lib/server/error-map.ts:697` | `Không thể duyệt sản phẩm đang bị người bán ẩn.` | Thuật ngữ bị loại (`duyệt sản phẩm`) | `Không thể kiểm duyệt sản phẩm đang bị người bán ẩn.` | chưa có chủ |

*(Tổng bảng B theo phiên: Phiên 1 = 3, Phiên 2 = 6, Phiên 3 = 30, Phiên 4 = 33 [gồm `AuthForms.tsx:1166` và `orderMeta.ts:73`], Phiên 5 = 58, Phiên 6 = 20, chưa có chủ = 3 — tổng **153 chỗ**.)*

---

## C. Chữ tiếng Anh lọt ra UI (gồm enum thô, mã lỗi & câu lỗi backend)

*(Bỏ qua danh sách được giữ theo glossary: `SKU`, `COD`, `VietQR`, `ZaloPay`, `Flash Sale`, `OTP`, `DNS`, `CSV`, `AI`, `Email`, `Website`, `GMV`, tên riêng/thương hiệu/định dạng tệp.)*

### C.1. Phiên 5 (`cau-chu`) — ghi đầy đủ trên UI nền tảng & phân rã toàn bộ câu lỗi backend

**1) Giao diện nền tảng (`web/src/app/(shop)/**`, `web/src/features/platform/**`, `services/notification`, và kiểm tra `AuthForms.tsx`):**

| `file:dòng` | Chuỗi hiện tại | Loại | Phiên |
|---|---|---|---|
| `web/src/features/platform/PlatformHome.tsx:236` | `Áo polo này còn size L không?` | Tiếng Anh lẫn UI (`size` -> `kích cỡ`) | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:259` | `Hiện còn size L màu xanh đá. Chất liệu cotton pique, phù hợp người 68–74 kg.` | Tiếng Anh lẫn UI (`size`, `cotton pique`) | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:350` | `Áo Polo Pique Xanh Đá · Size L` | Tiếng Anh lẫn UI (`Size` -> `Cỡ`) | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:889` | `Áo Polo Pique Xanh Đá · Size L` | Tiếng Anh lẫn UI (`Size` -> `Cỡ`) | Phiên 5 |
| `web/src/features/platform/PlatformHome.tsx:895` | `Quần Short Daily Be · Size 31` | Tiếng Anh lẫn UI (`Short`, `Daily`, `Size`) | Phiên 5 |
| `web/src/features/platform/showcaseTemplates.ts:39` | `Dry-Fit 145gsm` | Tiếng Anh trên thẻ mẫu giao diện | Phiên 5 |
| `web/src/features/platform/showcaseTemplates.ts:42` | `label: "Maison"` | Tên nhóm mẫu giao diện tiếng Pháp/Anh (`Cao cấp`) | Phiên 5 |
| `web/src/features/platform/showcaseTemplates.ts:55` | `Đổi size 45 ngày` | Tiếng Anh lẫn UI (`size` -> `kích cỡ`) | Phiên 5 |

*(Form đăng nhập/đăng ký `AuthForms.tsx`, `SiteAuthFrame.tsx`, `PlatformAuthFrame.tsx`, `googleOAuthErrors.ts` và mẫu thư `services/notification`: **0** chuỗi tiếng Anh lọt ra người dùng.)*

**2) Câu báo lỗi backend tiếng Anh (non-Internal `4xx` / gRPC) thuộc Phiên 5: tổng 1.713 câu**

> **Cơ chế tới UI:** Trên web, BFF (`web/src/lib/server/error-map.ts`) không in thẳng chuỗi tiếng Anh của gateway sang trình duyệt mà ánh xạ theo regex/mã lỗi; tuy nhiên, bất kỳ câu lỗi nào **không có quy tắc khớp trong `error-map.ts`** sẽ bị rơi về câu chung chung (`"Thông tin chưa hợp lệ. Vui lòng kiểm tra lại."`), làm mất lý do cụ thể; đồng thời mọi client gọi trực tiếp `services/gateway` (REST/SSE/WS) nhận nguyên văn tiếng Anh. Toàn bộ **1.908** câu lỗi non-Internal tiếng Anh trên 13 service chia theo sở hữu: **Phiên 5 = 1.713**, **Phiên 1 = 145**, **Phiên 2 = 50** (so với chỉ 61 câu lỗi đã Việt hóa).

| Service & file nặng nhất (Phiên 5) | Số câu lỗi EN | Ví dụ nguyên văn `file:dòng` | Phiên |
|---|---:|---|---|
| `services/gateway` (19 file router + 3 middleware, trừ `handlers_site*` & `handlers_assistant`) | 412 | `middleware/auth.go:89` `"missing authorization header"`, `middleware/ratelimit.go:216` `"rate limit exceeded, please retry later"`, `router/handlers_promotion.go:1480` `"cannot register another shop's SKU for flash sale"` | Phiên 5 |
| `services/user` (`server.go` 158, `governance.go` 60, `bank_account.go` 50, `sessions_email.go` 34, `kyc_docs.go` 32, `phone_otp.go` 25, `google_oauth.go` 19...) | 378 | `service/bank_account.go:209` `"account_number must contain 6 to 24 digits"`, `service/bank_account.go:257` `"only ACTIVE shops can register a bank account"`, `service/server.go:270` `"invalid credentials"` | Phiên 5 |
| `services/product` (`server.go` 142, `collections.go` 40, `import_job.go` 38, `moderation.go` 29, `reviews.go` 28, `categories.go` 19) | 296 | `server/server.go:785` / `import_job.go:1428` `"price_vnd must be a positive integer"`, `collections.go` `"collection title is required"` | Phiên 5 |
| `services/promotion` (`promotion.go` 142, `shop_discounts.go` 44, `vouchers_w2b.go` 42, `flash_queue.go` 18, `coins.go` 17) | 263 | `service/promotion.go:2083` `"flash sale item %s is not approved"`, `service/flash_queue.go:117` `"flash sale not found"` | Phiên 5 |
| `services/order` (`lifecycle.go` 63, `checkout.go` 56, `returns.go` 45, `address_update.go` 35, `handlers.go` 22, `reports.go` 22) | 243 | `service/checkout.go:1942` `"FLASH_SALE_SKU_MISMATCH: flash sale item %s does not belong to SKU %s"`, `service/reports.go:488` `"flash_sales.read capability required..."` | Phiên 5 |
| `services/search` (`service/search.go`, `grpcserver/server.go`) | 47 | `service/search.go:257` `"price bounds must be non-negative"`, `service/search.go:270` `"unsupported sort_by"` | Phiên 5 |
| `services/shipping` (`grpcserver/server.go`, `webhook/handler.go`) | 35 | `webhook/handler.go:125` `"webhook timestamp outside allowed window"`, `grpcserver/server.go:141` `"authentication required"` | Phiên 5 |
| `services/cart` (`server/server.go`) | 22 | `server/server.go:105` `"OUT_OF_STOCK: sku %s has 0 available stock"`, `server/server.go:119` `"CART_LIMIT_EXCEEDED: cart cannot contain more than %d distinct items"` | Phiên 5 |
| `services/payment` (`src/grpc.rs`, `src/webhook.rs`) | 9 | Rust gRPC/HTTP `Status` trả tiếng Anh (`invalid amount`, `payout not found`...) | Phiên 5 |
| `services/notification` (`grpcserver/server.go`) | 4 | `grpcserver/server.go` (`authentication required`, `invalid argument`) | Phiên 5 |
| `services/chat` (`grpcserver/server.go`) | 3 | `grpcserver/server.go:185` `"ticket is required"`, `:220` `"config is required"`, `:364` `"authentication required"` | Phiên 5 |
| `services/aiops` (`src/http.rs`) | 1 | `src/http.rs:586` `"invalid_input"` | Phiên 5 |

### C.2. Chuỗi tiếng Anh trong payload 200 OK (rò rỉ thẳng hoặc phụ thuộc lớp dịch vá ở frontend) — **31 chuỗi**

| `file:dòng` | Chuỗi hiện tại | Rủi ro tới UI | Phiên |
|---|---|---|---|
| `services/shipping/internal/carrier/ghtk.go:388` | `"Synced from GHTK status polling"` | Ghi thẳng vào hành trình vận đơn (`ev.Description`), **hiển thị trực tiếp** cho người mua & người bán | Phiên 6 |
| `services/order/internal/service/address_update.go:1554` | `"Address update aborted after order left PENDING state"` | Lọt qua `localizeCoreTimelineNote` (`orderMeta.ts:868` `return trimmed;`) | Phiên 6 |
| `services/order/internal/service/checkout.go:1172` | `"Checkout group orders cancelled"` | Lọt qua `localizeCoreTimelineNote` ra lịch sử đơn hàng | Phiên 6 |
| `services/order/internal/service/handlers.go:679` | `"COD delivery rejected/returned"` | Lọt qua `localizeCoreTimelineNote` ra lịch sử đơn hàng | Phiên 6 |
| `services/order/internal/service/lifecycle.go:1699` | `"Retry payment DB sync conflict"` | Lọt qua `localizeCoreTimelineNote` + lộ thuật ngữ `DB` | Phiên 6 |
| `services/order/internal/store/memory.go:865`, `postgres.go:727` | `"Replacement payment %s (%s) already succeeded; order confirmed"` | Lọt qua `localizeCoreTimelineNote` ra lịch sử đơn hàng (2 vị trí) | Phiên 6 |
| `services/product/internal/server/import_job.go:538` | `"MAX_RETRIES_EXCEEDED: import job failed after %d attempts: %v"` | Lưu vào `job.error_message` (phụ thuộc regex dịch ở `SellerProductsHelpers.ts`) | Phiên 5 / 6 |
| `services/product/internal/server/import_job.go:1396,1400,1403,1414,1420,1422,1424,1428,1432,1437,1441,1452,1456,1484` | `"product_name is required"`, `"sku_code is required"`, `"duplicate sku_code %q in CSV file"`, `"sku_code %q already exists in shop"`, `"category_id is required"`, `"category %q not found"`, `"products cannot be listed in a prohibited category"`, `"price_vnd must be a positive integer"`, `"price_vnd must be > 0"`, `"stock must be an integer >= 0"`, `"stock must be >= 0"`, `"weight_grams must be an integer >= 0"`, `"weight_grams must be >= 0"`, `"product contains banned keywords: %s"` | **14 chuỗi** lỗi dòng CSV tiếng Anh nằm cạnh 1 câu tiếng Việt (`:1447`); lỗi mới chưa có regex dịch ở FE sẽ in thẳng tiếng Anh ra bảng kết quả nhập CSV | Phiên 5 / 6 |
| `services/promotion/internal/service/promotion.go:2675,2678,2681,2684,2687,2690,2693,2696,2702` | `"voucher has been deleted"`, `"voucher is paused"`, `"voucher is inactive"`, `"voucher has not started yet"`, `"voucher has expired"`, `"voucher is out of quota"`, `"voucher budget exhausted"`, `"per-user usage limit reached"`, `"minimum order %d VND not met (shortfall %d VND)"` | **9 chuỗi** trả trong `reason` của 200 OK; nếu FE đọc `res.reason` mà chưa qua `translateVoucherReason` (như `SiteAssistantWidget.tsx:661`) có thể lộ nguyên tiếng Anh | Phiên 5 / 6 |
| `services/gateway/internal/httpx/response.go:242` | `"shipping fee changed, please confirm the updated quote"` | Message HTTP 409 gửi kèm báo giá đổi địa chỉ | Phiên 5 |

### C.3. Tiếng Anh, thuật ngữ kỹ thuật, enum thô & mã lỗi in ra UI web ở các phiên khác

*(Mỗi phiên tối đa 40 dòng kèm tổng số; phần câu lỗi backend của Phiên 1 = 145 và Phiên 2 = 50 được tổng hợp ở mục F.)*

**Phiên 1 (`trinh-sua-website`) — tổng 30 chỗ trên UI web (+ 145 câu lỗi backend phần site):**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/features/seller/site/TemplateCodeEditorTab.tsx:342` | `[{issue.code}]` *(in thẳng mã lỗi kỹ thuật UPPERCASE như `[JSON_SYNTAX_ERROR]`)* | Phiên 1 |
| `web/src/features/seller/site/SectionEditorPanel.tsx:690` | `{SECTION_VARIANT_LABELS[v] ?? v}` *(fallback enum thô tiếng Anh)* | Phiên 1 |
| `web/src/features/seller/site/SellerSiteEditorClient.tsx:179` | `SITE_FONT_LABELS[fontKey] ?? fontKey` *(fallback enum thô)* | Phiên 1 |
| `web/src/features/seller/site/SellerSiteEditorClient.tsx:893` | `SEO` *(nhãn tab tiếng Anh)* | Phiên 1 |
| `web/src/features/seller/site/SellerSiteEditorClient.tsx:1915` | `SECTION_VARIANT_LABELS[sec.variant] ?? sec.variant` *(fallback enum thô)* | Phiên 1 |
| `web/src/features/seller/site/TemplateGalleryTab.tsx:134` | `SITE_FONT_LABELS[theme.font_family] ?? theme.font_family` *(fallback enum thô)* | Phiên 1 |
| `web/src/features/seller/site/SiteNavigationEditor.tsx:84,239,305,363,375` | `Đường dẫn (slug)...` / `Nhập slug sản phẩm` *(5 chỗ dùng `slug`)* | Phiên 1 |
| `web/src/features/seller/site/SiteSeoEditor.tsx:64,210` | `Tối ưu tìm kiếm (SEO) trang chủ` / `Chưa chọn ảnh chia sẻ (OG Image)` | Phiên 1 |
| `web/src/features/seller/site/TemplateCodeEditorTab.tsx:144,146,204,206,284,307,362,375` | `Mã JSON`, `Trình chỉnh sửa mã JSON giao diện`, `Danh sách lỗi mã JSON`... *(8 chỗ)* | Phiên 1 |
| `web/src/features/seller/site/siteEditorUtils.ts:1825` | `...cần là mã màu 6 ký tự dạng #RRGGBB.` | Phiên 1 |
| `web/src/features/seller/site/siteError.ts:73,85,144` | `Mã JSON chứa khóa...` / `Cấu hình JSON...` / `...mã HTML/CSS...` *(3 chỗ)* | Phiên 1 |
| `web/src/features/seller/site/pages/SellerSitePageEditorClient.tsx:598` | `Tối ưu tìm kiếm (SEO)` | Phiên 1 |
| `web/src/features/seller/site/pages/pageBlockUtils.ts:65,134,328,332` | `Hỏi đáp (FAQ)`, `đường dẫn (slug)`, `Tiêu đề SEO`, `Mô tả SEO` *(4 chỗ)* | Phiên 1 |

**Phiên 2 (`tro-ly-ai`) — tổng 21 chỗ trên UI web (+ 50 câu lỗi backend `assistant`):**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/features/assistant/assistantTypes.ts:239` | `ORDER_STATUS_LABELS[key] || status.trim()` *(fallback enum thô tiếng Anh, ví dụ `DELIVERY_FAILED`)* | Phiên 2 |
| `web/src/features/assistant/assistantTypes.ts:319` | `hạn mức token` *(thuật ngữ kỹ thuật lộ cho người dùng)* | Phiên 2 |
| `web/src/app/api/admin/assistant/policies/[slug]/route.ts:18` | `Mã chính sách (slug) chỉ gồm chữ thường a-z...` | Phiên 2 |
| `web/src/features/admin/AdminAssistantQualityPanel.tsx:192,206,231,236` | `Số nhóm prompt_version × model`, `phiên bản prompt`, `Đánh giá tự động (Eval mới nhất)` *(4 chỗ — lộ tên cột DB `prompt_version`)* | Phiên 2 |
| `web/src/features/admin/AdminPoliciesClient.tsx:218,259,291,305,312,374,377,383,418,435,453,524` | `FAQ dạng Markdown`, `nạp lại chỉ mục RAG`, `Đang lưu & nạp RAG...`, `Mã tài liệu (slug)`, `Soạn Markdown`, `Markdown` *(12 chỗ)* | Phiên 2 |
| `web/src/features/admin/adminAssistantHelpers.ts:94,127` | `Mã chính sách (slug)...` / `Vui lòng nhập nội dung Markdown của chính sách.` *(2 chỗ)* | Phiên 2 |

**Phiên 3 (`kenh-nguoi-ban`) — tổng 39 chỗ trên UI web:**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/features/seller/SellerProductsHelpers.ts:205` | `Chế độ nhập tệp không hợp lệ. Chỉ hỗ trợ Thêm mới (CREATE) hoặc Cập nhật theo mã SKU (UPSERT).` | Phiên 3 |
| `web/src/features/seller/SellerProductsHelpers.ts:265,266,268,269,270,281,283,284` | `Tồn kho (stock)`, `Đường dẫn (slug)`, `Thuộc tính (attributes)` *(8 chỗ)* | Phiên 3 |
| `web/src/features/seller/customers/SellerCustomerDetailClient.tsx:230,233,313,580,582,622,639,664,675,684` | `Tag`, `Ghi chú & tag`, `Nhập tag (ví dụ: vip)...`, `Xóa tag`, `Chưa gắn tag nào.` *(10 chỗ)* | Phiên 3 |
| `web/src/features/seller/customers/SellerCustomersClient.tsx:450,453,456,571,601` | `Tag`, `Lọc theo tag`, `Tất cả tag` *(5 chỗ)* | Phiên 3 |
| `web/src/features/seller/customers/customerUtils.ts:236,245,252,263,285,326,336` | `Tag không đúng định dạng.`, `Mỗi tag dài từ 1 đến ...`, `Tối đa ... tag...` *(7 chỗ)* | Phiên 3 |
| `web/src/app/api/seller/customers/route.ts:97` | `Mỗi tag dài từ 1 đến ... ký tự...` | Phiên 3 |
| `web/src/app/api/seller/customers/[buyerId]/route.ts:27,29,30` | `Cần cập nhật ít nhất ghi chú hoặc tag.` / `Tối đa ... tag...` *(3 chỗ)* | Phiên 3 |
| `web/src/features/seller/shell/sellerNav.ts:60,264` | `SEO trang chủ` *(2 chỗ)* | Phiên 3 |
| `web/src/features/seller/collections/CollectionFormClient.tsx:648` | `Đường dẫn (slug)` | Phiên 3 |
| `web/src/features/seller/collections/SellerCollectionsClient.tsx:384` | `...chuyển sang tab Tất cả để xem toàn bộ bộ sưu tập.` | Phiên 3 |

**Phiên 4 (`website-cua-hang`) — tổng 54 chỗ trên UI web (gom theo tệp ≤ 40 dòng đại diện nặng nhất):**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/features/site/SitePdpView.tsx:1662` | `Chat với cửa hàng` *(lệch với `Tin nhắn` trong glossary)* | Phiên 4 |
| `web/src/features/account/OrderDetailClientView.tsx:3027` | `Chat với cửa hàng` | Phiên 4 |
| `web/src/features/account/OrderDetailClientView.tsx:1593` | `Xem phiếu vận đơn (Ctrl+P để in)` *(phím tắt kỹ thuật Windows)* | Phiên 4 |
| `web/src/features/commerce/VietQrPreview.tsx:77` | `BANK_BIN_NAMES[binOrCode] ?? binOrCode` *(fallback mã thô)* | Phiên 4 |
| `web/src/features/account/orderMeta.ts:426` | `GATEWAY_PAYMENT_METHOD_LABELS[key] ?? rawMethod.trim()` *(fallback enum thô)* | Phiên 4 |
| `web/src/app/api/auth/me/route.ts:58` | `...chỉ chấp nhận /media/... hoặc URL https:// tối đa 500 ký tự.` | Phiên 4 |
| `web/src/features/account/accountTypes.ts:1010` | `Đường dẫn ảnh đại diện phải là URL https:// hợp lệ...` | Phiên 4 |
| `web/src/features/site/safeImageUrl.ts:128` | `URL ảnh trỏ tới địa chỉ nội bộ/IP không được phép (chống SSRF).` *(lộ `SSRF`, `URL`, `IP`)* | Phiên 4 |
| `web/src/features/site/templateCatalog.ts:30,866,884,937` | `Studio Tối Giản`, `Cao cấp Maison`, `Maison Tuyển Chọn`, `Câu chuyện Maison` *(4 chỗ)* | Phiên 4 |
| `web/src/features/site/templateValidator.ts:108,110,116-119` | `thẻ HTML nhúng`, `thuộc tính sự kiện HTML (on*=)`, `CSS expression()`, `CSS url()`, `CSS @import` *(6 chỗ)* | Phiên 4 |
| `web/src/features/site/templateValidator.ts:174` | `Cấu hình vượt quá giới hạn ... byte (... byte).` | Phiên 4 |
| `web/src/features/site/templateValidator.ts:206,210,253,259,265,270,278,289,300,316,327,346,356,381,399,412` | 16 thông báo lỗi phân tích cú pháp `JSON` *(lộ thuật ngữ nội bộ cho người bán)* | Phiên 4 |
| `web/src/features/site/templateValidator.ts:681,779,792,827,883,914,949,1096,1193,1238,1273,1355,1371,1434,1578,1633,1664,1710,1779` | `schema`, `block.props`, `nút CTA`, `section.settings`, `section.props`, `Khối theme`, `theme.* #RRGGBB`, `layout.slots`, `Khối pages (catalog, pdp, cart, info) ... schema v2`, `navigation`, `seo`, `slug` *(19 chỗ)* | Phiên 4 |

**Phiên 6 (`on-dinh-dong-goi` — giao diện quản trị) — tổng 37 chỗ trên UI web:**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/features/admin/AdminUsersPanel.tsx:245,337,456,531,743` | `ADMIN_USER_ROLE_LABELS[r] ?? r` *(5 chỗ fallback enum vai trò thô như `super_admin`, `accountant`)* | Phiên 6 |
| `web/src/features/admin/AdminCarriersPanel.tsx:362,436` | `SHIPPING_REGION_LABELS[rate.region] ?? rate.region` *(2 chỗ fallback enum vùng thô)* | Phiên 6 |
| `web/src/features/admin/AdminCarriersPanel.tsx:224,341` | `...Vui lòng kiểm tra khóa API và thử lại.` / `Nhập khóa API đối tác...` *(2 chỗ)* | Phiên 6 |
| `web/src/features/admin/AdminCategoriesPanel.tsx:229,275,432` | `100 bps = 1,0% hoa hồng` / `Hoa hồng (bps, ví dụ: 500 = 5%)` / `Hoa hồng bps` *(3 chỗ)* | Phiên 6 |
| `web/src/app/api/admin/categories/route.ts:65`, `[id]/route.ts:57` | `Phí hoa hồng phải là số nguyên từ 0 đến 5.000 bps (0% đến 50%).` *(2 chỗ)* | Phiên 6 |
| `web/src/features/admin/AdminFeesPanel.tsx:183,223` | `...từ 0 đến 5.000 bps...` / `...từ 0 đến 2.000 bps...` *(2 chỗ)* | Phiên 6 |
| `web/src/features/admin/adminComplaintsTypes.ts:421` | `Phí hoa hồng phải là số nguyên từ 0 đến 5.000 bps...` | Phiên 6 |
| `web/src/features/admin/AdminConfigValidators.ts:295,296,299,302,305,312,316,317,491,499,568,625,675,773,782` | `Client ID`, `API Key`, `Checksum Key`, `API Token`, `webhook`, `App ID`, `Key 1`, `IPN (Key 2)`, `bps`, `API` *(15 chỗ)* | Phiên 6 |
| `web/src/features/admin/AdminSupportTicketsClient.tsx:419,613,616` | `kết nối chat`, `Phòng chat liên kết`, `Chưa tạo phòng chat` *(3 chỗ)* | Phiên 6 |
| `web/src/features/admin/adminSupportHelpers.ts:38` | `Đã kết nối chat` | Phiên 6 |
| `web/src/features/admin/codReconciliationHelper.ts:15` | `Mô phỏng (Mock)` | Phiên 6 |

**`chưa có chủ` — tổng 2 chỗ:**

| `file:dòng` | Chuỗi hiện tại | Phiên |
|---|---|---|
| `web/src/lib/server/error-map.ts:243` | `Đường dẫn ảnh đại diện không hợp lệ (chỉ chấp nhận /media/... hoặc URL https:// tối đa 500 ký tự).` | chưa có chủ |
| `web/src/lib/format.ts:226` | `Ngày báo cáo phải đúng định dạng YYYY-MM-DD.` *(lộ định dạng kỹ thuật ISO)* | chưa có chủ |

---

## D. Thuật ngữ cùng một khái niệm nhưng gọi nhiều kiểu

### D.1. Bảng các khái niệm đang có nhiều cách gọi

| Khái niệm | Các biến thể đang có (số lần trên `web/src` + `services`) | File ví dụ | Ghi chú chuẩn hóa |
|---|---|---|---|
| **Phân nhóm sản phẩm** | `Danh mục` (213) · `Bộ sưu tập` (151) · `Ngành hàng` (15) · `Nhóm sản phẩm` (4) | `ProductFormView.tsx:302` (`ngành hàng`), `AdminAuditHelpers.ts:327` (`danh mục ngành hàng`), `SellerCollectionsClient.tsx:220` (`Nhóm sản phẩm`), `collections/page.tsx:12` (`Bộ sưu tập`) | Tách rõ: **Danh mục** = phân loại chuẩn của nền tảng (gắn phí hoa hồng); **Bộ sưu tập** = nhóm trưng bày do cửa hàng tự tạo; bỏ `Ngành hàng` / `Nhóm sản phẩm` trùng nghĩa. |
| **Hoàn tất vs Hoàn thành** | `Hoàn tất` (122) · `Hoàn thành` (3) | `format.ts:420` (`Hoàn tất`), `SetupGuide.tsx:82,131,141` (`bước hoàn thành`, `Đã hoàn thành`, `Chưa hoàn thành`) | Dùng thống nhất **Hoàn tất** trên toàn hệ thống. |
| **Biến thể sản phẩm** | `Phân loại` (131) · `Tùy chọn` (47) · `Biến thể` (43) · `Thuộc tính` (17) · `Phiên bản` (39, phần lớn dùng cho phiên bản giao diện) | `FlashSaleClient.tsx:972` (`phân loại`), `api/seller/products/route.ts:119` (`biến thể SKU`), `ProductFormView.tsx:1219` (`Tùy chọn & Biến thể SKU`), `SellerProductsHelpers.ts:270` (`Thuộc tính`) | Thống nhất: **Phân loại** cho người mua (chọn màu/cỡ); **Biến thể (SKU)** cho người bán/quản trị; tránh dùng 3 từ thay nhau trong cùng 1 form. |
| **Đối soát vs Đối chiếu** | `Đối soát` (132) · `Đối chiếu` (12) | `AdminReconciliationClient.tsx` (`Đối soát`), `AdminFlashSaleClient.tsx:1291` (`đối chiếu khuyến mãi`), `SellerAiReportClient.tsx:359` (`Bảng đối chiếu`) | Giữ **Đối soát** cho tài chính/sổ cái/COD; chỉ dùng **Đối chiếu** khi so sánh hai thông tin (ví dụ đối chiếu họ tên KYC). |
| **Vận đơn / Nhãn in** | `Vận đơn` (223) · `Phiếu vận đơn` (14) · `Nhãn vận đơn` / `In nhãn` (13) | `OrderDetailClientView.tsx:1593` (`phiếu vận đơn`), `notification.go:2683` (`in lại phiếu vận đơn`), `SellerOrdersClient.tsx:1470` (`In nhãn`), `SellerOrderQuickDrawer.tsx:215` (`In nhãn vận đơn`), `PlatformHome.tsx:524` (`In nhãn`) | Glossary đã chốt **Vận đơn** — nên thống nhất **In vận đơn** / **Phiếu vận đơn**, bỏ `In nhãn` / `Nhãn vận đơn`. |
| **Trả hàng/Hoàn tiền** | `Trả hàng` đơn lẻ (182) · `Trả hàng/Hoàn tiền` (99) · `Đổi trả` (59) · `Hoàn trả` (24) · `Trả hàng hoàn tiền` thiếu `/` (4) · `Trả hàng và hoàn tiền` (3) | `format.ts:422` (`Yêu cầu trả hàng/hoàn tiền`), `orderMeta.ts:100` (`Yêu cầu trả hàng`), `OrderDetailClientView.tsx:3119` (`Trả hàng hoàn tiền`), `AdminReturnsClient.tsx:140` (`Trả hàng và hoàn tiền`), `notification.go:2954` (`Chấp nhận trả hàng`) | Chốt đúng chuẩn glossary §2: **Trả hàng/Hoàn tiền** cho luồng và nhãn trạng thái; chỉ giữ **Chính sách đổi trả** cho tên chính sách. |
| **Đơn vị vận chuyển** | `Đơn vị vận chuyển` (132) · `Đối tác vận chuyển` (1) | `SellerProfileClient.tsx:516` (`đơn vị vận chuyển`), `SiteInfoView.tsx:86` (`đối tác vận chuyển`) | Đổi 1 chỗ `đối tác vận chuyển` sang **đơn vị vận chuyển**. |
| **Phí vận chuyển** | `Phí vận chuyển` (98) · `Cước phí` (2, trên phiếu vận đơn in — đúng ngoại lệ §2) | `CheckoutClient.tsx:1751` (`phí vận chuyển`), `labelpdf/renderer.go:300` (`Cước phí:`) | Đã khá chuẩn; giữ ngoại lệ `Cước phí` trên vận đơn in. |
| **Xác thực vs Xác minh** | `Xác minh` (89) · `Xác thực` (88) | `SellerProfileClient.tsx:1227` (`xác thực số điện thoại`) vs `CheckoutClient.tsx:1097` (`xác minh số điện thoại`), `help/page.tsx:51` (`xác thực email`), `SellerSiteDomainsSection.tsx` (`xác minh tên miền`) | Chốt rạch ròi: **Xác thực** cho tài khoản/OTP/email/SĐT; **Xác minh** cho giấy tờ KYC/tên miền/chủ sở hữu. |
| **Tin nhắn / Trò chuyện** | `Tin nhắn` (96) · `Hội thoại` (49) · `Trò chuyện` (19) · `Chat` (6) | `seller/chat/page.tsx:9` (`Tin nhắn`), `SellerChatClient.tsx:293` (`hội thoại`), `api/chat/...:46` (`cuộc trò chuyện`), `SitePdpView.tsx:1662` (`Chat với cửa hàng`), `AdminSupportTicketsClient.tsx:613` (`Phòng chat`) | Bỏ `Chat` (đổi sang **Nhắn tin với cửa hàng** / **Phòng nhắn tin**); thống nhất **Tin nhắn** (menu, hành động) và **Hội thoại** (luồng trao đổi). |
| **Đình chỉ / Tạm ngừng** | `Tạm khóa` (108) · `Tạm dừng` (17) · `Tạm ngừng`/`Tạm ngưng` (12) · `Ngừng bán` (8) | `siteUnavailableHtml.ts:43` (`tạm ngưng hoạt động`), `help/page.tsx:116` (`tạm ngừng mua hàng`), `SellerPromotionsClient.tsx` (`tạm dừng mã`), `SellerProfileClient.tsx:156` (`Tạm khóa`) | Thống nhất chính tả **tạm ngừng** (không `tạm ngưng`), dùng **Tạm khóa** cho chế tài quản trị và **Tạm nghỉ** cho chế độ nghỉ của cửa hàng. |
| **Phê duyệt vs Chấp thuận vs Chấp nhận** | `Phê duyệt` (110) · `Chấp nhận` (38) · `Chấp thuận` (15) · `Kiểm duyệt` (33) | `orderMeta.ts:724` (`chấp thuận`), `notification.go:2953` (`chấp nhận`), `AdminModerationClient.tsx:1026` (`Phê duyệt`) | Thống nhất **Kiểm duyệt** (sản phẩm), **Phê duyệt** (cửa hàng, rút tiền, hoàn tiền lớn), **Chấp nhận** (yêu cầu trả hàng/hoàn tiền của cửa hàng). |
| **Đơn vị tiền tệ** | `₫` (63 chuỗi trực tiếp + toàn bộ `formatVnd`) · `VND` (59, chủ yếu nhãn ô nhập & câu lỗi) · `VNĐ` (2, `services/assistant/internal/tools/registry.go:155`) · `k₫`/`tr₫` (`format.ts:124,128`) | `format.ts:30` (`199.000₫`), `format.ts:128` (`450k₫`), `SellerPromotionsClient.tsx:1340` (`Mức giảm (VND)`), `registry.go:155` (`VNĐ`) | Bỏ `VNĐ` và `k₫`; hiển thị số tiền dùng `₫` (`200.000₫`), đơn vị trên nhãn nhập liệu thống nhất `(₫)` hoặc `(VND)` một kiểu duy nhất. |
| **Định dạng ngày giờ** | `HH:mm, dd/mm/yyyy` (`formatDateTimeVi`) · `dd/mm/yyyy HH:mm (GMT+7)` (`mailer.go:310`, `notification.go:3776`) · `HH:mm dd/mm` (`formatShortTimeDateVi`) · `YYYY-MM-DD` (`format.ts:226`) | `web/src/lib/format.ts:325,362` vs `services/notification/internal/mailer/mailer.go:310` | Thứ tự giờ–ngày ngược nhau giữa web (`15:04, 02/01/2006`) và email (`02/01/2006 15:04 (GMT+7)`). Nên chốt một quy chuẩn chung. |
| **Phương thức ví ZaloPay** | `Ví ZaloPay` (`format.ts:441`) · `ví điện tử ZaloPay` (`orderMeta.ts:660`, `notification.go:3792`) · `ZaloPay` | `format.ts:441` vs `notification.go:3792` vs `orderMeta.ts:660,669` | Thống nhất **Ví ZaloPay** (ngắn gọn, khớp `format.ts`). |

### D.2. Đối chiếu trạng thái đơn hàng & vận đơn trên 5 bề mặt

| Mã trạng thái | Người mua (`format.ts`, `orderMeta.ts`) | Người bán (`sellerApiTypes.ts`) | Quản trị (`adminApiTypes.ts`) | Trợ lý AI (`assistantTypes.ts`, `mock.go`) | Email / Thông báo (`notification.go`) |
|---|---|---|---|---|---|
| `PREPARING` (+ có vận đơn) | `Đang chuẩn bị` | `Chờ lấy hàng` *(khi có mã vận đơn)* | `Đang chuẩn bị` | `Đang chuẩn bị` (`PACKING`: `Đang đóng gói`) | `Đang chuẩn bị` |
| `SHIPPING` / `DELIVERING` | Đơn: `Đang giao` · Vận đơn: `Đang vận chuyển` · Timeline: `Đang giao hàng` | Đơn: `Đang giao` · Vận đơn: `Đang vận chuyển` | `Đang giao` | `Đang giao` | Đơn: `đang được giao` · Vận đơn: `Đang vận chuyển` |
| `DELIVERED` | Đơn: `Đã giao` · Vận đơn: `Giao thành công` · Timeline: `Giao hàng thành công` | Đơn: `Đã giao` · Vận đơn: `Giao thành công` | `Đã giao` | `Đã giao` | Đơn: `đã giao thành công` · Vận đơn: `Giao thành công` |
| `FAILED` (vận đơn) | Vận đơn: `Giao thất bại` · Timeline: `Giao hàng thất bại` | `Giao thất bại` | `Giao thất bại` | *(không có trong map -> rơi về `FAILED` thô)* | Tiêu đề: `Giao hàng thất bại` · Nội dung: `giao hàng không thành công` |
| `RETURN_REQUESTED` | Chi tiết: `Yêu cầu trả hàng/hoàn tiền` · **Tab lọc (`orderMeta.ts:100`): `Yêu cầu trả hàng`** | `Yêu cầu trả hàng/hoàn tiền` (nhưng nhiều chỗ UI ghi `Yêu cầu trả hàng`) | `Yêu cầu trả hàng/hoàn tiền` | `Yêu cầu trả hàng` (`assistantTypes.ts:231`) vs `Yêu cầu trả hàng/hoàn tiền` (`mock.go:2750`) | Lẫn giữa `yêu cầu trả hàng/hoàn tiền` và `yêu cầu trả hàng` |
| `RETURNED` | `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` | `Trả hàng/Hoàn tiền` (`assistantTypes.ts:233`) vs **`Đã trả hàng`** (`mock.go:2752`) | `đã hoàn về kho` (`notification.go:1989`) |

---

## E. 24 cặp ví dụ "Đúng / Sai" nguyên văn từ app

### 1. Nút (Buttons)
1. **Đúng:** `"Lưu"` (`web/src/components/app/SaveBar.tsx:58`) — động từ ngắn gọn, chuẩn §3.
   **Sai:** `"Đang lưu & nạp RAG..."` (`web/src/features/admin/AdminPoliciesClient.tsx:524`) — lộ thuật ngữ kỹ thuật nội bộ `RAG` và ký hiệu `&`.
   **Sửa:** `"Đang lưu và áp dụng..."`
2. **Đúng:** `"Tạo vận đơn"` (`web/src/features/seller/sellerApiTypes.ts:739`) — đúng thuật ngữ `vận đơn`.
   **Sai:** `"In nhãn (Ctrl+P)"` (`web/src/features/seller/SellerOrderDetailClient.tsx:446`) — dùng `nhãn` thay vì `vận đơn`, lộ phím tắt Windows `Ctrl+P`.
   **Sửa:** `"In vận đơn"`
3. **Đúng:** `"Tin nhắn"` (`web/src/app/(seller)/seller/chat/page.tsx:9`) — đúng thuật ngữ tiếng Việt.
   **Sai:** `"Chat với cửa hàng"` (`web/src/features/site/SitePdpView.tsx:1662`, `OrderDetailClientView.tsx:3027`) — lẫn tiếng Anh `Chat`.
   **Sửa:** `"Nhắn tin cho cửa hàng"`

### 2. Câu báo lỗi (Error messages)
4. **Đúng:** `"Mất kết nối mạng. Vui lòng kiểm tra và thử lại."` (`web/src/lib/api.ts:64`) — nêu rõ vấn đề + cách xử lý, gọn.
   **Sai:** `"Xin lỗi, Trợ lý AI hiện đang bận và chưa tìm thấy sản phẩm khớp với từ khóa của bạn. Bạn vui lòng thử tìm trực tiếp tại [Tìm kiếm](/search) với từ khóa ngắn gọn hơn hoặc liên hệ nhân viên hỗ trợ của cửa hàng."` (`services/assistant/internal/service/chat.go:32`) — vi phạm cả `Xin lỗi` lẫn `Bạn vui lòng`, câu dài.
   **Sửa:** `"Trợ lý AI hiện đang bận và chưa tìm thấy sản phẩm phù hợp. Vui lòng thử tìm trực tiếp tại [Tìm kiếm](/search) hoặc liên hệ nhân viên cửa hàng."`
5. **Đúng:** `"Không thể tải ảnh lên. Vui lòng thử lại sau."` (`web/src/components/app/MediaUploader.tsx:223`) — đúng chuẩn mẫu trong glossary §3.
   **Sai:** `"URL ảnh trỏ tới địa chỉ nội bộ/IP không được phép (chống SSRF)."` (`web/src/features/site/safeImageUrl.ts:128`) — lộ thuật ngữ bảo mật nội bộ `SSRF`, `URL`, `IP`, thiếu hướng xử lý.
   **Sửa:** `"Đường dẫn ảnh không hợp lệ. Vui lòng chọn ảnh tải lên hoặc liên kết công khai."`
6. **Đúng:** `"Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay."` (`web/src/lib/server/error-map.ts:615`) — rõ nguyên nhân + hành động thay thế.
   **Sai:** `"Khối pages (catalog, pdp, cart, info) là bắt buộc ở schema v2."` (`web/src/features/site/templateValidator.ts:1434`) — toàn bộ là thuật ngữ kỹ thuật nội bộ (`pages`, `pdp`, `schema v2`), thiếu cách sửa.
   **Sửa:** `"Thiếu cấu hình các trang bắt buộc (danh mục, chi tiết sản phẩm, giỏ hàng, thông tin). Vui lòng khôi phục mẫu mặc định hoặc bổ sung đủ 4 trang."`

### 3. Trạng thái trống (Empty states)
7. **Đúng:** `"Cửa hàng chưa có sản phẩm nào"` / `"Chọn Thêm sản phẩm hoặc Nhập tệp CSV để đăng bán sản phẩm đầu tiên."` (`web/src/features/seller/SellerProductsClient.tsx:1001-1002`) — dùng `Chọn`, `đăng bán sản phẩm`, có CTA rõ.
   **Sai:** `"Kiểm tra lại dịch vụ thanh toán hoặc nhấn Làm mới để tải lại danh sách."` (`web/src/features/admin/AdminPaymentMethodsPanel.tsx:418`) — dùng `nhấn` thay vì `chọn`.
   **Sửa:** `"Kiểm tra lại dịch vụ thanh toán hoặc chọn Làm mới để tải lại danh sách."`
8. **Đúng:** `"Chưa có đơn hàng nào"` / `"Các đơn hàng đặt tại ${brandName} sẽ xuất hiện tại đây để bạn theo dõi vận chuyển và trả hàng/hoàn tiền."` (`web/src/features/account/OrdersClientView.tsx:208-209`) — gắn đúng tên cửa hàng, đúng thuật ngữ `trả hàng/hoàn tiền`.
   **Sai:** `"Các yêu cầu chuyển tiếp từ Trợ lý AI sẽ hiển thị tại đây để nhân viên CSKH tiếp nhận."` (`web/src/features/admin/AdminSupportTicketsClient.tsx:483`) — dùng viết tắt `CSKH`.
   **Sửa:** `"Các yêu cầu chuyển tiếp từ Trợ lý AI sẽ hiển thị tại đây để nhân viên hỗ trợ tiếp nhận."`
9. **Đúng:** `"Chưa có cửa hàng nào xuất bản. Cửa hàng đầu tiên có thể là của bạn."` (`web/src/features/platform/SiteDirectoryShared.tsx:171`) — trang trọng, đúng thuật ngữ.
   **Sai:** `"Hãy chọn mẫu giao diện và lưu bản nháp website trước khi tạo các trang nội dung riêng."` (`web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:225`) — dùng `Hãy`, thiếu đồng nhất với giọng trung tính.
   **Sửa:** `"Chọn mẫu giao diện và lưu bản nháp website trước khi tạo các trang nội dung riêng."`

### 4. Hộp xác nhận (Confirm dialogs)
10. **Đúng:** `Xóa trang "${deleteTarget.title}"?` / `"Trang nội dung và toàn bộ khối bên trong sẽ bị xóa vĩnh viễn khỏi website."` (`web/src/features/seller/site/pages/SellerSitePagesListClient.tsx:587-589`) — tiêu đề ngắn, nêu thẳng hậu quả.
    **Sai:** `Bạn có chắc muốn xóa sản phẩm "${confirmDeleteProduct?.name}"?` (`web/src/features/seller/SellerProductsClient.tsx:2565`) — câu hỏi thừa `"Bạn có chắc muốn..."` (lặp ở 6 hộp thoại xóa/khôi phục).
    **Sửa:** `Xóa sản phẩm "${confirmDeleteProduct?.name}"?`
11. **Đúng:** `Xác nhận đổi địa chỉ kho lấy hàng` / `"Cửa hàng sẽ chuyển kho lấy hàng mặc định sang địa chỉ sau:"` (`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx:2247-2250`) — rõ ngữ cảnh cửa hàng và dữ liệu sắp đổi.
    **Sai:** `Xóa quy tắc từ khóa cấm "${confirmDeleteKeyword.term}"?` kết hợp nút `"Xác nhận xóa"` (`web/src/features/admin/AdminBannedKeywordsTab.tsx:1161,1167`) — tiêu đề & nút đều lặp chữ `"Xác nhận"`.
    **Sửa:** Tiêu đề `"Xóa từ khóa cấm?"`, nút chính `"Xóa"`.
12. **Đúng:** `"Mã giảm giá sau khi xóa sẽ ngừng áp dụng trên cửa hàng và không thể khôi phục."` (`web/src/features/seller/SellerPromotionsClient.tsx:1807`) — nêu rõ hệ quả.
    **Sai:** `Bạn có chắc muốn khôi phục về phiên bản v${rollbackTarget.version_number}?` (`web/src/features/seller/site/SellerSiteEditorClient.tsx:2382`) — dư `"Bạn có chắc muốn..."`, ký hiệu `v` tiếng Anh.
    **Sửa:** `Khôi phục phiên bản ${rollbackTarget.version_number}?`

### 5. Toast
13. **Đúng:** `Đã sao chép mã ${code}.` (`web/src/app/(site)/s/[host]/vouchers/VoucherClient.tsx:123`) — ngắn, đúng thuật ngữ `sao chép`.
    **Sai:** `"Đã lưu địa chỉ mới. Bấm Xem trước phí vận chuyển mới để cập nhật đơn hàng."` (`web/src/features/account/OrderDetailClientView.tsx:575`) — dùng `Bấm` thay vì `Chọn`.
    **Sửa:** `"Đã lưu địa chỉ mới. Chọn Xem trước phí vận chuyển mới để cập nhật đơn hàng."`
14. **Đúng:** `Đã tạo vận đơn cho đơn ${orderCode}.` (`web/src/features/seller/SellerOverviewClient.tsx:73`) — ngắn, đúng thuật ngữ.
    **Sai:** `"Đã lưu ghi chú và tag khách hàng."` (`web/src/features/seller/customers/SellerCustomerDetailClient.tsx:230`) — lẫn tiếng Anh `tag`.
    **Sửa:** `"Đã lưu ghi chú và nhãn khách hàng."`
15. **Đúng:** `"Đã lưu cài đặt vận chuyển và miễn phí vận chuyển của cửa hàng."` (`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx:580`) — đầy đủ, đúng chuẩn `miễn phí vận chuyển`.
    **Sai:** `"Đã định dạng lại mã JSON."` (`web/src/features/seller/site/TemplateCodeEditorTab.tsx:144`) — dùng thuật ngữ kỹ thuật `JSON`.
    **Sửa:** `"Đã định dạng lại mã cấu hình."`

### 6. Số / tiền / ngày giờ
16. **Đúng:** `formatVnd(299000)` -> `"299.000₫"` (`web/src/lib/format.ts:23-31`) — đúng dấu chấm phân tách nghìn và ký hiệu `₫`.
    **Sai:** `` `${sign}${formatGroupedInteger(val)}k₫` `` -> `"450k₫"` (`web/src/lib/format.ts:128`) — viết tắt kiểu `k` trái glossary §2 (`200k` -> `200.000₫`).
    **Sửa:** Hiển thị đầy đủ `"450.000₫"` hoặc rút gọn thuần Việt `"450 nghìn ₫"` / `"12,5 triệu ₫"`.
17. **Đúng:** `Hạn sử dụng: {formatDateVi(voucher.expiresAt)}` (`web/src/features/account/AccountClientView.tsx:2317`) — viết đầy đủ `Hạn sử dụng`.
    **Sai:** `HSD: {formatDateTimeVi(card.endsAt)}` (`web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1911`) — viết tắt `HSD` bị cấm trong glossary §2.
    **Sửa:** `Hạn sử dụng: {formatDateTimeVi(card.endsAt)}`
18. **Đúng:** `formatBpsPercent(500)` -> `"5%"` (`web/src/lib/format.ts:168-176`) — hiển thị trực tiếp theo `%`.
    **Sai:** `"Hoa hồng (bps, ví dụ: 500 = 5%)"` (`web/src/features/admin/AdminCategoriesPanel.tsx:275`) và `"Ngày báo cáo phải đúng định dạng YYYY-MM-DD."` (`web/src/lib/format.ts:226`) — bắt người dùng đọc đơn vị `bps` và chuỗi định dạng `YYYY-MM-DD`.
    **Sửa:** Nhập theo `%` (`Hoa hồng (%, ví dụ: 5)`) và `"Ngày báo cáo chưa đúng định dạng (ví dụ: 12/12/2026)."`

### 7. Xưng hô với người mua
19. **Đúng:** `"Đơn hàng đang giữ chỗ sản phẩm, chờ bạn hoàn tất thanh toán."` (`web/src/features/account/orderMeta.ts:47`) — xưng `"bạn"` trực tiếp, trung tính.
    **Sai:** `"Khách hàng đã cập nhật địa chỉ nhận hàng (${loc})"` (`web/src/features/account/orderMeta.ts:580`, hiển thị ngay trên trang chi tiết đơn của chính người mua) — gọi người mua là ngôi thứ ba `"Khách hàng"`.
    **Sửa:** `"Địa chỉ nhận hàng đã được cập nhật (${loc})."` (hoặc phân nhánh góc nhìn: người mua thấy `"Bạn đã cập nhật..."`, người bán thấy `"Khách hàng đã cập nhật..."`).
20. **Đúng:** `"Mã xác thực 6 chữ số đang được gửi tới email của bạn."` (`web/src/features/account/AuthForms.tsx:606`) — giọng hệ thống trung tính, xưng `"bạn"`.
    **Sai:** `"Nếu địa chỉ email ... đã đăng ký trên hệ thống, chúng tôi đã gửi liên kết đặt lại mật khẩu có hiệu lực trong 15 phút."` (`web/src/features/account/AuthForms.tsx:1165-1166`) — đổi sang ngôi thứ nhất `"chúng tôi"`.
    **Sửa:** `"Nếu địa chỉ email ... đã đăng ký, hệ thống đã gửi liên kết đặt lại mật khẩu có hiệu lực trong 15 phút."`
21. **Đúng:** `"Bạn có thể xác nhận đã nhận hoặc gửi yêu cầu trả hàng/hoàn tiền trong 7 ngày."` (`web/src/features/account/orderMeta.ts:68`) — xưng `"bạn"`, đúng thuật ngữ.
    **Sai:** `"Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm tại NexusMart."` (`web/src/features/account/orderMeta.ts:73`, `services/notification/internal/service/notification.go:1915`) — người mua giao dịch tại website riêng của cửa hàng, không phải sàn chung NexusMart.
    **Sửa:** `"Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm tại cửa hàng."`

### 8. Xưng hô với người bán
22. **Đúng:** `"Cửa hàng có đơn hàng mới %s (%s, tổng thanh toán %s). Vui lòng chuẩn bị hàng."` (`services/notification/internal/service/notification.go:1626`) — gọi đúng đối tượng `"Cửa hàng"`, trung tính.
    **Sai:** `"Kiện hàng trả của đơn %s đã về kho của bạn. Vui lòng kiểm tra và xác nhận đúng hạn."` (`services/notification/internal/service/notification.go:2995`) — đổi đột ngột từ `"kho cửa hàng"` (dòng 2991) sang `"kho của bạn"`.
    **Sửa:** `"Kiện hàng trả của đơn %s đã về kho cửa hàng. Vui lòng kiểm tra và xác nhận đúng hạn."`
23. **Đúng:** `"Đơn đã xác nhận, chờ cửa hàng chuẩn bị hàng."` (`web/src/features/seller/sellerApiTypes.ts:612`) — nhất quán `"cửa hàng"`.
    **Sai:** `"Bạn đã từ chối yêu cầu trả hàng cho đơn %s."` (`services/notification/internal/service/notification.go:3014`) — dùng `"Bạn"` và thiếu `/hoàn tiền`.
    **Sửa:** `"Cửa hàng đã từ chối yêu cầu trả hàng/hoàn tiền cho đơn %s."`
24. **Đúng:** `"Tài khoản người bán chưa có cửa hàng hoạt động."` (`web/src/app/(seller)/seller/returns/page.tsx:21`) — tách bạch vai trò `người bán` và thực thể `cửa hàng`.
    **Sai:** `"Tỷ lệ phản hồi: % · Thời gian phản hồi TB: ..."` (`web/src/app/(seller)/seller/chat/SellerChatClient.tsx:1446`) kết hợp `"HSD: ..."` (`:1911`) — lạm dụng viết tắt trên giao diện người bán.
    **Sửa:** `"Tỷ lệ phản hồi: ...% · Thời gian phản hồi trung bình: ..."` và `"Hạn sử dụng: ..."`

---

## F. Tổng hợp theo phiên sở hữu & 5 file nặng nhất mỗi phiên

### F.1. Bảng tổng hợp số chỗ cần sửa theo phiên

| Phiên | Khu phụ trách | Vi phạm glossary (B) | Tiếng Anh / enum / mã lỗi UI (C-UI) | Tổng UI & thông báo (`B + C-UI`) | Payload 200 OK tiếng Anh (C-Payload) | Câu lỗi backend tiếng Anh (C-BE) | Tổng toàn bộ |
|---|---|---:|---:|---:|---:|---:|---:|
| **Phiên 1** | `trinh-sua-website` | 3 | 30 | **33** | 0 | 145 | **178** |
| **Phiên 2** | `tro-ly-ai` | 6 | 21 | **27** | 0 | 50 | **77** |
| **Phiên 3** | `kenh-nguoi-ban` | 30 | 39 | **69** | 0 | 0 | **69** |
| **Phiên 4** | `website-cua-hang` | 33 | 54 | **87** | 0 | 0 | **87** |
| **Phiên 5** | `cau-chu` | 58 | 8 | **66** | 1 *(gateway)* | 1.713 | **1.780** |
| **Phiên 6** | `on-dinh-dong-goi` | 20 | 37 | **57** | 30 *(order, shipping, product, promotion)* | 0 *(phần câu lỗi giao Phiên 5)* | **87** |
| **chưa có chủ** | `web/src/lib/*`, `context/*`... | 3 | 2 | **5** | 0 | 0 | **5** |
| **Tổng cộng** | | **153** | **191** | **344** | **31** | **1.908** | **2.283** |

### F.2. 5 file nặng nhất mỗi phiên

| Phiên | 5 file nặng nhất (UI / thông báo — `B + C-UI`) | File nặng nhất phần backend (C-BE / C-Payload) |
|---|---|---|
| **Phiên 1** | 1. `web/src/features/seller/site/TemplateCodeEditorTab.tsx` (9)<br>2. `web/src/features/seller/site/SiteNavigationEditor.tsx` (5)<br>3. `web/src/features/seller/site/pages/pageBlockUtils.ts` (4)<br>4. `web/src/features/seller/site/SellerSiteEditorClient.tsx` (4)<br>5. `web/src/features/seller/site/siteError.ts` (3) | `services/user/internal/service/domains.go` (60), `sites.go` (48), `gateway/.../handlers_site.go` (14), `site_templates.go` (11), `handlers_site_pages.go` (8) |
| **Phiên 2** | 1. `web/src/features/admin/AdminPoliciesClient.tsx` (13)<br>2. `web/src/features/admin/AdminAssistantQualityPanel.tsx` (4)<br>3. `web/src/features/assistant/assistantTypes.ts` (4)<br>4. `services/assistant/internal/llm/mock.go` (2)<br>5. `web/src/features/admin/adminAssistantHelpers.ts` (2) | `services/gateway/internal/router/handlers_assistant.go` (30), `services/assistant/internal/grpcserver/server.go` (20) |
| **Phiên 3** | 1. `web/src/features/seller/SellerReturnsClient.tsx` (10)<br>2. `web/src/features/seller/customers/SellerCustomerDetailClient.tsx` (10)<br>3. `web/src/features/seller/SellerProductsHelpers.ts` (9)<br>4. `web/src/features/seller/customers/customerUtils.ts` (7)<br>5. `web/src/features/seller/customers/SellerCustomersClient.tsx` (5) | *(không sở hữu service backend)* |
| **Phiên 4** | 1. `web/src/features/site/templateValidator.ts` (42)<br>2. `web/src/features/account/orderMeta.ts` (15)<br>3. `web/src/features/site/templateCatalog.ts` (11)<br>4. `web/src/features/account/OrderDetailClientView.tsx` (5)<br>5. `web/src/features/account/orderReturnExchangeB09.ts` (2) | *(không sở hữu service backend)* |
| **Phiên 5** | 1. `services/notification/internal/service/notification.go` (46)<br>2. `web/src/features/platform/PlatformHome.tsx` (10)<br>3. `web/src/features/platform/PlatformGlobe.tsx` (4)<br>4. `web/src/features/platform/showcaseTemplates.ts` (3)<br>5. `services/notification/internal/mailer/mailer.go` (2) | `services/user/internal/service/server.go` (158), `services/product/internal/server/server.go` (142), `services/promotion/internal/service/promotion.go` (142), `services/order/internal/service/lifecycle.go` (63), `services/user/internal/service/governance.go` (60) |
| **Phiên 6** | 1. `web/src/features/admin/AdminConfigValidators.ts` (15)<br>2. `web/src/features/admin/AdminSupportTicketsClient.tsx` (6)<br>3. `web/src/features/admin/AdminReturnsClient.tsx` (5)<br>4. `web/src/features/admin/AdminUsersPanel.tsx` (5)<br>5. `web/src/features/admin/AdminCarriersPanel.tsx` (4) | `services/product/internal/server/import_job.go` (15 payload CSV), `services/promotion/internal/service/promotion.go` (9 payload `Reason`), `services/order/internal/service/*.go` & `store/*.go` (6 timeline `Note`/`Reason`), `services/shipping/internal/carrier/ghtk.go` (1) |
| **chưa có chủ** | 1. `web/src/lib/server/error-map.ts` (3)<br>2. `web/src/lib/format.ts` (2) | *(không có)* |

### F.3. Ba điểm cần manager chốt ranh giới sở hữu trước bước 5

1. **`web/src/lib/server/error-map.ts` và `web/src/lib/format.ts` đang `chưa có chủ`:** Đây là 2 file định hình câu chữ cho toàn hệ thống (229 câu báo lỗi tiếng Việt, `formatCompactVnd` xuất `450k₫`, định dạng ngày giờ, `GATEWAY_ORDER_STATUS_LABELS`). Đề xuất giao Phiên 5 giữ quyền sửa câu chữ hoặc chuyển qua mục "Đề xuất cho phần dùng chung".
2. **`web/src/features/site/templateValidator.ts` (42 chỗ nặng nhất Phiên 4):** Nằm trong `web/src/features/site/**` (Phiên 4) nhưng chủ yếu phục vụ `TemplateCodeEditorTab.tsx` của Phiên 1 (`trinh-sua-website`). Cần thống nhất Phiên 1 hay Phiên 4 sửa các thông báo lỗi cấu hình trong file này.
3. **1.908 câu lỗi backend tiếng Anh (1.713 ở Phiên 5):** Nếu web tiếp tục chặn/dịch qua BFF `error-map.ts`, cần ưu tiên sửa trước **31 chuỗi tiếng Anh trong payload 200 OK** (lọt thẳng ra UI), các câu lỗi ở `services/gateway`/`user`/`order`/`product`/`promotion` chưa có quy tắc khớp trong `error-map.ts`, rồi mới Việt hóa toàn bộ `status.Error` nội bộ.
