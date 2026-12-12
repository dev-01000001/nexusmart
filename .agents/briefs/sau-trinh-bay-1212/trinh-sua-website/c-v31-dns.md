# Swarm C (bảo mật v-31): bản ghi DNS tên miền con bị nhận nhầm hoặc xóa nhầm

Mục bảo mật do phiên 6 chuyển sang. Fingerprint: `tenant-isolation:user:site-subdomain-dns-race-and-zone-record-deletion`. Chi tiết và kế hoạch tái hiện nằm trong `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md` (tìm fingerprint, chỉ đọc).

Đọc trước: `AGENTS.md`, skill `platform-stack`. Áp dụng luật chung trong `common.md` (báo cáo, không chạy git/make/docker), trừ phần web.

## Phạm vi

**Được sửa:**

- `services/user/internal/cloudflare/` (`live.go`, `mock.go`, `cloudflare.go`, test);
- `services/user/internal/service/sites.go` và test mới hoặc test có sẵn trong `services/user/internal/service/`;
- `services/user/internal/site/validate.go` (danh sách tên miền con giữ chỗ) và test của nó.

**Cấm sửa:**

- `proto/`, `gen/go`, migration, file sqlc sinh;
- `web/`, mọi service khác.

Nếu cần query mới thì dừng lại, ghi vào báo cáo, không tự thêm. `LockDomainHost` và các query `ForUpdate` sẵn có thường đã đủ.

## Lỗi

`SaveSiteDraft` (`sites.go:287`) và `PublishSite` (`:507`) gọi `cf.EnsureSubdomainRecord` **trước** transaction và không khóa `LockDomainHost`. `LiveClient.EnsureSubdomainRecord` (`live.go:200-233`) gặp CNAME trùng tên thì trả luôn ID của nó, không kiểm `content` có trỏ về `originHost` hay không, và không báo đó là bản ghi có sẵn hay vừa tạo. Sau đó code xóa bản ghi theo ID đó ở ba chỗ: khi rollback (`:395`, `:621`) và sau khi đổi tên (`:408`, `:634`).

Hậu quả, khi chạy `CF_MODE=live`:

1. **Đua giành tên miền con:**
   - Shop A và B cùng giành `x`. A tạo bản ghi R1; B GET thấy R1 và nhận luôn.
   - Bên thua transaction xóa R1, nên website của bên thắng mất DNS.
   - Đổi thứ tự cũng vậy: B tạo, A nhận, B thua rồi xóa.
2. **CNAME có sẵn trong zone:** người bán đặt tên miền con trùng một CNAME có sẵn (ví dụ `shops`, `origin` hay bản ghi vận hành), nhận ID đó, rồi xóa nó khi đổi tên.
3. **Đổi tên rồi xóa muộn:** A đổi `x` thành `y`, commit (nhả `x`), rồi mới xóa bản ghi `x`. Trong khoảng hở đó B giành `x` và nhận đúng bản ghi sắp bị xóa.

Prod hiện đặt `CF_MODE=mock`, nên chưa khai thác được. Phải sửa trước khi bật Cloudflare thật.

## Yêu cầu (tiêu chí nghiệm thu)

1. **Không nhận bản ghi lạ.**
   - `EnsureSubdomainRecord` gặp CNAME trùng tên mà `content` khác `originHost` (so sau khi bỏ dấu chấm cuối, không phân biệt hoa thường) thì trả lỗi sentinel mới, ví dụ `ErrDNSRecordConflict`. Không trả ID đó.
   - Service ánh xạ lỗi này thành `AlreadyExists` với mã `SUBDOMAIN_TAKEN`, hoặc `FailedPrecondition` với mã rõ nghĩa (chọn một, ghi lý do), và không xóa gì.
2. **Tuần tự hóa theo host.** Đặt toàn bộ đoạn "kiểm tên còn trống, rồi gọi Cloudflare, rồi ghi dòng `domains`" cho host mới vào **một** transaction có khóa `LockDomainHost(host)`.
   - Gọi Cloudflare trong lúc giữ khóa là chấp nhận được: `domains.go` đã làm vậy, có timeout.
   - Bên đến sau phải chờ khóa, thấy tên đã bị lấy thì trả `SUBDOMAIN_TAKEN` **mà không gọi Cloudflare**.
   - Giữ đúng thứ tự khóa hiện có: shop, rồi site, rồi host. Có test thứ tự khóa ở `unify_sites_test.go`.
3. **Chỉ xóa bản ghi do chính lời gọi này tạo.**
   - `EnsureSubdomainRecord` trả thêm cờ `created`.
   - Khi rollback, chỉ xóa nếu `created == true`.
4. **Xóa bản ghi tên cũ an toàn.** Sau khi đổi tên, chỉ xóa bản ghi của host cũ trong một transaction có `LockDomainHost(oldHost)`, và chỉ khi không còn dòng `domains` nào giữ host đó (hoặc giữ đúng `cf_record_id` đó). Nếu đã có shop khác giành thì bỏ qua và ghi log.
5. **Danh sách giữ chỗ.** Chặn tên miền con trùng nhãn đầu của `CF_CNAME_TARGET` và `CF_ORIGIN_HOST`. Mặc định là `shops` và `origin`. Cách đơn giản nhất là thêm hai nhãn này vào `reservedSubdomains`; nếu cấu hình khác thì kiểm thêm trong service. Ghi rõ đã chọn cách nào.
6. **Mock giữ nguyên hành vi** cho dev và e2e: `CF_MODE=mock` vẫn chạy như cũ, chỉ đổi chữ ký hàm.

## Test bắt buộc

Mỗi test phải fail trên code cũ. Chạy được bằng `go test -race`, không cần mạng.

Dùng `httptest` giả API Cloudflare v4 có trạng thái: GET, POST và DELETE `/zones/{zone}/dns_records`, lưu trong bộ nhớ.

1. **Đua, hai thứ tự.** Hai shop cùng `SaveSiteDraft` (site đã xuất bản) sang cùng tên miền con.
   - Dùng kênh hoặc hook để ép đúng thứ tự xấu.
   - Kết quả: bản ghi của bên thắng **còn** trên fake server; bên thua nhận `SUBDOMAIN_TAKEN`.
   - Nếu store bộ nhớ dùng trong test service không mô phỏng được `LockDomainHost`, hãy viết test ở mức `cloudflare` cho các ý 1 và 3, cộng test service kiểm thứ tự khóa và lời gọi. Ghi rõ giới hạn vào báo cáo.
2. **CNAME lạ có sẵn.** Đặt sẵn `promo.<root>` trỏ `external.example.net`. `SaveSiteDraft('promo')` bị từ chối, và fake server không nhận lệnh DELETE nào.
3. **Rollback chỉ xóa bản ghi vừa tạo.**
4. **Đổi tên:** host cũ đã có shop khác giữ thì không xóa.
5. **`reservedSubdomains`:** `shops` và `origin` bị chặn.

## Lệnh phải xanh (chạy trong `services/user`, PATH xem `CLAUDE.md`)

- `gofmt -l .` (rỗng);
- `go vet ./...`;
- `golangci-lint run ./...`;
- `go test -race ./...`.

Không chạy `make test-db`, `make e2e`; manager chạy.

## Báo cáo

Theo mẫu `common.md`, cho từng ý 1–6 và từng test, ghi file:dòng. Ghi rõ phần nào chưa chứng minh được bằng test.
