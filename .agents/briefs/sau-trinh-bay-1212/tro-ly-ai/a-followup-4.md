# Sửa tiếp A-4: kiểm từ cấm khi lưu hồ sơ trợ lý phải chặn khi chưa kiểm được (13/12)

Worktree `/Users/Apple/Document/nexusmart-tro-ly-ai`, nhánh `feat/r2-tro-ly-ai` (đã merge `origin/release/r2-t1`). Không commit. Ghi báo cáo vào cuối `report-a.md`, mục "Sửa tiếp A-4".

## Bối cảnh

Lời chào, câu gợi ý, chủ đề chuyển người và câu hỏi thường gặp do người bán viết sẽ hiện cho người mua. `de-xuat.md` (đã duyệt) yêu cầu kiểm từ cấm khi lưu, chứa từ cấm thì từ chối kèm lý do.

Trên mọi môi trường thật, bước kiểm này đã bị tắt mà không ai biết, vì:
- compose không truyền khoá ký cho assistant;
- allowlist chỉ cho `chat-service` gọi `ListBannedKeywords`;
- và `CheckBlocked` (`services/assistant/internal/service/banned_keywords.go:117`) trả `(false, nil, nil)` khi thiếu signer, khi bị PermissionDenied/Unauthenticated và khi gặp lỗi khác. Nghĩa là cho qua, chỉ ghi một dòng WARN.

Hai lỗi cấu hình đầu đã sửa trên đầu tàu:
- `docker-compose.yml`: `SERVICE_JWT_PRIVATE_KEY: ${ASSISTANT_SERVICE_JWT_PRIVATE_KEY:?...}`;
- `pkg/common/auth/auth.go:128`: `{"chat-service", "assistant-service"}`.

**Không sửa lại hai chỗ đó.** Việc còn lại: không cho lỗi cấu hình đi qua âm thầm nữa.

## Việc cần làm

### K1. Khởi động (`services/assistant/cmd/server/main.go` khoảng dòng 199-226)
- Thiếu `SERVICE_JWT_PRIVATE_KEY`, khoá không hợp lệ (`auth.NewServiceManager` lỗi) hoặc thiếu `PRODUCT_GRPC_ADDR`: ghi log Error rồi thoát với mã khác 0. Làm giống các service khác ("thiếu khoá thì service không khởi động"; khoá dev chỉ nhận khi `ALLOW_DEV_KEYS=true`).
- Bỏ các nhánh "banned keyword filter disabled".

### K2. `CheckBlocked` chặn khi chưa kiểm được (`internal/service/banned_keywords.go`)
- Thiếu signer: trả lỗi sentinel, ví dụ `ErrBannedKeywordCheckUnavailable`. Không trả `(false, nil, nil)` nữa.
- PermissionDenied, Unauthenticated hay lỗi bất kỳ khi lấy danh sách: trả lỗi đó (bọc sentinel). Mỗi lần lỗi ghi log mức **Error** kèm `grpc_code`. Không ghi nội dung chữ của người bán.
- Bộ nhớ đệm còn hạn thì dùng như cũ. Hành vi hiện tại của `getRules` khi đã có cache cũ mà làm mới lỗi (trả rule cũ, lùi thời điểm thử lại) cũng giữ nguyên.
- Giảm `bannedKeywordCacheTTL` từ 5 phút xuống **60 giây**: từ cấm admin vừa thêm có hiệu lực sau tối đa 1 phút. Đường lưu hồ sơ ít lượt gọi, nên số lần gọi `ListBannedKeywords` không đáng kể.
- Sửa comment đầu hàm cho đúng hành vi mới.

### K3. Lưu hồ sơ (`internal/service/profile.go` khoảng dòng 276-295)
- Bỏ `blocked, terms, _ :=`. Khi `CheckBlocked` trả lỗi thì không lưu, và trả lỗi domain mới:
  - code gRPC `Unavailable`;
  - mã `MODERATION_UNAVAILABLE`;
  - câu cố định cho người bán: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau."
- Thêm `MODERATION_UNAVAILABLE` vào bảng mã có tiền tố ở `internal/grpcserver/server.go` khoảng dòng 872, nếu cơ chế L14 cần, để gateway trả 503 với đúng mã và câu này.
- Đổi comment "Step 4 ... fail-open" cho đúng hành vi mới.
- `DescribeProduct` (`seller.go:963`, `seller.go:1017`): giữ bỏ qua khi lỗi, vì kết quả chỉ là gợi ý cho người bán, và `product` tự kiểm từ cấm khi lưu sản phẩm. Đổi log ở hai chỗ này sang mức Error, kèm `grpc_code` nếu có.

### K4. Web, Kênh Người Bán (`web/src/features/seller/assistant/AssistantSettingsTab.tsx` khoảng dòng 527-537 và BFF `web/src/app/api/seller/assistant/profile`)
- Khi lưu gặp 503 `MODERATION_UNAVAILABLE`, form hiện đúng câu "Chưa kiểm tra được nội dung. Vui lòng thử lại sau." Không hiện câu chung và không mất dữ liệu đang nhập.
- Kiểm xem `getErrorMessage` hoặc error map đã lấy message từ BFF chưa. Chưa thì sửa ở chỗ nhỏ nhất.
- Có unit test web cho ca này.

### K5. Compose
- `docker-compose.yml`, service `assistant`: sửa `ASSISTANT_PROMPT_VERSION: ${ASSISTANT_PROMPT_VERSION:-prompt_v5}` thành `prompt_v6`. Code chạy `prompt_v6` (`internal/config/config.go:140`), nhưng compose ghi đè nhãn nên khối phiên bản ở trang quản trị và `usage_logs` ghi sai.

### K6. Test
- Unit (`internal/service`), mỗi ca phải chứng minh hồ sơ **không** được lưu và lỗi trả về đúng `Unavailable`/`MODERATION_UNAVAILABLE`:
  - thiếu signer;
  - `ListBannedKeywords` trả PermissionDenied;
  - trả Unauthenticated;
  - trả lỗi khác (ví dụ Unavailable).
- Thêm hai ca cho bộ nhớ đệm:
  - cache còn hạn và lần làm mới sau lỗi: vẫn chặn đúng theo rule cũ;
  - cache đã có, làm mới lỗi: dùng rule cũ, không chặn nhầm.
- E2E (`tests/e2e`, module riêng; theo mẫu `w3b41CreateBannedKeyword` ở `41_reviews_moderation_w3b_test.go:99`). Thêm test vào `18_assistant_test.go` hoặc file mới:
  1. Admin tạo từ cấm BLOCK là chuỗi hiếm, hậu tố ngẫu nhiên mỗi lần chạy, dạng `nmtestblk-<rand>`. Làm vậy để không trùng chữ trong các bài chat/product chạy cùng gate và không để rác trên stack audit. `t.Cleanup` xoá từ này.
  2. Người bán lưu hồ sơ trợ lý chữ sạch: phải 200. Chế độ chặn khi chưa kiểm được làm bước này thành bằng chứng rằng khoá và allowlist đúng trên stack thật.
  3. Người bán lưu hồ sơ có từ cấm đó trong `greeting`, rồi trong một mục `knowledge[].answer`: phải 400, có tên trường và lý do chứa từ cấm.
     - Cache có thể đang ấm, nên nếu lần đầu trả 200 thì thử lại mỗi 5 giây, tối đa 75 giây.
     - Sau mỗi lần lưu nhầm thì khôi phục hồ sơ sạch.
  4. `t.Cleanup` khôi phục hồ sơ ban đầu của người bán.
- Không chạy được e2e (chỉ phiên điều phối chạy). Chỉ cần `go vet ./...` và `go build ./...` trong `tests/e2e` xanh.

## Không làm

- Không sửa `auth.go:128` hay biến `SERVICE_JWT_PRIVATE_KEY` của assistant trong compose (đã có trên đầu tàu).
- Không sửa `.env`, `.env.example`, `deploy/`.
- Không sửa `evals/assistant/*.json` hay luật chấm.

## Lệnh kiểm phải xanh

```bash
cd services/assistant && go vet ./... && go test -race ./internal/service/... ./internal/grpcserver/... ./internal/httpserver/... ./cmd/... ./pkg/... && gofmt -l . && golangci-lint run ./...
cd services/gateway && go vet ./... && go test -race ./...      # nếu có đụng gateway
cd tests/e2e && go vet ./... && go build ./...
cd evals/assistant && go run ./cmd/evalrunner --mode=mock --history= --out=/tmp/r2-mock-a4.json   # ALL QUALITY GATES PASSED
cd web && npm run lint && npm run format:check && npm run test:unit
docker compose --env-file /Users/Apple/Document/nexusmart/.env.example config -q
```

Không chạy `make test` toàn repo, `make up|seed|e2e|e2e-web|test-db`, `npm run build`.

Báo cáo: diff tóm tắt (`file:dòng`), output lệnh kiểm.
