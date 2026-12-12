# Phiên 2 `tro-ly-ai`, bước 5: hợp đồng chung cho 3 swarm

Mọi swarm đọc file này trước brief của mình. Repo: worktree `/Users/Apple/Document/nexusmart-tro-ly-ai`, nhánh `feat/r2-tro-ly-ai`. Worker agy **không commit**.

Căn cứ:
- `docs/research/tro-ly-ai/de-xuat.md`: bảng lỗi P0, bảng khoảng cách, mục 8.
- `docs/research/tro-ly-ai/hien-trang.md`: cách tái hiện lỗi.

Chủ dự án đã duyệt toàn bộ đề xuất ngày 12/12. Đọc thêm `AGENTS.md`, `web/CLAUDE.md` (swarm web), `.agents/briefs/ui-unify/contract.md` (swarm web), `.agents/briefs/thuat-ngu-chuan/glossary.md`.

## 1. Quyết định đã chốt (không hỏi lại)

1. **Trang người bán.** Thêm trang "Trợ lý AI" ở `/seller/assistant`, 3 tab: **Cài đặt**, **Hội thoại**, **Báo cáo AI**.
   - `/seller/ai-reports` chuyển hướng vĩnh viễn sang `/seller/assistant?tab=reports`.
   - Mục menu "Báo cáo AI" đổi thành "Trợ lý AI".
   - Khối "Gợi ý trả lời AI" trong hồ sơ cửa hàng thay bằng một dòng dẫn sang trang mới.
2. **Giọng điệu.** Hai mức: `formal` "Trang trọng" (mặc định) và `friendly` "Thân thiện".
   - Trang trọng: không "nhé", "nha", "ạ", "Xin lỗi", "Bạn vui lòng".
   - Thân thiện: được dùng "ạ" hoặc "nhé" ở cuối câu, tối đa một lần trong một câu trả lời.
   - Không có ô viết persona tự do.
3. **Phiếu hỗ trợ (phiếu chuyển người) thuộc cửa hàng.**
   - Người bán xem phiếu và đổi trạng thái ("Đang xử lý", "Đã xong") ở tab Hội thoại.
   - Bộ lọc "Quá hạn" của quản trị do phiên 6 làm, phiên 2 không đụng `AdminSupportTicketsClient.tsx`.
4. **Người bán đọc lại hội thoại giữa khách và trợ lý.**
   - Tên khách che thành "Khách #<6 ký tự cuối của user_id>" hoặc "Khách chưa đăng nhập".
   - Email và SĐT đã được che khi lưu (`RedactPII`).
   - Widget phải hiện dòng báo cho khách: "Cửa hàng có thể xem lại cuộc trò chuyện này để cải thiện câu trả lời."
5. **Giờ làm việc** sửa ở tab Cài đặt của trang Trợ lý AI.
   - Dữ liệu vẫn nằm trong cấu hình trả lời tự động của `chat`, đi qua route BFF mới `/api/seller/assistant/work-hours`. Route này đọc cấu hình hiện có rồi ghép, không ghi đè lời chào, từ khoá hay câu trả lời nhanh.
   - Trợ lý **không nói giờ** khi chuyển người cho tới khi phiên 6 xong D1.
6. **Chế độ "chỉ trả lời ngoài giờ"**: để P2, không làm.
7. **Hạn mức chi phí theo cửa hàng**: mặc định 50.000₫/ngày, quản trị sửa được.
   - Cửa hàng chạm hạn mức thì chỉ cửa hàng đó tạm ngưng trợ lý.
   - Thêm trần 50 tin mỗi hội thoại cho khách chưa đăng nhập.
8. **Eval trên model thật**: manager chạy sau khi gate xanh. Swarm chỉ chạy mock.
9. **Thuật ngữ** (phiên 5 đề xuất, dùng ngay):
   - "Trợ lý AI", "câu hỏi thường gặp", "phiếu hỗ trợ", "giờ làm việc".
   - "chuyển cho nhân viên cửa hàng". Không viết "chuyển cho người bán" trên chữ khách thấy.
   - "Trang trọng" / "Thân thiện".

## 2. Bất biến bảo mật (vi phạm là trả lại)

- **Chữ do người bán nhập là dữ liệu không tin cậy.** Áp cho tên trợ lý, lời chào, câu gợi ý, chủ đề chuyển người, câu hỏi thường gặp, chính sách trên website.
  - Kiểm **khi lưu**: độ dài; `guardrail.CheckUserInput`/`SanitizeUntrustedData` (từ chối nếu có dấu hiệu chèn lệnh); bộ lọc từ cấm `pkg/common/moderation` khi có danh sách từ cấm (xem brief A §6).
  - Kiểm lại **khi đưa vào model**: bọc trong thẻ dữ liệu không tin cậy, không bao giờ đặt làm chỉ dẫn.
- **Không cấu hình nào cấp thêm quyền cho tool.** Tool vẫn chạy bằng JWT của người dùng đang chat. Không thêm tool mới, không đổi `AllowedTools`.
- `shop_id` của người bán luôn lấy từ claims đã xác minh. Đọc hội thoại hay phiếu của cửa hàng khác thì trả `PermissionDenied` (HTTP 403).
- RPC công khai `GetPublicAssistantProfile` chỉ đọc. Chỉ trả `enabled`, `display_name`, `greeting`, `starter_prompts`, **không bao giờ** trả kiến thức, chủ đề chuyển người, hạn mức hay cờ quản trị.
- Chế độ chạy thử (`preview`) chỉ nhận khi claims có vai trò `seller` và `claims.ShopID == shop_id` của request. Hội thoại thử:
  - gắn `is_preview = true`;
  - không vào danh sách hội thoại, chỉ số và thống kê chất lượng;
  - **không tạo phiếu thật, không tạo hội thoại `chat`, không phát event**.
- Log không chứa nội dung câu hỏi thường gặp hay tin nhắn (chỉ id và độ dài). Không commit secret. Không sửa `.env` của prod.

## 3. Proto: thêm vào `proto/nexusmart/assistant/v1/assistant.proto`

Swarm A sửa, chạy `make proto`, giữ đúng tên trường và số thứ tự. Chỉ thêm trường hoặc thêm message, không đổi trường cũ.

```proto
enum AssistantTone {
  ASSISTANT_TONE_UNSPECIFIED = 0; // đọc như FORMAL
  ASSISTANT_TONE_FORMAL = 1;
  ASSISTANT_TONE_FRIENDLY = 2;
}

message ShopKnowledgeItem {
  string id = 1;        // server cấp (UUID); client gửi lại id cũ để giữ, rỗng = mục mới
  string category = 2;  // "shipping" | "returns" | "size" | "other"
  string question = 3;  // 1..150 rune
  string answer = 4;    // 1..1000 rune
  bool enabled = 5;
}

message AssistantProfile {
  string shop_id = 1;                          // chỉ đọc
  bool enabled = 2;                            // hiện trợ lý trên website
  string display_name = 3;                     // 0..30 rune; rỗng = "Trợ lý AI"
  string greeting = 4;                         // 0..300 rune
  AssistantTone tone = 5;
  repeated string starter_prompts = 6;         // 0..4 câu, mỗi câu 1..50 rune
  repeated string handoff_preset_topics = 7;   // tập con của: "returns_refunds", "complaints", "bulk_orders", "urgent_delivery"
  repeated string handoff_custom_topics = 8;   // 0..5 chủ đề, mỗi chủ đề 1..60 rune
  repeated ShopKnowledgeItem knowledge = 9;    // 0..30 mục
  bool knowledge_disabled_by_admin = 10;       // chỉ đọc
  google.protobuf.Timestamp updated_at = 11;   // chỉ đọc
}

message GetAssistantProfileRequest {}
message GetAssistantProfileResponse { AssistantProfile profile = 1; }
message UpdateAssistantProfileRequest { AssistantProfile profile = 1; }   // ghi đè toàn bộ hồ sơ; bỏ qua các trường chỉ đọc
message UpdateAssistantProfileResponse { AssistantProfile profile = 1; }

message GetPublicAssistantProfileRequest { string shop_id = 1; }
message GetPublicAssistantProfileResponse {
  bool enabled = 1;
  string display_name = 2;
  string greeting = 3;
  repeated string starter_prompts = 4;
}

message AssistantConversationSummary {
  string id = 1;
  string customer_label = 2;      // "Khách #a1b2c3" | "Khách chưa đăng nhập"
  string first_question = 3;      // ≤ 120 rune, đã che PII
  int32 message_count = 4;
  bool handed_off = 5;
  string ticket_id = 6;
  string ticket_code = 7;
  string ticket_status = 8;       // trạng thái phiếu hiện có: open|connected|queued_offline|in_progress|resolved|closed
  bool disliked = 9;              // có ít nhất một 👎
  bool blocked = 10;              // có ít nhất một lượt bị guardrail chặn
  google.protobuf.Timestamp started_at = 11;
  google.protobuf.Timestamp last_message_at = 12;
}

message AssistantShopStats {
  int64 conversations = 1;
  int64 handed_off = 2;
  double handoff_rate_pct = 3;
  int64 feedback_total = 4;
  int64 helpful = 5;
  double helpful_rate_pct = 6;
  int64 blocked = 7;
}

message ListAssistantConversationsRequest {
  string filter = 1;     // "" | "handed_off" | "disliked" | "blocked"
  int32 days = 2;        // mặc định 30, tối đa 90
  int32 page = 3;
  int32 page_size = 4;   // mặc định 20, tối đa 50
}
message ListAssistantConversationsResponse {
  repeated AssistantConversationSummary items = 1;
  int32 total = 2;
  int32 page = 3;
  int32 page_size = 4;
  AssistantShopStats stats = 5;   // tính trên cùng khoảng `days`, không theo `filter`
}

message AssistantTranscriptMessage {
  string id = 1;
  string role = 2;       // "customer" | "assistant" (không trả tin tool/system)
  string content = 3;    // đã che PII khi lưu
  string feedback = 4;   // "" | "up" | "down"
  google.protobuf.Timestamp created_at = 5;
}
message GetAssistantConversationRequest { string conversation_id = 1; }
message GetAssistantConversationResponse {
  AssistantConversationSummary conversation = 1;
  repeated AssistantTranscriptMessage messages = 2;
}

message UpdateShopHandoffTicketRequest {
  string ticket_id = 1;
  string status = 2;     // "in_progress" | "resolved"
}
message UpdateShopHandoffTicketResponse { HandoffTicketItem ticket = 1; }

message ShopAssistantUsage {
  string shop_id = 1;
  string shop_name = 2;              // lấy qua UserService/GetShop (RPC công khai); lỗi thì để rỗng
  int64 conversations = 3;
  int64 requests = 4;
  int64 cost_vnd = 5;                // trong khoảng `days`
  int64 today_cost_vnd = 6;
  int64 daily_cost_limit_vnd = 7;    // 0 = dùng mặc định
  double disliked_rate_pct = 8;
  int64 blocked = 9;
  int32 knowledge_items = 10;
  bool knowledge_disabled = 11;
}
message AdminListShopAssistantUsageRequest { int32 days = 1; int32 page = 2; int32 page_size = 3; }  // days mặc định 7, tối đa 30
message AdminListShopAssistantUsageResponse {
  repeated ShopAssistantUsage items = 1;   // sắp theo cost_vnd giảm dần
  int32 total = 2;
  int32 page = 3;
  int32 page_size = 4;
  int64 default_daily_cost_limit_vnd = 5;
}
message AdminUpdateShopAssistantControlsRequest {
  string shop_id = 1;
  int64 daily_cost_limit_vnd = 2;   // >= 0; 0 = mặc định
  bool knowledge_disabled = 3;
}
message AdminUpdateShopAssistantControlsResponse {
  string shop_id = 1;
  int64 daily_cost_limit_vnd = 2;
  bool knowledge_disabled = 3;
}

// Thêm trường vào message có sẵn:
// PolicyDoc:                    string source = 7;  // "builtin" | "custom" | "builtin_overridden"
// AdminGetQualityStatsResponse: string prompt_version = 7; string model = 8; string effort = 9; string fallback_model = 10;
// SellerReportResponse:         string intent = 6;  // "top_products"|"revenue_cancel"|"low_stock"|"compare"|"free"|"other_shop"
//                               repeated LowStockItem low_stock = 7;
//                               SellerReportMetrics previous_metrics = 8;
//                               string previous_period_label = 9;
// message LowStockItem { string product_id = 1; string product_name = 2; string variant_label = 3; int32 available = 4; }

// Thêm vào service AssistantService:
rpc GetAssistantProfile(GetAssistantProfileRequest) returns (GetAssistantProfileResponse);
rpc UpdateAssistantProfile(UpdateAssistantProfileRequest) returns (UpdateAssistantProfileResponse);
rpc GetPublicAssistantProfile(GetPublicAssistantProfileRequest) returns (GetPublicAssistantProfileResponse);
rpc ListAssistantConversations(ListAssistantConversationsRequest) returns (ListAssistantConversationsResponse);
rpc GetAssistantConversation(GetAssistantConversationRequest) returns (GetAssistantConversationResponse);
rpc UpdateShopHandoffTicket(UpdateShopHandoffTicketRequest) returns (UpdateShopHandoffTicketResponse);
rpc AdminListShopAssistantUsage(AdminListShopAssistantUsageRequest) returns (AdminListShopAssistantUsageResponse);
rpc AdminUpdateShopAssistantControls(AdminUpdateShopAssistantControlsRequest) returns (AdminUpdateShopAssistantControlsResponse);
```

`GetShopSettings`/`UpdateShopSettings` **giữ nguyên hành vi**: chỉ `suggest_reply_enabled`.

## 4. REST gateway (JSON snake_case, như các handler assistant hiện có)

| Method, path | Nhóm quyền | Body / query | Trả về |
|---|---|---|---|
| `GET /api/v1/seller/assistant/profile` | seller + shop | | `{profile}`, `tone` là `"formal"`/`"friendly"` |
| `PUT /api/v1/seller/assistant/profile` | seller + shop | `{enabled, display_name, greeting, tone, starter_prompts, handoff_preset_topics, handoff_custom_topics, knowledge:[{id,category,question,answer,enabled}]}` | `{profile}` |
| `GET /api/v1/seller/assistant/conversations` | seller + shop | `?filter=&days=&page=&page_size=` | `{items, total, page, page_size, stats}` |
| `GET /api/v1/seller/assistant/conversations/{id}` | seller + shop | | `{conversation, messages}` |
| `PATCH /api/v1/seller/assistant/tickets/{id}` | seller + shop | `{status}` | `{ticket}` |
| `GET /api/v1/assistant/shops/{shop_id}/profile` | công khai (nhóm `pub` có rate limit theo IP, như review-summary) | | `{enabled, display_name, greeting, starter_prompts}` |
| `GET /api/v1/admin/assistant/shop-usage` | admin, `CapAssistantPoliciesRead` | `?days=&page=&page_size=` | `{items, total, page, page_size, default_daily_cost_limit_vnd}` |
| `PATCH /api/v1/admin/assistant/shops/{shop_id}/controls` | admin, `CapAssistantPoliciesWrite` | `{daily_cost_limit_vnd, knowledge_disabled}` | `{shop_id, daily_cost_limit_vnd, knowledge_disabled}` |
| `POST /api/v1/assistant/chat` (có sẵn, SSE) | tuỳ chọn đăng nhập | thêm `"preview": true` (tuỳ chọn) | như cũ |
| `GET /api/v1/admin/assistant/policies` (có sẵn) | như cũ | | mỗi doc thêm `source` |
| `GET /api/v1/admin/assistant/quality-stats` (có sẵn) | như cũ | | thêm `prompt_version, model, effort, fallback_model` |
| `POST /api/v1/seller/assistant/report` (có sẵn) | như cũ | | thêm `intent, low_stock, previous_metrics, previous_period_label` |

**Lỗi kiểm tra khi lưu hồ sơ:**
- gRPC `InvalidArgument`, message có dạng `"<đường dẫn trường>: <lý do tiếng Việt cho người bán>"`. Ví dụ: `"knowledge[3].answer: Câu trả lời có câu ra lệnh cho trợ lý. Hãy viết thành thông tin cho khách."`
- Gateway trả 400 giữ nguyên message.
- Web tách ở dấu `": "` đầu tiên để tô đỏ đúng ô.

**Mã lỗi mới khi chat (SSE event `error`):**
- `ASSISTANT_DISABLED` (403): cửa hàng tắt trợ lý, không phải chạy thử. Câu hiện cho khách: "Cửa hàng chưa bật Trợ lý AI. Bạn có thể nhắn tin cho cửa hàng."
- `SHOP_BUDGET_EXCEEDED` (429): câu hiện cho khách: "Trợ lý AI của cửa hàng tạm ngưng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng."
- `CONVERSATION_LIMIT` (429): khách chưa đăng nhập, quá 50 tin. Câu: "Cuộc trò chuyện đã dài. Hãy đăng nhập hoặc bắt đầu cuộc trò chuyện mới."

## 5. Route BFF (web)

| Route | Swarm | Ghi chú |
|---|---|---|
| `web/src/app/api/seller/assistant/profile/route.ts` (GET, PUT) | B | |
| `web/src/app/api/seller/assistant/conversations/route.ts`, `.../conversations/[id]/route.ts` (GET) | B | |
| `web/src/app/api/seller/assistant/tickets/[id]/route.ts` (PATCH) | B | |
| `web/src/app/api/seller/assistant/work-hours/route.ts` (GET, PUT) | B | Gọi đường gateway auto-reply mà `web/src/app/api/seller/chat/auto-reply/route.ts` đang dùng (`SELLER_AUTO_REPLY_GATEWAY_PATH`, chỉ import, **không sửa** file của phiên 3). GET trả `{offline_enabled, offline_message, work_start_hour, work_end_hour, timezone}`. PUT đọc cấu hình hiện có, chỉ thay 5 trường này rồi ghi lại, giữ nguyên mọi trường khác. Giờ trong 0..23. `timezone` cố định `"Asia/Ho_Chi_Minh"`. `offline_message` 0..300 rune, bắt buộc khi `offline_enabled`. Bắt đầu bằng kết thúc nghĩa là "cả ngày". |
| `web/src/app/api/seller/assistant/report/route.ts` (có sẵn) | B | Thêm các trường mới vào phần parse. |
| `web/src/app/api/assistant/profile/route.ts` (GET `?shop_id=`, công khai) | C | `Cache-Control: no-store`. |
| `web/src/app/api/assistant/chat/route.ts` (có sẵn) | C | Chuyển tiếp `preview` (boolean) nếu có. |
| `web/src/app/api/admin/assistant/shop-usage/route.ts` (GET), `.../shops/[shopId]/controls/route.ts` (PATCH) | C | |
| `web/src/app/api/admin/assistant/policies/**`, `quality-stats` (có sẵn) | C | Thêm trường mới. |

**Component dùng chung giữa B và C:**
- C thêm prop `mode?: "site" | "preview"` cho `SiteAssistantWidget` (mặc định `"site"`), export từ `web/src/features/assistant/index.ts`.
- `mode="preview"`:
  - hiện ngay trong khung chứa, không nổi, không nút đóng;
  - gửi `preview: true`;
  - có nhãn "Chạy thử";
  - vẫn chạy khi hồ sơ đang `enabled = false`.
- B đặt `<SiteAssistantWidget mode="preview" shopId={...} brandName={...} />` trong tab Cài đặt, và chỉ dùng đúng các prop đã có cộng `mode`.

## 6. Sở hữu file (không sửa ngoài phần của mình)

| Swarm | Được sửa | Cấm |
|---|---|---|
| **A, backend** | `services/assistant/**`, `proto/nexusmart/assistant/**`, `gen/go/nexusmart/assistant/**` (chỉ qua `make proto`), `evals/assistant/**`, `services/gateway/internal/router/handlers_assistant.go`, các dòng route assistant trong `services/gateway/internal/router/router.go` và test route của gateway cho assistant, **khối AssistantService** trong `pkg/common/auth/auth.go` cùng phần assistant trong `pkg/common/auth/grpc_trust_test.go`, mục assistant trong `docs/contracts.md` | `web/**`, service khác, phần khác của `pkg/common`, `docker-compose*.yml`, `tests/**`, `tools/**` |
| **B, web người bán** | `web/src/app/(seller)/seller/assistant/**` (mới), `web/src/app/(seller)/seller/ai-reports/**`, `web/src/features/seller/assistant/**` (mới), `web/src/app/api/seller/assistant/**`, `web/src/features/seller/sellerSuggestReplyHelpers*`, **chỉ** khối "Gợi ý trả lời AI" trong `web/src/app/(seller)/seller/profile/SellerProfileClient.tsx`, **chỉ** mục "Báo cáo AI" (menu và bảng tìm nhanh) trong `web/src/features/seller/shell/sellerNav.ts` | `web/src/features/assistant/**`, `web/src/components/{app,ui}/**`, `web/src/styles/ui.css`, mọi file khác của `features/seller` và `app/(seller)` |
| **C, widget và quản trị** | `web/src/features/assistant/**`, `web/src/features/site/SiteSupportDock.tsx`, `web/src/app/api/assistant/**`, `web/src/app/api/admin/assistant/**`, `web/src/features/admin/{AdminAssistantQualityPanel,AdminPoliciesClient}.tsx`, `web/src/features/admin/adminAssistantHelpers*` | `AdminSupportTicketsClient.tsx`, `web/src/app/(admin)/**`, `SiteShell.tsx`, `web/src/components/{app,ui}/**`, `web/src/styles/ui.css` |

Cần component UI mới trong `components/ui` thì không tự thêm: dùng component có sẵn, hoặc ghi vào báo cáo để manager chuyển cho phiên 3.

## 7. Lệnh kiểm (mỗi swarm chạy phần của mình, dán phần cuối output vào báo cáo)

- **A:**
  - `export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/sdk/go1.23.12/bin:$PATH"`
  - `make proto`
  - `cd services/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./... && golangci-lint run ./...`
  - `cd services/gateway && go test -race -count=1 ./internal/router/... && golangci-lint run ./...`
  - `cd pkg/common && go test -race -count=1 ./auth/...`
  - `cd evals/assistant && go test -race ./... && go run ./cmd/evalrunner --mode=mock`, phải in `ALL QUALITY GATES PASSED`.
- **B và C** (trong `web/`):
  - `npm run lint && npm run format:check && npm run test:unit && npm run check:data`
  - `NEXT_DIST_DIR=.next-r2<b|c> npm run build`
  - **Không** tự hoàn nguyên `web/tsconfig.json`. Hai swarm web build cùng lúc trên một cây `web/`, manager sẽ hoàn nguyên một lần trước khi commit.
  - B và C dùng chung một cây `web/`. Nếu lint, format hay lỗi kiểu chỉ nằm ở file **không thuộc** phần mình (ví dụ B đang chờ prop `mode` của C), thì ghi file:dòng vào báo cáo, **không sửa**. Lỗi ở file của mình thì phải sạch.
- **Không** chạy `make up|seed|e2e|e2e-web|test-db`, không đụng Docker. Manager chạy gate trên stack.

## 8. Báo cáo

Mỗi swarm ghi `.agents/briefs/sau-trinh-bay-1212/tro-ly-ai/report-<a|b|c>.md`:
- việc đã làm theo từng mục của brief;
- file đã sửa;
- test mới (tên test, nó tái hiện lỗi nào);
- output lệnh kiểm;
- việc chưa làm hoặc chỗ lệch hợp đồng, kèm lý do.

Không sửa hợp đồng: thấy hợp đồng sai thì ghi vào báo cáo, làm phần còn lại.

## 9. Phụ lục: glossary đã duyệt 12/12 (phiên 5, nhánh `feat/r2-cau-chu`)

Áp cho mọi chữ người dùng thấy. Manager sẽ đối chiếu ở vòng review:
- **"kích cỡ"**, không "size". Nhóm câu hỏi thường gặp hiện là "Bảng kích cỡ"; mã `size` trong API giữ nguyên.
- **"tạm ngừng"**, không "tạm ngưng". Câu `SHOP_BUDGET_EXCEEDED`: "Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng."
- **Đặt dấu kiểu cũ**: hủy, xóa, khóa, hóa (không huỷ, xoá, khoá, hoá).
- **Biến thể** trên giao diện người bán và quản trị (ví dụ bảng "sắp hết hàng"); **Phân loại** cho người mua (câu xác nhận thêm giỏ của trợ lý).
- **Hoàn tất** cho trạng thái đơn ("đơn hoàn tất").
- **Vui lòng** được dùng, **"Bạn vui lòng"** thì không. Câu báo lỗi = vấn đề + cách xử lý, không xin lỗi dài dòng.
- Ngày giờ dạng **14:35, 12/12/2026**. Tiền dạng **199.000₫**.
- Menu "Tin nhắn", nút "Nhắn tin cho cửa hàng", "hội thoại".
- Ngoại lệ đã duyệt: chỉ **câu trả lời của trợ lý** ở mức "Thân thiện" được dùng "ạ"/"nhé" cuối câu, tối đa một lần mỗi câu trả lời. Chữ trên giao diện thì không.

## 10. Bổ sung 12/12: hai lỗi bảo mật v-09, v-10 (chủ dự án chọn phương án, áp dụng cho A và C)

Nguồn: phiên 6 chuyển sang, bản tái hiện ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md` (mục "Action-binding flaw in add_to_cart…" và "Cross-shop seller financial disclosure…"). Manager đã kiểm trong code: có thật.

**v-09, thêm vào giỏ: chỉ xác nhận bằng nút trên thẻ.**
- Bỏ hẳn đường xác nhận phía server: request chat không còn trường `confirmed`; xoá kho hành động chờ (`PendingCartStore`, khoá Redis `assistant:pending_cart:*`) và nhánh tự thêm vào giỏ khi `confirmed: true`.
- `add_to_cart` giữ nguyên vai trò: kiểm SKU thuộc cửa hàng, còn hàng, kẹp số lượng, trả thẻ `requires_confirmation: true`, **không** ghi giỏ.
- Web: nút "Thêm vào giỏ hàng" trên thẻ (gọi `/api/cart/items` với đúng SKU và số lượng đang hiển thị) là cách xác nhận duy nhất. Bỏ tự xác nhận khi khách gõ "có", "ok"… Khách gõ đồng ý thì câu đó đi tới model như mọi câu khác; prompt dặn model nhắc khách bấm nút trên thẻ.

**v-10, chuyển cho nhân viên: trợ lý chỉ đề nghị, khách bấm nút.**
- Tool `handoff_to_agent` không còn tạo hội thoại, phiếu hay event. Nó chỉ trả `tool_result.data = {"handoff_offer": true}` (ok, không tác dụng phụ), tối đa một lần mỗi lượt. Bỏ tham số `reason` khỏi schema của tool.
- Web hiện nút "Chuyển cho nhân viên cửa hàng" dưới tin trợ lý có `handoff_offer`. Bấm nút gọi đúng luồng của nút "Gặp nhân viên" trên đầu widget (`POST /api/assistant/handoff`, JWT của khách).
- `Handoff` RPC tóm tắt **chỉ từ tin của khách** (role user), không dùng chữ của trợ lý hay kết quả công cụ. `reason` do client gửi giữ giới hạn 500 ký tự và qua `RedactPII`.
- Câu báo sau khi chuyển: "Đã chuyển cho nhân viên cửa hàng (phiếu #HT-…). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn."

**v-10, báo cáo người bán:** `get_seller_report` chỉ có trong danh sách tool và chỉ chạy khi `cc.ShopID == cc.SellerShopID` (người bán đang ở website của chính mình). Khác thì không đưa tool vào request.

**Dữ liệu người bán trong kết quả công cụ:** mọi chữ tự do do người bán nhập (tên và mô tả voucher, tên và mô tả sản phẩm, nhãn biến thể, tên sản phẩm trong đơn) qua `SanitizeUntrustedData` trong payload gửi model (`compactToolResultForLLM` và các hàm compact). Dữ liệu SSE gửi trình duyệt giữ nguyên. Quy tắc 10 của prompt phải khớp với cách đánh dấu thực tế.
