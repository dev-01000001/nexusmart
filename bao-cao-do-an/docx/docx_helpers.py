"""
Bộ tiện ích tạo tài liệu Word (.docx) chuẩn học thuật PTIT cho Báo cáo ĐATN NexusMart.

Thiết kế để tài liệu xuất ra:
- Dùng 100% Native Word Styles (Heading 1/2/3, Normal, FigureCaption, TableCaption) để dễ chỉnh sửa trực tiếp.
- Tự động sinh Mục lục (TOC), Danh mục hình ảnh (LOF), Danh mục bảng biểu (LOT) bằng trường động Word (Ctrl+A, F9).
- Bảng biểu chuẩn Visual Paradigm / Demo quyển đồ án (lặp dòng tiêu đề w:tblHeader, chống cắt dòng w:cantSplit).
- Phân trang chuẩn học thuật: Bìa (không đánh số, khung viền đôi) -> Phần đầu (số La Mã i, ii...) -> Thân báo cáo (số Ả Rập 1, 2...).
"""

from __future__ import annotations

from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image
from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import (
    WD_ALIGN_PARAGRAPH,
    WD_LINE_SPACING,
    WD_TAB_ALIGNMENT,
    WD_TAB_LEADER,
)
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Emu, Pt, RGBColor

from config import (
    DIAGRAMS_PNG_DIR,
    FONT_MAIN,
    FONT_MONO,
    SHORT_GROUP_FOOTER,
    WORD_CALLOUT_BORDER,
    WORD_CALLOUT_FILL,
    WORD_PLACEHOLDER_BORDER,
    WORD_PLACEHOLDER_FILL,
    WORD_TBL_ALT_FILL,
    WORD_TBL_HEADER_FILL,
)

# Chiều rộng vùng in chuẩn A4 PTIT: 21.0 - 3.0 (trái) - 2.0 (phải) = 16.0 cm
PRINT_WIDTH_CM = 16.0
INK_RGB = RGBColor(0x00, 0x00, 0x00)
MUTED_RGB = RGBColor(0x00, 0x00, 0x00)
ACCENT_RGB = RGBColor(0x00, 0x00, 0x00)
BORDER_HEX = "000000"


# ---------------------------------------------------------------------------
# Low-level OOXML helpers
# ---------------------------------------------------------------------------
def _set_run_font(
    run,
    font_name: str = FONT_MAIN,
    size_pt: float | None = None,
    bold: bool | None = None,
    italic: bool | None = None,
    color: RGBColor | None = None,
) -> None:
    run.font.name = font_name
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), font_name)
    rFonts.set(qn("w:hAnsi"), font_name)
    rFonts.set(qn("w:cs"), font_name)
    rFonts.set(qn("w:eastAsia"), font_name)
    if size_pt is not None:
        run.font.size = Pt(size_pt)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic
    if color is not None:
        run.font.color.rgb = color


def _set_style_font(
    style,
    font_name: str = FONT_MAIN,
    size_pt: float = 13.0,
    bold: bool = False,
    italic: bool = False,
    color: RGBColor | None = None,
) -> None:
    style.font.name = font_name
    style.font.size = Pt(size_pt)
    style.font.bold = bold
    style.font.italic = italic
    if color is not None:
        style.font.color.rgb = color
    rPr = style.element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rFonts.set(qn(attr), font_name)


def _set_cell_shading(cell, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:shd")):
        tcPr.remove(old)
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="{fill_hex}"/>')
    tcPr.append(shd)


def _set_cell_margins(cell, top: int = 65, bottom: int = 65, left: int = 105, right: int = 105) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:tcMar")):
        tcPr.remove(old)
    tcMar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        tcMar.append(el)
    tcPr.append(tcMar)


def _set_cell_width(cell, width_cm: float) -> None:
    dxa = int(round(width_cm * 566.929))
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:tcW")):
        tcPr.remove(old)
    tcW = OxmlElement("w:tcW")
    tcW.set(qn("w:w"), str(dxa))
    tcW.set(qn("w:type"), "dxa")
    tcPr.append(tcW)


def _set_cell_borders(cell, color: str = BORDER_HEX, sz: str = "6", val: str = "single") -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:tcBorders")):
        tcPr.remove(old)
    borders = parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        f'  <w:top w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:left w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:bottom w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:right w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f"</w:tcBorders>"
    )
    after_tags = {
        qn("w:shd"),
        qn("w:noWrap"),
        qn("w:tcMar"),
        qn("w:textDirection"),
        qn("w:tcFitText"),
        qn("w:vAlign"),
        qn("w:hideMark"),
    }
    insert_idx = len(tcPr)
    for idx, child in enumerate(tcPr):
        if child.tag in after_tags:
            insert_idx = idx
            break
    tcPr.insert(insert_idx, borders)


def _set_table_borders(table, color: str = BORDER_HEX, sz: str = "6", val: str = "single") -> None:
    tblPr = table._tbl.tblPr
    for old in tblPr.findall(qn("w:tblBorders")):
        tblPr.remove(old)
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'  <w:top w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:left w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:bottom w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:right w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:insideH w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'  <w:insideV w:val="{val}" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f"</w:tblBorders>"
    )
    tblPr.append(borders)


def _set_table_width(table, width_cm: float = PRINT_WIDTH_CM) -> None:
    dxa = int(round(width_cm * 566.929))
    tblPr = table._tbl.tblPr
    for old in tblPr.findall(qn("w:tblW")):
        tblPr.remove(old)
    tblW = OxmlElement("w:tblW")
    tblW.set(qn("w:w"), str(dxa))
    tblW.set(qn("w:type"), "dxa")
    tblPr.append(tblW)
    for old in tblPr.findall(qn("w:tblLayout")):
        tblPr.remove(old)
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    tblPr.append(layout)


def _set_row_cant_split(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:cantSplit")) is None:
        trPr.append(OxmlElement("w:cantSplit"))


def _set_row_header(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:tblHeader")) is None:
        trPr.append(OxmlElement("w:tblHeader"))


def _keep_row_with_next(row) -> None:
    """Gắn keep_with_next cho mọi đoạn trong hàng để Word không tách hàng này khỏi hàng sau."""
    for cell in row.cells:
        for para in cell.paragraphs:
            para.paragraph_format.keep_with_next = True


# Bảng có tối đa ngần này hàng dữ liệu được giữ trọn trên một trang (nếu vừa).
KEEP_TABLE_TOGETHER_MAX_ROWS = 8


def _add_table_spacer(doc: Document, after_pt: float):
    """Đoạn đệm sau bảng cao 1pt: không bị đẩy sang trang mới khi bảng lấp kín trang (gây trang trắng)."""
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(after_pt)
    sp.paragraph_format.first_line_indent = Cm(0)
    sp.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    sp.paragraph_format.line_spacing = Pt(1)
    return sp


def _set_paragraph_border(paragraph, side: str = "bottom", color: str = "000000", sz: str = "4") -> None:
    pPr = paragraph._p.get_or_add_pPr()
    pBdr = pPr.find(qn("w:pBdr"))
    if pBdr is None:
        pBdr = OxmlElement("w:pBdr")
        pPr.append(pBdr)
    b = OxmlElement(f"w:{side}")
    b.set(qn("w:val"), "single")
    b.set(qn("w:sz"), sz)
    b.set(qn("w:space"), "4")
    b.set(qn("w:color"), color)
    pBdr.append(b)


def _add_field(paragraph, instr_text: str, placeholder_text: str = "", size_pt: float = 12.0, italic: bool = False) -> None:
    """Chèn trường động Word (PAGE, TOC, ...) kèm văn bản hiển thị trước khi F9."""
    run_begin = paragraph.add_run()
    _set_run_font(run_begin, size_pt=size_pt)
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    fld_begin.set(qn("w:dirty"), "true")
    run_begin._r.append(fld_begin)

    run_instr = paragraph.add_run()
    _set_run_font(run_instr, size_pt=size_pt)
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = f" {instr_text} "
    run_instr._r.append(instr)

    run_sep = paragraph.add_run()
    _set_run_font(run_sep, size_pt=size_pt)
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    run_sep._r.append(fld_sep)

    if placeholder_text:
        run_ph = paragraph.add_run(placeholder_text)
        _set_run_font(run_ph, size_pt=size_pt, italic=italic, color=MUTED_RGB if italic else None)

    run_end = paragraph.add_run()
    _set_run_font(run_end, size_pt=size_pt)
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run_end._r.append(fld_end)


def _configure_page_setup(section) -> None:
    """Chuẩn A4 PTIT: 21.0 x 29.7 cm; lề Trái 3.0, Phải 2.0, Trên 2.0, Dưới 2.0 cm."""
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.left_margin = Cm(3.0)
    section.right_margin = Cm(2.0)
    section.top_margin = Cm(2.0)
    section.bottom_margin = Cm(2.0)
    section.header_distance = Cm(1.1)
    section.footer_distance = Cm(1.1)


def _set_page_numbering(section, fmt: str = "decimal", start: int | None = None) -> None:
    sectPr = section._sectPr
    for old in sectPr.findall(qn("w:pgNumType")):
        sectPr.remove(old)
    pgNumType = OxmlElement("w:pgNumType")
    pgNumType.set(qn("w:fmt"), fmt)
    if start is not None:
        pgNumType.set(qn("w:start"), str(start))
    sectPr.append(pgNumType)


def _configure_cover_page_setup(section) -> None:
    """Trang bìa A4 với lề cân đối bên trong khung hoa văn PTIT (tối thiểu 2.0 cm)."""
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.left_margin = Cm(2.5)
    section.right_margin = Cm(2.5)
    section.top_margin = Cm(2.1)
    section.bottom_margin = Cm(2.0)
    section.header_distance = Cm(1.1)
    section.footer_distance = Cm(1.1)


def add_page_background_image(
    paragraph,
    image_path: Path,
    width_emu: int,
    height_emu: int,
    name: str = "CoverFrame",
) -> None:
    """Chèn ảnh khung nền dạng anchor behindDoc=1 căn giữa cả hai chiều theo trang A4."""
    if not image_path.exists():
        raise FileNotFoundError(f"Thiếu file ảnh khung bìa: {image_path}")

    run = paragraph.add_run()
    run.add_picture(str(image_path), width=Emu(width_emu), height=Emu(height_emu))
    drawing = run._r.find(qn("w:drawing"))
    inline = drawing.find(qn("wp:inline"))

    extent = inline.find(qn("wp:extent"))
    doc_pr = inline.find(qn("wp:docPr"))
    if doc_pr is not None:
        doc_pr.set("name", name)
    c_nv_gf = inline.find(qn("wp:cNvGraphicFramePr"))
    graphic = inline.find(qn("a:graphic"))

    anchor = parse_xml(
        f'<wp:anchor {nsdecls("wp", "a", "pic", "r")} '
        f'distT="0" distB="0" distL="0" distR="0" simplePos="0" '
        f'relativeHeight="251658240" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1">'
        f'  <wp:simplePos x="0" y="0"/>'
        f'  <wp:positionH relativeFrom="page"><wp:align>center</wp:align></wp:positionH>'
        f'  <wp:positionV relativeFrom="page"><wp:align>center</wp:align></wp:positionV>'
        f"</wp:anchor>"
    )
    anchor.append(extent)
    anchor.append(
        parse_xml(f'<wp:effectExtent {nsdecls("wp")} l="0" t="0" r="0" b="0"/>')
    )
    anchor.append(parse_xml(f'<wp:wrapNone {nsdecls("wp")}/>'))
    if doc_pr is not None:
        anchor.append(doc_pr)
    if c_nv_gf is not None:
        anchor.append(c_nv_gf)
    anchor.append(graphic)

    drawing.remove(inline)
    drawing.append(anchor)


def remove_page_border(section) -> None:
    sectPr = section._sectPr
    for old in sectPr.findall(qn("w:pgBorders")):
        sectPr.remove(old)


def enable_auto_update_fields(doc: Document) -> None:
    """Bật w:updateFields trong settings.xml để Word nhắc tự động cập nhật Mục lục khi mở."""
    settings = doc.settings.element
    if settings.find(qn("w:updateFields")) is None:
        upd = OxmlElement("w:updateFields")
        upd.set(qn("w:val"), "true")
        settings.append(upd)


# ---------------------------------------------------------------------------
# Document initialization & Styles
# ---------------------------------------------------------------------------
def create_ptit_document(prompt_update_fields: bool = False) -> Document:
    """Khởi tạo Document chuẩn PTIT với bộ Native Styles đồng nhất."""
    doc = Document()
    if prompt_update_fields:
        enable_auto_update_fields(doc)

    # Section 0: Bìa chính & Bìa phụ (dùng khung ảnh hoa văn anchor behindDoc, không pgBorders)
    sec0 = doc.sections[0]
    _configure_cover_page_setup(sec0)
    sec0.header.is_linked_to_previous = False
    sec0.footer.is_linked_to_previous = False
    remove_page_border(sec0)

    # Normal style: Times New Roman 13pt, giãn dòng 1.35, căn đều
    normal = doc.styles["Normal"]
    _set_style_font(normal, FONT_MAIN, 13.0, bold=False, italic=False, color=RGBColor(0x00, 0x00, 0x00))
    normal.paragraph_format.line_spacing = 1.35
    normal.paragraph_format.space_before = Pt(0)
    normal.paragraph_format.space_after = Pt(5)
    normal.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

    # Heading 1: Chương (15pt Bold UPPERCASE)
    h1 = doc.styles["Heading 1"]
    _set_style_font(h1, FONT_MAIN, 15.0, bold=True, color=INK_RGB)
    h1.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
    h1.paragraph_format.space_before = Pt(6)
    h1.paragraph_format.space_after = Pt(12)
    h1.paragraph_format.line_spacing = 1.25
    h1.paragraph_format.keep_with_next = True
    h1.paragraph_format.first_line_indent = Cm(0)

    # Heading 2: Mục cấp 2 (13.5pt Bold)
    h2 = doc.styles["Heading 2"]
    _set_style_font(h2, FONT_MAIN, 13.5, bold=True, color=INK_RGB)
    h2.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
    h2.paragraph_format.space_before = Pt(12)
    h2.paragraph_format.space_after = Pt(5)
    h2.paragraph_format.line_spacing = 1.25
    h2.paragraph_format.keep_with_next = True
    h2.paragraph_format.first_line_indent = Cm(0)

    # Heading 3: Mục cấp 3 (13pt Bold Italic)
    h3 = doc.styles["Heading 3"]
    _set_style_font(h3, FONT_MAIN, 13.0, bold=True, italic=True, color=INK_RGB)
    h3.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT
    h3.paragraph_format.space_before = Pt(8)
    h3.paragraph_format.space_after = Pt(4)
    h3.paragraph_format.line_spacing = 1.25
    h3.paragraph_format.keep_with_next = True
    h3.paragraph_format.first_line_indent = Cm(0)

    # Custom native caption styles cho Danh mục hình ảnh & Danh mục bảng biểu tự động
    from docx.enum.style import WD_STYLE_TYPE

    for style_name in ("FigureCaption", "TableCaption"):
        if style_name not in doc.styles:
            st = doc.styles.add_style(style_name, WD_STYLE_TYPE.PARAGRAPH)
            _set_style_font(st, FONT_MAIN, 11.5, bold=False, italic=True, color=INK_RGB)
            st.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
            st.paragraph_format.space_before = Pt(3)
            st.paragraph_format.space_after = Pt(10)
            st.paragraph_format.line_spacing = 1.2
            st.paragraph_format.first_line_indent = Cm(0)

    return doc


# ---------------------------------------------------------------------------
# Section transitions & Headers / Footers
# ---------------------------------------------------------------------------
def _configure_running_header_footer(section, right_header_text: str, left_footer_text: str = SHORT_GROUP_FOOTER) -> None:
    """Dùng bảng 1×2 (hoặc 1×1 khi bỏ chữ bên phải) không viền ngoài để căn trái/phải tuyệt đối, tránh đè tab stop mặc định của Word."""
    section.header.is_linked_to_previous = False
    section.footer.is_linked_to_previous = False

    def _build_hf_bar(container, left_text: str, right_text: str | None, border_side: str, is_page_num: bool = False) -> None:
        # Xóa đoạn rỗng mặc định thừa để không tăng chiều cao header/footer
        for p in list(container.paragraphs):
            p.text = ""
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
        has_right = is_page_num or bool((right_text or "").strip())
        tbl = container.add_table(rows=1, cols=2 if has_right else 1, width=Cm(PRINT_WIDTH_CM))
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        _set_table_width(tbl, PRINT_WIDTH_CM)
        _set_row_cant_split(tbl.rows[0])

        # Chỉ kẻ 1 đường mảnh dưới (Header) hoặc trên (Footer)
        tblPr = tbl._tbl.tblPr
        for old in tblPr.findall(qn("w:tblBorders")):
            tblPr.remove(old)
        b_top = 'w:val="single" w:sz="4" w:space="0" w:color="000000"' if border_side == "top" else 'w:val="none" w:sz="0" w:space="0" w:color="auto"'
        b_bot = 'w:val="single" w:sz="4" w:space="0" w:color="000000"' if border_side == "bottom" else 'w:val="none" w:sz="0" w:space="0" w:color="auto"'
        tblPr.append(
            parse_xml(
                f'<w:tblBorders {nsdecls("w")}>'
                f'  <w:top {b_top}/>'
                f'  <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
                f'  <w:bottom {b_bot}/>'
                f'  <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
                f'  <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
                f'  <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
                f"</w:tblBorders>"
            )
        )

        pad_top = 45 if border_side == "top" else 0
        pad_bot = 45 if border_side == "bottom" else 0

        c0 = tbl.rows[0].cells[0]
        if has_right:
            c1 = tbl.rows[0].cells[1]
            left_w = 12.2 if is_page_num else 8.8
            right_w = round(PRINT_WIDTH_CM - left_w, 2)
            _set_cell_width(c0, left_w)
            _set_cell_width(c1, right_w)
            _set_cell_margins(c0, top=pad_top, bottom=pad_bot, left=0, right=40)
            _set_cell_margins(c1, top=pad_top, bottom=pad_bot, left=40, right=0)
        else:
            _set_cell_width(c0, PRINT_WIDTH_CM)
            _set_cell_margins(c0, top=pad_top, bottom=pad_bot, left=0, right=0)

        p0 = c0.paragraphs[0]
        p0.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p0.paragraph_format.space_before = Pt(0)
        p0.paragraph_format.space_after = Pt(0)
        p0.paragraph_format.first_line_indent = Cm(0)
        r0 = p0.add_run(left_text)
        _set_run_font(r0, FONT_MAIN, size_pt=10.5, italic=True, color=MUTED_RGB)

        if has_right:
            p1 = c1.paragraphs[0]
            p1.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            p1.paragraph_format.space_before = Pt(0)
            p1.paragraph_format.space_after = Pt(0)
            p1.paragraph_format.first_line_indent = Cm(0)
            if is_page_num:
                _add_field(p1, "PAGE", placeholder_text="1", size_pt=10.5)
            else:
                r1 = p1.add_run(right_text or "")
                _set_run_font(r1, FONT_MAIN, size_pt=10.5, italic=True, color=MUTED_RGB)

        # Xóa paragraph rỗng ban đầu đứng trước bảng trong header/footer
        first_p = container.paragraphs[0]._element
        if first_p.getparent() is not None and len(container.paragraphs) >= 1:
            first_p.getparent().remove(first_p)

    _build_hf_bar(section.header, "Nền tảng TMĐT đa cửa hàng, Trợ lý AI và AIOps", right_header_text, border_side="bottom", is_page_num=False)
    _build_hf_bar(section.footer, left_footer_text, None, border_side="top", is_page_num=True)


def start_front_matter_section(doc: Document):
    """Bắt đầu Section Phần đầu quyển: gỡ khung bìa, đánh số trang La Mã (i, ii, iii...)."""
    sec = doc.add_section(WD_SECTION.NEW_PAGE)
    _configure_page_setup(sec)
    remove_page_border(sec)
    _set_page_numbering(sec, fmt="lowerRoman", start=1)
    _configure_running_header_footer(sec, right_header_text="Phần mở đầu")
    return sec


def start_body_section(doc: Document):
    """Bắt đầu Section Thân báo cáo (Chương I–V + Kết luận + TLTK + Phụ lục): đánh số Ả Rập từ 1."""
    sec = doc.add_section(WD_SECTION.NEW_PAGE)
    _configure_page_setup(sec)
    remove_page_border(sec)
    _set_page_numbering(sec, fmt="decimal", start=1)
    _configure_running_header_footer(sec, right_header_text="")
    return sec


# ---------------------------------------------------------------------------
# Headings, Body Paragraphs, Bullets, Callouts, Code Blocks
# ---------------------------------------------------------------------------
def add_chapter_heading(doc: Document, title: str, page_break: bool = True):
    """Tiêu đề Chương (Heading 1) chuẩn PTIT, dùng page_break_before để không bao giờ sinh trang trắng."""
    p = doc.add_paragraph(style="Heading 1")
    if page_break:
        p.paragraph_format.page_break_before = True
    r = p.add_run(title.upper())
    _set_run_font(r, FONT_MAIN, size_pt=15.0, bold=True, color=INK_RGB)
    _set_paragraph_border(p, side="bottom", color="000000", sz="6")
    return p


def add_front_heading(doc: Document, title: str, page_break: bool = True, in_toc: bool = False):
    """Tiêu đề trang phần đầu / phần cuối, dùng page_break_before để tránh trang trắng thừa."""
    if in_toc:
        p = doc.add_paragraph(style="Heading 1")
    else:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(4)
        p.paragraph_format.space_after = Pt(10)
        p.paragraph_format.keep_with_next = True
        p.paragraph_format.first_line_indent = Cm(0)
    if page_break:
        p.paragraph_format.page_break_before = True
    r = p.add_run(title.upper())
    _set_run_font(r, FONT_MAIN, size_pt=14.5, bold=True, color=INK_RGB)
    return p


def add_h2(doc: Document, title: str):
    p = doc.add_paragraph(style="Heading 2")
    r = p.add_run(title)
    _set_run_font(r, FONT_MAIN, size_pt=13.5, bold=True, color=INK_RGB)
    return p


def add_h3(doc: Document, title: str):
    p = doc.add_paragraph(style="Heading 3")
    r = p.add_run(title)
    _set_run_font(r, FONT_MAIN, size_pt=13.0, bold=True, italic=True, color=INK_RGB)
    return p


def add_para(
    doc: Document,
    text: str,
    indent: bool = True,
    bold_prefix: str | None = None,
    space_after: float = 5.0,
    italic: bool = False,
):
    """Đoạn văn chính chuẩn PTIT (13pt, căn đều, thụt đầu dòng 1.0 cm)."""
    p = doc.add_paragraph(style="Normal")
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.first_line_indent = Cm(1.0) if indent else Cm(0)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.35
    if bold_prefix:
        rp = p.add_run(bold_prefix)
        _set_run_font(rp, FONT_MAIN, size_pt=13.0, bold=True, italic=italic)
    r = p.add_run(text)
    _set_run_font(r, FONT_MAIN, size_pt=13.0, bold=False, italic=italic)
    return p


def add_bullet(doc: Document, text: str, bold_prefix: str | None = None, level: int = 0):
    """Gạch đầu dòng chuẩn học thuật, căn đều, thụt lề sạch đẹp."""
    p = doc.add_paragraph(style="Normal")
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    left_cm = 1.0 + level * 0.65
    p.paragraph_format.left_indent = Cm(left_cm)
    p.paragraph_format.first_line_indent = Cm(-0.45)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(3.5)
    p.paragraph_format.line_spacing = 1.32

    marker = "•  " if level == 0 else "–  "
    rm = p.add_run(marker)
    _set_run_font(rm, FONT_MAIN, size_pt=13.0, bold=(level == 0))
    if bold_prefix:
        rp = p.add_run(bold_prefix)
        _set_run_font(rp, FONT_MAIN, size_pt=13.0, bold=True)
    rt = p.add_run(text)
    _set_run_font(rt, FONT_MAIN, size_pt=13.0)
    return p


def add_numbered_item(doc: Document, index_label: str, text: str, bold_prefix: str | None = None):
    p = doc.add_paragraph(style="Normal")
    p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p.paragraph_format.left_indent = Cm(1.1)
    p.paragraph_format.first_line_indent = Cm(-0.6)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.32

    ri = p.add_run(f"{index_label} ")
    _set_run_font(ri, FONT_MAIN, size_pt=13.0, bold=True)
    if bold_prefix:
        rp = p.add_run(bold_prefix)
        _set_run_font(rp, FONT_MAIN, size_pt=13.0, bold=True)
    rt = p.add_run(text)
    _set_run_font(rt, FONT_MAIN, size_pt=13.0)
    return p


def add_dot_fill_line(
    doc: Document,
    prefix: str = "",
    prefix_size_pt: float = 12.5,
    prefix_bold: bool = False,
    dot_size_pt: float = 12.0,
    space_before_pt: float = 0.0,
    space_after_pt: float = 5.0,
    width_cm: float = PRINT_WIDTH_CM,
):
    """Thêm đoạn có tab stop căn phải ở lề phải vùng chữ với tab leader chấm (w:leader='dot')."""
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.space_before = Pt(space_before_pt)
    p.paragraph_format.space_after = Pt(space_after_pt)
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.tab_stops.add_tab_stop(
        Cm(width_cm), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS
    )
    if prefix:
        rp = p.add_run(prefix)
        _set_run_font(rp, FONT_MAIN, size_pt=prefix_size_pt, bold=prefix_bold, color=INK_RGB)
    else:
        # Đặt cỡ chữ cho dấu kết thúc đoạn (pPr/rPr) để Word tính chiều cao dòng đúng theo dot_size_pt,
        # không kéo cao theo cỡ 13pt của style Normal khi đoạn chỉ có ký tự tab.
        pPr = p._p.get_or_add_pPr()
        p_rPr = pPr.find(qn("w:rPr"))
        if p_rPr is None:
            p_rPr = OxmlElement("w:rPr")
            pPr.append(p_rPr)
        half_pt = str(int(round(dot_size_pt * 2)))
        for tag in ("w:sz", "w:szCs"):
            el = p_rPr.find(qn(tag))
            if el is None:
                el = OxmlElement(tag)
                p_rPr.append(el)
            el.set(qn("w:val"), half_pt)
    rt = p.add_run("\t")
    _set_run_font(rt, FONT_MAIN, size_pt=dot_size_pt, bold=False, color=MUTED_RGB)
    return p


def add_callout(doc: Document, title: str, paragraphs: Sequence[str]):
    """Hộp nhấn mạnh kỹ thuật / ghi chú minh chứng (1 ô, viền trái nổi bật)."""
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, PRINT_WIDTH_CM)
    cell = tbl.cell(0, 0)
    _set_cell_width(cell, PRINT_WIDTH_CM)
    _set_cell_shading(cell, WORD_CALLOUT_FILL)
    _set_cell_margins(cell, top=110, bottom=110, left=160, right=140)
    _set_row_cant_split(tbl.rows[0])

    # Viền mảnh xung quanh + viền trái dày màu xanh
    tblPr = tbl._tbl.tblPr
    for old in tblPr.findall(qn("w:tblBorders")):
        tblPr.remove(old)
    tblPr.append(
        parse_xml(
            f'<w:tblBorders {nsdecls("w")}>'
            f'  <w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            f'  <w:left w:val="single" w:sz="24" w:space="0" w:color="{WORD_CALLOUT_BORDER}"/>'
            f'  <w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            f'  <w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
            f"</w:tblBorders>"
        )
    )

    p0 = cell.paragraphs[0]
    p0.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p0.paragraph_format.space_before = Pt(0)
    p0.paragraph_format.space_after = Pt(4)
    p0.paragraph_format.first_line_indent = Cm(0)
    r0 = p0.add_run(title)
    _set_run_font(r0, FONT_MAIN, size_pt=12.0, bold=True, color=INK_RGB)

    for idx, text in enumerate(paragraphs):
        p = cell.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0 if idx == len(paragraphs) - 1 else 3)
        p.paragraph_format.line_spacing = 1.25
        p.paragraph_format.first_line_indent = Cm(0)
        r = p.add_run(text)
        _set_run_font(r, FONT_MAIN, size_pt=11.5, color=INK_RGB)

    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


def add_code_block(doc: Document, code: str, caption: str | None = None):
    """Khung hiển thị cấu trúc JSON / SQL / lệnh CLI / Lua script bằng font Consolas."""
    if caption:
        pc = doc.add_paragraph()
        pc.paragraph_format.space_before = Pt(4)
        pc.paragraph_format.space_after = Pt(2)
        pc.paragraph_format.first_line_indent = Cm(0)
        pc.paragraph_format.keep_with_next = True
        rc = pc.add_run(caption)
        _set_run_font(rc, FONT_MAIN, size_pt=11.5, bold=True, italic=True, color=MUTED_RGB)

    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, PRINT_WIDTH_CM)
    _set_table_borders(tbl, color="000000", sz="6")
    cell = tbl.cell(0, 0)
    _set_cell_width(cell, PRINT_WIDTH_CM)
    _set_cell_borders(cell, color="000000", sz="6")
    _set_cell_shading(cell, "FFFFFF")
    _set_cell_margins(cell, top=90, bottom=90, left=130, right=120)
    _set_row_cant_split(tbl.rows[0])

    p = cell.paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.12
    p.paragraph_format.first_line_indent = Cm(0)
    r = p.add_run(code.strip("\n"))
    _set_run_font(r, FONT_MONO, size_pt=9.0, color=INK_RGB)

    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


# ---------------------------------------------------------------------------
# Dynamic Word TOC / LOF / LOT Fields
# ---------------------------------------------------------------------------
def add_toc_field(doc: Document) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    _add_field(
        p,
        r'TOC \o "1-3" \h \z \u',
        placeholder_text="[Mục lục tự động: nhấn Ctrl+A rồi nhấn F9 trong Microsoft Word để cập nhật số trang.]",
        size_pt=11.5,
        italic=True,
    )


def add_lof_field(doc: Document) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    _add_field(
        p,
        r'TOC \h \z \t "FigureCaption,1"',
        placeholder_text="[Danh mục hình ảnh tự động: nhấn Ctrl+A rồi F9 trong Microsoft Word để cập nhật số trang.]",
        size_pt=11.5,
        italic=True,
    )


def add_lot_field(doc: Document) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    _add_field(
        p,
        r'TOC \h \z \t "TableCaption,1"',
        placeholder_text="[Danh mục bảng biểu tự động: nhấn Ctrl+A rồi F9 trong Microsoft Word để cập nhật số trang.]",
        size_pt=11.5,
        italic=True,
    )


# ---------------------------------------------------------------------------
# Captions, Diagrams & Screenshot Placeholders
# ---------------------------------------------------------------------------
def add_table_caption(doc: Document, table_num: str, title: str):
    """Chú thích bảng đặt PHÍA TRÊN bảng, gắn keep_with_next để không tách khỏi bảng."""
    p = doc.add_paragraph(style="TableCaption")
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(8)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    r1 = p.add_run(f"Bảng {table_num}: ")
    _set_run_font(r1, FONT_MAIN, size_pt=11.5, bold=True, italic=False, color=INK_RGB)
    r2 = p.add_run(title)
    _set_run_font(r2, FONT_MAIN, size_pt=11.5, bold=False, italic=True, color=INK_RGB)
    return p


def add_figure_caption(doc: Document, fig_num: str, title: str):
    """Chú thích hình đặt PHÍA DƯỚI hình."""
    p = doc.add_paragraph(style="FigureCaption")
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(3)
    p.paragraph_format.space_after = Pt(10)
    r1 = p.add_run(f"Hình {fig_num}: ")
    _set_run_font(r1, FONT_MAIN, size_pt=11.5, bold=True, italic=False, color=INK_RGB)
    r2 = p.add_run(title)
    _set_run_font(r2, FONT_MAIN, size_pt=11.5, bold=False, italic=True, color=INK_RGB)
    return p


def add_diagram(
    doc: Document,
    fig_key: str,
    fig_num: str,
    caption: str,
    width_cm: float = 15.6,
    max_height_cm: float = 20.0,
) -> Path:
    """Chèn sơ đồ PNG đã render từ diagrams/png/, tự co tỷ lệ tránh tràn trang."""
    png_path = DIAGRAMS_PNG_DIR / f"{fig_key}.png"
    if not png_path.exists():
        raise FileNotFoundError(f"Thiếu file sơ đồ PNG: {png_path}")

    with Image.open(png_path) as img:
        px_w, px_h = img.size

    target_w = min(width_cm, PRINT_WIDTH_CM)
    target_h = target_w * (px_h / px_w)
    if target_h > max_height_cm:
        target_h = max_height_cm
        target_w = target_h * (px_w / px_h)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.keep_with_next = True
    run = p.add_run()
    run.add_picture(str(png_path), width=Cm(target_w))

    add_figure_caption(doc, fig_num, caption)
    return png_path


SCREENSHOTS_DIR = Path(__file__).resolve().parent / "screenshots"


def add_screenshot(
    doc: Document,
    shot_key: str,
    fig_num: str,
    caption: str,
    source_url: str,
    width_cm: float = 15.6,
    max_height_cm: float = 18.0,
) -> Path:
    """Chèn ảnh chụp màn hình thật (screenshots/<key>.jpg)."""
    _ = source_url
    img_path = SCREENSHOTS_DIR / f"{shot_key}.jpg"
    if not img_path.exists():
        raise FileNotFoundError(f"Thiếu ảnh chụp màn hình: {img_path}")
    with Image.open(img_path) as img:
        px_w, px_h = img.size
    target_w = min(width_cm, PRINT_WIDTH_CM)
    if target_w * (px_h / px_w) > max_height_cm:
        target_w = max_height_cm * (px_w / px_h)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.first_line_indent = Cm(0)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(str(img_path), width=Cm(target_w))

    add_figure_caption(doc, fig_num, caption)
    return img_path


def add_screenshot_placeholder(
    doc: Document,
    fig_num: str,
    caption: str,
    route_url: str,
    viewport: str = "Desktop 1440×900",
    capture_notes: str = "",
):
    """Khung chèn ảnh chụp màn hình chuẩn hóa (dễ dàng bấm vào ô và dán ảnh thật trong Word)."""
    _ = route_url
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, 15.2)
    _set_table_borders(tbl, color=WORD_PLACEHOLDER_BORDER, sz="8", val="dashed")
    _set_row_cant_split(tbl.rows[0])

    # Đặt chiều cao tối thiểu ~5.2 cm tạo khung ảnh trực quan
    trPr = tbl.rows[0]._tr.get_or_add_trPr()
    trHeight = OxmlElement("w:trHeight")
    trHeight.set(qn("w:val"), "2900")
    trHeight.set(qn("w:hRule"), "atLeast")
    trPr.append(trHeight)

    cell = tbl.cell(0, 0)
    _set_cell_width(cell, 15.2)
    _set_cell_borders(cell, color=WORD_PLACEHOLDER_BORDER, sz="8", val="dashed")
    _set_cell_shading(cell, WORD_PLACEHOLDER_FILL)
    _set_cell_margins(cell, top=180, bottom=180, left=200, right=200)
    cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER

    p0 = cell.paragraphs[0]
    p0.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p0.paragraph_format.space_before = Pt(0)
    p0.paragraph_format.space_after = Pt(5)
    p0.paragraph_format.first_line_indent = Cm(0)
    p0.paragraph_format.keep_with_next = True
    r0 = p0.add_run("[ KHUNG CHÈN ẢNH CHỤP MÀN HÌNH – DÁN ẢNH THẬT VÀO ĐÂY ]")
    _set_run_font(r0, FONT_MAIN, size_pt=11.5, bold=True, color=ACCENT_RGB)

    p1 = cell.add_paragraph()
    p1.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p1.paragraph_format.space_before = Pt(0)
    p1.paragraph_format.space_after = Pt(4)
    p1.paragraph_format.first_line_indent = Cm(0)
    r1a = p1.add_run("Màn hình: ")
    _set_run_font(r1a, FONT_MAIN, size_pt=11.0, bold=True, color=INK_RGB)
    r1b = p1.add_run(caption)
    _set_run_font(r1b, FONT_MAIN, size_pt=11.0, bold=False, color=INK_RGB)

    p2 = cell.add_paragraph()
    p2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p2.paragraph_format.space_before = Pt(0)
    p2.paragraph_format.space_after = Pt(4)
    p2.paragraph_format.first_line_indent = Cm(0)
    r2c = p2.add_run(f"Khung hình gợi ý: {viewport}")
    _set_run_font(r2c, FONT_MAIN, size_pt=10.5, italic=True, color=MUTED_RGB)

    if capture_notes:
        p3 = cell.add_paragraph()
        p3.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p3.paragraph_format.space_before = Pt(2)
        p3.paragraph_format.space_after = Pt(0)
        p3.paragraph_format.first_line_indent = Cm(0)
        r3a = p3.add_run("Điểm nhấn cần thể hiện: ")
        _set_run_font(r3a, FONT_MAIN, size_pt=10.5, bold=True, italic=True, color=MUTED_RGB)
        r3b = p3.add_run(capture_notes)
        _set_run_font(r3b, FONT_MAIN, size_pt=10.5, italic=True, color=MUTED_RGB)

    add_figure_caption(doc, fig_num, caption)


# ---------------------------------------------------------------------------
# Styled Tables (General, 9-row Use Case Spec, 4-col DB Dictionary)
# ---------------------------------------------------------------------------
def add_styled_table(
    doc: Document,
    headers: Sequence[str],
    rows: Sequence[Sequence[str]],
    col_widths: Sequence[float] | None = None,
    table_num: str | None = None,
    caption: str | None = None,
    font_size: float = 13.0,
    align_cols: Sequence[str] | None = None,
):
    """
    Bảng dữ liệu chuẩn học thuật (viền sắc nét, tiêu đề xanh pastel lặp qua trang,
    chống cắt dòng, zebra shading nhẹ).
    align_cols: danh sách 'L', 'C', 'R', 'J' tương ứng từng cột.
    """
    if table_num and caption:
        add_table_caption(doc, table_num, caption)

    ncols = len(headers)
    if col_widths is None:
        w = round(PRINT_WIDTH_CM / ncols, 2)
        col_widths = [w] * ncols
    else:
        total = sum(col_widths)
        if abs(total - PRINT_WIDTH_CM) > 0.05:
            scale = PRINT_WIDTH_CM / total
            col_widths = [round(c * scale, 2) for c in col_widths]

    tbl = doc.add_table(rows=1 + len(rows), cols=ncols)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, sum(col_widths))
    _set_table_borders(tbl, color=BORDER_HEX, sz="6")

    # Header row
    hdr_row = tbl.rows[0]
    _set_row_header(hdr_row)
    _set_row_cant_split(hdr_row)
    for j, h_text in enumerate(headers):
        cell = hdr_row.cells[j]
        _set_cell_width(cell, col_widths[j])
        _set_cell_borders(cell, color=BORDER_HEX, sz="6")
        _set_cell_shading(cell, WORD_TBL_HEADER_FILL)
        _set_cell_margins(cell, top=75, bottom=75, left=85, right=85)
        cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.15
        p.paragraph_format.first_line_indent = Cm(0)
        r = p.add_run(str(h_text))
        _set_run_font(r, FONT_MAIN, size_pt=font_size, bold=True, color=INK_RGB)

    align_map = {
        "L": WD_ALIGN_PARAGRAPH.LEFT,
        "C": WD_ALIGN_PARAGRAPH.CENTER,
        "R": WD_ALIGN_PARAGRAPH.RIGHT,
        "J": WD_ALIGN_PARAGRAPH.JUSTIFY,
    }

    # Body rows
    for i, row_data in enumerate(rows):
        row = tbl.rows[i + 1]
        _set_row_cant_split(row)
        use_alt = (i % 2 == 1)
        for j in range(ncols):
            val = str(row_data[j]) if j < len(row_data) else ""
            cell = row.cells[j]
            _set_cell_width(cell, col_widths[j])
            _set_cell_borders(cell, color=BORDER_HEX, sz="6")
            if use_alt:
                _set_cell_shading(cell, WORD_TBL_ALT_FILL)
            _set_cell_margins(cell, top=55, bottom=55, left=85, right=85)
            cell.vertical_alignment = WD_ALIGN_VERTICAL.TOP

            al = WD_ALIGN_PARAGRAPH.LEFT
            if align_cols and j < len(align_cols):
                al = align_map.get(align_cols[j], WD_ALIGN_PARAGRAPH.LEFT)

            lines = val.split("\n")
            for li, line in enumerate(lines):
                p = cell.paragraphs[0] if li == 0 else cell.add_paragraph()
                p.alignment = al
                p.paragraph_format.space_before = Pt(0)
                p.paragraph_format.space_after = Pt(1.5 if li < len(lines) - 1 else 0)
                p.paragraph_format.line_spacing = 1.18
                p.paragraph_format.first_line_indent = Cm(0)
                r = p.add_run(line)
                _set_run_font(r, FONT_MAIN, size_pt=font_size, bold=(j == 0 and ncols <= 4 and len(line) <= 28 and line.startswith("UC-")))

    # Không để hàng tiêu đề nằm trơ ở cuối trang: giữ tiêu đề + hàng đầu, bảng ngắn thì giữ trọn.
    n_body = len(rows)
    keep_upto = n_body - 1 if n_body <= KEEP_TABLE_TOGETHER_MAX_ROWS else 1
    for idx in range(0, keep_upto + 1):
        if idx < len(tbl.rows) - 1:
            _keep_row_with_next(tbl.rows[idx])

    _add_table_spacer(doc, 10)
    return tbl


def _scenario_para(cell, text, first, italic=False, hanging=True, size=13.0, space_before=0):
    p = cell.paragraphs[0] if first else cell.add_paragraph()
    pf = p.paragraph_format
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    pf.space_before = Pt(space_before)
    pf.space_after = Pt(2)
    pf.line_spacing = 1.15
    step = hanging and text[:1].isdigit() and ". " in text[:5]
    pf.left_indent = Cm(0.5) if step else Cm(0)
    pf.first_line_indent = Cm(-0.5) if step else Cm(0)
    r = p.add_run(text)
    _set_run_font(r, FONT_MAIN, size_pt=size, color=INK_RGB)
    r.italic = italic
    return p


def _scenario_inner_table(cell, headers, rows, avail_cm=12.0):
    """Bảng dữ liệu mẫu lồng trong ô 'Kịch bản chính' (như bảng môn học trong mẫu)."""
    n = len(headers)
    lens = []
    for ci in range(n):
        col = [str(headers[ci])] + [str(r[ci]) for r in rows]
        lens.append(max(7, min(24, max(len(x) for x in col))))
    total = sum(lens)
    widths = [avail_cm * L / total for L in lens]
    inner = cell.add_table(rows=len(rows) + 1, cols=n)
    inner.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(inner, avail_cm)
    _set_table_borders(inner, color=BORDER_HEX, sz="6")
    for ri, values in enumerate([headers] + list(rows)):
        row = inner.rows[ri]
        _set_row_cant_split(row)
        for ci, val in enumerate(values):
            c = row.cells[ci]
            _set_cell_width(c, widths[ci])
            _set_cell_borders(c, color=BORDER_HEX, sz="6")
            _set_cell_margins(c, top=35, bottom=35, left=60, right=60)
            if ri == 0:
                _set_cell_shading(c, "FFFFFF")
            p = c.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.12
            p.paragraph_format.first_line_indent = Cm(0)
            r = p.add_run(str(val))
            _set_run_font(r, FONT_MAIN, size_pt=13.0, bold=(ri == 0), color=INK_RGB)
            r.italic = ri == 0
    _keep_row_with_next(inner.rows[0])
    # python-docx thêm sẵn một đoạn rỗng sau bảng lồng; thu nhỏ để làm khoảng cách.
    tail = cell.paragraphs[-1]
    tail.paragraph_format.space_before = Pt(0)
    tail.paragraph_format.space_after = Pt(0)
    tail.paragraph_format.line_spacing = Pt(6)
    tail.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
    return inner


def add_usecase_scenario_table(
    doc: Document,
    table_num: str,
    uc_title: str,
    actor: str,
    precondition: str,
    postcondition: str,
    main_flow: Sequence,
    exceptions: Sequence[str],
):
    """
    Bảng kịch bản Use Case theo mẫu Scenario_Template:
    Use case | Actor | Tiền điều kiện | Hậu điều kiện | Kịch bản chính | Ngoại lệ.

    main_flow gồm các phần tử:
      - str: một bước ("1. ...") hoặc một dòng ghi chú;
      - ("table", headers, rows): bảng dữ liệu mẫu hiện trên giao diện ở bước trước;
      - ("note", text): ghi chú in nghiêng, ví dụ "(Lặp lại các bước 4-6 ...)".
    exceptions: các dòng "<số bước>. <tình huống và cách hệ thống xử lý>".
    """
    add_table_caption(doc, table_num, f"Kịch bản Use Case – {uc_title}")
    labels = ["Use case", "Actor", "Tiền điều kiện", "Hậu điều kiện", "Kịch bản chính", "Ngoại lệ"]
    col_widths = [3.5, 12.5]
    tbl = doc.add_table(rows=len(labels), cols=2)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, PRINT_WIDTH_CM)
    _set_table_borders(tbl, color=BORDER_HEX, sz="6")

    for i, label in enumerate(labels):
        row = tbl.rows[i]
        if label != "Kịch bản chính":
            _set_row_cant_split(row)
        c0, c1 = row.cells[0], row.cells[1]
        _set_cell_width(c0, col_widths[0])
        _set_cell_width(c1, col_widths[1])
        _set_cell_borders(c0, color=BORDER_HEX, sz="6")
        _set_cell_borders(c1, color=BORDER_HEX, sz="6")
        _set_cell_shading(c0, WORD_TBL_HEADER_FILL if i == 0 else "FFFFFF")
        if i == 0:
            _set_cell_shading(c1, WORD_TBL_HEADER_FILL)
        _set_cell_margins(c0, top=55, bottom=55, left=85, right=85)
        _set_cell_margins(c1, top=55, bottom=55, left=95, right=85)
        c0.vertical_alignment = WD_ALIGN_VERTICAL.TOP
        c1.vertical_alignment = WD_ALIGN_VERTICAL.TOP

        p0 = c0.paragraphs[0]
        p0.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p0.paragraph_format.space_before = Pt(0)
        p0.paragraph_format.space_after = Pt(0)
        p0.paragraph_format.first_line_indent = Cm(0)
        r0 = p0.add_run(label)
        _set_run_font(r0, FONT_MAIN, size_pt=13.0, bold=True, color=INK_RGB)

        if label == "Use case":
            p = _scenario_para(c1, uc_title, True, hanging=False)
            for r in p.runs:
                r.bold = True
        elif label == "Actor":
            _scenario_para(c1, actor, True, hanging=False)
        elif label == "Tiền điều kiện":
            _scenario_para(c1, precondition, True, hanging=False)
        elif label == "Hậu điều kiện":
            _scenario_para(c1, postcondition, True, hanging=False)
        elif label == "Kịch bản chính":
            first = True
            after_table = False
            for item in main_flow:
                if isinstance(item, tuple) and item[0] == "table":
                    if first:
                        _scenario_para(c1, "", True, hanging=False)
                        first = False
                    _scenario_inner_table(c1, item[1], item[2])
                    after_table = True
                    continue
                if isinstance(item, tuple) and item[0] == "note":
                    _scenario_para(c1, item[1], first, italic=True, hanging=False,
                                   space_before=3 if after_table else 0)
                else:
                    _scenario_para(c1, item, first, space_before=3 if after_table else 0)
                first = False
                after_table = False
        else:
            for li, line in enumerate(exceptions):
                _scenario_para(c1, line, li == 0)

    for idx in range(0, 3):
        _keep_row_with_next(tbl.rows[idx])

    _add_table_spacer(doc, 11)
    return tbl


def add_db_schema_table(
    doc: Document,
    table_num: str,
    db_name: str,
    table_name: str,
    purpose: str,
    columns: Sequence[tuple[str, str, str, str]],
):
    """Bảng từ điển dữ liệu 4 cột chuẩn form Demo quyển đồ án (1).docx."""
    return add_styled_table(
        doc,
        headers=["Tên cột", "Kiểu dữ liệu", "Nullable", "Giá trị mặc định / Ràng buộc & Ý nghĩa"],
        rows=columns,
        col_widths=[3.9, 3.8, 2.3, 6.0],
        table_num=table_num,
        caption=f"Cấu trúc bảng {table_name} ({db_name}) – {purpose}",
        font_size=13.0,
        align_cols=["L", "L", "C", "L"],
    )


def _row_tc_widths_if_unmerged(tr) -> list[str] | None:
    """Trả danh sách tcW/@w:w (dxa) của một hàng không có ô gộp (gridSpan > 1)."""
    cells = tr.findall(qn("w:tc"))
    if not cells:
        return None
    widths: list[str] = []
    for tc in cells:
        tcPr = tc.find(qn("w:tcPr"))
        if tcPr is None:
            return None
        grid_span = tcPr.find(qn("w:gridSpan"))
        if grid_span is not None and int(grid_span.get(qn("w:val"), "1")) > 1:
            return None
        tcW = tcPr.find(qn("w:tcW"))
        if tcW is None:
            return None
        w_val = tcW.get(qn("w:w"))
        w_type = tcW.get(qn("w:type"), "dxa")
        if not w_val or w_type != "dxa":
            return None
        widths.append(w_val)
    return widths


def _sync_tbl_grid(tbl) -> bool:
    """Đồng bộ w:tblGrid/w:gridCol/@w:w của một w:tbl theo w:tcW của hàng không gộp đầu tiên."""
    ref_widths: list[str] | None = None
    for tr in tbl.findall(qn("w:tr")):
        ref_widths = _row_tc_widths_if_unmerged(tr)
        if ref_widths is not None:
            break
    if not ref_widths:
        return False

    tblGrid = tbl.find(qn("w:tblGrid"))
    if tblGrid is None:
        tblGrid = OxmlElement("w:tblGrid")
        insert_at = 1 if len(tbl) > 0 and tbl[0].tag == qn("w:tblPr") else 0
        tbl.insert(insert_at, tblGrid)
    else:
        for old in list(tblGrid):
            tblGrid.remove(old)

    for w_val in ref_widths:
        gc = OxmlElement("w:gridCol")
        gc.set(qn("w:w"), w_val)
        tblGrid.append(gc)
    return True


def sync_table_grids(doc: Document) -> int:
    """
    Đồng bộ w:tblGrid (gridCol) của mọi w:tbl trong thân văn bản (kể cả bảng lồng)
    và header/footer theo w:tcW của hàng đầu không gộp ô, để LibreOffice và Word
    hiển thị đúng độ rộng cột đã khai báo.
    """
    roots = [doc.element.body]
    seen_ids = {id(doc.element.body)}
    for sec in doc.sections:
        for hf in (
            sec.header,
            sec.footer,
            sec.first_page_header,
            sec.first_page_footer,
            sec.even_page_header,
            sec.even_page_footer,
        ):
            el = hf._element
            if el is not None and id(el) not in seen_ids:
                seen_ids.add(id(el))
                roots.append(el)

    synced = 0
    for root in roots:
        for tbl in root.iter(qn("w:tbl")):
            if _sync_tbl_grid(tbl):
                synced += 1
    return synced
