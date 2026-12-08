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
        "Trong hệ sinh thái bán lẻ trực tuyến hiện nay, các doanh nghiệp và hộ kinh doanh thường phải lựa chọn "
        "giữa hai thái cực. Một mặt, tham gia các sàn thương mại điện tử tập trung giúp nhanh chóng có sẵn hạ "
        "tầng thanh toán, vận chuyển và lưu lượng truy cập, nhưng người bán bị trói buộc vào bố cục giao diện "
        "đồng nhất, chịu cạnh tranh gay gắt về giá từ đối thủ ngay trong trang chi tiết sản phẩm và hạn chế "
        "khả năng xây dựng nhận diện thương hiệu lâu dài. Mặt khác, tự phát triển hoặc thuê gia công một "
        "website bán hàng riêng lẻ tuy cho phép chủ động giao diện và tệp khách hàng nhưng lại phát sinh chi "
        "phí rất lớn cho việc tích hợp thanh toán an toàn, đối soát tài chính, tính cước vận chuyển nhiều hãng, "
        "tìm kiếm tiếng Việt thông minh, chăm sóc khách hàng 24/7 và vận hành hạ tầng chịu tải trong các đợt "
        "khuyến mãi đột biến (Flash Sale).",
    )
    add_para(
        doc,
        "Đề tài NexusMart giải quyết trực diện khoảng trống này bằng mô hình nền tảng thương mại điện tử đa "
        "cửa hàng cung cấp website cửa hàng (storefront) độc lập cho từng người bán trên cùng một kiến trúc "
        "Microservice chia sẻ hạ tầng lõi. Mỗi cửa hàng sau khi được phê duyệt KYC sẽ sở hữu một địa chỉ truy "
        "cập riêng (dạng tên miền phụ *.nexusmart.localhost hoặc tên miền riêng đã xác thực bản ghi DNS), "
        "tự tùy biến giao diện từ 08 mẫu thiết kế chuẩn mà vẫn thừa hưởng trọn vẹn năng lực xử lý đơn hàng đa "
        "gian hàng, sổ cái thanh toán VND ghi kép, vận chuyển theo địa giới hành chính 34 tỉnh mới, tìm kiếm "
        "lai tiếng Việt, chat thời gian thực và Trợ lý AI tư vấn cô lập dữ liệu theo từng cửa hàng.",
    )

    add_styled_table(
        doc,
        headers=["Tiêu chí so sánh", "Sàn TMĐT tập trung truyền thống", "Tự xây website bán hàng đơn lẻ", "Nền tảng đa cửa hàng NexusMart"],
        rows=[
            [
                "Nhận diện thương hiệu & Tên miền",
                "Dùng chung 01 tên miền sàn, bố cục đồng nhất, hiển thị sản phẩm đối thủ cạnh tranh.",
                "Chủ động tên miền riêng và giao diện nhưng tốn chi phí thiết kế, lập trình ban đầu cao.",
                "Mỗi cửa hàng có storefront độc lập (subdomain/custom domain), tùy biến 08 mẫu giao diện JSON v2 không cần lập trình.",
            ],
            [
                "Cô lập trải nghiệm & Dữ liệu mua sắm",
                "Giỏ hàng, tìm kiếm, gợi ý trộn lẫn nhiều gian hàng trên cùng một giao diện.",
                "Cô lập hoàn toàn theo từng website cài đặt riêng biệt.",
                "Cô lập cứng theo HTTP Host tại BFF (giỏ hàng, tìm kiếm, đơn hàng, chat, AI chỉ thuộc cửa hàng đang truy cập).",
            ],
            [
                "Hạ tầng giao dịch, Thanh toán & Vận chuyển",
                "Có sẵn, được sàn quản lý tập trung và thu phí chiết khấu cao.",
                "Tự tích hợp rời rạc từng cổng thanh toán, hãng vận chuyển và dễ sai lệch đối soát.",
                "Hạ tầng Microservice dùng chung: Checkout Saga bù trừ, sổ cái ghi kép Rust, Flash Sale Lua, adapter GHN/GHTK/Mock.",
            ],
            [
                "Trợ lý AI & Giám sát vận hành (AIOps)",
                "Chủ yếu là chatbot kịch bản tĩnh hoặc gợi ý theo hành vi toàn sàn.",
                "Hiếm khi có đủ nguồn lực tích hợp RAG an toàn và hệ thống giám sát phân tán.",
                "Tích hợp AI RAG Hybrid cô lập theo shop_id, gọi Tool bằng JWT người dùng (0 quyền ngầm) và AIOps Rust tự phát hiện sự cố.",
            ],
        ],
        col_widths=[3.2, 4.1, 4.1, 4.6],
        table_num="1.1",
        caption="Đối chiếu ngắn gọn mô hình NexusMart với hai hướng tiếp cận phổ biến hiện nay",
        font_size=10.5,
        align_cols=["L", "L", "L", "L"],
    )

    # 1.2
    add_h2(doc, "1.2. Mục tiêu và phạm vi đồ án")
    add_para(
        doc,
        "Mục tiêu tổng quát của đồ án là thiết kế, cài đặt và kiểm chứng định lượng một nền tảng thương mại "
        "điện tử đa cửa hàng hoàn chỉnh theo kiến trúc Microservice có khả năng mở rộng, bảo đảm toàn vẹn "
        "giao dịch tài chính – tồn kho và an toàn bảo mật trong môi trường đa đối tượng sử dụng. Cụ thể, hệ "
        "thống hướng đến 05 nhóm mục tiêu trọng tâm:",
    )
    add_bullet(doc, "Xây dựng đầy đủ nghiệp vụ thương mại điện tử đầu-cuối cho 03 tuyến người dùng (Người mua, Người bán, Quản trị nền tảng với 6 vai trò nội bộ) xoay quanh mô hình storefront độc lập theo Host.", bold_prefix="Mục tiêu nghiệp vụ đa cửa hàng: ")
    add_bullet(doc, "Tổ chức 13 dịch vụ backend độc lập (1 API Gateway, 11 microservice nghiệp vụ bằng Go và Rust, 1 động cơ AIOps bằng Rust) cùng 10 cơ sở dữ liệu PostgreSQL tách biệt, giao tiếp đồng bộ qua gRPC và bất đồng bộ tin cậy qua Transactional Outbox + NATS JetStream + DLQ.", bold_prefix="Mục tiêu kiến trúc phân tán & nhất quán dữ liệu: ")
    add_bullet(doc, "Đảm bảo không bán vượt tồn kho (oversell = 0) trong Flash Sale bằng Lua script nguyên tử trên Redis, quản lý tiền nguyên VND (int64) với sổ cái ghi kép bất biến (SUM(debit) == SUM(credit)) và quy trình Checkout/Refund Saga có cơ chế bù trừ tự động.", bold_prefix="Mục tiêu toàn vẹn tồn kho & tài chính: ")
    add_bullet(doc, "Triển khai tìm kiếm tiếng Việt có/không dấu đồng nhất kết hợp Meilisearch + pgvector (RRF k=60), cùng Trợ lý AI SSE streaming tuân thủ nguyên tắc đặc quyền tối thiểu (dùng JWT của người dùng, 4 lớp Guardrail chống Prompt Injection và chuyển tiếp CSKH khi cần).", bold_prefix="Mục tiêu tìm kiếm thông minh & Trợ lý AI an toàn: ")
    add_bullet(doc, "Chuẩn hóa đóng gói container non-root, bộ 14 Helm Chart triển khai trên Kubernetes cục bộ (kind), hệ thống Observability 3 trụ cột (Metrics, Logs, Traces) kèm AIOps Engine phát hiện bất thường và bộ kiểm thử đa tầng (Unit, DB, E2E, Playwright, k6, Chaos, Restore Drill).", bold_prefix="Mục tiêu vận hành, giám sát & kiểm chứng định lượng: ")

    add_para(
        doc,
        "Phạm vi chức năng của dự án được chuẩn hóa trong tài liệu đặc tả gốc (docs/spec.md) với tổng cộng "
        "100 Use Case chia thành 07 nhóm phân hệ (36 mức ưu tiên Cao, 45 Trung bình và 19 Thấp). Bảng 1.2 "
        "tóm tắt phạm vi triển khai thực tế và phân định rõ những hạng mục nằm ngoài phạm vi hoặc giữ ở chế "
        "độ giả lập (mock) có chủ đích.",
    )

    add_styled_table(
        doc,
        headers=["Nhóm phân hệ", "Số UC", "Phạm vi cài đặt thực tế trong NexusMart", "Ngoài phạm vi / Giới hạn có chủ đích"],
        rows=[
            [
                "Người mua\n(UC-B01..B27)",
                "27",
                "Đăng ký OTP, đăng nhập Ed25519 JWT, quản lý phiên & đổi email OTP (UC-B19), tìm kiếm hybrid, giỏ hàng Redis, checkout đa phương thức, Flash Sale, voucher/xu, theo dõi/đổi trả đơn, đánh giá, chat WS + thông báo offline (UC-B14).",
                "Đăng nhập Google OAuth (UC-B11) chưa triển khai; không có ứng dụng di động native (tập trung Web Responsive).",
            ],
            [
                "Người bán\n(UC-S01..S18)",
                "18",
                "Đăng ký KYC shop, quản lý sản phẩm/SKU/tồn kho, nhập CSV hàng loạt (UC-S13), xác nhận/giao hàng/đổi trả, Site Studio 8 mẫu JSON v2 + tên miền riêng, bộ sưu tập/CMS/CRM, khuyến mãi shop, khai báo ngân hàng (OTP + AES-GCM) & yêu cầu rút tiền.",
                "Không hỗ trợ nhúng mã JavaScript/Liquid tùy ý vào storefront nhằm loại bỏ rủi ro XSS theo ADR-0001.",
            ],
            [
                "Quản trị\n(UC-A01..A16)",
                "16",
                "6 vai trò nội bộ (54 capabilities), duyệt KYC/sản phẩm, quản lý danh mục & phí sàn, giải quyết khiếu nại, kiểm duyệt đánh giá/từ khóa cấm, tạm ngưng shop cơ chế 2 người (maker-checker), đối soát & duyệt chi trả, nhật ký kiểm toán append-only.",
                "Không xây dựng phân hệ kế toán thuế/hóa đơn điện tử kết nối Tổng cục Thuế.",
            ],
            [
                "Thanh toán\n(UC-PAY01..08)",
                "8",
                "Dịch vụ Rust: COD kiểm soát bom hàng, VietQR SSE, ZaloPay v2, webhook HMAC/replay/idempotent, sổ cái ghi kép VND, ký quỹ 72h, đối soát tự động/lệch khớp, hoàn tiền & giải ngân người bán.",
                "Cổng ZaloPay/payOS/SePay chạy mặc định chế độ mock khi không cấp khóa thật; đã có fail-fast production.",
            ],
            [
                "Vận chuyển\n(UC-SHIP01..08)",
                "8",
                "Danh mục 34 tỉnh / 3.321 phường xã (QĐ 19/2025/QĐ-TTg) kèm ánh xạ từ 63 tỉnh cũ, tính phí, tạo vận đơn & in nhãn PDF, webhook cập nhật hành trình, xử lý giao thất bại & vận đơn trả hàng.",
                "Adapter GHN/GHTK đã viết đầy đủ kèm circuit breaker & HTTP mock test, chưa kết nối tài khoản doanh nghiệp thật.",
            ],
            [
                "Trợ lý AI\n(UC-AI01..14)",
                "14",
                "Chat SSE streaming, RAG sản phẩm & chính sách cô lập shop_id, 6 Tool chạy bằng JWT user, 4 lớp Guardrail chống Prompt Injection (36/36), tóm tắt đánh giá, gợi ý trả lời/mô tả SP, chuyển tiếp CSKH (/admin/support – UC-AI12), quota token/VND.",
                "Mặc định chạy LLM_MODE=mock & EMBED_MODE=mock (không commit API key Anthropic/Voyage vào kho mã nguồn).",
            ],
            [
                "Vận hành & AIOps\n(UC-OPS01..09)",
                "9",
                "Observability (Prometheus, Loki, Tempo, Grafana 4 dashboard, 24 SLO), AIOps Rust (z-score/EWMA, RCA, tự khắc phục dry-run), 14 Helm Chart, CD workflow_dispatch, sao lưu MVCC + tùy chọn mã hóa AES-256-CBC lên S3.",
                "Triển khai K8s xác minh trên cụm cục bộ kind/k3d (chưa thuê cloud cluster); chưa có continuous WAL archiving (PITR).",
            ],
        ],
        col_widths=[2.7, 1.3, 6.7, 5.3],
        table_num="1.2",
        caption="Phạm vi triển khai 100 Use Case theo 07 nhóm phân hệ và giới hạn thực tế của đồ án",
        font_size=10.0,
        align_cols=["L", "C", "L", "L"],
    )

    # 1.3
    add_h2(doc, "1.3. Tổng quan nền tảng NexusMart")
    add_para(
        doc,
        "Về mặt cấu trúc phần mềm, NexusMart được tổ chức theo mô hình monorepo gọn gàng gồm 13 dịch vụ "
        "backend và 01 ứng dụng Web hợp nhất (Next.js 15 App Router đóng vai trò cả giao diện lẫn lớp BFF). "
        "Toàn bộ hệ thống chỉ mở duy nhất 02 cổng giao tiếp ra bên ngoài là ứng dụng Web (:3300) và API "
        "Gateway (:28080); toàn bộ 11 microservice nghiệp vụ nằm trong mạng nội bộ không mở cổng public và "
        "chỉ trao đổi qua gRPC (11 file .proto định nghĩa 245 thủ tục RPC) hoặc sự kiện bất đồng bộ trên "
        "NATS JetStream.",
    )
    add_para(
        doc,
        "Điểm đáng chú ý trong lựa chọn ngôn ngữ của nền tảng là tính đa ngôn ngữ có chủ đích (polyglot "
        "microservices): ngôn ngữ Go 1.22 được sử dụng cho API Gateway và 10 microservice nghiệp vụ nhờ "
        "năng suất phát triển cao, mô hình đồng thời goroutine nhẹ và hệ sinh thái gRPC/OpenTelemetry hoàn "
        "thiện; ngôn ngữ Rust được lựa chọn cho 02 thành phần đòi hỏi độ an toàn bộ nhớ, tính chính xác "
        "kiểu dữ liệu tuyệt đối và chi phí tài nguyên thấp nhất là dịch vụ thanh toán – sổ cái (payment) "
        "và động cơ giám sát thông minh (aiops, tiêu thụ thực tế chỉ ~20,83 MiB RAM). Tầng lưu trữ tuân "
        "thủ nguyên tắc Database-per-Service với 10 cơ sở dữ liệu PostgreSQL cô lập (104 tệp migration SQL), "
        "kết hợp Redis 7 (giỏ hàng, khóa Lua Flash Sale, Pub/Sub chat, hạn mức AI), Meilisearch (tìm kiếm "
        "toàn văn tiếng Việt), pgvector HNSW (tìm kiếm ngữ nghĩa 256 chiều) và SeaweedFS (lưu trữ ảnh tương "
        "thích S3).",
    )

    # 1.4
    add_h2(doc, "1.4. Mô hình đa cửa hàng và storefront độc lập")
    add_para(
        doc,
        "Một quyết định kiến trúc mang tính định hình của NexusMart (được ghi nhận chính thức tại ADR-0010) "
        "là chuyển đổi hoàn toàn từ mô hình sàn thương mại điện tử chung sang mô hình nền tảng đa cửa hàng "
        "với storefront độc lập. Trang chủ nền tảng chính (nexusmart.localhost) không đóng vai trò bán lẻ "
        "trộn lẫn sản phẩm của nhiều người bán mà hoạt động như cổng giới thiệu nền tảng, danh bạ cửa hàng "
        "chính thức, cổng đăng ký mở shop và lối vào Kênh Người Bán (/seller) cùng Trang Quản Trị (/admin).",
    )
    add_para(
        doc,
        "Khi người mua truy cập vào địa chỉ riêng của một cửa hàng — thông qua tên miền phụ dạng "
        "<slug>.nexusmart.localhost (ví dụ: ha-noi.nexusmart.localhost, bach-dang.nexusmart.localhost) hoặc tên miền riêng đã xác thực "
        "bản ghi DNS TXT/CNAME (ví dụ: hanoi-knit.verified.test) — lớp Middleware tại Next.js sẽ phân giải "
        "header HTTP Host thành định danh shop_id duy nhất. Toàn bộ trải nghiệm mua sắm trên host đó được "
        "cô lập chặt chẽ theo 04 lớp:",
    )
    add_bullet(doc, "Phiên đăng nhập lưu trong cookie HttpOnly gắn chặt với host hiện tại (host-only cookie), không chia sẻ sang cửa hàng khác và kiểm tra nghiêm ngặt Origin/Host để phòng chống tấn công CSRF.", bold_prefix="Cô lập phiên và bảo mật biên: ")
    add_bullet(doc, "Mọi API BFF của cửa hàng tự động gắn cứng ngữ cảnh shop_id lấy từ Host (không tin tưởng tham số shop_id do client tự truyền lên), đảm bảo tìm kiếm, giỏ hàng, lịch sử đơn, chat và Trợ lý AI của cửa hàng A hoàn toàn không thể nhìn thấy hoặc thao tác dữ liệu của cửa hàng B.", bold_prefix="Cô lập dữ liệu nghiệp vụ: ")
    add_bullet(doc, "Các đường dẫn quản trị nội bộ (/api/seller/*, /api/admin/*) trả về mã lỗi 404 khi bị gọi từ tên miền của một storefront công khai, ngăn ngừa rò rỉ bề mặt quản trị.", bold_prefix="Cô lập tuyến quản trị: ")
    add_bullet(doc, "Chủ cửa hàng thiết kế giao diện bằng Site Studio dựa trên định dạng Declarative Theme JSON v2 (ADR-0001) với 08 mẫu chuyên biệt cho nhiều ngành hàng (gồm 06 mẫu sáng và 02 mẫu nền tối sport-active, luxury-maison), hỗ trợ lưu phiên bản bất biến (site_versions) và xuất bản/khôi phục một chạm.", bold_prefix="Tự chủ thương hiệu & phiên bản giao diện: ")

    # 1.5
    add_h2(doc, "1.5. Đối tượng sử dụng và các phân hệ chính")
    add_para(
        doc,
        "Hệ thống phục vụ 04 nhóm đối tượng chính tương ứng với các phân hệ giao diện và dịch vụ tách bạch "
        "về quyền hạn (chi tiết ma trận quyền RBAC được trình bày tại Mục 2.1):",
    )
    add_styled_table(
        doc,
        headers=["Đối tượng sử dụng", "Kênh truy cập chính", "Các phân hệ và chức năng trọng yếu"],
        rows=[
            [
                "Khách vãng lai &\nNgười mua (Buyer)",
                "Storefront riêng của từng cửa hàng\n(<slug>.nexusmart.localhost hoặc custom domain)",
                "Duyệt trang chủ/bộ sưu tập/trang nội dung của shop; tìm kiếm tiếng Việt hybrid; xem chi tiết SKU & đánh giá; quản lý giỏ hàng; săn Flash Sale & áp voucher/xu; đặt hàng (COD/VietQR/ZaloPay); theo dõi vận đơn & yêu cầu đổi trả; chat WS với shop; hỏi đáp Trợ lý AI; quản lý phiên đăng nhập & đổi email OTP (/account).",
            ],
            [
                "Người bán (Seller)",
                "Kênh Người Bán trên host nền tảng\n(nexusmart.localhost/seller/*)",
                "Đăng ký hồ sơ KYC; quản lý sản phẩm, biến thể SKU, giá/tồn kho & nhập CSV hàng loạt; xử lý đơn hàng, tạo vận đơn/in nhãn PDF & xử lý đổi trả; thiết kế storefront trong Site Studio (8 mẫu + custom domain); tạo voucher/chương trình giảm giá & đăng ký Flash Sale; chat trực tiếp với khách; khai báo tài khoản ngân hàng (OTP) & theo dõi sổ dư/rút tiền.",
            ],
            [
                "Quản trị viên nền tảng\n(6 vai trò nội bộ)",
                "Trang Quản Trị trên host nền tảng\n(nexusmart.localhost/admin/*)",
                "Phân tách 6 vai trò (super_admin, admin, moderator, cskh, accountant, ops) với 54 capabilities: duyệt KYC shop & kiểm duyệt sản phẩm; xử lý khiếu nại & hàng đợi phiếu chuyển tiếp từ AI (/admin/support); quản lý danh mục, phí sàn, từ khóa cấm & Flash Sale toàn sàn; cấu hình cổng thanh toán/hãng vận chuyển; đối soát, duyệt chi trả & tra cứu nhật ký kiểm toán append-only.",
            ],
            [
                "Kỹ sư vận hành\n(Ops / SRE)",
                "Grafana (:3400), Alertmanager,\nAIOps (:8092) & K8s/Helm CLI",
                "Theo dõi 04 bảng điều khiển Grafana (RED metrics, SLO 24 luật, Logs Loki, Traces Tempo); tiếp nhận cảnh báo Telegram & báo cáo nguyên nhân gốc (RCA) từ AIOps Engine; thực hiện sao lưu/phục hồi dữ liệu và triển khai nâng cấp không gián đoạn qua Helm/Kubernetes.",
            ],
        ],
        col_widths=[3.4, 4.3, 8.3],
        table_num="1.3",
        caption="Tổng hợp các nhóm đối tượng sử dụng và phân hệ chức năng chính của NexusMart",
        font_size=10.5,
        align_cols=["L", "L", "L"],
    )

    # 1.6
    add_h2(doc, "1.6. Quy trình hoạt động tổng quát")
    add_para(
        doc,
        "Vòng đời vận hành tổng quát của nền tảng NexusMart diễn ra theo chu trình khép kín gồm 06 giai đoạn "
        "liên kết chặt chẽ giữa Người bán, Quản trị viên, Người mua và hạ tầng giám sát (minh họa ở Hình 1.1):",
    )
    add_bullet(doc, "Người bán đăng ký tài khoản, gửi hồ sơ KYC (giấy phép/thông tin cửa hàng, địa chỉ lấy hàng) và được Quản trị viên xét duyệt; sau khi kích hoạt, người bán cấu hình giao diện trên Site Studio và xuất bản storefront ra subdomain hoặc tên miền riêng.", bold_prefix="Giai đoạn 1 – Khởi tạo & Xuất bản cửa hàng: ")
    add_bullet(doc, "Người bán đăng bán sản phẩm kèm danh sách biến thể SKU (hoặc nhập hàng loạt qua CSV); sản phẩm đi qua bộ lọc từ khóa cấm và duyệt bởi kiểm duyệt viên, sau đó sự kiện product.updated phát qua Outbox/NATS để dịch vụ Search tự động đồng bộ chỉ mục Meilisearch và vector pgvector trong dưới 1 giây.", bold_prefix="Giai đoạn 2 – Đăng bán & Đồng bộ chỉ mục tìm kiếm: ")
    add_bullet(doc, "Người mua truy cập storefront riêng của cửa hàng, tìm kiếm tiếng Việt có/không dấu, tương tác với Trợ lý AI hoặc Chat trực tiếp với cửa hàng, chọn SKU vào giỏ hàng, áp dụng Flash Sale/voucher/xu và tạo đơn qua Checkout Saga (giữ tồn kho, giữ khuyến mãi, tạo giao dịch thanh toán).", bold_prefix="Giai đoạn 3 – Mua sắm & Đặt hàng: ")
    add_bullet(doc, "Với VietQR/ZaloPay, Webhook thanh toán có chữ ký HMAC được xác minh chống phát lại và ghi nhận tức thì vào sổ cái ghi kép; với COD, hệ thống kiểm tra lịch sử từ chối nhận hàng trước khi xác nhận. Người bán xác nhận đơn, tạo vận đơn (GHN/GHTK/Mock) và in nhãn gửi hàng.", bold_prefix="Giai đoạn 4 – Thanh toán & Giao vận: ")
    add_bullet(doc, "Khi người mua xác nhận nhận hàng (hoặc hết thời gian chờ), đơn chuyển hoàn tất; tiền bán hàng sau khi trừ phí sàn được giữ ký quỹ 72 giờ để đảm bảo quyền đổi trả/khiếu nại trước khi giải ngân vào số dư khả dụng và chi trả về tài khoản ngân hàng người bán.", bold_prefix="Giai đoạn 5 – Hoàn tất, Đổi trả & Đối soát chi trả: ")
    add_bullet(doc, "Xuyên suốt mọi giao dịch, OpenTelemetry thu thập log/metric/trace về bộ Grafana; động cơ AIOps Rust liên tục giám sát chỉ số RED để phát hiện bất thường, tổng hợp RCA và gửi cảnh báo tới đội vận hành.", bold_prefix="Giai đoạn 6 – Giám sát liên tục & AIOps: ")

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
            "Chương I đã xác lập bài toán thực tiễn và mô hình cốt lõi của NexusMart: kết hợp ưu thế xây dựng "
            "thương hiệu độc lập theo từng storefront với năng lực hạ tầng Microservice dùng chung, bảo đảm cô "
            "lập dữ liệu theo Host và minh bạch phạm vi 100 Use Case. Chương II tiếp theo sẽ đi sâu vào phân "
            "tích tác nhân, phân quyền RBAC, yêu cầu hệ thống và mô hình hóa các luồng nghiệp vụ trọng yếu.",
        ],
    )
