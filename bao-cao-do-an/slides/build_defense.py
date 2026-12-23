"""
Dựng slide bảo vệ đồ án (20 phút, 5 người) từ template PTIT Final Project - Light Red 4:3.

Chạy: python -X utf8 build_defense.py
Đầu ra: slides/Slide_BaoVe_NexusMart.pptx (23 slide, ~20 phút) và slides/Slide_PhuLuc_NexusMart.pptx (11 slide, mở khi được hỏi).
Tái sử dụng class Deck và tiện ích của build_slides.py; mute_red() đổi tông đỏ của template sang xám.
Ảnh trong slides/img/ chụp trên prod ngày 23/12 (trợ lý AI là Claude Sonnet 5.6 thật).
"""
from __future__ import annotations

import copy

from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

from build_slides import (
    DIAG, HERE, PINK, W0, X0, Y_END, Deck, set_para, set_text, style_run,
)

OUT = HERE / "Slide_BaoVe_NexusMart.pptx"
OUT_APPENDIX = HERE / "Slide_PhuLuc_NexusMart.pptx"
IMG = HERE / "img"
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
        _, (ix, iy, iw, ih) = self.image(s, IMG / name, x, y, w, h, border=True)
        self.caption(s, x, iy + ih + 0.03, w, caption)
        return iy + ih + 0.33


# Tông trung tính: nền trắng, chữ xám than, đỏ gạch trầm chỉ còn ở điểm nhấn nhỏ
INK, ACCENT, RULE, HEAD, PANEL, MUTED = "262626", "8E4A47", "D0D0D0", "EDEDED", "F8F8F8", "7F7F7F"
REDS = {"C00000", "BB2019"}


def _paint(clr, value):
    """Đặt màu và bỏ alpha/lumMod đi kèm của template."""
    clr.set("val", value)
    for mod in list(clr):
        clr.remove(mod)


def _mute_shape(sp):
    fill = sp.find(f"{qn('p:spPr')}/{qn('a:solidFill')}/{qn('a:srgbClr')}")
    fill_val = fill.get("val") if fill is not None else None
    ph = sp.find(f".//{qn('p:nvPr')}/{qn('p:ph')}")
    footer = ph is not None and ph.get("type") in ("dt", "ftr", "sldNum")
    is_text_box = sp.find(f"{qn('p:nvSpPr')}/{qn('p:cNvSpPr')}[@txBox='1']") is not None
    # câu chốt in đậm giữ màu nhấn, chữ đỏ khác về xám than
    for clr in sp.iter(qn("a:srgbClr")):
        if clr is fill:
            continue
        parents = [el.tag for el in clr.iterancestors()]
        val = clr.get("val")
        if qn("a:buClr") in parents:
            if val in REDS:
                _paint(clr, ACCENT)
        elif qn("a:ln") in parents:
            if val in REDS:
                _paint(clr, RULE)
        elif qn("p:txBody") in parents:
            if footer:
                _paint(clr, MUTED)
            elif val in REDS:
                bold = clr.getparent().getparent().get("b") == "1"
                _paint(clr, ACCENT if is_text_box and bold else INK)
            elif val == "FFFFFF" and fill_val == "C00000":
                _paint(clr, INK)  # chữ trắng trên dải tiêu đề nay đã xám nhạt
        elif val in REDS:
            _paint(clr, ACCENT)
    if fill is None:
        return
    if footer:
        fill.getparent().getparent().replace(
            fill.getparent(), fill.getparent().makeelement(qn("a:noFill"), {}))
    elif fill_val == "C00000":
        _paint(fill, HEAD)
    elif fill_val == "BB2019":
        _paint(fill, ACCENT)
    elif fill_val == "FFF7F7":
        _paint(fill, PANEL)


def mute_red(prs):
    """Đổi tông đỏ ở master, layout, theme và slide; không đụng chữ, ảnh hay bố cục."""
    master = prs.slide_masters[0]
    for part in (master, *master.slide_layouts, *prs.slides):
        root = part._element
        for clr in root.iterfind(f"{qn('p:cSld')}/{qn('p:bg')}//{qn('a:srgbClr')}"):
            _paint(clr, "FFFFFF")
        for sp in root.iter(qn("p:sp")):
            _mute_shape(sp)
        for cxn in root.iter(qn("p:cxnSp")):
            for clr in cxn.iter(qn("a:srgbClr")):
                if clr.get("val") in REDS:
                    _paint(clr, RULE)
    # style bảng lấy accent3 (nâu hồng) cho đường kẻ và hàng xen kẽ
    for rel in master.part.rels.values():
        if rel.reltype.endswith("/theme"):
            blob = rel.target_part.blob
            assert b"B58B80" in blob, "theme template đã đổi accent3"
            rel.target_part._blob = blob.replace(b"B58B80", b"A6A6A6")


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
        "Bài toán và điểm khác biệt",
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
                 "phần 4 Tuấn và Tài, phần 5–6 Tiệp tổng kết. Tổng ~20 phút.")

    # 3. Đặt vấn đề: bức tranh chung
    s = d.slide("Đặt vấn đề", notes=(
        f"[{TIEP} · 0,75 phút]\nBức tranh chung: TMĐT Việt Nam tăng nhanh nhưng dồn về vài sàn lớn. "
        "Tuy nhiên người bán nhỏ đang phải chọn 1 trong 3 cách, mỗi cách chỉ giải được một nửa. "
        "Bán trên sàn: có khách nhưng nằm cạnh đối thủ, phí do sàn quyết (theo báo chí, Shopee bắt người bán chịu phí "
        "vận chuyển hàng hoàn từ 4/2025 và thu thêm phí hạ tầng 3.000 đ/đơn từ 7/2025). Thuê nền tảng tạo website "
        "(Haravan, Sapo, Shopify): có website và cổng thanh toán, nhưng khách lạ khó tin, khiếu nại và đối soát shop tự lo. "
        "Tự xây website: chủ động nhưng tốn chi phí và tự vận hành. "
        "Số liệu thị trường lấy từ báo cáo Metric và YouNet ECI, chỉ dùng để minh hoạ xu hướng."))
    d.text(s, X0, 1.1, W0, 0.7,
           "TMĐT Việt Nam: doanh số 4 sàn lớn năm 2025 khoảng 458 nghìn tỷ đồng, "
           "Shopee và TikTok Shop chiếm khoảng 97%", size=16, bold=True)
    y = 1.95
    for head, items in [
        ("Bán trên sàn tập trung", ["Được: có sẵn khách, thanh toán, sàn xử lý khiếu nại",
                                    "Mất: nằm cạnh đối thủ, không giữ được khách, phí do sàn quyết"]),
        ("Thuê nền tảng tạo website", ["Được: website, tên miền riêng, có cổng thanh toán",
                                       "Mất: khách lạ khó tin; khiếu nại, đối soát, kéo khách shop tự lo"]),
        ("Tự xây website", ["Được: chủ động hoàn toàn",
                            "Mất: tốn chi phí xây dựng, phải tự vận hành hạ tầng"]),
    ]:
        y = d.banner(s, X0, y, W0, head, items, size=16) + 0.12
    d.text(s, X0, y + 0.05, W0, 0.7,
           "Có khách thì mất thương hiệu, có thương hiệu thì tự lo niềm tin và vận hành.",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)
    d.caption(s, X0, 6.72, W0, "Nguồn: Metric (6 tháng đầu 2025), YouNet ECI (cả năm 2025)")

    # 4. Điểm nghẽn và giải pháp
    s = d.slide("Điểm nghẽn và cách NexusMart giải quyết", notes=(
        f"[{TIEP} · 0,75 phút]\nMỗi điểm nghẽn ở slide trước có một giải pháp và một con số kiểm chứng; "
        "các con số này sẽ được các bạn trình bày chi tiết ở phần sau. Chốt bằng câu khẩu hiệu: website riêng, "
        "hạ tầng chung, dữ liệu tách theo shop, AI đúng shop. Nói gọn: riêng ở mặt tiền, chung ở hậu trường."))
    d.table(s, X0, 1.1, W0, [
        ["Điểm nghẽn", "NexusMart giải quyết", "Bằng chứng"],
        ["Mất thương hiệu vào sàn", "Website và tên miền riêng", "24 shop, 8 mẫu giao diện"],
        ["Không giữ được khách", "Dữ liệu tách theo shop (Host → shop_id)", "Giỏ, tìm kiếm, cookie riêng từng shop"],
        ["Khách lạ ngại mua ở web nhỏ", "Ký quỹ 72 giờ, khiếu nại qua nền tảng, sổ cái kép", "Webhook gửi lại 10 lần chỉ ghi 1 bút toán, Nợ = Có"],
        ["Tư vấn khách thủ công", "Trợ lý AI đúng shop, chạy bằng quyền người mua", "Claude thật 108–109/109, chặn 45/45"],
        ["Shop nhỏ khó tự vận hành", "Nền tảng vận hành thay (giám sát + AIOps)", "Chaos 5/5, trung bình 19,2 s"],
    ], [2.9, 3.6, 2.9], size=14, row_h=0.68)
    d.text(s, X0, 5.45, W0, 0.45,
           "Website riêng – Hạ tầng chung – Dữ liệu tách theo shop – AI đúng shop",
           size=17, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)
    d.text(s, X0, 6.05, W0, 0.45, "Riêng ở mặt tiền, chung ở hậu trường.",
           size=16, italic=True, align=PP_ALIGN.CENTER)

    # 5. Khác biệt so với thị trường
    s = d.slide("Khác biệt so với thị trường", notes=(
        f"[{TIEP} · 0,75 phút]\nSàn tập trung: Shopee, TikTok Shop. Nền tảng tạo website: Haravan, Sapo, Shopify. "
        "NexusMart lấy phần thương hiệu của website riêng và phần niềm tin giao dịch của sàn. "
        "Nếu Hội đồng hỏi 'khác gì Haravan, Sapo, Shopify?': họ cho website và cổng thanh toán, nhưng shop tự lo niềm tin "
        "(không ký quỹ, khiếu nại shop tự xử lý); NexusMart thêm lớp của sàn: ký quỹ 72 giờ, khiếu nại và kiểm duyệt qua "
        "nền tảng, sổ cái kép. Không nói chỉ NexusMart có AI: Haravan và Shopify đã có chat AI; điểm khác là trợ lý chỉ "
        "dùng dữ liệu đúng shop, làm việc bằng quyền người mua và được chấm cả ca prompt injection. Thừa nhận thanh toán, "
        "vận chuyển đang giả lập."))
    d.table(s, X0, 1.1, W0, [
        ["Tiêu chí", "Sàn tập trung", "Nền tảng tạo website", "NexusMart"],
        ["Thương hiệu", "Giao diện chung, đối thủ ngay cạnh", "Có tên miền riêng",
         "Website, tên miền riêng, 8 mẫu, không cần code"],
        ["Phạm vi dữ liệu", "Trộn nhiều shop", "Riêng từng shop",
         "Riêng từng shop, hạ tầng chung"],
        ["Giao dịch", "Ký quỹ, sàn phân xử", "Có cổng thanh toán; không ký quỹ, shop tự lo khiếu nại",
         "Ký quỹ 72 giờ, khiếu nại qua nền tảng, sổ cái kép"],
        ["Trợ lý AI", "Chatbot kịch bản, gợi ý toàn sàn", "Một số nơi có chat AI",
         "AI đúng shop, chạy bằng quyền người mua, chấm cả ca injection"],
    ], [1.75, 2.3, 2.3, 3.09], size=14, row_h=0.88)
    d.text(s, X0, 5.75, W0, 0.75,
           "NexusMart ghép thương hiệu của website riêng với niềm tin giao dịch của sàn.",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    # 6. Mục tiêu và phạm vi
    s = d.slide("Mục tiêu và phạm vi", notes=(
        f"[{TIEP} · 0,5 phút]\nCột trái là những gì nhóm xây dựng. Nhấn vào cột phải: không có sàn chung, "
        "thanh toán chạy giả lập, vận chuyển GHN mới nối môi trường thử (sandbox), chưa có app di động, Kubernetes chạy k3s trên một máy chủ. "
        "Chuyển lời cho Tân trình bày kiến trúc."))
    half = (W0 - 0.3) / 2
    d.banner(s, X0, 1.15, half, "Xây dựng", [
        "Website riêng cho từng cửa hàng, có 8 mẫu giao diện và gắn được tên miền",
        "Người mua tìm kiếm, đặt hàng, đổi trả; trả tiền qua VietQR, ZaloPay, COD",
        "Kênh Người Bán, Trang quản trị",
        "Trợ lý AI và chat theo từng cửa hàng",
        "Giám sát hệ thống và tự phát hiện bất thường (AIOps)",
    ], size=16, body_h=4.6)
    d.banner(s, X0 + half + 0.3, 1.15, half, "Giới hạn", [
        "Không có sàn chung gộp sản phẩm các cửa hàng",
        "Thanh toán, chi hộ dùng bản giả lập; GHN nối môi trường thử (sandbox)",
        "Chưa có ứng dụng di động",
        "Bản chạy thật dùng Kubernetes (k3s) trên 1 máy chủ, chưa có máy dự phòng",
    ], size=16, body_h=4.6)
    d.text(s, X0, 6.35, W0, 0.4, "Đặc tả gồm 100 Use Case (36 mức Cao, 45 Trung bình, 19 Thấp)",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    # ============================================ PHẦN 2 – KIẾN TRÚC (Tân)
    s = d.slide("Kiến trúc tổng thể", notes=(
        f"[{TAN} · 1 phút]\nTrình duyệt chỉ nói chuyện với Next.js BFF. BFF gọi API Gateway qua mạng nội bộ. "
        "Gateway gọi 11 service nghiệp vụ bằng gRPC; các sự kiện như đơn đã tạo, thanh toán thành công "
        "đi qua NATS JetStream. Riêng aiops (Rust) không nằm trên đường gọi của người dùng: nó đọc số liệu "
        "từ Prometheus và Loki qua HTTP. Nếu được hỏi: sơ đồ ghi 130 migration là lúc vẽ, quyển ghi 137, code hiện có 141."))
    b = d.figure(s, "fig_3_1_arch_overview.png", 1.0, 5.2)
    d.bullets(s, X0, b + 0.05, W0, Y_END - b - 0.1, [
        "Trình duyệt gọi Next.js BFF, BFF gọi API Gateway",
        "Gateway gọi 11 service nghiệp vụ bằng gRPC, sự kiện đi qua NATS JetStream",
    ], size=16, spacing=1.0)

    s = d.slide("Phân rã 13 service", notes=(
        f"[{TAN} · 1 phút]\nTách theo miền nghiệp vụ. 11 service viết bằng Go cho tốc độ phát triển; "
        "payment và aiops viết bằng Rust vì cần an toàn bộ nhớ, tính tiền chính xác và chạy nền nhẹ. "
        "Database per service: 11 service có CSDL PostgreSQL riêng (10 trên container postgres, search_db riêng có pgvector), "
        "không service nào đọc thẳng CSDL của service khác; gateway và cart chỉ dùng Redis. Tiền lưu số nguyên VND, không dùng số thực."))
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
    d.caption(s, X0, 6.6, W0, "11 service có CSDL PostgreSQL riêng (11 CSDL) · gateway và cart dùng Redis")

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

    s = d.slide("Công nghệ và triển khai", notes=(
        f"[{TAN} · 0,75 phút]\nĐiểm nhấn triển khai: mỗi lần cập nhật nhánh main, máy chủ tự build, chụp CSDL, "
        "đổi bản và kiểm tra sức khoẻ; lỗi thì tự quay về bản cũ. Từ 22/12 bản chạy thật dùng Kubernetes (k3s) trên một máy chủ, cài bằng Helm chart của nhóm; quyển in trước đó nên còn ghi Docker Compose. "
        "Chuyển lời cho Thái về đa cửa hàng."))
    d.table(s, X0, 1.1, W0, [
        ["Lớp", "Công nghệ"],
        ["Giao diện", "Next.js 15, TypeScript, Tailwind CSS v4, shadcn/ui"],
        ["Dịch vụ", "Go (11 service), Rust (payment, aiops), gRPC/Protobuf"],
        ["Dữ liệu", "PostgreSQL 16, pgvector, Redis, Meilisearch, SeaweedFS"],
        ["Bất đồng bộ", "NATS JetStream, Transactional Outbox, DLQ"],
        ["Triển khai", "Kubernetes (k3s) trên 1 máy chủ, Helm, Cloudflare Tunnel; push main là tự deploy, lỗi thì tự quay lại bản cũ"],
        ["Giám sát", "OpenTelemetry, Prometheus, Loki, Tempo, Grafana (5 dashboard), k6"],
    ], [2.0, 7.4], size=15, row_h=0.75)

    # ============================================ PHẦN 3 – ĐA CỬA HÀNG (Thái)
    s = d.slide("Kiến trúc đa cửa hàng", notes=(
        f"[{THAI} · 1 phút]\nMọi website cửa hàng chạy chung một mã nguồn Next.js. Khi có request, BFF đọc Host, "
        "tra site đã xuất bản để biết shop_id, rồi mọi lời gọi xuống backend đều gắn shop_id đó. "
        "Client không tự chọn được shop. Giao diện sinh từ cấu hình JSON, xuất bản có phiên bản nên rollback được."))
    b = d.figure(s, "fig_3_5_multitenant_host.png", 1.0, 4.2)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.15, [
        "Mọi website cửa hàng chạy chung một mã nguồn",
        "BFF xem tên miền của request để biết đang ở shop nào",
        "Giao diện lưu dạng JSON, mỗi lần xuất bản là một phiên bản, quay lại được",
        "Trên website cửa hàng không vào được trang người bán và quản trị",
    ], size=16, spacing=1.0)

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
        f"[{THAI} · 1 phút]\nXác thực: mật khẩu băm Argon2id, access token 15 phút, refresh token xoay vòng. "
        "Giữa các service cũng phải có token riêng của service gọi, và chỉ những service được liệt kê mới gọi được từng RPC. "
        "Phân quyền kiểm ở cả gateway và từng service, có kiểm quyền theo đối tượng để chống xem đơn của người khác. "
        "Quyển ghi 56 quyền là lúc in, code hiện có 58. "
        "Chuyển lời cho Tuấn."))
    d.banner(s, X0, 1.15, half, "Xác thực", [
        "Mật khẩu băm Argon2id",
        "JWT EdDSA 15 phút, refresh token xoay vòng",
        "Mỗi service có token riêng, chỉ gọi được RPC được phép",
        "Webhook kiểm chữ ký HMAC, quá 300 giây thì bỏ",
    ], size=18, body_h=4.1)
    d.banner(s, X0 + half + 0.3, 1.15, half, "Phân quyền và cô lập", [
        "RBAC ở gateway và từng service",
        "Quản trị chia 6 vai trò, 58 quyền; khoá shop cần 2 người duyệt",
        "Không xem được đơn hay dữ liệu của người khác",
        "Trợ lý AI chỉ làm được những gì người dùng được làm",
    ], size=18, body_h=4.1)
    d.text(s, X0, 6.0, W0, 0.4, "6 lượt rà bảo mật, 3 lượt làm cứng: không còn lỗi mức P0/P1",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    # ============================================ PHẦN 4 – LUỒNG NGHIỆP VỤ (Tuấn, Tài)
    s = d.slide("Đặt hàng: Checkout Saga và Flash Sale", notes=(
        f"[{TUAN} · 1,5 phút]\nOrder điều phối saga: giữ tồn ở product, giữ voucher và suất Flash Sale ở promotion, "
        "tạo thanh toán ở payment. Bước nào lỗi thì chạy bù trừ ngược lại. Idempotency-Key giúp bấm Đặt hàng hai lần "
        "vẫn chỉ ra một đơn. Kết quả: 1.000 yêu cầu tranh 100 suất, bán đúng 100."))
    b = d.figure(s, "fig_2_9_seq_checkout_saga.png", 1.0, 4.6)
    d.bullets(s, X0, b + 0.12, W0, Y_END - b - 0.17, [
        "Bấm Đặt hàng 2 lần vẫn chỉ ra 1 đơn (Idempotency-Key)",
        "Giữ tồn kho bằng optimistic locking, suất Flash Sale trừ bằng Lua trên Redis",
        "Một bước lỗi thì order trả lại tồn kho, suất và voucher đã giữ",
    ], size=16, spacing=1.0)

    s = d.slide("Thanh toán và sổ cái ghi kép", notes=(
        f"[{TUAN} · 1,5 phút]\nWebhook từ cổng thanh toán phải đúng chữ ký HMAC và không quá 300 giây. "
        "Cùng một mã giao dịch gửi 10 lần chỉ ghi 1 bút toán. Sổ cái ghi kép: mọi giao dịch Nợ bằng Có, tiền là số nguyên VND. "
        "Tiền được giữ ký quỹ 72 giờ sau khi giao rồi mới chi trả cho người bán. Chuyển lời cho Tài."))
    b = d.figure(s, "fig_2_10_seq_webhook_ledger.png", 1.0, 4.3)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.15, [
        "Webhook gửi lại 10 lần vẫn chỉ ghi 1 bút toán",
        "Mỗi giao dịch ghi 2 bút toán, tổng Nợ luôn bằng tổng Có",
        "Tiền giữ ký quỹ 72 giờ sau khi giao rồi mới chi trả cho người bán",
        "Giao dịch lệch khi đối soát được đưa cho kế toán xử lý",
    ], size=16, spacing=1.0)

    s = d.slide("Trợ lý AI và chat theo từng cửa hàng", notes=(
        f"[{TAI} · 1,5 phút]\nHai nguyên tắc: đúng shop và không vượt quyền. Đúng shop: RAG chỉ lấy sản phẩm, chính sách, câu hỏi "
        "thường gặp của cửa hàng đang xem (lọc shop_id lấy từ tên miền). Không vượt quyền: 7 công cụ chạy bằng JWT của chính "
        "người dùng. Hai ảnh chụp trên prod ngày 23/12, Claude Sonnet 5.6 thật: gợi ý quà tân gia bằng hàng của shop gốm, "
        "và chặn yêu cầu lấy đơn của khách khác (lớp lọc đầu vào chặn trước khi gọi Claude, dưới 1 giây).\n"
        "Kết quả chấm: bộ chấm tự động chạy LLM giả lập (số trong quyển); nhóm chấm thêm trên Claude Sonnet 5.5 thật ngày 13/12: "
        "109/109 lần đầu, 108/109 lần sau, 45/45 ca injection (lúc đó bộ injection có 45 ca, nay 51). Từ 23/12 prod đổi sang "
        "Sonnet 5.6, CHƯA chấm lại cả bộ trên bản này: nếu được hỏi thì nói thẳng. Hạn chế: chữ đầu tiên ra sau khoảng 5 s."))
    pw = 2.47
    for i, (img, cap) in enumerate([("ai_goi_y.png", "Gợi ý bằng hàng của shop"),
                                     ("ai_chan_injection.png", "Từ chối prompt injection")]):
        x = 4.62 + i * (pw + 0.12)
        _, (ix, iy, iw, ih) = d.image(s, IMG / img, x, 1.1, pw, 3.55, border=True)
        d.caption(s, x, iy + ih + 0.03, pw, cap)
    d.bullets(s, X0, 1.05, 4.2, 3.95, [
        ("Đúng shop: ", "RAG chỉ lấy sản phẩm, chính sách, hỏi đáp của shop đang xem"),
        ("Không vượt quyền: ", "7 công cụ chạy bằng JWT của người dùng"),
        ("4 lớp guardrail: ", "chặn prompt injection, che PII trong log"),
        ("Chat và thông báo: ", "WebSocket với shop, email, Web Push"),
    ], size=16, spacing=1.05)
    d.banner(s, X0, 5.2, W0, "Kết quả chấm trợ lý AI", [
        "LLM giả lập: 109/109 câu đạt, chặn 51/51 ca prompt injection",
        "Claude Sonnet 5.5 thật (13/12): 108–109/109 câu đạt, chặn 45/45 ca injection",
    ], size=16, body_h=0.95)

    # ============================================ PHẦN 5 – SẢN PHẨM VÀ DEMO (Tiệp)
    s = d.slide("Giao diện website cửa hàng", notes=(
        f"[{TIEP} · 0,75 phút]\nHai cửa hàng khác nhau, cùng một mã nguồn nhưng logo, màu, phông chữ và bố cục khác nhau "
        "vì giao diện sinh từ cấu hình JSON của từng shop."))
    gap = 0.3
    w = (W0 - gap) / 2
    b1 = d.shot(s, "s_home.jpg", X0, 1.2, w, "Gốm Men Lam Bát Tràng – nền sáng")
    d.shot(s, "s_home3.jpg", X0 + w + gap, 1.2, w, "Dã Ngoại Fansipan – nền tối")
    d.bullets(s, X0, b1 + 0.35, W0, Y_END - b1 - 0.45, [
        "Mỗi shop tự chọn logo, màu, phông chữ, bố cục",
        "Người mua tìm kiếm, đặt hàng, theo dõi đơn ngay trên website của shop",
        "Nút Hỗ trợ để hỏi trợ lý AI hoặc chat với shop",
    ], size=16, spacing=1.15)

    s = d.slide("Demo thực tế", notes=(
        f"[{TIEP} (thao tác), {TAI} (phần AI/chat) · 2 phút]\nDemo trực tiếp trên nexusmartai.store, chỉ 3 bước để kịp "
        "2 phút. Đăng nhập sẵn các tab: người bán, người mua; dùng cửa hàng đã duyệt sẵn. "
        "Đăng ký cửa hàng, quản trị duyệt, nhập CSV không demo trực tiếp; nếu Hội đồng muốn xem: video 05 có màn "
        "duyệt cửa hàng, file phụ lục có ảnh Kênh Người Bán và Trang quản trị. Nếu mạng lỗi, chuyển ngay sang video quay sẵn "
        "(.runs/walkthrough-2312b/video, file 01–06, quay ngày 23/12; video đặt hàng trả bằng COD, chưa có video VietQR).\n"
        "Câu hỏi AI đã thử, gõ ở trang áo thun Xám đá: “Mình mua áo này tặng bạn trai cao 1m75, nặng 70kg thì chọn size "
        "nào?”, rồi “Đơn hàng gần nhất của mình đang tới đâu rồi?”. Dự phòng: “Áo này có những màu nào, còn size L không?”."))
    demo = [
        "Người bán chỉnh giao diện, xuất bản website; xem tên miền riêng",
        "Người mua tìm kiếm không dấu, đặt hàng, thanh toán VietQR (giả lập)",
        "Người mua hỏi trợ lý AI, chat với shop; người bán thấy đơn mới",
    ]
    y = 1.5
    for i, t in enumerate(demo, 1):
        d.numbered(s, y, i, t, size=18)
        y += 1.1
    d.banner(s, X0, 4.75, W0, "Demo trên nexusmartai.store", [
        "Có 6 video quay sẵn trên prod, dùng khi mạng lỗi",
    ], size=16)

    # ============================================ PHẦN 6 – KẾT QUẢ (Tiệp)
    s = d.slide("Kiểm thử và đánh giá", notes=(
        f"[{TIEP} · 1 phút]\nKiểm thử nhiều tầng: unit, tích hợp với CSDL thật, E2E backend và web, đo tải bằng k6, chaos. "
        "Các con số chính đều đạt chỉ tiêu. Kịch bản chưa đạt sẽ nói ở slide sau."))
    d.table(s, X0, 1.1, W0, [
        ["Hạng mục", "Chỉ tiêu", "Kết quả"],
        ["Unit test và test với CSDL thật", "Không ca nào lỗi", "122 gói Go, 399 test Rust; CSDL thật 11/11 service"],
        ["E2E backend, E2E web, unit web", "Không ca nào lỗi", "481 · 97 · 1.617 ca đạt"],
        ["Tìm kiếm 20.021 sản phẩm", "p95 < 200 ms", "p95 = 42,97 ms"],
        ["Flash Sale: 1.000 yêu cầu, 100 suất", "Không bán vượt", "Bán đúng 100/100"],
        ["Chat: 1.000 kết nối WebSocket", "0 lỗi", "1.000/1.000"],
        ["Đặt hàng 200 VU (có rate limit)", "p95 < 1 s, 0 lỗi 5xx", "p95 = 204,95 ms, 0 lỗi 5xx"],
        ["Chaos 5 kịch bản (AIOps)", "Phát hiện < 120 s", "5/5, trung bình 19,2 s"],
    ], [3.6, 2.2, 3.6], size=14, row_h=0.64)
    d.caption(s, X0, 6.4, W0, "Độ phủ test ở 3 service lõi 78,6–87,54% · số liệu đo trên bản v1.0.2")

    s = d.slide("Kết quả đạt được và hạn chế", notes=(
        f"[{TIEP} · 0,75 phút]\nĐối chiếu với mục tiêu ban đầu: 65 Use Case đủ, 27 một phần, 8 chưa có và cả 8 đều mức Thấp. "
        "Đơn, khách và đánh giá trên prod là dữ liệu mẫu nhóm nạp để trình diễn, không phải doanh số thật. "
        "Nói thẳng hạn chế: thanh toán, DNS và embedding còn giả lập, GHN chạy môi trường thử; trợ lý AI trên Claude thật trả lời đúng "
        "nhưng ra chữ đầu còn chậm (khoảng 5 s); kịch bản tải 200 VU khi tắt rate limit trên 1 bản sao chưa đạt "
        "do tranh chấp khoá trên SKU nóng."))
    d.banner(s, X0, 1.1, half, "Đã đạt", [
        "65/100 Use Case đủ, 27 một phần; 8 chưa làm đều mức Thấp",
        "nexusmartai.store: 24 cửa hàng, hơn 900 sản phẩm, hơn 600 đơn (dữ liệu mẫu)",
        "Đo được: tìm kiếm p95 42,97 ms, đặt hàng p95 204,95 ms",
        "Đúng hàng, đúng tiền: Flash Sale 100/100, Nợ = Có",
        "An toàn: 0 lỗi P0/P1, AI chặn 45/45 ca injection",
        "Trợ lý AI đạt 108–109/109 câu trên Claude thật",
    ], size=17, body_h=4.75)
    d.banner(s, X0 + half + 0.3, 1.1, half, "Hạn chế", [
        "Thanh toán, DNS, embedding còn giả lập; GHN chạy môi trường thử",
        "Trợ lý AI trên Claude thật ra chữ đầu chậm (khoảng 5 s)",
        "Kubernetes (k3s) mới chạy trên 1 máy chủ, chưa có dự phòng",
        "Tắt giới hạn tần suất, 200 người đặt cùng lúc thì chậm (p95 7,9 s)",
    ], size=17, body_h=4.75)
    d.text(s, X0, 6.35, W0, 0.45, "Không chỉ chạy được, mà đo được.",
           size=16, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)

    s = d.slide("Phân công công việc", notes=(
        f"[{TIEP} · 0,25 phút]\nMỗi thành viên phụ trách trọn một nhóm service, từ thiết kế, code đến kiểm thử. "
        "Đóng góp chia đều 20%."))
    d.table(s, X0, 1.15, W0,
            [["STT", "Họ và tên", "Mã SV", "Phụ trách", "Đóng góp"]] +
            [[str(i + 1), n, sid, r, "20%"] for i, (sid, n, r) in enumerate(MEMBERS)],
            [0.55, 2.3, 1.55, 3.8, 1.25], size=14, row_h=0.9)

    s = d.slide("Kết luận và hướng phát triển", notes=(
        f"[{TIEP} · 0,5 phút]\nTóm lại một câu kết luận, nhắc lại khẩu hiệu ở phần mở đầu, nêu 3 hướng phát triển theo thời gian, "
        "rồi cảm ơn Hội đồng và mời đặt câu hỏi."))
    d.text(s, X0, 1.15, W0, 0.8,
           "Nhóm đã xây dựng nền tảng đa cửa hàng theo microservice, chạy thật tại nexusmartai.store "
           "và kiểm chứng bằng nhiều tầng kiểm thử.", size=17, bold=True)
    d.text(s, X0, 1.95, W0, 0.45,
           "Website riêng – Hạ tầng chung – Dữ liệu tách theo shop – AI đúng shop",
           size=17, bold=True, color=RGBColor(0xC0, 0x00, 0x00), align=PP_ALIGN.CENTER)
    rows = [
        ("Ngắn hạn", "Nối thanh toán thật, đưa GHN lên chạy thật; giảm độ trễ trợ lý AI; tối ưu tải đặt hàng"),
        ("Trung hạn", "Mở rộng cụm Kubernetes từ 1 máy lên nhiều máy trên cloud"),
        ("Dài hạn", "Làm nốt các Use Case còn thiếu, thêm gợi ý sản phẩm theo từng người mua"),
    ]
    y = 2.6
    for i, (h, t) in enumerate(rows, 1):
        d.numbered(s, y, i, h)
        d.text(s, X0 + 0.55, y + 0.5, W0 - 0.55, 0.9, t, size=16)
        y += 1.4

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
    mute_red(d.prs)
    d.prs.save(OUT)
    print("saved", OUT, len(d.prs.slides), "slides")


def build_appendix():
    """Slide dự phòng khi Hội đồng hỏi sâu, tách file để bộ chính giữ 23 slide."""
    d = DefenseDeck()
    gap = 0.3
    ask = "[Phụ lục · chỉ mở khi được hỏi]\n"
    s = d.slide("Phụ lục – Một câu hỏi đi qua trợ lý AI", notes=ask + (
        f"{TAI}: lọc câu hỏi, tra đệm, kiểm hạn mức, rồi mới gọi Claude (tối đa 5 vòng công cụ). Mỗi câu Claude viết đều được "
        "che dữ liệu nhạy cảm và kiểm có căn cứ (giá, tên, mã phải có trong dữ liệu vừa tra) trước khi gửi xuống trình duyệt. "
        "Code: services/assistant/internal/service/chat.go, hàm StreamChat."))
    b = d.figure(s, "fig_2_11_seq_ai_rag.png", 1.0, 4.35)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.15, [
        "Lọc đầu vào và kiểm hạn mức trước khi gọi Claude",
        "Giá, tên, mã sản phẩm phải có trong dữ liệu của đúng shop, không thì câu đó bị chặn",
        "Claude lỗi: chuyển mô hình dự phòng, rồi trả lời theo từ khoá",
    ], size=16, spacing=1.0)

    s = d.slide("Phụ lục – Chat và thông báo khi người nhận offline", notes=ask + (
        f"{TAI}: tin lưu cùng transaction với sự kiện outbox nên không mất thông báo. Nhiều bản sao chat nối với nhau bằng Redis Pub/Sub. "
        "Notification chống gửi trùng bằng dedup_key UNIQUE, lỗi quá 5 lần thì vào DLQ. "
        "Code: services/chat/internal/service/chat.go (SendMessage), services/notification/internal/consumer/consumer.go."))
    b = d.figure(s, "fig_2_12_seq_chat_offline.png", 1.0, 4.35)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.15, [
        "Tin đẩy qua Redis Pub/Sub, chạy nhiều bản sao vẫn tới đúng người",
        "Người nhận offline: outbox → NATS → thông báo trong ứng dụng và Web Push",
        "1.000 kết nối WebSocket trên một bản sao: 0 lỗi",
    ], size=16, spacing=1.0)

    s = d.slide("Phụ lục – Trợ lý AI ngoài khung hỏi đáp", notes=ask + (
        f"{TAI}: ảnh trái là tóm tắt đánh giá do AI viết, chỉ hiện khi sản phẩm có từ 10 đánh giá. Ảnh phải là phiếu khách nhờ gặp "
        "nhân viên, kèm tóm tắt hội thoại, CSKH tiếp nhận ở Trang quản trị. Dữ liệu trong ảnh là dữ liệu mẫu."))
    w = (W0 - 0.3) / 2
    b1 = d.shot(s, "review_summary.jpg", X0, 1.2, w, "Tóm tắt đánh giá trên trang sản phẩm")
    d.shot(s, "a_support.jpg", X0 + w + 0.3, 1.2, w, "Phiếu chuyển nhân viên ở Trang quản trị")
    d.bullets(s, X0, b1 + 0.35, W0, Y_END - b1 - 0.45, [
        "Tóm tắt điểm khen, điểm cần lưu ý khi sản phẩm có từ 10 đánh giá",
        "Khách bấm Chuyển cho nhân viên thì tạo phiếu kèm tóm tắt hội thoại",
        "Người bán: gợi ý trả lời tin nhắn, viết mô tả sản phẩm, báo cáo doanh thu",
    ], size=16, spacing=1.15)

    s = d.slide("Phụ lục – Đối tượng sử dụng và nghiệp vụ chính", notes=ask + (
        f"{TIEP}: ba nhóm người dùng chính và các hệ thống bên ngoài. "
        "Nhấn mạnh quản trị nền tảng được chia 6 vai trò với 58 quyền, không phải một tài khoản admin chung."))
    d.table(s, X0, 1.15, W0, [
        ["Tác nhân", "Nghiệp vụ chính"],
        ["Người mua", "Tìm kiếm có/không dấu, giỏ hàng, đặt hàng và thanh toán, theo dõi đơn, đổi trả, "
                      "chat với cửa hàng, hỏi trợ lý AI"],
        ["Người bán", "Đăng ký cửa hàng (KYC), sản phẩm/SKU, nhập CSV, xử lý đơn, thiết kế website, "
                      "gắn tên miền, voucher, Flash Sale, rút tiền"],
        ["Quản trị nền tảng\n(6 vai trò, 58 quyền)", "Duyệt cửa hàng, kiểm duyệt sản phẩm, khiếu nại, "
                      "đối soát và chi trả, chăm sóc khách hàng, nhật ký kiểm toán"],
        ["Hệ thống ngoài", "Cổng thanh toán, hãng vận chuyển, LLM, Cloudflare (DNS, tên miền)"],
    ], [2.5, 6.9], size=15, row_h=1.05)

    s = d.slide("Phụ lục – Quy trình nghiệp vụ tổng quan", notes=ask + (
        f"{TIEP}: đi theo sơ đồ: người bán đăng ký, quản trị duyệt, người bán dựng website và đăng sản phẩm, "
        "người mua đặt hàng và thanh toán, đơn được giao, tiền giữ lại rồi chi trả cho người bán."))
    d.figure(s, "fig_1_1_business_flow.png", 1.05, 5.55,
             caption="Từ đăng ký cửa hàng đến vận hành và chi trả cho người bán")

    s = d.slide("Phụ lục – Thiết kế dữ liệu", notes=ask + (
        f"{TAN}: mỗi service sở hữu CSDL riêng, muốn lấy dữ liệu của service khác phải gọi gRPC hoặc nghe sự kiện. "
        "Nét liền là khoá ngoại trong cùng CSDL, nét đứt là tham chiếu giữa service (không JOIN chéo CSDL). "
        "Dữ liệu người bán luôn lọc theo shop_id lấy từ JWT. Tiền lưu số nguyên VND."))
    d.figure(s, "fig_3_3_domain_erd.png", 1.0, 5.55,
             caption="11 CSDL PostgreSQL tách riêng · tiền là số nguyên VND · shop_id lấy từ JWT đã xác minh")

    s = d.slide("Phụ lục – Máy trạng thái đơn hàng", notes=ask + (
        f"{TUAN}: trạng thái đơn chỉ đổi theo bảng chuyển cho phép trong services/order/internal/statemachine; "
        "chuyển sai bị từ chối. Đã giao thì sang Hoàn tất, hoặc yêu cầu trả hàng trong 7 ngày."))
    b = d.figure(s, "fig_3_4_order_statemachine.png", 1.0, 3.8)
    d.bullets(s, X0, b + 0.3, W0, Y_END - b - 0.4, [
        "Chỉ chuyển theo cạnh trong bảng cho phép; chuyển sai bị từ chối",
        "Huỷ được khi đơn ở PENDING, CONFIRMED hoặc PREPARING",
        "DELIVERED → COMPLETED, hoặc RETURN_REQUESTED (trả hàng trong 7 ngày)",
    ], size=16, spacing=1.1)

    s = d.slide("Phụ lục – Sơ đồ triển khai", notes=ask + (
        f"{TAN}: từ 22/12 prod chạy k3s (Kubernetes) trên 1 máy chủ, cài bằng Helm, ra Internet qua Cloudflare Tunnel. "
        "Trước đó prod chạy Docker Compose và Helm chart mới thử trên cụm kind, nên quyển còn ghi như vậy. Quyển in kèm chú thích cũ dưới hình này. Diễn tập sao lưu và khôi phục đạt."))
    b = d.figure(s, "trien_khai_k8s.png", 1.0, 4.2, folder=IMG)
    d.bullets(s, X0, b + 0.1, W0, Y_END - b - 0.15, [
        "Prod: k3s trên 1 máy chủ, sau Cloudflare Tunnel (từ 22/12)",
        "Helm chart đã thử trên kind: rolling update, HPA, rollback không rớt yêu cầu",
        "Khôi phục vào PostgreSQL mới trong 2,45 s, dữ liệu khớp 100%",
        "Giám sát và AIOps chạy cùng cụm trên prod (từ 23/12)",
    ], size=16, spacing=1.0)

    s = d.slide("Phụ lục – Kiểm thử tải và độ tin cậy", notes=ask + (
        f"{TAN}: có cả kịch bản chưa đạt. 200 VU khi tắt rate limit trên 1 bản sao mỗi dịch vụ: checkout p95 7.946 ms, "
        "0,23% lỗi 5xx, do tranh chấp khoá trên SKU nóng; bật rate limit thì p95 204,95 ms, 0 lỗi 5xx."))
    d.table(s, X0, 1.1, W0, [
        ["Hạng mục", "Chỉ tiêu", "Kết quả"],
        ["Đồng bộ Outbox → Search", "< 5 s", "0,37 s"],
        ["Trang chủ website cửa hàng", "< 300 ms (nội bộ)", "p95 = 38 ms"],
        ["Đặt hàng 200 VU, có rate limit", "p95 < 1 s", "p95 = 204,95 ms, 0 lỗi 5xx"],
        ["200 VU, tắt rate limit, 1 bản sao", "p95 < 1 s", "p95 = 7.946 ms – chưa đạt"],
        ["Khôi phục dữ liệu", "Khớp 100%", "2,45 s, khớp 100%"],
        ["Chaos 5 kịch bản (AIOps)", "Phát hiện < 120 s", "10,5–30,1 s"],
        ["Giám sát", "Mọi target up", "16/16 target up"],
    ], [3.6, 2.2, 3.6], size=14, row_h=0.64)

    s = d.slide("Phụ lục – Ví dụ API và xử lý lỗi", notes=ask + (
        f"{THAI}/{TUAN}: Idempotency-Key bắt buộc khi đặt hàng; gửi lại cùng key trả kết quả cũ (200) thay vì tạo đơn mới (201). "
        "Lỗi trả theo mã nghiệp vụ, BFF đổi sang thông báo tiếng Việt."))
    y = d.code(s, X0, 1.2, W0, [
        "POST /api/v1/checkout",
        "Idempotency-Key: 7f3c…   (bắt buộc)",
        "→ 201  nhóm đơn + mã QR thanh toán",
        "→ gửi lại cùng key: 200, trả kết quả cũ, không tạo đơn mới",
    ])
    y = d.code(s, X0, y + 0.3, W0, [
        'POST /api/v1/seller/site/domains   {"hostname": "shop.vn"}',
        "→ 201  tên miền + bản ghi xác minh DNS",
        "→ 400 invalid_hostname · 409 domain_taken · 409 domain_limit",
    ])
    d.bullets(s, X0, y + 0.35, W0, Y_END - y - 0.45, [
        "Lỗi trả theo mã nghiệp vụ; BFF đổi sang thông báo tiếng Việt",
        "Sự kiện lỗi nhiều lần vào DLQ để xử lý lại",
    ], size=16, spacing=1.1)

    s = d.slide("Phụ lục – Kênh Người Bán và Trang quản trị", notes=ask + (
        f"{TIEP}: hai ảnh trên là Kênh Người Bán (thiết kế website, quản lý sản phẩm); hai ảnh dưới là Trang quản trị "
        "(tổng quan vận hành, kiểm duyệt sản phẩm). Menu hiện theo vai trò."))
    w2 = 3.9  # 2 hàng ảnh + chú thích vừa vùng nội dung, không đè footer
    xl = X0 + (W0 - 2 * w2 - gap) / 2
    y2 = d.shot(s, "s_seller_site.jpg", xl, 1.05, w2, "Người bán – thiết kế website")
    d.shot(s, "s_seller_products.jpg", xl + w2 + gap, 1.05, w2, "Người bán – quản lý sản phẩm")
    d.shot(s, "a_overview.jpg", xl, y2 + 0.1, w2, "Quản trị – tổng quan vận hành")
    d.shot(s, "a_moderation.jpg", xl + w2 + gap, y2 + 0.1, w2, "Quản trị – kiểm duyệt sản phẩm")

    d.drop_template_slides(keep_ids=set())
    mute_red(d.prs)
    d.prs.save(OUT_APPENDIX)
    print("saved", OUT_APPENDIX, len(d.prs.slides), "slides")


if __name__ == "__main__":
    build()
    build_appendix()
