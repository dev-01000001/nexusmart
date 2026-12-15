# G: làm cứng bộ lọc Trợ lý AI (S6-01..S6-10)

Đọc `CHUNG.md` và `S6-report.md` trước.

## Vùng sở hữu
- Được sửa: `services/assistant/**`, `evals/assistant/**`.
- Cấm sửa: `services/payment/**`, `services/order/**`, `docs/contracts.md`, `web/**`, `proto/**`, `gen/**`.

## Nguyên nhân gốc, sửa một lần chứ không vá 6 chỗ
S6-01..S6-06 đều đến từ hai chỗ lệch:
1. Bước kiểm lúc lưu chuẩn hoá chuỗi khác với bước kiểm lúc dựng prompt.
2. Code kiểm trên bản đã chuẩn hoá nhưng lại gửi bản thô.

Quy tắc:
- Có MỘT hàm chuẩn hoá export trong `internal/guardrail` (xoá Cf, U+180E, U+034F và Cc trừ `\n`, `\r`, `\t`), dùng cho MỌI phép so khớp: injection, link/domain, FilterOutput, profileSystemColonRe, từ khoá cấm. Dùng lại `stripInvisible` nếu đã đúng; không tạo bản thứ hai trong `service`. `stripInvisibleFormatRunes` của profile phải gọi về hàm này hoặc bị xoá.
- Đã kiểm cái gì thì gửi đúng cái đó cho LLM.

## Việc cụ thể
- **S6-01:** ở `chat.go` (khoảng 1082), `retriever.go` (khoảng 728), `reviews.go` (khoảng 247) và chỗ thứ tư S6 nêu, luôn dùng `SanitizedText`. Nếu nó rỗng thì KHÔNG gửi nội dung rỗng: bỏ lượt hoặc đoạn đó, hoặc thay bằng chữ giữ chỗ có sẵn (ví dụ `redactedHistoryUserText`). Kiểm xem client LLM làm gì với message rỗng trước khi chọn.
- **S6-02:** lượt `user` (lượt hiện tại và lịch sử) trong payload `llmMsgs` dùng bản đã làm sạch (`CheckUserInput(...).SanitizedText` hoặc hàm chuẩn hoá). CHỈ làm sạch payload gửi LLM. Nội dung lưu DB và hiển thị cho khách giữ nguyên bản thô, để emoji ghép trong chat không vỡ (lặp lại S4-07 là hồi quy).
- **S6-03:** `decodePlausibleBase64`: xoá ký tự ẩn TRƯỚC khi tính tỷ lệ ký tự in được.
- **S6-04/05:** `greeting` (Textarea nhiều dòng) và `knowledge[].answer` (Textarea nhiều dòng):
  - lúc lưu, cho phép `\n` (và `\r\n`), ZWJ, ZWNJ;
  - TỪ CHỐI BiDi (`U+202A..202E`, `U+2066..2069`, `U+200E`, `U+200F`), ZWSP, BOM, Unicode Tags, các Cf còn lại, và Cc khác `\n`, `\r`, `\t`.
  - `knowledge[].question` là Input một dòng: dùng cùng quy tắc với `display_name`.
  - Mọi phép so khớp lúc lưu chạy trên bản chuẩn hoá.
  - Prod có 0 dòng hồ sơ và 0 dòng kiến thức (manager đếm chỉ đọc 15/12), nên không cần làm sạch dữ liệu cũ. Đường dựng prompt vẫn phải chuẩn hoá để phòng thủ.
  - Câu báo lỗi tiếng Việt, giọng trang trọng (người bán), không gọi "bạn".
- **S6-06 FilterOutput:**
  - Đọc `stream_redactor.go` TRƯỚC: nếu FilterOutput đổi độ dài chuỗi ở mọi lần gọi, bộ đệm giữ lại của redactor có thể lệch.
  - Cách làm: chạy mẫu trên bản thô như cũ. Chỉ khi bản đã chuẩn hoá có khớp mà bản thô không có thì trả bản chuẩn hoá đã che; còn lại trả nguyên bản thô, để emoji ghép trong câu trả lời bình thường không mất.
  - Thêm test: bí mật bị tách bằng ZWJ nằm vắt qua ranh giới hai chunk stream.
- **S6-07:** `seller.go` (khoảng 1320): FilterOutput chạy trên `Sender` đã chuẩn hoá. Chỉ một dòng, và sẽ tự đúng khi FilterOutput đã sửa.
- **S6-08:** chunk `knowledge`/`shop_faq` lúc dựng prompt (`tools/registry.go` khoảng 417-447, `shop_policy.go` khoảng 602-642): thêm FilterOutput như `display_name` đang có.
- **S6-09** (P3, nên làm vì rẻ): tên hoặc câu gợi ý chỉ gồm ZWJ/ZWNJ trả câu báo đúng ngữ cảnh ("không được để trống"). Bỏ trùng `starter_prompts` trên bản chuẩn hoá.
- **S6-10:** thêm các ca test còn thiếu:
  - ZWNJ;
  - greeting và knowledge (cả BiDi, ZWSP, Cc, và một ca nhiều dòng hợp lệ có emoji ghép phải lưu được);
  - `Sender` có ZWJ;
  - lượt assistant chỉ gồm Cf hoặc Unicode Tags;
  - Base64 có ZWJ;
  - assert prompt SuggestReply khác rỗng.

## Eval
- `evals/assistant` chế độ mock phải giữ 100% bộ hiện có (109/109, prompt injection 45/45).
- Thêm các payload S6 làm ca injection mới: Unicode Tags trong lượt user, Base64 có ZWJ, BiDi trong greeting nếu harness hỗ trợ. Báo tổng mới.
- Hoàn nguyên `history.jsonl` sau khi chạy.

## Lệnh phải xanh và dán output
- `cd services/assistant && gofmt -l . && golangci-lint run ./... && go test -race -count=1 ./...`
- Test PG trên DB mới: tự tạo `assistant_db_g1`, chạy `TEST_ASSISTANT_DB_URL=... go test -race -count=1 -p 1 -v ./internal/store ./migrations`, chỉ được skip test Redis.
- Eval mock ở `evals/assistant`.
