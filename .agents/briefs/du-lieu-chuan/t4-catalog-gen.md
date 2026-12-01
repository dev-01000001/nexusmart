# Task 4 — catalog-gen đúng ngành (du-lieu-chuan, đợt B)

Đọc `.agents/briefs/du-lieu-chuan/plan.md` (mục "Luật an toàn cho worker", "Global Constraints", "Task 4" — đã sửa 01/12) và
`.agents/briefs/du-lieu-chuan/design.md` §2 (hàng "20.000 SP sinh tự động lệch danh mục") + §6.5 mục catalog-gen.

Hiện trạng lỗi: `tools/catalog-gen/internal/generator/generator.go` chỉ có mẫu may mặc; `resolveArchetypePool` (~dòng 696) rơi về
`ao-thun` cho mọi danh mục lạ → "Áo thun Cotton Compact… (NM05804)" nằm trong "Thiết bị âm thanh", "Đặc sản khô"…; tên lộ mã `(NMxxxxx)`;
ảnh dùng lại 18 ảnh quần áo. Commit `20f116f8` đã bỏ danh mục cấm + con của nó: giữ hành vi đó.

Việc (TDD, test hỏng trước):
1. Mẫu SP (`itemArchetype`) cho **mọi danh mục lá** trong `tools/seed/data/categories.json` (36 lá; đọc file để biết slug), tiếng Việt
   tự nhiên đúng ngành (thuộc tính, chất liệu/quy cách, khoảng giá VND thực tế, khối lượng). Không thương hiệu thật, không hứa chữa bệnh.
   Lá `sach-an-pham` không có mẫu (sách thật dính bản quyền) → không sinh.
2. Bỏ fallback về `ao-thun`: danh mục không phải lá, không có mẫu, hoặc không có trong pool ảnh → không sinh SP vào đó.
3. Tên không có mã `(NM…)`; tổ hợp thuộc tính đủ khác nhau để 20.000 tên → slug không trùng (CreateProduct có race slug khi chạy
   song song 24 luồng, loader không thử lại `AlreadyExists`). SKU code vẫn có mã duy nhất.
4. Cờ `--image-pool <file>`: JSON `{ "<leaf slug>": ["<url>", …] }` (bắt buộc khi không `--dry-run`; `--dry-run` dùng pool giả lập
   ảnh tĩnh); ảnh SP/SKU chọn từ pool của đúng lá.
5. Test trong `generator_test.go`: `TestEveryLeafHasArchetype` (trừ `sach-an-pham`), `TestNamesHaveNoCodeSuffix`,
   `TestNamesMatchCategory` (SP ở lá ngoài gốc `thoi-trang` không chứa áo/quần/tất/polo/jogger/boxer/brief), `TestUniqueSlugsAt20000`
   (slug hoá như `services/product` — đọc hàm slug ở đó, chỉ đọc), `TestDeterministicSeed`, `TestSkipsLeavesWithoutPool`.

LUẬT AN TOÀN (bắt buộc): working tree có file CHƯA commit của phiên khác. Cấm `git stash|checkout|restore|reset|clean|add|commit`;
cấm formatter/sinh mã toàn repo (`gofmt -w .` ở root, `go mod tidy`, `make proto`); cấm `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`.
Chỉ sửa trong `tools/catalog-gen/**` (gofmt chỉ trong thư mục đó). Seed (`tools/seed/**`) do swarm khác sửa: KHÔNG đụng.

Kiểm (trong `tools/catalog-gen`): `go test -race ./...`, `gofmt -l .` rỗng, `golangci-lint run ./...` 0,
`go run ./cmd/catalog-gen --dry-run --count 2000` chạy được (in tóm tắt phân bố theo lá).

Báo cáo cuối (tiếng Việt, ngắn): file đổi; số lá có mẫu; output các lệnh kiểm; 10 tên mẫu ngẫu nhiên ở 5 ngành khác nhau.
