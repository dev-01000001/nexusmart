# A1: sửa trợ lý AI theo review-1412 (R4-ai)

- **Nhánh:** `fix/review-1412`.
- **Worktree:** `/Users/Apple/Document/nexusmart-rv1412-fix`.
- **Đọc trước:**
  - `AGENTS.md`;
  - `.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/contract.md`, nhất là §3 về văn bản do cửa hàng nhập;
  - báo cáo reviewer `/Users/Apple/Document/nexusmart/.runs/review-1412/R4-ai.md`. Mỗi mã có kịch bản, test chứng minh và hướng sửa. Manager đã tự kiểm các mã được giao.
- **File được sửa:**
  - `services/assistant/**`;
  - `services/gateway/internal/router/handlers_assistant.go`;
  - `services/gateway/internal/httpx/response.go`, chỉ để giữ mã `GUARDRAIL_BLOCKED` và `SHOP_BUDGET_EXCEEDED`;
  - test mới cùng package.
  - Nhiều agy khác đang sửa `web/` trong cùng worktree. Không đụng `web/`, `tests/` hay service khác. Cần sửa ngoài danh sách thì ghi vào báo cáo.
- **Cấm:**
  - `git commit`, `git stash`;
  - docker, `make up|seed|e2e|e2e-web|test-db`;
  - sửa `gen/go` bằng tay;
  - đổi proto. Cần đổi proto thì dừng và ghi vào báo cáo.
- **Test viết trước:** chạy đỏ, chép output; sửa; chạy xanh. Test PG tự skip khi thiếu DB, nên không coi là "ok"; ghi "chờ manager chạy test-db".

## Việc (theo mã trong `R4-ai.md`)

1. **R4-ai-01 (P1).** Lưu hồ sơ trợ lý:
   - mọi chuỗi người bán nhập đi qua `SanitizeUntrustedData` như `policy_docs.go:296-329`, có injection thì chặn;
   - `display_name`, `starter_prompts`, `handoff_custom_topics` bỏ hoặc từ chối ký tự điều khiển (`\r`, `\n`, `\t`);
   - lúc dựng prompt (`chat.go:1429-1433`), tên trợ lý nằm trong thẻ `<untrusted_*>` theo `contract.md` §3. Phát hiện injection thì dùng tên mặc định.
2. **R4-ai-02 (P1).** `StreamChat` (`chat.go:574-636`):
   - mọi `roundUsage` (của primary, của fallback, khi lỗi, khi khách ngắt) đều cộng vào `totalUsage` trước khi reconcile, ghi log usage và `return`. Không cộng trùng;
   - không gọi fallback khi `ctx` đã huỷ;
   - chỉ fallback khi primary **chưa phát token nào cho khách**, đúng như câu log "failed before first token". Đã phát rồi thì không fallback, để khách không nhận nội dung lặp.
   - **Test:**
     - huỷ giữa chừng → chi phí shop tăng đúng;
     - lỗi sau token đầu → không fallback;
     - lỗi trước token đầu → fallback, cộng đủ usage hai lần gọi.
3. **R4-ai-03, chỉ phần injection.** `SuggestReply` (`seller.go:1261-1317,1425-1438`): `h.Sender` không được thoát khỏi thẻ `</untrusted_chat_history>`. Chuẩn hoá thành tập giá trị cố định (buyer/seller/…). **Không làm phần che PII gửi LLM**: đó là quyết định chính sách, manager sẽ hỏi chủ dự án.
4. **R4-ai-04.** Cache chính sách cửa hàng (`shop_policy.go:151-227`):
   - không dùng `host` người gọi truyền để nạp dữ liệu đưa vào cache theo `shopID`. Host lấy từ site của chính `shopID` (`primary_host` hoặc `subdomain`). Nếu buộc phải dùng host người gọi thì kiểm host đó thuộc `shopID`;
   - giới hạn kích thước map cache.
5. **R4-ai-05.** Phiên preview không được gửi feedback, không vào thống kê chất lượng admin, không vào lượt dùng của `AdminListShopAssistantUsage`. Sửa cả bản PG lẫn bản bộ nhớ.
6. **R4-ai-06.** Lỗi kỹ thuật LLM (`llm_error`, `llm_error_keyword_fallback`, `invalid_response`) không được tính là "Bị chặn" trong KPI `blocked` của người bán và admin. Nếu sửa được ở chỗ đếm thì sửa ở đó, không đổi dữ liệu cũ. Sửa cả PG lẫn bộ nhớ.
7. **R4-ai-07.** `Handoff` kiểm hạn mức chi phí ngày của shop trước khi gọi LLM, và reconcile bằng context tách rời như `StreamChat`. `RefreshReviewSummary` cộng `cost_vnd` vào bộ đếm Redis theo shop.
8. **R4-ai-08.** `search_policies` (`tools/registry.go:367-375`): đọc `knowledge_disabled` lỗi thì fail closed, tức không nạp chính sách riêng của shop.
9. **R4-ai-09.**
   - `PATCH /api/v1/admin/assistant/shops/{shop_id}/controls` (`handlers_assistant.go:1734-1745`): trường không gửi thì giữ nguyên, không reset về `0`/`false`. Dùng pointer hoặc field mask theo cách repo đã làm ở handler PATCH khác. Trước khi sửa, kiểm BFF admin hiện gửi đủ trường hay không, ghi vào báo cáo.
   - Gateway giữ mã `GUARDRAIL_BLOCKED` và `SHOP_BUDGET_EXCEEDED` trong body lỗi. Cập nhật `docs/contracts.md` nếu hợp đồng lỗi đổi.
10. **R4-ai-10.** `buildSafeGroundingFallback` (`chat.go:1745`) không đưa mã sản phẩm nội bộ (`p.ID`) vào câu trả lời cho người mua. Lỗi `add_to_cart` (`tools/registry.go:951`) không nhắc chữ "(SKU)".

## Kiểm tra

```bash
export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"
cd services/assistant && gofmt -l . && go vet ./... && GOLANGCI_LINT_CACHE=/tmp/gl-a1 golangci-lint run ./... && go test -race ./...
cd ../gateway && gofmt -l . && go vet ./... && GOLANGCI_LINT_CACHE=/tmp/gl-a1g golangci-lint run ./... && go test -race ./...
```

Nếu `make eval-assistant` cần stack thì không chạy; ghi vào báo cáo là chờ manager.

## Báo cáo

Ghi vào `/Users/Apple/Document/nexusmart/.runs/review-1412/A1-report.md`, gồm:
- mỗi mã: nguyên nhân, thay đổi (file:dòng), test, output đỏ/xanh;
- lệnh kiểm tra và kết quả;
- phần chưa làm.

Không commit.
