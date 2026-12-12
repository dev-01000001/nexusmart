# Sửa tiếp A-6: câu chữ backend Trợ lý AI cho tàu 3 (phiên 5 đã quyết, 13/12)

Worktree `/Users/Apple/Document/nexusmart-tro-ly-ai`, nhánh **`feat/r2-tro-ly-ai-t3`**. Không commit. Ghi báo cáo vào cuối `report-a.md`, mục "Sửa tiếp A-6".

Phần web của tàu 3 đã xong (commit `7bf8fcc2`; xem `report-c.md`, mục "Câu chữ tàu 3", phần 3). Phiên 5 quyết các câu trùng ở backend như sau. Chuẩn: `.agents/briefs/thuat-ngu-chuan/glossary.md`. Người bán và quản trị không gọi là "bạn" (luật 1b). Người mua thì được gọi "bạn" (luật 1a).

## Việc cần làm

1. **`services/assistant/internal/service/chat.go:251`** (CONVERSATION_LIMIT)
   - Đổi câu thành: "Hội thoại đã dài. Vui lòng đăng nhập hoặc tạo hội thoại mới."
   - **Cùng thay đổi:** chỗ web nhận diện CONVERSATION_LIMIT bằng chuỗi "cuộc trò chuyện đã dài" (`web/src/features/assistant/assistantTypes.ts` khoảng dòng 337) phải nhận được **cả câu cũ lẫn câu mới**, vì web có thể deploy trước hoặc sau backend.
   - Thêm test web cho câu mới. Giữ test cho câu cũ.
2. **`internal/service/conversations.go:239`**: "Khách chưa đăng nhập" → "Khách hàng chưa đăng nhập".
3. **Lỗi FORBIDDEN mở đầu "Bạn không có quyền…"**: `handoff.go:572`, `conversations.go:175`, `seller.go:1683`, `reviews.go:142`, `reviews.go:162`, `assistant.go:321`.
   - Với từng chỗ, xác định ai đọc câu: truy RPC hoặc route gọi tới và vai trò được phép.
   - Người bán hoặc quản trị đọc: đổi chủ thể thành "Tài khoản này". Ví dụ `handoff.go:572` → "Tài khoản này không có quyền cập nhật phiếu hỗ trợ của cửa hàng khác.", giống câu web ở `api/seller/assistant/tickets/[id]/route.ts`.
   - Người mua đọc: giữ "bạn".
   - Báo cáo ghi rõ từng chỗ: người đọc là ai, đổi hay giữ.
4. **`internal/tools/registry.go:1373`**: "Đã ghi nhận yêu cầu hỗ trợ của bạn…" → "Đã ghi nhận phiếu hỗ trợ của bạn…" (người mua đọc nên giữ "bạn"). Không sửa `internal/llm/mock.go` (provider giả, không chạy trên prod).
5. **`internal/service/assistant.go:378, 394, 411`**: "giới hạn ngân sách" → "giới hạn sử dụng".
   - **Cùng thay đổi:** chỗ web nhận diện BUDGET_EXCEEDED bằng "giới hạn ngân sách" (`assistantTypes.ts` khoảng dòng 344) phải nhận cả câu cũ lẫn câu mới.
   - Thêm test web cho câu mới.
   - Kiểm thêm: có code nào khác (gateway, web BFF) so chuỗi này không. Nếu có, xử lý giống vậy.
6. **`registry.go:682`, `registry.go:684`**: giữ nguyên.
7. **Tên nút chuyển người trong prompt và mô tả công cụ**: web đã đổi nút thành "Chuyển cho nhân viên".
   - Sửa `chat.go` (khoảng dòng 686, 1402, 1470) và mô tả `handoff_to_agent` (`registry.go:223`) để model mời khách bấm nút "Chuyển cho nhân viên".
   - Câu mô tả việc làm vẫn viết đủ "chuyển cho nhân viên cửa hàng", ví dụ "đề nghị chuyển cuộc trò chuyện cho nhân viên cửa hàng" thì đổi "cuộc trò chuyện" thành "hội thoại".
   - Giữ prefix tĩnh của `prompt_v6`, cập nhật test kiểm nguyên văn prompt.
   - Rà `evals/assistant/dataset.json` và `prompt_injection.json`: có ca nào đòi từ khoá "Chuyển cho nhân viên cửa hàng", "ngân sách", "cuộc trò chuyện đã dài" hay "yêu cầu hỗ trợ" không. **Không sửa file eval.** Chỉ liệt kê trong báo cáo.
8. **Test backend và e2e**: rà `services/assistant`, `services/gateway`, `tests/e2e`, `tests/e2e-web` xem có test nào so câu cũ. Test nào so câu cũ thì đổi kỳ vọng theo câu mới. Không bỏ bớt kiểm tra.

## Không làm

- Không sửa file eval JSON, `baseline.json`, luật chấm.
- Không đổi logic, mã lỗi hay HTTP status. Chỉ đổi chữ, và thêm nhận diện song song câu cũ/câu mới ở web.
- Không sửa `web/src/lib/server/errors.ts`.

## Lệnh kiểm phải xanh

```bash
cd services/assistant && go vet ./... && go test -race ./... && gofmt -l . && golangci-lint run ./...
cd services/gateway && go test -race ./...    # nếu có đụng
cd tests/e2e && go vet ./... && go build ./...
cd evals/assistant && go run ./cmd/evalrunner --mode=mock --history= --out=/tmp/r2-mock-a6.json   # ALL QUALITY GATES PASSED
cd web && npm run lint && npm run format:check && npx tsc --noEmit -p . && npm run test:unit
```

Không chạy `make test` toàn repo, `make up|seed|e2e|e2e-web|test-db`, `npm run build`.

Báo cáo:
- diff tóm tắt (`file:dòng`);
- bảng mục 3 (chỗ, người đọc, đổi hay giữ);
- ca eval phụ thuộc chữ cũ;
- output lệnh kiểm.
