# W2-0a — Hợp đồng đợt 2: proto + gen/go + phân loại auth + docs/contracts.md

Đọc trước: `.agents/briefs/shopify-e2e/common.md`, `AGENTS.md`, skill `add-rpc`, và **nguồn sự thật duy nhất**
`.runs/shopify-e2e/wave2-contract-v2.md` (đọc §2, §4, §9 — §9 ghi đè mọi chỗ mâu thuẫn).

## Phạm vi ĐƯỢC sửa (ngoài danh sách này cấm đụng)
- `proto/nexusmart/order/v1/order.proto`, `proto/nexusmart/product/v1/product.proto`, `proto/nexusmart/user/v1/user.proto`
- `gen/go/**` — CHỈ qua `make proto` (không sửa tay)
- `pkg/common/auth/auth.go`, `pkg/common/auth/grpc_trust_test.go`
- `docs/contracts.md`

CẤM: `services/**` (kể cả gateway), `web/**`, `tests/**`, migration. Một phiên khác đang sửa `web/**` và chuỗi hiển thị trong `services/**` trên CÙNG
working tree và chạy `make lint`/`make test` của họ — mọi trạng thái bạn để lại phải build được. Không `git add/commit/stash/checkout/reset`.
Không chạy `make e2e`, `make e2e-web`, `make test-db`, `make up`, docker.

## Thứ tự bắt buộc (giữ cửa sổ đỏ ngắn nhất cho gate của phiên kia)
Soạn xong CẢ 3 file proto + `auth.go` + `grpc_trust_test.go` TRƯỚC, rồi mới chạy `make proto`, rồi chạy ngay `cd pkg/common && go test -race ./...`.
Giữa `make proto` và lúc `auth.go` cập nhật, `TestAllGoServiceRPCsAreClassified` sẽ đỏ — không được để trạng thái đó kéo dài. Cấm `gofmt -w .`,
`goimports -w`, `golangci-lint --fix`, `prettier --write` trên thư mục; chỉ format đúng file bạn sửa. Manager so hash mọi file trước/sau.
`GetShopCustomerResponse.recent_orders` dùng `ShopCustomerOrderSummary` (§9.4), KHÔNG dùng `Order`.

## Việc
1. Thêm đúng message/enum/RPC ở §2.2 (order, 3 RPC), §2.3 (product, 6 RPC), §2.4 (user, 9 RPC). Không sửa message cũ, không đổi số trường cũ.
   Theo phong cách file hiện có (comment, thứ tự, `google.protobuf.Timestamp`). `buf lint` phải sạch.
2. `make proto` (buf lint + generate vào `gen/go` + `go mod tidy`).
3. Phân loại 18 RPC trong `pkg/common/auth/auth.go` đúng bảng §2.5 (4 RPC vào `publicRPCs`: product `GetCollection`, `ListCollections`; user
   `GetPublicSitePageByHost`, `ListPublicSitePagesByHost`; 14 RPC còn lại vào `internalRPCs` với giá trị `false` — không RPC nào nhận token service).
   Cập nhật `grpc_trust_test.go` (`expectedPublicRPCs`, `userOnlyInternalRPCs`, tổng số) để `TestAllGoServiceRPCsAreClassified` và
   `TestGRPCInterceptorContractAllowlist` xanh.
4. `docs/contracts.md`: thêm các bảng REST §4.1 (khách hàng — vào mục order), §4.2 (bộ sưu tập — mục product), §4.3 (trang nội dung — mục
   user/site), mã lỗi §4.4, ghi `navigation`/`seo` trong `ConfigV2`. Đúng định dạng bảng sẵn có của file. Ghi chú ngắn "đợt 2 — gateway triển khai ở
   P3" cạnh các route chưa có handler.

## Lệnh kiểm phải xanh (dán phần cuối output vào báo cáo)
- `make proto` exit 0; `git diff --stat -- gen/go` chỉ đụng `order/`, `product/`, `user/` (+ go.sum nếu tidy).
- `cd pkg/common && go test -race ./...`
- Phần Go của `make lint` + `make test` (KHÔNG chạy phần Rust: `services/payment` đang có swarm khác sửa và không dùng `gen/go`):
  `buf lint`, rồi với mỗi module trong `GO_MODULES` của `Makefile` (`pkg/common gen/go services/{gateway,user,product,cart,promotion,order,shipping,notification,search,chat,assistant} tools/catalog-gen evals/assistant`):
  `gofmt -l <mod>` rỗng, `(cd <mod> && golangci-lint run -c ../../.golangci.yml ./... && go test -race ./...)` (đường dẫn `-c` tính theo độ sâu
  module). Nếu đỏ ở file KHÔNG thuộc phạm vi của bạn mà nguyên nhân không phải thay đổi của bạn (phiên khác đang sửa dở): chạy lại module đó một
  lần, vẫn đỏ thì ghi rõ module + lỗi trong báo cáo, KHÔNG sửa file ngoài phạm vi.

## Báo cáo cuối
Danh sách file đã sửa, số RPC theo từng map, output kiểm, chỗ lệch so với hợp đồng (nếu có, kèm lý do).
