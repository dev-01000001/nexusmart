# Brief: slide bảo vệ đồ án NexusMart (20 phút, 5 người)

## Mục tiêu

Tạo script mới `bao-cao-do-an/slides/build_defense.py`, sinh `bao-cao-do-an/slides/Slide_BaoVe_NexusMart.pptx` từ template
`bao-cao-do-an/slides/potx/[PTIT] Final Project Template - Light Red 43/[PTIT] Final Project Template - Light Red 43.potx` (4:3).

- **Tái sử dụng** `build_slides.py` bằng `from build_slides import Deck, set_text, set_para, ...` (class `Deck` có sẵn: `slide`, `bullets`, `text`, `banner`, `numbered`, `table`, `image`, `caption`, `drop_template_slides`). Không sửa `build_slides.py` trừ khi bắt buộc (nếu sửa, `python -X utf8 build_slides.py` vẫn phải chạy được và cho kết quả như cũ).
- Không đụng file nào ngoài `bao-cao-do-an/slides/`. Không commit.
- Ảnh: `bao-cao-do-an/docx/diagrams/png/*.png` và `bao-cao-do-an/docx/screenshots/*.jpg` (đã có).
- Chạy: `python -X utf8 build_defense.py` (Windows, Python 3.13, python-pptx 1.0.2 đã cài).

## Quy ước template (bắt buộc)

- Vùng nội dung: `X0, Y0, W0, Y_END = 0.28, 1.0, 9.44, 7.05` inch. Không shape nào tràn ra ngoài vùng này hay đè footer.
- Cỡ chữ: gạch đầu dòng và đề mục ≥ 16 pt; bảng ≥ 13 pt; chú thích ảnh 12 pt. Mỗi slide tối đa ~6 ý, mỗi ý 1 dòng (tối đa 2 dòng).
- Màu chỉ dùng palette template (`RED`, `DARK_RED`, `PINK`, đen, xám). Đầu dòng hình vuông đỏ (`square_bullet`).
- Footer: `FOOTER_TEXT = "NexusMart – Nền tảng TMĐT đa cửa hàng"`, ngày `"12/2026"`, số trang giữ của template.
- Văn phong: tiếng Việt, câu ngắn, không thuật ngữ tiếng Anh thừa; giữ tên kỹ thuật (gRPC, NATS JetStream, Saga, JWT...).
- **Speaker notes** cho mọi slide (`slide.notes_slide.notes_text_frame.text`): dòng đầu `[Người trình bày · thời lượng]`, sau đó 3–5 câu gợi ý nói.

## Thông tin chung

- Đề tài: "Xây dựng nền tảng thương mại điện tử đa cửa hàng theo kiến trúc microservice, tích hợp trợ lý AI và giám sát thông minh (AIOps)"
- GVHD: TS. Lê Văn Vịnh. Thời gian trên bìa: "Hà Nội, tháng 12/2026".
- Thành viên (dùng đúng chuỗi này, theo `bao-cao-do-an/docx/config.py`):
  1. B22DCCN728 · Thân Văn Tiệp (Trưởng nhóm) · Giao diện web, product, search
  2. B22DCCN776 · Bùi Thiên Thái · BFF, gateway, user
  3. B22DCCN752 · Đặng Anh Tuấn · cart, promotion, order, payment, shipping
  4. B22DCCN704 · Nguyễn Minh Tài · assistant, chat, notification
  5. B22DCCN716 · Phạm Ngọc Tân · Hạ tầng, giám sát, AIOps

## Dàn ý (24 slide chính + 4 slide phụ lục)

Người trình bày ghi trong notes. Tổng ~20 phút.

### Phần 1 – Giới thiệu bài toán (Tiệp, ~3,5 phút)

1. **Bìa** – sửa trực tiếp slide bìa template (như `build_slides.py`): đề tài, GVHD, 5 thành viên `mã SV<tab>họ tên`, thời gian.
2. **Mục lục** – sửa slide mục lục template (6 nhóm):
   1. Giới thiệu bài toán
   2. Kiến trúc microservice và công nghệ
   3. Đa cửa hàng, tên miền riêng và bảo mật
   4. Các luồng nghiệp vụ trọng yếu
   5. Sản phẩm và demo
   6. Kiểm thử, kết quả và hướng phát triển
3. **Đặt vấn đề** – 3 banner (giữ đúng ý như slide "Bài toán đặt ra" trong `build_slides.py`): Bán trên sàn tập trung (có sẵn khách và thanh toán nhưng giao diện giống nhau, nằm cạnh đối thủ, khó xây thương hiệu) · Tự xây website (chủ động giao diện và khách, nhưng tự lo thanh toán, vận chuyển, tìm kiếm, CSKH) · Hướng của NexusMart (mỗi cửa hàng một website riêng theo tên miền phụ hoặc tên miền riêng; dùng chung hạ tầng giao dịch, thanh toán, tìm kiếm, chat, trợ lý AI).
4. **Mục tiêu và phạm vi** – 2 cột banner.
   - "Xây dựng": website riêng cho từng cửa hàng (8 mẫu giao diện, tên miền riêng) · mua hàng trọn luồng: tìm kiếm tiếng Việt, giỏ, Flash Sale, voucher, VietQR/ZaloPay/COD, đổi trả · Kênh Người Bán và Trang quản trị 6 vai trò · trợ lý AI và chat theo từng cửa hàng · giám sát, cảnh báo, AIOps phát hiện bất thường.
   - "Không xây dựng / giới hạn": không có sàn chung gộp sản phẩm các shop · cổng thanh toán, hãng vận chuyển, chi hộ chạy mock (không xử lý tiền thật) · không có ứng dụng di động · Kubernetes chỉ kiểm trên cụm cục bộ (kind), prod chạy Docker Compose 1 máy chủ.
   - Dưới cùng 1 dòng: "Đặc tả 100 Use Case (36 Cao · 45 Trung bình · 19 Thấp)".
5. **Đối tượng sử dụng và nghiệp vụ chính** – bảng 3 cột `Tác nhân | Nghiệp vụ chính` (row_h ~0.9):
   - Người mua: tìm kiếm có/không dấu, giỏ hàng, đặt hàng và thanh toán, theo dõi đơn, đổi trả, chat với shop, hỏi trợ lý AI.
   - Người bán: đăng ký cửa hàng (KYC), sản phẩm/SKU, nhập CSV, xử lý đơn, thiết kế website, gắn tên miền, voucher, Flash Sale, rút tiền.
   - Quản trị nền tảng (6 vai trò, 56 quyền): duyệt cửa hàng, kiểm duyệt sản phẩm, khiếu nại, đối soát và chi trả, CSKH, nhật ký kiểm toán.
   - Hệ thống ngoài: cổng thanh toán, hãng vận chuyển, LLM, Cloudflare (DNS/tên miền).
6. **Quy trình nghiệp vụ tổng quan** – ảnh `fig_1_1_business_flow.png` chiếm gần hết slide + caption "Từ đăng ký cửa hàng đến vận hành và chi trả".

### Phần 2 – Kiến trúc microservice và công nghệ (Tân, ~4 phút)

7. **Kiến trúc tổng thể** – ảnh `fig_3_1_arch_overview.png` + 2 bullet: "Client → Next.js BFF → API Gateway (REST/SSE/WebSocket)"; "Gateway → 12 microservice qua gRPC; sự kiện qua NATS JetStream; mỗi service một CSDL riêng".
8. **Phân rã 13 service** – bảng `Nhóm | Service | Nghiệp vụ` (size 13):
   - Cửa ngõ | gateway (Go) | REST/SSE/WS, rate limit, RBAC, trace
   - Định danh | user (Go) | tài khoản, JWT, cửa hàng, website, tên miền, 6 vai trò
   - Danh mục | product, search (Go) | SKU, tồn kho, kiểm duyệt; tìm kiếm Meilisearch + pgvector
   - Giao dịch | cart, promotion, order (Go) | giỏ hàng, voucher, Flash Sale, Checkout Saga, đơn hàng
   - Tài chính, giao vận | payment (Rust), shipping (Go) | sổ cái ghi kép, webhook, chi trả; phí và vận đơn 34 tỉnh
   - Tương tác | chat, notification, assistant (Go) | chat WebSocket, email/Web Push, trợ lý AI RAG
   - Vận hành | aiops (Rust) | phát hiện bất thường z-score/EWMA, gợi ý nguyên nhân
   - Caption: "11 service Go, 2 service Rust · 10 CSDL PostgreSQL tách riêng".
9. **Giao tiếp giữa các service** – ảnh `fig_3_6_outbox_dlq.png` (nửa trên) + 3 banner/bullet:
   - Đồng bộ: gRPC/Protobuf (11 miền), timeout, retry có backoff, circuit breaker.
   - Bất đồng bộ: NATS JetStream; ghi `outbox_events` cùng transaction nghiệp vụ rồi mới phát.
   - Tin cậy: consumer idempotent theo `event_id`, lỗi lặp lại vào `NEXUSMART_DLQ`.
10. **Thiết kế dữ liệu** – ảnh `fig_3_3_domain_erd.png` + bullet: "Database per service: 10 CSDL PostgreSQL, không service nào đọc CSDL của service khác"; "Dữ liệu người bán lọc theo `shop_id` lấy từ JWT đã xác minh"; "Tiền là số nguyên VND (int64), 137 file migration forward-only".
11. **Công nghệ và triển khai** – bảng `Lớp | Công nghệ` (giống slide "Công nghệ sử dụng" cũ, cập nhật):
   - Giao diện: Next.js 15, TypeScript, Tailwind CSS v4, shadcn/ui
   - Dịch vụ: Go (11), Rust (payment, aiops), gRPC/Protobuf
   - Dữ liệu: PostgreSQL 16, pgvector, Redis, Meilisearch, SeaweedFS
   - Bất đồng bộ: NATS JetStream, Outbox, DLQ
   - Triển khai: Docker Compose (prod), 14 Helm chart (kiểm trên kind), Cloudflare Tunnel, tự deploy khi cập nhật nhánh main và tự quay về bản cũ nếu lỗi
   - Giám sát: OpenTelemetry, Prometheus, Loki, Tempo, Grafana (5 dashboard), k6
   - Caption: "Bản chạy thật: https://nexusmartai.store (v1.0.2)".

### Phần 3 – Đa cửa hàng, tên miền riêng và bảo mật (Thái, ~3,5 phút)

12. **Kiến trúc đa cửa hàng** – ảnh `fig_3_5_multitenant_host.png` + bullet:
   - "Một mã nguồn, nhiều website: Host → tra site đã xuất bản → `shop_id`"
   - "BFF tự suy ra `shop_id` từ Host, bỏ qua `shop_id` client gửi"
   - "Giao diện sinh từ Theme JSON v2 (8 mẫu), xuất bản có phiên bản và rollback"
   - "Route người bán/quản trị trả 404 trên website cửa hàng"
13. **Tên miền riêng** – 4 bước dạng `numbered` (dọc), mỗi bước 1 dòng mô tả:
   1. Mặc định: `<tên-shop>.nexusmartai.store` (tên miền phụ)
   2. Người bán thêm tên miền → hệ thống tạo Custom Hostname trên Cloudflare, trả bản ghi xác minh DNS
   3. Người bán trỏ DNS, bấm Kiểm tra → trạng thái chuyển sang đã xác minh, cấp TLS tự động
   4. Tên miền riêng thành tên miền chính; truy cập tên miền phụ chuyển hướng 308
   - Banner dưới: "Cookie đăng nhập gắn riêng từng host (HttpOnly, không chia sẻ giữa các shop); link đặt lại mật khẩu không bao giờ trỏ về tên miền do người bán kiểm soát". Ghi chú nhỏ: "(Trên bản demo, Cloudflare DNS chạy mock)".
14. **Bảo mật và phân quyền** – 2 cột banner:
   - "Xác thực": mật khẩu Argon2id · access token JWT EdDSA 15 phút, refresh token xoay vòng · service gọi nhau bằng token riêng ký Ed25519, chỉ nhận theo danh sách cho phép từng RPC · webhook HMAC-SHA256, chống phát lại 300 giây.
   - "Phân quyền và cô lập": RBAC ở gateway và từng service · 6 vai trò quản trị, 56 quyền, tạm khoá shop cần 2 người duyệt · kiểm quyền theo đối tượng (chống IDOR) · trợ lý AI dùng JWT của người dùng, không có quyền riêng.
   - Dòng dưới: "6 lượt rà bảo mật + 3 lượt làm cứng: 0 lỗi P0/P1 còn mở".

### Phần 4 – Các luồng nghiệp vụ trọng yếu (Tuấn ~3 phút: 15–16; Tài ~1,5 phút: 17)

15. **Đặt hàng: Checkout Saga và Flash Sale** – giống slide cũ: ảnh `fig_2_9_seq_checkout_saga.png` + 3 bullet: Idempotency-Key chống tạo đơn trùng · giữ tồn theo SKU bằng optimistic locking, suất Flash Sale trừ bằng Lua nguyên tử trên Redis · lỗi giữa chừng: điều phối trả lại tồn kho, suất, voucher.
16. **Thanh toán và sổ cái ghi kép** – giống slide cũ: ảnh `fig_2_10_seq_webhook_ledger.png` + bullet: webhook HMAC, chống phát lại 300 s, idempotent theo `provider_tx_id` (lặp 10 lần chỉ ghi 1 bút toán) · tiền là số nguyên VND, mọi bút toán Nợ = Có, giữ tiền trước khi chi trả · dịch vụ Rust, tự đối soát và đưa giao dịch lệch vào hàng đợi cho kế toán.
17. **Trợ lý AI và chat theo từng cửa hàng** – ảnh `s_ai.jpg` bên phải (viền), bullet bên trái: RAG chỉ lấy dữ liệu đúng cửa hàng (lọc `shop_id`) · 7 công cụ (tìm sản phẩm, tra đơn, thêm giỏ, chuyển nhân viên…) chạy bằng JWT người dùng · 4 lớp guardrail chống prompt injection, che PII trong log · chat WebSocket với shop, thông báo email/Web Push. Banner dưới: "Kết quả bộ thử (LLM mock): 109/109 câu đạt · 51/51 ca prompt injection bị chặn · TTFT 46,43 ms".

### Phần 5 – Sản phẩm và demo (Tiệp, ~4 phút)

18. **Giao diện website cửa hàng** – 2 ảnh `s_home.jpg`, `s_home_dark.jpg` (dùng hàm `two_shots` như script cũ) + bullet: cùng mã nguồn, mỗi shop logo/màu/phông/bố cục riêng · mua hàng trọn luồng trên website của shop.
19. **Giao diện Kênh Người Bán và Trang quản trị** – lưới 2×2 ảnh nhỏ có caption: `s_seller_site.jpg` "Thiết kế website", `s_seller_products.jpg` "Quản lý sản phẩm", `a_overview.jpg` "Tổng quan quản trị", `a_moderation.jpg` "Kiểm duyệt sản phẩm". Không bullet.
20. **Demo thực tế** – kịch bản 5 bước `numbered`:
   1. Đăng ký cửa hàng, quản trị viên duyệt
   2. Chọn mẫu, thiết kế và xuất bản website; gắn tên miền riêng
   3. Thêm sản phẩm và SKU (hoặc nhập CSV)
   4. Người mua tìm kiếm, đặt hàng, thanh toán VietQR (mock)
   5. Người bán xử lý đơn; người mua hỏi trợ lý AI, chat với shop
   - Dòng dưới: "Demo trên https://nexusmartai.store · dự phòng: video quay sẵn".

### Phần 6 – Kiểm thử, kết quả và hướng phát triển (Tiệp ~3 phút, có thể chia cho Tân phần kiểm thử)

21. **Kiểm thử và đánh giá** – bảng `Hạng mục | Chỉ tiêu | Kết quả` (size 13):
   - Unit + tích hợp CSDL thật | xanh, 0 skip | 122 gói Go, 399 test Rust; test-db 11/11 service (2.761 ca)
   - E2E backend / E2E web / unit web | xanh | 481 đạt (1 bỏ qua có chủ đích) · 97/97 · 1.617/1.617
   - Tìm kiếm 20.021 sản phẩm | p95 < 200 ms | p95 = 42,97 ms
   - Flash Sale 1.000 yêu cầu / 100 suất | không bán vượt | bán đúng 100/100
   - Chat 1.000 kết nối WebSocket | 0 lỗi | 1.000/1.000
   - Đặt hàng 200 VU (có rate limit) | p95 < 1 s, 0 lỗi 5xx | p95 = 204,95 ms, 0 lỗi 5xx
   - Chaos 5 kịch bản (AIOps) | phát hiện < 120 s | 5/5, trung bình 19,2 s
   - Caption: "Coverage dịch vụ lõi 78,6% – 87,54% · số liệu bản v1.0.2".
22. **Kết quả đạt được và hạn chế** – 2 cột banner (như slide cũ):
   - "Đã đạt": 100 Use Case: 65 đủ, 27 một phần, 8 chưa có (cả 8 đều mức Thấp) · 13 service chạy đầu-cuối, dữ liệu tách theo cửa hàng · 24 cửa hàng mẫu, 8 mẫu giao diện, tên miền riêng · Saga có bù trừ, sổ cái kép, Outbox/DLQ · trợ lý AI có guardrail, giám sát và AIOps · đang chạy tại nexusmartai.store.
   - "Hạn chế": thanh toán, vận chuyển, DNS, embedding chạy mock · bộ thử AI chưa chấm trên LLM thật · 1 máy chủ, Kubernetes chưa chạy prod · đặt hàng 200 VU tắt rate limit trên 1 bản sao: p95 7,9 s, 0,23% lỗi 5xx (chưa đạt).
23. **Phân công công việc** – bảng `STT | Họ và tên | Mã SV | Phụ trách | Đóng góp` (5 dòng, cột Đóng góp = 20%). Phụ trách viết đầy hơn một chút:
   - Tiệp: Next.js (website 8 mẫu, Kênh Người Bán, Trang quản trị), product, search
   - Thái: BFF đa host, API Gateway, user (xác thực, phân quyền, website, tên miền)
   - Tuấn: cart, promotion, order (Checkout Saga), payment (Rust), shipping
   - Tài: trợ lý AI (RAG, guardrail), chat WebSocket, notification
   - Tân: Helm/K8s, Docker, giám sát, AIOps (Rust), kiểm thử tải và chaos
24. **Kết luận và hướng phát triển** – 1 câu kết luận (text 16 pt): "NexusMart hiện thực được nền tảng đa cửa hàng theo microservice, chạy thật trên nexusmartai.store, có kiểm chứng nhiều tầng." + 3 mục `numbered`: Ngắn hạn (chấm lại AI trên LLM thật; bật tích hợp thanh toán/vận chuyển thật; tối ưu kết nối DB và đo lại 200 VU) · Trung hạn (triển khai 14 Helm chart lên Kubernetes đám mây, TLS tự động, HPA, diễn tập PITR) · Dài hạn (bổ sung Use Case còn thiếu, gợi ý cá nhân hoá theo shop, AIOps gắn sự cố với bản phát hành).
25. **Cảm ơn** – layout `Cover` như script cũ: tiêu đề "Xin cảm ơn quý thầy cô trong Hội đồng!", phụ đề "Nhóm rất mong nhận được câu hỏi và góp ý của Hội đồng".

### Phụ lục (sau slide cảm ơn; mỗi slide tiêu đề bắt đầu bằng "Phụ lục – ")

- P0. Slide layout `Section` tiêu đề "Phụ lục", phụ đề "Tài liệu dự phòng khi Hội đồng hỏi sâu".
- P1. **Máy trạng thái đơn hàng** – ảnh `fig_3_4_order_statemachine.png`.
- P2. **Sơ đồ triển khai** – ảnh `fig_3_7_deployment_k8s.png` + bullet: prod Docker Compose 1 máy chủ sau Cloudflare Tunnel; 14 Helm chart kiểm trên kind (rolling update, HPA, rollback không rớt yêu cầu); sao lưu và khôi phục vào PostgreSQL mới 2,45 s, khớp 100%.
- P3. **Kiểm thử tải và độ tin cậy** – bảng: Đồng bộ Outbox → Search (< 5 s | 0,37 s) · Trang chủ website (< 300 ms nội bộ | p95 38 ms) · Đặt hàng 200 VU có rate limit (p95 < 1 s | 204,95 ms) · 200 VU tắt rate limit 1 bản sao (p95 < 1 s | 7.946 ms, CHƯA ĐẠT) · Khôi phục dữ liệu (khớp | 2,45 s, 100%) · Chaos 5 kịch bản (< 120 s | 10,5–30,1 s) · Giám sát (target up | 16/16).
- P4. **Ví dụ API và xử lý lỗi** – 2 khối code (font monospace 13 pt, nền PINK):
  ```
  POST /api/v1/checkout
  Idempotency-Key: 7f3c…  (bắt buộc)
  → 200 đơn + mã QR thanh toán
  → gửi lại cùng key: trả kết quả cũ, không tạo đơn mới
  ```
  ```
  POST /api/v1/seller/site/domains  {"hostname": "shop.vn"}
  → 201 domain + bản ghi xác minh
  → 400 invalid_hostname · 409 domain_taken · 409 domain_limit
  ```
  + bullet: lỗi trả theo mã nghiệp vụ, BFF ánh xạ sang thông báo tiếng Việt; lỗi bất đồng bộ vào DLQ để xử lý lại.

## Tiêu chí nghiệm thu

1. `cd bao-cao-do-an/slides && python -X utf8 build_defense.py` chạy không lỗi, in ra số slide = 30 (25 chính + 5 phụ lục).
2. Viết thêm `check_layout.py` (hoặc hàm trong script) kiểm mọi shape của mọi slide nằm trong `[0, 10] x [0, 7.5]` inch và nội dung (trừ placeholder template) nằm trong vùng `X0..X0+W0`, `Y0..Y_END`; in "layout OK" hoặc liệt kê slide lỗi. Phải in "layout OK".
3. Mọi slide có speaker notes bắt đầu bằng `[`.
4. Không sửa file ngoài `bao-cao-do-an/slides/`. `Slide_DATN_NexusMart.pptx` cũ giữ nguyên.
5. Báo lại: danh sách slide (số, tiêu đề, người trình bày), mọi chỗ text có thể tràn khung (ước lượng số dòng × cỡ chữ so với chiều cao box).
