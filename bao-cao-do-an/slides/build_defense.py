"""
Dựng slide bảo vệ đồ án (tối đa 20 phút, 5 người) từ template PTIT Final Project - Light Red 4:3.

Chạy: python -X utf8 build_defense.py
Đầu ra: slides/Slide_BaoVe_NexusMart.pptx (10 slide, nói khoảng 6 phút tính cả chuyển người, rồi demo) và slides/Slide_PhuLuc_NexusMart.pptx (slide chi tiết, mở khi được hỏi).
Tái sử dụng class Deck và tiện ích của build_slides.py; mute_red() đổi tông đỏ của template sang xám.
Ảnh trong slides/img/ chụp trên prod ngày 23/12 (trợ lý AI là Claude Sonnet 5.6 thật).
"""
from __future__ import annotations

import copy

from pptx.dml.color import RGBColor
from lxml import etree
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

from build_slides import (
    DIAG, FOOTER_TEXT, HERE, W0, X0, Y_END, Deck, set_para, set_text, style_run,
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


# ---------------------------------------------------------------- hình vẽ dùng cho sơ đồ và thuật toán
GREY_LINE, SPECIAL = RGBColor(0x8C, 0x8C, 0x8C), "F4EAE9"


def rgb(h):
    return RGBColor.from_string(h)


def box(s, x, y, w, h, title, lines=(), fill=PANEL, size=13, sub=None, special=False):
    """Hộp có tiêu đề đậm và các dòng phụ; special=True tô màu nhấn cho phần đặc thù."""
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.fill.solid(); sh.fill.fore_color.rgb = rgb(SPECIAL if special else fill)
    sh.line.color.rgb = rgb(ACCENT) if special else rgb("BFBFBF")
    sh.line.width = Pt(1.25 if special else 0.75)
    sh.shadow.inherit = False
    tf = sh.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = tf.margin_right = Inches(0.06)
    tf.margin_top = tf.margin_bottom = Inches(0.03)
    for i, ln in enumerate([title, *lines]):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = PP_ALIGN.CENTER
        r = p.add_run(); r.text = ln
        style_run(r, size if i == 0 else (sub or size - 1), i == 0, rgb(INK))
    return sh


def arrow(s, x1, y1, x2, y2, label=None, dashed=False, color=None, lw=1.5, lx=0, ly=-0.28, lwid=1.6, both=False):
    c = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(x1), Inches(y1), Inches(x2), Inches(y2))
    c.line.color.rgb = color or GREY_LINE
    c.line.width = Pt(lw)
    ln = c.line._get_or_add_ln()
    if dashed:
        etree.SubElement(ln, qn("a:prstDash")).set("val", "dash")
    if both:
        etree.SubElement(ln, qn("a:headEnd")).set("type", "triangle")
    etree.SubElement(ln, qn("a:tailEnd")).set("type", "triangle")
    if label:
        tb = s.shapes.add_textbox(Inches((x1 + x2) / 2 - lwid / 2 + lx), Inches((y1 + y2) / 2 + ly),
                                  Inches(lwid), Inches(0.26))
        tf = tb.text_frame
        tf.margin_top = tf.margin_bottom = Inches(0)
        p = tf.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        r = p.add_run(); r.text = label
        style_run(r, 11, False, rgb("595959"), italic=True)
    return c


def code(s, x, y, w, lines, size=12, title=None):
    if title:
        head(s, x, y, w, title)
        y += 0.34
    h = 0.2 + len(lines) * size * 1.22 / 72
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    sh.fill.solid(); sh.fill.fore_color.rgb = rgb(PANEL)
    sh.line.color.rgb = rgb(RULE); sh.line.width = Pt(0.75)
    sh.shadow.inherit = False
    tf = sh.text_frame
    tf.word_wrap = False
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    tf.margin_left = Inches(0.12); tf.margin_right = Inches(0.04)
    tf.margin_top = tf.margin_bottom = Inches(0.05)
    for i, ln in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = PP_ALIGN.LEFT
        hot = ln.startswith("!")  # dòng mấu chốt
        r = p.add_run(); r.text = ln[1:] if hot else ln
        style_run(r, size, hot, rgb(ACCENT if hot else INK))
        r.font.name = "Courier New"
    return y + h


def head(s, x, y, w, txt):
    tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(0.32))
    tf = tb.text_frame
    tf.margin_left = Inches(0.02); tf.margin_top = tf.margin_bottom = Inches(0.02)
    r = tf.paragraphs[0].add_run(); r.text = txt
    style_run(r, 14, True, rgb(INK))


def lead(d, s, txt):
    """Dòng nêu vấn đề mà cơ chế trên slide phải giải quyết."""
    d.text(s, X0, 0.98, W0, 0.4, txt, size=16)


def result(d, s, txt, y=6.45):
    d.text(s, X0, y, W0, 0.4, txt, size=16, bold=True, color=RGBColor(0xC0, 0, 0), align=PP_ALIGN.CENTER)


def note(who, minutes, body):
    return f"[{who} · {minutes} phút]\n{body}"


def ask(who, body):
    return f"[Phụ lục · chỉ mở khi được hỏi]\n{who}: {body}"


def build():
    """Slide chính: ít chữ, nói khoảng 6 phút rồi demo."""
    d = DefenseDeck()
    cover = d.tpl_slides[0]
    half = (W0 - 0.3) / 2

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
    d.notes(cover, note(TIEP, "0,35", "Chào Hội đồng, giới thiệu đề tài và nhóm."))

    s = d.slide("Bài toán của người bán nhỏ", notes=note(TIEP, "0,45", "Bốn bài toán kỹ thuật, mỗi bài toán một cơ chế."))
    rows = [("Lên sàn thì mất thương hiệu", "Website riêng cho từng shop"),
            ("Đông khách: bán vượt, trùng đơn", "Saga và script Lua"),
            ("Không có người tư vấn", "Trợ lý AI có kiểm căn cứ"),
            ("Không có người trực máy chủ", "AIOps tự xử lý sự cố")]
    d.text(s, X0, 0.98, 4.2, 0.45, "Bài toán", size=18, bold=True, align=PP_ALIGN.CENTER)
    d.text(s, X0 + W0 - 4.4, 0.98, 4.4, 0.45, "Giải pháp", size=18, bold=True, align=PP_ALIGN.CENTER)
    for i, (a, b) in enumerate(rows):
        y = 1.5 + i * 1.15
        box(s, X0, y, 4.2, 0.9, a, size=18)
        arrow(s, X0 + 4.2, y + 0.45, X0 + W0 - 4.4, y + 0.45, lw=2)
        box(s, X0 + W0 - 4.4, y, 4.4, 0.9, b, size=18, special=True)
    big(d, s, "Riêng ở mặt tiền, chung ở hạ tầng", "")

    s = d.slide("Kiến trúc hệ thống", notes=note(TAN, "0,5", (
        "Chỉ ba ô màu: BFF biết khách đang ở shop nào; mỗi service một CSDL; aiops đứng ngoài đường gọi của khách. "
        "Hỏi sâu: mở phụ lục phần Tân.")))
    problem(d, s, "một service hỏng không được kéo sập cả hệ thống")
    fr = box(s, X0, 1.55, W0, 3.35, "", fill="FFFFFF"); fr.line.width = Pt(1)
    bw = 1.95
    xs = [X0 + 0.2 + i * (bw + 0.4) for i in range(4)]
    for i, (t, l) in enumerate([("Trình duyệt", []), ("Next.js BFF", ["biết đang ở shop nào"]),
                                ("API Gateway", ["kiểm quyền"]), ("11 service", ["gọi nhau bằng gRPC"])]):
        box(s, xs[i], 1.75, bw, 1.05, t, l, size=17, sub=13, special=i == 1)
        if i:
            arrow(s, xs[i] - 0.4, 2.28, xs[i], 2.28, lw=2)
    box(s, xs[2] - 0.5, 3.6, bw + 0.45, 1.05, "Mỗi service một CSDL", size=17, special=True)
    box(s, xs[3], 3.6, bw, 1.05, "NATS", ["sự kiện"], size=17, sub=13)
    arrow(s, xs[3] + 0.4, 2.8, xs[2] + 0.9, 3.6, lw=2, both=True)
    arrow(s, xs[3] + bw / 2, 2.8, xs[3] + bw / 2, 3.6, lw=2, both=True)
    box(s, X0, 5.35, W0, 0.7, "aiops: đứng ngoài đường gọi của khách", size=17, special=True)
    arrow(s, 5.0, 4.9, 5.0, 5.35, dashed=True, lw=2)
    big(d, s, "aiops hay thông báo hỏng, khách vẫn mua được")

    s = d.slide("AIOps: tự phát hiện và xử lý sự cố", notes=note(TAN, "0,6", (
        "Thêm ngưỡng cứng: vượt là báo ngay, kể cả khi chưa có dữ liệu nền. 19,2 giây đo trên Docker Compose. "
        "Prod bật tự xử lý từ 23/12.")))
    problem(d, s, "shop nhỏ không có ai trực khi hệ thống lỗi")
    flow = [("Quét", ["10 giây một lần"]), ("Gom", ["về service gốc"]), ("Claude", ["tìm nguyên nhân"]),
            ("Kiểm luật", ["được làm không"]), ("Xử lý", ["khởi động lại"])]
    for i, (t, l) in enumerate(flow):
        x = X0 + i * 1.92
        box(s, x, 1.75, 1.68, 1.15, t, l, size=17, sub=13, special=i in (1, 3))
        if i:
            arrow(s, x - 0.24, 2.325, x, 2.325, lw=2)
    code(s, X0, 3.5, W0, [
        "z = (x − trung bình 60 mẫu) / độ lệch chuẩn",
        "d = (x − EWMA) / EWMA",
        "",
        "!bất thường khi  x ≥ mức tối thiểu",
        "!           và  (z ≥ 3  hoặc  d ≥ 2,5)",
    ], size=18, title="Khi nào coi là bất thường")
    big(d, s, "gây 5 kiểu lỗi ở môi trường thử, phát hiện đủ 5")

    s = d.slide("Mỗi shop một website, dữ liệu tách riêng", notes=note(THAI, "0,65", (
        "Khách không được tự khai mình ở shop nào. Hỏi sâu: mở phụ lục phần Thái.")))
    problem(d, s, "nhiều shop chung hệ thống mà không lẫn dữ liệu")
    for i, t in enumerate(["shop-a.nexusmartai.store", "shop-b.nexusmartai.store", "tên miền lạ"]):
        box(s, X0, 1.65 + i * 0.95, 2.9, 0.75, t, size=15)
        arrow(s, X0 + 2.9, 2.025 + i * 0.95, 3.75, 2.975, lw=2)
    box(s, 3.75, 2.35, 2.3, 1.25, "Tra tên miền", ["ra shop_id"], size=18, sub=16, special=True)
    for i, t in enumerate(["Giao diện", "Sản phẩm, đơn hàng", "Chat, trợ lý AI"]):
        box(s, 6.9, 1.65 + i * 0.95, X0 + W0 - 6.9, 0.75, t, size=16)
        arrow(s, 6.05, 2.975, 6.9, 2.025 + i * 0.95, lw=2)
    d.bullets(s, X0, 4.65, W0, 1.6, [
        "Khách tự khai shop: bỏ qua",
        "Tên miền lạ: trả 404",
        "Từng service kiểm lại quyền",
    ], size=20, spacing=1.15)
    big(d, s, "24 website riêng chạy chung một mã nguồn")

    s = d.slide("Đặt hàng: hỏng ở đâu, trả lại từ đó", notes=note(TUAN, "0,6", (
        "Bấm Đặt hàng hai lần: cùng Idempotency-Key và cùng nội dung thì trả lại đơn cũ. Hỏi sâu: mở phụ lục phần Tuấn.")))
    problem(d, s, "đơn hỏng giữa chừng thì treo hàng; bấm hai lần thì trùng đơn")
    st = [("Khoá đơn", "order"), ("Giữ tồn", "product"), ("Giữ voucher", "promotion"), ("Lưu đơn", "order"),
          ("Thanh toán", "payment")]
    for i, (t, l) in enumerate(st):
        x = X0 + i * 1.92
        box(s, x, 1.6, 1.68, 1.0, t, [l], size=16, sub=13)
        if i:
            arrow(s, x - 0.24, 2.1, x, 2.1, lw=2)
    acc = rgb(ACCENT)
    xb = [X0 + 1.92, X0 + 3.84, X0 + 7.68]
    for x, t in zip(xb, ["Trả tồn", "Trả voucher", "Lỗi"]):
        box(s, x, 3.2, 1.68, 0.75, t, size=16, special=t != "Lỗi")
    arrow(s, xb[2] + 0.84, 2.6, xb[2] + 0.84, 3.2, color=acc, lw=2)
    arrow(s, xb[2], 3.575, xb[1] + 1.68, 3.575, color=acc, lw=2)
    arrow(s, xb[1], 3.575, xb[0] + 1.68, 3.575, color=acc, lw=2)
    code(s, X0, 4.45, W0, [
        "UPDATE skus SET ..., version = version + 1",
        "!WHERE version = bản_đã_đọc AND còn đủ hàng",
    ], size=18, title="Hai người mua chiếc cuối cùng")
    big(d, s, "không treo hàng, bấm hai lần vẫn chỉ một đơn")

    s = d.slide("Flash Sale: kiểm hết rồi mới trừ", notes=note(TUAN, "0,4", (
        "Redis chạy trọn script rồi mới nhận lệnh khác. Người thứ 500 chờ (500 − 50) / 50 = 9 giây.")))
    problem(d, s, "hàng nghìn người tranh vài suất trong một giây")
    for i, (t, l) in enumerate([("Hàng chờ", ["50 người mỗi giây"]),
                                ("Pha 1: kiểm tất cả", ["suất, giới hạn, voucher"]),
                                ("Pha 2: trừ tất cả", ["cùng một lúc"])]):
        x = X0 + i * 3.26
        box(s, x, 2.05, 2.88, 1.25, t, l, size=18, sub=15, special=i > 0)
        if i:
            arrow(s, x - 0.38, 2.675, x, 2.675, lw=2)
    d.text(s, X0 + 3.26, 1.58, 6.14, 0.4, "một script Lua trên Redis", size=16, italic=True, align=PP_ALIGN.CENTER)
    arrow(s, X0 + 4.7, 3.3, X0 + 4.7, 3.85, color=acc, lw=2)
    box(s, X0 + 3.26, 3.85, 2.88, 0.75, "Thiếu một điều: dừng", size=16)
    d.text(s, X0, 5.1, W0, 0.6, "1.000 yêu cầu tranh 100 suất", size=26, align=PP_ALIGN.CENTER)
    d.text(s, X0, 5.7, W0, 0.9, "Bán đúng 100", size=34, bold=True, color=RGBColor(0xC0, 0, 0), align=PP_ALIGN.CENTER)

    s = d.slide("Trợ lý AI: kiểm từng câu trước khi hiện", notes=note(TAI, "1", (
        "Câu 239.000đ là câu giả định để minh hoạ. Điểm chấm ngày 13/12 trên Claude Sonnet 5.5; prod nay chạy 5.6, chưa chấm lại. "
        "Hỏi sâu: mở phụ lục phần Tài.")))
    problem(d, s, "AI có thể bịa giá, lộ dữ liệu, bị khách cài lệnh")
    for i, (t, l) in enumerate([("Lọc câu hỏi", ["chặn cài lệnh"]), ("Claude", ["dùng quyền của khách"]),
                                ("Kiểm từng câu", ["giá, tên, mã"]), ("Khách", [])]):
        x = X0 + i * 2.44
        box(s, x, 1.55, 2.08, 1.05, t, l, size=17, sub=13, special=i in (0, 2))
        if i:
            arrow(s, x - 0.36, 2.075, x, 2.075, lw=2)
    d.text(s, X0, 2.95, 6.3, 0.45, "Shop bán bộ 2 cốc sứ giá 259.000đ", size=18, bold=True)
    d.table(s, X0, 3.5, 6.3, [
        ["Claude viết", "Hệ thống"],
        ["“2 bộ hết 518.000đ”", "Cho hiện"],
        ["“Đang giảm còn 239.000đ”", "Chặn"],
    ], [4.2, 2.1], size=18, row_h=0.72)
    _, (ix, iy, iw, ih) = d.image(s, IMG / "ai_chan_injection.png", 7.07, 2.8, 2.65, 3.1, border=True)
    d.caption(s, 6.95, iy + ih + 0.02, 2.85, "Từ chối câu cài lệnh (prod)")
    big(d, s, "đạt 108–109/109 câu, chặn 45/45 câu cài lệnh")

    s = d.slide("Đã giải quyết tới đâu", notes=note(TIEP, "0,45", (
        "Nói luôn phần chưa đạt. 7,9 giây là p95 với 200 người đặt cùng lúc khi tắt giới hạn tần suất; bật thì 205 ms, phần vượt hạn mức nhận 429. Bảng đủ số đo và hạn chế ở phụ lục slide 4, 5.")))
    d.banner(s, X0, 1.25, half, "Đã giải quyết", [
        "Thương hiệu: 24 website riêng",
        "Bán vượt: 100 suất, bán đúng 100",
        "Tư vấn: AI trả lời có căn cứ",
        "Trực máy: phát hiện 5/5 lỗi thử",
    ], size=18, body_h=3.3)
    d.banner(s, X0 + half + 0.3, 1.25, half, "Chưa giải quyết xong", [
        "Đặt hàng khi tắt giới hạn: 7,9 giây",
        "Dữ liệu chỉ nằm ở một máy",
        "Trợ lý AI trả lời sau khoảng 5 giây",
        "ZaloPay, SMS, embedding còn giả lập",
    ], size=18, body_h=3.3)
    big(d, s, "Riêng ở mặt tiền, chung ở hạ tầng", "")

    s = d.slide("Demo: nexusmartai.store", notes=note(f"{TIEP} thao tác, {TAI} nói bước 4", "4", (
        "Dùng shop Kho Basic Sài Gòn (saigon-basics), không dùng Bạch Đằng. Đăng nhập sẵn tab người bán và tab người mua. "
        "VietQR là tài khoản thật: KHÔNG chuyển tiền. Mạng lỗi: video trong .runs/walkthrough-2312b/video.")))
    for i, t in enumerate(["Đổi giao diện website", "Tìm áo, đặt hàng, trả VietQR", "Shop xác nhận tiền",
                           "Hỏi trợ lý AI, chat với shop"], 1):
        d.numbered(s, 1.5 + (i - 1) * 1.2, i, t, size=24)

    d.drop_template_slides(keep_ids={id(cover)})
    mute_red(d.prs)
    d.prs.save(OUT)
    print("saved", OUT, len(d.prs.slides), "slides")


def problem(d, s, txt):
    d.text(s, X0, 0.98, W0, 0.45, "Bài toán: " + txt, size=18)


def big(d, s, txt, prefix="Kết quả: "):
    """Một câu chốt cỡ lớn cuối slide chính."""
    d.text(s, X0, 6.3, W0, 0.5, prefix + txt, size=20, bold=True, color=RGBColor(0xC0, 0, 0), align=PP_ALIGN.CENTER)


def add_index(d):
    """Xếp phụ lục theo người trả lời rồi thêm trang tra cứu ở đầu."""
    ids = d.prs.slides._sldIdLst
    tpl = {id(t) for t in d.tpl_slides}
    pairs = [(el, sl) for el, sl in zip(list(ids), d.prs.slides) if sl.has_notes_slide and id(sl) not in tpl
             and sl.notes_slide.notes_text_frame.text.startswith("[Phụ lục")]
    order = [TIEP, TAN, THAI, TUAN, TAI]
    who = lambda sl: sl.notes_slide.notes_text_frame.text.split("\n", 1)[1].split(":", 1)[0]
    pairs.sort(key=lambda p: order.index(who(p[1])))
    for el, _ in pairs:
        ids.remove(el); ids.append(el)
    lines = {w: [] for w in order}
    for n, (_, sl) in enumerate(pairs, 2):
        lines[who(sl)].append(f"{n}. {sl.shapes.title.text_frame.text}".replace(" ", "\u00a0"))
    s = d.slide("Tra cứu phụ lục", notes="Gõ số slide rồi Enter để nhảy tới khi đang trình chiếu.")
    d.table(s, X0, 1.0, W0, [["Người trả lời", "Slide"]] + [[w, "   ".join(v)] for w, v in lines.items()],
            [1.3, 8.1], size=13, row_h=0.9)
    el = list(ids)[-1]
    ids.remove(el); ids.insert(list(ids).index(pairs[0][0]), el)


def detail_slides(d, half):
    """Slide chi tiết từng cơ chế, mở khi Hội đồng hỏi sâu."""
    s = d.slide("Phạm vi bản đang chạy", notes=ask(TIEP, (
        "Nói thẳng phần nào thật, phần nào giả lập. Khác quyển in: k3s hai máy, VietQR chuyển thẳng cho shop, GHN môi trường thử, "
        "AIOps bật tự xử lý đều có sau khi in.")))
    d.banner(s, X0, 1.15, half, "Đang chạy thật tại nexusmartai.store", [
        "13 service tự viết: 11 Go, 2 Rust",
        "24 cửa hàng, hơn 900 sản phẩm, hơn 600 đơn (dữ liệu mẫu)",
        "VietQR: mã trỏ thẳng tài khoản của shop, shop xác nhận đã nhận tiền",
        "Trợ lý AI và AIOps gọi Claude thật",
        "Kubernetes (k3s) trên 2 máy",
    ], size=17, body_h=4.3)
    d.banner(s, X0 + half + 0.3, 1.15, half, "Còn giả lập hoặc chưa có", [
        "ZaloPay, chi hộ cho người bán, GHTK, SMS",
        "Gắn tên miền riêng: phần Cloudflare",
        "Embedding cho tìm kiếm theo vector",
        "Giao Hàng Nhanh: mới nối môi trường thử",
        "Chưa có ứng dụng di động, không có sàn chung",
    ], size=17, body_h=4.3)
    result(d, s, "100 Use Case: 65 đủ, 27 một phần, 8 chưa làm (đều mức Thấp)", y=6.2)

    # ============================================ 2 · KIẾN TRÚC, SỰ KIỆN, AIOPS (Tân)
    s = d.slide("Kiến trúc tổng thể", notes=ask(TAN, (
        "Chỉ theo ba ô màu: BFF quyết định đang ở shop nào; mỗi service một CSDL nên muốn dữ liệu của nhau phải gọi gRPC hoặc nghe "
        "sự kiện; aiops đứng ngoài đường gọi nên hỏng cũng không ảnh hưởng người mua. 11 CSDL PostgreSQL: 10 trên máy chủ postgres, "
        "search_db riêng có pgvector.")))
    box(s, 0.3, 1.15, 1.7, 0.85, "Trình duyệt", ["website từng shop"])
    box(s, 2.75, 1.15, 2.45, 0.85, "Next.js BFF", ["Host → shop_id"], special=True)
    box(s, 5.95, 1.15, 2.1, 0.85, "API Gateway", ["RBAC, giới hạn tần suất"], sub=11)
    arrow(s, 2.0, 1.575, 2.75, 1.575, "HTTPS", lwid=0.9)
    arrow(s, 5.2, 1.575, 5.95, 1.575, "nội bộ", lwid=0.9)
    fr = box(s, 0.3, 2.55, 7.75, 1.75, "", fill="FFFFFF")
    fr.line.width = Pt(1)
    names = ["user", "product", "cart", "promotion", "order", "payment",
             "shipping", "search", "chat", "notification", "assistant"]
    for i, n in enumerate(names):
        r, c = divmod(i, 6)
        box(s, 0.42 + c * 1.27, 2.67 + r * 0.6, 1.17, 0.5, n, size=12, fill=HEAD if n == "payment" else PANEL)
    d.text(s, 0.35, 3.88, 7.6, 0.35, "gRPC: timeout, thử lại, circuit breaker · payment viết bằng Rust, còn lại bằng Go",
           size=12, italic=True, align=PP_ALIGN.CENTER)
    arrow(s, 7.0, 2.0, 7.0, 2.55, "gRPC", lx=0.42, ly=-0.12, lwid=0.8)
    box(s, 0.3, 4.85, 3.7, 0.95, "Mỗi service một CSDL", ["11 CSDL PostgreSQL, không đọc chéo"], special=True)
    box(s, 4.35, 4.85, 3.7, 0.95, "NATS JetStream", ["sự kiện qua bảng outbox, DLQ"], special=True)
    arrow(s, 2.15, 4.3, 2.15, 4.85, both=True)
    arrow(s, 6.2, 4.3, 6.2, 4.85, both=True)
    box(s, 8.4, 1.15, 1.32, 1.6, "aiops", ["Rust", "ngoài đường", "gọi của khách"], special=True, sub=11)
    box(s, 8.4, 3.3, 1.32, 1.55, "Giám sát", ["Prometheus", "Loki", "Tempo"], sub=11)
    arrow(s, 9.06, 3.3, 9.06, 2.75, "đọc", lx=-0.3, ly=-0.12, lwid=0.6)
    arrow(s, 8.05, 4.1, 8.4, 4.1, dashed=True)
    d.bullets(s, X0, 5.95, W0, 1.0, [
        "Redis: giỏ hàng, suất Flash Sale, hạn mức, chat giữa các bản sao · Meilisearch, pgvector: tìm kiếm",
        "Tiền là số nguyên VND trong mọi service, không dùng số thực",
    ], size=14, spacing=1.0)

    s = d.slide("Outbox: không mất sự kiện, không sai thứ tự", notes=ask(TAN, (
        "Vấn đề: lưu đơn xong mà sập trước khi gửi NATS thì mất sự kiện. Cách làm: ghi sự kiện vào outbox trong cùng transaction. "
        "Điểm riêng là câu lệnh nhận việc: nhiều bản sao cùng chạy nhưng sự kiện của MỘT đơn luôn ra đúng thứ tự. "
        "Đi theo ví dụ bên phải. Code: services/order/queries/orders.sql (ClaimPendingOutboxEvents), "
        "services/payment/src/workers.rs (claim_outbox_batch).")))
    lead(d, s, "Lưu đơn xong mà sập trước khi gửi NATS thì mất sự kiện. Hai bản sao cùng gửi thì lộn thứ tự.")
    bx = [("Transaction", ["dữ liệu + outbox"]), ("Relay", ["nhận việc, thuê có hạn"]),
          ("NATS", ["lọc trùng Msg-Id"]), ("Bên nhận", ["nhớ event_id đã xử lý"]), ("DLQ", ["lỗi nhiều lần"])]
    for i, (t, l) in enumerate(bx):
        x = 0.3 + i * 1.92
        box(s, x, 1.55, 1.72, 0.8, t, l, special=i == 1, sub=11)
        if i:
            arrow(s, x - 0.2, 1.95, x, 1.95)
    code(s, X0, 2.6, 5.35, [
        "SELECT id FROM outbox_events e",
        "WHERE chưa gửi AND hết hạn thuê",
        "!  AND NOT EXISTS (",
        "!   sự kiện TRƯỚC của cùng đơn",
        "!   đang được bản sao khác giữ)",
        "ORDER BY seq",
        "FOR UPDATE SKIP LOCKED;",
        "",
        "UPDATE ... SET claimed_until = now() + hạn;",
        "COMMIT;   -- rồi mới gửi ra mạng",
    ], title="Nhận việc (rút gọn)")
    head(s, 5.85, 2.6, 3.9, "Ví dụ: hai bản sao, hai đơn")
    d.table(s, 5.85, 2.98, 3.87, [
        ["seq", "Đơn", "Bản sao 1", "Bản sao 2"],
        ["10", "A · đã tạo", "Nhận", "Bỏ qua"],
        ["11", "B · đã tạo", "–", "Nhận"],
        ["12", "A · đã huỷ", "–", "Chờ seq 10"],
    ], [0.6, 1.2, 1.1, 1.2], size=12, row_h=0.42)
    d.text(s, 5.85, 4.8, 3.87, 0.7, "Đơn B không phải chờ đơn A; đơn A không bao giờ “huỷ” trước “tạo”.", size=14)
    d.bullets(s, X0, 5.35, W0, 1.0, [
        "Không giữ khoá CSDL trong lúc gửi mạng; relay sập thì hết hạn thuê, bản khác làm tiếp",
    ], size=15, spacing=1.0)
    result(d, s, "Từ outbox tới chỉ mục tìm kiếm: 0,37 giây (chỉ tiêu dưới 5 giây)", y=6.1)

    s = d.slide("Triển khai trên hai máy, tự quay lại khi lỗi", notes=ask(TAN, (
        "Hai máy chạy từ 23/12, sau khi in quyển. Nói thẳng: CSDL, Redis, NATS, tunnel, giám sát chỉ ở máy 1, nên máy 1 hỏng thì "
        "hệ thống dừng. Máy 2 mất đột ngột thì yêu cầu đang tới nó lỗi khoảng một phút (deploy/k3s/README.md).")))
    box(s, 0.3, 1.2, 1.55, 1.0, "Internet", ["Cloudflare Tunnel"], sub=11)
    m1 = box(s, 2.35, 1.1, 4.0, 2.75, "", fill="FFFFFF"); m2 = box(s, 6.75, 1.1, 2.97, 2.75, "", fill="FFFFFF")
    for m in (m1, m2):
        m.line.width = Pt(1.25)
    d.text(s, 2.4, 1.12, 3.9, 0.35, "Máy 1", size=14, bold=True, align=PP_ALIGN.CENTER)
    d.text(s, 6.8, 1.12, 2.87, 0.35, "Máy 2", size=14, bold=True, align=PP_ALIGN.CENTER)
    box(s, 2.5, 1.5, 3.7, 0.65, "web ×3 · gateway · 11 service", size=13)
    box(s, 6.9, 1.5, 2.67, 0.65, "web ×1 · gateway · 11 service", size=12)
    box(s, 2.5, 2.3, 3.7, 0.65, "PostgreSQL · Redis · NATS · tìm kiếm", size=13, fill=HEAD)
    box(s, 2.5, 3.08, 3.7, 0.62, "Giám sát · aiops", size=13, fill=HEAD)
    arrow(s, 1.85, 1.7, 2.35, 1.7)
    arrow(s, 6.2, 1.83, 6.9, 1.83, both=True)
    arrow(s, 7.9, 2.15, 6.2, 2.62)
    d.text(s, 6.95, 2.75, 2.6, 0.9, "Các service gọi nhau lần lượt qua pod của cả hai máy", size=12, italic=True,
           align=PP_ALIGN.CENTER)
    head(s, X0, 4.0, W0, "Mỗi lần cập nhật nhánh main")
    steps = [("Chụp lại CSDL", []), ("Build từng service", []), ("Thay dần pod", ["pod cũ vẫn phục vụ"]),
             ("Kiểm tra", ["sẵn sàng, chạy thử"]), ("Lỗi: quay về bản trước", [])]
    for i, (t, l) in enumerate(steps):
        x = 0.3 + i * 1.92
        box(s, x, 4.4, 1.72, 0.8, t, l, size=12, sub=11, special=i == 4)
        if i:
            arrow(s, x - 0.2, 4.8, x, 4.8)
    d.bullets(s, X0, 5.4, W0, 1.2, [
        "Trong lúc deploy, aiops nhận cửa sổ bảo trì nên không khởi động lại nhầm",
        "Giới hạn hiện tại: kho dữ liệu chỉ nằm trên máy 1, chưa có bản dự phòng",
    ], size=16, spacing=1.1)

    s = d.slide("AIOps: phát hiện bất thường", notes=ask(TAN, (
        "Không cần huấn luyện: mỗi cặp service – chỉ số có nền riêng, nạp sẵn từ lịch sử Prometheus. Đọc ví dụ tỉ lệ lỗi. "
        "Dòng 4%: z đủ 3 nhưng dưới mức tối thiểu 5% nên bỏ qua, nhờ vậy ít báo động giả. Sàn độ lệch chuẩn tránh chia cho số gần 0 "
        "khi hệ thống quá ổn định. Code: services/aiops/src/detector.rs (observe, evaluate_metric); tham số ở config.rs.")))
    lead(d, s, "Mười giây một lần, xét lỗi, 503, p95, CPU, RAM của từng service so với chính nó.")
    code(s, X0, 1.5, 5.3, [
        "z    = (x − TB60) / max(ĐLC60, sàn)",
        "d    = (x − EWMA) / max(EWMA, sàn)",
        "EWMA = 0,3·x + 0,7·EWMA",
        "",
        "bất thường khi",
        "!   x ≥ ngưỡng cứng",
        "!   hoặc x ≥ mức tối thiểu",
        "!        và (z ≥ 3 hoặc d ≥ 2,5)",
    ], size=13, title="Z-score kết hợp EWMA")
    head(s, 5.85, 1.5, 3.9, "Ba điều kiện bù cho nhau")
    d.bullets(s, 5.8, 1.85, 3.95, 2.2, [
        ("z-score: ", "lệch so với 60 mẫu gần nhất (10 phút)"),
        ("EWMA: ", "tăng vọt so với mức vừa qua"),
        ("Ngưỡng cứng: ", "bắt được cả khi chưa có nền"),
    ], size=14, spacing=1.0)
    head(s, X0, 3.95, W0, "Ví dụ: tỉ lệ lỗi thường ngày 1% (sàn 1%, mức tối thiểu 5%, ngưỡng cứng 20%)")
    d.table(s, X0, 4.33, W0, [
        ["Tỉ lệ lỗi đo được", "z", "d", "Kết luận"],
        ["4%", "(4 − 1) / 1 = 3", "3", "Bỏ qua: dưới mức tối thiểu"],
        ["6%", "(6 − 1) / 1 = 5", "5", "Bất thường theo thống kê"],
        ["25%", "24", "24", "Bất thường, vượt cả ngưỡng cứng"],
    ], [2.0, 2.4, 1.0, 4.0], size=14, row_h=0.44)
    result(d, s, "Gây lỗi 5 kiểu trên môi trường thử: phát hiện đủ 5, trung bình 19,2 giây", y=6.3)

    s = d.slide("AIOps: từ tín hiệu đến hành động", notes=ask(TAN, (
        "Bước gom là phần quan trọng: một lỗi ở payment làm gateway cũng báo lỗi, nếu xử lý riêng thì khởi động lại nhầm. "
        "Claude chỉ đề xuất; máy kiểm chính sách trước khi làm. Prod bật tự xử lý từ 23/12 (quyển in ghi chạy thử). "
        "Số 5/5 và 19,2 giây đo trên Docker Compose, lúc đó chưa bật tự xử lý. "
        "Code: engine.rs (correlate_anomalies), remediator.rs.")))
    flow = [("1. Gom tín hiệu", ["về một service gốc"]), ("2. Tìm nguyên nhân", ["Claude đọc log,", "trace, lần deploy"]),
            ("3. Kiểm chính sách", ["được làm hay không"]), ("4. Hành động", ["khởi động lại", "hoặc thêm bản sao"]),
            ("5. Tự đóng", ["2 lần quét liền", "bình thường"])]
    for i, (t, l) in enumerate(flow):
        x = 0.3 + i * 1.92
        box(s, x, 1.15, 1.72, 1.1, t, l, size=12, sub=11, special=i in (0, 2))
        if i:
            arrow(s, x - 0.2, 1.7, x, 1.7)
    code(s, X0, 2.5, 4.75, [
        "nếu NATS chết:",
        "!  mọi tín hiệu lỗi → nhóm NATS",
        "nếu gateway lỗi:",
        "   có service đang chết",
        "!     → gộp gateway vào nó",
        "   chỉ 1 service lỗi hoặc chậm",
        "!     → gộp gateway vào nó",
        "còn lại: mỗi service một nhóm",
    ], size=13, title="Luật gom")
    d.banner(s, 5.3, 2.5, 4.42, "Giới hạn khi tự xử lý", [
        "Chỉ khởi động lại hoặc thêm bản sao",
        "3 lần mỗi giờ một service, tổng 9 lần",
        "Không có quyền chạm CSDL, Redis, NATS",
        "Log che dữ liệu cá nhân rồi mới gửi Claude",
    ], size=14, body_h=1.9)
    head(s, X0, 5.1, W0, "Ví dụ")
    d.text(s, X0, 5.42, W0, 0.75,
           "payment chết, gateway báo 503. Hai tín hiệu gộp thành một sự cố ở payment; "
           "chỉ payment được khởi động lại, gateway giữ nguyên.", size=15)
    result(d, s, "Claude đề xuất, luật cố định trong code quyết định có được làm hay không", y=6.45)

    # ============================================ 3 · ĐA CỬA HÀNG (Thái)
    s = d.slide("Đa cửa hàng: từ tên miền ra shop_id", notes=ask(THAI, (
        "Điểm mấu chốt: trình duyệt không bao giờ được tự khai đang ở shop nào. Middleware xoá các header x-site-* do client gửi, "
        "rồi tự tra Host. Tên miền lạ hoặc site chưa xuất bản trả 404 trước mọi bước khác. Đăng nhập: cookie chỉ gắn đúng tên miền; "
        "link đặt lại mật khẩu luôn về tên miền nền tảng. Phần Cloudflare trên prod đang giả lập. Code: web/src/middleware.ts.")))
    lead(d, s, "Một mã nguồn phục vụ mọi website. Khách không được tự khai mình đang ở shop nào.")
    hosts = [("tên-shop.nexusmartai.store", "tên miền phụ"), ("tên-riêng.vn", "tên miền riêng"), ("tên-lạ.vn", "chưa đăng ký")]
    for i, (t, l) in enumerate(hosts):
        box(s, 0.3, 1.55 + i * 0.7, 2.35, 0.58, t, [l], size=12, sub=11)
        arrow(s, 2.65, 1.84 + i * 0.7, 3.1, 1.84 + i * 0.7)
    code(s, 3.1, 1.55, 3.95, [
        "!xoá header x-site-* từ client",
        "site = tra(Host)  # đệm ≤ 5 giây",
        "không có site    → 404",
        "không phải tên",
        "  miền chính     → chuyển 308",
        "/seller, /admin  → chặn",
        "!gắn shop_id của site",
        "!vào mọi lời gọi backend",
    ], size=13)
    y0 = 1.5
    for i, (t, l) in enumerate([("Giao diện", "JSON đã xuất bản của shop"), ("Tìm kiếm, giỏ, đơn", "lọc theo shop_id"),
                                ("Chat, trợ lý AI", "chỉ dữ liệu của shop"), ("Cookie", "chỉ gắn đúng tên miền")]):
        box(s, 7.6, y0 + i * 0.52, 2.12, 0.46, t, [l], size=12, sub=11, special=i == 1)
        arrow(s, 7.05, 2.53, 7.6, y0 + 0.23 + i * 0.52)
    head(s, X0, 3.85, W0, "Vì sao khách shop A không chạm được dữ liệu shop B")
    d.table(s, X0, 4.22, W0, [
        ["Thử vượt rào", "Hệ thống làm gì"],
        ["Tự gửi header x-site-shop-id của shop B", "Header bị xoá, shop_id vẫn lấy từ Host"],
        ["Ở website shop A, gọi API đơn của shop B", "order kiểm người mua và shop, không trả dữ liệu"],
        ["Người bán A sửa shop_id trong yêu cầu", "shop_id lấy từ JWT đã xác minh, không lấy từ yêu cầu"],
    ], [4.2, 5.2], size=14, row_h=0.47)
    result(d, s, "Đang chạy: 24 website, 8 mẫu giao diện, một mã nguồn", y=6.3)

    s = d.slide("Service không tin nhau mặc định", notes=ask(THAI, (
        "Mỗi service có cặp khoá Ed25519 riêng. Danh sách cho phép ghi theo từng RPC: ai được gọi. RPC không có tên trong bản đồ, "
        "hoặc danh sách rỗng, thì không token service nào gọi được. Lộ khoá một service chỉ mất phần service đó được phép. "
        "Code: pkg/common/auth/auth.go (internalRPCs), services/payment/src/auth.rs. Con người: Argon2id, access token 15 phút, "
        "refresh xoay vòng, 6 vai trò, 58 quyền (quyển in ghi 56).")))
    lead(d, s, "Nếu một service bị chiếm, kẻ tấn công không được gọi hết các service còn lại.")
    head(s, X0, 1.45, W0, "Hai loại lời gọi, mỗi service đều tự xác minh lại")
    box(s, 0.3, 1.85, 4.55, 1.1, "Có người dùng",
        ["JWT của người đó, ký EdDSA, sống 15 phút", "Gateway chỉ chuyển tiếp, không có khoá ký"], size=14, sub=13)
    box(s, 5.17, 1.85, 4.55, 1.1, "Không có người dùng (bù trừ, sự kiện)",
        ["Token ký bằng khoá riêng của service gọi", "và service phải có tên trong danh sách của RPC"], size=14, sub=13, special=True)
    code(s, X0, 3.15, W0, [
        "internalRPCs = {                               // pkg/common/auth/auth.go",
        '!   "UserService/GetShopBankAccountForPayout": {"payment-service"},',
        '   "UserService/GetAddress":                  {"order-service", "shipping-service"},',
        '   "UserService/WriteAuditLog":               nil,   // không service nào',
        "}",
    ], size=12)
    d.table(s, X0, 4.55, W0, [
        ["Lời gọi", "Kết quả"],
        ["payment xin tài khoản nhận tiền của shop", "Được: đúng tên trong danh sách"],
        ["chat xin tài khoản nhận tiền của shop", "Từ chối, dù token của chat hợp lệ"],
        ["chat tự xưng là payment", "Từ chối: chữ ký không khớp khoá của payment"],
    ], [4.9, 4.5], size=14, row_h=0.42)
    result(d, s, "Quản trị: 6 vai trò, 58 quyền, khoá shop cần hai người duyệt", y=6.4)

    s = d.slide("Giới hạn tần suất bằng cửa sổ trượt", notes=ask(THAI, (
        "Đếm theo phút đồng hồ thì khách gửi dồn ở giây 59 và giây 61 được gấp đôi. Cửa sổ trượt nhớ thời điểm từng yêu cầu trong "
        "sorted set. Cả bốn lệnh nằm trong một script Lua nên hai gateway trên hai máy vẫn đếm chung, không đếm sót. Ví dụ dùng hạn mức 3 "
        "cho dễ tính. Code: services/gateway/internal/middleware/ratelimit.go.")))
    lead(d, s, "Hai gateway trên hai máy phải đếm chung, và không cho gửi dồn ở ranh giới phút.")
    code(s, X0, 1.5, 5.45, [
        "-- một script Lua, Redis chạy trọn vẹn",
        "ZREMRANGEBYSCORE key -inf (now - 60s)",
        "n = ZCARD key",
        "!nếu n >= hạn mức:",
        "!   chờ = cũ nhất + 60s - now",
        "!   trả 429 kèm Retry-After",
        "ZADD key now mã_yêu_cầu",
        "cho qua",
    ], size=13, title="Sorted set: điểm = thời điểm gửi")
    head(s, 6.0, 1.5, 3.7, "Ví dụ: hạn mức 3 trong 60 giây")
    d.table(s, 6.0, 1.88, 3.72, [
        ["Giây", "Trong cửa sổ", "Kết quả"],
        ["0, 10, 50", "0 → 2", "Cho qua"],
        ["55", "3", "429, chờ 5 giây"],
        ["61", "2 (10, 50)", "Cho qua"],
    ], [1.0, 1.2, 1.5], size=13, row_h=0.46)
    head(s, X0, 4.1, W0, "Hạn mức mặc định mỗi phút")
    d.table(s, X0, 4.48, W0, [
        ["Theo IP", "Theo người dùng", "Flash Sale", "Đăng nhập", "Webhook"],
        ["300", "180", "60", "30", "600"],
    ], [1, 1, 1, 1, 1], size=15, row_h=0.5)
    result(d, s, "200 người đặt cùng lúc: p95 204,95 ms, 0 lỗi 5xx, phần vượt hạn mức nhận 429", y=5.95)

    # ============================================ 4 · ĐẶT HÀNG, TIỀN (Tuấn)
    s = d.slide("Đặt hàng: saga có bù trừ", notes=ask(TUAN, (
        "Đi theo hàng trên, rồi chỉ hàng dưới: hỏng ở bước nào thì trả lại những gì đã giữ. Nếu lời gọi bị timeout, không biết promotion "
        "đã giữ hay chưa thì vẫn gọi trả, vì lệnh trả là idempotent. Bù trừ cũng lỗi thì đánh dấu needs_cleanup, watchdog làm lại. "
        "SHA-256 tính trên nội dung đã chuẩn hoá: sắp xếp món hàng trước khi băm. Code: services/order/internal/service/checkout.go.")))
    lead(d, s, "Một đơn chạm bốn service, mỗi service một CSDL: không có transaction chung để rollback.")
    st = [("1. Khoá đơn", "order"), ("2. Giữ tồn kho", "product"), ("3. Giữ voucher, suất", "promotion"),
          ("4. Lưu đơn + outbox", "order"), ("5. Tạo thanh toán", "payment")]
    for i, (t, l) in enumerate(st):
        x = 0.3 + i * 1.92
        box(s, x, 1.5, 1.72, 0.8, t, [l], size=12, sub=12)
        if i:
            arrow(s, x - 0.2, 1.9, x, 1.9)
    acc = rgb(ACCENT)
    box(s, 2.22, 2.85, 1.72, 0.62, "Trả tồn kho", size=12, special=True)
    box(s, 4.14, 2.85, 1.72, 0.62, "Trả voucher, suất", size=12, special=True)
    box(s, 7.98, 2.85, 1.72, 0.62, "Lỗi ở bước 5", size=12)
    arrow(s, 8.84, 2.3, 8.84, 2.85, color=acc)
    arrow(s, 7.98, 3.16, 5.86, 3.16, "bù trừ theo chiều ngược", color=acc, lwid=2.1)
    arrow(s, 4.14, 3.16, 3.94, 3.16, color=acc)
    head(s, X0, 3.7, W0, "Bấm Đặt hàng hai lần: khoá (người mua, Idempotency-Key) và SHA-256 của nội dung đơn")
    d.table(s, X0, 4.08, W0, [
        ["Lần gửi sau", "Hệ thống trả lời"],
        ["Cùng khoá, cùng nội dung, đơn đã xong", "Trả lại đúng kết quả cũ, không tạo đơn mới"],
        ["Cùng khoá, khác nội dung", "Từ chối: khoá đã dùng cho đơn khác"],
        ["Cùng khoá, đơn đang xử lý ở bản sao khác", "Chờ tối đa 15 giây rồi trả kết quả đó"],
    ], [4.7, 4.7], size=14, row_h=0.43)
    d.bullets(s, X0, 5.95, W0, 0.5, ["Bù trừ cũng lỗi: đánh dấu cần dọn, watchdog quét lại cho tới khi trả đủ"], size=15, spacing=1.0)
    result(d, s, "Không giữ treo hàng, không trùng đơn", y=6.45)

    s = d.slide("Giữ tồn kho bằng khoá lạc quan", notes=ask(TUAN, (
        "Không khoá dòng trong lúc đọc. Điều kiện version và điều kiện đủ hàng nằm ngay trong câu UPDATE nên PostgreSQL bảo đảm chỉ một "
        "người thắng. Sắp SKU trước khi giữ để hai đơn không khoá chéo nhau. Lệnh trả hàng tới trước lệnh giữ thì ghi dấu, lệnh giữ tới sau bị từ chối. "
        "Đây cũng là chỗ nghẽn khi tắt giới hạn tần suất. Code: services/product/queries/product.sql, internal/server/server.go (ReserveStock).")))
    lead(d, s, "Hai người cùng mua món cuối cùng: chỉ một người được.")
    code(s, X0, 1.5, W0, [
        "UPDATE skus",
        "SET    reserved_stock = reserved_stock + :n, version = version + 1",
        "WHERE  id = :sku",
        "!  AND  version = :phiên_bản_đã_đọc",
        "!  AND  stock - reserved_stock - flash_sale_reserved_stock >= :n",
    ], size=13)
    head(s, X0, 2.95, W0, "Ví dụ: còn 1 áo, version 7")
    d.table(s, X0, 3.33, W0, [
        ["", "Đơn A", "Đơn B"],
        ["1", "Đọc: còn 1, version 7", "Đọc: còn 1, version 7"],
        ["2", "UPDATE trúng 1 dòng, version thành 8", ""],
        ["3", "", "UPDATE trúng 0 dòng vì version đã khác"],
        ["4", "Giữ được hàng", "Đọc lại: còn 0, báo hết hàng"],
    ], [0.4, 4.5, 4.5], size=14, row_h=0.42)
    d.bullets(s, X0, 5.55, W0, 1.0, [
        "Lệch version mà vẫn còn hàng: thử lại tối đa 16 lần, mỗi lần chờ thêm 5 ms",
        "Đơn nhiều món: sắp theo mã SKU rồi mới giữ, tránh hai đơn chờ nhau",
    ], size=15, spacing=1.0)
    result(d, s, "Không cần khoá dòng khi đọc, vẫn không bán vượt", y=6.45)

    s = d.slide("Flash Sale: Lua hai pha và hàng chờ", notes=ask(TUAN, (
        "Bên trái: kiểm hết rồi mới trừ, nên không có cảnh trừ suất xong mới biết voucher hết. Redis chạy một script tại một thời điểm. "
        "Bên phải: token bucket trong sorted set, 50 người mỗi giây. 500 người cùng vào: 50 người vào ngay, người cuối còn 450 lượt, "
        "450/50 = 9 giây. Tắt trình duyệt thì mất chỗ sau 60 giây. Code: services/promotion/internal/lua/reserve_atomic.lua, flash_queue_atomic.lua.")))
    lead(d, s, "Hàng nghìn người bấm cùng một giây: không bán vượt, và không để CSDL quá tải.")
    code(s, X0, 1.5, 4.65, [
        "nếu đơn đã giữ: trả kết quả cũ",
        "",
        "-- pha 1: kiểm TẤT CẢ",
        "còn đủ suất? quá giới hạn/người?",
        "voucher còn lượt, còn ngân sách?",
        "!sai một điều: dừng, chưa trừ gì",
        "",
        "-- pha 2: trừ TẤT CẢ",
        "DECRBY suất, voucher, ngân sách",
        "INCRBY số đã mua của người này",
        "!lưu biên lai để trả lại khi huỷ",
    ], size=12, title="Giữ suất (một script Lua)")
    code(s, 5.15, 1.5, 4.57, [
        "xếp hàng theo thời điểm vào",
        "token = min(trần, token + 50·Δt)",
        "!vào mua khi hạng < ⌊token⌋",
        "!chờ ≈ (vị trí − token) / 50 giây",
        "vé vào mua sống tối đa 120 giây",
    ], size=12, title="Hàng chờ (token bucket)")
    head(s, 5.15, 3.17, 4.5, "Ví dụ: 500 người vào cùng lúc")
    d.table(s, 5.15, 3.52, 4.57, [
        ["Người thứ", "Kết quả"],
        ["1–50", "Vào ngay"],
        ["51–500", "Xếp hàng"],
        ["500", "(500 − 50) / 50 = 9 giây"],
    ], [1.3, 3.2], size=13, row_h=0.4)
    d.bullets(s, X0, 5.3, W0, 1.0, [
        "Chỉ người có vé mới gọi được bước đặt hàng, nên tải xuống CSDL đều đặn",
        "Người bỏ đi sau 60 giây bị xoá khỏi hàng, người sau dồn lên",
    ], size=15, spacing=1.0)
    result(d, s, "1.000 yêu cầu tranh 100 suất: bán đúng 100", y=6.35)

    s = d.slide("Chia voucher không lệch một đồng", notes=ask(TUAN, (
        "Tiền là số nguyên nên chia tỉ lệ luôn còn dư vài đồng. Phương pháp số dư lớn nhất: lấy phần nguyên trước, rồi phát từng đồng "
        "còn thừa cho dòng có phần lẻ lớn nhất. Dùng lại cho cả bốn chỗ chia: voucher shop theo dòng hàng, voucher sàn, freeship, xu theo shop. "
        "Code: services/promotion/internal/calculator/calculator.go (allocateProportional).")))
    lead(d, s, "Voucher 100.000đ chia cho ba dòng hàng theo tỉ lệ giá: cộng lại phải đúng 100.000đ.")
    code(s, X0, 1.5, W0, [
        "phần_i = ⌊ voucher × giá_i / tổng ⌋          dư_i = (voucher × giá_i) mod tổng",
        "!thừa  = voucher − Σ phần_i   → phát từng đồng cho dòng có dư_i lớn nhất",
    ], size=12, title="Phương pháp số dư lớn nhất, tính bằng số nguyên lớn")
    d.table(s, X0, 2.65, W0, [
        ["Dòng hàng", "Giá", "Chia đúng tỉ lệ", "Phần nguyên", "Được chia"],
        ["Áo", "199.000", "45.537,76", "45.537", "45.538  (+1)"],
        ["Quần", "149.000", "34.096,11", "34.096", "34.096"],
        ["Mũ", "89.000", "20.366,13", "20.366", "20.366"],
        ["Tổng", "437.000", "100.000", "99.999  (thừa 1)", "100.000"],
    ], [1.5, 1.6, 2.0, 2.2, 2.1], size=15, row_h=0.5)
    head(s, X0, 5.35, W0, "Thứ tự áp giảm giá")
    for i, t in enumerate(["Flash Sale hoặc giá giảm của shop", "Voucher shop", "Voucher sàn", "Miễn phí vận chuyển", "Xu"]):
        x = 0.3 + i * 1.92
        box(s, x, 5.72, 1.72, 0.62, t, size=12)
        if i:
            arrow(s, x - 0.2, 6.03, x, 6.03)
    result(d, s, "Mỗi khoản giảm ghi rõ ai chịu: shop hay nền tảng", y=6.5)

    s = d.slide("Sổ cái ghi kép, cân ngay trong CSDL", notes=ask(TUAN, (
        "Ví dụ chưa tính phí thanh toán, hoa hồng 5% là mức mặc định của ngành hàng. Điểm riêng: việc cân Nợ – Có không chỉ kiểm trong code Rust "
        "mà là trigger của PostgreSQL, kiểm lúc COMMIT; code có lỗi cũng không ghi được bút toán lệch. Bút toán không sửa, không xoá. "
        "VietQR từ 23/12 chuyển thẳng cho shop nên nền tảng không giữ tiền; giữ 72 giờ áp dụng cho đơn trả qua nền tảng (ZaloPay giả lập, COD). "
        "Code: services/payment/migrations/0001_init.sql, src/ledger.rs.")))
    lead(d, s, "Đơn 500.000đ hoàn tất: tiền tách ra ba nơi, không được thừa hay thiếu.")
    d.table(s, X0, 1.5, 5.3, [
        ["Tài khoản", "Nợ", "Có"],
        ["Tiền đang giữ của khách", "500.000", ""],
        ["Shop, chờ 72 giờ", "", "446.500"],
        ["Hoa hồng 5% của 470.000", "", "23.500"],
        ["Phí vận chuyển phải trả", "", "30.000"],
        ["Tổng", "500.000", "500.000"],
    ], [2.9, 1.2, 1.2], size=14, row_h=0.42)
    code(s, 5.85, 1.5, 3.87, [
        "CREATE CONSTRAINT TRIGGER",
        "  trg_ledger_entries_balanced",
        "!DEFERRABLE INITIALLY DEFERRED",
        "-- kiểm lúc COMMIT:",
        "!SUM(nợ) <> SUM(có)",
        "!  → RAISE EXCEPTION",
        "-- UPDATE, DELETE đều bị cấm",
    ], size=12)
    d.table(s, X0, 4.3, W0, [
        ["Cách trả", "Ai xác nhận", "Nền tảng giữ tiền?"],
        ["ZaloPay (giả lập)", "Webhook có chữ ký HMAC, lệch quá 300 giây thì bỏ", "Có, 72 giờ sau khi hoàn tất"],
        ["COD", "Đối soát tiền thu hộ", "Có, 72 giờ sau khi hoàn tất"],
        ["VietQR", "Shop bấm Đã nhận tiền", "Không, tiền vào thẳng shop"],
    ], [1.8, 4.4, 3.2], size=14, row_h=0.42)
    result(d, s, "Webhook gửi lại 10 lần chỉ ghi 1 bút toán, tổng Nợ luôn bằng tổng Có", y=6.3)

    # ============================================ 5 · TRỢ LÝ AI, CHAT (Tài)
    s = d.slide("Trợ lý AI: đường đi của một câu hỏi", notes=ask(TAI, (
        "Nhấn hai điểm: ba bước đầu chạy trước khi tốn tiền gọi Claude; và trợ lý không có quyền riêng, công cụ chạy bằng JWT của khách. "
        "Bộ đệm không trả câu cũ khi giá hay tồn kho đã đổi: nó chạy lại phép tra và so mã băm. Hạn mức theo người là mức mặc định, "
        "prod nới lên 1.000.000 token để demo. Prod chạy Claude Sonnet 5.6, dự phòng Haiku 5.5. "
        "Code: services/assistant/internal/service/chat.go (StreamChat).")))
    lead(d, s, "Ba rủi ro: bịa giá, lộ dữ liệu shop khác, bị cài lệnh. Mỗi bước dưới đây chặn một phần.")
    row1 = [("Lọc đầu vào", ["ký tự ẩn, Base64,", "câu cài lệnh"]), ("Bộ đệm 10 phút", ["tra lại dữ liệu,", "đổi thì bỏ"]),
            ("Hạn mức Redis", ["người, shop,", "toàn hệ thống"]), ("Claude", ["tối đa 5 vòng", "gọi công cụ"])]
    for i, (t, l) in enumerate(row1):
        x = 0.3 + i * 2.45
        box(s, x, 1.55, 2.07, 0.95, t, l, size=13, sub=11, special=i == 3)
        if i:
            arrow(s, x - 0.38, 2.02, x, 2.02)
    for i, t in enumerate(["từ chối, không gọi Claude", "trả ngay, không tốn tiền", "429, chỉ shop đó dừng"]):
        x = 0.3 + i * 2.45
        arrow(s, x + 1.03, 2.5, x + 1.03, 2.85, dashed=True)
        d.text(s, x - 0.15, 2.85, 2.37, 0.3, t, size=12, italic=True, align=PP_ALIGN.CENTER)
    row2 = [("Hiện dần (SSE)", ["kèm thẻ sản phẩm"]), ("Che dữ liệu", ["số điện thoại, khoá,", "đệm trước 32 ký tự"]),
            ("Kiểm căn cứ", ["từng câu, trước", "khi hiện ra"]), ("7 công cụ", ["chạy bằng JWT", "của khách"])]
    for i, (t, l) in enumerate(row2):
        x = 0.3 + i * 2.45
        box(s, x, 3.5, 2.07, 0.95, t, l, size=13, sub=11, special=i in (2, 3))
    arrow(s, 5.2, 3.97, 4.82, 3.97); arrow(s, 2.75, 3.97, 2.37, 3.97)
    arrow(s, 8.68, 2.5, 8.68, 3.5, both=True)
    arrow(s, 7.65, 2.4, 7.0, 3.5)
    d.table(s, X0, 4.7, W0, [
        ["Công cụ", "Giới hạn"],
        ["Tìm sản phẩm, chính sách, voucher", "Khoá theo shop_id lấy từ tên miền"],
        ["Tra đơn, báo cáo doanh thu", "order kiểm lại quyền của chính người hỏi"],
        ["Thêm giỏ, chuyển nhân viên", "Chỉ trả thẻ xác nhận, khách tự bấm"],
    ], [4.2, 5.2], size=14, row_h=0.4)
    result(d, s, "Không có công cụ đặt hàng, trả tiền, huỷ đơn hay chạy SQL", y=6.42)

    s = d.slide("Kiểm căn cứ từng câu trước khi hiện ra", notes=ask(TAI, (
        "Đây là phần riêng nhất của trợ lý. Không tin mô hình: giá, tên, mã trong câu trả lời phải có trong dữ liệu vừa tra của đúng shop. "
        "Ví dụ là hàng thật của Gốm Men Lam Bát Tràng; câu 239.000đ là câu giả định để minh hoạ. Điểm yếu: tên bị viết tắt cũng có thể bị chặn. "
        "Ảnh: câu cài lệnh bị chặn trước khi tới Claude. Điểm chấm: bộ tự động chạy LLM giả lập 109/109 và 51/51; Claude Sonnet 5.5 thật ngày 13/12 "
        "109/109 rồi 108/109, 45/45 (lúc đó bộ có 45 ca). Chưa chấm lại trên Sonnet 5.6. Code: guardrail.go (VerifyGrounding).")))
    lead(d, s, "Mô hình có thể bịa giá. Mỗi câu phải khớp dữ liệu vừa tra của đúng shop.")
    code(s, X0, 1.5, 6.55, [
        "căn_cứ = sản phẩm, giá, voucher vừa tra của shop",
        "với mỗi câu Claude viết xong:",
        "!  mã sản phẩm ∉ căn_cứ, hoặc của shop khác → chặn",
        "!  số tiền p: p ∈ giá, hoặc p = số lượng × giá",
        "!             không thoả                     → chặn",
        "!  tên in đậm không khớp sản phẩm nào        → chặn",
        "   còn lại: che dữ liệu nhạy cảm rồi gửi xuống",
        "mọi câu đều bị chặn: trả lời từ danh sách đã tra",
    ], size=12)
    head(s, X0, 3.42, 6.5, "Ví dụ: vừa tra được bộ 2 cốc sứ, giá 259.000đ")
    d.table(s, X0, 3.78, 6.55, [
        ["Câu Claude viết", "Kết quả"],
        ["Bộ 2 cốc sứ giá 259.000đ, còn hàng", "Hiện ra"],
        ["Mua 2 bộ hết 518.000đ", "Hiện ra: 2 × 259.000"],
        ["Shop đang giảm còn 239.000đ", "Chặn: không có giá này"],
    ], [3.9, 2.6], size=13, row_h=0.4)
    pw = 2.65
    _, (ix, iy, iw, ih) = d.image(s, IMG / "ai_chan_injection.png", 7.07, 1.5, pw, 3.75, border=True)
    d.caption(s, 6.95, iy + ih + 0.02, pw + 0.2, "Từ chối câu cài lệnh (prod)")
    d.table(s, X0, 5.62, W0, [
        ["Bộ chấm", "Câu trả lời đạt", "Chặn câu cài lệnh"],
        ["LLM giả lập", "109/109", "51/51"],
        ["Claude Sonnet 5.5 thật (13/12)", "108–109/109", "45/45"],
    ], [4.0, 2.7, 2.7], size=14, row_h=0.4)

    s = d.slide("Chat khi mỗi người ở một máy chủ", notes=ask(TAI, (
        "Từ 23/12 chat chạy hai bản sao trên hai máy, nên phần này dùng thật. Người mua nối vào bản sao 1, người bán bản sao 2. "
        "Biết ai online: mỗi bản sao tự ghi tên mình kèm hạn 5 phút, 2 phút gia hạn một lần; bản sao chết thì tự hết hạn, không cần dọn. "
        "Offline: sự kiện nằm cùng transaction với tin nhắn. 1.000 kết nối đo trên một bản sao. "
        "Code: services/chat/internal/hub/hub.go.")))
    lead(d, s, "Người mua nối vào máy 1, người bán nối vào máy 2. Tin nhắn vẫn phải tới ngay.")
    box(s, 0.3, 1.6, 1.5, 0.8, "Người mua")
    box(s, 2.3, 1.6, 1.75, 0.8, "chat, máy 1", ["giữ WebSocket"], sub=11)
    box(s, 4.55, 1.6, 1.6, 0.8, "Redis", ["Pub/Sub"], sub=12, special=True)
    box(s, 6.65, 1.6, 1.75, 0.8, "chat, máy 2", ["giữ WebSocket"], sub=11)
    box(s, 8.7, 1.6, 1.02, 0.8, "Người bán", size=12)
    for a, b in ((1.8, 2.3), (4.05, 4.55), (6.15, 6.65), (8.4, 8.7)):
        arrow(s, a, 2.0, b, 2.0)
    box(s, 2.05, 3.0, 2.25, 0.85, "PostgreSQL", ["tin nhắn + outbox", "trong một transaction"], sub=11, special=True)
    box(s, 4.85, 3.0, 1.0, 0.85, "NATS")
    box(s, 6.4, 3.0, 1.75, 0.85, "notification", ["lọc trùng"], sub=11)
    box(s, 8.5, 3.0, 1.22, 0.85, "Web Push", ["trong ứng dụng"], sub=10, size=12)
    arrow(s, 3.17, 2.4, 3.17, 3.0)
    for a, b in ((4.3, 4.85), (5.85, 6.4), (8.15, 8.5)):
        arrow(s, a, 3.42, b, 3.42, dashed=True)
    d.text(s, 4.4, 3.88, 5.3, 0.3, "nhánh này chỉ chạy khi người nhận offline", size=12, italic=True, align=PP_ALIGN.CENTER)
    code(s, X0, 4.3, 5.2, [
        "ZADD online:<người> hạn=now+5' bản_sao",
        "gia hạn mỗi 2 phút khi còn kết nối",
        "!online = còn bản sao nào chưa hết hạn",
    ], size=12, title="Biết ai đang online")
    d.bullets(s, 5.7, 4.3, 4.05, 1.7, [
        "Một bản sao sập: tự hết hạn, không cần dọn",
        "Nối lại: tải bù tin có số thứ tự lớn hơn tin cuối",
        "Gửi lại cùng mã tin: không tạo tin trùng",
    ], size=14, spacing=1.0)
    result(d, s, "1.000 kết nối WebSocket trên một bản sao: không lỗi", y=6.2)

    # ============================================ 6 · TÌM KIẾM, DEMO, KẾT QUẢ (Tiệp)
    s = d.slide("Tìm kiếm lai: trộn hai bảng xếp hạng", notes=ask(TIEP, (
        "Điểm của Meilisearch và khoảng cách vector không cùng thang nên không cộng thẳng được; RRF chỉ dùng thứ hạng. "
        "Đọc ví dụ: áo B đứng nhì theo từ khoá nhưng nhất theo vector nên vượt áo A. Nói thẳng: embedding trên prod đang giả lập, là vector băm theo từ, "
        "cặp từ và cụm 3 ký tự, bắt được chữ gần giống chứ chưa hiểu nghĩa. Code: services/search/internal/service/search.go (fuseRRF).")))
    lead(d, s, "Điểm từ khoá và điểm vector không cùng thang đo, nên trộn theo thứ hạng.")
    code(s, X0, 1.5, W0, [
        "!điểm = 0,6 / (60 + hạng từ khoá)  +  0,4 / (60 + hạng vector)",
    ], size=14, title="Reciprocal Rank Fusion có trọng số")
    d.table(s, X0, 2.45, W0, [
        ["Sản phẩm", "Hạng từ khoá", "Hạng vector", "Điểm × 1000", "Hạng cuối"],
        ["Áo A", "1", "3", "9,84 + 6,35 = 16,19", "2"],
        ["Áo B", "2", "1", "9,68 + 6,56 = 16,23", "1"],
        ["Áo C", "3", "–", "9,52", "3"],
        ["Áo D", "–", "2", "6,45", "4"],
    ], [1.6, 1.7, 1.7, 2.9, 1.5], size=15, row_h=0.45)
    d.bullets(s, X0, 4.85, W0, 1.5, [
        "Từ 3 từ trở lên mới trộn; gõ mã SKU thì chỉ tìm theo từ khoá",
        "Bỏ dấu trước khi so: “ao thun den” ra “Áo thun đen”; luôn lọc theo shop_id",
        "Nhánh vector lỗi thì vẫn trả kết quả từ khoá",
    ], size=15, spacing=1.0)
    result(d, s, "20.021 sản phẩm: p95 42,97 ms (chỉ tiêu dưới 200 ms)", y=6.15)

    s = d.slide("Kết quả đo", notes=ask(TIEP, (
        "Chỉ đọc các dòng gắn với thuật toán vừa trình bày. Nói luôn dòng chưa đạt. Số liệu đo trên bản v1.0.2; AIOps đo trên Docker Compose.")))
    d.table(s, X0, 1.1, W0, [
        ["Cơ chế", "Phép thử", "Kết quả"],
        ["Lua Flash Sale", "1.000 yêu cầu tranh 100 suất", "Bán đúng 100"],
        ["Tìm kiếm lai", "20.021 sản phẩm", "p95 42,97 ms (chỉ tiêu 200 ms)"],
        ["Saga đặt hàng", "200 người cùng lúc", "p95 204,95 ms, 0 lỗi 5xx, có 429"],
        ["Saga, tắt giới hạn tần suất", "200 người, mỗi service 1 bản sao", "p95 7.946 ms: chưa đạt"],
        ["Sổ cái", "Gửi lại webhook 10 lần", "1 bút toán"],
        ["Chat", "1.000 kết nối WebSocket", "0 lỗi"],
        ["AIOps", "5 kịch bản gây lỗi", "Phát hiện 5/5, trung bình 19,2 s"],
        ["Trợ lý AI", "109 câu trên Claude thật", "108–109 đạt, chặn 45/45 câu cài lệnh"],
    ], [2.9, 3.2, 3.4], size=14, row_h=0.55)
    d.caption(s, X0, 6.2, W0, "Test tự động: 122 gói Go, 399 test Rust, 481 E2E backend, 97 E2E web, 1.617 unit web · đo trên bản v1.0.2")

    s = d.slide("Hạn chế và hướng phát triển", notes=ask(TIEP, (
        "Nói hạn chế theo đúng nguyên nhân kỹ thuật, rồi hướng xử lý tương ứng.")))
    d.table(s, X0, 1.1, W0, [
        ["Hạn chế", "Nguyên nhân", "Hướng xử lý"],
        ["Đặt hàng chậm khi tắt giới hạn tần suất", "Nhiều đơn tranh cùng một dòng SKU",
         "Tách tồn kho SKU nóng thành nhiều phần"],
        ["Trợ lý AI ra chữ đầu sau khoảng 5 giây", "Gọi Claude hai lượt, chữ chỉ về khi mô hình viết xong lượt trả lời",
         "Thử mô hình nhanh hơn, trả chữ dần"],
        ["Tìm kiếm chưa hiểu nghĩa", "Embedding còn giả lập", "Bật mô hình embedding thật"],
        ["Đơn VietQR không được giữ tiền", "Tiền vào thẳng tài khoản shop, nền tảng không đọc sao kê",
         "Nối dịch vụ đối soát ngân hàng"],
        ["Máy 1 hỏng thì hệ thống dừng", "Kho dữ liệu chỉ nằm trên một máy", "Nhân bản PostgreSQL, Redis, NATS"],
    ], [3.0, 3.4, 3.1], size=14, row_h=0.8)
    result(d, s, "Website riêng – Hạ tầng chung – Dữ liệu tách theo shop – AI đúng shop", y=6.15)

    s = d.slide("Phân công công việc", notes=ask(TIEP, (
        "Mỗi người phụ trách trọn một nhóm service, từ thiết kế, code đến kiểm thử. Đóng góp chia đều 20%.")))
    d.table(s, X0, 1.15, W0,
            [["STT", "Họ và tên", "Mã SV", "Phụ trách", "Đóng góp"]] +
            [[str(i + 1), n, sid, r, "20%"] for i, (sid, n, r) in enumerate(MEMBERS)],
            [0.55, 2.3, 1.55, 3.8, 1.25], size=14, row_h=0.9)


def build_appendix():
    """Slide dự phòng khi Hội đồng hỏi sâu, tách file riêng."""
    d = DefenseDeck()
    gap = 0.3
    half = (W0 - gap) / 2
    detail_slides(d, half)

    # ---- Tài
    s = d.slide("Trợ lý AI ngoài khung hỏi đáp", notes=ask(TAI,
        f"ảnh trái là tóm tắt đánh giá do AI viết, chỉ hiện khi sản phẩm có từ 10 đánh giá. Ảnh phải là phiếu khách nhờ gặp "
        "nhân viên, kèm tóm tắt hội thoại, CSKH tiếp nhận ở Trang quản trị. Dữ liệu trong ảnh là dữ liệu mẫu."))
    b1 = d.shot(s, "review_summary.jpg", X0, 1.2, half, "Tóm tắt đánh giá trên trang sản phẩm")
    d.shot(s, "a_support.jpg", X0 + half + gap, 1.2, half, "Phiếu chuyển nhân viên ở Trang quản trị")
    d.bullets(s, X0, b1 + 0.35, W0, Y_END - b1 - 0.45, [
        "Tóm tắt điểm khen, điểm cần lưu ý khi sản phẩm có từ 10 đánh giá",
        "Khách bấm Chuyển cho nhân viên thì tạo phiếu kèm tóm tắt hội thoại",
        "Người bán: gợi ý trả lời tin nhắn, viết mô tả sản phẩm, báo cáo doanh thu",
    ], size=16, spacing=1.15)

    # ---- Tuấn
    s = d.slide("Máy trạng thái đơn hàng", notes=ask(TUAN,
        f"trạng thái đơn chỉ đổi theo bảng chuyển cho phép trong services/order/internal/statemachine; "
        "chuyển sai bị từ chối. Đã giao thì sang Hoàn tất, hoặc yêu cầu trả hàng trong 7 ngày."))
    b = d.figure(s, "fig_3_4_order_statemachine.png", 1.0, 3.8)
    d.bullets(s, X0, b + 0.3, W0, Y_END - b - 0.4, [
        "Chỉ chuyển theo cạnh trong bảng cho phép; chuyển sai bị từ chối",
        "Huỷ được khi đơn ở PENDING, CONFIRMED hoặc PREPARING",
        "DELIVERED → COMPLETED, hoặc RETURN_REQUESTED (trả hàng trong 7 ngày)",
    ], size=16, spacing=1.1)

    # ---- Thái
    s = d.slide("Gắn tên miền riêng", notes=ask(THAI,
        f"đi qua 4 bước. Dùng Cloudflare Custom Hostname nên chứng chỉ TLS được cấp tự động sau khi xác minh DNS. "
        "Trên bản demo, phần Cloudflare chạy giả lập."))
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
    ], size=16, body_h=1.0)
    d.text(s, X0, 6.75, W0, 0.3, "Bản demo đang giả lập phần Cloudflare", size=12, italic=True,
           color=RGBColor(0x59, 0x59, 0x59), align=PP_ALIGN.RIGHT)

    s = d.slide("Bảo mật và phân quyền", notes=ask(THAI,
        f"kiểm quyền ở cả gateway và từng service, có kiểm theo đối tượng. Quyển ghi 56 quyền là lúc in, code hiện có 58."))
    d.banner(s, X0, 1.15, half, "Xác thực", [
        "Mật khẩu băm Argon2id",
        "JWT EdDSA 15 phút, refresh token xoay vòng",
        "Mỗi service có token riêng, chỉ gọi được RPC được phép",
        "Webhook kiểm chữ ký HMAC, quá 300 giây thì bỏ",
    ], size=18, body_h=4.1)
    d.banner(s, X0 + half + gap, 1.15, half, "Phân quyền và cô lập", [
        "RBAC ở gateway và từng service",
        "Quản trị chia 6 vai trò, 58 quyền; khoá shop cần 2 người duyệt",
        "Không xem được đơn hay dữ liệu của người khác",
        "Trợ lý AI chỉ làm được những gì người dùng được làm",
    ], size=18, body_h=4.1)
    result(d, s, "6 lượt rà bảo mật, 3 lượt làm cứng: không còn lỗi mức P0/P1", y=6.0)

    s = d.slide("Ví dụ API và xử lý lỗi", notes=ask(THAI,
        f"Hỏi cả {TUAN}. Idempotency-Key bắt buộc khi đặt hàng; gửi lại cùng key trả kết quả cũ (200) thay vì tạo đơn mới (201). "
        "Lỗi trả theo mã nghiệp vụ, BFF đổi sang thông báo tiếng Việt."))
    y = code(s, X0, 1.2, W0, [
        "POST /api/v1/checkout",
        "Idempotency-Key: 7f3c…   (bắt buộc)",
        "→ 201  nhóm đơn + mã QR thanh toán",
        "→ gửi lại cùng key: 200, trả kết quả cũ, không tạo đơn mới",
    ], size=13)
    y = code(s, X0, y + 0.3, W0, [
        'POST /api/v1/seller/site/domains   {"hostname": "shop.vn"}',
        "→ 201  tên miền + bản ghi xác minh DNS",
        "→ 400 invalid_hostname · 409 domain_taken · 409 domain_limit",
    ], size=13)
    d.bullets(s, X0, y + 0.35, W0, Y_END - y - 0.45, [
        "Lỗi trả theo mã nghiệp vụ; BFF đổi sang thông báo tiếng Việt",
        "Sự kiện lỗi nhiều lần vào DLQ để xử lý lại",
    ], size=16, spacing=1.1)

    # ---- Tân
    s = d.slide("13 service", notes=ask(TAN,
        f"tách theo miền nghiệp vụ. payment và aiops viết bằng Rust: tính tiền chính xác, chạy nền nhẹ. "
        "11 CSDL PostgreSQL: 10 trên postgres, search_db riêng có pgvector."))
    d.table(s, X0, 1.1, W0, [
        ["Service", "Ngôn ngữ", "Phụ trách"],
        ["gateway", "Go", "Nhận request, giới hạn tần suất, kiểm quyền"],
        ["user", "Go", "Tài khoản, đăng nhập, cửa hàng, website, tên miền"],
        ["product, search", "Go", "Sản phẩm, SKU, tồn kho, tìm kiếm"],
        ["cart, promotion, order", "Go", "Giỏ hàng, voucher, Flash Sale, đơn hàng"],
        ["payment", "Rust", "Thanh toán, sổ cái, chi trả cho người bán"],
        ["shipping", "Go", "Phí vận chuyển, vận đơn"],
        ["chat, notification, assistant", "Go", "Chat, email, thông báo, trợ lý AI"],
        ["aiops", "Rust", "Phát hiện bất thường, đề xuất và tự xử lý"],
    ], [3.2, 1.3, 4.9], size=14, row_h=0.6)
    d.caption(s, X0, 6.6, W0, "11 CSDL PostgreSQL · gateway và cart dùng Redis")

    s = d.slide("Công nghệ", notes=ask(TAN, "chỉ mở khi được hỏi dùng công nghệ gì."))
    d.table(s, X0, 1.1, W0, [
        ["Lớp", "Công nghệ"],
        ["Giao diện", "Next.js 15, TypeScript, Tailwind CSS v4, shadcn/ui"],
        ["Dịch vụ", "Go (11 service), Rust (payment, aiops), gRPC/Protobuf"],
        ["Dữ liệu", "PostgreSQL 16, pgvector, Redis, Meilisearch, SeaweedFS"],
        ["Bất đồng bộ", "NATS JetStream, Transactional Outbox, DLQ"],
        ["Triển khai", "Kubernetes (k3s) trên 2 máy, Helm, Cloudflare Tunnel"],
        ["Giám sát", "OpenTelemetry, Prometheus, Loki, Tempo, Grafana, k6"],
    ], [2.0, 7.4], size=15, row_h=0.75)

    s = d.slide("Thiết kế dữ liệu", notes=ask(TAN,
        f"mỗi service sở hữu CSDL riêng, muốn lấy dữ liệu của service khác phải gọi gRPC hoặc nghe sự kiện. "
        "Nét liền là khoá ngoại trong cùng CSDL, nét đứt là tham chiếu giữa service (không JOIN chéo CSDL)."))
    d.figure(s, "fig_3_3_domain_erd.png", 1.0, 5.55,
             caption="11 CSDL PostgreSQL tách riêng · tiền là số nguyên VND · shop_id lấy từ JWT đã xác minh")

    s = d.slide("Kiểm thử tải và độ tin cậy", notes=ask(TAN,
        f"có cả kịch bản chưa đạt. 200 người khi tắt giới hạn tần suất, mỗi service 1 bản sao: p95 7.946 ms, "
        "0,23% lỗi 5xx, do tranh chấp khoá trên SKU nóng; bật giới hạn thì p95 204,95 ms, 0 lỗi 5xx. Đo trước khi có máy thứ hai."))
    d.table(s, X0, 1.1, W0, [
        ["Hạng mục", "Chỉ tiêu", "Kết quả"],
        ["Đồng bộ Outbox → Search", "< 5 s", "0,37 s"],
        ["Trang chủ website cửa hàng", "< 300 ms (nội bộ)", "p95 = 38 ms"],
        ["Đặt hàng 200 người, có giới hạn", "p95 < 1 s", "p95 = 204,95 ms, 0 lỗi 5xx"],
        ["200 người, tắt giới hạn, 1 bản sao", "p95 < 1 s", "p95 = 7.946 ms – chưa đạt"],
        ["Khôi phục dữ liệu", "Khớp 100%", "2,45 s, khớp 100%"],
        ["Chaos 5 kịch bản (AIOps)", "Phát hiện < 120 s", "10,5–30,1 s"],
        ["Helm trên cụm thử kind", "Không rớt yêu cầu", "Cập nhật, HPA, rollback đạt"],
    ], [3.6, 2.2, 3.6], size=14, row_h=0.64)

    # ---- Tiệp
    s = d.slide("Giao diện website cửa hàng", notes=ask(TIEP,
        f"hai cửa hàng khác nhau, cùng một mã nguồn; giao diện sinh từ cấu hình JSON của từng shop."))
    b1 = d.shot(s, "s_home.jpg", X0, 1.2, half, "Gốm Men Lam Bát Tràng – nền sáng")
    d.shot(s, "s_home3.jpg", X0 + half + gap, 1.2, half, "Dã Ngoại Fansipan – nền tối")
    d.bullets(s, X0, b1 + 0.35, W0, Y_END - b1 - 0.45, [
        "Mỗi shop tự chọn logo, màu, phông chữ, bố cục từ 8 mẫu",
        "Mỗi lần xuất bản là một phiên bản, quay lại được",
        "Người mua tìm kiếm, đặt hàng, theo dõi đơn ngay trên website của shop",
    ], size=16, spacing=1.15)

    s = d.slide("Đối tượng sử dụng và nghiệp vụ chính", notes=ask(TIEP,
        f"ba nhóm người dùng chính và các hệ thống bên ngoài. "
        "Quản trị nền tảng chia 6 vai trò với 58 quyền, không phải một tài khoản admin chung."))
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

    s = d.slide("Quy trình nghiệp vụ tổng quan", notes=ask(TIEP,
        f"người bán đăng ký, quản trị duyệt, người bán dựng website và đăng sản phẩm, người mua đặt hàng và thanh toán, "
        "đơn được giao, rồi chi trả cho người bán. Phần giữ tiền 72 giờ không áp dụng cho VietQR chuyển thẳng."))
    d.figure(s, "fig_1_1_business_flow.png", 1.05, 5.55,
             caption="Từ đăng ký cửa hàng đến vận hành và chi trả cho người bán")

    s = d.slide("Kênh Người Bán và Trang quản trị", notes=ask(TIEP,
        f"hai ảnh trên là Kênh Người Bán (thiết kế website, quản lý sản phẩm); hai ảnh dưới là Trang quản trị "
        "(tổng quan vận hành, kiểm duyệt sản phẩm). Menu hiện theo vai trò."))
    w2 = 3.9  # 2 hàng ảnh + chú thích vừa vùng nội dung, không đè footer
    xl = X0 + (W0 - 2 * w2 - gap) / 2
    y2 = d.shot(s, "s_seller_site.jpg", xl, 1.05, w2, "Người bán – thiết kế website")
    d.shot(s, "s_seller_products.jpg", xl + w2 + gap, 1.05, w2, "Người bán – quản lý sản phẩm")
    d.shot(s, "a_overview.jpg", xl, y2 + 0.1, w2, "Quản trị – tổng quan vận hành")
    d.shot(s, "a_moderation.jpg", xl + w2 + gap, y2 + 0.1, w2, "Quản trị – kiểm duyệt sản phẩm")

    add_index(d)
    d.drop_template_slides(keep_ids=set())
    mute_red(d.prs)
    d.prs.save(OUT_APPENDIX)
    print("saved", OUT_APPENDIX, len(d.prs.slides), "slides")


if __name__ == "__main__":
    build()
    build_appendix()
