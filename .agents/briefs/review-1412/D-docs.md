# D-docs: ghi tài liệu cho đợt review-1412

Worktree: `/Users/Apple/Document/nexusmart-rv1412-fix`, nhánh `fix/review-1412`. Bản đối chiếu là `8e19863c` (prod `v1.0.1`).

## Được sửa / cấm

- Chỉ sửa hai file: `docs/research/on-dinh-dong-goi/loi.md` và `RELEASE_NOTES.md`.
- Không sửa file nào khác. Không commit, không chạy docker hay `make`.
- Không chép mật khẩu, token hay email tài khoản vào tài liệu.

## Nguồn (đọc trước khi viết)

- `/Users/Apple/Document/nexusmart/.runs/review-1412/TRIAGE.md`: phát hiện, mức lỗi, giao cho ai, kết quả gate và trình duyệt.
- Báo cáo từng vùng, cùng thư mục: `B1-report.md`…`B5-report.md`, `A1-report.md`, `W1-report.md`…`W4-report.md`, `F1-report.md`, `F2-report.md`, `F3-report.md`.
  - Báo cáo nhiều vòng thì lấy kết luận của vòng cuối.
- Lịch sử: `git log --oneline main..HEAD` và `git show --stat <sha>` trong worktree.
- Không tự suy ra số liệu. Số nào không có trong nguồn hay trong brief này thì bỏ, không ước lượng.

## 1. `loi.md`

- Bảng "Bước 5: trạng thái sửa":
  - Dòng L-27: thêm phần UI đã sửa (commit `3a679063`, `7e62e2c6`) và kết quả trình duyệt bên dưới.
  - Dòng L-41: đổi từ "Để sau v1.0.1" thành đã sửa ở `3a679063`, kèm kết quả trình duyệt.
- Thêm mục mới cuối file, tên "Bước 6: review-1412 (15/12)", gồm:
  - Bảng phát hiện đã sửa theo vùng (payment, order, notification, user, search, trợ lý AI, gateway, web, ui-flows, hydration #418). Cột: mã phát hiện, mức, việc đã sửa (một câu), commit, cách kiểm chứng.
  - Mục "Để sau": R3-svc-07 (P3); R6-ui-03, R6-ui-09; câu lỗi `PAYOUT_BLOCKED_BY_FEE_DEBT` của gateway ("lệnh rút tiền") lệch với của web ("chi trả"); ghi chú W2 về `orderView.ts:489` và việc gateway chưa trả `affects_escrow`; tab "Trả hàng/Hoàn tiền" ở `/seller/orders` 1440 px bị dòng "Hiển thị 1–9 / 9" đè (P3, có từ trước).
  - Mục "Cần chủ dự án quyết": R4-ai-03 (có gửi PII sang LLM không); vá React bằng `postinstall` hay nâng Next 16.
  - Ghi chú về L-08: đã đóng vì không tái hiện được. Sau đó F3 bắt được #418 chập chờn (6/48 lần tải trước khi vá) và đã vá.

## 2. `RELEASE_NOTES.md`

Thêm mục trên cùng, ngay dưới tiêu đề file: `## v1.0.2 (ứng viên, chưa phát hành)`. Theo khuôn của mục v1.0.1.

- **SHA:** `717ad7dc`, nhánh `fix/review-1412`. Chưa lên prod; chờ chủ dự án duyệt.
- **Phạm vi**, ghi rõ khác v1.0.1:
  - **Một migration mới:** `services/user/migrations/0021_refresh_token_expires_cap.sql`. Chỉ thêm cột cho phép NULL, `ADD COLUMN IF NOT EXISTS`, chạy tự động khi khởi động.
  - **Hợp đồng sự kiện:** `order.return_updated` có thêm `refund_amount_vnd` và `refund_method`.
  - **Mã lỗi mới:** `PAYOUT_BLOCKED_BY_FEE_DEBT` (409) và `PROVIDER_CIRCUIT_OPEN` (503); `docs/contracts.md` đã ghi.
  - **Web:** `postinstall` vá React đóng gói trong `next@15.5.29` (lỗi hydration #418). Không đổi Docker Compose hay `.env`.
- **"Sửa lỗi":** nhóm theo
  1. tiền, sổ cái, hoàn tiền;
  2. bảo mật;
  3. nghiệp vụ backend và thông báo;
  4. trợ lý AI;
  5. website cửa hàng, người bán, quản trị.

  Mỗi dòng có mã phát hiện, mức và commit. Viết cho người đọc ghi chú phát hành: nói việc người dùng thấy, không kể tên hàm trừ khi cần.
- **"Kiểm chứng":** dùng đúng các số ở mục 3.
- **"Lỗi đã biết":** lấy từ mục "Để sau" ở trên.

## 3. Số liệu gate (đã đo, dùng nguyên văn)

| Kiểm tra | Commit | Kết quả |
|---|---|---|
| `make up` | `18819cb4` | rc=0 |
| `make e2e` | `18819cb4` | 481 PASS, 0 FAIL, 1 SKIP (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, cần chạy tay, như v1.0.1). Hai commit sau chỉ đổi web và test |
| `make e2e-web` | `06970d57` | 97/97 |
| `make test-db` | `717ad7dc` | 11/11 service, 0 skip; order 1028 ca, payment 347 test Rust |
| `make lint`, `make test`, web `lint` / `format:check` / `tsc` / `test:unit` / `check:data` | `717ad7dc` | `make lint` rc=0; `make test` rc=0 (122 gói Go `ok`, 396 test Rust, 0 fail); web `lint` 0, `format:check` 0, `tsc` 0, `test:unit` 1617/1617, `check:data` 12/12 |
| ui-flows (Playwright, stack audit `:43000`) | `06970d57` web, `18819cb4` backend | platform 5/5, site 36/36, admin 6/6, seller 13/13, templates 8/8, journey 22/22 (90/90) |
| Lỗi #418 (`drip-repro`, tải lại trang chủ site) | image web `06970d57` | 0/48 (3 site, 1440 px) và 0/16 (390 px); trước khi vá 6/48 |
| Eval trợ lý AI | `28d7f22d` trở đi | 109/109; prompt injection 45/45 |

**Trình duyệt thật, 1440 và 390 px, console sạch, ĐẠT:**

- **L-27:** sau khi người mua dùng hết lượt Flash Sale (`per_user_limit=1`):
  - trang sản phẩm báo đã hết lượt;
  - `/flash-sale` có nút "Đã dùng hết lượt";
  - giỏ và thanh toán dùng giá thường.
- **L-41:** đơn đã huỷ có "Thực nhận" 0₫ ở chi tiết và danh sách đơn của người bán.
- **Trang chủ site:** hiện giá Flash Sale đang chạy.
- **Admin duyệt rút tiền khi cửa hàng còn nợ phí:**
  - hiện câu báo lỗi và nút "Chuyển sang từ chối" kèm lý do điền sẵn;
  - phản hồi 409 do Playwright giả lập; đường backend có test PG `pg_rv1412_*`.

## Giọng văn

- Tiếng Việt, câu ngắn, theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- Không dùng "bạn" trong tài liệu kỹ thuật.
- Không thêm dòng ghi công AI.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/review-1412/D-report.md`: file đã sửa, các mục đã thêm, chỗ nào thiếu nguồn nên bỏ qua.
