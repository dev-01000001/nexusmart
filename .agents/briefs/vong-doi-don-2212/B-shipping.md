# Luồng B: shipping, kiện hàng thất lạc/hư hỏng

Đọc `CHUNG.md` trước. Hiện `MapCarrierStatus` (`internal/carrier/carrier.go:267`) gộp `damage`, `lost` vào `failed`, nên người mua vẫn yêu cầu giao lại được một kiện đã mất.

1. Hàm thuần `ExceptionKind(rawStatus string) string` trong `internal/carrier`: `lost` → `LOST`, `damage` → `DAMAGED`, còn lại rỗng. Đối chiếu tài liệu trạng thái công khai của GHN; KHÔNG đoán nghĩa mã số GHTK. Nếu tài liệu GHTK chính thức ghi rõ mã nào là thất lạc/hư hỏng thì thêm và dẫn link trong báo cáo, không thì để nguyên.
2. `exception_kind` (hợp đồng 3) suy từ sự kiện mới nhất của vận đơn khi trạng thái là `failed`; vận đơn chạy tiếp (`delivering`, `delivered`…) thì về rỗng. Không thêm cột DB nếu suy được từ `shipment_events`. Trả ở `GetShipment` (proto → `handlers_shipping.go`) và payload `shipment.updated`.
3. `RequestRedelivery` từ chối khi có `exception_kind`, trước khi gọi hãng, bằng `ErrRedeliveryNotAllowed` với lời tiếng Việt: "Kiện hàng bị thất lạc hoặc hư hỏng nên không thể giao lại. Vui lòng liên hệ cửa hàng." Kiểm lỗi này đi qua gateway tới client vẫn là 409.
4. Mô tả mặc định (`StatusDescriptionVI`/`ResolveDescriptionVI`) dùng chữ ở hợp đồng 3 khi hãng không gửi mô tả tiếng Việt; mô tả này chảy sang dòng thời gian của đơn qua `shipment.updated`.

KHÔNG đổi enum trạng thái, KHÔNG đổi `CanTransitionStatus`, KHÔNG đụng chế độ mock của hãng.

Test: ánh xạ; giao lại bị chặn với `lost`/`damage` và vẫn được với `delivery_fail`; payload; vận đơn hồi phục về rỗng.
Lệnh xanh: `buf lint`; `go test -race ./...`, `golangci-lint run ./...` trong `services/shipping` và `services/gateway`; test PG shipping.
