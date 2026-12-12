# T28: L-17, báo cho nhân viên khi khiếu nại trả hàng chuyển ESCALATED hoặc phiếu hỗ trợ chưa ai nhận

Đọc `CHUNG.md` cùng thư mục trước. Thư mục làm việc: `/Users/Apple/nm-snap/odg-l17` (git worktree, detached HEAD,
nhánh gốc `feat/r2-on-dinh-dong-goi`). Không commit.

## Lỗi

Mã L-17, mức P1, xem `docs/research/on-dinh-dong-goi/loi.md`. Phân tích đã xác nhận nằm ở
`/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/handoff-ket-qua.md`, mục 2.

1. **Trả hàng ESCALATED.** Người bán từ chối, người mua khiếu nại; hoặc người bán tranh chấp hàng trả về; hoặc
   hoàn tiền lớn bị từ chối. Khi `order.return_updated` có `status = ESCALATED`, `buildReturnUpdatedPlan`
   (`services/notification/internal/service/notification.go` khoảng 2843-2886) chỉ tạo người nhận `buyer` và
   `seller`. Không nhân viên nào được báo, dù câu gửi người mua ghi "đã chuyển tới quản trị viên xem xét".
2. **Phiếu hỗ trợ chưa ai nhận.** Với `assistant.handoff.created`, khi `assigned_to` rỗng
   (`notification.go` khoảng 1350-1470, `makeStaffDelivery`), không nhân viên nào được báo.

## Hợp đồng đã chốt

- **RPC mới trong `proto/nexusmart/user/v1`:**
  `rpc ListStaffByCapability(ListStaffByCapabilityRequest) returns (ListStaffByCapabilityResponse)`.
  - Request: `string capability = 1;`
  - Response: `repeated string user_ids = 1;`
  - Trả user_id của tài khoản nhân viên đang hoạt động (không bị khoá hay xoá) có vai trò thuộc
    `auth.CapabilityRoles(capability)` (`pkg/common/auth/capabilities.go:198`).
  - Capability không tồn tại: `InvalidArgument`.
  - Giới hạn 200 kết quả, sắp theo user_id.
- **Allowlist:** chỉ token service của `notification-service` được gọi. Thêm vào `internalRPCs` trong
  `pkg/common/auth/auth.go`. Người dùng thường bị `PermissionDenied`.
- **Người nhận:**
  - ESCALATED: mọi nhân viên có `returns.resolve`. Link `/admin/returns` (dùng link chi tiết nếu route admin
    hiện có hỗ trợ; kiểm `web/src/app/(admin)`).
  - Phiếu chưa ai nhận: mọi nhân viên có `support_tickets.write`. Link giữ `staffLink` hiện có.
  - Bỏ người nhận trùng với người mua hoặc chủ shop của chính sự kiện.
- **Kênh:** giống `makeStaffDelivery` hiện có (in-app category system, cùng cách push hiện có). Không thêm email
  cho nhân viên. DedupKey riêng cho từng người nhận, theo `event_id`, để NATS gửi lại không tạo bản trùng.
- **Lỗi khi gọi user:** xử lý giống cách code hiện tại xử lý lỗi `GetShopOwner` hoặc `GetUserContact` trong cùng
  luồng (trả lỗi để NATS thử lại, hoặc ghi log rồi bỏ qua; chọn đúng theo tiền lệ và nêu `file:dòng` trong báo
  cáo). Không được làm mất thông báo của người mua hay người bán khi gọi user lỗi.
- **Chữ** theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Ví dụ ESCALATED: tiêu đề "Khiếu nại trả hàng cần xử
  lý", nội dung có mã đơn và mã yêu cầu trả hàng. Không viết kiểu quảng cáo.

## Thứ tự làm

1. Sửa proto, chạy `make proto`, cập nhật `docs/contracts.md` (bảng RPC của user, allowlist nội bộ, người nhận của
   `order.return_updated` ESCALATED và `assistant.handoff.created`).
2. Viết `services/user`: store query cho nhân viên theo danh sách vai trò, handler gRPC.
   - Nếu `services/user` dùng sqlc thì sửa `queries/*.sql` rồi chạy `sqlc generate`.
   - Test unit cho handler: capability sai, lọc tài khoản bị khoá, giới hạn số kết quả, phân quyền.
3. Viết `services/notification`: method mới trong `internal/userclient` (interface `Resolver`), người nhận mới
   trong `buildReturnUpdatedPlan` và nhánh handoff chưa ai nhận.
   - Test đỏ trước, xanh sau:
     - ESCALATED tạo delivery cho từng nhân viên;
     - trạng thái khác ESCALATED không gọi RPC;
     - handoff có `assigned_to` giữ hành vi cũ;
     - handoff chưa ai nhận báo cho nhóm `support_tickets.write`;
     - gửi lại event không tạo bản trùng;
     - lỗi user xử lý đúng như đã chọn.
   - Sửa các fake `Resolver` trong test hiện có cho biên dịch được.
4. Nếu `services/user` có test Postgres (`make test-db`), thêm một test cho query mới. Manager sẽ chạy test-db.

## Kiểm tra phải xanh

- `make proto`, `buf lint`.
- `pkg/common`, `services/user`, `services/notification`: `gofmt -l .` rỗng, `golangci-lint run ./...`,
  `go test -race ./...`.
- Module nào khác phải biên dịch lại vì `gen/go` đổi thì chạy `go build ./...` ở module đó.
- Không chạy docker, `make test-db`, `make e2e`.

## Báo cáo

Ghi vào `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t28-l17-report.md`:
- danh sách file đã đổi;
- quyết định xử lý lỗi kèm `file:dòng` tiền lệ;
- test đỏ rồi xanh;
- kết quả từng lệnh kiểm tra;
- phần chưa xong, nếu có.
