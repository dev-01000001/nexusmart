# Kế hoạch đóng gói bản nộp

## Đã có

| Phần | Hiện trạng | Thiếu |
|---|---|---|
| Chạy bằng compose | `make up` build 13 service và web từ mã nguồn (15 khối `build:`, không có `image:`). `make demo-reset` = `down -v` → `up --wait` → `seed` | Không gắn phiên bản cho image. Lần đầu build mất khoảng 17 phút. Stack chạy tốn khoảng 3,7 GB RAM cho 30 container, tính cả bộ observability (đo trên stack audit) |
| File `.env` | `.env.example` có khoá dev (`ALLOW_DEV_KEYS`), mock thanh toán và vận chuyển | Chưa thử trên một bản clone sạch |
| Dữ liệu mẫu | `tools/seed/seed.mjs` có 3 lớp (Nền / Trưng bày / Hoạt động), idempotent | Ảnh sản phẩm lấy từ `tools/seed/.cache/images` (23 MB), thư mục này bị gitignore. Người chấm clone về sẽ không có ảnh. e2e làm bẩn dữ liệu mẫu (`loi.md` L-09) |
| Helm/K8s | 14 chart trong `deploy/helm` (tag `0.1.0`), `deploy/k8s` có `deploy.sh`, `rollback.sh`, `create-secrets.sh`, CNPG, cấu hình kind | Tag chưa khớp phiên bản phát hành |
| CI | `deploy.yml` build 16 image, quét Trivy, đẩy GHCR. Chỉ chạy tay | Chưa đẩy bản nào gắn tag |
| Sao lưu | `tools/backup` (`make backup`, `make restore-drill`) | — |
| Kiểm thử | `tests/e2e`, `tests/e2e-web`, `tests/playwright`, k6 trong `tests/load` (checkout, flash sale, tìm kiếm). Coverage cũ: order 65,9%, payment 85,25%, promotion 68,5% (`FINAL_REPORT.md:122`) | Chưa có một báo cáo test duy nhất cho bản phát hành. Số coverage cần đo lại |
| Tài liệu | `FINAL_REPORT.md`, các báo cáo giai đoạn, `SECURITY_0A_REPORT.md`, `contracts.md`, `docs/adr/`, `bao-cao-do-an/` (docx, pdf, slide) | `DEMO.md` đã cũ (L-11). Chưa có hướng dẫn cài đặt riêng, release notes, git tag |

## Đề xuất bộ nộp

1. **Phiên bản.**
   - Khi chủ dự án đồng ý chốt: gắn tag git `v1.0.0` và build image `nexusmart-<service>:1.0.0` từ đúng tag đó.
   - Helm chart dùng cùng tag.
   - Sau khi chốt chỉ nhận sửa lỗi, mỗi lần sửa ra `v1.0.x`.
2. **Một lệnh cho người chấm:** `make demo`.
   - Nếu chưa có `.env` thì chép từ `.env.example`.
   - Sau đó `up --wait`, rồi seed hai lớp Nền và Trưng bày.
   - In ra URL và tài khoản.
   - Có hai cách lấy image, cần chủ dự án chọn:
     - (a) Build từ mã nguồn: khoảng 17 phút. **Cần mạng ngoài:** ngoài base image, `next/font/google` tải 5 font từ Google Fonts lúc `npm run build`. Gate 12/12 23:44 đã đỏ vì `ETIMEDOUT` khi máy tải cao (Be Vietnam Pro, IBM Plex Sans, Plus Jakarta Sans, Work Sans). Máy chấm mạng yếu hoặc không có mạng sẽ không build được web. Cách bỏ phụ thuộc: chuyển sang `next/font/local` với file font trong repo (kiểm giấy phép OFL), việc của phiên sở hữu `web/src/styles` hoặc layout site.
     - (b) File `docker-compose.release.yml` kéo image đã build sẵn, từ GHCR hoặc từ file `docker save` kèm theo.
3. **Dữ liệu demo sạch.**
   - Đưa ảnh seed vào repo (cần kiểm giấy phép ảnh), hoặc để seed dùng ảnh thay thế khi thiếu thư mục cache.
   - Dọn dữ liệu e2e (L-09): e2e dùng cửa hàng riêng, hoặc gate kết thúc bằng `demo-reset`.
   - Lỗi trong DLQ do e2e cố ý bơm vào chỉ có trên stack test, không có trên bản demo.
4. **Thử trên máy sạch, đây là tiêu chí nghiệm thu của việc đóng gói.**
   - Clone tag vào một thư mục mới, đặt `COMPOSE_PROJECT_NAME` và cổng riêng, chạy `make demo`.
   - Đi kịch bản demo ở 390 và 1440: mua COD, người bán xử lý đơn, admin duyệt, trợ lý trả lời.
   - Đo thời gian từ lúc clone đến khi chạy được.
5. **Tài liệu.**
   - `docs/INSTALL.md`: yêu cầu máy (RAM, Docker), một lệnh chạy, cổng, cách reset, lỗi hay gặp.
   - Cập nhật `docs/DEMO.md`: tài khoản admin, người mua, 14 người bán, nhân viên 6 vai trò, kịch bản 15 phút.
   - `RELEASE_NOTES.md` cho v1.0.0.
   - `docs/TEST_REPORT.md`: kết quả gate (lint, unit, test-db, e2e, e2e-web), coverage của Order, Payment, Promotion so với mục tiêu 60%, kết quả k6, danh sách UC lấy từ `ma-tran-luong.md`.
   - `docs/SECURITY_REPORT.md`: bản đã soát của `kien-truc-bao-mat.md`, đối chiếu với báo cáo 0A.
6. **Báo cáo đồ án** (`bao-cao-do-an/`): cập nhật số liệu cuối (số UC, test, coverage, lỗ hổng đã sửa). Cần chủ dự án cho biết phiên nào được sửa thư mục này.

## Cần chủ dự án trả lời

1. Hạn nộp, và trường yêu cầu nộp những gì: mã nguồn (zip hay link git), file báo cáo (khổ, số trang), slide, video demo, URL chạy thật, hay image Docker?
2. Máy người chấm có Docker và bao nhiêu RAM? Có mạng ngoài không? Trợ lý AI chạy bằng khoá thật hay mock? (Phiên 2 cũng hỏi câu này ở D2.)
3. Image lấy theo cách nào: (a) người chấm tự build, (b1) đẩy GHCR công khai, hay (b2) gửi file `docker save`?
4. Thư mục `bao-cao-do-an/` do phiên nào cập nhật?
