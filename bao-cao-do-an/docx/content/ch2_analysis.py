"""
CHƯƠNG II. PHÂN TÍCH HỆ THỐNG (đúng khung templates.md & style Demo quyển đồ án):
2.1. Các tác nhân và quyền sử dụng
2.2. Quy trình nghiệp vụ chính
2.3. Yêu cầu chức năng
2.4. Yêu cầu phi chức năng và quy tắc nghiệp vụ chính
2.5. Biểu đồ Use Case tổng quát (Hình 2.1)
2.6. Các Use Case chính theo vai trò (Hình 2.2–2.4 & 12 bảng đặc tả)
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
    add_chapter_heading(doc, "CHƯƠNG 2. PHÂN TÍCH HỆ THỐNG", page_break=True)

    # ------------------------------------------------------------------
    # 2.1 Các tác nhân và quyền sử dụng
    # ------------------------------------------------------------------
    add_h2(doc, "2.1. Các tác nhân và quyền sử dụng")
    add_para(
        doc,
        "NexusMart có bốn nhóm người dùng và bốn nhóm hệ thống bên ngoài (Bảng 2.1), làm cơ sở cho phân quyền "
        "RBAC và kiểm tra quyền theo đối tượng (chống BOLA/IDOR) tại API Gateway và từng dịch vụ.",
    )

    add_styled_table(
        doc,
        headers=["STT", "Tác nhân", "Loại", "Vai trò và phạm vi tương tác chính"],
        rows=[
            ["1", "Khách vãng lai", "Người dùng", "Truy cập website cửa hàng (storefront) theo Host, tìm kiếm, xem sản phẩm/phân loại, đánh giá, hỏi Trợ lý AI công khai, đăng ký."],
            ["2", "Người mua", "Người dùng", "Giỏ hàng theo cửa hàng, Flash Sale, mã giảm giá cửa hàng, đặt hàng, thanh toán, đổi địa chỉ, trả hàng/hoàn tiền, đánh giá, Tin nhắn, Trợ lý AI, quản lý phiên."],
            ["3", "Người bán", "Người dùng", "Cửa hàng đã qua KYC: sản phẩm/SKU, nhập CSV, xử lý đơn/in vận đơn, Thiết kế website (8 mẫu, tên miền riêng), cài đặt Trợ lý AI, khuyến mãi, Tin nhắn, số dư có thể rút và rút tiền."],
            ["4", "Quản trị viên\n(6 vai trò)", "Người dùng", "super_admin, admin, moderator, cskh, accountant, ops (56 quyền): duyệt cửa hàng/sản phẩm, khiếu nại và phiếu hỗ trợ (thông báo theo quyền), phí, thanh toán, vận chuyển, đối soát, chi trả, Nhật ký hoạt động."],
            ["5", "Kỹ sư vận hành\n(Ops / SRE)", "Người dùng", "Xem 5 bảng điều khiển Grafana (RED/SLO), nhận cảnh báo Telegram và RCA từ AIOps khi chạy cục bộ (make obs-up, mặc định dry-run); kiểm 14 Helm chart trên kind; sao lưu/khôi phục."],
            ["6", "Cổng thanh toán\n(VietQR / ZaloPay)", "Hệ thống ngoài", "Tạo mã QR/giao dịch và gửi webhook ký HMAC về payment. Hiện chạy mock trên cả cục bộ và prod; chi hộ ngân hàng chạy mô phỏng."],
            ["7", "Đơn vị vận chuyển\n(GHN / GHTK)", "Hệ thống ngoài", "Tính phí vận chuyển, tạo vận đơn, gửi webhook hành trình về shipping. Hiện chạy adapter mock (Chuyển phát Nexus)."],
            ["8", "Nhà cung cấp AI\n(LLM / Embedding)", "Hệ thống ngoài", "Sinh tư vấn, mô tả, tóm tắt đánh giá, gợi ý Tin nhắn, Báo cáo AI, RCA và vector 1.536 chiều. Prod dùng LLM Claude (gọi qua API của nhà cung cấp bên thứ ba, có mô hình dự phòng); cục bộ/eval dùng LLM mock; embedding chạy mock."],
            ["9", "Email & Cảnh báo\n(Resend / Mailpit / Telegram)", "Hệ thống ngoài", "Gửi email OTP, bảo mật và đơn hàng (prod gửi thật qua SMTP Resend; cục bộ dùng Mailpit); Alertmanager và AIOps gửi cảnh báo qua Telegram relay cục bộ."],
        ],
        col_widths=[1.2, 3.2, 2.1, 9.5],
        table_num="2.1",
        caption="Tác nhân người dùng và hệ thống bên ngoài của NexusMart",
        font_size=10.5,
        align_cols=["C", "L", "C", "L"],
    )

    add_para(
        doc,
        "Phân hệ Quản trị dùng chung tệp pkg/common/auth/capabilities.json (06 vai trò, 56 quyền) ở BFF, API "
        "Gateway và dịch vụ gRPC (Go/Rust). Bảng 2.2 gom 56 quyền thành 12 nhóm; chỉ super_admin được đổi vai "
        "trò và tạo nhân viên.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm quyền (capability)", "Super\nAdmin", "Admin", "Moderator", "CSKH", "Accountant", "Ops"],
        rows=[
            ["Người dùng, nhân viên (users.*, staff.create)", "Đầy đủ", "Xem, khóa", "Xem", "Xem, khóa", "Xem", "Xem, khóa"],
            ["KYC, tạm khóa cửa hàng (shops.read/review/suspend.*/unsuspend/approvals.read)", "Đầy đủ", "Đầy đủ", "Duyệt, đề nghị khóa, xem chờ", "Xem", "Xem", "Đầy đủ"],
            ["Tài khoản ngân hàng cửa hàng (shops.bank.*)", "Đầy đủ", "Đầy đủ", "–", "–", "Đầy đủ", "Xem"],
            ["Danh mục, hoa hồng (categories.*, fees.category.*)", "Đầy đủ", "Đầy đủ", "Xem, sửa danh mục", "–", "Xem danh mục, sửa phí", "Sửa danh mục, xem phí"],
            ["Sản phẩm, từ khóa cấm (products.*, banned_keywords.*)", "Đầy đủ", "Đầy đủ", "Đầy đủ", "Xem sản phẩm", "–", "Xem"],
            ["Mã giảm giá, Flash Sale, xu (vouchers.*, flash_sales.*, coins.credit)", "Đầy đủ", "Đầy đủ", "Xem, duyệt Flash Sale", "Xem mã giảm giá", "Xem mã, cộng xu", "Mã giảm giá, Flash Sale"],
            ["Đơn, trả hàng, hoàn tiền (orders.*, returns.*, refunds.*)", "Đầy đủ", "Đầy đủ", "–", "Xem, trả hàng, tạo hoàn", "Xem, tạo, duyệt, tất toán", "Xem, trả hàng, đơn rà soát"],
            ["Tài chính (fees.payment.*, ledger.read, reconciliation.write, escrow.release, payouts.*, reports.read)", "Đầy đủ", "Đầy đủ", "–", "–", "Đầy đủ", "Xem"],
            ["Thanh toán, vận chuyển, lập lại chỉ mục (payment_methods.*, carriers.*, search.reindex)", "Đầy đủ", "Đầy đủ", "–", "–", "Thanh toán", "Đầy đủ"],
            ["Website cửa hàng (sites.*)", "Đầy đủ", "Đầy đủ", "Xem, tạm khóa", "Xem", "–", "Đầy đủ"],
            ["Phiếu hỗ trợ, chính sách AI (support_tickets.*, assistant_policies.*)", "Đầy đủ", "Đầy đủ", "Chính sách AI", "Phiếu, xem chính sách", "–", "Xem phiếu, sửa chính sách"],
            ["Nhật ký hoạt động, hàng chờ duyệt (audit_logs.read, approvals.read)", "Xem", "Xem", "Xem", "Xem", "Xem", "Xem"],
        ],
        col_widths=[4.8, 1.5, 1.5, 2.2, 1.8, 2.2, 2.0],
        table_num="2.2",
        caption="Ma trận phân quyền của 06 vai trò quản trị theo nhóm quyền (nguồn: capabilities.json)",
        font_size=9.5,
        align_cols=["L", "C", "C", "C", "C", "C", "C"],
    )

    # ------------------------------------------------------------------
    # 2.2 Quy trình nghiệp vụ chính
    # ------------------------------------------------------------------
    add_h2(doc, "2.2. Quy trình nghiệp vụ chính")
    add_para(
        doc,
        "Hệ thống tổ chức theo 05 quy trình nghiệp vụ chính; các dịch vụ chỉ trao đổi qua gRPC hoặc sự kiện NATS:",
    )
    add_bullet(
        doc,
        "Người bán gửi hồ sơ KYC và địa chỉ lấy hàng (34 tỉnh, 2 cấp). Sau khi quản trị duyệt, người bán thiết "
        "kế website từ 8 mẫu (chọn khối trên xem trước, kéo thả, hoàn tác 50 bước, mã JSON), gắn tên miền và "
        "xuất bản thành phiên bản bất biến trong site_versions.",
        bold_prefix="1. Mở cửa hàng, duyệt KYC và xuất bản website: ",
    )
    add_bullet(
        doc,
        "Người mua tìm kiếm lai, thêm SKU vào giỏ và đặt hàng. Checkout Saga kiểm Idempotency-Key, tính phí "
        "vận chuyển, kiểm rủi ro COD (chặn COD với Flash Sale), giữ tồn kho (optimistic locking), giữ suất "
        "khuyến mãi, lưu checkout_groups/orders và tạo thanh toán (COD, VietQR, Ví ZaloPay); lỗi sẽ bù trừ.",
        bold_prefix="2. Mua sắm và Checkout Saga: ",
    )
    add_bullet(
        doc,
        "Đơn đi qua PENDING → CONFIRMED → PREPARING → SHIPPING → DELIVERED → COMPLETED (và CANCELLED, "
        "RETURN_REQUESTED, RETURNED). Trước khi giao được đổi địa chỉ kèm thu/hoàn phụ phí. Sau khi giao "
        "(<= 7 ngày), khách được yêu cầu trả hàng/hoàn tiền hoặc đổi phân loại (chặn giá cao hơn); nhận lại "
        "hàng thì cộng tồn ngay và hoàn tiền theo từng giao dịch thanh toán; khiếu nại leo thang báo cho quản "
        "trị có quyền returns.resolve.",
        bold_prefix="3. Thực hiện đơn, giao vận và trả hàng/hoàn tiền: ",
    )
    add_bullet(
        doc,
        "Webhook thanh toán xác minh xong ghi vào sổ cái ghi kép VND (tổng Nợ = tổng Có). Đơn COMPLETED giữ "
        "tiền mặc định 72 giờ (ký quỹ) rồi sang số dư khả dụng; người bán rút trong phạm vi số dư có thể rút "
        "(trừ công nợ phí trả hàng) về tài khoản ngân hàng đã xác thực OTP (AES-256-GCM).",
        bold_prefix="4. Thanh toán, ký quỹ 72 giờ và chi trả: ",
    )
    add_bullet(
        doc,
        "Khách nhắn tin qua WebSocket (offline phát chat.message_created qua Outbox) hoặc hỏi Trợ lý AI đã "
        "được cửa hàng cấu hình riêng (giọng, tối đa 30 câu hỏi thường gặp, chủ đề chuyển nhân viên), gọi công "
        "cụ bằng JWT người dùng; khi chuyển tiếp thì tạo phiếu ở /admin/support và báo nhân viên có quyền "
        "support_tickets.write.",
        bold_prefix="5. Tin nhắn, Trợ lý AI và chuyển tiếp CSKH: ",
    )

    # ------------------------------------------------------------------
    # 2.3 Yêu cầu chức năng
    # ------------------------------------------------------------------
    add_h2(doc, "2.3. Yêu cầu chức năng")
    add_para(
        doc,
        "100 Use Case đặc tả (65 Đủ, 27 Một phần, 8 Chưa cài đều mức Thấp theo đặc tả) được gom thành 07 nhóm "
        "FR ở Bảng 2.3; danh sách chi tiết nằm ở Phụ lục A.",
    )

    add_styled_table(
        doc,
        headers=["Mã", "Phân hệ chức năng", "Tóm tắt yêu cầu chức năng trọng yếu", "Mã UC tương ứng"],
        rows=[
            [
                "FR-01",
                "Định danh, Phiên & Hồ sơ",
                "Đăng ký OTP email (xóa bản ghi tạm khi lỗi); đăng nhập JWT Ed25519 15 phút + refresh xoay vòng 7 ngày (giữ hạn trần khi chuyển đăng nhập); Google OAuth (tắt trên prod); quên mật khẩu, hồ sơ, đổi email và số điện thoại qua OTP, thu hồi phiên; thông báo trong ứng dụng, email, Web Push.",
                "UC-B01, B02, B11, B19, B23 (chưa cài: B27)",
            ],
            [
                "FR-02",
                "Tìm kiếm & Website cửa hàng",
                "Trang chủ, bộ sưu tập, trang nội dung theo Host (bỏ sàn chung); tìm kiếm tiếng Việt Meilisearch + pgvector (RRF, dự phòng sang Product); lọc, gợi ý, lịch sử tìm kiếm; chi tiết sản phẩm, phân loại, đánh giá ảnh, lưu mã giảm giá, yêu thích cục bộ.",
                "UC-B03, B04, B10, B12, B13, B20..B22 (chưa cài: B24)",
            ],
            [
                "FR-03",
                "Giỏ hàng, Khuyến mãi & Đơn hàng",
                "Giỏ Redis theo cửa hàng; Flash Sale giới hạn lượt, chặn COD; mã giảm giá cửa hàng trên web (mã nền tảng/xu chỉ ở backend MARKETPLACE, chưa có giao diện xu); đặt hàng COD, VietQR, Ví ZaloPay (không VNPay/MoMo); tra cứu đơn, đổi địa chỉ kèm phụ phí, thanh toán lại, hủy, trả hàng/đổi phân loại (chặn giá cao hơn), khiếu nại.",
                "UC-B05..B09, B15..B18, B25, B26",
            ],
            [
                "FR-04",
                "Kênh Người Bán, Thiết kế web & AI cửa hàng",
                "KYC; sản phẩm/SKU, nhập CSV 2 bước; xử lý đơn, in vận đơn, trả hàng; Thiết kế website 8 mẫu (mở thẳng Tùy chỉnh, chọn khối trên xem trước, kéo thả, hoàn tác 50 bước, mã JSON, tên miền riêng); cài đặt Trợ lý AI cửa hàng (bật/tắt, tên, lời chào, giọng, <= 30 câu hỏi thường gặp, chủ đề chuyển nhân viên, hỏi thử, lịch sử 30 ngày); khuyến mãi, khách hàng; tài khoản ngân hàng (OTP, AES-256-GCM), số dư có thể rút trừ nợ phí và rút tiền.",
                "UC-S01..S13, S15, S17, S18 (chưa cài: S14, S16)",
            ],
            [
                "FR-05",
                "Quản trị, Kiểm duyệt & Nhật ký",
                "6 vai trò/56 quyền; duyệt cửa hàng và sản phẩm; danh mục, hoa hồng, từ khóa cấm (đánh giá mới lọc từ cấm và ghi sự cố, chưa có bảng điểm phạt tự khóa); tạm khóa 2 người; phân xử khiếu nại và phiếu hỗ trợ kèm thông báo theo quyền; Flash Sale, thanh toán, vận chuyển, lập lại chỉ mục; đối soát, chặn duyệt rút khi nợ phí; Nhật ký hoạt động chỉ ghi thêm.",
                "UC-A01..A07, A09..A15 (chưa cài: A08, A16)",
            ],
            [
                "FR-06",
                "Thanh toán Rust & Vận chuyển",
                "COD, VietQR, Ví ZaloPay (hiện chạy mock); webhook HMAC-SHA256, chống phát lại 300s, idempotent; sổ cái kép int64 VND; hoàn tiền theo từng giao dịch gồm phụ phí đổi địa chỉ và phê duyệt 2 người theo tổng thao tác; ký quỹ 72 giờ, đối soát, chi trả trừ nợ phí; sổ địa chỉ 34 tỉnh/3.321 phường (ánh xạ 63 tỉnh), GHN/GHTK/Mock có circuit breaker, vận đơn đi/hoàn.",
                "UC-PAY01..07, SHIP01..08 (chưa cài: PAY08)",
            ],
            [
                "FR-07",
                "Tin nhắn, Trợ lý AI & AIOps",
                "Tin nhắn WS đa bản sao (Redis Pub/Sub, chống SSRF, offline outbox); Trợ lý AI SSE/RAG theo cửa hàng, 7 công cụ JWT người dùng (add_to_cart chỉ trả thẻ xác nhận, get_seller_report chỉ bật trên đúng website cửa hàng), Báo cáo AI, tóm tắt đánh giá, sinh mô tả, gợi ý trả lời, chuyển tiếp CSKH, lọc ký tự ẩn và hạn mức; stack giám sát (5 dashboard) + AIOps (dry-run) chạy cục bộ (make obs-up), 14 Helm chart kiểm trên kind, sao lưu/khôi phục.",
                "UC-B14, AI01..07, AI09..14, OPS01..09 (chưa cài: AI08)",
            ],
        ],
        col_widths=[1.3, 2.9, 8.9, 2.9],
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
        "Bảng 2.4 nêu ngưỡng mục tiêu nghiệm thu của các yêu cầu phi chức năng (kết quả đo thực tế đối chiếu "
        "ở Chương 4); Bảng 2.5 tóm tắt 06 quy tắc nghiệp vụ được ràng buộc trong mã nguồn và CSDL.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm NFR", "Chỉ tiêu yêu cầu", "Ngưỡng mục tiêu / Tiêu chí nghiệm thu"],
        rows=[
            ["Hiệu năng", "Tìm kiếm tiếng Việt (20.000 sản phẩm)", "Mục tiêu: p95 < 200 ms qua Gateway; đồng bộ Outbox→Search < 5 giây."],
            ["Hiệu năng", "Đọc API & Đặt hàng (200 VU)", "Mục tiêu: đọc p95 < 300 ms; đặt hàng p95 < 1.000 ms; 0 lỗi 5xx (cần đa bản sao có HPA khi tải không giới hạn tần suất)."],
            ["Hiệu năng", "Trợ lý AI (TTFT) & Chat WS", "Mục tiêu: TTFT < 2 giây; Chat giữ 1.000 kết nối WS đồng thời trên 1 bản sao."],
            ["Toàn vẹn", "Tồn kho & Tiền nguyên VND", "Mục tiêu: Flash Sale oversell = 0 (1.000 yêu cầu / 100 suất); tiền BIGINT/int64 VND (cấm số thực); sổ cái SUM(debit) = SUM(credit)."],
            ["Tin cậy", "Bất đồng bộ & Phục hồi DB", "Outbox cùng giao dịch, consumer idempotent theo event_id, NEXUSMART_DLQ; diễn tập khôi phục khớp đủ số bảng và bản ghi."],
            ["Bảo mật", "Xác thực, Mã hóa & Cô lập", "Argon2id; access JWT Ed25519 15 phút, refresh xoay vòng 7 ngày; token service Ed25519 riêng (1 phút); AES-256-GCM; chống BOLA/XSS/CSRF/SSRF; 14/14 container chạy UID 10001."],
            ["An toàn AI", "Cô lập, Quyền công cụ & Lọc", "RAG lọc shop_id; 7 công cụ chạy bằng JWT người dùng, add_to_cart chỉ trả thẻ xác nhận; chuẩn hóa ký tự ẩn, chặn prompt injection (51/51 ở chế độ mock)."],
            ["Giám sát &\nAIOps", "3 trụ cột & Phát hiện sự cố", "Metric RED, log JSON có trace_id (che PII/secret), trace Tempo; mục tiêu AIOps phát hiện < 120 giây, RCA >= 80% (>= 4/5 kịch bản), mặc định dry-run; chạy cục bộ qua make obs-up."],
            ["Mở rộng &\nTiếp cận", "Helm/K8s & Tương phản WCAG", "14 Helm chart đạt helm lint/kubeconform, có HPA (bật cho gateway, order, search ở production) và rolling update (kiểm trên kind, chưa chạy prod); tương phản WCAG AA >= 4,5:1."],
        ],
        col_widths=[2.2, 4.0, 9.8],
        table_num="2.4",
        caption="Yêu cầu phi chức năng (NFR) và tiêu chí nghiệm thu",
        font_size=10.0,
        align_cols=["L", "L", "L"],
    )

    add_styled_table(
        doc,
        headers=["Mã", "Quy tắc nghiệp vụ", "Ràng buộc thực thi trong mã nguồn và CSDL"],
        rows=[
            [
                "BR-01",
                "Kiểm soát rủi ro COD",
                "Chặn COD khi cod_rejected_count >= 3, số điện thoại chưa xác thực, đơn > 5.000.000₫, từ 3 đơn có tỷ lệ từ chối > 30% (3.000 bps), địa chỉ không hỗ trợ COD hoặc đơn có Flash Sale (biến ORDER_COD_*).",
            ],
            [
                "BR-02",
                "Thứ tự giảm giá",
                "(1) Flash Sale hoặc giảm giá cửa hàng (Flash Sale ưu tiên, không cộng dồn cùng dòng) → (2) mã giảm giá cửa hàng → (3) mã giảm giá nền tảng → (4) miễn phí vận chuyển cửa hàng rồi nền tảng → (5) xu (1 xu = 1₫ theo số dư và tiền còn lại). Tổng phải trả >= 0. Website cửa hàng (STOREFRONT) chỉ áp tầng cửa hàng; tầng nền tảng và xu chỉ ở backend MARKETPLACE.",
            ],
            [
                "BR-03",
                "Tiền VND, sổ cái kép, ký quỹ 72h & rút tiền",
                "Số nguyên int64 VND (*_vnd), sổ cái kép SUM(debit) = SUM(credit). Đơn COMPLETED giữ tiền mặc định 72 giờ (PAYMENT_SELLER_HOLD_HOURS) sau trừ hoa hồng (category_fee_schedules). Hoàn tiền tách theo từng giao dịch gồm phụ phí đổi địa chỉ (refund_legs_json). Rút tiền giới hạn theo withdrawable_vnd = seller_available − seller_fee_receivable, chặn duyệt khi nợ phí (409 PAYOUT_BLOCKED_BY_FEE_DEBT), có idempotency_key, chỉ về tài khoản ngân hàng đã xác thực OTP (đổi tài khoản khóa rút 24 giờ).",
            ],
            [
                "BR-04",
                "Địa chỉ 34 tỉnh 2 cấp",
                "Danh mục 34 tỉnh/thành phố và 3.321 phường/xã/đặc khu (NQ 202/2025/QH15, QĐ 19/2025/QĐ-TTg); quy đổi từ 63 tỉnh cũ qua legacy_address_mappings; tắt COD cho Đặc khu Hoàng Sa và Trường Sa.",
            ],
            [
                "BR-05",
                "Phê duyệt 02 người",
                "Ràng buộc maker != checker cho: (1) tạm khóa cửa hàng (shop_suspension_approvals) và (2) hoàn tiền lớn >= 5.000.000₫ (PAYMENT_LARGE_REFUND_APPROVAL_VND) tính trên tổng thao tác (operation_total_vnd) và tổng hoàn thủ công 24 giờ gộp cả phụ phí đổi địa chỉ. Ghi audit_logs chỉ ghi thêm.",
            ],
            [
                "BR-06",
                "Hạn mức & An toàn AI",
                "Đếm nguyên tử trên Redis: 50.000 token/người/ngày, 50.000₫/cửa hàng/ngày (429 SHOP_BUDGET_EXCEEDED chỉ tạm ngừng AI của cửa hàng đó), 500.000₫/ngày toàn hệ thống; vi phạm guardrail 5 lần/15 phút khóa tạm. Không có công cụ thanh toán, hủy đơn hay viết SQL; add_to_cart chỉ trả thẻ xác nhận; get_seller_report chỉ bật trên đúng website cửa hàng; khóa chuyển tiếp sau handoff.",
            ],
        ],
        col_widths=[1.4, 3.2, 11.4],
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
        "Hình 2.1 tổng hợp các nhóm Use Case đã cài đặt cùng quan hệ với các nhóm tác nhân (8 Use Case mức "
        "Thấp chưa cài đặt theo đặc tả không đưa vào biểu đồ).",
    )
    add_diagram(
        doc,
        fig_key="fig_2_1_uc_overview",
        fig_num="2.1",
        caption="Biểu đồ Use Case tổng quát toàn hệ thống NexusMart",
        width_cm=14.6,
    )

    # ------------------------------------------------------------------
    # 2.6 Các Use Case chính theo vai trò
    # ------------------------------------------------------------------
    add_h2(doc, "2.6. Các Use Case chính theo vai trò")
    add_para(
        doc,
        "Hình 2.2–2.4 chi tiết hóa Use Case theo 03 vai trò (dấu * chỉ mức Một phần; không vẽ 8 UC chưa cài). "
        "Bảng 2.6–2.17 đặc tả 12 nhóm Use Case cốt lõi, nêu rõ giới hạn với các UC ở mức Một phần.",
    )

    add_h3(doc, "2.6.1. Biểu đồ Use Case phân hệ Người mua, Người bán và Quản trị")
    add_diagram(
        doc,
        fig_key="fig_2_2_uc_buyer",
        fig_num="2.2",
        caption="Biểu đồ Use Case chi tiết phân hệ Người mua trên Website cửa hàng độc lập",
        width_cm=14.2,
    )
    add_diagram(
        doc,
        fig_key="fig_2_3_uc_seller",
        fig_num="2.3",
        caption="Biểu đồ Use Case chi tiết phân hệ Người bán (Kênh Người Bán & Thiết kế website)",
        width_cm=14.2,
    )
    add_diagram(
        doc,
        fig_key="fig_2_4_uc_admin",
        fig_num="2.4",
        caption="Biểu đồ Use Case chi tiết phân hệ Quản trị nền tảng (06 vai trò nội bộ)",
        width_cm=14.2,
    )

    add_h3(doc, "2.6.2. Kịch bản chi tiết 12 Use Case cốt lõi")

    # 1. UC-B01
    add_usecase_scenario_table(
        doc,
        table_num="2.6",
        uc_title="UC-B01 – Đăng ký tài khoản và xác thực OTP",
        actor="Khách vãng lai",
        precondition="Đang ở website cửa hàng; email và số điện thoại chưa thuộc tài khoản đang hoạt động.",
        postcondition="Tài khoản kích hoạt (ACTIVE), người dùng được đăng nhập và quay về cửa hàng.",
        main_flow=[
            "1. Khách A chọn Đăng nhập → Đăng ký; nhập Họ tên (Nguyễn Văn A), Email (a.nguyen@example.com), Số điện thoại tùy chọn (0912345678), Mật khẩu (>= 8 ký tự) rồi chọn Đăng ký.",
            "2. Dịch vụ user băm Argon2id, tạo bản ghi PENDING_VERIFICATION, lưu OTP 6 số vào Redis (hiệu lực 10 phút) và phát sự kiện user.registered qua NATS để gửi email OTP.",
            "3. Màn hình OTP hiện ô nhập 6 số, thời gian còn lại và nút Gửi lại mã (tối đa 3 lần/15 phút).",
            "4. A nhập mã OTP 482913 và chọn Xác nhận. Hệ thống xác thực nguyên tử bằng Lua trên Redis, kích hoạt ACTIVE, tự đăng nhập cho A và chuyển về trang chủ cửa hàng (hoặc mở trang Đăng nhập nếu thiếu mật khẩu trong phiên).",
        ],
        exceptions=[
            "1. Mật khẩu dưới 8 ký tự hoặc sai định dạng email/số điện thoại: báo lỗi ngay (HTTP 400).",
            "2. Email hoặc số điện thoại đã tồn tại: trả HTTP 409 kèm gợi ý đăng nhập.",
            "2. Lưu OTP Redis hoặc phát user.registered lỗi: xóa bản ghi PENDING_VERIFICATION và OTP, trả HTTP 503 để đăng ký lại không bị kẹt email.",
            "4. Sai OTP 5 lần hoặc quá 10 phút: hủy mã, trả HTTP 400 chung để tránh dò tài khoản.",
        ],
    )

    # 2. UC-B02 / UC-B19
    add_usecase_scenario_table(
        doc,
        table_num="2.7",
        uc_title="UC-B02 & UC-B19 – Đăng nhập, quản lý phiên thiết bị và đổi email",
        actor="Người mua",
        precondition="Tài khoản ở trạng thái ACTIVE, không bị khóa.",
        postcondition="Đăng nhập thành công; phiên thiết bị khác bị thu hồi; email được đổi qua OTP.",
        main_flow=[
            "1. Người mua A mở bachdang-cotton.nexusmartai.store/login (hiển thị Email, Mật khẩu, Đăng nhập; 2 tab Khách hàng/Người bán chỉ có trên host nền tảng; Google OAuth đang tắt trên prod), nhập thông tin và chọn Đăng nhập.",
            "2. Gateway kiểm giới hạn 30 yêu cầu/phút/IP; dịch vụ user xác thực Argon2id, cấp Access JWT Ed25519 (15 phút) và Refresh Token (7 ngày, theo family_id); BFF đặt cookie HttpOnly theo host (__Host-nm_at/rt trên HTTPS) và mở /account (5 tab: Hồ sơ, Thông báo, Sổ địa chỉ, Mã giảm giá, Yêu thích).",
            "3. Trong mục quản lý phiên, A xem danh sách thiết bị (ví dụ: Chrome trên Windows – phiên hiện tại; Safari trên iPhone) và chọn Thu hồi các thiết bị khác: refresh token thiết bị khác bị hủy ngay (access token cũ hết hạn tự nhiên tối đa sau 15 phút).",
            "4. A chọn Đổi email, nhập mật khẩu hiện tại và email mới, nhận OTP tại email mới rồi xác nhận. Hệ thống cập nhật email, đặt mốc thu hồi phiên cũ và gửi thư cảnh báo tới email cũ.",
        ],
        exceptions=[
            "1. Sai thông tin: báo chung \"Email hoặc mật khẩu không đúng\" (cân bằng thời gian băm giả); sai 5 lần liên tiếp khóa tạm 15 phút.",
            "2. Gửi lại refresh token đã xoay vòng: thu hồi toàn bộ chuỗi family_id và buộc đăng nhập lại. Phiên chuyển đăng nhập (handoff) giữ hạn trần phiên nguồn (expires_cap_at).",
            "4. Email mới trùng tài khoản khác, sai mật khẩu hoặc OTP sai/hết hạn: từ chối, giữ email cũ.",
        ],
    )

    # 3. UC-B03
    add_usecase_scenario_table(
        doc,
        table_num="2.8",
        uc_title="UC-B03 – Tìm kiếm sản phẩm tiếng Việt",
        actor="Khách vãng lai hoặc Người mua",
        precondition="Đang ở website cửa hàng; sản phẩm đã duyệt (APPROVED) và đồng bộ chỉ mục.",
        postcondition="Hiển thị sản phẩm khớp chỉ thuộc cửa hàng đang mở và truy cập được chi tiết sản phẩm.",
        main_flow=[
            "1. Khách A gõ từ khóa không dấu \"ao\" ở ô tìm kiếm của Xưởng Dệt Bạch Đằng; danh sách gợi ý xuất hiện ngay dưới ô.",
            "2. A chọn Tìm kiếm. Dịch vụ search chạy tìm kiếm lai (Meilisearch + pgvector, gộp RRF lọc theo shop_id), trả trang kết quả kèm bộ lọc Danh mục, Khoảng giá (Dưới 200.000₫, 200.000₫ – 500.000₫, 500.000₫ – 1.000.000₫, Trên 1.000.000₫), Đánh giá và sắp xếp \"Phù hợp nhất\".",
            "3. A chọn lọc \"Dưới 200.000₫\", nhận 3 sản phẩm (Áo thun Cotton Compact Xanh than 189.000₫, Trắng 179.000₫, Xám đá 189.000₫) và thẻ bộ lọc có nút Xóa tất cả.",
            "4. A mở chi tiết sản phẩm Xanh than: xem ảnh, giá 189.000₫, phân loại Màu/Kích cỡ kèm tồn kho, nút Thêm vào giỏ và Mua ngay.",
        ],
        exceptions=[
            "2. Không có kết quả: hiện trạng thái trống và gợi ý xóa bộ lọc.",
            "2. pgvector lỗi: vẫn trả kết quả từ Meilisearch; nếu dịch vụ search quá thời gian chờ (1.500 ms) hoặc ngừng chạy, Gateway tự chuyển dự phòng sang ProductService.ListProducts.",
            "4. Phân loại hết hàng: nút kích cỡ bị vô hiệu.",
        ],
    )

    # 4. UC-B06 / UC-B16
    add_usecase_scenario_table(
        doc,
        table_num="2.9",
        uc_title="UC-B06 (Một phần) & UC-B16 – Đặt hàng (Checkout) và mua hàng Flash Sale",
        actor="Người mua",
        precondition="Đã đăng nhập tại website cửa hàng; giỏ có sản phẩm; sổ địa chỉ có địa chỉ 34 tỉnh.",
        postcondition="Tạo checkout_groups + orders, giữ tồn kho và suất khuyến mãi, xóa SKU đã đặt khỏi giỏ.",
        main_flow=[
            "1. Người mua A mở Giỏ hàng (Áo thun Cotton Compact Xanh than, S, 189.000₫ ×1) và chọn Thanh toán.",
            "2. Trang Thanh toán hiện địa chỉ nhận 2 cấp, vận chuyển (Chuyển phát Nexus tiêu chuẩn 26.000₫), mã giảm giá cửa hàng (ví dụ BACHDANG20 giảm 20.000₫ cho đơn >= 300.000₫, hiện rõ còn thiếu 111.000₫) và phương thức thanh toán (VietQR, Ví ZaloPay, COD tối đa 5.000.000₫). Tổng cộng: 215.000₫.",
            "3. A chọn Chuyển khoản VietQR → Đặt hàng. BFF gọi POST /api/checkout kèm Idempotency-Key; OrderService.CreateCheckout tính phí vận chuyển, kiểm rủi ro COD (nếu chọn COD), gọi ReserveStock (optimistic locking), ReservePromotion (Redis Lua), lưu checkout_groups + orders + outbox_events, gọi CreatePayment và xóa SKU khỏi giỏ.",
            "4. Màn hình chuyển sang mã VietQR 215.000₫ (hạn 15 phút, xem Bảng 2.10).",
            (
                "note",
                "(Ghi chú: Flash Sale áp giá Flash Sale, trừ suất nguyên tử bằng Redis Lua, chặn COD và rút hạn thanh toán còn 5 phút; hết lượt cá nhân tự về giá thường/giảm giá cửa hàng. COD đơn thường chuyển thẳng CONFIRMED. UC-B06 ở mức Một phần: dùng COD/VietQR/Ví ZaloPay thay VNPay/MoMo; website chỉ áp mã giảm giá cửa hàng, chưa có giao diện mã nền tảng và xu.)",
            ),
        ],
        exceptions=[
            "2. Đơn chưa đủ điều kiện mã hoặc mã chỉ cho khách mới: hiện lý do không áp dụng.",
            "3. Hết tồn kho/hết suất Flash Sale: HTTP 409, giỏ giữ nguyên; hàng chờ Flash Sale đầy: HTTP 429 FLASH_SALE_QUEUE_FULL.",
            "3. Gửi lặp cùng Idempotency-Key: trả lại đúng đơn đã tạo. Cổng thanh toán mở circuit breaker (503 PROVIDER_CIRCUIT_OPEN) hoặc lỗi tạo thanh toán: Saga bù trừ trả tồn và khuyến mãi.",
            "4. Quá hạn thanh toán: watchdog hủy đơn, trả tồn kho và suất khuyến mãi.",
        ],
    )

    # 5. UC-B07 / UC-PAY01
    add_usecase_scenario_table(
        doc,
        table_num="2.10",
        uc_title="UC-B07 & UC-PAY01 (Một phần) – Thanh toán trực tuyến VietQR, webhook và ghi sổ cái",
        actor="Người mua, Cổng thanh toán (VietQR / Ví ZaloPay hoặc bộ mock)",
        precondition="Đơn trả trước vừa tạo (Bảng 2.9), phiên thanh toán chưa quá hạn.",
        postcondition="Thanh toán PAID, sổ cái ghi cặp Nợ/Có cân bằng, đơn chuyển CONFIRMED.",
        main_flow=[
            "1. Trang /checkout/pending/[id] hiện mã VietQR, số tiền 215.000₫, nội dung chuyển khoản và đồng hồ đếm ngược 15 phút.",
            "2. A chuyển khoản 215.000₫ (hoặc xác nhận giả lập mock). Cổng gửi webhook tới POST /webhooks/vietqr (hoặc /webhooks/payment) kèm X-Signature (HMAC-SHA256) và X-Timestamp.",
            "3. Dịch vụ payment kiểm chữ ký thời gian hằng, độ lệch <= 300 giây, khớp số tiền; trong 1 giao dịch CSDL lưu webhook_events (UNIQUE provider_tx_id), cập nhật PAID, ghi outbox payment.succeeded và sổ cái:",
            ("table", ["Tài khoản sổ cái", "Nợ (VND)", "Có (VND)"], [
                ["gateway_clearing", "215.000", "0"],
                ["escrow_liability", "0", "215.000"],
            ]),
            "4. Dịch vụ order tiêu thụ payment.succeeded chuyển đơn sang CONFIRMED (Chờ xác nhận); trình duyệt cập nhật thành công qua SSE (kèm polling dự phòng).",
            ("note", "(UC-PAY01 Một phần: VietQR hiện chạy mock trên cả cục bộ và prod; SSE dùng kênh broadcast 1 tiến trình nên khi chạy nhiều bản sao payment trình duyệt dựa thêm vào polling dự phòng.)"),
        ],
        exceptions=[
            "1. Hết hạn thanh toán: phát payment.expired, hủy đơn và trả tồn kho.",
            "2. Sai chữ ký hoặc X-Timestamp lệch > 300s: trả HTTP 401; trùng provider_tx_id: bỏ qua hạch toán lặp và trả HTTP 200.",
            "3. Lệch số tiền/sai nội dung: đưa vào reconciliation_queue cho kế toán (UC-A14; yêu cầu chuyển bù chỉ áp cho VietQR). Tiền về sau khi hủy đơn: tự tạo lệnh hoàn tiền muộn.",
        ],
    )

    # 6. UC-B09 / UC-S10 / UC-A05 (+ UC-PAY04 Một phần)
    add_usecase_scenario_table(
        doc,
        table_num="2.11",
        uc_title="UC-B09, UC-S10 & UC-A05 (liên kết UC-PAY04 Một phần) – Trả hàng/hoàn tiền và khiếu nại",
        actor="Người mua, Người bán, Nhân viên CSKH / Kế toán",
        precondition="Đơn ở trạng thái DELIVERED và chưa tự chuyển COMPLETED (mặc định sau 7 ngày).",
        postcondition="Tồn kho được cộng lại khi nhận hàng trả; tiền hoàn theo từng giao dịch thanh toán hoặc yêu cầu bị từ chối/phân xử có lý do.",
        main_flow=[
            "1. Người mua A mở đơn Đã giao (215.000₫), chọn Yêu cầu trả hàng/hoàn tiền → Trả hàng hoàn tiền (hoặc Đổi hàng), nhập lý do, tải ảnh bằng chứng và gửi. Đơn sang RETURN_REQUESTED; cửa hàng có 3 ngày phản hồi (quá hạn tự duyệt).",
            "2. Người bán B mở /seller/returns, xem bằng chứng và chọn Yêu cầu gửi hàng về (hoặc Hoàn tiền ngay / Từ chối). Hệ thống tạo vận đơn chiều hoàn (COD = 0); A gửi lại hàng trong 5 ngày.",
            "3. Khi nhận hàng, B chọn Đã nhận hàng trả. Hệ thống cộng lại tồn kho ngay, khóa kế hoạch hoàn tiền theo từng giao dịch thanh toán (refund_legs_json, gồm phụ phí đổi địa chỉ nếu có, trừ phí trả hàng khách chịu) và tạo lệnh hoàn ở payment.",
            "4. Ví ZaloPay hoàn tự động; VietQR/COD đã thu: A nhập một tài khoản ngân hàng nhận hoàn cho toàn bộ lệnh hoàn của đơn, kế toán tất toán (khoản hoàn >= 5.000.000₫ tính trên tổng thao tác cần phê duyệt 2 người) và ghi bút toán đảo.",
            "5. Mọi lệnh hoàn tất toán xong → yêu cầu sang REFUNDED, đơn toàn phần sang RETURNED (trả một phần còn hàng giữ lại sang COMPLETED); A nhận một thông báo duy nhất ghi đủ tổng tiền hoàn.",
            ("note", "(Ghi chú: Đổi hàng khóa phân loại giá cao hơn giá mua (409 EXCHANGE_PRICE_HIGHER) hoặc hết kho. UC-PAY04 Một phần: Ví ZaloPay chưa tự sang manual_review khi timeout liên tiếp; yêu cầu kẹt REFUNDING > 24 giờ mới ghi log cảnh báo.)"),
        ],
        exceptions=[
            "1. Đơn không ở DELIVERED: không cho gửi yêu cầu.",
            "2. B từ chối: A chọn Khiếu nại lên NexusMart (ESCALATED); nhân viên có quyền returns.resolve nhận thông báo tự động, xem bằng chứng (có thể yêu cầu bổ sung trong 3 ngày), phân xử và ghi Nhật ký hoạt động.",
            "4. Lệnh hoàn lỗi tạm thời hoặc còn lệnh hoàn ngoài đang chờ duyệt/tất toán: giữ REFUNDING, không chốt sớm, watchdog tự thử lại.",
        ],
    )

    # 7. UC-S02 / UC-S07 / UC-S13
    add_usecase_scenario_table(
        doc,
        table_num="2.12",
        uc_title="UC-S02, UC-S07 & UC-S13 – Quản lý sản phẩm, biến thể SKU và nhập CSV",
        actor="Người bán, Kiểm duyệt viên (moderator)",
        precondition="Người bán đã đăng nhập Kênh Người Bán; cửa hàng ACTIVE.",
        postcondition="Sản phẩm và SKU lưu ở PENDING; sau khi duyệt (APPROVED) sẽ đồng bộ lên tìm kiếm.",
        main_flow=[
            "1. Người bán B mở /seller/products, chọn Thêm sản phẩm, nhập tên, chọn danh mục (ô tìm kiếm), tải ảnh (JPG/PNG/WebP, <= 5 MiB) và khai báo biến thể SKU (ví dụ: ATCC-BE-S/M/L, giá 189.000₫, tồn 40/60/50, cân nặng 220–240 g) rồi chọn Lưu → trạng thái Chờ duyệt.",
            "2. Để nhập nhiều sản phẩm, B tải tệp CSV mẫu theo danh mục và tải lên (<= 1.000 dòng, <= 1 MiB). Job nền kiểm tra từng dòng (VALIDATING → READY):",
            ("table", ["Dòng", "Mã SKU", "Kết quả", "Chi tiết"], [
                ["2–3", "ATCC-RU-S, ATCC-RU-M", "Hợp lệ", ""],
                ["4", "ATCC-RU-L", "Lỗi", "Giá phải lớn hơn 0"],
            ]),
            "3. B chọn Xác nhận nhập (READY → CONFIRMING → COMPLETED) để tạo sản phẩm cho các dòng hợp lệ và tải báo cáo lỗi (errors.csv, chống CSV formula injection) để sửa dòng lỗi.",
            "4. Kiểm duyệt viên duyệt sản phẩm (APPROVED); outbox phát product.upserted để search lập chỉ mục Meilisearch và vector.",
        ],
        exceptions=[
            "1. Xung đột phiên bản khi sửa giá/tồn kho đồng thời (optimistic locking): yêu cầu tải lại.",
            "1. Từ khóa cấm mức BLOCK: chặn lưu; mức REVIEW: chuyển chờ duyệt.",
            "2. Sai mẫu cột hoặc vượt giới hạn CSV: từ chối tệp; dòng sai chỉ đánh dấu lỗi riêng, không chặn dòng hợp lệ khi xác nhận.",
        ],
    )

    # 8. UC-S12
    add_usecase_scenario_table(
        doc,
        table_num="2.13",
        uc_title="UC-S12 – Thiết kế website cửa hàng và gắn tên miền riêng",
        actor="Người bán",
        precondition="Người bán đã đăng nhập Kênh Người Bán; cửa hàng đã kích hoạt.",
        postcondition="Phiên bản giao diện bất biến lưu trong site_versions và hiển thị ngay; tên miền riêng định tuyến sau khi xác minh DNS.",
        main_flow=[
            "1. Người bán B mở /seller/site (Thiết kế website). Cửa hàng đã có website sẽ mở thẳng tab Tùy chỉnh với khung xem trước dùng dữ liệu thật, nút Hoàn tác / Làm lại (50 bước), Lưu nháp, Xuất bản, các tab Mẫu (8), Tùy chỉnh, Điều hướng, Tối ưu tìm kiếm, Tên miền, Phiên bản và chế độ Mã JSON.",
            "2. Ở tab Mẫu, B chọn 1 trong 8 mẫu: minimal-fashion, editorial, dense-grid, craft-atelier, one-page-launch, multi-sku-catalog (nền sáng) hoặc sport-active, luxury-maison (nền tối); có nút Hoàn tác đổi mẫu.",
            "3. B chọn khối trực tiếp trên khung xem trước, kéo thả sắp xếp khối, chỉnh màu nhấn/phông/banner hoặc mở chế độ Mã JSON để sửa đồng bộ; rời trang chưa lưu có cảnh báo.",
            "4. B chọn Xuất bản. Dịch vụ user kiểm cấu hình (<= 128 KiB, sâu JSON <= 8, <= 20 khối trang chủ, không trùng khóa, chặn javascript:/data:/URL nội bộ, tương phản WCAG AA >= 4,5:1), tạo phiên bản mới trong site_versions (ví dụ phiên bản v3; hỗ trợ Khôi phục bản cũ) và website hiển thị ngay.",
            "5. Tab Tên miền cấp bản ghi TXT xác minh DNS cho tên miền riêng (hiện môi trường vận hành chạy Cloudflare DNS ở chế độ mock).",
        ],
        exceptions=[
            "3. Mã JSON sai lược đồ/trùng khóa: báo lỗi và không lưu.",
            "4. URL nội bộ, javascript: hoặc tương phản dưới 4,5:1: từ chối (HTTP 400) và hiển thị lỗi ngay trong hộp thoại Xuất bản.",
            "5. Bản ghi TXT chưa khớp: giữ trạng thái chờ xác minh, website vẫn chạy trên tên miền phụ.",
        ],
    )

    # 9. UC-PAY05 / UC-S17
    add_usecase_scenario_table(
        doc,
        table_num="2.14",
        uc_title="UC-PAY05 & UC-S17 – Khai báo tài khoản ngân hàng, số dư có thể rút và rút tiền",
        actor="Người bán, Kế toán (accountant)",
        precondition="Cửa hàng đã duyệt; số dư có thể rút đủ cho khoản rút.",
        postcondition="Tài khoản ngân hàng mã hóa AES-256-GCM; lệnh rút được duyệt, ghi sổ cái và thông báo.",
        main_flow=[
            "1. Người bán B mở /seller/finance, xem 4 số dư: Chờ đối soát (ký quỹ 72 giờ) 1.250.000₫, Có thể rút (khả dụng − công nợ phí) 3.480.000₫, Đang rút 0₫, Tổng thu tích lũy 4.730.000₫.",
            "2. B thêm tài khoản ngân hàng (6–24 chữ số, ví dụ Vietcombank 0123456789) và xác thực OTP qua email chủ cửa hàng. Hệ thống mã hóa AES-256-GCM (hiển thị ••••6789) và đối khớp tên chủ tài khoản với verified_owner_name: khớp thì VERIFIED ngay (đổi tài khoản áp khóa rút 24 giờ); lệch tên chuyển PENDING_ADMIN_REVIEW.",
            "3. B chọn Rút tiền 3.000.000₫ (<= số dư có thể rút). Dịch vụ payment khóa đồng thời seller_available và seller_fee_receivable, giữ khoản rút vào seller_payout_hold (Chờ duyệt).",
            "4. Kế toán mở Trang quản trị › Đối soát & sổ cái, kiểm tra và chọn Duyệt chi trả. Hệ thống kiểm lại nợ phí, ghi bút toán chi trả (mã tham chiếu chi hộ mô phỏng MOCKBANK-...), đổi trạng thái Đã chi trả và thông báo cho B (số dư có thể rút còn 480.000₫).",
        ],
        exceptions=[
            "2. Sai OTP (tối đa 5 lần) hoặc hết hạn: hủy phiên, không lưu tài khoản.",
            "3. Vượt số dư có thể rút hoặc đang khóa rút 24 giờ: từ chối; trùng idempotency_key: không tạo lệnh lặp.",
            "4. Lúc duyệt phát sinh nợ phí vượt số dư khả dụng: chặn duyệt (HTTP 409 PAYOUT_BLOCKED_BY_FEE_DEBT) và gợi ý chuyển sang từ chối; từ chối sẽ trả tiền về seller_available.",
        ],
    )

    # 10. UC-B14
    add_usecase_scenario_table(
        doc,
        table_num="2.15",
        uc_title="UC-B14 – Tin nhắn thời gian thực và thông báo khi người nhận offline",
        actor="Người mua, Người bán",
        precondition="Người mua đã đăng nhập tại website cửa hàng; hội thoại gắn cặp (người mua, cửa hàng).",
        postcondition="Tin nhắn lưu theo seq trong chat_messages và đến qua WebSocket hoặc thông báo offline.",
        main_flow=[
            "1. Người mua A chọn Hỗ trợ › Nhắn tin cửa hàng; khung chat xin vé WS một lần (CreateWSTicket) và mở kết nối.",
            "2. A gửi \"Áo xanh than kích cỡ M còn hàng không?\". Dịch vụ chat lưu vào chat_messages (seq tăng dần); kiểm hiện diện đa bản sao (isRecipientOnline) thấy người bán offline nên ghi chat.message_created vào outbox_events trong cùng giao dịch để notification gửi thông báo trong ứng dụng và Web Push.",
            "3. Người bán B nhận thông báo, mở /seller/chat (hiện tên khách và huy hiệu hội thoại chưa đọc) và trả lời \"Áo kích cỡ M hiện còn 60 chiếc.\". Tin truyền qua Redis Pub/Sub tới đúng bản sao đang giữ WS của A.",
            ("note", "(Nếu cửa hàng bật Lời chào tự động, hệ thống gửi tin chào mẫu cho hội thoại mới theo cửa sổ 24 giờ.)"),
        ],
        exceptions=[
            "1. Vé WS hết hạn/đã dùng: HTTP 401, tự xin vé mới.",
            "2. Mất mạng tạm thời: kết nối lại và tải bù tin theo seq cuối. Ảnh đính kèm trỏ IP nội bộ/cổng ngoài 80, 443: bị chặn chống SSRF.",
            "3. Mở hội thoại không thuộc mình: HTTP 403.",
        ],
    )

    # 11. UC-AI01 / UC-AI03 / UC-AI12 (Một phần)
    add_usecase_scenario_table(
        doc,
        table_num="2.16",
        uc_title="UC-AI01, UC-AI03 & UC-AI12 (Một phần) – Trợ lý AI tư vấn, cài đặt cửa hàng và chuyển tiếp",
        actor="Người mua, Người bán (cài đặt), Nhân viên CSKH",
        precondition="Cửa hàng bật Trợ lý AI tại /seller/assistant; người mua đang ở website cửa hàng và còn hạn mức.",
        postcondition="Người mua nhận câu trả lời có căn cứ; khi chuyển tiếp sẽ tạo phiếu hỗ trợ và thông báo cho CSKH.",
        main_flow=[
            "1. Người bán có thể cấu hình Trợ lý AI tại /seller/assistant: bật/tắt, tên, lời chào, giọng Trang trọng/Thân thiện, tối đa 30 câu hỏi thường gặp, chủ đề luôn chuyển nhân viên, khung hỏi thử không tạo phiếu thật và lịch sử 30 ngày.",
            "2. Trên website, người mua A chọn Hỗ trợ › Trợ lý AI; khung hiện lời chào, 3 gợi ý mặc định (\"Gợi ý sản phẩm dưới 300.000₫\", \"Chính sách đổi trả\", \"Kiểm tra đơn gần nhất\") và nút \"Chuyển cho nhân viên\".",
            "3. A chọn gợi ý sản phẩm: trợ lý truy xuất RAG theo shop_id và trả luồng SSE kèm thẻ sản phẩm thật (179.000₫–189.000₫). Khi A hỏi tình trạng đơn, trợ lý gọi get_order_status bằng JWT của A (add_to_cart chỉ trả thẻ xác nhận).",
            "4. A chọn \"Chuyển cho nhân viên\": hệ thống tạo phiếu kèm tóm tắt hội thoại, báo thời gian phản hồi theo giờ làm việc, bật khóa chuyển tiếp và thông báo tới nhân viên có quyền support_tickets.write.",
            "5. Nhân viên CSKH mở /admin/support (4 tab: Chờ tiếp nhận, Đang xử lý, Đã giải quyết, Đã đóng + Chất lượng Trợ lý AI), tiếp nhận, trả lời trong cùng hội thoại và đóng phiếu.",
            ("note", "(UC-AI12 Một phần: trên Claude thật chưa cưỡng bức chuyển nhân viên bằng luật cứng cho mọi câu hỏi về tiền/khiếu nại mà phụ thuộc chủ đề cấu hình và đề nghị của mô hình.)"),
        ],
        exceptions=[
            "3. Prompt injection hoặc ký tự ẩn: bộ lọc chuẩn hóa ký tự ẩn và chặn (51/51 ở mock); vi phạm 5 lần/15 phút khóa tạm chat AI.",
            "3. Hết hạn mức (50.000 token/người/ngày, 50.000₫/cửa hàng/ngày trả 429 SHOP_BUDGET_EXCEEDED, hoặc 500.000₫/ngày toàn hệ thống): từ chối, không gọi LLM.",
            "3. Chưa đăng nhập: không có JWT nên không gọi công cụ tra đơn hay thêm giỏ, chỉ nhắc đăng nhập.",
        ],
    )

    # 12. UC-OPS02 (Một phần) / UC-OPS03 / UC-OPS04 (Một phần)
    add_usecase_scenario_table(
        doc,
        table_num="2.17",
        uc_title="UC-OPS02 (Một phần), UC-OPS03 & UC-OPS04 (Một phần) – Giám sát, phát hiện bất thường và khắc phục",
        actor="Kỹ sư vận hành, AIOps",
        precondition="Stack giám sát (5 dashboard Grafana) và aiops chạy cục bộ qua make obs-up (không chạy prod); AIOps mặc định dry-run với allowlist.",
        postcondition="Sự cố có báo cáo RCA gửi qua Telegram relay; hành động (nếu thực thi) lưu nhật ký trong aiops_db.",
        main_flow=[
            "1. Tỷ lệ lỗi 5xx của dịch vụ order tăng đột biến (ví dụ 7,8% > ngưỡng SLO 1%). AIOps quét RED từ Prometheus (baseline 3 ngày), phát hiện bất thường bằng z-score và EWMA.",
            "2. AIOps gom <= 30 dòng log lỗi 5 phút từ Loki theo trace_id, <= 10 trace chậm (>= 200 ms) từ Tempo và mốc triển khai gần nhất; che PII/secret rồi chạy RCA và gửi cảnh báo Telegram (dịch vụ, chỉ số, nguyên nhân dự đoán, đề xuất restart dry-run).",
            "3. Kỹ sư D xem dashboard RED/Checkout trên Grafana (cổng 3400) và trace trên Tempo, sau đó restart thủ công hoặc phê duyệt qua API nội bộ (POST /api/v1/incidents/{id}/remediate) / bật tự khắc phục.",
            "4. Khi được phép và dịch vụ thuộc allowlist, AIOps thực thi restart qua Docker/Kubernetes API, lưu nhật ký và D kiểm tra phục hồi trên Grafana.",
            ("note", "(Mức Một phần: UC-OPS04 chưa tự kiểm tra lại chỉ số sau 5 phút hay tự leo thang khi không cải thiện; UC-OPS02 mới ghi mốc deploy sau rollout, chưa tự bật cửa sổ bảo trì khi đang triển khai.)"),
        ],
        exceptions=[
            "2. Mất kết nối Prometheus/Loki: ghi lỗi, không đề xuất tự khắc phục khi thiếu ngữ cảnh.",
            "4. Ngoài allowlist hoặc đạt trần 3 hành động/giờ/dịch vụ (9 hành động/giờ toàn hệ thống): dừng tự khắc phục và báo kỹ sư xử lý tay.",
        ],
    )

    # ------------------------------------------------------------------
    # 2.7 Biểu đồ hoạt động và tuần tự của các luồng trọng yếu
    # ------------------------------------------------------------------
    add_h2(doc, "2.7. Biểu đồ hoạt động và tuần tự của các luồng trọng yếu")

    add_h3(doc, "2.7.1. Các biểu đồ hoạt động (Activity Diagrams)")
    add_para(doc, "Hình 2.5 mô tả đăng ký OTP email kèm nhánh rollback xóa bản ghi chờ khi Redis hoặc NATS lỗi.")
    add_diagram(
        doc,
        fig_key="fig_2_5_act_auth",
        fig_num="2.5",
        caption="Biểu đồ hoạt động luồng đăng ký xác thực OTP (kèm rollback lỗi) và kích hoạt tài khoản",
        width_cm=13.2,
    )

    add_para(doc, "Hình 2.6 mô tả Checkout Saga đa phương thức, kiểm soát COD (BR-01) và nhánh bù trừ khi lỗi tạo thanh toán.")
    add_diagram(
        doc,
        fig_key="fig_2_6_act_checkout",
        fig_num="2.6",
        caption="Biểu đồ hoạt động luồng Checkout Saga, kiểm soát COD và nhánh bù trừ",
        width_cm=13.2,
    )

    add_para(doc, "Hình 2.7 mô tả phối hợp 04 làn khi trả hàng/hoàn tiền nhiều khoản, khiếu nại leo thang và cộng lại tồn kho.")
    add_diagram(
        doc,
        fig_key="fig_2_7_act_return",
        fig_num="2.7",
        caption="Biểu đồ hoạt động quy trình trả hàng/hoàn tiền, phân xử khiếu nại và hoàn tiền nhiều khoản",
        width_cm=14.2,
    )

    add_h3(doc, "2.7.2. Các biểu đồ tuần tự (Sequence Diagrams)")
    add_para(doc, "Hình 2.8 mô tả đăng nhập, cấp cookie HttpOnly theo Host và khung alt xoay vòng/phát hiện dùng lại Refresh Token.")
    add_diagram(
        doc,
        fig_key="fig_2_8_seq_login",
        fig_num="2.8",
        caption="Biểu đồ tuần tự đăng nhập, cấp cookie HttpOnly theo Host và xoay vòng Refresh Token",
        width_cm=13.2,
    )

    add_para(doc, "Hình 2.9 mô tả chuỗi gRPC trong Checkout Saga và khung alt bù trừ ReleasePromotion, ReleaseStock khi thanh toán lỗi.")
    add_diagram(
        doc,
        fig_key="fig_2_9_seq_checkout_saga",
        fig_num="2.9",
        caption="Biểu đồ tuần tự điều phối Checkout Saga đa dịch vụ và cơ chế bù trừ",
        width_cm=14.4,
    )

    add_para(doc, "Hình 2.10 mô tả kiểm HMAC-SHA256, chống phát lại 300 giây, khử trùng lặp webhook_events và ghi sổ cái kép VND.")
    add_diagram(
        doc,
        fig_key="fig_2_10_seq_webhook_ledger",
        fig_num="2.10",
        caption="Biểu đồ tuần tự xử lý Webhook thanh toán, ghi sổ cái kép VND và cập nhật đơn hàng",
        width_cm=14.8,
    )

    add_para(doc, "Hình 2.11 mô tả luồng Trợ lý AI RAG lọc shop_id, chuẩn hóa ký tự ẩn, gọi 7 công cụ theo JWT người dùng và phát SSE.")
    add_diagram(
        doc,
        fig_key="fig_2_11_seq_ai_rag",
        fig_num="2.11",
        caption="Biểu đồ tuần tự Trợ lý AI RAG cô lập cửa hàng, gọi Tool bằng JWT và chuyển tiếp CSKH",
        width_cm=14.6,
    )

    add_para(doc, "Hình 2.12 mô tả Tin nhắn WebSocket đa bản sao (Redis Pub/Sub) và nhánh người nhận offline ghi outbox_events.")
    add_diagram(
        doc,
        fig_key="fig_2_12_seq_chat_offline",
        fig_num="2.12",
        caption="Biểu đồ tuần tự Chat WebSocket đa bản sao (Redis Pub/Sub) và thông báo khi offline",
        width_cm=15.4,
    )

    add_callout(
        doc,
        "Tóm lược Chương 2",
        [
            "Chương 2 xác định 09 tác nhân, ma trận RBAC 06 vai trò / 56 quyền, 07 nhóm FR ánh xạ 100 Use Case "
            "(65 Đủ, 27 Một phần, 8 mức Thấp chưa cài), 09 nhóm NFR và 06 quy tắc nghiệp vụ. Phần cuối đặc tả "
            "12 nhóm Use Case cốt lõi cùng 12 sơ đồ UML làm đầu vào cho thiết kế hệ thống ở Chương 3.",
        ],
    )
