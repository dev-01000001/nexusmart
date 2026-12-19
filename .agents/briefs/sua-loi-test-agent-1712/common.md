# Sửa lỗi đợt test_agent 17/12: luật chung cho 4 swarm (be-admin, site, seller-a, seller-b)

Thư mục làm việc: `/Users/Apple/Document/nexusmart-fix-1712`, một worktree trên nhánh `fix/test-agent-1712` tạo từ `main` 32ca5883.
Bốn swarm chạy CÙNG LÚC trên CÙNG worktree này. Mỗi swarm có brief riêng nêu thư mục được sửa và thư mục cấm.

Đọc trước:
- `AGENTS.md` và skill `ponytail` (lời giải đơn giản nhất mà đúng).
- `.agents/briefs/thuat-ngu-chuan/glossary.md`: áp cho mọi chữ người dùng thấy.
- `.agents/briefs/sua-loi-test-agent-1712/danh-sach.md`: toàn bộ danh sách lỗi, kèm mục bỏ qua.
- Nếu làm trong `web/`: thêm `web/CLAUDE.md` và skill `design-system`.

Số dòng trong brief tính ở commit 32ca5883. Lỗi đã được manager đối chiếu với mã, nhưng bạn vẫn đọc lại chỗ thực thi trước khi sửa.

## Luật cứng

**Phạm vi sửa**
- Chỉ sửa file trong phần «Được sửa» của brief bạn. Cần đổi chỗ thuộc swarm khác thì KHÔNG sửa. Ghi vào báo cáo: file:dòng và thay đổi cần làm.
- Sửa đúng nguyên nhân gốc với diff nhỏ nhất. Không refactor, không đổi chữ hay format ngoài chỗ cần sửa, không thêm phụ thuộc mới.
- Trước khi tự dựng component, dùng cái có sẵn: `web/src/components/ui/*` (`alert-dialog`, `field`…) và `web/src/components/app/*`.
- Export dùng chung trong `web/src/lib/**` và `web/src/components/**`: chỉ được thêm, không đổi hay xoá chữ ký mà swarm khác đang import.

**Test**
- Lỗi có logic (điều kiện, kiểm hợp lệ, tính toán, trạng thái lỗi, hỏi xác nhận khi form có thay đổi) phải có ít nhất một test tự động rơi vào nhánh lỗi cũ: fail trước khi sửa, pass sau khi sửa.
- Với web: tách hàm thuần rồi viết `node --test`, theo mẫu các tệp `*.test.mjs` có sẵn cạnh module.
- Với Go: `go test`, theo mẫu test có sẵn của gói.
- Test mới đặt trong TỆP MỚI tên `<module>.ta1712.test.mjs` (Go: `*_ta1712_test.go`). Chỉ sửa tệp test có sẵn khi tệp đó thuộc phần bạn được sửa và test cũ khẳng định hành vi lỗi.
- Sửa thuần CSS hoặc chữ (chữ gợi ý bị cắt, `scroll-margin`, vị trí `sticky`) không cần test. Ghi rõ lớp CSS hay chữ đã đổi. Manager kiểm trên trình duyệt thật.

**Lệnh cấm**
- Cấm công cụ ghi đè hàng loạt: `gofmt -w .`, `goimports -w .`, `golangci-lint run --fix`, `go mod tidy`, `prettier --write <thư mục>`, `cargo fmt` cả workspace, `sed -i` trên thư mục. Chỉ format file bạn đã sửa, gọi đích danh tên file.
- Không `git add`, `commit`, `stash`, `checkout`, `reset`, `restore`.
- Không `make up`, `make e2e`, `make e2e-web`, `make seed`, `make test-db`, không `docker compose`.
- Không `npm run build`, `npm run dev`, `next dev`, không mở trình duyệt hay dev server. Manager chạy các bước này khi nghiệm thu.
- Không sửa `web/tsconfig.json`, `web/next-env.d.ts`, `web/package*.json`, `_ledgers/**`.

**Lệnh ngắn**
- Mỗi lệnh phải xong trong khoảng 2 phút. Lệnh bị đẩy xuống nền thì phiên agy chết giữa chừng.
- Chạy đúng tệp, đúng tên. Web, chạy trong `web/`:
  - `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test <tệp>`
  - `npx eslint <các tệp đã sửa>`
  - `npx prettier --check <các tệp đã sửa>`
  - Cuối cùng chạy một lần `npx tsc --noEmit -p .`
- Go: `cd services/<svc> && go test -count=1 -run <Tên> ./internal/<gói>/` và `gofmt -l <tệp>`.

**Giữ nguyên**
- Bảo mật: dữ liệu người bán lọc theo `shop_id` lấy từ claims; BFF giữ kiểm phiên, CSRF và host site đã xuất bản.
- Tiền là `int64` VND.
- Chữ cho người dùng là tiếng Việt tự nhiên theo glossary, không lộ mã hay đường dẫn kỹ thuật.
- Giao diện theo `design-system`: chỉ token `--ui-*`, thang chữ Tailwind mặc định, không `text-[..]`, không hex.

## Báo cáo cuối (bắt buộc)

Viết theo đúng thứ tự mã lỗi trong brief, mỗi lỗi một mục:
- Mã lỗi.
- Nguyên nhân gốc (file:dòng).
- File đã sửa.
- Test đã thêm: tên, lệnh chạy, kết quả pass. Nếu không cần test thì ghi lý do.
- Phần chưa làm hoặc lệch brief, kèm lý do.
- Việc cần swarm khác hoặc manager làm.

Dán phần cuối output của các lệnh kiểm. Không khai «đã chạy» lệnh bạn chưa chạy.
