# Swarm `be2` vòng 4 — UC-SHIP01 (Cao): ánh xạ địa chỉ cũ → mới toàn quốc từ dữ liệu Cục Thống kê

Luật chung: `.agents/briefs/dem-0812/common.md`. Đọc skill `add-migration`, `add-rpc`; luật 1, 2, 9 `AGENTS.md`.
Nghiên cứu đã duyệt (nguồn, errata, bất biến, thiết kế): `.runs/dem-0812/shipdata-report.md` §2 và §6 — làm theo, đọc kỹ trước khi code.

## Được sửa
`tools/import-vn-wards/**`, `services/shipping/**`, `proto/nexusmart/shipping/v1/shipping.proto` (chỉ thêm field/message, tương thích ngược)
+ `make proto` (chỉ giữ thay đổi `gen/go/nexusmart/shipping/**` — swarm `be` có thể đang sinh gen cho proto khác: KHÔNG đụng thư mục gen khác),
mục shipping/address trong `docs/contracts.md`. KHÔNG sửa `web/**` (UI chọn ứng viên giao swarm `site` sau khi có hợp đồng), service khác.

## Việc
1. Script `tools/import-vn-wards/import_vn_legacy_mappings.py` (chỉ Python stdlib, mẫu `import_vn_wards.py`): `--fetch` từ URL NSO trong báo cáo
   hoặc `--nso-xlsx <path>`; KIỂM SHA256 tệp tải về đúng `213966723785859dedd7c88965d6f12f8c3c508c91796e003804cf60a1054fc2` (lệch ⇒ dừng, báo).
   Chuẩn hoá (NFC, zfill(5)), áp đúng 4 errata có assert (§6.2), phân loại `merge_scope`, bất biến fail-fast (§6.2 bước 3: 63/696/10.035/34/3.321,
   100% khoá ngoại có trong `vn_admin_2025.json.gz`…). Đối chiếu OSS kiểm chéo nếu tải được (pin commit); không tải được ⇒ ghi rõ, không chặn.
   Đầu ra tất định: `services/shipping/internal/address/data/vn_legacy_mappings_2025.json.gz` (gzip mtime=0, JSON sắp xếp) + `data/SOURCES.md`
   (URL, ngày tải UTC, SHA256 xlsx/json/json.gz, phiên bản script). Chạy script thật, commit-ready dữ liệu. KHÔNG tự tạo/sửa tay dòng ánh xạ nào
   ngoài 4 errata đã kiểm chứng.
2. `services/shipping`: thay mảng `legacyMappings` hardcode (`internal/address/data.go:479-568`, có 3 ví dụ trỏ SAI) bằng dữ liệu nhúng `go:embed`;
   gộp vào `CatalogChecksum()` để PG re-seed khi đổi. Migration MỚI (`000001_` kiểu shipping, forward-only): bỏ UNIQUE theo tên chuẩn hoá, khoá theo
   `(legacy_province_code, legacy_district_code, legacy_ward_code, ward_code)`, thêm `merge_scope`, `is_default_target`. Sửa `NormalizeName()` theo §6.2
   bước 5 (bóc tiền tố theo cấp đúng một lần, ưu tiên khớp có dấu + loại đơn vị trước khi hạ không dấu).
3. Proto `MapLegacyAddressResponse` (tương thích ngược): giữ trường cũ cho kết quả duy nhất/mặc định; thêm `bool ambiguous`, `string match_level`,
   `repeated LegacyCandidate candidates` (mỗi ứng viên: province/ward code+name mới, legacy codes, merge_scope, is_default). Hành vi theo §6.3:
   tách dân số ⇒ ambiguous + 2–5 ứng viên; PARTIAL_ALL_POP ⇒ mặc định + ứng viên khác; thiếu huyện cũ/đồng âm ⇒ ứng viên kèm tên huyện cũ;
   đơn vị giải thể trước 2025 ⇒ chỉ tỉnh mới (found=false ở cấp xã, match_level="province"). Gateway đang trả các trường cũ — ghi trong báo cáo
   các trường mới cần gateway/web nối (swarm khác làm).
4. Test: unit cho script (bất biến + errata trên mẫu xlsx nhỏ tự tạo trong test), unit Go cho tra cứu (3 ví dụ sai cũ nay đúng theo dữ liệu NSO:
   Linh Trung→26800, Phường 1 Bình Thạnh→26944, Láng Thượng→00199; một phường tách 4–5 phần ⇒ ambiguous; đồng âm thiếu huyện ⇒ ứng viên), test PG
   cho migration + seed (tự skip khi thiếu DB).

## Kiểm
`python3 -m unittest` script; `cd services/shipping && gofmt -l . && golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./... &&
go test -count=1 -race ./...`; `buf lint`; `cd gen/go && go build ./...`. Báo cáo theo mẫu common.md + kích thước tệp dữ liệu + hợp đồng proto mới.
