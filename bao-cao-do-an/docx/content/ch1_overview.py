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
        "Người bán lẻ trực tuyến hiện thường chọn một trong hai cách. Cách thứ nhất là mở gian hàng trên sàn "
        "thương mại điện tử tập trung: có sẵn thanh toán, vận chuyển và lượng truy cập, nhưng giao diện giống "
        "mọi gian hàng khác, sản phẩm của đối thủ hiện ngay cạnh sản phẩm của mình và khó xây dựng thương hiệu "
        "riêng. Cách thứ hai là tự làm website: chủ động giao diện và tệp khách hàng, nhưng phải tự tích hợp "
        "cổng thanh toán, đối soát, tính phí vận chuyển, tìm kiếm tiếng Việt, chăm sóc khách hàng và tự vận "
        "hành hạ tầng chịu tải khi có khuyến mãi lớn.",
    )
    add_para(
        doc,
        "NexusMart chọn hướng thứ ba: một nền tảng đa cửa hàng, trong đó mỗi người bán có website cửa hàng "
        "(storefront) riêng nhưng dùng chung hạ tầng nghiệp vụ. Sau khi hồ sơ KYC được duyệt, cửa hàng có "
        "địa chỉ riêng (tên miền phụ <slug>.nexusmart.localhost trong môi trường phát triển, hoặc tên miền "
        "riêng đã xác minh DNS), chọn một trong 08 mẫu giao diện và dùng chung các dịch vụ đơn hàng, thanh "
        "toán, vận chuyển, tìm kiếm, chat và trợ lý AI. Dữ liệu được tách theo từng cửa hàng.",
    )

    add_styled_table(
        doc,
        headers=["Tiêu chí so sánh", "Sàn TMĐT tập trung", "Tự xây website riêng", "Nền tảng đa cửa hàng NexusMart"],
        rows=[
            [
                "Thương hiệu và tên miền",
                "Dùng chung tên miền và bố cục của sàn; sản phẩm đối thủ hiển thị cạnh nhau.",
                "Có tên miền và giao diện riêng, chi phí thiết kế và lập trình ban đầu cao.",
                "Mỗi cửa hàng có storefront riêng (tên miền phụ hoặc tên miền riêng), chọn mẫu giao diện, không cần lập trình.",
            ],
            [
                "Phạm vi dữ liệu mua sắm",
                "Giỏ hàng, tìm kiếm, gợi ý trộn nhiều gian hàng.",
                "Tách biệt vì mỗi website cài đặt riêng.",
                "Tách theo HTTP Host tại BFF: giỏ hàng, tìm kiếm, đơn hàng, chat và trợ lý AI chỉ thuộc cửa hàng đang truy cập.",
            ],
            [
                "Thanh toán và vận chuyển",
                "Sàn quản lý tập trung, thu phí.",
                "Tự tích hợp từng cổng và hãng, dễ sai lệch đối soát.",
                "Dùng chung: Checkout Saga có bù trừ, sổ cái ghi kép (Rust), Flash Sale bằng Lua script trên Redis, adapter GHN/GHTK/Mock.",
            ],
            [
                "Trợ lý AI và giám sát",
                "Thường là chatbot kịch bản hoặc gợi ý theo hành vi toàn sàn.",
                "Ít khi đủ nguồn lực tích hợp.",
                "Trợ lý AI dùng RAG lọc theo shop_id, công cụ gọi bằng JWT của người dùng; dịch vụ AIOps (Rust) phát hiện bất thường.",
            ],
        ],
        col_widths=[3.2, 4.1, 4.1, 4.6],
        table_num="1.1",
        caption="Đối chiếu mô hình NexusMart với hai cách tiếp cận phổ biến",
        font_size=10.5,
        align_cols=["L", "L", "L", "L"],
    )

    # 1.2
    add_h2(doc, "1.2. Mục tiêu và phạm vi đồ án")
    add_para(
        doc,
        "Mục tiêu của đồ án là thiết kế, cài đặt và kiểm chứng bằng số liệu một nền tảng thương mại điện tử "
        "đa cửa hàng theo kiến trúc Microservice, bảo đảm đúng tồn kho, đúng tiền và tách dữ liệu giữa các "
        "cửa hàng. Đồ án có 05 nhóm mục tiêu:",
    )
    add_bullet(doc, "Cài đặt nghiệp vụ đầu-cuối cho Người mua, Người bán và Quản trị nền tảng (6 vai trò nội bộ), xoay quanh storefront riêng theo Host.", bold_prefix="Nghiệp vụ đa cửa hàng: ")
    add_bullet(doc, "13 dịch vụ backend (API Gateway, 10 dịch vụ nghiệp vụ viết bằng Go, dịch vụ thanh toán và dịch vụ AIOps viết bằng Rust), 11 cơ sở dữ liệu PostgreSQL tách biệt; gọi đồng bộ qua gRPC, bất đồng bộ qua Transactional Outbox và NATS JetStream có hàng đợi lỗi (DLQ).", bold_prefix="Kiến trúc phân tán: ")
    add_bullet(doc, "Không bán vượt tồn kho trong Flash Sale (trừ suất bằng Lua script nguyên tử trên Redis); tiền lưu bằng số nguyên VND (int64) trong sổ cái ghi kép, tổng Nợ bằng tổng Có; Checkout và hoàn tiền chạy theo Saga có bước bù trừ.", bold_prefix="Toàn vẹn tồn kho và tài chính: ")
    add_bullet(doc, "Tìm kiếm tiếng Việt có dấu và không dấu, kết hợp Meilisearch với pgvector theo Reciprocal Rank Fusion (k = 60); trợ lý AI trả lời dạng SSE, công cụ chạy bằng JWT của người dùng, có 4 lớp guardrail chống prompt injection và chuyển tiếp sang nhân viên chăm sóc khách hàng (CSKH).", bold_prefix="Tìm kiếm và trợ lý AI: ")
    add_bullet(doc, "Container chạy bằng user không phải root, 14 Helm chart kiểm thử trên Kubernetes cục bộ (kind), giám sát đủ metrics, logs, traces, dịch vụ AIOps phát hiện bất thường, cùng các bộ kiểm thử unit, tích hợp DB, E2E, Playwright, k6, chaos và diễn tập khôi phục.", bold_prefix="Vận hành và kiểm chứng: ")

    add_para(
        doc,
        "Phạm vi chức năng lấy theo đặc tả gốc (docs/spec.md): 100 Use Case chia 07 nhóm, gồm 36 Use Case ưu "
        "tiên Cao, 45 Trung bình và 19 Thấp. Bảng 1.2 tóm tắt phần đã cài đặt và phần nằm ngoài phạm vi hoặc "
        "đang chạy ở chế độ giả lập (mock).",
    )

    add_styled_table(
        doc,
        headers=["Nhóm phân hệ", "Số UC", "Phạm vi cài đặt", "Ngoài phạm vi / Giới hạn"],
        rows=[
            [
                "Người mua\n(UC-B01..B27)",
                "27",
                "Đăng ký có OTP, đăng nhập (JWT ký Ed25519), quản lý phiên và đổi email có OTP (UC-B19), tìm kiếm lai, giỏ hàng, checkout nhiều phương thức, Flash Sale, voucher và xu, theo dõi và đổi trả đơn, đánh giá, chat và thông báo khi offline (UC-B14).",
                "Chưa có đăng nhập Google OAuth (UC-B11); không làm ứng dụng di động, chỉ web responsive.",
            ],
            [
                "Người bán\n(UC-S01..S18)",
                "18",
                "Đăng ký cửa hàng và KYC, sản phẩm/SKU/tồn kho, nhập CSV hàng loạt (UC-S13), xử lý đơn và đổi trả, thiết kế website với 8 mẫu giao diện và tên miền riêng, bộ sưu tập, khuyến mãi của shop, tài khoản ngân hàng (OTP, mã hoá AES-GCM) và rút tiền.",
                "Không cho nhúng JavaScript hoặc template tuỳ ý vào storefront, để tránh XSS (ADR-0001).",
            ],
            [
                "Quản trị\n(UC-A01..A16)",
                "16",
                "6 vai trò nội bộ với 56 quyền (capability), duyệt KYC và sản phẩm, danh mục và phí sàn, khiếu nại, kiểm duyệt đánh giá và từ khoá cấm, tạm ngưng cửa hàng cần 2 người duyệt, đối soát và duyệt chi trả, nhật ký kiểm toán chỉ ghi thêm.",
                "Không làm phân hệ kế toán thuế hay hoá đơn điện tử.",
            ],
            [
                "Thanh toán\n(UC-PAY01..08)",
                "8",
                "Dịch vụ Rust: COD có kiểm soát bom hàng, VietQR cập nhật trạng thái qua SSE, ZaloPay, webhook có HMAC/chống phát lại/idempotent, sổ cái ghi kép VND, giữ tiền 72 giờ, đối soát, hoàn tiền và chi trả người bán.",
                "Cổng ZaloPay, payOS, SePay chạy chế độ mock khi chưa cấp khoá thật; môi trường production từ chối khởi động nếu thiếu khoá.",
            ],
            [
                "Vận chuyển\n(UC-SHIP01..08)",
                "8",
                "Danh mục 34 tỉnh, 3.321 phường xã kèm ánh xạ từ 63 tỉnh cũ, tính phí, tạo vận đơn và in nhãn PDF, webhook cập nhật hành trình, giao thất bại và vận đơn hoàn.",
                "Adapter GHN/GHTK đã viết, có circuit breaker và kiểm thử bằng HTTP mock; chưa nối tài khoản doanh nghiệp thật.",
            ],
            [
                "Trợ lý AI\n(UC-AI01..14)",
                "14",
                "Trả lời dạng SSE, RAG trên sản phẩm và chính sách lọc theo shop_id, 6 công cụ chạy bằng JWT người dùng, 4 lớp guardrail (36/36 ca tấn công bị chặn), tóm tắt đánh giá, gợi ý trả lời và mô tả sản phẩm, chuyển tiếp CSKH (UC-AI12), hạn mức token.",
                "Mặc định LLM_MODE=mock và EMBEDDING_MODE=mock; chế độ thật cần cấp khoá API của nhà cung cấp LLM và embedding.",
            ],
            [
                "Vận hành và AIOps\n(UC-OPS01..09)",
                "9",
                "Prometheus, Loki, Tempo, Grafana (5 dashboard), luật SLO và cảnh báo; AIOps (Rust) dùng z-score/EWMA, phân tích nguyên nhân gốc (RCA), tự khắc phục ở chế độ dry-run; 14 Helm chart; sao lưu và diễn tập khôi phục.",
                "Kubernetes mới kiểm trên cụm cục bộ kind, chưa chạy trên cloud; chưa có WAL archiving liên tục (PITR).",
            ],
        ],
        col_widths=[2.7, 1.3, 6.7, 5.3],
        table_num="1.2",
        caption="Phạm vi 100 Use Case theo 07 nhóm phân hệ và giới hạn của đồ án",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    # 1.3
    add_h2(doc, "1.3. Tổng quan nền tảng NexusMart")
    add_para(
        doc,
        "Mã nguồn NexusMart nằm trong một monorepo gồm 13 dịch vụ backend và một ứng dụng web Next.js 15 "
        "(App Router), vừa render giao diện vừa làm lớp Backend for Frontend (BFF). Từ bên ngoài chỉ truy cập "
        "được ứng dụng web (cổng 3300) và API Gateway (cổng 8080). 12 dịch vụ còn lại nằm trong mạng nội bộ, "
        "gọi nhau qua gRPC (11 tệp .proto, 284 RPC) hoặc trao đổi sự kiện qua NATS JetStream.",
    )
    add_para(
        doc,
        "Hệ thống dùng hai ngôn ngữ backend. Go 1.22 dùng cho API Gateway và 10 dịch vụ nghiệp vụ, vì viết "
        "nhanh, goroutine nhẹ và có sẵn thư viện gRPC, OpenTelemetry. Rust dùng cho hai thành phần cần an toàn "
        "bộ nhớ và kiểu dữ liệu chặt: dịch vụ thanh toán và sổ cái (payment) và dịch vụ giám sát AIOps (aiops, "
        "đo được khoảng 20,83 MiB RAM khi chạy). Mỗi dịch vụ có cơ sở dữ liệu riêng (Database-per-Service): "
        "11 cơ sở dữ liệu PostgreSQL với 131 tệp migration SQL. Ngoài ra có Redis 7 (giỏ hàng, Lua script "
        "Flash Sale, Pub/Sub cho chat, hạn mức AI), Meilisearch (tìm kiếm toàn văn), pgvector (tìm kiếm ngữ "
        "nghĩa, chỉ mục HNSW) và SeaweedFS (lưu ảnh, tương thích S3).",
    )

    # 1.4
    add_h2(doc, "1.4. Mô hình đa cửa hàng và storefront độc lập")
    add_para(
        doc,
        "NexusMart không có sàn chung. Trang chủ nền tảng (nexusmart.localhost) chỉ giới thiệu nền tảng, liệt "
        "kê các cửa hàng, cho đăng ký mở cửa hàng và dẫn vào Kênh Người Bán (/seller) cùng Trang Quản Trị "
        "(/admin). Mọi thao tác mua hàng diễn ra trên website riêng của từng cửa hàng.",
    )
    add_para(
        doc,
        "Người mua vào cửa hàng qua tên miền phụ <slug>.nexusmart.localhost (ví dụ "
        "bach-dang.nexusmart.localhost) hoặc qua tên miền riêng đã xác minh bản ghi DNS. Middleware của Next.js "
        "đọc header Host và phân giải thành shop_id. Phiên làm việc trên host đó được tách theo 04 lớp:",
    )
    add_bullet(doc, "Cookie phiên là HttpOnly và chỉ gắn với host hiện tại, không dùng chung giữa các cửa hàng; BFF kiểm tra Origin/Host để chống CSRF.", bold_prefix="Tách phiên: ")
    add_bullet(doc, "API BFF của storefront lấy shop_id từ Host, không nhận shop_id do client gửi. Tìm kiếm, giỏ hàng, đơn hàng, chat và trợ lý AI của cửa hàng A không đọc được dữ liệu cửa hàng B.", bold_prefix="Tách dữ liệu: ")
    add_bullet(doc, "Trang và API của người bán, quản trị (/seller, /admin, /api/seller/*, /api/admin/*) trả 404 khi gọi từ host của storefront, kể cả host lạ hoặc sai định dạng.", bold_prefix="Tách tuyến quản trị: ")
    add_bullet(doc, "Người bán chọn một trong 08 mẫu giao diện (định dạng Theme JSON v2, ADR-0001) và chỉnh màu nhấn, font, chế độ sáng/tối cùng nội dung các khối. Mỗi lần xuất bản lưu thành một phiên bản bất biến (site_versions) để khôi phục khi cần.", bold_prefix="Giao diện và phiên bản: ")

    # 1.5
    add_h2(doc, "1.5. Đối tượng sử dụng và các phân hệ chính")
    add_para(
        doc,
        "Hệ thống phục vụ 04 nhóm đối tượng, mỗi nhóm có kênh truy cập và quyền riêng (ma trận quyền ở Mục 2.1):",
    )
    add_styled_table(
        doc,
        headers=["Đối tượng sử dụng", "Kênh truy cập chính", "Chức năng chính"],
        rows=[
            [
                "Khách và Người mua",
                "Storefront của từng cửa hàng\n(<slug>.nexusmart.localhost hoặc tên miền riêng)",
                "Xem trang chủ, bộ sưu tập, trang nội dung của cửa hàng; tìm kiếm; xem sản phẩm, biến thể SKU, đánh giá; giỏ hàng; Flash Sale, voucher, xu; đặt hàng (COD, VietQR, ZaloPay); theo dõi vận đơn, đổi trả; chat với cửa hàng; hỏi trợ lý AI; quản lý phiên đăng nhập và đổi email (/account).",
            ],
            [
                "Người bán",
                "Kênh Người Bán trên host nền tảng\n(nexusmart.localhost/seller)",
                "Hồ sơ KYC; sản phẩm, SKU, giá, tồn kho, nhập CSV; xử lý đơn, tạo vận đơn, in nhãn PDF, đổi trả; thiết kế website (8 mẫu, tên miền riêng); voucher, chương trình giảm giá, đăng ký Flash Sale; chat với khách; tài khoản ngân hàng, số dư, rút tiền.",
            ],
            [
                "Quản trị viên nền tảng\n(6 vai trò)",
                "Trang Quản Trị trên host nền tảng\n(nexusmart.localhost/admin)",
                "6 vai trò (super_admin, admin, moderator, cskh, accountant, ops) với 56 quyền: duyệt KYC và sản phẩm; khiếu nại và hàng đợi phiếu hỗ trợ từ trợ lý AI (/admin/support); danh mục, phí sàn, từ khoá cấm, Flash Sale; cấu hình cổng thanh toán và hãng vận chuyển; đối soát, duyệt chi trả, tra nhật ký kiểm toán.",
            ],
            [
                "Kỹ sư vận hành",
                "Grafana (cổng 3400), Alertmanager,\nAIOps (cổng 8092), Helm",
                "Xem 5 dashboard Grafana (tổng quan RED, Checkout, Thanh toán, Flash Sale, trợ lý AI), log trên Loki, trace trên Tempo; nhận cảnh báo Telegram và báo cáo RCA từ AIOps; sao lưu, khôi phục và triển khai qua Helm.",
            ],
        ],
        col_widths=[3.4, 4.3, 8.3],
        table_num="1.3",
        caption="Các nhóm đối tượng sử dụng và phân hệ chính của NexusMart",
        font_size=10.5,
        align_cols=["L", "L", "L"],
    )

    # 1.6
    add_h2(doc, "1.6. Quy trình hoạt động tổng quát")
    add_para(
        doc,
        "Hoạt động của nền tảng đi qua 06 giai đoạn giữa Người bán, Quản trị viên, Người mua và hệ thống giám "
        "sát (Hình 1.1):",
    )
    add_bullet(doc, "Người bán đăng ký, gửi hồ sơ KYC (thông tin cửa hàng, giấy tờ, địa chỉ lấy hàng) và chờ Quản trị viên duyệt. Sau khi được kích hoạt, người bán chọn mẫu giao diện và xuất bản website ra tên miền phụ hoặc tên miền riêng.", bold_prefix="Giai đoạn 1 – Mở cửa hàng: ")
    add_bullet(doc, "Người bán đăng sản phẩm kèm các biến thể SKU, hoặc nhập bằng CSV. Sản phẩm qua bộ lọc từ khoá cấm và kiểm duyệt. Khi sản phẩm thay đổi, sự kiện product.updated đi qua Outbox và NATS để dịch vụ search cập nhật chỉ mục Meilisearch và vector.", bold_prefix="Giai đoạn 2 – Đăng bán và cập nhật chỉ mục: ")
    add_bullet(doc, "Người mua vào storefront, tìm kiếm, hỏi trợ lý AI hoặc chat với cửa hàng, chọn SKU vào giỏ, áp Flash Sale, voucher, xu và đặt hàng. Checkout Saga lần lượt giữ tồn kho, giữ khuyến mãi và tạo giao dịch thanh toán.", bold_prefix="Giai đoạn 3 – Mua hàng: ")
    add_bullet(doc, "Với VietQR và ZaloPay, webhook thanh toán được kiểm chữ ký HMAC và chống phát lại rồi mới ghi sổ cái. Với COD, hệ thống kiểm tra lịch sử từ chối nhận hàng trước khi nhận đơn. Người bán xác nhận đơn, tạo vận đơn (GHN, GHTK hoặc Mock) và in nhãn.", bold_prefix="Giai đoạn 4 – Thanh toán và giao hàng: ")
    add_bullet(doc, "Khi người mua xác nhận đã nhận hàng hoặc hết thời gian chờ, đơn hoàn tất. Tiền hàng sau khi trừ phí sàn được giữ 72 giờ cho đổi trả và khiếu nại, sau đó chuyển vào số dư khả dụng để chi trả về tài khoản ngân hàng của người bán.", bold_prefix="Giai đoạn 5 – Hoàn tất, đổi trả và chi trả: ")
    add_bullet(doc, "OpenTelemetry gửi log, metric và trace về Loki, Prometheus, Tempo. AIOps theo dõi chỉ số RED (Rate, Errors, Duration), phát hiện bất thường, tổng hợp RCA và gửi cảnh báo cho đội vận hành.", bold_prefix="Giai đoạn 6 – Giám sát: ")

    add_diagram(
        doc,
        fig_key="fig_1_1_business_flow",
        fig_num="1.1",
        caption="Quy trình hoạt động tổng quát của nền tảng đa cửa hàng NexusMart",
        width_cm=15.6,
    )

    add_callout(
        doc,
        "Tóm lược Chương I",
        [
            "Chương I nêu bài toán và mô hình của NexusMart: mỗi cửa hàng có website riêng nhưng dùng chung hạ "
            "tầng Microservice, dữ liệu tách theo Host, phạm vi gồm 100 Use Case. Chương II phân tích tác nhân, "
            "phân quyền, yêu cầu và các luồng nghiệp vụ chính.",
        ],
    )
