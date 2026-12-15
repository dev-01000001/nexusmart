"""
CHƯƠNG I. TỔNG QUAN HỆ THỐNG NEXUSMART (đúng khung templates.md):
1.1. Giới thiệu đề tài và bài toán
1.2. Mục tiêu và phạm vi đồ án
1.3. Tổng quan nền tảng NexusMart
1.4. Mô hình đa cửa hàng và storefront độc lập
1.5. Đối tượng sử dụng và các phân hệ chính
1.6. Quy trình hoạt động tổng quát (kèm Hình 1.1)
"""

from __future__ import annotations

from docx import Document

from docx_helpers import (
    add_bullet,
    add_callout,
    add_chapter_heading,
    add_diagram,
    add_h2,
    add_para,
    add_styled_table,
)


def build_chapter_1(doc: Document) -> None:
    add_chapter_heading(doc, "CHƯƠNG I. TỔNG QUAN HỆ THỐNG NEXUSMART", page_break=False)

    # 1.1
    add_h2(doc, "1.1. Giới thiệu đề tài và bài toán")
    add_para(
        doc,
        "Người bán lẻ trực tuyến thường chọn một trong hai cách: mở gian hàng trên sàn tập trung (dễ tiếp cận "
        "khách nhưng trùng giao diện, bị so giá trực tiếp và không giữ tập khách hàng) hoặc tự làm website (chủ "
        "động thương hiệu nhưng phải tự xây dựng thanh toán, đối soát, vận chuyển, tìm kiếm, chăm sóc khách hàng "
        "và vận hành hạ tầng). NexusMart chọn hướng thứ ba: nền tảng đa cửa hàng cung cấp website cửa hàng "
        "(storefront) riêng cho từng người bán trên nền hạ tầng Microservice dùng chung. Sau khi hồ sơ KYC được "
        "duyệt, cửa hàng có tên miền phụ (<slug>.nexusmartai.store trên vận hành, <slug>.nexusmart.localhost ở "
        "cục bộ) hoặc tên miền riêng đã xác minh DNS, chọn 01 trong 08 mẫu giao diện và dùng chung các dịch vụ "
        "nghiệp vụ với dữ liệu tách theo cửa hàng (Bảng 1.1).",
    )

    add_styled_table(
        doc,
        headers=["Tiêu chí", "Sàn TMĐT tập trung", "Tự xây website riêng", "Nền tảng đa cửa hàng NexusMart"],
        rows=[
            [
                "Thương hiệu & tên miền",
                "Dùng chung tên miền, bố cục sàn; đối thủ hiển thị ngay cạnh.",
                "Tên miền, giao diện riêng; chi phí phát triển ban đầu cao.",
                "Website riêng (tên miền phụ hoặc riêng), chọn 08 mẫu giao diện, không cần lập trình.",
            ],
            [
                "Phạm vi dữ liệu",
                "Giỏ hàng, tìm kiếm, gợi ý trộn nhiều gian hàng.",
                "Tách biệt do cài đặt độc lập.",
                "Tách theo HTTP Host tại BFF: giỏ, tìm kiếm, đơn, Tin nhắn, Trợ lý AI thuộc đúng cửa hàng.",
            ],
            [
                "Thanh toán & vận chuyển",
                "Sàn quản lý tập trung, thu phí.",
                "Tự tích hợp từng cổng và đơn vị vận chuyển, khó đối soát.",
                "Dùng chung: Checkout Saga có bù trừ, sổ cái kép (Rust), Flash Sale Lua Redis, adapter GHN/GHTK/Mock.",
            ],
            [
                "Trợ lý AI & giám sát",
                "Chatbot kịch bản hoặc gợi ý toàn sàn.",
                "Khó đủ nguồn lực tích hợp.",
                "Trợ lý AI RAG lọc theo shop_id, công cụ dùng JWT người dùng; AIOps (Rust) phát hiện bất thường.",
            ],
        ],
        col_widths=[2.9, 4.1, 4.1, 4.9],
        table_num="1.1",
        caption="Đối chiếu mô hình NexusMart với hai cách tiếp cận phổ biến",
        font_size=10.5,
        align_cols=["L", "L", "L", "L"],
    )

    # 1.2
    add_h2(doc, "1.2. Mục tiêu và phạm vi đồ án")
    add_para(
        doc,
        "Đồ án thiết kế, cài đặt và kiểm chứng định lượng nền tảng thương mại điện tử đa cửa hàng theo 05 nhóm mục tiêu:",
    )
    add_bullet(doc, "Nghiệp vụ đầu-cuối cho Người mua, Người bán và Quản trị (6 vai trò, 56 quyền), xoay quanh website riêng theo Host.", bold_prefix="Đa cửa hàng: ")
    add_bullet(doc, "13 dịch vụ backend (11 Go, 2 Rust), 11 CSDL PostgreSQL tách biệt; đồng bộ gRPC và bất đồng bộ Outbox/NATS JetStream có DLQ.", bold_prefix="Kiến trúc phân tán: ")
    add_bullet(doc, "Flash Sale trừ suất nguyên tử bằng Lua Redis; tiền int64 VND trong sổ cái ghi kép cân bằng; Checkout và hoàn tiền từng khoản theo Saga có bù trừ.", bold_prefix="Toàn vẹn tồn kho và tiền: ")
    add_bullet(doc, "Tìm kiếm lai tiếng Việt (Meilisearch + pgvector RRF, k = 60); Trợ lý AI streaming SSE, công cụ JWT người dùng, 4 lớp guardrail, cài đặt riêng theo cửa hàng.", bold_prefix="Tìm kiếm và Trợ lý AI: ")
    add_bullet(doc, "Container non-root, chạy thử nghiệm Docker Compose một máy chủ (nexusmartai.store), 14 Helm chart kiểm trên kind, giám sát cục bộ (profile obs), AIOps và kiểm thử đa tầng.", bold_prefix="Vận hành và kiểm chứng: ")

    add_para(
        doc,
        "Theo đặc tả gốc (docs/spec.md), phạm vi gồm 100 Use Case chia 07 nhóm (36 Cao, 45 Trung bình, 19 Thấp). "
        "Đối chiếu mã nguồn đạt 65 Đủ, 27 Một phần và 8 Chưa có; cả 8 UC chưa cài đều mức Thấp (không bắt buộc cài "
        "theo đặc tả). Bảng 1.2 tóm tắt phạm vi và giới hạn từng nhóm.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm phân hệ", "Số UC\n(Đủ/1p/Chưa)", "Phạm vi cài đặt chính", "Ngoài phạm vi / Giới hạn"],
        rows=[
            [
                "Người mua\n(UC-B01..B27)",
                "27\n(19/6/2)",
                "Đăng ký OTP, JWT Ed25519, quên mật khẩu & Google OAuth 2.0 + PKCE (UC-B11), quản lý phiên & đổi email OTP (UC-B19), tìm kiếm lai, giỏ hàng, đặt hàng, Flash Sale (giới hạn lượt), mã giảm giá cửa hàng, tra cứu đơn, đổi địa chỉ có phụ phí, hủy/trả/đổi hàng, đánh giá, Tin nhắn & thông báo (UC-B14).",
                "Chưa cài 2 UC Thấp: UC-B24 (báo cáo SP/cửa hàng), UC-B27 (xóa tài khoản/dữ liệu cá nhân). Google OAuth tắt trên prod; mã giảm giá nền tảng/xu không dùng trên website cửa hàng; chỉ web responsive.",
            ],
            [
                "Người bán\n(UC-S01..S18)",
                "18\n(14/2/2)",
                "Mở cửa hàng & KYC, sản phẩm/SKU/tồn kho, nhập CSV nền (UC-S13), xử lý đơn, in phiếu vận đơn PDF, trả/đổi hàng, Thiết kế website 8 mẫu mới, bộ sưu tập, trang nội dung, tên miền riêng, khuyến mãi, cài đặt Trợ lý AI & Báo cáo AI, Tin nhắn lời chào tự động, khách hàng, ngân hàng (AES-GCM), số dư có thể rút.",
                "Chưa cài 2 UC Thấp: UC-S14 (nhân viên cửa hàng), UC-S16 (trả lời đánh giá). Không cho nhúng JavaScript/mã tùy ý vào website cửa hàng để tránh XSS (ADR-0001).",
            ],
            [
                "Quản trị\n(UC-A01..A16)",
                "16\n(12/2/2)",
                "6 vai trò / 56 quyền, duyệt KYC & sản phẩm, danh mục & hoa hồng nền tảng, phân xử khiếu nại, kiểm duyệt đánh giá & từ khóa cấm, phê duyệt 2 người (tạm khóa cửa hàng, hoàn tiền lớn), đối soát trực tuyến/COD, duyệt chi trả (chặn khi còn nợ phí), phiếu hỗ trợ CSKH, Nhật ký hoạt động chỉ ghi thêm.",
                "Chưa cài 2 UC Thấp: UC-A08 (banner/trang chủ sàn, đã bỏ sàn chung), UC-A16 (phát hiện gian lận). Không làm kế toán thuế hay hóa đơn điện tử.",
            ],
            [
                "Thanh toán\n(UC-PAY01..08)",
                "8\n(3/4/1)",
                "Rust: COD kiểm bom hàng, VietQR SSE, Ví ZaloPay, webhook HMAC-SHA256 chống phát lại 300s/idempotent, sổ cái kép int64 VND, ký quỹ 72h, đối soát trực tuyến/COD, hoàn tiền 2 bước theo từng khoản (gồm phụ phí), số dư có thể rút trừ nợ phí.",
                "Chưa cài 1 UC Thấp: UC-PAY08 (xuất biên nhận). VietQR, Ví ZaloPay, chi hộ ngân hàng chạy mock ở cục bộ và prod; APP_ENV=production từ chối khởi động nếu bật mock hoặc thiếu khóa.",
            ],
            [
                "Vận chuyển\n(UC-SHIP01..08)",
                "8\n(3/5/0)",
                "Địa chỉ 2 cấp (34 tỉnh, 3.321 phường/xã; ánh xạ từ 63 tỉnh cũ), tính phí có bảng dự phòng, tạo vận đơn đi/hoàn, in phiếu vận đơn PDF, webhook idempotent & polling dự phòng, giao lại.",
                "0 UC chưa cài. Adapter GHN/GHTK có circuit breaker và kiểm thử HTTP mock; cục bộ và prod chạy mock, chưa nối tài khoản doanh nghiệp thật.",
            ],
            [
                "Trợ lý AI\n(UC-AI01..14)",
                "14\n(9/4/1)",
                "SSE, RAG sản phẩm, chính sách nền tảng & chính sách/câu hỏi thường gặp cửa hàng theo shop_id, 7 công cụ JWT người dùng, 4 lớp guardrail, eval 109 ca & 51/51 prompt injection, tóm tắt đánh giá, sinh mô tả, gợi ý trả lời Tin nhắn, Báo cáo AI, chuyển CSKH (UC-AI12), ngân sách ngày.",
                "Chưa cài 1 UC Thấp: UC-AI08 (tìm bằng ảnh). Prod dùng LLM thật (Claude Sonnet 5.5, dự phòng Haiku 5.5) và embedding mock; cục bộ mặc định mock; bộ eval 109 ca mới chấm ở chế độ mock.",
            ],
            [
                "Vận hành & AIOps\n(UC-OPS01..09)",
                "9\n(5/4/0)",
                "Prometheus, Alertmanager, Loki, Tempo, Grafana (5 dashboard), SLO & Telegram; AIOps Rust (z-score/EWMA, RCA, dry-run); 14 Helm chart; sao lưu & diễn tập khôi phục; make demo (docs/INSTALL.md).",
                "0 UC chưa cài. Stack giám sát và AIOps không chạy trên prod, chạy cục bộ qua make obs-up (profile obs); Helm chỉ kiểm lint, kubeconform và kind; chưa bật PITR WAL liên tục.",
            ],
            [
                "Tổng cộng",
                "100\n(65/27/8)",
                "36 Cao, 45 Trung bình, 19 Thấp; 100% UC Cao và Trung bình đã cài đặt (Đủ hoặc Một phần).",
                "8 UC Chưa có đều thuộc mức Thấp (không bắt buộc theo docs/spec.md).",
            ],
        ],
        col_widths=[2.5, 1.9, 6.4, 5.2],
        table_num="1.2",
        caption="Phạm vi 100 Use Case theo 07 nhóm phân hệ và giới hạn của đồ án",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    # 1.3
    add_h2(doc, "1.3. Tổng quan nền tảng NexusMart")
    add_para(
        doc,
        "NexusMart nằm trong một monorepo gồm 13 dịch vụ backend và 01 ứng dụng web Next.js 15 App Router (67 "
        "trang, 263 BFF route). Ở cấu hình Docker Compose cục bộ, chỉ web (cổng 3300) và API Gateway (cổng 8080) "
        "mở ra ngoài; 12 dịch vụ còn lại giao tiếp nội bộ qua gRPC (11 tệp .proto, 293 RPC) và NATS JetStream. "
        "Go 1.22 dùng cho Gateway cùng 10 dịch vụ nghiệp vụ; Rust dùng cho payment (sổ cái VND) và aiops (20,83 "
        "MiB RAM, đo ngày 21/11/2026). Hạ tầng dữ liệu gồm 11 CSDL PostgreSQL tách biệt (10 DB trên postgres và "
        "search_db trên search-postgres tích hợp pgvector; 137 tệp migration SQL), Redis 7, Meilisearch (toàn văn), "
        "pgvector (HNSW) và SeaweedFS (S3).",
    )
    add_para(
        doc,
        "Trong vòng ổn định và phát hành (v1.0.0–v1.0.2), nền tảng bổ sung trang cài đặt Trợ lý AI riêng của cửa "
        "hàng (/seller/assistant: tên, lời chào, mức giọng, tối đa 30 câu hỏi thường gặp, chủ đề chuyển nhân viên, "
        "khung hỏi thử và nạp chính sách cửa hàng vào RAG); trình thiết kế website mới (/seller/site: chọn khối "
        "trực tiếp trên khung xem trước, kéo thả, hoàn tác/làm lại); hoàn tiền theo từng khoản thanh toán (hỗ trợ "
        "phụ phí đổi địa chỉ và phí trả hàng); số dư có thể rút (đã trừ công nợ phí trả hàng); cùng lệnh dựng "
        "demo một bước (make demo, docs/INSTALL.md).",
    )
    add_para(
        doc,
        "Trên môi trường vận hành https://nexusmartai.store, hệ thống chạy Docker Compose trên một máy chủ qua "
        "Cloudflare Tunnel (đẩy nhánh main tự build, đổi bản, kiểm health và tự quay về bản trước nếu lỗi). Trợ lý "
        "AI dùng LLM thật (LLM_MODE=anthropic: Claude Sonnet 5.5, dự phòng Claude Haiku 5.5) với embedding mock; "
        "email gửi thật qua SMTP Resend (cục bộ dùng Mailpit). VietQR, Ví ZaloPay, GHN, GHTK, chi hộ ngân hàng và "
        "Cloudflare DNS chạy mock; Google OAuth tắt. Stack giám sát và aiops không chạy trên prod mà chạy cục bộ "
        "bằng make obs-up (profile obs, dry-run mặc định); 14 Helm chart chỉ kiểm bằng lint, kubeconform và cụm "
        "kind cục bộ.",
    )

    # 1.4
    add_h2(doc, "1.4. Mô hình đa cửa hàng và storefront độc lập")
    add_para(
        doc,
        "NexusMart không có sàn chung: host nền tảng (nexusmartai.store hoặc nexusmart.localhost) chỉ giới thiệu, "
        "liệt kê cửa hàng và dẫn vào /seller, /admin; toàn bộ mua hàng diễn ra trên website riêng (<slug>.nexusmartai.store, "
        "<slug>.nexusmart.localhost ví dụ bach-dang.nexusmart.localhost, hoặc tên miền riêng). Middleware Next.js "
        "phân giải header Host thành shop_id và tách theo 04 lớp:",
    )
    add_bullet(doc, "Cookie phiên HttpOnly chỉ gắn đúng host đang truy cập; BFF kiểm tra Origin/Host chống CSRF.", bold_prefix="Tách phiên: ")
    add_bullet(doc, "BFF lấy shop_id từ Host, không tin tham số client; dữ liệu mua sắm, Tin nhắn và Trợ lý AI tách giữa các cửa hàng.", bold_prefix="Tách dữ liệu: ")
    add_bullet(doc, "Các tuyến quản trị (/seller, /admin, /api/seller/*, /api/admin/*) trả 404 khi gọi từ host cửa hàng hoặc host lạ.", bold_prefix="Tách tuyến quản trị: ")
    add_bullet(doc, "08 mẫu giao diện Declarative Theme JSON v2 (ADR-0001) tùy chỉnh bằng trình thiết kế trực quan; mỗi lần xuất bản tạo bản bất biến (site_versions) để khôi phục.", bold_prefix="Giao diện và phiên bản: ")

    # 1.5
    add_h2(doc, "1.5. Đối tượng sử dụng và các phân hệ chính")
    add_para(
        doc,
        "Bảng 1.3 tóm tắt 04 nhóm đối tượng sử dụng và phân hệ chính (chi tiết ma trận quyền ở Mục 2.1):",
        space_after=4,
    )
    add_styled_table(
        doc,
        headers=["Đối tượng", "Kênh truy cập", "Chức năng chính"],
        rows=[
            [
                "Khách & Người mua",
                "Website cửa hàng\n(<slug>.nexusmartai.store, .localhost hoặc tên miền riêng)",
                "Xem trang chủ, bộ sưu tập, tìm kiếm lai, sản phẩm/phân loại SKU, đánh giá; giỏ hàng, Flash Sale (giới hạn lượt), mã giảm giá cửa hàng; đặt hàng COD/VietQR/Ví ZaloPay; theo dõi vận đơn, đổi địa chỉ, hủy/trả/đổi hàng (xem từng lệnh hoàn và nhập tài khoản nhận); nhắn tin, hỏi Trợ lý AI; quản lý phiên, đổi email (/account).",
            ],
            [
                "Người bán",
                "Kênh Người Bán\n(/seller trên host nền tảng)",
                "Hồ sơ KYC; sản phẩm/biến thể SKU/nhập CSV; xử lý đơn, chuẩn bị hàng loạt, in phiếu vận đơn PDF, trả/đổi hàng; trình thiết kế website mới (8 mẫu, chọn khối, kéo thả, hoàn tác, tên miền riêng); cài đặt Trợ lý AI (/seller/assistant: lời chào, giọng văn, tối đa 30 câu hỏi thường gặp, khung hỏi thử) & Báo cáo AI; khuyến mãi, Flash Sale; khách hàng, Tin nhắn; ngân hàng, số dư có thể rút và rút tiền.",
            ],
            [
                "Quản trị viên\n(6 vai trò)",
                "Trang quản trị\n(/admin trên host nền tảng)",
                "6 vai trò (super_admin, admin, moderator, cskh, accountant, ops) / 56 quyền: duyệt KYC & kiểm duyệt sản phẩm; khiếu nại, phiếu hỗ trợ Trợ lý AI (/admin/support); danh mục, hoa hồng, từ khóa cấm, chính sách gốc, Flash Sale; cấu hình thanh toán & vận chuyển; đối soát trực tuyến/COD, duyệt hoàn tiền từng khoản & chi trả (chặn khi còn nợ phí), Nhật ký hoạt động.",
            ],
            [
                "Kỹ sư vận hành",
                "Cục bộ profile obs (Grafana :3400, Alertmanager, AIOps :8092); Helm (kind)",
                "Theo dõi 5 dashboard Grafana (RED, Checkout, Thanh toán, Flash Sale, Trợ lý AI), Loki, Tempo; cảnh báo Telegram & báo cáo RCA từ AIOps (dry-run); sao lưu, diễn tập khôi phục; kiểm 14 Helm chart trên kind và vận hành Docker Compose một máy chủ tại nexusmartai.store.",
            ],
        ],
        col_widths=[2.9, 4.0, 9.1],
        table_num="1.3",
        caption="Các nhóm đối tượng sử dụng và phân hệ chính của NexusMart",
        font_size=10.5,
        align_cols=["L", "L", "L"],
    )

    # 1.6
    add_h2(doc, "1.6. Quy trình hoạt động tổng quát")
    add_para(
        doc,
        "Vòng đời nghiệp vụ và giám sát của NexusMart gồm 06 giai đoạn (Hình 1.1):",
        space_after=4,
    )
    add_bullet(doc, "Người bán đăng ký, gửi KYC để quản trị duyệt; sau khi kích hoạt thì tùy chỉnh website từ 08 mẫu, cài đặt Trợ lý AI riêng và xuất bản tên miền.", bold_prefix="1. Mở cửa hàng: ")
    add_bullet(doc, "Đăng sản phẩm/SKU hoặc nhập CSV qua bộ lọc từ khóa cấm và kiểm duyệt; sự kiện product.upserted (hoặc product.deleted) qua Outbox/NATS để search đồng bộ Meilisearch và vector.", bold_prefix="2. Đăng bán & lập chỉ mục: ")
    add_bullet(doc, "Người mua tìm kiếm, hỏi Trợ lý AI hoặc nhắn tin, thêm SKU vào giỏ, áp Flash Sale/mã giảm giá cửa hàng và đặt hàng qua Checkout Saga (giữ tồn kho, khuyến mãi, tạo thanh toán).", bold_prefix="3. Mua hàng: ")
    add_bullet(doc, "Webhook VietQR/Ví ZaloPay qua kiểm tra HMAC-SHA256 và chống phát lại trước khi ghi sổ cái; đơn COD qua kiểm tra xác thực số điện thoại và tỷ lệ bom hàng; người bán tạo vận đơn (GHN/GHTK/Mock) và in phiếu PDF.", bold_prefix="4. Thanh toán & giao hàng: ")
    add_bullet(doc, "Đơn hoàn tất sau xác nhận nhận hàng hoặc hết thời gian chờ; trả hàng/hoàn tiền được lập theo từng khoản thanh toán (gồm phụ phí đổi địa chỉ). Tiền sau trừ hoa hồng giữ ký quỹ 72 giờ rồi sang số dư khả dụng; người bán rút trong giới hạn số dư có thể rút.", bold_prefix="5. Hoàn tất, hoàn tiền & chi trả: ")
    add_bullet(doc, "Ở cấu hình cục bộ (profile obs), OpenTelemetry gửi log, metric, trace về Loki, Prometheus, Tempo; AIOps theo dõi RED, phát hiện bất thường, tổng hợp RCA và đề xuất khắc phục dry-run.", bold_prefix="6. Giám sát: ")

    add_diagram(
        doc,
        fig_key="fig_1_1_business_flow",
        fig_num="1.1",
        caption="Quy trình hoạt động tổng quát của nền tảng đa cửa hàng NexusMart",
        width_cm=14.4,
    )

    add_callout(
        doc,
        "Tóm lược Chương I",
        [
            "Chương I xác định mô hình đa cửa hàng với website riêng theo Host trên hạ tầng 13 dịch vụ Microservice, "
            "phạm vi 100 Use Case (65 Đủ, 27 Một phần, 8 Chưa có mức Thấp) và hiện trạng môi trường vận hành. "
            "Chương II tiếp tục phân tích tác nhân, phân quyền, yêu cầu và các luồng nghiệp vụ trọng yếu.",
        ],
    )
