# T11 — Test, công cụ và seed: L-05, L-04, L-23, Flash Sale demo (L-09)

Đọc `CHUNG.md` trước.

## Được sửa
- `scripts/test-db.sh`
- `services/promotion/internal/events/consumer_internal_test.go`
- `tools/seed/seed.mjs` và test của seed (nếu có, trong `tools/seed/`)
- `tools/seed/README.md`

## L-05 (P2)
`scripts/test-db.sh:374` lặp `for svc in order product promotion shipping user notification chat assistant` và dừng ở service đỏ đầu tiên, nên các service sau không chạy.
- Sửa để chạy hết mọi service, gom danh sách service đỏ, in tóm tắt cuối, và thoát với mã khác 0 nếu có service đỏ.
- Giữ nguyên cách dựng và dọn container của script.
- Kiểm bằng `bash -n` và `shellcheck` nếu máy có. Không chạy script thật.

## L-04 (P3)
Test `TestOrderCompletedConsumer_E1_RealNATS_MaxDeliverHeadroomAllowsDLQRetry` lúc đỏ lúc xanh vì race. Phân tích ở `docs/research/on-dinh-dong-goi/agy-test-do.md` §1.
- Vòng chờ ở dòng 531-540 phải chờ cả hai sink, hoặc đưa vòng chờ `Ack()` lên trước `StreamInfo`.
- Bài này chạy bằng test-db, manager chạy.

## L-23 (P3)
Mô tả của "Kho Đại Lý NexusMart" ở `tools/seed/seed.mjs:419-425` có chữ "kiểm thử" và hiện công khai trong SEO. Viết lại thành mô tả cửa hàng bình thường, theo glossary.

## Flash Sale demo (L-09)
Khung Flash Sale do seed tạo đặt ngày cố định 02/12 nên đã hết hạn. Đổi seed để tạo khung tính theo giờ lúc chạy seed: một khung đang diễn ra và một khung sắp tới, đủ để demo.
- Giữ tính idempotent: chạy lại seed không tạo khung trùng.
- Lớp nào (Trưng bày hay Hoạt động) và profile `prod` phải hành xử đúng như README mô tả. Đọc kỹ README.
- Test unit nếu seed có sẵn test.

Mã việc cho báo cáo: `t11-tooling`.
