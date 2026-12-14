# Rà lại code đợt sửa 13–14/12 (review-1412): luật chung

Prod đang chạy `8e19863c` (tag `v1.0.1`). Đợt sửa vừa qua gồm tàu 1–7 và chuyến T27 của các phiên 1–6. Code đổi trong dải `0337f1c2..8e19863c`: khoảng 44 nghìn dòng không tính test. Manager muốn một lượt review độc lập để tìm lỗi còn sót trước khi đóng bản.

## Chế độ: CHỈ ĐỌC

- **Nơi làm:** chỉ trong worktree riêng ghi ở brief vùng của bạn (detached HEAD tại `8e19863c`). Đọc `AGENTS.md`, `CLAUDE.md` ở gốc. Đọc thêm `web/CLAUDE.md` hoặc `services/payment/CLAUDE.md` nếu vùng của bạn nằm ở đó.
- **Không sửa file nào đã có trong git.** Được tạo file test tạm (Go `zz_rv1412_*_test.go`, Rust test trong `tests/zz_rv1412_*.rs`, web `*.rv1412.test.mjs`) để chứng minh một lỗi. Chép nguyên code test và output vào báo cáo, rồi **xoá file tạm**. Lúc báo xong, `git status --porcelain` trong worktree phải rỗng.
- **Cấm:**
  - `git commit`, `git stash`, `git checkout`;
  - docker, `make up|seed|e2e|e2e-web|test-db`, `npm run build`;
  - gọi stack audit (`*.nexusmart.localhost:43000`, `:48080`) hoặc prod.
- **Được chạy:**
  - `go test` theo package trong module;
  - `cargo test` trong `services/payment`;
  - `npm run test:unit`, hoặc `node --test <file>` trong `web/` (`node_modules` đã symlink sẵn);
  - `rg`, `git log`, `git show`, `git diff`;
  - MCP `codebase-memory`.
  - Đặt PATH trước: `export PATH="$HOME/.local/bin:$HOME/go/bin:$HOME/.cargo/bin:$PATH"`.
- **Test PG/NATS tự skip khi thiếu DB.** Không được coi test bị skip là "ok": grep `skip` trong output. Lỗi cần Postgres thật mới chứng minh được thì viết sẵn test, ghi "cần manager chạy test-db", rồi xoá file.

## Cách xem thay đổi

```bash
git log --format='%h %ad %s' --date=short 0337f1c2..8e19863c -- <đường dẫn vùng>
git diff 0337f1c2 8e19863c -- <đường dẫn vùng> ':!**/*_test.go'
```

Ngữ cảnh từng bản sửa:
- `docs/research/on-dinh-dong-goi/loi.md`: bảng lỗi và bảng trạng thái Bước 5;
- `RELEASE_NOTES.md`;
- brief đã giao: `.agents/briefs/r2-on-dinh-dong-goi/T*.md` và `.agents/briefs/sau-trinh-bay-1212/**`;
- `docs/research/<phiên>/de-xuat.md`;
- `docs/contracts.md`.

## Tìm gì

Lỗi đúng sai mà dải này đưa vào, hoặc làm lộ ra:
- tiền tính sai, ghi sổ trùng hay thiếu, bút toán lệch Nợ/Có, tràn số hoặc ra số âm;
- thiếu idempotency, race, khoá thiếu hoặc sai thứ tự;
- máy trạng thái có lỗ: chuyển trạng thái không hợp lệ, kẹt trạng thái;
- authz: kiểm quyền theo đối tượng; `shop_id`/`user_id` phải lấy từ claims đã xác minh, không tin client; lộ dữ liệu người khác;
- lệch hợp đồng giữa proto, gateway, BFF và UI: tên field, đơn vị, nghĩa của `optional` hay giá trị 0;
- bản Postgres và bản bộ nhớ (memory store) hành xử khác nhau;
- hồi quy ở luồng đang chạy;
- test qua mà không kiểm gì thật (assert rỗng, mock nuốt lỗi, skip).

Không cần báo: style, đặt tên, refactor tuỳ ý. Over-engineering chỉ ghi một dòng ở cuối nếu thật rõ.

## Đã biết, không báo lại

- `L-09` (một phần), `L-25`, `L-36`, `L-10`, `L-41` (UI "Thực nhận"). `L-27` phần UI: web chưa dùng `user_remaining`, manager đã biết.
- `L-33`, các mục để sau v1.0.0: PAY-03, COD-03, IDEM-02, ESC-03, REF-04(a), PAY-02, COD-01/FEE-02, FEE-01, FEE-03, IDEM-03.
- `L-34` đã đóng có lý do: xem dòng L-34 trong `loi.md`.
- Chủ dự án chốt (11/12): phí trả hàng người mua chịu mà không thu được thì sàn chịu.
- Prod chạy VietQR, ZaloPay, GHN và LLM ở chế độ mock.
- Các mục bảo mật `v-*` đã ghi trong `docs/SECURITY_REPORT.md`.
- 8 use case mức Thấp chưa cài đặt.

Nếu thấy một mục "đã biết" thật ra nặng hơn hoặc khác với chỗ đã ghi, thì vẫn báo và ghi rõ là khác ở đâu.

## Mức độ (theo `loi.md`)

- **P0:** sai tiền, lộ dữ liệu người khác, hoặc chặn luồng mua chính.
- **P1:** gate đỏ, hoặc một chức năng chính của admin hay người bán hỏng.
- **P2:** luồng phụ sai, thông báo sai, số liệu lệch.
- **P3:** tài liệu, công cụ, chữ.

## Báo cáo

Ghi vào `/Users/Apple/Document/nexusmart/.runs/review-1412/<mã vùng>.md` (đường dẫn tuyệt đối, ở cây chính chứ không phải worktree). Nội dung:

1. **Bảng phát hiện**, sắp theo mức, nhiều nhất 20 dòng. Không có lỗi nào thì ghi "0 phát hiện": như vậy vẫn là kết quả tốt, không cần độn. Mỗi dòng gồm:
   - mã `<vùng>-NN`;
   - mức;
   - tóm tắt;
   - `file:dòng` tại `8e19863c`;
   - kịch bản lỗi cụ thể: đầu vào và trạng thái → kết quả sai;
   - bằng chứng: truy code từng bước kèm `file:dòng`, hoặc lệnh test và output;
   - độ chắc: `đã chứng minh bằng test`, `truy code chắc chắn`, hoặc `nghi vấn`;
   - hướng sửa ngắn.
2. **Đã kiểm, không lỗi:** những phần đã đọc kỹ và thấy đúng, mỗi mục một dòng. Phần này cho manager biết bạn đã phủ tới đâu.
3. **Chưa kịp xem:** phần nào trong vùng chưa đọc tới.
4. **Lệnh đã chạy và kết quả.**

Đặt mục tiêu xong trong khoảng 90 phút. Ưu tiên chiều sâu ở đường tiền và authz hơn là phủ rộng.
