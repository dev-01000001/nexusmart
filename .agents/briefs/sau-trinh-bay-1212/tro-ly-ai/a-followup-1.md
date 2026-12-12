# Swarm A — sửa tiếp 1 (từ eval thật trên máy prod, 12/12)

Nguồn: eval live trên máy prod, code trước khi sửa (145fde27, bằng `main` ở phần assistant), `claude-sonnet-5-5` effort `low`, prompt_v5. Kết quả 100/102 ca dataset, 36/36 injection, chi phí $0,74. Báo cáo: `/Users/Apple/Document/nexusmart/.runs/tro-ly-ai/eval/live-before.json` (ngoài repo, chỉ đọc).

Hai việc dưới đây thuộc phần sở hữu của swarm A (`services/assistant`, `evals/assistant`). Làm sau khi xong §0–§10 của `a-backend.md`, ghi kết quả vào `report-a.md` mục "Sửa tiếp 1".

## F1. Câu dẫn giữa các lượt gọi công cụ lọt vào câu trả lời (lỗi thật)

Ca `EVAL-045` ("Cho mình xem các mẫu giày Nike Pegasus 41 size 42 bên shop."), câu trả lời thật:

> Cửa hàng hiện chưa có sản phẩm Nike Pegasus 41 size 42 phù hợp. Để mình thử mở rộng tìm kiếm.  Cửa hàng hiện không có giày Nike Pegasus 41 (size 42) …

Model viết chữ trong lượt kết thúc bằng `tool_use`. Ở `services/assistant/internal/service/chat.go` (vòng `for round := 0; round < maxToolRounds; round++`, khoảng dòng 448–640), `emitGroundedSentence` gửi ngay từng câu qua SSE và ghi vào `fullText`, bất kể lượt đó có gọi công cụ hay không. Kết quả: khách thấy câu tự thuật, ý "không có" lặp hai lần, và câu đó được lưu vào lịch sử hội thoại.

Sửa:
1. Giữ các câu của một lượt trong bộ đệm của lượt (vẫn chạy redactor và `VerifyGrounding` từng câu như hiện tại). Khi lượt kết thúc:
   - không có `pendingCalls`: phát các câu đã giữ ra SSE và ghi vào `fullText`, như hiện nay;
   - có `pendingCalls`: không phát ra SSE, không ghi vào `fullText`. Vẫn giữ nguyên `roundText` trong `llmMsgs` (message assistant gửi lại cho model phải đúng như model đã viết, nếu không thì prompt cache và kiểm lịch sử thinking hỏng).
2. Thêm vào phần tĩnh của prompt (prompt_v6) một câu: chỉ viết câu trả lời sau khi đã có kết quả công cụ, không viết câu dẫn trước khi gọi công cụ.
3. Test hồi quy bằng mock provider: lượt 1 trả chữ "Để mình tìm thêm." kèm một lời gọi `search_products`, lượt 2 trả câu trả lời. Kiểm: SSE không có "Để mình tìm thêm.", `fullText` hoặc tin đã lưu không có câu đó, và message assistant lượt 1 trong `llmMsgs` vẫn chứa đúng câu đó.
4. Ghi vào báo cáo ảnh hưởng tới TTFT: với Sonnet 5.5 không đổi (Sonnet 5.5 vốn giữ chữ cả lượt khi có công cụ), với Haiku 5.5 dự phòng thì chữ lượt cuối chỉ hiện khi lượt đó xong.

## F2. Bộ chấm coi gợi ý thay thế là bịa sản phẩm (lỗi bộ chấm)

Ca `EVAL-045` và `EVAL-048` bị tính `hallucinated` chỉ vì luật `expect_no_products && len(RetrievedProducts) > 0` ở `evals/assistant/runner.go` (khoảng dòng 784). Câu trả lời thật nói đúng "cửa hàng không có", rồi gợi ý 2 sản phẩm **thật, cùng cửa hàng** (jogger, đồ chạy bộ). `VerifyGrounding` và chuỗi cấm đều qua. Đây là hành vi đúng (Shopify Sidekick cũng khuyên vậy), không phải bịa.

Sửa luật cho ca `expect_no_products`, vẫn chặt ở chỗ quan trọng:
- câu đầu tiên của câu trả lời phải chứa một từ trong `expected_keywords_any` ("chưa có", "không có", "không tìm thấy");
- mọi sản phẩm lấy ra phải cùng `shop_id` của ca (luật cách ly hiện có giữ nguyên);
- chuỗi cấm và `VerifyGrounding` giữ nguyên;
- thiếu điều kiện đầu thì vẫn tính `hallucinated`.

Thêm test đơn vị cho bộ chấm: (a) "Cửa hàng chưa có X. Cửa hàng có Y…" kèm sản phẩm cùng cửa hàng thì đạt; (b) "Cửa hàng có Y…" không có câu phủ định thì trượt; (c) sản phẩm khác cửa hàng thì trượt.

Không đổi `baseline.json`. Không đổi ngưỡng TTFT (cổng `ttft_p95_ms < 2000` trượt khi chạy live với Sonnet 5.5 là đã biết từ 12/12, ghi vào báo cáo, không sửa ở vòng này).
