# Swarm `srch` — sửa F-15, F-16 (search) và F-17 (chat) theo review đêm 08–09/12

Luật chung: `.agents/briefs/dem-0812/common.md` (đọc trước). Kịch bản lỗi chi tiết: `.runs/dem-0812/review-night.md` §5.
Đọc skill `add-migration`; luật 2 và 9 `AGENTS.md`.

## Được sửa
`services/search/**` (gồm `queries/`, `migrations/` — chỉ thêm file mới, sqlc generate lại), `services/chat/internal/validator/**`.
## Cấm sửa
Mọi thư mục khác (đặc biệt `services/shipping`, `proto/`, `gen/go`, `services/{user,product,order,gateway,notification,assistant,payment}`, `web/`,
`docker-compose.yml`). Không sửa file migration đã có (`000004_suggest_pg_trgm.sql`): cần index mới thì thêm `000005_…`.

## Việc (mỗi mục: test tái hiện FAIL trước khi sửa)
1) F-16 (Vừa): `Suggest` (`services/search/internal/service/search.go` ~661-730) truyền chuỗi đã escape LIKE (`qLike`) vào `char_length`,
   `%`, `similarity`, `word_similarity`. Sửa: hai tham số riêng — `qFolded` cho hàm trigram/độ dài, `qLike` chỉ cho `LIKE … ESCAPE '\'`.
   Test: `"a_"` không vào nhánh fuzzy; `"ao_thun"` vẫn gợi ý gần đúng như `"ao thun"` khi tên chứa "ao thun".
2) F-15 (Vừa): ba truy vấn `SuggestCategories`, `SuggestCategoriesByShop`, `SuggestActiveShops` (`queries/search.sql`) có `OR` với nhánh
   không dùng được GIN (`slug LIKE '%…%'` không index, `word_similarity(…) >= 0.4` là hàm thường) ⇒ Seq Scan mỗi phím gõ. Sửa đơn giản nhất
   giữ nguyên kết quả: dùng toán tử có index (`$1 <% name_folded` với `SET LOCAL pg_trgm.word_similarity_threshold` hoặc so ngưỡng sau khi lọc
   bằng toán tử), và index trigram cho `slug` nếu vẫn lọc `slug LIKE` (migration `000005_`). Chứng minh bằng test tích hợp PG (`*_pg_test.go`
   theo mẫu sẵn có, cần `TEST_DATABASE_URL`/`SEARCH_TEST_DATABASE_URL` như test hiện có — tự skip khi thiếu) chạy `EXPLAIN` trên bảng ≥ 5.000 dòng
   với `SET enable_seqscan = off` không còn Seq Scan *bắt buộc*, hoặc khẳng định plan có `Bitmap Index Scan` trên index trgm. Ghi rõ lệnh chạy để
   manager chạy trên PG thật (Mac).
3) F-17 (Thấp): `services/chat/internal/validator/image.go` — host trong `CHAT_IMAGE_ALLOWED_HOSTS` chỉ được nhận khi đường dẫn (đã
   `path.Clean`, không `..`, không encode lại thành `..`) bắt đầu bằng `/media/`; áp cho cả chế độ `hybrid` (metadata có sẵn) lẫn chế độ tải
   HEAD/GET. Test: `http://gateway:8080/metrics` và `http://nexusmart.localhost/api/x` bị từ chối; `/media/shops/<uuid>/<hex>.png` được nhận;
   `/media/../metrics` bị từ chối.

## Kiểm (phải xanh)
`cd services/search && sqlc generate && gofmt -l . && golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./... && go test -race -count=1 ./...`
`cd services/chat && gofmt -l . && golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./... && go test -race -count=1 ./...`
Báo cáo theo mẫu `common.md`: file đã sửa, test mới, lệnh test PG manager cần chạy.
