"""
CHƯƠNG II. PHÂN TÍCH HỆ THỐNG (đúng khung templates.md & style Demo quyển đồ án):
2.1. Các tác nhân và quyền sử dụng
2.2. Quy trình nghiệp vụ chính
2.3. Yêu cầu chức năng
2.4. Yêu cầu phi chức năng và quy tắc nghiệp vụ chính
2.5. Biểu đồ Use Case tổng quát (Hình 2.1)
2.6. Các Use Case chính theo vai trò (Hình 2.2–2.4 & 12 bảng đặc tả 9 dòng)
2.7. Biểu đồ hoạt động và tuần tự của các luồng trọng yếu (Hình 2.5–2.12)
"""

from __future__ import annotations

from docx import Document

from docx_helpers import (
    add_bullet,
    add_callout,
    add_chapter_heading,
    add_diagram,
    add_h2,
    add_h3,
    add_para,
    add_styled_table,
    add_usecase_scenario_table,
)


def build_chapter_2(doc: Document) -> None:
    add_chapter_heading(doc, "CHƯƠNG II. PHÂN TÍCH HỆ THỐNG", page_break=True)

    # ------------------------------------------------------------------
    # 2.1 Các tác nhân và quyền sử dụng
    # ------------------------------------------------------------------
    add_h2(doc, "2.1. Các tác nhân và quyền sử dụng")
    add_para(
        doc,
        "NexusMart có bốn nhóm người dùng (khách và người mua trên từng storefront, người bán, quản trị viên "
        "nội bộ, kỹ sư vận hành) và bốn nhóm hệ thống bên ngoài. Ranh giới tác nhân xác định ở bước này là cơ "
        "sở cho phân quyền theo vai trò (RBAC) và kiểm tra quyền trên từng đối tượng (chống BOLA/IDOR) ở API "
        "Gateway và ở từng dịch vụ.",
    )

    add_styled_table(
        doc,
        headers=["STT", "Tác nhân", "Loại", "Vai trò và phạm vi tương tác chính"],
        rows=[
            ["1", "Khách vãng lai\n(Guest)", "Người dùng", "Truy cập storefront của một cửa hàng qua tên miền phụ/tên miền riêng, tìm kiếm sản phẩm, xem chi tiết SKU, đánh giá và đăng ký tài khoản."],
            ["2", "Người mua\n(Buyer)", "Người dùng", "Đã đăng nhập; giỏ hàng theo cửa hàng, Flash Sale, voucher và xu, đặt hàng, thanh toán, theo dõi vận đơn, đổi trả, đánh giá, chat, hỏi trợ lý AI, quản lý phiên đăng nhập."],
            ["3", "Người bán\n(Seller)", "Người dùng", "Chủ cửa hàng đã qua KYC; sản phẩm và SKU, nhập CSV, xử lý đơn và tạo vận đơn, thiết kế website (8 mẫu, tên miền riêng), khuyến mãi của shop, chat với khách, số dư và rút tiền."],
            ["4", "Quản trị viên nền tảng\n(6 vai trò nội bộ)", "Người dùng", "super_admin, admin, moderator, cskh, accountant và ops, chia 56 quyền: duyệt KYC và sản phẩm, khiếu nại và phiếu hỗ trợ từ trợ lý AI, phí sàn, cổng thanh toán, hãng vận chuyển, đối soát, chi trả và nhật ký kiểm toán."],
            ["5", "Kỹ sư vận hành\n(Ops / SRE)", "Người dùng", "Theo dõi RED và SLO trên Grafana, nhận cảnh báo Telegram và báo cáo RCA từ AIOps, triển khai qua Helm, diễn tập sao lưu và khôi phục."],
            ["6", "Cổng thanh toán\n(VietQR / ZaloPay)", "Hệ thống ngoài", "Nhận yêu cầu tạo mã QR hoặc giao dịch, gửi webhook có chữ ký HMAC về dịch vụ payment để xác nhận thanh toán. Mặc định chạy mock khi chưa cấp khoá thật."],
            ["7", "Hãng vận chuyển\n(GHN / GHTK)", "Hệ thống ngoài", "Cung cấp API tính cước, tạo vận đơn và nhãn, gửi webhook trạng thái giao hoặc hoàn hàng về dịch vụ shipping. Mặc định dùng adapter Mock."],
            ["8", "Nhà cung cấp AI\n(LLM / Embedding)", "Hệ thống ngoài", "Sinh câu trả lời tư vấn, mô tả sản phẩm, tóm tắt đánh giá, diễn giải RCA và vector nhúng 1536 chiều. Mặc định chạy mock tất định để kết quả đánh giá lặp lại được."],
            ["9", "Kênh cảnh báo &\nEmail (Mailpit / Telegram)", "Hệ thống ngoài", "Gửi email OTP, cảnh báo bảo mật, thông báo đơn hàng (Mailpit trong môi trường phát triển) và chuyển cảnh báo vận hành từ Alertmanager, AIOps sang Telegram."],
        ],
        col_widths=[1.0, 3.6, 2.3, 9.1],
        table_num="2.1",
        caption="Tác nhân người dùng và hệ thống bên ngoài của NexusMart",
        font_size=10.5,
        align_cols=["C", "L", "C", "L"],
    )

    add_para(
        doc,
        "Phân hệ Quản trị không dùng một quyền admin chung. Tệp pkg/common/auth/capabilities.json định nghĩa "
        "06 vai trò và 56 quyền (capability); API Gateway và từng dịch vụ gRPC đều đọc tệp này để kiểm quyền. "
        "Ví dụ, CSKH xem được đơn hàng, xử lý đổi trả và phiếu hỗ trợ nhưng không duyệt chi trả; kế toán "
        "(accountant) duyệt đối soát, hoàn tiền và chi trả nhưng không duyệt sản phẩm; chỉ super_admin được "
        "cấp vai trò và tạo tài khoản nhân viên. Bảng 2.2 gom 56 quyền thành 12 nhóm.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm quyền (capability)", "Super\nAdmin", "Admin", "Moderator", "CSKH", "Accountant", "Ops"],
        rows=[
            ["Người dùng, nhân viên (users.*, staff.create)", "Đầy đủ", "Xem, khoá", "Xem", "Xem, khoá", "Xem", "Xem, khoá"],
            ["Duyệt KYC, tạm ngưng cửa hàng (shops.read/review/suspend.*/unsuspend)", "Đầy đủ", "Đầy đủ", "Duyệt, đề nghị tạm ngưng", "Xem", "Xem", "Đầy đủ"],
            ["Tài khoản ngân hàng của shop (shops.bank.*)", "Đầy đủ", "Đầy đủ", "–", "–", "Đầy đủ", "Xem"],
            ["Danh mục, phí theo danh mục (categories.*, fees.category.*)", "Đầy đủ", "Đầy đủ", "Sửa danh mục", "–", "Xem danh mục, sửa phí", "Sửa danh mục, xem phí"],
            ["Sản phẩm, từ khoá cấm (products.*, banned_keywords.*)", "Đầy đủ", "Đầy đủ", "Đầy đủ", "Xem sản phẩm", "–", "Xem"],
            ["Voucher, Flash Sale, xu (vouchers.*, flash_sales.*, coins.credit)", "Đầy đủ", "Đầy đủ", "Xem, duyệt SP Flash Sale", "Xem voucher", "Xem voucher, cộng xu", "Voucher, Flash Sale"],
            ["Đơn hàng, đổi trả, hoàn tiền (orders.*, returns.*, refunds.*)", "Đầy đủ", "Đầy đủ", "–", "Xem, xử lý đổi trả, tạo hoàn tiền", "Xem, tạo, duyệt, quyết toán hoàn tiền", "Xem, xử lý đổi trả"],
            ["Tài chính (fees.payment.*, ledger.read, reconciliation, escrow, payouts.*, reports.read)", "Đầy đủ", "Đầy đủ", "–", "–", "Đầy đủ", "Xem"],
            ["Phương thức thanh toán, hãng vận chuyển, reindex (payment_methods.*, carriers.*, search.reindex)", "Đầy đủ", "Đầy đủ", "–", "–", "Phương thức thanh toán", "Đầy đủ"],
            ["Website cửa hàng (sites.*)", "Đầy đủ", "Đầy đủ", "Xem, tạm ngưng", "Xem", "–", "Đầy đủ"],
            ["Phiếu hỗ trợ, chính sách trợ lý AI (support_tickets.*, assistant_policies.*)", "Đầy đủ", "Đầy đủ", "Chính sách AI", "Phiếu hỗ trợ, xem chính sách", "–", "Xem phiếu, sửa chính sách"],
            ["Nhật ký kiểm toán, hàng chờ duyệt (audit_logs.read, approvals.read)", "Xem", "Xem", "Xem", "Xem", "Xem", "Xem"],
        ],
        col_widths=[4.6, 1.8, 1.6, 2.2, 1.7, 2.4, 1.7],
        table_num="2.2",
        caption="Ma trận phân quyền của 06 vai trò quản trị theo nhóm quyền (nguồn: capabilities.json)",
        font_size=9.0,
        align_cols=["L", "C", "C", "C", "C", "C", "C"],
    )

    # ------------------------------------------------------------------
    # 2.2 Quy trình nghiệp vụ chính
    # ------------------------------------------------------------------
    add_h2(doc, "2.2. Quy trình nghiệp vụ chính")
    add_para(
        doc,
        "NexusMart có 05 quy trình nghiệp vụ chính. Các dịch vụ trao đổi dữ liệu qua gRPC hoặc sự kiện, không "
        "đọc trực tiếp CSDL của nhau:",
    )
    add_bullet(
        doc,
        "Người bán đăng ký, gửi hồ sơ KYC kèm giấy phép kinh doanh và địa chỉ lấy hàng (danh mục 34 tỉnh, 2 "
        "cấp). Sau khi quản trị viên duyệt, người bán chọn 1 trong 8 mẫu giao diện, chỉnh màu nhấn, font, chế "
        "độ sáng/tối và nội dung các khối, gắn tên miền phụ hoặc tên miền riêng rồi xuất bản. Mỗi lần xuất bản "
        "tạo một phiên bản bất biến trong site_versions.",
        bold_prefix="1. Quy trình khởi tạo cửa hàng, duyệt KYC và xuất bản storefront: ",
    )
    add_bullet(
        doc,
        "Người mua xem storefront, tìm kiếm (kết hợp từ khoá và ngữ nghĩa), thêm SKU vào giỏ và đặt hàng. "
        "Checkout Saga lần lượt: kiểm tra Idempotency-Key, tính phí vận chuyển, giữ tồn kho (optimistic "
        "locking), giữ suất Flash Sale, voucher và xu, tạo nhóm đơn, tạo giao dịch thanh toán (COD, VietQR, "
        "ZaloPay). Bước nào lỗi thì bộ điều phối chạy bước bù trừ để trả lại tồn kho và khuyến mãi.",
        bold_prefix="2. Quy trình mua sắm và điều phối đặt hàng (Checkout Saga): ",
    )
    add_bullet(
        doc,
        "Đơn hàng đi qua máy trạng thái PENDING_PAYMENT → PENDING_CONFIRM → PREPARING → SHIPPING → "
        "DELIVERED → COMPLETED; chuyển trạng thái sai thứ tự hoặc sai vai trò bị từ chối. Khi người bán xác "
        "nhận, dịch vụ shipping tạo vận đơn và nhãn PDF; webhook của hãng cập nhật hành trình. Khi đơn đang ở "
        "DELIVERED (trước khi tự hoàn tất sau 7 ngày), người mua có thể yêu cầu trả hàng hoặc đổi hàng kèm ảnh "
        "bằng chứng. Nếu yêu cầu được duyệt, hoặc CSKH phân xử khiếu nại theo hướng có lợi cho người mua, hệ "
        "thống tạo vận đơn hoàn và chạy Refund Saga để trả tiền, tồn kho và xu.",
        bold_prefix="3. Quy trình thực hiện đơn hàng, giao vận và đổi trả/khiếu nại: ",
    )
    add_bullet(
        doc,
        "Mọi khoản thanh toán trực tuyến, sau khi webhook được xác minh, được ghi vào sổ cái ghi kép VND với "
        "tổng Nợ bằng tổng Có. Khi đơn hoàn tất, tiền hàng sau khi trừ phí sàn được giữ 72 giờ (escrow) để chờ "
        "khiếu nại. Hết 72 giờ, tiền chuyển sang số dư khả dụng; người bán tạo yêu cầu rút về tài khoản ngân "
        "hàng đã xác minh OTP (số tài khoản mã hoá AES-256-GCM) và chờ kế toán duyệt.",
        bold_prefix="4. Quy trình thanh toán, ký quỹ 72 giờ, đối soát và chi trả người bán: ",
    )
    add_bullet(
        doc,
        "Trên storefront, khách chat với cửa hàng qua WebSocket; nếu người nhận offline, sự kiện "
        "chat.message_created đi qua Outbox để gửi thông báo. Khách cũng có thể hỏi trợ lý AI. Trợ lý dùng RAG "
        "trên sản phẩm của cửa hàng đang mở và chỉ gọi công cụ bằng JWT của người dùng. Khi câu hỏi vượt khả "
        "năng của trợ lý hoặc khách muốn gặp nhân viên, trợ lý tạo phiếu hỗ trợ (handoff ticket) vào hàng đợi "
        "/admin/support cho CSKH.",
        bold_prefix="5. Quy trình chăm sóc khách hàng thời gian thực, Trợ lý AI và chuyển tiếp CSKH: ",
    )

    # ------------------------------------------------------------------
    # 2.3 Yêu cầu chức năng
    # ------------------------------------------------------------------
    add_h2(doc, "2.3. Yêu cầu chức năng")
    add_para(
        doc,
        "100 Use Case của đặc tả được gom thành 07 nhóm yêu cầu chức năng (FR) ở Bảng 2.3. Danh sách từng Use "
        "Case kèm mức ưu tiên và trạng thái cài đặt nằm ở Phụ lục A.",
    )

    add_styled_table(
        doc,
        headers=["Mã nhóm", "Phân hệ chức năng", "Tóm tắt các yêu cầu chức năng trọng yếu", "Mã UC tương ứng"],
        rows=[
            [
                "FR-01",
                "Định danh, Bảo mật phiên & Hồ sơ người dùng",
                "Đăng ký có OTP (huỷ bản ghi tạm khi gửi OTP lỗi); đăng nhập bằng email hoặc Google; refresh token xoay vòng, phát hiện dùng lại; quên mật khẩu; sổ địa chỉ 34 tỉnh; xem và thu hồi phiên đăng nhập; đổi email có OTP và báo về email cũ.",
                "UC-B01, UC-B02, UC-B10, UC-B11, UC-B12, UC-B19, UC-B26",
            ],
            [
                "FR-02",
                "Tìm kiếm tiếng Việt, Danh mục & Trải nghiệm Storefront",
                "Xem trang chủ, bộ sưu tập, trang nội dung của cửa hàng theo Host; tìm kiếm có dấu và không dấu (Meilisearch + pgvector, gộp bằng RRF); lọc theo giá, danh mục, đánh giá; gợi ý từ khoá, lịch sử tìm kiếm; chi tiết sản phẩm, biến thể SKU, đánh giá có ảnh, sản phẩm yêu thích.",
                "UC-B03, UC-B04, UC-B17, UC-B21..B25, UC-B27",
            ],
            [
                "FR-03",
                "Giỏ hàng, Khuyến mãi, Flash Sale & Vòng đời đơn hàng",
                "Giỏ hàng theo cửa hàng (Redis), kiểm tra tồn kho; Flash Sale giới hạn suất mỗi người; tối đa 06 tầng giảm giá (Flash Sale, giảm giá của shop, voucher shop, voucher sàn, miễn phí vận chuyển, xu); đặt hàng COD, VietQR, ZaloPay; lịch sử đơn, đổi địa chỉ trước khi gửi, huỷ đơn, đổi trả, khiếu nại, đánh giá.",
                "UC-B05..B09, UC-B13, UC-B15, UC-B16, UC-B18, UC-B20",
            ],
            [
                "FR-04",
                "Kênh Người Bán & Site Studio đa cửa hàng",
                "KYC cửa hàng; sản phẩm, SKU, giá, tồn kho, nhập CSV; xác nhận đơn, tạo vận đơn, in nhãn PDF, đổi trả; thiết kế website từ 8 mẫu (sửa trực quan hoặc sửa JSON), bộ sưu tập, trang nội dung, ghi chú khách hàng, tên miền riêng; chương trình giảm giá, voucher, đăng ký Flash Sale; tài khoản ngân hàng (OTP, AES-GCM) và rút tiền.",
                "UC-S01..S18",
            ],
            [
                "FR-05",
                "Quản trị nền tảng, Kiểm duyệt & Kiểm toán",
                "Phân quyền 6 vai trò, 56 quyền; duyệt KYC và sản phẩm; danh mục, phí sàn theo ngành hàng, từ khoá cấm; kiểm duyệt đánh giá và xử phạt; tạm ngưng cửa hàng cần 2 người (maker-checker); khiếu nại và phiếu hỗ trợ từ trợ lý AI (/admin/support); cổng thanh toán, hãng vận chuyển; nhật ký kiểm toán chỉ ghi thêm.",
                "UC-A01..A16",
            ],
            [
                "FR-06",
                "Thanh toán Rust, Sổ cái ghi kép & Vận chuyển nội địa",
                "Tạo thanh toán COD, VietQR, ZaloPay; nhận webhook (HMAC, chống phát lại 300 giây, idempotent); sổ cái ghi kép VND; giữ tiền 72 giờ, đối soát, hoàn tiền, chi trả; tính cước và tạo vận đơn GHN/GHTK/Mock có circuit breaker; ánh xạ địa chỉ 63 sang 34 tỉnh; cập nhật trạng thái giao và hoàn hàng.",
                "UC-PAY01..08, UC-SHIP01..08",
            ],
            [
                "FR-07",
                "Chat thời gian thực, Trợ lý AI/RAG & Giám sát AIOps",
                "Chat WebSocket chạy nhiều bản sao (Redis Pub/Sub), chặn SSRF ở URL ảnh, trả lời tự động, thông báo khi offline (UC-B14); trợ lý AI trả lời SSE, RAG theo shop, 6 công cụ chạy bằng JWT người dùng, tóm tắt đánh giá, gợi ý mô tả và trả lời cho người bán, chuyển tiếp CSKH (UC-AI12), guardrail 4 lớp, hạn mức; Prometheus, Loki, Tempo, Grafana; AIOps (z-score/EWMA, RCA, tự khắc phục dry-run); Helm, sao lưu và khôi phục.",
                "UC-B14, UC-AI01..AI14, UC-OPS01..09",
            ],
        ],
        col_widths=[1.7, 3.3, 7.6, 3.4],
        table_num="2.3",
        caption="Yêu cầu chức năng của NexusMart theo 07 nhóm phân hệ",
        font_size=10.0,
        align_cols=["C", "L", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 2.4 Yêu cầu phi chức năng và quy tắc nghiệp vụ chính
    # ------------------------------------------------------------------
    add_h2(doc, "2.4. Yêu cầu phi chức năng và quy tắc nghiệp vụ chính")
    add_para(
        doc,
        "Bảng 2.4 liệt kê các yêu cầu phi chức năng có ngưỡng đo được, dùng làm tiêu chí nghiệm thu ở Chương "
        "IV. Bảng 2.5 liệt kê các quy tắc nghiệp vụ được ràng buộc trong mã nguồn để tránh sai lệch tiền, gian "
        "lận và lộ dữ liệu.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm NFR", "Chỉ tiêu yêu cầu", "Ngưỡng mục tiêu / Tiêu chí nghiệm thu"],
        rows=[
            ["Hiệu năng\n(Performance)", "Độ trễ tìm kiếm tiếng Việt (20.000 SP)", "p95 < 200 ms qua API Gateway; đồng bộ Outbox→Search < 5 giây."],
            ["Hiệu năng\n(Performance)", "Độ trễ đọc API & Checkout tải cao (200 VU)", "Đọc p95 < 300 ms; Checkout p95 < 1.000 ms; không có lỗi 5xx."],
            ["Hiệu năng\n(Performance)", "Thời gian phản hồi Trợ lý AI (TTFT) & Chat WS", "TTFT của trợ lý AI < 2 giây; chat giữ được 1.000 kết nối WebSocket đồng thời trên 1 bản sao, không rớt kết nối."],
            ["Toàn vẹn &\nTin cậy", "Chống bán vượt tồn kho & Tính nguyên VND", "Flash Sale không bán vượt (oversell = 0) với 1.000 yêu cầu đồng thời; tiền lưu BIGINT/i64 VND; sổ cái luôn có SUM(debit) = SUM(credit)."],
            ["Toàn vẹn &\nTin cậy", "Giao tiếp bất đồng bộ & Phục hồi dữ liệu", "Outbox, consumer idempotent và DLQ không làm mất sự kiện; diễn tập khôi phục đủ số bảng và số bản ghi từ bản sao lưu."],
            ["Bảo mật\n(Security)", "Xác thực, Mật khẩu, Mã hóa & Chống tấn công Web", "Mật khẩu băm Argon2id; access JWT ký Ed25519 sống 15 phút, refresh token xoay vòng và phát hiện dùng lại; AES-256-GCM cho tài khoản ngân hàng và khoá hãng vận chuyển; chặn BOLA/IDOR, XSS, CSRF, SSRF; mọi container chạy user không phải root; npm audit không có lỗ hổng."],
            ["An toàn AI\n(AI Safety)", "Cô lập dữ liệu, Đặc quyền & Chống Prompt Injection", "Mọi truy vấn RAG lọc theo shop_id, không lộ dữ liệu giữa các shop; công cụ chỉ chạy bằng JWT người dùng; chặn toàn bộ bộ ca kiểm thử prompt injection."],
            ["Quan sát &\nAIOps", "Khả năng quan sát 3 trụ cột & Phát hiện sự cố", "Mọi dịch vụ xuất metric RED, log JSON có trace_id (đã che PII) và trace về Tempo; AIOps phát hiện sự cố chaos trong < 120 giây, RCA đúng >= 80%, mặc định dry-run."],
            ["Khả năng mở rộng &\nTiếp cận", "Đa bản sao Kubernetes & Chuẩn WCAG", "14 Helm chart qua helm lint và kubeconform, có HPA và rolling update; màu nhấn của mẫu giao diện đạt tương phản WCAG AA >= 4,5:1."],
        ],
        col_widths=[2.7, 4.4, 8.9],
        table_num="2.4",
        caption="Yêu cầu phi chức năng (NFR) và tiêu chí nghiệm thu",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    add_styled_table(
        doc,
        headers=["Mã quy tắc", "Tên quy tắc nghiệp vụ", "Nội dung ràng buộc thực thi trong mã nguồn"],
        rows=[
            [
                "BR-01",
                "Kiểm soát rủi ro COD (chống bom hàng)",
                "Mỗi tài khoản có bộ đếm cod_rejected_count, tăng khi khách từ chối nhận đơn COD. COD bị tắt ở Checkout khi bộ đếm >= 3, khi số điện thoại chưa xác minh, hoặc khi đã có từ 3 đơn và tỷ lệ từ chối vượt 30%; khách phải trả trước qua VietQR hoặc ZaloPay. Các ngưỡng cấu hình qua biến ORDER_COD_*.",
            ],
            [
                "BR-02",
                "Thứ tự áp dụng giảm giá 06 tầng",
                "Giảm giá áp theo thứ tự cố định: (1) giá Flash Sale, (2) chương trình giảm giá của shop, (3) voucher shop, (4) voucher sàn, (5) voucher miễn phí vận chuyển, (6) xu (có trần phần trăm). Số tiền phải trả không bao giờ âm.",
            ],
            [
                "BR-03",
                "Cơ chế ký quỹ 72 giờ & Rút tiền người bán",
                "Khi đơn sang COMPLETED, tiền hàng sau phí theo ngành hàng (category_fee_schedules) được giữ 72 giờ (PAYMENT_SELLER_HOLD_HOURS) cho đổi trả và khiếu nại. Chỉ số dư đã giải ngân mới được rút, mỗi yêu cầu rút có idempotency_key riêng và chỉ chuyển về tài khoản ngân hàng đã xác minh OTP.",
            ],
            [
                "BR-04",
                "Chuẩn địa chỉ hành chính 34 tỉnh 2 cấp",
                "Dùng danh mục 34 tỉnh, thành và 3.321 phường, xã (2 cấp, không còn cấp quận, huyện, theo QĐ 19/2025/QĐ-TTg). Địa chỉ theo 63 tỉnh cũ được ánh xạ qua bảng legacy_address_mappings của dịch vụ shipping.",
            ],
            [
                "BR-05",
                "Kiểm duyệt 02 người (Maker-Checker) khi tạm ngưng shop",
                "Tạm ngưng một cửa hàng ảnh hưởng tới storefront và đơn hàng, nên phải qua bảng shop_suspension_approvals: một quản trị viên đề nghị, một người khác duyệt. Cả hai thao tác ghi vào audit_logs.",
            ],
            [
                "BR-06",
                "Hạn mức, Cô lập & Đặc quyền Trợ lý AI",
                "Mỗi người dùng có hạn mức 50.000 token/ngày, toàn hệ thống có trần chi phí 500.000 VND/ngày (cấu hình ASSISTANT_DAILY_*), đếm nguyên tử trên Redis. Trợ lý AI không có công cụ thanh toán, huỷ đơn khi chưa có xác nhận của người dùng, hay truy vấn SQL. Khi đã chuyển tiếp sang CSKH, trợ lý tạm ngừng trả lời trong hội thoại đó (handoff lock).",
            ],
        ],
        col_widths=[1.8, 3.8, 10.4],
        table_num="2.5",
        caption="Quy tắc nghiệp vụ (Business Rules) được ràng buộc ở dịch vụ và CSDL",
        font_size=10.0,
        align_cols=["C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 2.5 Biểu đồ Use Case tổng quát
    # ------------------------------------------------------------------
    add_h2(doc, "2.5. Biểu đồ Use Case tổng quát")
    add_para(
        doc,
        "Hình 2.1 cho thấy các nhóm Use Case của NexusMart và quan hệ với 04 nhóm tác nhân người dùng (khách "
        "và người mua, người bán, quản trị viên 6 vai trò, kỹ sư vận hành) cùng các hệ thống ngoài (cổng thanh "
        "toán, hãng vận chuyển, LLM/embedding, email/Telegram). Quan hệ <<include>> chỉ bước bắt buộc, ví dụ "
        "xác thực JWT khi đặt hàng hay kiểm quyền và ghi nhật ký khi quản trị. Quan hệ <<extend>> chỉ nhánh "
        "tuỳ tình huống, ví dụ chuyển tiếp CSKH từ trợ lý AI hay yêu cầu đổi trả khi đơn đã giao.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_1_uc_overview",
        fig_num="2.1",
        caption="Biểu đồ Use Case tổng quát toàn hệ thống NexusMart",
        width_cm=15.6,
    )

    # ------------------------------------------------------------------
    # 2.6 Các Use Case chính theo vai trò
    # ------------------------------------------------------------------
    add_h2(doc, "2.6. Các Use Case chính theo vai trò")
    add_para(
        doc,
        "Mục này trình bày 03 biểu đồ Use Case theo vai trò (Người mua – Hình 2.2, Người bán – Hình 2.3, Quản "
        "trị – Hình 2.4) và 12 bảng đặc tả theo mẫu 09 dòng cho các Use Case đặc trưng nhất. Danh sách đủ 100 "
        "Use Case ở Phụ lục A.",
    )

    add_h3(doc, "2.6.1. Biểu đồ Use Case phân hệ Người mua, Người bán và Quản trị")
    add_diagram(
        doc,
        fig_key="fig_2_2_uc_buyer",
        fig_num="2.2",
        caption="Biểu đồ Use Case chi tiết phân hệ Người mua trên Storefront độc lập",
        width_cm=15.4,
    )
    add_diagram(
        doc,
        fig_key="fig_2_3_uc_seller",
        fig_num="2.3",
        caption="Biểu đồ Use Case chi tiết phân hệ Người bán (Kênh Người Bán & Site Studio)",
        width_cm=15.4,
    )
    add_diagram(
        doc,
        fig_key="fig_2_4_uc_admin",
        fig_num="2.4",
        caption="Biểu đồ Use Case chi tiết phân hệ Quản trị nền tảng (06 vai trò nội bộ)",
        width_cm=15.4,
    )

    add_h3(doc, "2.6.2. Kịch bản chi tiết 12 Use Case cốt lõi")
    add_para(
        doc,
        "Bảng 2.6 đến Bảng 2.17 trình bày kịch bản của 12 Use Case theo cùng một mẫu (Use case, Actor, tiền điều kiện, hậu điều kiện, kịch bản chính có dữ liệu mẫu, ngoại lệ đánh số theo bước): xác thực, tìm kiếm tiếng Việt, Checkout Saga và Flash "
        "Sale, thanh toán và sổ cái, đổi trả và khiếu nại, SKU và nhập CSV, thiết kế website, rút tiền, chat "
        "khi offline, trợ lý AI và chuyển tiếp CSKH, giám sát AIOps.",
    )

    # 1. UC-B01
    add_usecase_scenario_table(
        doc,
        table_num="2.6",
        uc_title="UC-B01 – Đăng ký tài khoản và xác thực OTP",
        actor="Khách vãng lai",
        precondition="Khách đang ở storefront của một cửa hàng (ví dụ Xưởng Dệt Bạch Đằng); email định dùng chưa thuộc tài khoản nào đang hoạt động.",
        postcondition="Tài khoản được kích hoạt, khách được đăng nhập và quay về cửa hàng.",
        main_flow=[
            "1. Tại trang chủ Xưởng Dệt Bạch Đằng, khách A nhấn \"Đăng nhập\" trên thanh điều hướng rồi chọn \"Đăng ký\".",
            "2. Giao diện đăng ký hiện lên gồm các ô Họ tên, Email, Mật khẩu, Nhập lại mật khẩu và nút Đăng ký.",
            "3. A nhập thông tin:",
            ("table", ["Trường", "Giá trị nhập"], [
                ["Họ tên", "Nguyễn Văn A"],
                ["Email", "a.nguyen@example.com"],
                ["Mật khẩu", "•••••••• (tối thiểu 8 ký tự, có chữ hoa, chữ thường và số)"],
            ]),
            "4. A nhấn Đăng ký. Hệ thống tạo tài khoản ở trạng thái chờ xác minh và gửi mã OTP 6 chữ số tới email, hiệu lực 10 phút.",
            "5. Giao diện nhập OTP hiện lên: ô nhập mã 6 số, thời gian còn lại của mã, nút \"Gửi lại mã\" (tối đa 3 lần) và nút Xác nhận.",
            "6. A mở email, nhập mã 482913 và nhấn Xác nhận.",
            "7. Hệ thống kích hoạt tài khoản, đăng nhập cho A và chuyển về trang chủ cửa hàng; thanh điều hướng hiện mục \"Tài khoản\" thay cho \"Đăng nhập\".",
        ],
        exceptions=[
            "3. Mật khẩu không đạt yêu cầu: hệ thống báo lỗi ngay dưới ô mật khẩu, nút Đăng ký không gửi đi.",
            "4. Email đã thuộc một tài khoản đang hoạt động: hệ thống báo email đã được sử dụng (HTTP 409).",
            "4. Lưu OTP hoặc phát sự kiện gửi mail bị lỗi: hệ thống xoá bản ghi vừa tạo và báo lỗi tạm thời; A đăng ký lại bằng chính email đó mà không bị báo trùng.",
            "6. Nhập sai OTP 5 lần hoặc quá 10 phút: mã bị huỷ, A phải nhấn \"Gửi lại mã\".",
        ],
    )

    # 2. UC-B02 / UC-B19
    add_usecase_scenario_table(
        doc,
        table_num="2.7",
        uc_title="UC-B02 & UC-B19 – Đăng nhập, quản lý phiên thiết bị và đổi email",
        actor="Người mua",
        precondition="Người mua đã có tài khoản đang hoạt động, không bị khoá.",
        postcondition="Người mua đăng nhập thành công; các phiên trên thiết bị khác bị thu hồi; email được đổi sau khi xác thực OTP.",
        main_flow=[
            "1. Người mua A mở trang bach-dang.nexusmartai.store/login.",
            "2. Giao diện đăng nhập hiện hai tab \"Khách hàng\" và \"Người bán\", ô Email, ô Mật khẩu, nút Đăng nhập và nút đăng nhập bằng Google.",
            "3. A chọn tab Khách hàng, nhập email, mật khẩu và nhấn Đăng nhập.",
            "4. Hệ thống xác thực, đặt cookie phiên chỉ dùng cho tên miền của cửa hàng này và chuyển A tới trang Tài khoản (/account) gồm các tab Hồ sơ, Thông báo, Sổ địa chỉ, Mã giảm giá, Yêu thích.",
            "5. A mở phần quản lý phiên; danh sách phiên đăng nhập hiện ra:",
            ("table", ["TT", "Thiết bị", "Địa chỉ IP", "Đăng nhập lúc", "Trạng thái", "Thao tác"], [
                ["1", "Chrome – Windows", "14.232.x.x", "12/12/2026 10:58", "Phiên hiện tại", ""],
                ["2", "Safari – iPhone", "113.161.x.x", "10/12/2026 21:14", "Đang hoạt động", "Thu hồi"],
                ["3", "Firefox – macOS", "27.72.x.x", "02/12/2026 08:40", "Đang hoạt động", "Thu hồi"],
            ]),
            "6. A nhấn \"Thu hồi các thiết bị khác\". Hệ thống thu hồi phiên 2 và 3; bảng chỉ còn phiên hiện tại.",
            "7. A chọn Đổi email, nhập mật khẩu hiện tại và email mới a.nguyen.moi@example.com rồi nhấn Gửi mã.",
            "8. Hệ thống gửi OTP tới email mới. A nhập mã và nhấn Xác nhận.",
            "9. Hệ thống cập nhật email, gửi thư cảnh báo bảo mật tới email cũ và báo đổi email thành công.",
        ],
        exceptions=[
            "3. Sai email hoặc mật khẩu: hệ thống báo chung \"Email hoặc mật khẩu không đúng\", không cho biết email có tồn tại hay không; sai 5 lần liên tiếp thì khoá đăng nhập 15 phút.",
            "4. Một refresh token đã dùng bị gửi lại (dấu hiệu bị đánh cắp): hệ thống thu hồi toàn bộ phiên cùng họ và buộc đăng nhập lại.",
            "7. Email mới đã thuộc tài khoản khác: từ chối, giữ nguyên email cũ.",
            "8. OTP sai hoặc hết hạn: từ chối cập nhật, giữ nguyên email cũ.",
        ],
    )

    # 3. UC-B03
    add_usecase_scenario_table(
        doc,
        table_num="2.8",
        uc_title="UC-B03 – Tìm kiếm sản phẩm tiếng Việt",
        actor="Khách vãng lai hoặc Người mua",
        precondition="Khách đang ở storefront của cửa hàng; sản phẩm đã được duyệt và đã đồng bộ vào chỉ mục tìm kiếm.",
        postcondition="Khách thấy danh sách sản phẩm khớp, chỉ thuộc cửa hàng đang xem, và mở được trang chi tiết sản phẩm.",
        main_flow=[
            "1. Tại trang chủ Xưởng Dệt Bạch Đằng, khách A nhấn biểu tượng tìm kiếm trên thanh điều hướng.",
            "2. Ô tìm kiếm hiện lên. A gõ \"ao\" (không dấu); danh sách gợi ý hiện ngay dưới ô.",
            "3. A nhấn Tìm kiếm.",
            "4. Trang kết quả \"Kết quả cho “ao”\" hiện lên. Cột trái là bộ lọc Danh mục (Thời trang › Áo thun › Cotton Compact), Khoảng giá (Dưới 200.000đ, 200.000đ – 500.000đ, 500.000đ – 1.000.000đ, Trên 1.000.000đ, hoặc tự nhập) và Đánh giá. Bên phải là số kết quả, ô sắp xếp \"Phù hợp nhất\" và lưới sản phẩm:",
            ("table", ["TT", "Sản phẩm", "Giá", "Danh mục"], [
                ["1", "Áo thun Cotton Compact 220gsm Xanh than", "189.000đ", "Áo thun"],
                ["2", "Áo thun Cotton Compact 220gsm Trắng", "179.000đ", "Áo thun"],
                ["3", "Áo thun Cotton Compact 220gsm Xám đá", "189.000đ", "Áo thun"],
            ]),
            "5. A chọn khoảng giá \"Dưới 200.000đ\"; lưới giữ 3 sản phẩm và hiện thẻ bộ lọc đang áp dụng kèm nút \"Xóa tất cả\".",
            "6. A nhấn vào \"Áo thun Cotton Compact 220gsm Xanh than\".",
            "7. Trang chi tiết sản phẩm hiện ảnh, giá 189.000đ, nút chọn Màu sắc và Kích cỡ (S, M, L, XL...) kèm tình trạng tồn kho, nút \"Thêm vào giỏ\" và \"Mua ngay\".",
        ],
        exceptions=[
            "4. Không có sản phẩm khớp: hiện trạng thái rỗng và gợi ý xoá bộ lọc.",
            "4. Nguồn tìm theo vector (pgvector) chậm hoặc lỗi: hệ thống vẫn trả kết quả từ Meilisearch.",
            "7. Kích cỡ đã hết hàng: nút kích cỡ đó bị vô hiệu, không thêm vào giỏ được.",
        ],
    )

    # 4. UC-B06 / UC-B16
    add_usecase_scenario_table(
        doc,
        table_num="2.9",
        uc_title="UC-B06 & UC-B16 – Đặt hàng (Checkout) và mua hàng Flash Sale",
        actor="Người mua",
        precondition="Người mua đã đăng nhập tại storefront; giỏ hàng có ít nhất 1 sản phẩm của cửa hàng này; sổ địa chỉ có địa chỉ theo danh mục 34 tỉnh/thành.",
        postcondition="Đơn hàng được tạo, tồn kho và suất khuyến mãi được giữ, sản phẩm đã đặt bị xoá khỏi giỏ và người mua được chuyển sang bước thanh toán.",
        main_flow=[
            "1. Người mua A nhấn \"Giỏ\" trên thanh điều hướng của Xưởng Dệt Bạch Đằng. Giao diện giỏ hàng hiện lên:",
            ("table", ["TT", "Sản phẩm", "Phân loại", "Đơn giá", "SL", "Thành tiền", "Xóa"], [
                ["1", "Áo thun Cotton Compact 220gsm Xanh than", "Xanh than, S", "189.000đ", "1", "189.000đ", "Xóa"],
            ]),
            "2. A nhấn Thanh toán.",
            "3. Giao diện Thanh toán hiện các khối: Liên hệ; Địa chỉ nhận hàng (Số 1 Tràng Tiền, Phường Hoàn Kiếm, Thành phố Hà Nội); Giao hàng (Chuyển phát Nexus – Giao tiêu chuẩn 26.000đ); Thanh toán (Chuyển khoản VietQR, Ví ZaloPay, Thanh toán khi nhận hàng tối đa 5.000.000đ); khung Đơn hàng có ô Mã giảm giá và phần tổng tiền.",
            "4. Ô Mã giảm giá liệt kê mã của cửa hàng:",
            ("table", ["Mã", "Giá trị", "Điều kiện", "Trạng thái"], [
                ["BACHDANG20", "Giảm 20.000đ", "Đơn từ 300.000đ", "Mua thêm 111.000đ để dùng mã này"],
            ]),
            "5. A giữ phương thức Chuyển khoản VietQR. Phần tổng tiền hiện:",
            ("table", ["Khoản", "Số tiền"], [
                ["Tạm tính (1 sản phẩm)", "189.000đ"],
                ["Mã giảm giá", "0đ"],
                ["Phí vận chuyển", "26.000đ"],
                ["Tổng thanh toán", "215.000đ"],
            ]),
            "6. A nhấn \"Đặt hàng 215.000đ (VietQR)\". Hệ thống giữ tồn kho của SKU, giữ suất khuyến mãi, tạo đơn và phiên thanh toán, rồi xoá SKU khỏi giỏ.",
            "7. Giao diện chuyển sang màn hình mã VietQR với số tiền 215.000đ và thời hạn thanh toán 15 phút (tiếp tục ở UC-PAY01).",
            ("note", "(Nếu sản phẩm thuộc khung Flash Sale đang diễn ra, giá Flash Sale được áp dụng và suất mua được giữ nguyên tử; thời hạn thanh toán rút còn 5 phút. Nếu A chọn Thanh toán khi nhận hàng, đơn chuyển thẳng sang Chờ xác nhận, không hiện mã QR.)"),
        ],
        exceptions=[
            "4. Đơn chưa đạt giá trị tối thiểu của mã: mã hiện mờ kèm số tiền cần mua thêm.",
            "6. SKU vừa hết hàng hoặc hết suất Flash Sale: hệ thống báo hết hàng (HTTP 409), không tạo đơn, giỏ giữ nguyên.",
            "6. A bấm Đặt hàng hai lần hoặc trình duyệt gửi lại yêu cầu: cùng Idempotency-Key nên hệ thống trả lại đúng đơn đã tạo, không tạo đơn trùng.",
            "6. Bước giữ khuyến mãi hoặc tạo thanh toán lỗi: hệ thống trả lại tồn kho, suất Flash Sale và voucher đã giữ, báo lỗi để A thử lại.",
            "7. Quá hạn thanh toán: đơn tự huỷ, tồn kho và voucher được trả lại.",
        ],
    )

    # 5. UC-PAY01 / UC-PAY02
    add_usecase_scenario_table(
        doc,
        table_num="2.10",
        uc_title="UC-PAY01 & UC-PAY02 – Thanh toán VietQR, webhook và ghi sổ cái",
        actor="Người mua, Cổng thanh toán (VietQR/ZaloPay hoặc bộ giả lập)",
        precondition="Người mua vừa đặt đơn trả trước (UC-B06); phiên thanh toán đang chờ và chưa quá hạn.",
        postcondition="Thanh toán thành công, sổ cái ghi cặp bút toán Nợ/Có cân bằng, đơn chuyển sang Chờ xác nhận và trình duyệt được báo kết quả.",
        main_flow=[
            "1. Màn hình thanh toán hiện mã VietQR, ngân hàng nhận, số tiền 215.000đ, nội dung chuyển khoản là mã giao dịch, thời gian còn lại và trạng thái \"Đang chờ thanh toán\".",
            "2. Người mua A mở ứng dụng ngân hàng, quét mã và xác nhận chuyển 215.000đ.",
            "3. Cổng thanh toán gửi webhook tới NexusMart kèm chữ ký HMAC-SHA256 (X-Signature) và dấu thời gian (X-Timestamp).",
            "4. Hệ thống kiểm tra chữ ký (so sánh thời gian hằng), độ lệch thời gian không quá 300 giây và số tiền khớp với đơn; sau đó, trong một giao dịch CSDL, ghi nhận webhook, đổi trạng thái thanh toán và ghi sổ cái:",
            ("table", ["TT", "Tài khoản sổ cái", "Nợ (VND)", "Có (VND)"], [
                ["1", "gateway_clearing", "215.000", "0"],
                ["2", "escrow_liability", "0", "215.000"],
            ]),
            "5. Màn hình của A tự chuyển sang \"Thanh toán thành công\" (cập nhật qua SSE) và hiện nút Xem đơn hàng.",
            "6. A nhấn Xem đơn hàng. Trang Đơn hàng hiện:",
            ("table", ["TT", "Cửa hàng", "Sản phẩm", "Tổng tiền", "Thanh toán", "Trạng thái"], [
                ["1", "Xưởng Dệt Bạch Đằng", "Áo thun Cotton Compact 220gsm Xanh than (S) ×1", "215.000đ", "VietQR – đã thanh toán", "Chờ xác nhận"],
            ]),
        ],
        exceptions=[
            "1. Hết 15 phút chưa thanh toán: mã QR hết hạn, đơn bị huỷ và trả lại tồn kho.",
            "3. Chữ ký sai hoặc dấu thời gian lệch quá 300 giây: từ chối webhook và ghi log bảo mật; đơn vẫn chờ thanh toán.",
            "3. Cổng gửi lại cùng một webhook: trùng mã giao dịch (provider_tx_id) nên chỉ được ghi một lần, hệ thống vẫn trả HTTP 200.",
            "4. Số tiền nhận không khớp với đơn: đánh dấu lệch và chuyển vào hàng đợi đối soát cho kế toán (UC-A14).",
            "4. Tiền về sau khi đơn đã hết hạn hoặc bị huỷ: đánh dấu chờ hoàn tiền.",
        ],
    )

    # 6. UC-B09 / UC-S10 / UC-A05
    add_usecase_scenario_table(
        doc,
        table_num="2.11",
        uc_title="UC-B09, UC-S10 & UC-A05 – Đổi trả, hoàn tiền và khiếu nại",
        actor="Người mua, Người bán, Nhân viên CSKH",
        precondition="Đơn của người mua ở trạng thái Đã giao và chưa tự chuyển Hoàn thành (mặc định sau 7 ngày).",
        postcondition="Yêu cầu đổi trả được giải quyết: hoàn tiền (kèm hoàn tồn kho và bút toán đảo) hoặc bị từ chối có lý do.",
        main_flow=[
            "1. Người mua A mở mục Đơn hàng trên storefront Xưởng Dệt Bạch Đằng:",
            ("table", ["TT", "Sản phẩm", "Ngày giao", "Tổng tiền", "Trạng thái", "Thao tác"], [
                ["1", "Áo thun Cotton Compact 220gsm Xanh than (S)", "10/12/2026", "215.000đ", "Đã giao", "Yêu cầu đổi trả"],
            ]),
            "2. A nhấn Yêu cầu đổi trả. Biểu mẫu hiện: chọn hình thức (Trả hàng hoàn tiền / Đổi hàng), lý do, mô tả, ô tải ảnh bằng chứng và nút Gửi.",
            "3. A chọn Trả hàng hoàn tiền, lý do \"Lỗi sản phẩm\", mô tả \"Đường may vai bị bung\", tải 2 ảnh và nhấn Gửi.",
            "4. Hệ thống lưu yêu cầu, đơn chuyển sang \"Đang yêu cầu trả hàng\" và người bán nhận thông báo; người bán có 3 ngày để phản hồi.",
            "5. Người bán B mở Kênh Người Bán › Đơn hàng › Đổi trả:",
            ("table", ["TT", "Người mua", "Sản phẩm", "Lý do", "Bằng chứng", "Ngày gửi", "Thao tác"], [
                ["1", "Nguyễn Văn A", "Áo thun Cotton Compact Xanh than (S)", "Lỗi sản phẩm", "2 ảnh", "11/12/2026", "Chấp thuận / Từ chối"],
            ]),
            "6. B xem ảnh và nhấn Chấp thuận. Hệ thống tạo vận đơn trả hàng; A nhận mã vận đơn để gửi hàng lại.",
            "7. Khi nhận lại hàng, B nhấn \"Đã nhận hàng trả\". Hệ thống chạy Refund Saga: hoàn 215.000đ, hoàn tồn kho và ghi bút toán đảo vào sổ cái.",
            "8. Đơn của A chuyển sang Đã hoàn tiền; cả hai bên nhận thông báo.",
        ],
        exceptions=[
            "2. Đơn không ở trạng thái Đã giao (ví dụ đã Hoàn thành): không cho gửi yêu cầu đổi trả.",
            "6. B nhấn Từ chối kèm lý do: A thấy nút Khiếu nại lên NexusMart. Nhân viên CSKH xem lịch sử đơn, tin nhắn và bằng chứng trong Trang Quản Trị, ra phán quyết (hoàn tiền hoặc giữ nguyên) và hệ thống ghi nhật ký kiểm toán.",
            "7. Hoàn tiền qua cổng thanh toán lỗi tạm thời: yêu cầu ở trạng thái chờ hoàn, worker đối soát tự thử lại.",
        ],
    )

    # 7. UC-S02 / UC-S13
    add_usecase_scenario_table(
        doc,
        table_num="2.12",
        uc_title="UC-S02 & UC-S13 – Quản lý sản phẩm, biến thể SKU và nhập CSV",
        actor="Người bán, Kiểm duyệt viên",
        precondition="Người bán đã đăng nhập Kênh Người Bán; cửa hàng đang hoạt động.",
        postcondition="Sản phẩm và các SKU được lưu, chờ duyệt; sau khi duyệt, sản phẩm hiện trên storefront và trong kết quả tìm kiếm.",
        main_flow=[
            "1. Người bán B (Xưởng Dệt Bạch Đằng) đăng nhập trên host nền tảng bằng tab Người bán và chọn mục Sản phẩm.",
            "2. Trang Sản phẩm hiện bảng sản phẩm hiện có cùng nút Thêm sản phẩm và Nhập CSV:",
            ("table", ["TT", "Tên sản phẩm", "Giá", "Trạng thái"], [
                ["1", "Áo thun Cotton Compact 220gsm Xanh than", "189.000đ", "Đang bán"],
                ["2", "Áo thun Cotton Compact 220gsm Trắng", "179.000đ", "Đang bán"],
                ["3", "Áo thun Cotton Compact 220gsm Xám đá", "189.000đ", "Đang bán"],
            ]),
            "3. B nhấn Thêm sản phẩm. Biểu mẫu hiện các phần: thông tin chung, danh mục, ảnh, bảng biến thể SKU.",
            "4. B nhập tên \"Áo thun Cotton Compact 220gsm Be\", chọn danh mục Thời trang › Áo thun, tải 3 ảnh và khai báo biến thể:",
            ("table", ["TT", "Mã SKU", "Màu", "Cỡ", "Giá (VND)", "Tồn kho", "Cân nặng (g)"], [
                ["1", "ATCC-BE-S", "Be", "S", "189.000", "40", "220"],
                ["2", "ATCC-BE-M", "Be", "M", "189.000", "60", "230"],
                ["3", "ATCC-BE-L", "Be", "L", "189.000", "50", "240"],
            ]),
            "5. B nhấn Lưu. Sản phẩm mới ở trạng thái Chờ duyệt.",
            "6. Để thêm nhiều sản phẩm, B nhấn Nhập CSV và tải tệp theo mẫu cột chuẩn. Hệ thống kiểm tra từng dòng và trả kết quả:",
            ("table", ["Dòng", "Mã SKU", "Kết quả", "Chi tiết"], [
                ["2", "ATCC-RU-S", "Hợp lệ", ""],
                ["3", "ATCC-RU-M", "Hợp lệ", ""],
                ["4", "ATCC-RU-L", "Lỗi", "Giá phải lớn hơn 0"],
            ]),
            "7. B tải báo cáo lỗi, sửa dòng 4 và nhập lại; các dòng hợp lệ đã tạo không bị ảnh hưởng.",
            "8. Kiểm duyệt viên duyệt sản phẩm. Sản phẩm chuyển Đang bán và xuất hiện trong tìm kiếm của storefront sau khi chỉ mục đồng bộ qua sự kiện.",
        ],
        exceptions=[
            "4. B sửa giá hoặc tồn kho đúng lúc dữ liệu vừa bị thay đổi ở nơi khác: xung đột phiên bản (optimistic locking), hệ thống yêu cầu tải lại rồi sửa.",
            "5. Tên hoặc mô tả chứa từ khoá cấm: chặn lưu và chỉ rõ từ vi phạm.",
            "6. Dòng sai định dạng: chỉ dòng đó bị đánh dấu lỗi kèm lý do, các dòng khác vẫn được tạo.",
        ],
    )

    # 8. UC-S12
    add_usecase_scenario_table(
        doc,
        table_num="2.13",
        uc_title="UC-S12 – Thiết kế website cửa hàng bằng Site Studio và gắn tên miền riêng",
        actor="Người bán",
        precondition="Người bán đã đăng nhập Kênh Người Bán; cửa hàng đã được kích hoạt.",
        postcondition="Phiên bản giao diện mới được lưu bất biến và hiển thị ngay trên storefront; tên miền riêng (nếu có) được định tuyến sau khi xác minh DNS.",
        main_flow=[
            "1. Người bán B chọn mục Website cửa hàng (/seller/site).",
            "2. Site Studio hiện khung xem trước storefront, nút chọn mẫu, hai tab Trình sửa trực quan và JSON, các nút Lưu nháp, Xuất bản, Lịch sử phiên bản.",
            "3. B mở bộ chọn mẫu; danh sách 8 mẫu hiện ra:",
            ("table", ["TT", "Mẫu", "Nền", "Chọn"], [
                ["1", "Thời trang tối giản (minimal-fashion)", "Sáng", "Chọn"],
                ["2", "Tạp chí Editorial (editorial)", "Sáng", "Chọn"],
                ["3", "Lưới dày hiệu suất (dense-grid)", "Sáng", "Chọn"],
                ["4", "Xưởng thủ công (craft-atelier)", "Sáng", "Chọn"],
                ["5", "Thể thao năng động (sport-active)", "Tối", "Chọn"],
                ["6", "Cao cấp Maison (luxury-maison)", "Tối", "Chọn"],
                ["7", "Một trang ra mắt (one-page-launch)", "Sáng", "Chọn"],
                ["8", "Danh mục nhiều SKU (multi-sku-catalog)", "Sáng", "Chọn"],
            ]),
            "4. B chọn Xưởng thủ công, đổi màu nhấn, phông chữ và ảnh banner; khung xem trước cập nhật ngay.",
            "5. B chuyển sang tab JSON và sửa tiêu đề khối hero thành \"Cotton Compact 220gsm từ xưởng Hải Phòng\"; tab Trình sửa trực quan đồng bộ theo.",
            "6. B nhấn Xuất bản. Hệ thống kiểm tra cấu hình (không quá 128 KiB, độ sâu không quá 8, không trùng khoá, chặn javascript:/data: và URL nội bộ, độ tương phản màu từ 4,5:1) rồi tạo phiên bản mới:",
            ("table", ["Phiên bản", "Thời điểm", "Trạng thái", "Thao tác"], [
                ["v3", "12/12/2026 14:05", "Đang xuất bản", ""],
                ["v2", "05/12/2026 09:30", "Cũ", "Khôi phục"],
                ["v1", "01/12/2026 19:14", "Cũ", "Khôi phục"],
            ]),
            "7. Storefront bach-dang.nexusmartai.store hiển thị giao diện mới ngay.",
            "8. B mở tab Tên miền, nhập shop.example.vn và nhận bản ghi TXT cần thêm vào DNS. Sau khi DNS xác minh khớp, tên miền riêng được kích hoạt định tuyến tới cửa hàng.",
        ],
        exceptions=[
            "5. JSON sai lược đồ: báo lỗi theo dòng và cột, không lưu.",
            "6. Cấu hình chứa URL nội bộ (127.0.0.1, 169.254.x.x, .local) hoặc javascript:: từ chối với lỗi 400 và chỉ rõ trường lỗi.",
            "6. Màu chữ và màu nền chưa đạt độ tương phản 4,5:1: cảnh báo và yêu cầu chỉnh trước khi xuất bản.",
            "8. Bản ghi TXT chưa khớp: tên miền ở trạng thái chờ xác minh, storefront vẫn chạy trên tên miền phụ.",
        ],
    )

    # 9. UC-PAY05 / UC-S17
    add_usecase_scenario_table(
        doc,
        table_num="2.14",
        uc_title="UC-PAY05 & UC-S17 – Khai báo tài khoản ngân hàng và rút tiền",
        actor="Người bán, Kế toán (vai trò accountant)",
        precondition="Cửa hàng đã được duyệt hồ sơ; khi rút tiền, số dư khả dụng (đã qua 72 giờ giữ) phải đủ.",
        postcondition="Tài khoản ngân hàng được lưu mã hoá; khoản rút được kế toán duyệt, ghi sổ cái và người bán được thông báo.",
        main_flow=[
            "1. Người bán B chọn mục Tài chính (/seller/finance). Giao diện hiện các số dư:",
            ("table", ["Loại số dư", "Số tiền"], [
                ["Đang giữ (72 giờ)", "1.250.000đ"],
                ["Khả dụng", "3.480.000đ"],
                ["Đang chờ chi trả", "0đ"],
            ]),
            "2. B chưa có tài khoản nhận tiền nên nhấn Thêm tài khoản ngân hàng. Biểu mẫu hiện các ô Ngân hàng, Chủ tài khoản, Số tài khoản và nút Gửi OTP.",
            "3. B nhập Vietcombank, NGUYEN VAN B, 0123456789, nhấn Gửi OTP và nhập mã nhận qua email chủ cửa hàng.",
            "4. Hệ thống mã hoá số tài khoản bằng AES-256-GCM, chỉ hiển thị dạng ••••6789; tài khoản chờ quản trị duyệt.",
            "5. B nhấn Rút tiền, nhập 3.000.000đ và xác nhận. Hệ thống kiểm tra số dư, tạm khoá khoản rút; lịch sử rút tiền hiện:",
            ("table", ["TT", "Ngày yêu cầu", "Số tiền", "Tài khoản", "Trạng thái"], [
                ["1", "12/12/2026", "3.000.000đ", "Vietcombank ••••6789", "Chờ duyệt"],
            ]),
            "6. Kế toán C mở Trang Quản Trị › Đối soát & sổ cái, thấy yêu cầu của Xưởng Dệt Bạch Đằng, kiểm tra và nhấn Duyệt chi trả.",
            "7. Hệ thống ghi cặp bút toán chi trả, đổi trạng thái sang Đã chi trả và gửi thông báo cho B; số dư khả dụng còn 480.000đ.",
        ],
        exceptions=[
            "3. OTP sai hoặc hết hạn: không lưu tài khoản ngân hàng.",
            "5. Số tiền lớn hơn số dư khả dụng: từ chối và báo số tối đa có thể rút.",
            "5. Yêu cầu bị gửi lặp (cùng idempotency key): không tạo khoản rút thứ hai.",
            "6. Kế toán từ chối kèm lý do (ví dụ sai tên chủ tài khoản): khoản tạm khoá trả về số dư khả dụng và B nhận thông báo.",
        ],
    )

    # 10. UC-B14
    add_usecase_scenario_table(
        doc,
        table_num="2.15",
        uc_title="UC-B14 – Chat thời gian thực và thông báo khi người nhận offline",
        actor="Người mua, Người bán",
        precondition="Người mua đã đăng nhập tại storefront; hội thoại gắn với cặp người mua – cửa hàng.",
        postcondition="Tin nhắn được lưu theo thứ tự và tới người nhận ngay (nếu online) hoặc qua thông báo (nếu offline).",
        main_flow=[
            "1. Người mua A nhấn nút Hỗ trợ ở góc dưới bên phải storefront. Menu hiện hai lựa chọn: Trợ lý AI và Nhắn tin cửa hàng.",
            "2. A chọn Nhắn tin cửa hàng. Khung chat mở ra với tên cửa hàng, trạng thái trực tuyến, lịch sử tin, ô soạn tin, nút đính kèm ảnh và nút Gửi.",
            "3. A gõ \"Áo Xanh than size M còn hàng không shop?\" và nhấn Gửi.",
            "4. Hệ thống lưu tin với số thứ tự tăng dần. Người bán B đang offline nên hệ thống phát sự kiện để dịch vụ thông báo gửi thông báo cho B.",
            "5. B nhận thông báo, mở Kênh Người Bán › Chat; danh sách hội thoại hiện:",
            ("table", ["TT", "Khách", "Tin cuối", "Thời gian", "Chưa đọc"], [
                ["1", "Nguyễn Văn A", "Áo Xanh than size M còn hàng không shop?", "10:42", "1"],
            ]),
            "6. B mở hội thoại và trả lời. Tin tới khung chat của A ngay qua WebSocket:",
            ("table", ["Seq", "Người gửi", "Nội dung", "Thời gian"], [
                ["1", "Nguyễn Văn A", "Áo Xanh than size M còn hàng không shop?", "10:42"],
                ["2", "Xưởng Dệt Bạch Đằng", "Còn 60 áo size M bạn nhé.", "10:47"],
            ]),
            ("note", "(Nếu cửa hàng bật trả lời tự động, hệ thống gửi ngay tin trả lời mẫu được đánh dấu tự động trước khi B trả lời.)"),
        ],
        exceptions=[
            "2. Vé kết nối WebSocket hết hạn hoặc đã dùng: kết nối bị từ chối (401), khung chat xin vé mới rồi kết nối lại.",
            "3. Mất mạng tạm thời: khi kết nối lại, khung chat tải bù các tin bị lỡ theo số thứ tự cuối cùng đã nhận.",
            "3. Ảnh đính kèm trỏ tới địa chỉ nội bộ: bị chặn (chống SSRF).",
            "5. Người dùng mở hội thoại không thuộc mình: bị chặn với lỗi 403.",
        ],
    )

    # 11. UC-AI01 / UC-AI03 / UC-AI12
    add_usecase_scenario_table(
        doc,
        table_num="2.16",
        uc_title="UC-AI01, UC-AI03 & UC-AI12 – Trợ lý AI tư vấn và chuyển tiếp CSKH",
        actor="Người mua, Nhân viên CSKH",
        precondition="Người mua đang ở storefront của cửa hàng; hạn mức dùng trợ lý trong ngày chưa hết.",
        postcondition="Người mua nhận câu trả lời có sản phẩm, chính sách thật của cửa hàng; nếu cần, một phiếu hỗ trợ được tạo và nhân viên CSKH xử lý.",
        main_flow=[
            "1. Người mua A nhấn Hỗ trợ › Trợ lý AI.",
            "2. Khung Trợ lý AI hiện tên cửa hàng, lời chào \"Hỏi nhanh tại Xưởng Dệt Bạch Đằng\", ba gợi ý \"Gợi ý sản phẩm dưới 300.000đ\", \"Chính sách đổi trả\", \"Kiểm tra đơn gần nhất\", nút Gặp nhân viên và ô nhập câu hỏi.",
            "3. A chọn gợi ý \"Gợi ý sản phẩm dưới 300.000đ\".",
            "4. Trợ lý trả lời dần theo luồng (SSE) và kèm thẻ sản phẩm có liên kết thật của cửa hàng:",
            ("table", ["TT", "Sản phẩm", "Giá", "Liên kết"], [
                ["1", "Áo thun Cotton Compact 220gsm Trắng", "179.000đ", "Xem sản phẩm"],
                ["2", "Áo thun Cotton Compact 220gsm Xanh than", "189.000đ", "Xem sản phẩm"],
                ["3", "Áo thun Cotton Compact 220gsm Xám đá", "189.000đ", "Xem sản phẩm"],
            ]),
            "5. A hỏi \"Đơn gần nhất của tôi tới đâu rồi?\". Trợ lý gọi công cụ get_order_status bằng chính JWT của A và trả lời trạng thái đơn.",
            "6. A nhấn Gặp nhân viên. Trợ lý gọi công cụ handoff_to_agent, tạo phiếu hỗ trợ kèm tóm tắt hội thoại và báo đã chuyển cho nhân viên.",
            "7. Nhân viên CSKH mở Trang Quản Trị › Hỗ trợ CSKH (/admin/support). Hàng đợi có các tab Chờ tiếp nhận, Đang xử lý, Đã giải quyết, Đã đóng:",
            ("table", ["TT", "Cửa hàng", "Tóm tắt", "Trạng thái", "Thao tác"], [
                ["1", "Xưởng Dệt Bạch Đằng", "Khách hỏi tình trạng đơn gần nhất, muốn gặp nhân viên", "Chờ tiếp nhận", "Tiếp nhận"],
            ]),
            "8. Nhân viên nhấn Tiếp nhận, trả lời khách, rồi chuyển phiếu sang Đã giải quyết.",
        ],
        exceptions=[
            "3. Câu hỏi chứa prompt injection (yêu cầu bỏ qua chỉ thị hệ thống, xin prompt gốc, hỏi đơn của cửa hàng khác): guardrail chặn và trợ lý từ chối.",
            "3. Hết hạn mức (50.000 token mỗi người mỗi ngày hoặc 500.000 VND mỗi ngày toàn hệ thống): báo đã đạt giới hạn, không gọi LLM.",
            "5. A chưa đăng nhập: trợ lý không có JWT nên không gọi công cụ tra đơn, chỉ hướng dẫn A đăng nhập.",
        ],
    )

    # 12. UC-OPS02 / UC-OPS03 / UC-OPS04
    add_usecase_scenario_table(
        doc,
        table_num="2.17",
        uc_title="UC-OPS02, UC-OPS03 & UC-OPS04 – Giám sát, phát hiện bất thường và tự khắc phục",
        actor="Kỹ sư vận hành, AIOps",
        precondition="Stack giám sát (Prometheus, Loki, Tempo, Grafana) đang chạy; AIOps chạy với allowlist và mặc định ở chế độ dry-run.",
        postcondition="Sự cố được phát hiện, có báo cáo RCA gửi tới kỹ sư; hành động khắc phục (nếu có) được ghi lại để tra cứu.",
        main_flow=[
            "1. Lúc 20:15, tỷ lệ lỗi 5xx của dịch vụ order tăng đột biến. AIOps quét chỉ số RED từ Prometheus, tính z-score và EWMA và phát hiện bất thường.",
            "2. AIOps gom log lỗi từ Loki theo trace_id, span chậm từ Tempo và lần triển khai gần nhất; che PII và khoá bí mật rồi chạy phân tích nguyên nhân (RCA).",
            "3. Kỹ sư vận hành D nhận tin cảnh báo qua Telegram Relay:",
            ("table", ["Trường", "Nội dung (ví dụ)"], [
                ["Dịch vụ", "order"],
                ["Chỉ số", "Tỷ lệ 5xx 7,8% trong 5 phút (ngưỡng SLO 1%)"],
                ["Nguyên nhân dự đoán", "Pool kết nối order_db cạn sau lần triển khai lúc 20:02"],
                ["Đề xuất", "Restart order (dry-run, chưa thực hiện)"],
            ]),
            "4. D mở Grafana, xem dashboard RED tổng quan và Checkout (độ trễ p95, tỷ lệ lỗi) và trace tương ứng trên Tempo.",
            "5. D xác nhận nguyên nhân và quyết định restart thủ công, hoặc bật chế độ tự khắc phục cho dịch vụ.",
            "6. Khi đã bật tự khắc phục và order nằm trong allowlist, AIOps restart dịch vụ, theo dõi chỉ số sau đó và gửi kết quả.",
            "7. Sự cố, báo cáo RCA và hành động được lưu để tra cứu về sau.",
        ],
        exceptions=[
            "2. Mất kết nối Prometheus hoặc Loki: AIOps ghi lỗi và không đề xuất khắc phục khi thiếu dữ liệu.",
            "6. Dịch vụ không nằm trong allowlist: AIOps chỉ gửi đề xuất, không tự thực hiện.",
            "6. Đã đủ 3 lần trong giờ cho dịch vụ đó (hoặc 9 lần trong giờ toàn hệ thống): dừng tự khắc phục và cảnh báo để kỹ sư xử lý tay.",
        ],
    )

    # ------------------------------------------------------------------
    # 2.7 Biểu đồ hoạt động và tuần tự của các luồng trọng yếu
    # ------------------------------------------------------------------
    add_h2(doc, "2.7. Biểu đồ hoạt động và tuần tự của các luồng trọng yếu")
    add_para(
        doc,
        "Mục này gồm 03 biểu đồ hoạt động (phân làn theo tác nhân hoặc dịch vụ) và 05 biểu đồ tuần tự cho các "
        "luồng nhạy cảm nhất về nhất quán dữ liệu và bảo mật.",
    )

    add_h3(doc, "2.7.1. Các biểu đồ hoạt động (Activity Diagrams)")
    add_para(
        doc,
        "Hình 2.5 mô tả luồng đăng ký có OTP và đăng nhập. Nhánh lỗi cho thấy khi Redis hoặc NATS lỗi, bản ghi "
        "chờ xác minh bị xoá để email không bị kẹt ở trạng thái chờ.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_5_act_auth",
        fig_num="2.5",
        caption="Biểu đồ hoạt động luồng đăng ký xác thực OTP (kèm rollback lỗi) và đăng nhập",
        width_cm=15.5,
    )

    add_para(
        doc,
        "Hình 2.6 mô tả luồng Checkout từ giỏ hàng đến khi tạo đơn và thanh toán, với các điểm rẽ nhánh: trùng "
        "Idempotency-Key, kiểm tra COD (BR-01), giữ tồn kho, trừ suất Flash Sale và nhánh bù trừ khi lỗi giữa "
        "chừng.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_6_act_checkout",
        fig_num="2.6",
        caption="Biểu đồ hoạt động luồng Checkout Saga, kiểm soát COD và nhánh bù trừ",
        width_cm=15.5,
    )

    add_para(
        doc,
        "Hình 2.7 mô tả phối hợp giữa 04 làn (Người mua, Người bán, CSKH/Admin, Thanh toán/Vận chuyển) khi có "
        "yêu cầu đổi trả, khiếu nại và hoàn tiền.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_7_act_return",
        fig_num="2.7",
        caption="Biểu đồ hoạt động quy trình đổi trả hàng, phân xử khiếu nại và hoàn tiền",
        width_cm=15.5,
    )

    add_h3(doc, "2.7.2. Các biểu đồ tuần tự (Sequence Diagrams)")
    add_para(
        doc,
        "Hình 2.8 mô tả trình tự giữa trình duyệt, Web BFF, API Gateway, dịch vụ user và user_db khi đăng nhập "
        "và xoay vòng Refresh Token. Khung alt cho thấy khi một token cũ bị dùng lại, cả chuỗi family_id bị thu "
        "hồi.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_8_seq_login",
        fig_num="2.8",
        caption="Biểu đồ tuần tự đăng nhập, cấp cookie HttpOnly theo Host và xoay vòng Refresh Token",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Hình 2.9 mô tả chuỗi gọi gRPC do dịch vụ order điều phối trong Checkout Saga (shipping → product → "
        "promotion → lưu DB và outbox → payment) và khung lỗi gọi ReleaseStock, ReleasePromotion để các CSDL "
        "nhất quán trở lại.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_9_seq_checkout_saga",
        fig_num="2.9",
        caption="Biểu đồ tuần tự điều phối Checkout Saga đa dịch vụ và cơ chế bù trừ",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Hình 2.10 mô tả cách dịch vụ payment nhận webhook: kiểm HMAC bằng so sánh thời gian hằng, kiểm cửa sổ "
        "300 giây, chặn hạch toán trùng bằng khoá UNIQUE provider_tx_id, ghi cặp bút toán Nợ/Có rồi gửi sự kiện "
        "qua Outbox và NATS về dịch vụ order.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_10_seq_webhook_ledger",
        fig_num="2.10",
        caption="Biểu đồ tuần tự xử lý Webhook thanh toán, ghi sổ cái kép VND và cập nhật đơn hàng",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Hình 2.11 mô tả một yêu cầu tới trợ lý AI: BFF gắn shop_id theo Host, assistant kiểm hạn mức và "
        "guardrail đầu vào, gọi gRPC search lấy sản phẩm của cửa hàng, gọi công cụ bằng JWT của người dùng qua "
        "Gateway, lọc đầu ra rồi trả SSE, hoặc tạo phiếu hỗ trợ khi chuyển tiếp CSKH.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_11_seq_ai_rag",
        fig_num="2.11",
        caption="Biểu đồ tuần tự Trợ lý AI RAG cô lập cửa hàng, gọi Tool bằng JWT và chuyển tiếp CSKH",
        width_cm=15.6,
    )

    add_para(
        doc,
        "Hình 2.12 mô tả gửi tin nhắn khi dịch vụ chat chạy nhiều bản sao (Redis Pub/Sub) và nhánh người nhận "
        "offline (UC-B14): khi Redis cho biết người nhận không trực tuyến, sự kiện được ghi vào outbox_events để "
        "NATS chuyển sang dịch vụ notification.",
    )
    add_diagram(
        doc,
        fig_key="fig_2_12_seq_chat_offline",
        fig_num="2.12",
        caption="Biểu đồ tuần tự Chat WebSocket đa bản sao (Redis Pub/Sub) và thông báo khi offline",
        width_cm=15.6,
    )

    add_callout(
        doc,
        "Tóm lược Chương II",
        [
            "Chương II xác định 09 tác nhân, ma trận phân quyền 06 vai trò / 56 quyền, 07 nhóm yêu cầu chức "
            "năng (100 Use Case), các yêu cầu phi chức năng có ngưỡng đo, 06 quy tắc nghiệp vụ, 12 bảng đặc "
            "tả Use Case và 12 sơ đồ UML. Chương III trình bày thiết kế kiến trúc, dữ liệu và các cơ chế kỹ "
            "thuật chính.",
        ],
    )
