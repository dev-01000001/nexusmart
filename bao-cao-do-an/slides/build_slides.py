"""
Dựng slide báo cáo tiến độ cho GVHD từ template PTIT Final Project - Light Red 4:3.

Chạy: python -X utf8 build_slides.py
Đầu ra: slides/Slide_DATN_NexusMart.pptx
"""
from __future__ import annotations

import copy
import io
import zipfile
from pathlib import Path

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt
from lxml import etree

HERE = Path(__file__).resolve().parent
TPL = HERE / "potx" / "[PTIT] Final Project Template - Light Red 43" / "[PTIT] Final Project Template - Light Red 43.potx"
DOCX_DIR = HERE.parent / "docx"
DIAG = DOCX_DIR / "diagrams" / "png"
SHOTS = DOCX_DIR / "screenshots"
OUT = HERE / "Slide_DATN_NexusMart.pptx"

RED = RGBColor(0xC0, 0x00, 0x00)
DARK_RED = RGBColor(0xBB, 0x20, 0x19)
PINK = RGBColor(0xFF, 0xF7, 0xF7)
BLACK = RGBColor(0, 0, 0)
GREY = RGBColor(0x59, 0x59, 0x59)
TABLE_STYLE = "{C083E6E3-FA7D-4D7B-A595-EF9225AFEA82}"  # style bảng có sẵn trong template

FOOTER_TEXT = "NexusMart – Nền tảng TMĐT đa cửa hàng"
DATE_TEXT = "12/12/2026"

# Vùng nội dung theo slide "Căn lề khi thiết kế" của template
X0, Y0, W0, Y_END = 0.28, 1.0, 9.44, 7.05

MEMBERS = [
    ("B22DCCN728", "Thân Văn Tiệp (Trưởng nhóm)", "Frontend & BFF đa cửa hàng (web/)"),
    ("B22DCCN776", "Bùi Thiên Thái", "Định danh, Sản phẩm & Tìm kiếm"),
    ("B22DCCN752", "Đặng Anh Tuấn", "Giao dịch, Khuyến mãi, Thanh toán & Vận chuyển"),
    ("B22DCCN704", "Nguyễn Minh Tài", "Trợ lý AI, Chat thời gian thực & Thông báo"),
    ("B22DCCN716", "Phạm Ngọc Tân", "API Gateway, Hạ tầng K8s/Helm, CI/CD, Giám sát & AIOps"),
]


# ---------------------------------------------------------------- tiện ích
def potx_as_pptx(path: Path) -> io.BytesIO:
    """python-pptx không mở .potx: đổi content type của main part sang presentation."""
    src = zipfile.ZipFile(path)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as out:
        for info in src.infolist():
            data = src.read(info.filename)
            if info.filename == "[Content_Types].xml":
                data = data.replace(
                    b"presentationml.template.main+xml", b"presentationml.presentation.main+xml"
                )
            out.writestr(info, data)
    buf.seek(0)
    return buf


def set_text(tf_or_para_owner, text: str):
    """Thay chữ của placeholder/shape, giữ định dạng run đầu tiên."""
    tf = tf_or_para_owner.text_frame
    p = tf.paragraphs[0]
    for fld in p._p.findall(qn("a:fld")):
        p._p.remove(fld)
    runs = p.runs
    if runs:
        runs[0].text = text
        for r in runs[1:]:
            r._r.getparent().remove(r._r)
    else:
        p.add_run().text = text
    for extra in tf.paragraphs[1:]:
        extra._p.getparent().remove(extra._p)


def set_para(p, text: str):
    runs = p.runs
    runs[0].text = text
    for r in runs[1:]:
        r._r.getparent().remove(r._r)


def style_run(run, size=16, bold=False, color=BLACK, italic=False):
    f = run.font
    f.size = Pt(size)
    f.bold = bold
    f.italic = italic
    f.color.rgb = color
    f.name = "+mj-lt"


def square_bullet(p, color="C00000"):
    """Đầu dòng hình vuông đổ màu (Wingdings §) theo convention của template."""
    pPr = p._p.get_or_add_pPr()
    pPr.set("marL", "285750")
    pPr.set("indent", "-285750")
    for tag in ("a:buClr", "a:buFont", "a:buChar", "a:buNone"):
        for el in pPr.findall(qn(tag)):
            pPr.remove(el)
    buClr = etree.SubElement(pPr, qn("a:buClr"))
    srgb = etree.SubElement(buClr, qn("a:srgbClr"))
    srgb.set("val", color)
    buFont = etree.SubElement(pPr, qn("a:buFont"))
    buFont.set("typeface", "Wingdings")
    buFont.set("pitchFamily", "2")
    buFont.set("charset", "2")
    buChar = etree.SubElement(pPr, qn("a:buChar"))
    buChar.set("char", "§")


class Deck:
    def __init__(self):
        self.prs = Presentation(potx_as_pptx(TPL))
        self.tpl_slides = list(self.prs.slides)
        self.footer_src = [
            sh._element for sh in self.tpl_slides[1].shapes
            if sh.is_placeholder and sh.placeholder_format.idx in (12, 14, 15)
        ]
        self.layout = {l.name: l for l in self.prs.slide_layouts}

    # -- khung slide
    def slide(self, title: str, layout="Title Only", subtitle: str | None = None):
        s = self.prs.slides.add_slide(self.layout[layout])
        for el in self.footer_src:
            s.shapes._spTree.append(copy.deepcopy(el))
        for sh in s.placeholders:
            idx = sh.placeholder_format.idx
            if idx == 0:
                set_text(sh, title)
            elif idx == 13 and subtitle is not None:
                set_text(sh, subtitle)
            elif idx == 14:
                set_text(sh, DATE_TEXT)
            elif idx == 15:
                set_text(sh, FOOTER_TEXT)
        return s

    # -- thành phần
    def bullets(self, s, x, y, w, h, items, size=16, spacing=1.3, color=BLACK):
        tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = tb.text_frame
        tf.word_wrap = True
        for i, it in enumerate(items):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.line_spacing = spacing
            p.space_after = Pt(4)
            if isinstance(it, tuple):  # (in đậm, phần còn lại)
                r = p.add_run(); r.text = it[0]; style_run(r, size, True, color)
                r = p.add_run(); r.text = it[1]; style_run(r, size, False, color)
            else:
                r = p.add_run(); r.text = it; style_run(r, size, False, color)
            square_bullet(p)
        return tb

    def text(self, s, x, y, w, h, txt, size=14, bold=False, color=BLACK, italic=False, align=PP_ALIGN.LEFT):
        tb = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = tb.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        p.alignment = align
        r = p.add_run(); r.text = txt
        style_run(r, size, bold, color, italic)
        return tb

    def banner(self, s, x, y, w, header, items, size=15, body_h=None):
        """Dải đỏ tiêu đề + khung hồng nhạt chứa ý (component của template)."""
        hb = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(0.38))
        hb.fill.solid(); hb.fill.fore_color.rgb = RED
        hb.line.fill.background(); hb.shadow.inherit = False
        tf = hb.text_frame
        tf.margin_left = Inches(0.12)
        tf.vertical_anchor = MSO_ANCHOR.MIDDLE
        p = tf.paragraphs[0]; p.alignment = PP_ALIGN.LEFT
        r = p.add_run(); r.text = header; style_run(r, size, True, RGBColor(0xFF, 0xFF, 0xFF))
        bh = body_h if body_h is not None else 0.12 + len(items) * size * 1.55 / 72
        bb = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y + 0.38), Inches(w), Inches(bh))
        bb.fill.solid(); bb.fill.fore_color.rgb = PINK
        bb.line.fill.background(); bb.shadow.inherit = False
        tf = bb.text_frame
        tf.word_wrap = True
        tf.margin_left = Inches(0.15); tf.margin_right = Inches(0.15)
        tf.vertical_anchor = MSO_ANCHOR.TOP if body_h is not None else MSO_ANCHOR.MIDDLE
        tf.margin_top = Inches(0.15)
        for i, it in enumerate(items):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.alignment = PP_ALIGN.LEFT
            p.line_spacing = 1.2
            p.space_after = Pt(6)
            r = p.add_run(); r.text = it; style_run(r, size, False, BLACK)
            square_bullet(p)
        return y + 0.38 + bh

    def numbered(self, s, y, n, txt, size=18, x=X0, w=W0):
        sq = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(0.42), Inches(0.42))
        sq.fill.solid(); sq.fill.fore_color.rgb = DARK_RED
        sq.line.fill.background(); sq.shadow.inherit = False
        p = sq.text_frame.paragraphs[0]; p.alignment = PP_ALIGN.CENTER
        r = p.add_run(); r.text = str(n); style_run(r, 16, True, RGBColor(0xFF, 0xFF, 0xFF))
        tb = s.shapes.add_textbox(Inches(x + 0.55), Inches(y - 0.02), Inches(w - 0.55), Inches(0.5))
        tb.text_frame.word_wrap = True
        tb.text_frame.vertical_anchor = MSO_ANCHOR.MIDDLE
        r = tb.text_frame.paragraphs[0].add_run(); r.text = txt; style_run(r, size, False, RED)
        return tb

    def table(self, s, x, y, w, rows, col_w, size=13, row_h=0.36):
        nr, nc = len(rows), len(rows[0])
        gf = s.shapes.add_table(nr, nc, Inches(x), Inches(y), Inches(w), Inches(row_h * nr))
        tbl = gf.table
        tblPr = tbl._tbl.tblPr
        tblPr.set("firstRow", "1"); tblPr.set("bandRow", "1")
        sid = tblPr.find(qn("a:tableStyleId"))
        if sid is None:
            sid = etree.SubElement(tblPr, qn("a:tableStyleId"))
        sid.text = TABLE_STYLE
        total = sum(col_w)
        for i, cw in enumerate(col_w):
            tbl.columns[i].width = Emu(int(Inches(w) * cw / total))
        for ri, row in enumerate(rows):
            tbl.rows[ri].height = Inches(row_h)
            for ci, val in enumerate(row):
                cell = tbl.cell(ri, ci)
                cell.margin_left = Inches(0.08); cell.margin_right = Inches(0.08)
                cell.margin_top = Inches(0.04); cell.margin_bottom = Inches(0.04)
                cell.vertical_anchor = MSO_ANCHOR.MIDDLE
                tf = cell.text_frame
                tf.word_wrap = True
                p = tf.paragraphs[0]
                r = p.add_run(); r.text = val
                style_run(r, size, ri == 0, BLACK)
        return gf

    def image(self, s, path: Path, x, y, w, h, border=False):
        """Chèn ảnh vừa khung (giữ tỷ lệ, căn giữa khung)."""
        with Image.open(path) as im:
            pw, ph = im.size
        scale = min(w / pw, h / ph)
        iw, ih = pw * scale, ph * scale
        pic = s.shapes.add_picture(str(path), Inches(x + (w - iw) / 2), Inches(y + (h - ih) / 2), Inches(iw), Inches(ih))
        if border:
            pic.line.color.rgb = RGBColor(0xBF, 0xBF, 0xBF)
            pic.line.width = Pt(0.75)
        return pic, (x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)

    def caption(self, s, x, y, w, txt):
        return self.text(s, x, y, w, 0.3, txt, size=12, italic=True, color=GREY, align=PP_ALIGN.CENTER)

    def drop_template_slides(self, keep_ids: set[int]):
        sldIdLst = self.prs.slides._sldIdLst
        for sldId in list(sldIdLst):
            slide = self.prs.slides.get(int(sldId.get("id")))
            if slide in self.tpl_slides and id(slide) not in keep_ids:
                rId = sldId.get(qn("r:id"))
                self.prs.part.drop_rel(rId)
                sldIdLst.remove(sldId)


# ---------------------------------------------------------------- nội dung
def build():
    d = Deck()
    cover, toc = d.tpl_slides[0], d.tpl_slides[1]

    # 1. Bìa (sửa trực tiếp slide bìa của template)
    for sh in cover.placeholders:
        idx = sh.placeholder_format.idx
        if idx == 1:
            set_text(sh, "Đề tài: Xây dựng nền tảng thương mại điện tử đa cửa hàng theo kiến trúc "
                         "microservice, tích hợp trợ lý AI và giám sát thông minh (AIOps)")
        elif idx == 10:
            set_text(sh, "Thời gian: Thứ Bảy, 12 Tháng Mười Hai 2026")
            sh.left, sh.top, sh.width, sh.height = Inches(0.59), Inches(6.72), Inches(8.73), Inches(0.46)
        elif idx == 11:
            paras = sh.text_frame.paragraphs
            set_para(paras[0], "Giảng viên hướng dẫn: [Học vị & Họ tên]")
            member_ps = paras[2:]
            while len(member_ps) < len(MEMBERS):
                new = copy.deepcopy(member_ps[-1]._p)
                member_ps[-1]._p.addnext(new)
                member_ps = sh.text_frame.paragraphs[2:]
            for p, (sid, name, _) in zip(member_ps, MEMBERS):
                set_para(p, f"{sid}\t{name}")

    # 2. Mục lục (6 dòng của template)
    toc_items = [
        "Bài toán, mục tiêu và phân công",
        "Phân tích yêu cầu và use case",
        "Kiến trúc và công nghệ",
        "Các cơ chế lõi: đa cửa hàng, Checkout Saga, thanh toán, trợ lý AI",
        "Giao diện và kết quả kiểm thử",
        "Kết luận và hướng phát triển",
    ]
    groups = [sh for sh in toc.shapes if sh.shape_type == 6]
    for g, txt in zip(groups, toc_items):
        box = [sh for sh in g.shapes if sh.has_text_frame and not sh.text_frame.text.strip().isdigit()][0]
        set_text(box, txt)
    for sh in toc.placeholders:
        if sh.placeholder_format.idx == 14:
            set_text(sh, DATE_TEXT)
        elif sh.placeholder_format.idx == 15:
            set_text(sh, FOOTER_TEXT)

    # 3. Bài toán
    s = d.slide("Bài toán đặt ra")
    y = 1.3
    y = d.banner(s, X0, y, W0, "Bán trên sàn thương mại điện tử tập trung",
                 ["Có sẵn khách và thanh toán, nhưng giao diện giống mọi gian hàng",
                  "Sản phẩm nằm cạnh đối thủ, khó xây thương hiệu riêng"], size=17) + 0.5
    y = d.banner(s, X0, y, W0, "Tự xây website riêng",
                 ["Chủ động giao diện và tệp khách hàng",
                  "Phải tự lo thanh toán, vận chuyển, tìm kiếm, chăm sóc khách hàng"], size=17) + 0.5
    d.banner(s, X0, y, W0, "Hướng của NexusMart",
             ["Mỗi cửa hàng có website riêng theo tên miền phụ hoặc tên miền riêng",
              "Dùng chung hạ tầng giao dịch, thanh toán, tìm kiếm, chat và trợ lý AI"], size=17)

    # 4. Mục tiêu và phạm vi
    s = d.slide("Mục tiêu và phạm vi")
    d.table(s, X0, 1.1, W0, [
        ["Tác nhân", "Chức năng chính"],
        ["Người mua", "Tìm kiếm tiếng Việt, giỏ hàng, thanh toán VietQR/ZaloPay/COD, theo dõi đơn, đổi trả, chat, trợ lý AI"],
        ["Người bán", "Sản phẩm/SKU, nhập CSV, xử lý đơn, thiết kế website (8 mẫu), tên miền riêng, voucher, Flash Sale, rút tiền"],
        ["Quản trị (6 vai trò)", "Duyệt cửa hàng, kiểm duyệt sản phẩm, khiếu nại, đối soát và chi trả, hỗ trợ CSKH, nhật ký kiểm toán"],
        ["Vận hành", "Giám sát metric/log/trace, cảnh báo SLO, AIOps phát hiện bất thường"],
    ], [2.2, 7.2], size=14, row_h=0.8)
    d.banner(s, X0, 5.35, W0, "Phạm vi kỹ thuật",
             ["13 dịch vụ backend (11 Go, 2 Rust), 10 CSDL PostgreSQL tách riêng, web Next.js 15",
              "Bản demo đang chạy tại nexusmartai.store với 14 cửa hàng mẫu"])

    # 5. Phân công
    s = d.slide("Phân công thành viên")
    d.table(s, X0, 1.2, W0,
            [["STT", "Họ và tên", "Mã SV", "Phụ trách"]] +
            [[str(i + 1), n, sid, r] for i, (sid, n, r) in enumerate(MEMBERS)],
            [0.6, 2.9, 1.6, 4.4], size=14, row_h=0.72)

    # 6. Use case tổng quát
    s = d.slide("Use case tổng quát")
    _, (ix, iy, iw, ih) = d.image(s, DIAG / "fig_2_1_uc_overview.png", X0, 1.0, W0, 5.6)
    d.caption(s, X0, iy + ih + 0.05, W0, "Tác nhân: Khách, Người mua, Người bán, 6 vai trò quản trị, hệ thống ngoài")

    # 7. Kiến trúc
    s = d.slide("Kiến trúc tổng thể")
    _, (ix, iy, iw, ih) = d.image(s, DIAG / "fig_3_1_arch_overview.png", X0, 1.0, W0, 5.0)
    d.bullets(s, X0, iy + ih + 0.15, W0, 1.0, [
        "Gateway REST/SSE/WebSocket; giữa các dịch vụ dùng gRPC, sự kiện qua NATS JetStream",
        "Mỗi dịch vụ một CSDL riêng, không truy vấn chéo",
    ], size=15)

    # 8. Công nghệ
    s = d.slide("Công nghệ sử dụng")
    d.table(s, X0, 1.1, W0, [
        ["Lớp", "Công nghệ"],
        ["Giao diện", "Next.js 15 (App Router), TypeScript, Tailwind CSS v4, shadcn/ui"],
        ["Dịch vụ", "Go (11 dịch vụ), Rust (thanh toán, AIOps), gRPC/Protobuf"],
        ["Dữ liệu", "PostgreSQL 16, pgvector, Redis, Meilisearch, SeaweedFS"],
        ["Bất đồng bộ", "NATS JetStream, Transactional Outbox, hàng đợi lỗi (DLQ)"],
        ["Trợ lý AI", "RAG theo từng cửa hàng, 6 công cụ chạy bằng JWT người dùng, 4 lớp guardrail"],
        ["Triển khai, vận hành", "Docker Compose, Kubernetes/Helm, Prometheus, Loki, Tempo, Grafana, k6"],
    ], [2.4, 7.0], size=14, row_h=0.72)

    # 9. Đa cửa hàng
    s = d.slide("Mỗi cửa hàng một website riêng")
    _, (ix, iy, iw, ih) = d.image(s, DIAG / "fig_3_5_multitenant_host.png", X0, 1.0, W0, 3.6)
    d.bullets(s, X0, iy + ih + 0.25, W0, 2.2, [
        ("Tên miền: ", "bach-dang.nexusmartai.store hoặc tên miền riêng đã xác minh DNS"),
        ("Phân giải Host: ", "middleware Next.js tìm shop_id; mọi truy vấn lọc theo cửa hàng"),
        ("Phiên đăng nhập: ", "cookie HttpOnly gắn với từng host, không dùng chung"),
        ("Giao diện: ", "chọn 1 trong 8 mẫu JSON v2, có kiểm tra XSS/SSRF trước khi xuất bản"),
    ], size=15)

    # 10. Checkout Saga + Flash Sale
    s = d.slide("Đặt hàng: Checkout Saga và Flash Sale")
    _, (ix, iy, iw, ih) = d.image(s, DIAG / "fig_2_9_seq_checkout_saga.png", X0, 1.0, W0, 3.9)
    d.bullets(s, X0, iy + ih + 0.2, W0, 2.0, [
        ("Không tạo đơn trùng: ", "khoá Idempotency-Key cho mỗi lần bấm Đặt hàng"),
        ("Không bán vượt: ", "giữ tồn bằng optimistic locking, suất Flash Sale trừ bằng Lua nguyên tử trên Redis"),
        ("Lỗi giữa chừng: ", "bộ điều phối trả lại tồn kho, suất và voucher đã giữ"),
    ], size=15)

    # 11. Thanh toán
    s = d.slide("Thanh toán và sổ cái ghi kép")
    _, (ix, iy, iw, ih) = d.image(s, DIAG / "fig_2_10_seq_webhook_ledger.png", X0, 1.0, W0, 3.7)
    d.bullets(s, X0, iy + ih + 0.2, W0, 2.0, [
        ("Webhook an toàn: ", "chữ ký HMAC-SHA256, chống phát lại 300 giây, idempotent theo mã giao dịch"),
        ("Sổ cái kép: ", "tiền là số nguyên VND, mọi bút toán Nợ = Có; giữ tiền 72 giờ trước khi chi trả"),
        ("Dịch vụ viết bằng Rust, ", "tự đối soát và đưa giao dịch lệch vào hàng đợi cho kế toán"),
    ], size=15)

    # 12. Trợ lý AI
    s = d.slide("Trợ lý AI cho từng cửa hàng")
    d.image(s, SHOTS / "s_ai.jpg", 4.6, 1.15, 5.12, 3.4, border=True)
    d.bullets(s, X0, 1.1, 4.15, 3.6, [
        "Trả lời dựa trên sản phẩm và chính sách của đúng cửa hàng (RAG lọc theo shop_id)",
        "Gọi 6 công cụ: tìm sản phẩm, tra đơn, thêm giỏ, chuyển nhân viên...",
        "Công cụ chạy bằng JWT của người dùng, trợ lý không có quyền riêng",
    ], size=15)
    d.banner(s, X0, 4.95, W0, "Kết quả bộ thử (LLM chạy chế độ mock)",
             ["100/100 câu hỏi đạt: không bịa sản phẩm, không lộ dữ liệu cửa hàng khác",
              "36/36 ca prompt injection bị chặn; email, JWT được che trước khi ghi log"])

    # 13–15. Giao diện
    def two_shots(title, a, b, ca, cb, notes):
        s = d.slide(title)
        gap = 0.3
        w = (W0 - gap) / 2
        h = w * 900 / 1440 + 0.05
        bottom = 0
        for i, (img, cap) in enumerate(((a, ca), (b, cb))):
            x = X0 + i * (w + gap)
            _, (ix, iy, iw, ih) = d.image(s, SHOTS / img, x, 1.15, w, h, border=True)
            d.caption(s, x, iy + ih + 0.05, w, cap)
            bottom = max(bottom, iy + ih + 0.4)
        d.bullets(s, X0, bottom + 0.3, W0, Y_END - bottom - 0.4, notes, size=15)

    two_shots("Giao diện: storefront theo mẫu riêng", "s_home.jpg", "s_home_dark.jpg",
              "Mẫu nền sáng – bach-dang", "Mẫu nền tối – ha-noi", [
                  "Mỗi cửa hàng chạy trên tên miền riêng, có logo, màu, phông chữ và bố cục riêng",
                  "Cùng một mã nguồn storefront, giao diện sinh từ cấu hình JSON v2 của cửa hàng",
                  "Nút Hỗ trợ mở trợ lý AI hoặc chat trực tiếp với cửa hàng",
              ])
    two_shots("Giao diện: luồng mua hàng", "s_pdp.jpg", "b_checkout.jpg",
              "Chi tiết sản phẩm, chọn biến thể SKU", "Thanh toán", [
                  "Chọn màu và kích cỡ theo tồn kho từng SKU, áp mã giảm giá của cửa hàng",
                  "Địa chỉ theo danh mục 34 tỉnh/thành, phí vận chuyển tính theo cân nặng",
                  "Thanh toán VietQR, ví ZaloPay hoặc COD; trạng thái VietQR cập nhật qua SSE",
              ])
    two_shots("Giao diện: trang quản trị", "a_overview.jpg", "a_moderation.jpg",
              "Tổng quan vận hành nền tảng", "Kiểm duyệt sản phẩm", [
                  "Menu và nút thao tác hiện theo 6 vai trò nội bộ (56 quyền)",
                  "Duyệt cửa hàng, kiểm duyệt sản phẩm, xử lý khiếu nại, đối soát và chi trả",
                  "Mọi thao tác quản trị được ghi vào nhật ký kiểm toán",
              ])

    # 16. Kiểm thử
    s = d.slide("Kiểm thử và kết quả đo")
    d.table(s, X0, 1.1, W0, [
        ["Hạng mục", "Chỉ tiêu", "Kết quả"],
        ["E2E backend / E2E web / unit web", "chạy xanh", "119/120 (1 bỏ qua) · 94/94 · 1158/1158"],
        ["Tìm kiếm 20.000 sản phẩm", "p95 < 200 ms", "p95 = 42,97 ms"],
        ["Flash Sale: 1.000 yêu cầu, 100 suất", "không bán vượt", "bán đúng 100/100"],
        ["Chat: 1.000 kết nối WebSocket", "0 lỗi", "1.000/1.000, 0 rớt"],
        ["Checkout 200 VU (rate limit mặc định)", "p95 < 1.000 ms", "p95 = 204,95 ms, 0 lỗi 5xx"],
        ["Prompt injection", "chặn toàn bộ", "36/36"],
        ["Độ bao phủ 4 dịch vụ giao dịch", "≥ 60%", "62,9% – 85,25%"],
    ], [3.8, 2.2, 3.4], size=14, row_h=0.62)
    d.caption(s, X0, 6.2, W0, "Số đo hiệu năng ngày 21/11/2026; bộ kiểm thử chạy lại ngày 11/12/2026")

    # 17. Kết quả và hạn chế
    s = d.slide("Kết quả đạt được và hạn chế")
    half = (W0 - 0.3) / 2
    d.banner(s, X0, 1.1, half, "Đã đạt được", [
        "13 dịch vụ chạy đầu-cuối, dữ liệu tách theo cửa hàng",
        "14 cửa hàng mẫu, mỗi cửa hàng một website",
        "Saga có bù trừ, sổ cái kép, Outbox/DLQ",
        "Trợ lý AI có guardrail; giám sát và AIOps",
        "Bản demo chạy tại nexusmartai.store",
    ], size=14, body_h=3.3)
    d.banner(s, X0 + half + 0.3, 1.1, half, "Còn hạn chế", [
        "LLM, cổng thanh toán, hãng vận chuyển mặc định chạy mock",
        "Checkout 200 VU khi tắt rate limit trên 1 bản sao chưa đạt",
        "Chưa chạy trên cụm Kubernetes đám mây",
        "Chưa diễn tập khôi phục theo thời điểm (PITR)",
    ], size=14, body_h=3.3)

    # 18. Hướng phát triển
    s = d.slide("Hướng phát triển")
    rows = [
        ("Nối dịch vụ thật", "LLM, sandbox ZaloPay/payOS, GHN/GHTK; chạy lại 100 ca đánh giá trợ lý AI"),
        ("Triển khai cụm Kubernetes đám mây", "Ingress, cert-manager cấp TLS cho tên miền riêng, HPA, diễn tập PITR"),
        ("Mở rộng tính năng", "Gợi ý sản phẩm cá nhân hoá theo cửa hàng, AIOps tự rollback bản canary, ứng dụng di động cho người bán"),
    ]
    y = 1.3
    for i, (h, t) in enumerate(rows, 1):
        d.numbered(s, y, i, h)
        d.text(s, X0 + 0.55, y + 0.5, W0 - 0.55, 0.9, t, size=15)
        y += 1.75

    # 19. Cảm ơn
    s = d.prs.slides.add_slide(d.layout["Cover"])
    for sh in s.placeholders:
        idx = sh.placeholder_format.idx
        if idx == 0:
            set_text(sh, "Em xin cảm ơn thầy/cô!")
        elif idx == 1:
            set_text(sh, "Nhóm sinh viên rất mong nhận được góp ý của thầy/cô để hoàn thiện đồ án.")
        elif idx in (10, 11):
            sh._element.getparent().remove(sh._element)

    d.drop_template_slides(keep_ids={id(cover), id(toc)})
    d.prs.save(OUT)
    print("saved", OUT, len(d.prs.slides), "slides")


if __name__ == "__main__":
    build()
