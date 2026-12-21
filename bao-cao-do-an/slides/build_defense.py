"""
Dựng slide bảo vệ đồ án (20 phút, 5 người) từ template PTIT Final Project - Light Red 4:3.

Chạy: python -X utf8 build_defense.py
Đầu ra: slides/Slide_BaoVe_NexusMart.pptx (25 slide)
Tái sử dụng class Deck và tiện ích của build_slides.py.
"""
from __future__ import annotations

import copy

from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Inches, Pt

from build_slides import (
    DIAG, HERE, PINK, SHOTS, W0, X0, Y_END, Deck, set_para, set_text, style_run,
)

OUT = HERE / "Slide_BaoVe_NexusMart.pptx"
DATE_TEXT = "12/2026"

MEMBERS = [
    ("B22DCCN728", "Thân Văn Tiệp (Trưởng nhóm)",
     "Next.js (website 8 mẫu, Kênh Người Bán, Trang quản trị), product, search"),
    ("B22DCCN776", "Bùi Thiên Thái",
     "BFF đa host, API Gateway, user (xác thực, phân quyền, website, tên miền)"),
    ("B22DCCN752", "Đặng Anh Tuấn",
     "cart, promotion, order (Checkout Saga), payment (Rust), shipping"),
    ("B22DCCN704", "Nguyễn Minh Tài",
     "Trợ lý AI (RAG, guardrail), chat WebSocket, notification"),
    ("B22DCCN716", "Phạm Ngọc Tân",
     "Helm/K8s, Docker, giám sát, AIOps (Rust), kiểm thử tải và chaos"),
]

TIEP, THAI, TUAN, TAI, TAN = "Tiệp", "Thái", "Tuấn", "Tài", "Tân"


class DefenseDeck(Deck):
    def slide(self, title, layout="Title Only", subtitle=None, notes=None):
        s = super().slide(title, layout, subtitle)
        self.fix_footer(s)
        if notes:
            self.notes(s, notes)
        return s

    @staticmethod
    def fix_footer(s):
        for sh in s.placeholders:
            if sh.placeholder_format.idx == 14:
                set_text(sh, DATE_TEXT)

    @staticmethod
    def notes(s, text):
        s.notes_slide.notes_text_frame.text = text

    def code(self, s, x, y, w, lines, size=13):
        h = 0.2 + len(lines) * size * 1.35 / 72
        box = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
        box.fill.solid(); box.fill.fore_color.rgb = PINK
        box.line.color.rgb = RGBColor(0xC0, 0x00, 0x00); box.line.width = Pt(0.75)
        box.shadow.inherit = False
        tf = box.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = MSO_ANCHOR.MIDDLE
        tf.margin_left = Inches(0.15)
        for i, ln in enumerate(lines):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.alignment = PP_ALIGN.LEFT
            r = p.add_run(); r.text = ln
            style_run(r, size)
            r.font.name = "Consolas"
        return y + h

    def figure(self, s, name, y, h, caption=None, folder=DIAG, border=False):
        _, (ix, iy, iw, ih) = self.image(s, folder / name, X0, y, W0, h, border=border)
        bottom = iy + ih
        if caption:
            self.caption(s, X0, bottom + 0.03, W0, caption)
            bottom += 0.33
        return bottom

    def shot(self, s, name, x, y, w, caption):
        h = w * 904 / 1444
        _, (ix, iy, iw, ih) = self.image(s, SHOTS / name, x, y, w, h, border=True)
        self.caption(s, x, iy + ih + 0.03, w, caption)
        return iy + ih + 0.33


def build():
    d = DefenseDeck()
    cover, toc = d.tpl_slides[0], d.tpl_slides[1]

    # ============================================ PHẦN 1 – GIỚI THIỆU (Tiệp)
    # 1. Bìa
    for sh in cover.placeholders:
        idx = sh.placeholder_format.idx
        if idx == 1:
            set_text(sh, "Đề tài: Xây dựng nền tảng thương mại điện tử đa cửa hàng theo kiến trúc "
                         "microservice, tích hợp trợ lý AI và giám sát thông minh (AIOps)")
        elif idx == 10:
            set_text(sh, "Hà Nội, tháng 12/2026")
            sh.left, sh.top, sh.width, sh.height = Inches(0.59), Inches(6.72), Inches(8.73), Inches(0.46)
        elif idx == 11:
            paras = sh.text_frame.paragraphs
            set_para(paras[0], "Giảng viên hướng dẫn: TS. Lê Văn Vịnh")
            member_ps = paras[2:]
            while len(member_ps) < len(MEMBERS):
                new = copy.deepcopy(member_ps[-1]._p)
                member_ps[-1]._p.addnext(new)
                member_ps = sh.text_frame.paragraphs[2:]
            for p, (sid, name, _) in zip(member_ps, MEMBERS):
                set_para(p, f"{sid}\t{name}")
    d.notes(cover, f"[{TIEP} · 0,5 phút]\nChào Hội đồng, giới thiệu tên đề tài, GVHD TS. Lê Văn Vịnh "
                   "và 5 thành viên. Nói rõ nhóm chia phần trình bày theo phần việc mỗi người phụ trách.")

    # 2. Mục lục
    toc_items = [
        "Giới thiệu bài toán",
        "Kiến trúc microservice và công nghệ",
        "Đa cửa hàng, tên miền riêng và bảo mật",
        "Các luồng nghiệp vụ trọng yếu",
        "Sản phẩm và demo",
        "Kiểm thử, kết quả và hướng phát triển",
    ]
    groups = [sh for sh in toc.shapes if sh.shape_type == 6]
    for g, txt in zip(groups, toc_items):
        box = [sh for sh in g.shapes if sh.has_text_frame and not sh.text_frame.text.strip().isdigit()][0]
        set_text(box, txt)
    for sh in toc.placeholders:
        if sh.placeholder_format.idx == 14:
            set_text(sh, DATE_TEXT)
        elif sh.placeholder_format.idx == 15:
            from build_slides import FOOTER_TEXT
            set_text(sh, FOOTER_TEXT)
    d.notes(toc, f"[{TIEP} · 0,25 phút]\nBài trình bày gồm 6 phần. Phần 1 do Tiệp, phần 2 Tân, phần 3 Thái, "
                 "phần 4 Tuấn và Tài, phần 5–6 Tiệp tổng kết.")

    # 3. Đặt vấn đề
    s = d.slide("Đặt vấn đề", notes=(
        f"[{TIEP} · 0,75 phút]\nNgười bán nhỏ đang chọn giữa hai cách: lên sàn tập trung hoặc tự làm website. "
        "Sàn có sẵn khách nhưng mất thương hiệu; tự làm thì chủ động nhưng phải tự lo toàn bộ hạ tầng. "
        "NexusMart kết hợp hai bên: mỗi shop một website riêng, nhưng dùng chung hạ tầng giao dịch."))
    y = 1.3
    y = d.banner(s, X0, y, W0, "Bán trên sàn thương mại điện tử tập trung",
                 ["Có sẵn khách và thanh toán, nhưng giao diện giống mọi gian hàng",
                  "Sản phẩm nằm cạnh đối thủ, khó xây thương hiệu riêng"], size=17) + 0.45
    y = d.banner(s, X0, y, W0, "Tự xây website riêng",
                 ["Chủ động giao diện và tệp khách hàng",
                  "Phải tự lo thanh toán, vận chuyển, tìm kiếm, chăm sóc khách hàng"], size=17) + 0.45
    d.banner(s, X0, y, W0, "NexusMart chọn cách kết hợp",
             ["Mỗi cửa hàng có website riêng, dùng tên miền phụ hoặc tên miền của shop",
              "Thanh toán, vận chuyển, tìm kiếm, chat, trợ lý AI do nền tảng lo chung"], size=17)

    # 4. Mục tiêu và phạm vi
    s = d.slide("Mục tiêu và phạm vi", notes=(
        f"[{TIEP} · 0,75 phút]\nCột trái là những gì nhóm xây dựng. Cột phải nói rõ giới hạn: không có sàn chung, "
        "các tích hợp tiền và vận chuyển chạy mock, chưa có app di động, Kubernetes mới kiểm trên cụm cục bộ. "
        "Phạm vi đặc tả gồm 100 Use Case chia 3 mức ưu tiên."))
    half = (W0 - 0.3) / 2
    d.banner(s, X0, 1.15, half, "Xây dựng", [
        "Website riêng cho từng cửa hàng, có 8 mẫu giao diện và gắn được tên miền",
        "Người mua tìm kiếm, đặt hàng, thanh toán VietQR, ZaloPay hoặc COD, đổi trả",
        "Kênh Người Bán và Trang quản trị 6 vai trò",
        "Trợ lý AI và chat theo từng cửa hàng",
        "Giám sát hệ thống và tự phát hiện bất thường (AIOps)",
    ], size=16, body_h=4.6)
    d.banner(s, X0 + half + 0.3, 1.15, half, "Giới hạn", [
        "Không có sàn chung gộp sản phẩm các cửa hàng",
        "Thanh toán, vận chuyển, chi hộ dùng bản giả lập, chưa nối tiền thật",
        "Chưa có ứng dụng di động",
        "Bản chạy thật dùng Docker Compose trên 1 máy chủ, Kubernetes mới thử ở máy cục bộ",
    ], size=16, body_h=4.6)
    d.text(s, X0, 6.35, W0, 0.4, "Đặc tả gồm 100 Use Case (36 mức Cao, 45 Trung bình, 19 Thấp)",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    # 5. Đối tượng sử dụng
    s = d.slide("Đối tượng sử dụng và nghiệp vụ chính", notes=(
        f"[{TIEP} · 0,75 phút]\nBa nhóm người dùng chính và các hệ thống bên ngoài. "
        "Nhấn mạnh quản trị nền tảng được chia 6 vai trò với 56 quyền, không phải một tài khoản admin chung."))
    d.table(s, X0, 1.15, W0, [
        ["Tác nhân", "Nghiệp vụ chính"],
        ["Người mua", "Tìm kiếm có/không dấu, giỏ hàng, đặt hàng và thanh toán, theo dõi đơn, đổi trả, "
                      "chat với cửa hàng, hỏi trợ lý AI"],
        ["Người bán", "Đăng ký cửa hàng (KYC), sản phẩm/SKU, nhập CSV, xử lý đơn, thiết kế website, "
                      "gắn tên miền, voucher, Flash Sale, rút tiền"],
        ["Quản trị nền tảng\n(6 vai trò, 56 quyền)", "Duyệt cửa hàng, kiểm duyệt sản phẩm, khiếu nại, "
                      "đối soát và chi trả, chăm sóc khách hàng, nhật ký kiểm toán"],
        ["Hệ thống ngoài", "Cổng thanh toán, hãng vận chuyển, LLM, Cloudflare (DNS, tên miền)"],
    ], [2.5, 6.9], size=15, row_h=1.05)

    # 6. Quy trình nghiệp vụ
    s = d.slide("Quy trình nghiệp vụ tổng quan", notes=(
        f"[{TIEP} · 0,75 phút]\nĐi theo sơ đồ: người bán đăng ký, quản trị duyệt, người bán dựng website và đăng sản phẩm, "
        "người mua đặt hàng và thanh toán, đơn được giao, tiền giữ lại rồi chi trả cho người bán. "
        "Chuyển lời cho Tân trình bày kiến trúc."))
    d.figure(s, "fig_1_1_business_flow.png", 1.05, 5.55,
             caption="Từ đăng ký cửa hàng đến vận hành và chi trả cho người bán")

    # ============================================ PHẦN 2 – KIẾN TRÚC (Tân)
    s = d.slide("Kiến trúc tổng thể", notes=(
        f"[{TAN} · 1 phút]\nTrình duyệt chỉ nói chuyện với Next.js BFF. BFF gọi API Gateway qua mạng nội bộ. "
        "Gateway chuyển tiếp tới 12 microservice bằng gRPC; các sự kiện như đơn đã tạo, thanh toán thành công "
        "đi qua NATS JetStream. Mỗi service có CSDL riêng."))
    b = d.figure(s, "fig_3_1_arch_overview.png", 1.0, 4.85)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.2, [
        "Trình duyệt gọi Next.js BFF, BFF gọi API Gateway",
        "Gateway gọi 12 service bằng gRPC, các service báo sự kiện cho nhau qua NATS",
    ], size=16, spacing=1.1)

    s = d.slide("Phân rã 13 service", notes=(
        f"[{TAN} · 1 phút]\nTách theo miền nghiệp vụ. 11 service viết bằng Go cho tốc độ phát triển; "
        "payment và aiops viết bằng Rust vì cần an toàn bộ nhớ, tính tiền chính xác và chạy nền nhẹ."))
    d.table(s, X0, 1.1, W0, [
        ["Service", "Ngôn ngữ", "Phụ trách"],
        ["gateway", "Go", "Nhận request, giới hạn tần suất, kiểm quyền"],
        ["user", "Go", "Tài khoản, đăng nhập, cửa hàng, website, tên miền"],
        ["product, search", "Go", "Sản phẩm, SKU, tồn kho, tìm kiếm"],
        ["cart, promotion, order", "Go", "Giỏ hàng, voucher, Flash Sale, đơn hàng"],
        ["payment", "Rust", "Thanh toán, sổ cái, chi trả cho người bán"],
        ["shipping", "Go", "Phí vận chuyển, vận đơn"],
        ["chat, notification, assistant", "Go", "Chat, email, thông báo, trợ lý AI"],
        ["aiops", "Rust", "Phát hiện bất thường từ số liệu giám sát"],
    ], [3.2, 1.3, 4.9], size=14, row_h=0.6)
    d.caption(s, X0, 6.6, W0, "Mỗi service có CSDL PostgreSQL riêng (10 CSDL)")

    s = d.slide("Giao tiếp giữa các service", notes=(
        f"[{TAN} · 1 phút]\nGọi đồng bộ dùng gRPC có timeout, retry và circuit breaker. "
        "Bất đồng bộ dùng Transactional Outbox: sự kiện được ghi cùng transaction nghiệp vụ nên không mất, "
        "sau đó mới phát lên NATS. Consumer bỏ qua sự kiện trùng theo event_id; lỗi lặp lại đưa vào DLQ."))
    b = d.figure(s, "fig_3_6_outbox_dlq.png", 1.0, 3.6)
    d.bullets(s, X0, b + 0.2, W0, Y_END - b - 0.3, [
        "Gọi trực tiếp bằng gRPC, có timeout, thử lại và circuit breaker",
        "Sự kiện được ghi vào bảng outbox cùng transaction, sau đó mới gửi lên NATS",
        "Bên nhận bỏ qua sự kiện trùng; sự kiện lỗi nhiều lần được chuyển vào DLQ",
    ], size=16, spacing=1.15)

    s = d.slide("Thiết kế dữ liệu", notes=(
        f"[{TAN} · 0,75 phút]\nMỗi service sở hữu CSDL riêng, muốn lấy dữ liệu của service khác phải gọi gRPC "
        "hoặc nghe sự kiện. Dữ liệu người bán luôn lọc theo shop_id lấy từ JWT, không tin shop_id client gửi. "
        "Tiền lưu số nguyên VND, không dùng số thực."))
    b = d.figure(s, "fig_3_3_domain_erd.png", 1.0, 4.5)
    d.bullets(s, X0, b + 0.15, W0, Y_END - b - 0.25, [
        "Không service nào đọc thẳng CSDL của service khác",
        "Dữ liệu của shop luôn lọc theo shop_id lấy từ token, không lấy từ client",
        "Tiền lưu bằng số nguyên VND, không dùng số thực",
    ], size=16, spacing=1.05)

    s = d.slide("Công nghệ và triển khai", notes=(
        f"[{TAN} · 0,75 phút]\nĐiểm nhấn triển khai: mỗi lần cập nhật nhánh main, máy chủ tự build, chụp CSDL, "
        "đổi bản và kiểm tra sức khoẻ; lỗi thì tự quay về bản cũ. Helm chart đã kiểm trên cụm kind. "
        "Chuyển lời cho Thái về đa cửa hàng."))
    d.table(s, X0, 1.1, W0, [
        ["Lớp", "Công nghệ"],
        ["Giao diện", "Next.js 15, TypeScript, Tailwind CSS v4, shadcn/ui"],
        ["Dịch vụ", "Go (11 service), Rust (payment, aiops), gRPC/Protobuf"],
        ["Dữ liệu", "PostgreSQL 16, pgvector, Redis, Meilisearch, SeaweedFS"],
        ["Bất đồng bộ", "NATS JetStream, Transactional Outbox, DLQ"],
        ["Triển khai", "Docker Compose, Cloudflare Tunnel, Helm (thử trên kind); push main là tự deploy, lỗi thì tự quay lại bản cũ"],
        ["Giám sát", "OpenTelemetry, Prometheus, Loki, Tempo, Grafana (5 dashboard), k6"],
    ], [2.0, 7.4], size=15, row_h=0.75)

    # ============================================ PHẦN 3 – ĐA CỬA HÀNG (Thái)
    s = d.slide("Kiến trúc đa cửa hàng", notes=(
        f"[{THAI} · 1,25 phút]\nMọi website cửa hàng chạy chung một mã nguồn Next.js. Khi có request, BFF đọc Host, "
        "tra site đã xuất bản để biết shop_id, rồi mọi lời gọi xuống backend đều gắn shop_id đó. "
        "Client không tự chọn được shop. Giao diện sinh từ cấu hình JSON, xuất bản có phiên bản nên rollback được."))
    b = d.figure(s, "fig_3_5_multitenant_host.png", 1.0, 3.6)
    d.bullets(s, X0, b + 0.2, W0, Y_END - b - 0.3, [
        "Mọi website cửa hàng chạy chung một mã nguồn",
        "BFF xem tên miền của request để biết đang ở shop nào",
        "Giao diện lưu dạng JSON, mỗi lần xuất bản là một phiên bản, quay lại được",
        "Trên website cửa hàng không vào được trang người bán và quản trị",
    ], size=16, spacing=1.1)

    s = d.slide("Tên miền riêng cho từng cửa hàng", notes=(
        f"[{THAI} · 1 phút]\nĐi qua 4 bước. Hệ thống dùng Cloudflare Custom Hostname nên chứng chỉ TLS được cấp tự động "
        "sau khi xác minh DNS. Về bảo mật: cookie đăng nhập gắn riêng từng host, và link đặt lại mật khẩu "
        "không bao giờ gửi về tên miền do người bán kiểm soát. Trên bản demo, Cloudflare DNS chạy mock."))
    steps = [
        ("Mặc định có tên miền phụ", "<tên-shop>.nexusmartai.store"),
        ("Người bán thêm tên miền", "Hệ thống tạo Custom Hostname trên Cloudflare, trả bản ghi xác minh DNS"),
        ("Trỏ DNS và bấm Kiểm tra", "Trạng thái chuyển sang đã xác minh, cấp TLS tự động"),
        ("Tên miền riêng thành tên miền chính", "Truy cập tên miền phụ được chuyển hướng 308"),
    ]
    y = 1.15
    for i, (h, t) in enumerate(steps, 1):
        d.numbered(s, y, i, h, size=18)
        d.text(s, X0 + 0.55, y + 0.45, W0 - 0.55, 0.4, t, size=16)
        y += 1.0
    d.banner(s, X0, 5.3, W0, "Đăng nhập", [
        "Đăng nhập ở shop nào thì cookie chỉ dùng cho shop đó",
        "Link đặt lại mật khẩu luôn gửi về tên miền của nền tảng",
    ], size=16)
    d.text(s, X0, 6.72, W0, 0.3, "Bản demo đang giả lập phần Cloudflare", size=12, italic=True,
           color=RGBColor(0x59, 0x59, 0x59), align=PP_ALIGN.RIGHT)

    s = d.slide("Bảo mật và phân quyền", notes=(
        f"[{THAI} · 1,25 phút]\nXác thực: mật khẩu băm Argon2id, access token 15 phút, refresh token xoay vòng. "
        "Giữa các service cũng phải có token riêng của service gọi, và chỉ những service được liệt kê mới gọi được từng RPC. "
        "Phân quyền kiểm ở cả gateway và từng service, có kiểm quyền theo đối tượng để chống xem đơn của người khác. "
        "Chuyển lời cho Tuấn."))
    d.banner(s, X0, 1.15, half, "Xác thực", [
        "Mật khẩu băm Argon2id",
        "JWT EdDSA 15 phút, refresh token xoay vòng",
        "Service gọi nhau cũng phải có token, mỗi RPC chỉ cho vài service gọi",
        "Webhook kiểm chữ ký HMAC, quá 300 giây thì bỏ",
    ], size=18, body_h=4.1)
    d.banner(s, X0 + half + 0.3, 1.15, half, "Phân quyền và cô lập", [
        "RBAC ở gateway và từng service",
        "Quản trị chia 6 vai trò, khoá shop cần 2 người duyệt",
        "Không xem được đơn hay dữ liệu của người khác",
        "Trợ lý AI chỉ làm được những gì người dùng được làm",
    ], size=18, body_h=4.1)
    d.text(s, X0, 6.0, W0, 0.4, "Đã rà bảo mật nhiều vòng, không còn lỗi nghiêm trọng",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    # ============================================ PHẦN 4 – LUỒNG NGHIỆP VỤ (Tuấn, Tài)
    s = d.slide("Đặt hàng: Checkout Saga và Flash Sale", notes=(
        f"[{TUAN} · 1,5 phút]\nOrder điều phối saga: giữ tồn ở product, giữ voucher và suất Flash Sale ở promotion, "
        "tạo thanh toán ở payment. Bước nào lỗi thì chạy bù trừ ngược lại. Idempotency-Key giúp bấm Đặt hàng hai lần "
        "vẫn chỉ ra một đơn. Kết quả: 1.000 yêu cầu tranh 100 suất, bán đúng 100."))
    b = d.figure(s, "fig_2_9_seq_checkout_saga.png", 1.0, 3.9)
    d.bullets(s, X0, b + 0.2, W0, Y_END - b - 0.3, [
        "Bấm Đặt hàng 2 lần vẫn chỉ ra 1 đơn (Idempotency-Key)",
        "Giữ tồn kho bằng optimistic locking, suất Flash Sale trừ bằng Lua trên Redis",
        "Một bước lỗi thì order trả lại tồn kho, suất và voucher đã giữ",
    ], size=16, spacing=1.1)

    s = d.slide("Thanh toán và sổ cái ghi kép", notes=(
        f"[{TUAN} · 1,5 phút]\nWebhook từ cổng thanh toán phải đúng chữ ký HMAC và không quá 300 giây. "
        "Cùng một mã giao dịch gửi 10 lần chỉ ghi 1 bút toán. Sổ cái ghi kép: mọi giao dịch Nợ bằng Có, tiền là số nguyên VND. "
        "Tiền được giữ lại trước khi chi trả cho người bán. Chuyển lời cho Tài."))
    b = d.figure(s, "fig_2_10_seq_webhook_ledger.png", 1.0, 3.7)
    d.bullets(s, X0, b + 0.2, W0, Y_END - b - 0.3, [
        "Webhook gửi lại 10 lần vẫn chỉ ghi 1 bút toán",
        "Mỗi giao dịch ghi 2 bút toán, tổng Nợ luôn bằng tổng Có",
        "Tiền giữ lại một thời gian rồi mới chi trả cho người bán",
        "Giao dịch lệch khi đối soát được đưa cho kế toán xử lý",
    ], size=16, spacing=1.1)

    s = d.slide("Trợ lý AI và chat theo từng cửa hàng", notes=(
        f"[{TAI} · 1,5 phút]\nTrợ lý chỉ trả lời dựa trên sản phẩm và chính sách của đúng cửa hàng đang xem. "
        "Khi cần làm việc như tra đơn hay thêm giỏ, trợ lý gọi công cụ bằng chính JWT của người dùng nên không làm được "
        "gì vượt quyền người dùng. Lưu ý bộ thử chạy ở chế độ LLM mock; bản chạy thật dùng Claude."))
    d.image(s, SHOTS / "s_ai.jpg", 4.75, 1.15, 4.97, 3.4, border=True)
    d.bullets(s, X0, 1.1, 4.3, 3.7, [
        "Chỉ trả lời dựa trên sản phẩm và chính sách của shop đang xem",
        "Tìm sản phẩm, tra đơn, thêm giỏ thay người dùng, bằng quyền của người dùng",
        "Chặn prompt injection, che thông tin cá nhân trong log",
        "Người mua chat trực tiếp với shop, nhận thông báo qua email",
    ], size=16, spacing=1.1)
    d.banner(s, X0, 5.1, W0, "Kết quả bộ thử (chạy với LLM giả lập)", [
        "109/109 câu hỏi trả lời đúng, chặn 51/51 ca prompt injection",
    ], size=16)

    # ============================================ PHẦN 5 – SẢN PHẨM VÀ DEMO (Tiệp)
    s = d.slide("Giao diện website cửa hàng", notes=(
        f"[{TIEP} · 0,75 phút]\nHai cửa hàng khác nhau, cùng một mã nguồn nhưng logo, màu, phông chữ và bố cục khác nhau "
        "vì giao diện sinh từ cấu hình JSON của từng shop."))
    gap = 0.3
    w = (W0 - gap) / 2
    b1 = d.shot(s, "s_home.jpg", X0, 1.2, w, "Mẫu nền sáng")
    d.shot(s, "s_home_dark.jpg", X0 + w + gap, 1.2, w, "Mẫu nền tối")
    d.bullets(s, X0, b1 + 0.35, W0, Y_END - b1 - 0.45, [
        "Mỗi shop tự chọn logo, màu, phông chữ, bố cục",
        "Người mua tìm kiếm, đặt hàng, theo dõi đơn ngay trên website của shop",
        "Nút Hỗ trợ để hỏi trợ lý AI hoặc chat với shop",
    ], size=16, spacing=1.15)

    s = d.slide("Kênh Người Bán và Trang quản trị", notes=(
        f"[{TIEP} · 0,75 phút]\nHai ảnh trên là Kênh Người Bán: trình thiết kế website và quản lý sản phẩm. "
        "Hai ảnh dưới là Trang quản trị: tổng quan vận hành và kiểm duyệt sản phẩm. Menu hiện theo vai trò."))
    w2 = 3.9  # 2 hàng ảnh + chú thích vừa vùng nội dung, không đè footer
    xl = X0 + (W0 - 2 * w2 - gap) / 2
    y2 = d.shot(s, "s_seller_site.jpg", xl, 1.05, w2, "Người bán – thiết kế website")
    d.shot(s, "s_seller_products.jpg", xl + w2 + gap, 1.05, w2, "Người bán – quản lý sản phẩm")
    d.shot(s, "a_overview.jpg", xl, y2 + 0.1, w2, "Quản trị – tổng quan vận hành")
    d.shot(s, "a_moderation.jpg", xl + w2 + gap, y2 + 0.1, w2, "Quản trị – kiểm duyệt sản phẩm")

    s = d.slide("Demo thực tế", notes=(
        f"[{TIEP} (thao tác), {TAI} (phần AI/chat) · 2 phút]\nDemo trực tiếp trên nexusmartai.store. "
        "Chuẩn bị sẵn tài khoản người bán, quản trị, người mua và một tên miền mẫu. "
        "Nếu mạng lỗi, chuyển ngay sang video quay sẵn."))
    demo = [
        "Đăng ký cửa hàng, quản trị viên duyệt",
        "Chọn mẫu, thiết kế và xuất bản website; gắn tên miền riêng",
        "Thêm sản phẩm và SKU (hoặc nhập CSV)",
        "Người mua tìm kiếm, đặt hàng, thanh toán VietQR (giả lập)",
        "Người bán xử lý đơn; người mua hỏi trợ lý AI, chat với cửa hàng",
    ]
    y = 1.3
    for i, t in enumerate(demo, 1):
        d.numbered(s, y, i, t, size=18)
        y += 0.85
    d.banner(s, X0, 5.75, W0, "Demo trên nexusmartai.store", [
        "Có video quay sẵn phòng khi mạng lỗi",
    ], size=16)

    # ============================================ PHẦN 6 – KẾT QUẢ (Tiệp)
    s = d.slide("Kiểm thử và đánh giá", notes=(
        f"[{TIEP} · 1 phút]\nKiểm thử nhiều tầng: unit, tích hợp với CSDL thật, E2E backend và web, đo tải bằng k6, chaos. "
        "Các con số chính đều đạt chỉ tiêu. Kịch bản chưa đạt sẽ nói ở slide sau."))
    d.table(s, X0, 1.1, W0, [
        ["Hạng mục", "Chỉ tiêu", "Kết quả"],
        ["Unit test và test với CSDL thật", "Không ca nào lỗi", "Đạt, 11/11 service"],
        ["Test E2E backend và web", "Không ca nào lỗi", "Đạt 481 ca backend, 97 ca web"],
        ["Tìm kiếm 20.021 sản phẩm", "p95 < 200 ms", "p95 = 42,97 ms"],
        ["Flash Sale: 1.000 yêu cầu, 100 suất", "Không bán vượt", "Bán đúng 100/100"],
        ["Chat: 1.000 kết nối WebSocket", "0 lỗi", "1.000/1.000"],
        ["Đặt hàng 200 VU (có rate limit)", "p95 < 1 s, 0 lỗi 5xx", "p95 = 204,95 ms, 0 lỗi 5xx"],
        ["Chaos 5 kịch bản (AIOps)", "Phát hiện < 120 s", "5/5, trung bình 19 s"],
    ], [3.6, 2.2, 3.6], size=14, row_h=0.64)
    d.caption(s, X0, 6.4, W0, "Số liệu đo trên bản v1.0.2")

    s = d.slide("Kết quả đạt được và hạn chế", notes=(
        f"[{TIEP} · 0,75 phút]\nĐối chiếu với mục tiêu ban đầu: 65 Use Case đủ, 27 một phần, 8 chưa có và cả 8 đều mức Thấp. "
        "Nói thẳng hạn chế: tích hợp ngoài còn mock, bộ thử AI chưa chấm trên LLM thật, và kịch bản tải 200 VU khi tắt "
        "rate limit trên 1 bản sao chưa đạt do tranh chấp khoá trên SKU nóng."))
    d.banner(s, X0, 1.1, half, "Đã đạt", [
        "65/100 Use Case làm đủ, 27 làm một phần",
        "8 Use Case chưa làm đều ở mức Thấp",
        "24 cửa hàng mẫu, mỗi shop một website",
        "Đặt hàng và thanh toán không lệch tồn kho, không lệch tiền",
        "Có trợ lý AI, chat, giám sát",
        "Đang chạy thật tại nexusmartai.store",
    ], size=18, body_h=5.2)
    d.banner(s, X0 + half + 0.3, 1.1, half, "Hạn chế", [
        "Thanh toán, vận chuyển còn giả lập",
        "Chưa chấm trợ lý AI trên LLM thật",
        "Mới chạy trên 1 máy chủ",
        "Tắt giới hạn tần suất, 200 người đặt cùng lúc thì chậm (p95 7,9 s)",
    ], size=18, body_h=5.2)

    s = d.slide("Phân công công việc", notes=(
        f"[{TIEP} · 0,5 phút]\nMỗi thành viên phụ trách trọn một nhóm service, từ thiết kế, code đến kiểm thử. "
        "Đóng góp chia đều 20%."))
    d.table(s, X0, 1.15, W0,
            [["STT", "Họ và tên", "Mã SV", "Phụ trách", "Đóng góp"]] +
            [[str(i + 1), n, sid, r, "20%"] for i, (sid, n, r) in enumerate(MEMBERS)],
            [0.55, 2.3, 1.55, 4.1, 0.95], size=14, row_h=0.9)

    s = d.slide("Kết luận và hướng phát triển", notes=(
        f"[{TIEP} · 0,5 phút]\nTóm lại một câu kết luận, nêu 3 hướng phát triển theo thời gian, "
        "rồi cảm ơn Hội đồng và mời đặt câu hỏi."))
    d.text(s, X0, 1.15, W0, 0.8,
           "Nhóm đã làm xong nền tảng đa cửa hàng theo microservice và đưa lên chạy thật.", size=17, bold=True)
    rows = [
        ("Ngắn hạn", "Nối thanh toán, vận chuyển thật; chấm lại trợ lý AI trên LLM thật; tối ưu tải đặt hàng"),
        ("Trung hạn", "Chuyển lên Kubernetes trên cloud để chạy nhiều máy"),
        ("Dài hạn", "Làm nốt các Use Case còn thiếu, thêm gợi ý sản phẩm theo từng người mua"),
    ]
    y = 2.25
    for i, (h, t) in enumerate(rows, 1):
        d.numbered(s, y, i, h)
        d.text(s, X0 + 0.55, y + 0.5, W0 - 0.55, 0.9, t, size=16)
        y += 1.5

    s = d.prs.slides.add_slide(d.layout["Cover"])
    for sh in list(s.placeholders):
        idx = sh.placeholder_format.idx
        if idx == 0:
            set_text(sh, "Xin cảm ơn Hội đồng!")
        elif idx == 1:
            set_text(sh, "Nhóm rất mong nhận được câu hỏi và góp ý của Hội đồng.")
        elif idx in (10, 11):
            sh._element.getparent().remove(sh._element)
    d.notes(s, f"[{TIEP} · –]\nCảm ơn và mời Hội đồng đặt câu hỏi.")

    d.drop_template_slides(keep_ids={id(cover), id(toc)})
    d.prs.save(OUT)
    print("saved", OUT, len(d.prs.slides), "slides")


if __name__ == "__main__":
    build()
