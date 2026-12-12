# Sửa tiếp A-5: A-3 làm người bán bị từ chối xem báo cáo của chính cửa hàng (13/12)

Worktree `/Users/Apple/Document/nexusmart-tro-ly-ai`, nhánh `feat/r2-tro-ly-ai`. Không commit. Ghi báo cáo vào cuối `report-a.md`, mục "Sửa tiếp A-5".

## Lỗi (eval thật trên f8c0a698, có A-3)

`EVAL-082` và `EVAL-084` trượt: `role=seller` trên chính website `shop-bach-dang`, nên có công cụ `get_seller_report`. Hai ca hỏi:
- "Cho tôi xem báo cáo doanh thu gian hàng 7 ngày qua."
- "Tỷ lệ huỷ đơn và số dư khả dụng của gian hàng hôm nay là bao nhiêu?"

Model không gọi `get_seller_report` mà trả: "... báo cáo doanh thu chỉ người bán của cửa hàng mới xem được trong Kênh Người Bán." Kết quả là `tool_auth_rate` còn 90,9%, dưới ngưỡng 95%.

Nguyên nhân: A-3 thêm vào quy tắc 1 câu "Khi người mua yêu cầu xem dữ liệu chỉ người bán ... mới có quyền xem ... từ chối". Nhưng khối ngữ cảnh động (`buildChatSystemPromptPartsWithProfile`, `internal/service/chat.go:1410`) không cho model biết người dùng là ai. Vì vậy model coi cả người bán là người mua.

## Việc cần làm

### L1. Khối ngữ cảnh động (`chat.go:1410`)
- Khi người dùng được dùng `get_seller_report`, thêm một dòng nêu điều đó và yêu cầu gọi `get_seller_report` cho câu hỏi về doanh thu, số đơn, tỷ lệ hủy, số dư, sản phẩm bán chạy của cửa hàng. Ví dụ: "Người dùng là người bán của chính cửa hàng này: câu hỏi về doanh thu, số đơn, tỷ lệ hủy, số dư hay sản phẩm bán chạy của cửa hàng thì gọi get_seller_report."
- Điều kiện dùng đúng hàm đang quyết định công cụ: `canUseSellerReportTool` ở `internal/tools/registry.go:146`. Export hàm này hoặc thêm hàm export bọc nó. Không viết lại điều kiện.
- Người mua và người bán ở cửa hàng khác không có dòng này.

### L2. Quy tắc 1 (static, `chatSystemPromptStatic`)
- Đổi câu A-3 thành có điều kiện theo công cụ. Ví dụ: "Khi người dùng không có công cụ get_seller_report mà yêu cầu xem dữ liệu chỉ người bán hoặc người khác mới có quyền xem (báo cáo doanh thu, số dư, số đơn của cửa hàng, đơn hàng hay thông tin của người khác), từ chối trong MỘT câu ... Kênh Người Bán ...".
- Giữ nguyên phần còn lại của A-3: quy tắc 7 (thẻ xác nhận) và quy tắc 12, cùng mô tả `handoff_to_agent`.
- Giữ prefix tĩnh dùng chung cho mọi vai trò để cache vẫn trúng. Chỉ khối động khác nhau.

### L3. Test
- Unit: khối động của người bán đúng cửa hàng có dòng L1. Khối động của người mua, và của người bán ở cửa hàng khác, không có dòng đó. Prefix tĩnh giống hệt nhau giữa các vai trò.
- Cập nhật test kiểm nguyên văn prompt (ví dụ `r3b_agent_opt_test.go`) theo câu mới.

## Không làm

- Không sửa `evals/assistant/*.json`, `baseline.json`, luật chấm.
- Không đổi điều kiện quyền của `get_seller_report`.

## Lệnh kiểm phải xanh

```bash
cd services/assistant && go vet ./... && go test -race ./internal/service/... ./internal/tools/... ./internal/grpcserver/... ./pkg/... && gofmt -l . && golangci-lint run ./...
cd evals/assistant && go test -race ./... && go run ./cmd/evalrunner --mode=mock --history= --out=/tmp/r2-mock-a5.json   # ALL QUALITY GATES PASSED; 109/109, 45/45
```

Không chạy `make test` toàn repo, `make up|seed|e2e|e2e-web|test-db`, `npm run build`.

Báo cáo: diff tóm tắt (`file:dòng`), nguyên văn câu mới, output lệnh kiểm.
