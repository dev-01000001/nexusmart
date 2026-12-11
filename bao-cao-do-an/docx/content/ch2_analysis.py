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
    add_usecase_spec_table,
)


def build_chapter_2(doc: Document) -> None:
    add_chapter_heading(doc, "CHƯƠNG II. PHÂN TÍCH HỆ THỐNG", page_break=True)

    # ------------------------------------------------------------------
    # 2.1 Các tác nhân và quyền sử dụng
    # ------------------------------------------------------------------
    add_h2(doc, "2.1. Các tác nhân và quyền sử dụng")
    add_para(
        doc,
        "NexusMart hoạt động trong mô hình đa cửa hàng có phân tách chặt chẽ giữa người dùng cuối của từng "
        "storefront, chủ cửa hàng, đội ngũ quản trị nội bộ và các tác nhân hệ thống bên ngoài. Việc xác định "
        "rõ ranh giới tác nhân ngay từ bước phân tích là nền tảng cho cơ chế kiểm soát truy cập theo vai trò "
        "(RBAC) và kiểm soát truy cập mức đối tượng (chống BOLA/IDOR) ở tầng API Gateway và từng microservice.",
    )

    add_styled_table(
        doc,
        headers=["STT", "Tác nhân", "Loại", "Vai trò và phạm vi tương tác chính"],
        rows=[
            ["1", "Khách vãng lai\n(Guest)", "Người dùng", "Truy cập storefront của một cửa hàng qua tên miền phụ/tên miền riêng, tìm kiếm sản phẩm, xem chi tiết SKU, đánh giá và đăng ký tài khoản."],
            ["2", "Người mua\n(Buyer)", "Người dùng", "Đã xác thực tài khoản; quản lý giỏ hàng theo cửa hàng, săn Flash Sale, áp voucher/xu, đặt hàng, thanh toán, theo dõi vận đơn, đổi trả, đánh giá, chat WS, hỏi đáp Trợ lý AI và quản lý bảo mật phiên."],
            ["3", "Người bán\n(Seller)", "Người dùng", "Chủ cửa hàng đã duyệt KYC; quản lý sản phẩm/SKU, nhập CSV, xử lý đơn & tạo vận đơn, tùy biến giao diện Site Studio (8 mẫu JSON v2 + custom domain), khuyến mãi shop, chat khách hàng và quản lý sổ dư/rút tiền."],
            ["4", "Quản trị viên nền tảng\n(6 vai trò nội bộ)", "Người dùng", "Gồm super_admin, admin, moderator, cskh, accountant và ops với 56 capabilities tách bạch: duyệt KYC/sản phẩm, giải quyết khiếu nại & phiếu hỗ trợ AI, cấu hình phí sàn/cổng thanh toán/vận chuyển, đối soát chi trả và kiểm toán."],
            ["5", "Kỹ sư vận hành\n(Ops / SRE)", "Người dùng", "Giám sát chỉ số RED/SLO trên Grafana, nhận cảnh báo Telegram & phân tích RCA từ AIOps Engine, vận hành triển khai Helm/K8s và diễn tập sao lưu – phục hồi."],
            ["6", "Cổng thanh toán\n(VietQR / ZaloPay)", "Hệ thống ngoài", "Tiếp nhận yêu cầu tạo mã QR/giao dịch thanh toán và gửi Webhook bất đồng bộ có chữ ký HMAC để xác nhận thanh toán về dịch vụ payment (mặc định mock khi chưa cấp khóa thật)."],
            ["7", "Hãng vận chuyển\n(GHN / GHTK)", "Hệ thống ngoài", "Cung cấp API ước tính cước, tạo vận đơn/nhãn in và đẩy Webhook cập nhật trạng thái giao hàng hoặc hoàn hàng về dịch vụ shipping (mặc định adapter mock có resilience)."],
            ["8", "Nhà cung cấp AI\n(LLM / Embedding)", "Hệ thống ngoài", "Sinh câu trả lời tư vấn RAG, mô tả sản phẩm, tóm tắt đánh giá, RCA sự cố AIOps và vector nhúng 256 chiều (mặc định chế độ mock xác định phục vụ đánh giá tái lập)."],
            ["9", "Kênh cảnh báo &\nEmail (Mailpit / Telegram)", "Hệ thống ngoài", "Chuyển phát email OTP đăng ký/đổi email/cảnh báo bảo mật, thông báo trạng thái đơn hàng và đẩy cảnh báo vận hành từ Alertmanager/AIOps."],
        ],
        col_widths=[1.0, 3.6, 2.3, 9.1],
        table_num="2.1",
        caption="Danh sách các tác nhân người dùng và tác nhân hệ thống ngoài trong NexusMart",
        font_size=10.5,
        align_cols=["C", "L", "C", "L"],
    )

    add_para(
        doc,
        "Riêng đối với phân hệ Quản trị nền tảng, NexusMart không sử dụng một quyền admin duy nhất mà áp dụng "
        "mô hình phân quyền chi tiết dựa trên tệp định nghĩa chuẩn hóa pkg/common/auth/capabilities.json gồm "
        "06 vai trò nội bộ và 56 capabilities. Nguyên tắc đặc quyền tối thiểu được thực thi tại cả API Gateway "
        "lẫn từng microservice gRPC: ví dụ, nhân viên CSKH có quyền đọc đơn hàng và xử lý phiếu hỗ trợ nhưng "
        "không được phép duyệt chi trả tài chính; kế toán (accountant) chỉ duyệt đối soát/chi trả mà không được "
        "can thiệp phân quyền người dùng hay duyệt sản phẩm. Bảng 2.2 tóm tắt ma trận phân quyền thực tế.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm quyền nghiệp vụ (56 capabilities)", "Super\nAdmin", "Admin", "Moderator", "CSKH", "Accountant", "Ops"],
        rows=[
            ["Quản lý người dùng (users.read / status.write)", "Đầy đủ", "Đầy đủ", "Chỉ xem", "Xem / Khóa", "Chỉ xem", "Xem / Khóa"],
            ["Cấp vai trò nội bộ (users.role.write)", "Có", "Không", "Không", "Không", "Không", "Không"],
            ["Duyệt KYC shop & Tạm ngưng 2 người (shops.*)", "Đầy đủ", "Đầy đủ", "Duyệt / Khóa", "Chỉ xem", "Chỉ xem", "Chỉ xem"],
            ["Duyệt sản phẩm, danh mục, từ khóa cấm (products.*, categories.*)", "Đầy đủ", "Đầy đủ", "Đầy đủ", "Chỉ xem", "Không", "Chỉ xem"],
            ["Kiểm duyệt đánh giá & Site storefront (reviews.*, sites.*)", "Đầy đủ", "Đầy đủ", "Đầy đủ", "Chỉ xem", "Không", "Chỉ xem"],
            ["Đơn hàng, Khiếu nại & Phiếu hỗ trợ AI (complaints.*, support_tickets.*)", "Đầy đủ", "Đầy đủ", "Chỉ xem", "Đầy đủ", "Chỉ xem", "Chỉ xem"],
            ["Khuyến mãi, Voucher & Flash Sale toàn sàn (promotions.*, flash_sales.*)", "Đầy đủ", "Đầy đủ", "Chỉ xem", "Không", "Chỉ xem", "Đầy đủ"],
            ["Phí sàn, Thanh toán, Đối soát & Chi trả (payments.*, payouts.*, reconciliation.*)", "Đầy đủ", "Xem / Cấu hình", "Không", "Không", "Đầy đủ", "Chỉ xem"],
            ["Hãng vận chuyển & Cấu hình hệ thống (shipping.*, config.*)", "Đầy đủ", "Đầy đủ", "Không", "Không", "Chỉ xem", "Đầy đủ"],
            ["Nhật ký kiểm toán & Vận hành AIOps (audit_logs.read, ops.*)", "Đầy đủ", "Đầy đủ", "Xem Audit", "Xem Audit", "Xem Audit", "Đầy đủ"],
        ],
        col_widths=[4.6, 1.8, 1.6, 2.2, 1.7, 2.4, 1.7],
        table_num="2.2",
        caption="Ma trận phân quyền RBAC giữa 06 vai trò quản trị nội bộ và các nhóm capabilities",
        font_size=9.0,
        align_cols=["L", "C", "C", "C", "C", "C", "C"],
    )

    # ------------------------------------------------------------------
    # 2.2 Quy trình nghiệp vụ chính
    # ------------------------------------------------------------------
    add_h2(doc, "2.2. Quy trình nghiệp vụ chính")
    add_para(
        doc,
        "Hoạt động cốt lõi của NexusMart được tổ chức thành 05 quy trình nghiệp vụ liên hoàn, liên kết dữ liệu "
        "giữa các microservice mà không tạo ràng buộc trực tiếp ở tầng cơ sở dữ liệu:",
    )
    add_bullet(
        doc,
        "Người bán đăng ký tài khoản, gửi hồ sơ KYC kèm giấy phép kinh doanh và địa chỉ lấy hàng (theo chuẩn "
        "34 tỉnh 2 cấp). Sau khi quản trị viên phê duyệt, chủ cửa hàng thiết kế giao diện trên Site Studio "
        "(chọn 1 trong 8 mẫu JSON v2, tùy biến màu sắc/font/bố cục, gắn tên miền phụ hoặc tên miền riêng) và "
        "nhấn Xuất bản để tạo một bản ghi phiên bản bất biến trong site_versions.",
        bold_prefix="1. Quy trình khởi tạo cửa hàng, duyệt KYC và xuất bản storefront: ",
    )
    add_bullet(
        doc,
        "Người mua duyệt storefront riêng của cửa hàng, tìm kiếm tiếng Việt (hybrid từ khóa + ngữ nghĩa), "
        "thêm SKU vào giỏ hàng Redis và đặt hàng. Hệ thống kích hoạt Checkout Saga gồm các bước: kiểm tra "
        "khóa chống lặp (Idempotency-Key), tính cước vận chuyển, giữ tồn kho lạc quan (optimistic locking), "
        "giữ suất Flash Sale/voucher/xu, tạo nhóm đơn hàng và khởi tạo giao dịch thanh toán (COD/VietQR/ZaloPay). "
        "Nếu bất kỳ bước nào thất bại, bộ điều phối tự động thực thi các bước bù trừ để trả tồn kho và khuyến mãi.",
        bold_prefix="2. Quy trình mua sắm và điều phối đặt hàng (Checkout Saga): ",
    )
    add_bullet(
        doc,
        "Đơn hàng chuyển qua chuỗi trạng thái được kiểm soát chặt (PENDING_PAYMENT → PENDING_CONFIRM → "
        "PREPARING → SHIPPING → DELIVERED → COMPLETED). Khi người bán xác nhận, dịch vụ shipping tạo vận đơn "
        "và nhãn PDF; Webhook hãng vận chuyển cập nhật trạng thái giao hàng. Nếu phát sinh lỗi sản phẩm trong "
        "cửa sổ đổi trả, người mua tạo yêu cầu kèm bằng chứng ảnh; khi được duyệt (hoặc phân xử bởi CSKH khi "
        "khiếu nại), hệ thống tạo vận đơn hoàn hàng và kích hoạt Refund Saga trả lại tiền, tồn kho và xu.",
        bold_prefix="3. Quy trình thực hiện đơn hàng, giao vận và đổi trả/khiếu nại: ",
    )
    add_bullet(
        doc,
        "Mọi khoản tiền thanh toán trực tuyến sau khi xác minh Webhook đều ghi vào sổ cái ghi kép VND (Rust) "
        "với tổng Nợ bằng tổng Có. Khi đơn hoàn tất, số tiền thực nhận sau khi trừ phí chiết khấu sàn được "
        "chuyển vào tài khoản ký quỹ (escrow) trong 72 giờ để phòng ngừa tranh chấp; hết 72 giờ, tiền giải "
        "ngân sang số dư khả dụng để người bán tạo yêu cầu rút tiền về tài khoản ngân hàng đã xác thực OTP "
        "(số tài khoản mã hóa AES-256-GCM) và chờ kế toán duyệt chi trả.",
        bold_prefix="4. Quy trình thanh toán, ký quỹ 72 giờ, đối soát và chi trả người bán: ",
    )
    add_bullet(
        doc,
        "Trên mỗi storefront, khách hàng có thể chat trực tiếp với cửa hàng qua WebSocket (nếu người nhận "
        "offline, sự kiện chat.message_created được phát qua Outbox để gửi thông báo không bỏ sót tin nhắn) "
        "hoặc trò chuyện với Trợ lý AI. Trợ lý AI sử dụng RAG trên danh mục sản phẩm của chính cửa hàng đang "
        "mở và chỉ gọi công cụ bằng JWT của người dùng. Khi yêu cầu vượt thẩm quyền AI hoặc khách đề nghị "
        "gặp nhân viên thật, Trợ lý tạo phiếu hỗ trợ (handoff ticket) đẩy sang hàng đợi /admin/support để "
        "đội CSKH tiếp nhận và xử lý.",
        bold_prefix="5. Quy trình chăm sóc khách hàng thời gian thực, Trợ lý AI và chuyển tiếp CSKH: ",
    )

    # ------------------------------------------------------------------
    # 2.3 Yêu cầu chức năng
    # ------------------------------------------------------------------
    add_h2(doc, "2.3. Yêu cầu chức năng")
    add_para(
        doc,
        "Toàn bộ 100 Use Case trong tài liệu đặc tả gốc được tổng hợp thành 07 nhóm yêu cầu chức năng (FR) "
        "tại Bảng 2.3. Danh sách đối chiếu chi tiết từng mã Use Case (100 dòng) kèm mức ưu tiên và trạng thái "
        "hoàn thành thực tế được trình bày đầy đủ tại Phụ lục A.",
    )

    add_styled_table(
        doc,
        headers=["Mã nhóm", "Phân hệ chức năng", "Tóm tắt các yêu cầu chức năng trọng yếu", "Mã UC tương ứng"],
        rows=[
            [
                "FR-01",
                "Định danh, Bảo mật phiên & Hồ sơ người dùng",
                "Đăng ký tài khoản xác thực OTP (có cơ chế rollback khi lỗi hạ tầng); đăng nhập, làm mới token xoay vòng phát hiện tái sử dụng; quên mật khẩu OTP; quản lý sổ địa chỉ 34 tỉnh; quản lý danh sách phiên đăng nhập/thu hồi thiết bị khác và đổi email xác thực OTP kèm cảnh báo email cũ.",
                "UC-B01, UC-B02, UC-B10, UC-B12, UC-B19, UC-B26",
            ],
            [
                "FR-02",
                "Tìm kiếm tiếng Việt, Danh mục & Trải nghiệm Storefront",
                "Duyệt trang chủ/bộ sưu tập/trang nội dung của cửa hàng theo Host; tìm kiếm tiếng Việt đồng nhất có dấu – không dấu (Meilisearch + pgvector RRF); lọc theo giá/danh mục/đánh giá, gợi ý từ khóa, lưu lịch sử tìm kiếm; xem chi tiết sản phẩm, biến thể SKU, danh sách đánh giá có ảnh và lưu sản phẩm yêu thích.",
                "UC-B03, UC-B04, UC-B17, UC-B21..B25, UC-B27",
            ],
            [
                "FR-03",
                "Giỏ hàng, Khuyến mãi, Flash Sale & Vòng đời đơn hàng",
                "Giỏ hàng tách theo cửa hàng (Redis), kiểm tra tồn thực; săn Flash Sale giới hạn suất/người; lưu và áp dụng tối đa 06 tầng giảm giá (Flash Sale, giảm giá shop, voucher shop, voucher sàn, freeship, xu thưởng); đặt hàng COD/VietQR/ZaloPay; theo dõi lịch sử đơn, đổi địa chỉ trước khi gửi hàng, hủy đơn, yêu cầu đổi trả & khiếu nại, đánh giá sản phẩm.",
                "UC-B05..B09, UC-B13, UC-B15, UC-B16, UC-B18, UC-B20",
            ],
            [
                "FR-04",
                "Kênh Người Bán & Site Studio đa cửa hàng",
                "Đăng ký KYC gian hàng; quản lý sản phẩm, biến thể SKU, giá/tồn kho & nhập CSV hàng loạt; xác nhận đơn, tạo vận đơn, in nhãn PDF, xử lý đổi trả; thiết kế storefront bằng 8 mẫu JSON v2 (trình sửa trực quan ↔ trình sửa mã JSON), quản lý bộ sưu tập/trang CMS/ghi chú CRM, gắn tên miền riêng; tạo chương trình giảm giá/voucher & đăng ký Flash Sale; khai báo tài khoản ngân hàng (OTP + AES-GCM) và rút tiền.",
                "UC-S01..S18",
            ],
            [
                "FR-05",
                "Quản trị nền tảng, Kiểm duyệt & Kiểm toán",
                "Quản trị RBAC 6 vai trò / 56 capabilities; duyệt KYC shop và sản phẩm; quản lý danh mục, biểu phí sàn theo ngành hàng, từ khóa cấm; kiểm duyệt đánh giá & xử phạt vi phạm; tạm ngưng gian hàng theo cơ chế 2 người phê duyệt (maker-checker); giải quyết khiếu nại và tiếp nhận hàng đợi phiếu hỗ trợ AI (/admin/support); cấu hình cổng thanh toán/hãng vận chuyển; tra cứu nhật ký kiểm toán append-only.",
                "UC-A01..A16",
            ],
            [
                "FR-06",
                "Thanh toán Rust, Sổ cái ghi kép & Vận chuyển nội địa",
                "Khởi tạo thanh toán COD/VietQR/ZaloPay; tiếp nhận Webhook an toàn (HMAC, chống phát lại 300s, chống lặp 10x); hạch toán sổ cái ghi kép VND (Nợ = Có); ký quỹ 72h, đối soát lệch khớp, hoàn tiền và giải ngân chi trả; tính cước và tạo vận đơn GHN/GHTK/Mock có circuit breaker, ánh xạ địa chỉ 63→34 tỉnh, cập nhật trạng thái giao/hoàn hàng.",
                "UC-PAY01..08, UC-SHIP01..08",
            ],
            [
                "FR-07",
                "Chat thời gian thực, Trợ lý AI/RAG & Giám sát AIOps",
                "Chat WebSocket đa instance (Redis Pub/Sub), chống SSRF ảnh, trả lời tự động và gửi thông báo khi người nhận offline (UC-B14); Trợ lý AI SSE tư vấn RAG cô lập theo shop, gọi 6 công cụ bằng JWT user, tóm tắt đánh giá, gợi ý mô tả/trả lời cho người bán, chuyển tiếp CSKH (UC-AI12), guardrail 4 lớp & hạn mức quota; hệ thống Observability (Prometheus/Loki/Tempo/Grafana), AIOps Rust (z-score/EWMA, RCA, tự khắc phục dry-run), Helm K8s & sao lưu phục hồi.",
                "UC-B14, UC-AI01..AI14, UC-OPS01..09",
            ],
        ],
        col_widths=[1.7, 3.3, 7.6, 3.4],
        table_num="2.3",
        caption="Tổng hợp yêu cầu chức năng của hệ thống NexusMart theo 07 nhóm phân hệ",
        font_size=10.0,
        align_cols=["C", "L", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 2.4 Yêu cầu phi chức năng và quy tắc nghiệp vụ chính
    # ------------------------------------------------------------------
    add_h2(doc, "2.4. Yêu cầu phi chức năng và quy tắc nghiệp vụ chính")
    add_para(
        doc,
        "Bên cạnh tính đầy đủ về chức năng, một nền tảng thương mại điện tử đa cửa hàng tích hợp AI cần thỏa "
        "mãn các yêu cầu phi chức năng định lượng (Bảng 2.4) làm cơ sở nghiệm thu kiểm thử ở Chương IV, cùng "
        "tập quy tắc nghiệp vụ bất biến (Bảng 2.5) nhằm loại trừ sai lệch tài chính, gian lận và rò rỉ dữ liệu.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm NFR", "Chỉ tiêu yêu cầu", "Ngưỡng mục tiêu / Tiêu chí nghiệm thu"],
        rows=[
            ["Hiệu năng\n(Performance)", "Độ trễ tìm kiếm tiếng Việt (20.000 SP)", "p95 < 200 ms qua API Gateway; đồng bộ Outbox→Search < 5 giây."],
            ["Hiệu năng\n(Performance)", "Độ trễ đọc API & Checkout tải cao (200 VU)", "Đọc p95 < 300 ms; Checkout p95 < 1.000 ms; tỷ lệ lỗi 5xx = 0% ở cấu hình chuẩn."],
            ["Hiệu năng\n(Performance)", "Thời gian phản hồi Trợ lý AI (TTFT) & Chat WS", "AI SSE TTFT < 2 giây; Chat WS chịu tối thiểu 1.000 kết nối đồng thời trên 1 instance (0 lỗi/drop)."],
            ["Toàn vẹn &\nTin cậy", "Chống bán vượt tồn kho & Tính nguyên VND", "Flash Sale oversell = 0 dưới 1.000 yêu cầu đồng thời; toàn bộ số tiền lưu BIGINT/i64 VND; sổ cái bất biến SUM(debit) == SUM(credit)."],
            ["Toàn vẹn &\nTin cậy", "Giao tiếp bất đồng bộ & Phục hồi dữ liệu", "Transactional Outbox + Idempotent Consumer + DLQ không mất sự kiện; diễn tập phục hồi 100% số bảng và bản ghi từ bản sao lưu."],
            ["Bảo mật\n(Security)", "Xác thực, Mật khẩu, Mã hóa & Chống tấn công Web", "Argon2id lưu mật khẩu; JWT Ed25519 (15 phút) + refresh token xoay vòng phát hiện tái sử dụng; AES-256-GCM cho tài khoản NH/khóa vận chuyển; chống BOLA/IDOR, XSS, CSRF, SSRF; 100% container chạy UID non-root; 0 lỗ hổng npm audit."],
            ["An toàn AI\n(AI Safety)", "Cô lập dữ liệu, Đặc quyền & Chống Prompt Injection", "100% truy vấn RAG cô lập shop_id; 0% rò rỉ dữ liệu giữa các shop; Tool chỉ chạy với JWT người dùng; chặn 100% bộ kiểm thử Prompt Injection."],
            ["Quan sát &\nAIOps", "Khả năng quan sát 3 trụ cột & Phát hiện sự cố", "100% dịch vụ xuất Prometheus RED, JSON log có trace_id (đã che PII) và OTel trace về Tempo; AIOps phát hiện sự cố Chaos < 120 giây, độ chính xác RCA >= 80% và mặc định dry-run=true."],
            ["Khả năng mở rộng &\nTiếp cận", "Đa bản sao Kubernetes & Chuẩn WCAG", "14 Helm Chart hợp lệ lint + kubeconform, hỗ trợ HPA & rolling update không downtime; Site Template kiểm tra tương phản màu WCAG AA >= 4,5:1."],
        ],
        col_widths=[2.7, 4.4, 8.9],
        table_num="2.4",
        caption="Tổng hợp các yêu cầu phi chức năng (NFR) và tiêu chí nghiệm thu của NexusMart",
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
                "Mỗi tài khoản lưu bộ đếm cod_rejected_count (tăng khi giao COD thất bại do khách từ chối nhận). Nếu cod_rejected_count >= 3, hệ thống tự động vô hiệu hóa phương thức COD ở bước Checkout, bắt buộc thanh toán trước qua VietQR/ZaloPay.",
            ],
            [
                "BR-02",
                "Thứ tự áp dụng giảm giá 06 tầng",
                "Khi tính tổng tiền phải trả cho đơn hàng, hệ thống áp dụng cố định theo đúng thứ tự: (1) Giá Flash Sale → (2) Chương trình giảm giá cửa hàng → (3) Voucher cửa hàng → (4) Voucher nền tảng → (5) Voucher miễn phí vận chuyển → (6) Quy đổi xu thưởng (giới hạn phần trăm trần). Không cho phép tổng giảm giá làm tiền thanh toán âm.",
            ],
            [
                "BR-03",
                "Cơ chế ký quỹ 72 giờ & Rút tiền người bán",
                "Khi đơn chuyển COMPLETED, phần doanh thu sau phí chiết khấu ngành hàng (category_fee_schedules) nằm ở tài khoản ký quỹ (escrow) trong 72 giờ để dự phòng yêu cầu đổi trả/khiếu nại. Chỉ số dư đã giải ngân mới được tạo yêu cầu rút tiền kèm idempotency_key duy nhất về tài khoản ngân hàng đã xác thực OTP.",
            ],
            [
                "BR-04",
                "Chuẩn địa chỉ hành chính 34 tỉnh 2 cấp",
                "Áp dụng danh mục 34 tỉnh/thành phố và 3.321 phường/xã (2 cấp, bỏ cấp quận/huyện theo QĐ 19/2025/QĐ-TTg). Địa chỉ cũ 63 tỉnh được ánh xạ tự động thông qua bảng legacy_address_mappings trong dịch vụ shipping.",
            ],
            [
                "BR-05",
                "Kiểm duyệt 02 người (Maker-Checker) khi tạm ngưng shop",
                "Thao tác tạm ngưng hoạt động một cửa hàng (ảnh hưởng trực tiếp đến storefront và đơn hàng) phải đi qua bảng shop_suspension_approvals yêu cầu hai quản trị viên khác nhau khởi tạo và phê duyệt; đồng thời ghi dấu vết bất biến vào audit_logs.",
            ],
            [
                "BR-06",
                "Hạn mức, Cô lập & Đặc quyền Trợ lý AI",
                "Mỗi cửa hàng/người dùng bị giới hạn hạn mức 50.000 token/ngày và trần chi phí 500.000 VND/ngày kiểm soát nguyên tử qua Redis. Trợ lý AI tuyệt đối không có công cụ tự thanh toán, tự hủy đơn không có xác nhận người dùng hoặc truy vấn SQL trực tiếp; mọi phiên bản chuyển tiếp CSKH sẽ khóa tạm phản hồi AI (handoff lock).",
            ],
        ],
        col_widths=[1.8, 3.8, 10.4],
        table_num="2.5",
        caption="Các quy tắc nghiệp vụ cốt lõi (Business Rules) được ràng buộc ở tầng dịch vụ và CSDL",
        font_size=10.0,
        align_cols=["C", "L", "L"],
    )

    # ------------------------------------------------------------------
    # 2.5 Biểu đồ Use Case tổng quát
    # ------------------------------------------------------------------
    add_h2(doc, "2.5. Biểu đồ Use Case tổng quát")
    add_para(
        doc,
        "Hình 2.1 mô tả bức tranh tổng quát các nhóm ca sử dụng của toàn hệ thống NexusMart cùng mối quan hệ "
        "tương tác giữa 04 nhóm tác nhân người dùng (Khách/Người mua, Người bán, Quản trị nền tảng 6 vai trò, "
        "Kỹ sư vận hành Ops/SRE) và các hệ thống ngoại vi (Cổng thanh toán, Hãng vận chuyển, LLM/Embedding, "
        "Email/Telegram). Các quan hệ <<include>> nhấn mạnh những luồng bắt buộc đi kèm (như Xác thực JWT khi "
        "đặt hàng hoặc kiểm tra RBAC/Audit Log khi quản trị), còn <<extend>> thể hiện các nhánh mở rộng tùy "
        "ngữ cảnh (như chuyển tiếp CSKH từ Trợ lý AI hay yêu cầu đổi trả khi đơn đã giao).",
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
        "Để tránh dàn trải toàn bộ 100 Use Case vào thân báo cáo, mục này trình bày 03 biểu đồ Use Case phân "
        "rã theo 03 vai trò trọng tâm (Người mua – Hình 2.2, Người bán – Hình 2.3 và Quản trị nền tảng – Hình "
        "2.4), kèm theo 12 bảng đặc tả chi tiết theo mẫu chuẩn 09 dòng cho các Use Case cốt lõi, đặc thù nhất "
        "của nền tảng. Danh mục đầy đủ 100 Use Case được lưu tra cứu tại Phụ lục A.",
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

    add_h3(doc, "2.6.2. Đặc tả chi tiết 12 Use Case cốt lõi")
    add_para(
        doc,
        "Các bảng từ Bảng 2.6 đến Bảng 2.17 đặc tả chi tiết 12 Use Case đại diện cho toàn bộ các điểm nhấn "
        "nghiệp vụ và kỹ thuật của NexusMart: từ xác thực an toàn, tìm kiếm lai tiếng Việt, Checkout Saga & "
        "Flash Sale, sổ cái thanh toán Rust, đổi trả/khiếu nại, quản lý SKU/CSV, Site Studio, rút tiền người "
        "bán, chat offline, Trợ lý AI/handoff CSKH cho đến giám sát AIOps.",
    )

    # 1. UC-B01
    add_usecase_spec_table(
        doc,
        table_num="2.6",
        uc_title="UC-B01 – Đăng ký tài khoản và xác thực OTP",
        actor="Khách vãng lai (Người mua hoặc Người bán đăng ký mới), Hệ thống Email (Mailpit).",
        trigger="Người dùng mở trang /register trên storefront hoặc host nền tảng và gửi biểu mẫu đăng ký.",
        precondition="Email chưa tồn tại ở trạng thái kích hoạt (ACTIVE) trong user_db; dịch vụ user, Redis và NATS sẵn sàng.",
        min_guarantee="Nếu gửi OTP hoặc phát sự kiện NATS lỗi, hệ thống tự động rollback bản ghi PENDING_VERIFICATION và khóa OTP Redis để tránh kẹt email đăng ký lại.",
        postcondition="Tài khoản chuyển trạng thái ACTIVE, người dùng nhận cặp Access JWT (Ed25519, 15 phút) và Refresh Token lưu trong cookie HttpOnly.",
        main_flow=(
            "1. Người dùng nhập họ tên, email, mật khẩu (tối thiểu 8 ký tự có chữ hoa, chữ thường, số) và chọn vai trò.\n"
            "2. Web BFF kiểm tra hợp lệ phía client/server rồi chuyển tiếp POST /v1/auth/register tới Gateway → dịch vụ user.\n"
            "3. Dịch vụ user kiểm tra trùng email, băm mật khẩu bằng Argon2id, tạo bản ghi users ở trạng thái PENDING_VERIFICATION.\n"
            "4. Dịch vụ user sinh mã OTP 6 chữ số, lưu khóa có TTL 5 phút trên Redis và phát sự kiện user.otp_requested lên NATS JetStream (tự phục hồi stream NEXUSMART nếu thiếu).\n"
            "5. Dịch vụ notification tiêu thụ sự kiện idempotent và gửi email chứa mã OTP.\n"
            "6. Người dùng nhập mã OTP tại màn hình xác thực; dịch vụ user đối chiếu hằng thời gian, chuyển trạng thái ACTIVE và cấp phiên đăng nhập."
        ),
        alt_flow=(
            "A1. Người dùng yêu cầu gửi lại OTP (ResendOTP): kiểm tra giới hạn tần suất (cooldown) trên Redis trước khi sinh mã mới.\n"
            "A2. Email từng tồn tại nhưng đang ở trạng thái PENDING_VERIFICATION và đã hết hạn: cho phép ghi đè tạo lại mã OTP mới."
        ),
        exception_flow=(
            "E1. Email đã thuộc tài khoản ACTIVE → trả HTTP 409 Conflict kèm thông báo rõ ràng.\n"
            "E2. Redis hoặc NATS gặp sự cố khi lưu/phát OTP → dịch vụ user thực thi rollback xóa bản ghi users vừa tạo và trả mã lỗi dịch vụ tạm gián đoạn để người dùng thử lại ngay không bị báo trùng email.\n"
            "E3. Nhập sai OTP quá 5 lần hoặc quá hạn 5 phút → vô hiệu hóa mã OTP, yêu cầu gửi lại."
        ),
    )

    # 2. UC-B02 / UC-B19
    add_usecase_spec_table(
        doc,
        table_num="2.7",
        uc_title="UC-B02 & UC-B19 – Đăng nhập, quản lý phiên thiết bị và đổi email xác thực OTP",
        actor="Người mua / Người bán / Quản trị viên đã có tài khoản ACTIVE.",
        trigger="Người dùng đăng nhập tại /login hoặc truy cập tab Bảo mật tại /account để quản lý phiên và đổi email.",
        precondition="Tài khoản ở trạng thái ACTIVE, không bị khóa; host truy cập hợp lệ với vai trò tương ứng.",
        min_guarantee="Mật khẩu không bao giờ bị ghi log; nếu phát hiện tái sử dụng Refresh Token đã thu hồi, toàn bộ family phiên bị thu hồi lập tức.",
        postcondition="Phiên mới được tạo trong refresh_tokens (có thông tin thiết bị/IP); hoặc phiên khác bị thu hồi; hoặc email được cập nhật sau khi xác thực OTP và gửi cảnh báo về email cũ.",
        main_flow=(
            "1. Người dùng gửi email và mật khẩu; dịch vụ user xác minh băm Argon2id, tạo cặp Access JWT (15 phút, ký Ed25519) và Refresh Token (7 ngày, lưu băm SHA-256 cùng family_id trong refresh_tokens).\n"
            "2. Web BFF đặt cookie HttpOnly, SameSite=Lax gắn chặt host hiện tại (không dùng chung giữa các storefront).\n"
            "3. Khi Access JWT hết hạn, BFF tự gọi RefreshToken xoay vòng (rotation): đánh dấu token cũ đã thay thế (replaced_by_id) và cấp cặp token mới cùng family_id.\n"
            "4. Tại trang /account, người dùng xem danh sách các phiên đang hoạt động (ListSessions), chọn thu hồi từng phiên hoặc thu hồi toàn bộ thiết bị khác (RevokeOtherSessions).\n"
            "5. Khi chọn đổi email (RequestEmailChange), người dùng nhập mật khẩu hiện tại và email mới → nhận OTP tại email mới → gọi ConfirmEmailChange để cập nhật email và gửi email cảnh báo bảo mật tới địa chỉ email cũ."
        ),
        alt_flow=(
            "A1. Người dùng nhấn Đăng xuất (Logout): thu hồi Refresh Token hiện tại trong user_db và xóa sạch cookie phiên tại BFF."
        ),
        exception_flow=(
            "E1. Sai mật khẩu hoặc email không tồn tại → trả thông báo chung không tiết lộ tài khoản tồn tại, áp dụng rate limit chống dò mật khẩu.\n"
            "E2. Refresh Token đã dùng bị gửi lại (dấu hiệu đánh cắp token) → thu hồi toàn bộ các token cùng family_id và buộc đăng nhập lại.\n"
            "E3. Email mới đã tồn tại hoặc OTP đổi email sai/hết hạn → từ chối cập nhật, giữ nguyên email cũ."
        ),
    )

    # 3. UC-B03
    add_usecase_spec_table(
        doc,
        table_num="2.8",
        uc_title="UC-B03 – Tìm kiếm sản phẩm tiếng Việt lai (Meilisearch + pgvector RRF)",
        actor="Khách vãng lai / Người mua trên Storefront cửa hàng.",
        trigger="Người mua nhập từ khóa vào thanh tìm kiếm hoặc áp bộ lọc danh mục, khoảng giá, sắp xếp trên storefront.",
        precondition="Sản phẩm đã được duyệt (APPROVED) và đồng bộ sang Meilisearch cùng vector 256 chiều trong search_db.",
        min_guarantee="Kết quả chỉ chứa sản phẩm thuộc đúng shop_id của Host hiện tại; nếu 1 trong 2 bộ máy (Meilisearch hoặc pgvector) lỗi, bộ máy còn lại tự suy giảm mượt và vẫn trả kết quả.",
        postcondition="Hiển thị danh sách sản phẩm khớp ngữ nghĩa và từ khóa (kèm facet số lượng) và ghi nhận lịch sử tìm kiếm cho người mua đã đăng nhập.",
        main_flow=(
            "1. Người mua gõ từ khóa tiếng Việt có dấu hoặc không dấu (ví dụ: \"ao len dan tay\" hoặc \"áo len đan tay\").\n"
            "2. Web BFF tự động bổ sung shop_id cố định từ HTTP Host rồi gọi GET /v1/search qua API Gateway.\n"
            "3. Dịch vụ search chuẩn hóa chuỗi tiếng Việt (đ/Đ → d, bỏ dấu NFD song song giữ bản gốc) và gửi đồng thời hai truy vấn: toàn văn kèm bộ lọc trên Meilisearch và truy vấn vector gần nhất (HNSW) trên search_db (pgvector).\n"
            "4. Kết quả hai nguồn được hợp nhất thứ hạng bằng thuật toán Reciprocal Rank Fusion (RRF với k=60) theo công thức điểm tổng hợp nghịch đảo thứ hạng.\n"
            "5. Hệ thống trả danh sách sản phẩm, khoảng giá min/max, ảnh đại diện, tổng số bản ghi và bộ facet về giao diện trong < 200 ms."
        ),
        alt_flow=(
            "A1. Người mua đang gõ: gọi API Suggest trả gợi ý hoàn thành từ khóa tức thời.\n"
            "A2. Trợ lý AI tìm sản phẩm tương tự: gọi trực tiếp gRPC SimilarProducts kèm bộ lọc cứng shop_id."
        ),
        exception_flow=(
            "E1. Không có sản phẩm khớp → hiển thị trạng thái rỗng kèm gợi ý xóa bộ lọc.\n"
            "E2. Dịch vụ Embedding/pgvector chậm hoặc timeout → tự động chuyển về kết quả Meilisearch thuần và ghi cảnh báo metric."
        ),
    )

    # 4. UC-B06 / UC-B16
    add_usecase_spec_table(
        doc,
        table_num="2.9",
        uc_title="UC-B06 & UC-B16 – Đặt hàng Checkout Saga và mua hàng Flash Sale",
        actor="Người mua (đã đăng nhập), Các dịch vụ order, product, promotion, shipping, payment, cart.",
        trigger="Người mua chọn sản phẩm từ giỏ hàng, nhập địa chỉ giao hàng, áp mã khuyến mãi/xu, chọn phương thức thanh toán và nhấn Đặt hàng.",
        precondition="Giỏ hàng có ít nhất 1 SKU hợp lệ thuộc cửa hàng hiện tại; người mua có địa chỉ nhận hàng chuẩn 34 tỉnh; header Idempotency-Key được gửi kèm.",
        min_guarantee="Không xảy ra bán vượt tồn kho (oversell = 0) hay tạo đơn trùng lặp; mọi lỗi giữa chừng đều kích hoạt bù trừ trả tồn kho và suất Flash Sale/voucher.",
        postcondition="Tạo bản ghi checkout_groups và orders tương ứng, trừ tồn kho/suất khuyến mãi, xóa món đã mua khỏi giỏ hàng Redis và trả thông tin thanh toán.",
        main_flow=(
            "1. Web BFF gửi POST /v1/checkout kèm Idempotency-Key và shop_id của host tới dịch vụ order.\n"
            "2. Dịch vụ order kiểm tra checkout_groups theo (buyer_id, idempotency_key); nếu đã tồn tại thì trả ngay response_snapshot_json (idempotent).\n"
            "3. Gọi gRPC shipping.CalculateFee tính cước vận chuyển theo trọng lượng và mã tỉnh/xã 2 cấp.\n"
            "4. Gọi gRPC product.ReserveStock dùng Optimistic Locking (cột version) để giữ tồn kho (tách bạch tồn thường và flash_sale_reserved_stock).\n"
            "5. Gọi gRPC promotion.ReservePromotion thực thi Lua script nguyên tử trên Redis để giữ suất Flash Sale, lượt voucher và xu thưởng theo đúng thứ tự giảm giá 6 tầng.\n"
            "6. Lưu checkout_groups, orders, order_items và outbox_events (order.created) trong cùng 1 transaction PostgreSQL.\n"
            "7. Gọi gRPC payment.CreatePayment (Rust) tạo phiên COD hoặc VietQR/ZaloPay, sau đó xóa các SKU đã đặt khỏi giỏ hàng Redis và trả kết quả."
        ),
        alt_flow=(
            "A1. Đơn thanh toán COD: kiểm tra quy tắc BR-01 (cod_rejected_count < 3); nếu đạt, đơn chuyển thẳng trạng thái PENDING_CONFIRM chờ người bán xác nhận."
        ),
        exception_flow=(
            "E1. Hết suất Flash Sale hoặc xung đột Optimistic Lock tồn kho → trả HTTP 409 Conflict, không tạo đơn.\n"
            "E2. Bước ReservePromotion hoặc CreatePayment thất bại → Bộ điều phối Saga tự động gọi ngược product.ReleaseStock và promotion.ReleasePromotion (và ghi Watchdog nếu bù trừ tạm lỗi để thử lại).\n"
            "E3. Đơn VietQR quá hạn 15 phút chưa thanh toán → tác vụ quét tự động hủy đơn và giải phóng tồn kho + voucher."
        ),
    )

    # 5. UC-PAY01 / UC-PAY02
    add_usecase_spec_table(
        doc,
        table_num="2.10",
        uc_title="UC-PAY01 & UC-PAY02 – Thanh toán trực tuyến (VietQR/ZaloPay), Webhook và Sổ cái ghi kép",
        actor="Người mua, Cổng thanh toán bên ngoài (VietQR/ZaloPay hoặc bộ giả lập Mock).",
        trigger="Người mua hoàn tất bước Checkout trực tuyến và quét mã QR / chuyển khoản; cổng thanh toán gửi Webhook xác nhận.",
        precondition="Bản ghi payments tồn tại ở trạng thái pending và chưa quá hạn expires_at; cấu hình secret webhook hợp lệ (fail-fast nếu production dùng khóa mock).",
        min_guarantee="Webhook gửi lặp 10 lần chỉ hạch toán đúng 01 lần (UNIQUE provider_tx_id); sổ cái luôn cân bằng SUM(debit_vnd) == SUM(credit_vnd) với số nguyên VND.",
        postcondition="Giao dịch thanh toán chuyển succeeded, ghi cặp bút toán Nợ/Có vào ledger_entries, phát sự kiện payment.succeeded cập nhật đơn hàng và đẩy SSE báo thành công lên trình duyệt.",
        main_flow=(
            "1. Dịch vụ payment (Rust) sinh mã giao dịch duy nhất provider_order_code, tạo mã QR VietQR hoặc đường dẫn ZaloPay v2 kèm thời hạn 15 phút.\n"
            "2. Giao diện người mua hiển thị mã QR và mở kênh SSE lắng nghe cập nhật trạng thái thời gian thực.\n"
            "3. Khi người mua thanh toán thành công, cổng thanh toán gửi POST /webhooks/{vietqr|zalopay} kèm chữ ký HMAC và dấu thời gian.\n"
            "4. Dịch vụ payment xác minh chữ ký bằng so sánh hằng thời gian (constant-time), kiểm tra cửa sổ chống phát lại (replay <= 300 giây) và đối chiếu số tiền thanh toán.\n"
            "5. Trong 1 transaction PostgreSQL SERIALIZABLE/ACID: chèn webhook_events (UNIQUE provider_tx_id), cập nhật payments.status='succeeded', ghi cặp bút toán Nợ (Tiền vào nền tảng) – Có (Phải trả đơn hàng) vào ledger_entries và chèn outbox_events (payment.succeeded).\n"
            "6. Outbox relay phát sự kiện lên NATS → dịch vụ order chuyển đơn sang PENDING_CONFIRM và trình duyệt nhận SSE chuyển trang thành công."
        ),
        alt_flow=(
            "A1. Webhook gửi trùng lặp (retry từ cổng thanh toán): va chạm UNIQUE provider_tx_id → trả HTTP 200 OK ngay lập tức, không ghi trùng bút toán."
        ),
        exception_flow=(
            "E1. Chữ ký HMAC không hợp lệ hoặc timestamp lệch > 300 giây → từ chối HTTP 401/400 và ghi log bảo mật.\n"
            "E2. Số tiền nhận được không khớp amount_vnd của đơn hàng → đánh dấu webhook_events='mismatched' và đẩy vào hàng đợi reconciliation_queue cho kế toán xử lý (UC-A14).\n"
            "E3. Thanh toán đến muộn sau khi đơn đã hết hạn/hủy → đánh dấu 'late_refund_queued' để kích hoạt quy trình hoàn tiền."
        ),
    )

    # 6. UC-B09 / UC-S10 / UC-A05
    add_usecase_spec_table(
        doc,
        table_num="2.11",
        uc_title="UC-B09, UC-S10 & UC-A05 – Yêu cầu đổi trả hàng, hoàn tiền (Refund Saga) và phân xử khiếu nại",
        actor="Người mua, Người bán, Quản trị viên CSKH (vai trò cskh/admin).",
        trigger="Người mua gửi yêu cầu trả hàng/hoàn tiền kèm ảnh bằng chứng khi đơn ở trạng thái DELIVERED trong cửa sổ cho phép.",
        precondition="Đơn hàng đã giao thành công (DELIVERED), chưa quá thời hạn đổi trả 72 giờ và chưa giải ngân ký quỹ.",
        min_guarantee="Không thể hoàn tiền vượt số tiền thực trả của đơn hàng; trạng thái hoàn tiền luôn nhất quán giữa order_db và sổ cái payment_db.",
        postcondition="Yêu cầu đổi trả được giải quyết (chấp thuận hoàn tiền hoặc từ chối có lý do); nếu hoàn tiền, Refund Saga trả lại tiền/xu, hoàn tồn kho và ghi bút toán đảo vào sổ cái.",
        main_flow=(
            "1. Người mua tải ảnh/mô tả lỗi sản phẩm lên SeaweedFS và gửi yêu cầu đổi trả (tạo bản ghi return_requests='PENDING').\n"
            "2. Hệ thống tạm đóng băng lịch giải ngân ký quỹ 72 giờ cho đơn hàng này và gửi thông báo cho Người bán.\n"
            "3. Người bán xem bằng chứng trong Kênh Người Bán và chọn Chấp thuận yêu cầu.\n"
            "4. Dịch vụ shipping tạo vận đơn trả hàng (UC-SHIP08); khi Người bán xác nhận đã nhận lại hàng hoàn, dịch vụ order kích hoạt Refund Saga.\n"
            "5. Refund Saga gọi gRPC payment.CreateRefund (ghi bút toán hoàn tiền vào sổ cái Rust), hoàn xu thưởng qua promotion và hoàn tồn kho về product (nếu hàng còn nguyên vẹn).\n"
            "6. Đơn hàng chuyển trạng thái REFUNDED và gửi email/thông báo xác nhận cho cả hai bên."
        ),
        alt_flow=(
            "A1. Người bán từ chối yêu cầu đổi trả: Người mua có quyền nhấn Khiếu nại lên nền tảng (tạo bản ghi bảng complaints).\n"
            "A2. CSKH xem toàn bộ lịch sử đơn, chat và bằng chứng rồi ra phán quyết (chấp nhận hoàn tiền hoặc giữ nguyên kết quả giao dịch) và ghi audit_logs."
        ),
        exception_flow=(
            "E1. Đơn hàng đã quá hạn đổi trả hoặc đã hoàn tất giải ngân → từ chối tạo yêu cầu đổi trả mới.\n"
            "E2. Bước hoàn tiền qua cổng thanh toán tạm lỗi → lưu trạng thái pending_refund và tự động thử lại qua worker đối soát."
        ),
    )

    # 7. UC-S02 / UC-S13
    add_usecase_spec_table(
        doc,
        table_num="2.12",
        uc_title="UC-S02 & UC-S13 – Quản lý sản phẩm biến thể SKU và nhập hàng loạt bằng CSV",
        actor="Người bán (shop đã duyệt KYC), Quản trị kiểm duyệt (moderator).",
        trigger="Người bán tạo mới/cập nhật sản phẩm thủ công hoặc tải tệp CSV danh mục lên trang /seller/products.",
        precondition="Người bán có shop_id ở trạng thái ACTIVE; tệp CSV tuân thủ mẫu cột chuẩn (tên SP, danh mục, mã SKU, giá VND, tồn kho, cân nặng).",
        min_guarantee="Mọi thao tác sửa tồn kho/giá lưu lịch sử (stock_history, sku_price_history); dòng CSV lỗi không làm hỏng các dòng hợp lệ khác.",
        postcondition="Sản phẩm và các biến thể SKU được lưu trong product_db; sau khi duyệt, Outbox phát sự kiện đồng bộ tức thời sang dịch vụ search.",
        main_flow=(
            "1. Người bán tạo sản phẩm gồm thông tin chung, ảnh (tải lên SeaweedFS), danh mục và danh sách biến thể SKU (màu sắc, kích cỡ, giá nguyên VND, tồn kho, trọng lượng).\n"
            "2. Đối với nhập hàng loạt (UC-S13), người bán tải tệp CSV; dịch vụ product tạo bản ghi product_import_jobs, phân tích từng dòng vào product_import_rows và kiểm tra từng ràng buộc (giá > 0, danh mục tồn tại, không chứa từ khóa cấm trong banned_keywords).\n"
            "3. Các sản phẩm hợp lệ được tạo ở trạng thái PENDING chờ kiểm duyệt viên (moderator) phê duyệt.\n"
            "4. Khi sản phẩm chuyển APPROVED, dịch vụ product ghi sự kiện product.updated vào outbox_events trong cùng transaction.\n"
            "5. Dịch vụ search tiêu thụ sự kiện từ NATS, cập nhật chỉ mục Meilisearch và tính vector nhúng lưu vào product_embeddings."
        ),
        alt_flow=(
            "A1. Người bán cập nhật nhanh giá hoặc tồn kho SKU đang bán: áp dụng kiểm tra version (optimistic locking) và đồng bộ lại min_price_vnd/max_price_vnd của sản phẩm cha."
        ),
        exception_flow=(
            "E1. Tên hoặc mô tả sản phẩm chứa từ khóa cấm (banned_keywords) → chặn lưu/duyệt và báo rõ từ khóa vi phạm.\n"
            "E2. Một số dòng trong CSV sai định dạng → ghi chi tiết lỗi từng dòng vào product_import_rows để người bán tải báo cáo lỗi sửa lại mà không hủy các dòng hợp lệ."
        ),
    )

    # 8. UC-S12
    add_usecase_spec_table(
        doc,
        table_num="2.13",
        uc_title="UC-S12 – Thiết kế Website cửa hàng (Site Studio 8 mẫu JSON v2) và gắn tên miền riêng",
        actor="Người bán (chủ cửa hàng), Hệ thống DNS (khi xác thực custom domain).",
        trigger="Người bán mở /seller/site để chọn mẫu giao diện, chỉnh sửa bố cục/màu sắc và nhấn Xuất bản.",
        precondition="Cửa hàng đã được kích hoạt; cấu hình JSON tuân thủ lược đồ Declarative Theme JSON v2 (ADR-0001).",
        min_guarantee="Chặn 100% mã độc XSS, thẻ SVG nguy hiểm, URL SSRF nội bộ và khóa JSON trùng lặp; phiên bản đang xuất bản vẫn ổn định ngay cả khi bản nháp đang chỉnh sửa dở.",
        postcondition="Tạo phiên bản bất biến mới trong site_versions, cập nhật sites.published_version_id và hiển thị tức thì trên storefront của cửa hàng.",
        main_flow=(
            "1. Người bán chọn 1 trong 8 mẫu giao diện chuẩn (6 mẫu nền sáng, 2 mẫu nền tối sport-active và luxury-maison) phủ đủ 5 trang của storefront.\n"
            "2. Người bán tùy chỉnh logo, bảng màu, font chữ (5 Google Fonts chuẩn), banner, các khối nội dung qua trình sửa trực quan hoặc chuyển sang trình sửa mã JSON (đồng bộ 2 chiều, báo lỗi chính xác theo Dòng/Cột).\n"
            "3. Khi lưu bản nháp hoặc Xuất bản, bộ kiểm định của dịch vụ user kiểm tra tiền giải mã: kích thước <= 128 KiB, độ sâu JSON <= 8, cấm trùng khóa, chặn giao thức javascript:/data:/IP nội bộ (chống XSS/SSRF) và kiểm tra độ tương phản màu WCAG AA >= 4,5:1.\n"
            "4. Hệ thống lưu bản chụp bất biến vào site_versions và cập nhật con trỏ published_version_id trên bảng sites.\n"
            "5. Nếu gắn tên miền riêng, người bán thêm bản ghi tên miền vào bảng domains, nhận mã TXT xác thực DNS và kích hoạt định tuyến Host sau khi kiểm tra thành công."
        ),
        alt_flow=(
            "A1. Người bán xem lịch sử các bản đã xuất bản và chọn Khôi phục (Rollback) về một site_versions cũ chỉ bằng 1 thao tác."
        ),
        exception_flow=(
            "E1. JSON vi phạm lược đồ, vượt 128 KiB hoặc chứa URL nội bộ (.local / 127.0.0.1 / 169.254.x.x) → từ chối lưu với mã lỗi 400 và chỉ rõ đường dẫn trường lỗi.\n"
            "E2. Màu chữ và màu nền không đạt tỷ lệ tương phản WCAG AA 4,5:1 → cảnh báo và yêu cầu điều chỉnh trước khi xuất bản."
        ),
    )

    # 9. UC-PAY05 / UC-S17
    add_usecase_spec_table(
        doc,
        table_num="2.14",
        uc_title="UC-PAY05 & UC-S17 – Khai báo tài khoản ngân hàng (OTP + AES-GCM) và chi trả người bán",
        actor="Người bán, Quản trị viên Kế toán (accountant).",
        trigger="Người bán khai báo tài khoản nhận tiền tại /seller/finance hoặc gửi yêu cầu rút tiền từ số dư khả dụng.",
        precondition="Cửa hàng đã duyệt KYC; khi rút tiền, số dư khả dụng (đã qua 72 giờ ký quỹ) phải >= số tiền yêu cầu.",
        min_guarantee="Số tài khoản ngân hàng luôn được mã hóa AES-256-GCM trong CSDL và chỉ hiển thị dạng che (masked); không bao giờ chi trả vượt số dư khả dụng hoặc giải ngân trùng lặp.",
        postcondition="Tài khoản ngân hàng được lưu an toàn; yêu cầu rút tiền được kế toán duyệt, ghi bút toán giảm nợ phải trả người bán và gửi thông báo kết quả.",
        main_flow=(
            "1. Người bán nhập tên ngân hàng, chủ tài khoản, số tài khoản và yêu cầu gửi mã OTP xác thực về email chủ shop.\n"
            "2. Sau khi xác minh OTP thành công, dịch vụ user mã hóa số tài khoản bằng AES-256-GCM và lưu vào shop_bank_accounts (chỉ trả ra số đã che 4 số cuối).\n"
            "3. Khi có số dư khả dụng từ các đơn đã hết thời hạn ký quỹ 72 giờ, người bán tạo yêu cầu rút tiền kèm idempotency_key tới dịch vụ payment (Rust).\n"
            "4. Dịch vụ payment kiểm tra số dư khả dụng trong sổ cái, tạm khóa khoản rút và tạo bản ghi seller_payouts='pending'.\n"
            "5. Kế toán (accountant) kiểm tra đối soát trên /admin/reconciliation và bấm Phê duyệt chi trả.\n"
            "6. Dịch vụ payment cập nhật seller_payouts='completed', hạch toán cặp bút toán chi trả trong ledger_entries và phát sự kiện payment.payout_decided qua Outbox để gửi thông báo cho Người bán."
        ),
        alt_flow=(
            "A1. Kế toán từ chối yêu cầu rút tiền kèm lý do (ví dụ sai thông tin chủ tài khoản): hệ thống hoàn trả khoản tạm khóa về lại số dư khả dụng của shop và thông báo cho Người bán."
        ),
        exception_flow=(
            "E1. OTP sai/hết hạn khi khai báo ngân hàng → từ chối lưu thông tin tài khoản.\n"
            "E2. Số tiền rút vượt quá số dư khả dụng hoặc trùng idempotency_key → từ chối HTTP 400/409, bảo toàn sổ cái."
        ),
    )

    # 10. UC-B14
    add_usecase_spec_table(
        doc,
        table_num="2.15",
        uc_title="UC-B14 – Chat thời gian thực WebSocket và thông báo khi người nhận offline",
        actor="Người mua, Người bán, Dịch vụ chat, notification và Redis Pub/Sub.",
        trigger="Người mua mở khung chat trên storefront hoặc Người bán phản hồi trong /seller/chat.",
        precondition="Người dùng đã đăng nhập hợp lệ; hội thoại gắn cố định cặp (buyer_id, shop_id).",
        min_guarantee="Không lộ JWT trên query string (chỉ dùng ws-ticket dùng 1 lần); tin nhắn không mất thứ tự nhờ khóa seq BIGSERIAL; người nhận offline vẫn nhận được thông báo qua dịch vụ notification.",
        postcondition="Tin nhắn lưu bền vững trong chat_messages, phát tức thời qua Redis Pub/Sub tới mọi instance đang phục vụ người nhận (nếu online) hoặc phát sự kiện chat.message_created (nếu offline).",
        main_flow=(
            "1. Trình duyệt gọi API lấy vé kết nối dùng 1 lần (ws-ticket, TTL ngắn lưu Redis) rồi mở kết nối WebSocket qua API Gateway tới dịch vụ chat.\n"
            "2. Khi kết nối thiết lập, dịch vụ chat đăng ký trạng thái hiện diện (presence) đa replica trên Redis và subscribe kênh hội thoại tương ứng.\n"
            "3. Người gửi soạn tin nhắn văn bản hoặc đính kèm ảnh (URL ảnh được kiểm tra chặt chống SSRF) kèm client_msg_id chống gửi trùng.\n"
            "4. Dịch vụ chat lưu tin nhắn vào chat_messages (cấp số thứ tự seq tăng dần), đồng thời kiểm tra sự hiện diện Redis của người nhận.\n"
            "5. Nếu người nhận đang online ở bất kỳ bản sao nào: phát qua Redis Pub/Sub đẩy thẳng xuống WebSocket trong vài mili-giây.\n"
            "6. Nếu người nhận đang offline: chèn sự kiện chat.message_created vào bảng outbox_events của chat_db (trong cùng transaction) để relay lên NATS JetStream (subject chat.>) → dịch vụ notification tạo thông báo trong ứng dụng/email."
        ),
        alt_flow=(
            "A1. Người bán bật tin nhắn trả lời tự động (chat_shop_auto_replies): hệ thống tự chèn tin nhắn phản hồi mẫu đánh dấu is_auto_reply=true.\n"
            "A2. Mất mạng tạm thời và kết nối lại: client đồng bộ các tin nhắn bị lỡ bằng tham số con trỏ after=last_seq."
        ),
        exception_flow=(
            "E1. Vé ws-ticket hết hạn hoặc đã sử dụng → từ chối bắt tay WebSocket (401).\n"
            "E2. Người dùng cố truy cập hội thoại không thuộc shop_id/user_id của mình → chặn lỗi 403 (chống BOLA)."
        ),
    )

    # 11. UC-AI01 / UC-AI03 / UC-AI12
    add_usecase_spec_table(
        doc,
        table_num="2.16",
        uc_title="UC-AI01, UC-AI03 & UC-AI12 – Trợ lý AI tư vấn RAG, gọi Tool bằng JWT và chuyển tiếp CSKH",
        actor="Người mua trên Storefront, Nhân viên CSKH (/admin/support).",
        trigger="Người mua gửi câu hỏi trong khung Trợ lý AI (ví dụ: tìm sản phẩm, hỏi trạng thái đơn hàng hoặc đề nghị gặp nhân viên hỗ trợ).",
        precondition="Người mua truy cập storefront hợp lệ (có shop_id từ Host); hạn mức quota AI trong ngày của shop chưa vượt trần.",
        min_guarantee="100% ngữ cảnh RAG cô lập theo shop_id; mọi Tool chỉ chuyển tiếp JWT của chính người dùng (0 quyền ngầm); chặn triệt để Prompt Injection qua 4 lớp Guardrail và che PII trước khi lưu log.",
        postcondition="Trả lời câu hỏi theo luồng SSE streaming có trích dẫn sản phẩm/chính sách thực tế; nếu chuyển tiếp CSKH, tạo phiếu mở trong assistant_handoff_tickets và khóa phản hồi AI tạm thời.",
        main_flow=(
            "1. Người mua gửi câu hỏi tới Web BFF → API Gateway → dịch vụ assistant (kèm JWT user nếu đã đăng nhập và shop_id cố định từ Host).\n"
            "2. Dịch vụ assistant kiểm tra hạn mức quota nguyên tử qua Redis Lua (50.000 token/ngày, 500.000 VND/ngày) và chạy Lớp Guardrail 1 kiểm tra Prompt Injection trên đầu vào.\n"
            "3. Gọi gRPC search.HybridSearch/SimilarProducts với bộ lọc cứng shop_id để truy xuất sản phẩm thực tế và kho chính sách của cửa hàng (RAG).\n"
            "4. Nếu người dùng hỏi thông tin cá nhân (trạng thái đơn, thêm giỏ hàng), AI gọi đúng 01 trong 06 công cụ được phép bằng cách chuyển tiếp nguyên trạng JWT của người dùng lên API Gateway (không tự sinh SQL, không tự checkout).\n"
            "5. Dữ liệu trả về từ công cụ/RAG đi qua Lớp Guardrail chống Indirect Injection và lọc đầu ra che PII/secret rồi phát luồng SSE (token-by-token) về trình duyệt.\n"
            "6. Khi khách yêu cầu gặp nhân viên thật hoặc tình huống nhạy cảm (tranh chấp/lỗi nặng), công cụ handoff_to_agent tạo phiếu trong assistant_handoff_tickets kèm bản tóm tắt ngữ cảnh; đội CSKH mở /admin/support để tiếp nhận, phân công và đóng phiếu."
        ),
        alt_flow=(
            "A1. Người mua là khách chưa đăng nhập hỏi tra cứu đơn hàng: Trợ lý không có JWT hợp lệ nên từ chối gọi tool get_order_status và hướng dẫn khách đăng nhập."
        ),
        exception_flow=(
            "E1. Phát hiện mẫu Prompt Injection (ví dụ yêu cầu bỏ qua chỉ thị hệ thống, trích xuất prompt gốc hoặc truy vấn đơn shop khác) → Guardrail chặn tức thì và trả thông điệp từ chối an toàn.\n"
            "E2. Vượt hạn mức quota ngày → trả thông báo giới hạn sử dụng hợp lý, ngăn bùng nổ chi phí LLM."
        ),
    )

    # 12. UC-OPS02 / UC-OPS03 / UC-OPS04
    add_usecase_spec_table(
        doc,
        table_num="2.17",
        uc_title="UC-OPS02, UC-OPS03 & UC-OPS04 – Giám sát vận hành, phát hiện bất thường AIOps và tự khắc phục an toàn",
        actor="Kỹ sư vận hành (Ops / SRE), Động cơ AIOps (Rust), Prometheus, Loki, Tempo, Telegram Relay.",
        trigger="AIOps Engine quét định kỳ các chỉ số RED/SLO từ Prometheus và phát hiện chuỗi thời gian vượt ngưỡng thống kê (hoặc nhận cảnh báo sự cố Chaos).",
        precondition="Stack Observability (profile obs) đang hoạt động; đủ 16/16 đích Prometheus đang thu thập metric; AIOps chạy với cấu hình allowlist và dry-run=true mặc định.",
        min_guarantee="Dữ liệu log/trace gửi phân tích RCA đã che sạch PII/JWT/DSN; hành động tự khắc phục bị khóa trong danh sách trắng (restart/scale) và tối đa 3 lần/giờ để không gây vòng lặp khởi động lại.",
        postcondition="Phát hiện sự cố dưới 120 giây, sinh báo cáo phân tích nguyên nhân gốc (RCA), đẩy cảnh báo qua Telegram Relay và ghi nhận đề xuất/hành động khắc phục.",
        main_flow=(
            "1. Các microservice xuất metric RED về Prometheus, log JSON có trace_id về Loki và span phân tán về Tempo.\n"
            "2. AIOps Engine (Rust) liên tục tính độ lệch chuẩn động (Z-score) kết hợp trung bình trượt hàm mũ (EWMA) trên tỷ lệ lỗi 5xx, độ trễ p95 và lưu lượng yêu cầu của từng dịch vụ.\n"
            "3. Khi phát hiện bất thường vượt ngưỡng (ví dụ đột biến lỗi DB, độ trễ tăng vọt hoặc pod bị suy giảm), AIOps gom ngữ cảnh tương quan từ Loki (log lỗi theo trace_id), Tempo (span nghẽn) và lịch sử triển khai gần nhất.\n"
            "4. Toàn bộ ngữ cảnh đi qua bộ lọc che PII/khóa bí mật trước khi đưa vào mô-đun phân tích nguyên nhân gốc (RCA) để xác định dịch vụ gây lỗi và nguyên nhân cốt lõi.\n"
            "5. Mô-đun tự khắc phục kiểm tra chính sách an toàn (hành động thuộc allowlist restart/scale, chưa vượt giới hạn 3 lần/giờ); ở chế độ mặc định dry-run=true, hệ thống ghi nhận kế hoạch thực thi và gửi báo cáo RCA chi tiết qua Telegram Relay để kỹ sư phê duyệt."
        ),
        alt_flow=(
            "A1. Môi trường cho phép tự động khắc phục (dry-run=false) với sự cố thuộc danh sách trắng: AIOps gửi lệnh restart/scale an toàn và theo dõi metric hồi phục sau đó."
        ),
        exception_flow=(
            "E1. Prometheus/Loki tạm mất kết nối → AIOps ghi lỗi nội bộ, giữ trạng thái ổn định và không phát lệnh khắc phục mù.\n"
            "E2. Sự cố lặp lại vượt 3 lần/giờ → ngắt cầu chì tự khắc phục (circuit breaker), leo thang cảnh báo khẩn cấp cho kỹ sư xử lý thủ công."
        ),
    )

    # ------------------------------------------------------------------
    # 2.7 Biểu đồ hoạt động và tuần tự của các luồng trọng yếu
    # ------------------------------------------------------------------
    add_h2(doc, "2.7. Biểu đồ hoạt động và tuần tự của các luồng trọng yếu")
    add_para(
        doc,
        "Để làm rõ dòng điều khiển nghiệp vụ xuyên suốt các vai trò và trình tự trao đổi thông điệp giữa các "
        "thành phần kiến trúc, mục này trình bày 03 biểu đồ hoạt động (Activity Diagram phân làn theo tác nhân/"
        "dịch vụ) và 05 biểu đồ tuần tự (Sequence Diagram theo chuẩn Boundary – Control – Entity / Service) "
        "cho các luồng nhạy cảm nhất về nhất quán dữ liệu và bảo mật.",
    )

    add_h3(doc, "2.7.1. Các biểu đồ hoạt động (Activity Diagrams)")
    add_para(
        doc,
        "Hình 2.5 mô tả luồng hoạt động đăng ký tài khoản xác thực OTP có nhánh rollback chủ động khi Redis "
        "hoặc NATS gặp sự cố (khắc phục triệt để lỗi treo trạng thái email từng xảy ra khi môi trường vận hành "
        "thiếu stream JetStream), kết hợp nhánh kiểm tra đăng nhập an toàn.",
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
        "Hình 2.6 thể hiện luồng hoạt động đặt hàng Checkout từ giỏ hàng trên storefront đến lúc tạo đơn và "
        "xử lý thanh toán, làm rõ các điểm rẽ nhánh quan trọng: kiểm tra chống trùng Idempotency-Key, kiểm tra "
        "nguy cơ bom hàng COD (BR-01), giữ tồn kho lạc quan, trừ suất Flash Sale nguyên tử và nhánh bù trừ "
        "(compensation) khi có lỗi xảy ra ở giữa chuỗi.",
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
        "Hình 2.7 mô tả chu trình phối hợp giữa 04 làn (Người mua, Người bán, CSKH/Admin và Hệ thống Thanh "
        "toán/Vận chuyển) khi phát sinh yêu cầu đổi trả hàng, phân xử khiếu nại và kích hoạt Refund Saga.",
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
        "Hình 2.8 minh họa trình tự tương tác giữa Trình duyệt, Web BFF, API Gateway, dịch vụ user và user_db "
        "trong quy trình đăng nhập và xoay vòng Refresh Token, nhấn mạnh nhánh bảo vệ alt khi phát hiện hành "
        "vi tái sử dụng token cũ để thu hồi toàn bộ chuỗi family_id.",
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
        "Hình 2.9 chi tiết hóa chuỗi gọi gRPC nội bộ do dịch vụ order điều phối trong Checkout Saga (gọi tuần "
        "tự shipping → product → promotion → lưu DB + outbox → payment), kèm khung nhánh lỗi kích hoạt thao "
        "tác hoàn tác (ReleaseStock / ReleasePromotion) nhằm bảo đảm tính nhất quán cuối cùng trên nhiều CSDL.",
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
        "Hình 2.10 trình bày cơ chế tiếp nhận Webhook thanh toán an toàn tại dịch vụ payment (Rust): xác minh "
        "HMAC hằng thời gian, kiểm tra cửa sổ replay 300 giây, chống hạch toán trùng bằng khóa duy nhất "
        "provider_tx_id, ghi cặp bút toán Nợ/Có cân bằng và đẩy sự kiện qua Outbox/NATS về dịch vụ order.",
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
        "Hình 2.11 mô tả luồng xử lý một yêu cầu tới Trợ lý AI: khóa chặt shop_id tại BFF, kiểm tra hạn mức "
        "Redis và Guardrail lớp đầu vào, gọi gRPC search lấy ngữ cảnh sản phẩm của riêng cửa hàng, thực thi "
        "công cụ bằng JWT gốc của người dùng qua Gateway, lọc đầu ra và truyền phát SSE (hoặc tạo phiếu hỗ "
        "trợ handoff_tickets khi chuyển tiếp CSKH).",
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
        "Hình 2.12 minh họa cơ chế gửi tin nhắn thời gian thực trên dịch vụ chat hỗ trợ nhiều bản sao thông "
        "qua Redis Pub/Sub và nhánh thông báo tin nhắn offline (UC-B14): khi kiểm tra bảng hiện diện Redis "
        "thấy người nhận không trực tuyến, tin nhắn đồng thời ghi vào bảng outbox_events để NATS JetStream "
        "chuyển tiếp sang dịch vụ notification.",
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
            "Chương II đã hoàn chỉnh mô hình phân tích của NexusMart gồm 09 nhóm tác nhân, ma trận RBAC 06 "
            "vai trò / 56 capabilities, 07 nhóm yêu cầu chức năng (ứng với 100 Use Case), hệ thống yêu cầu "
            "phi chức năng định lượng, 06 quy tắc nghiệp vụ cốt lõi, 12 bảng đặc tả Use Case và 12 sơ đồ "
            "UML (Use Case, Activity, Sequence). Trên nền tảng phân tích đó, Chương III sẽ đi sâu vào thiết "
            "kế kiến trúc Microservice, mô hình dữ liệu và các cơ chế kỹ thuật trọng yếu.",
        ],
    )
