"""
PHẦN ĐẦU QUYỂN (theo chuẩn PTIT và khung templates.md):
1. Bìa chính & Bìa phụ
2. Phiếu giao nhiệm vụ đồ án
3. Nhận xét của Giảng viên hướng dẫn & Giảng viên phản biện
4. Lời cảm ơn
5. Mục lục (TOC động)
6. Danh mục hình ảnh (LOF động)
7. Danh mục bảng biểu (LOT động)
8. Danh mục các từ viết tắt
9. Bảng phân công / tỷ lệ đóng góp thành viên
10. Lời mở đầu
"""

from __future__ import annotations

from docx import Document
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Emu, Pt, RGBColor

from config import (
    ACADEMIC_YEAR,
    ADVISOR_NAME,
    COHORT_NAME,
    COVER_FRAME_PNG,
    COVER_LOGO_PNG,
    FACULTY_NAME,
    FONT_MAIN,
    GROUP_MEMBERS,
    REPORT_TYPE,
    REVIEWER_NAME,
    THESIS_TITLE,
    TRAINING_SYSTEM,
    UNIVERSITY_NAME,
)
from docx_helpers import (
    INK_RGB,
    MUTED_RGB,
    _set_cell_margins,
    _set_cell_width,
    _set_row_cant_split,
    _set_run_font,
    _set_table_width,
    add_bullet,
    add_dot_fill_line,
    add_front_heading,
    add_lof_field,
    add_lot_field,
    add_page_background_image,
    add_para,
    add_styled_table,
    add_toc_field,
    start_front_matter_section,
)

COVER_RED_RGB = RGBColor(0xFF, 0x00, 0x00)
COVER_FRAME_WIDTH_EMU = 6678930   # 18.55 cm (theo mẫu PTIT)
COVER_FRAME_HEIGHT_EMU = 9982200  # 27.73 cm (theo mẫu PTIT)
COVER_LOGO_WIDTH_EMU = 2105025    # 5.85 cm (theo mẫu PTIT)
COVER_LOGO_HEIGHT_EMU = 2668905   # 7.41 cm (theo mẫu PTIT)


def _set_borderless_table(table) -> None:
    tblPr = table._tbl.tblPr
    for old in tblPr.findall(qn("w:tblBorders")):
        tblPr.remove(old)
    tblPr.append(
        parse_xml(
            f'<w:tblBorders {nsdecls("w")}>'
            f'  <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f'  <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f'  <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f'  <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f'  <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f'  <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
            f"</w:tblBorders>"
        )
    )


def _render_single_cover(doc: Document, is_inner_cover: bool = False) -> None:
    """Vẽ một trang bìa chuẩn mẫu PTIT (khung hoa văn anchor, logo PTIT, 2 dòng đầu đỏ)."""
    p_uni = doc.add_paragraph()
    p_uni.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_uni.paragraph_format.page_break_before = is_inner_cover
    p_uni.paragraph_format.space_before = Pt(4)
    p_uni.paragraph_format.space_after = Pt(6)
    p_uni.paragraph_format.line_spacing = 1.15
    p_uni.paragraph_format.first_line_indent = Cm(0)
    add_page_background_image(
        p_uni,
        COVER_FRAME_PNG,
        width_emu=COVER_FRAME_WIDTH_EMU,
        height_emu=COVER_FRAME_HEIGHT_EMU,
        name="CoverFrameInner" if is_inner_cover else "CoverFrameMain",
    )
    r_uni = p_uni.add_run(UNIVERSITY_NAME)
    _set_run_font(r_uni, FONT_MAIN, size_pt=16.0, bold=True, color=COVER_RED_RGB)

    p_fac = doc.add_paragraph()
    p_fac.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_fac.paragraph_format.space_before = Pt(0)
    p_fac.paragraph_format.space_after = Pt(22 if not is_inner_cover else 16)
    p_fac.paragraph_format.line_spacing = 1.15
    p_fac.paragraph_format.first_line_indent = Cm(0)
    r_fac = p_fac.add_run(FACULTY_NAME)
    _set_run_font(r_fac, FONT_MAIN, size_pt=16.0, bold=True, color=COVER_RED_RGB)

    p_logo = doc.add_paragraph()
    p_logo.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_logo.paragraph_format.space_before = Pt(0)
    p_logo.paragraph_format.space_after = Pt(24 if not is_inner_cover else 18)
    p_logo.paragraph_format.line_spacing = 1.0
    p_logo.paragraph_format.first_line_indent = Cm(0)
    p_logo.add_run().add_picture(
        str(COVER_LOGO_PNG),
        width=Emu(COVER_LOGO_WIDTH_EMU),
        height=Emu(COVER_LOGO_HEIGHT_EMU),
    )

    p_type = doc.add_paragraph()
    p_type.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_type.paragraph_format.space_before = Pt(0)
    p_type.paragraph_format.space_after = Pt(10 if not is_inner_cover else 6)
    p_type.paragraph_format.line_spacing = 1.15
    p_type.paragraph_format.first_line_indent = Cm(0)
    r_type = p_type.add_run(REPORT_TYPE)
    _set_run_font(r_type, FONT_MAIN, size_pt=22.0, bold=True, color=INK_RGB)

    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.paragraph_format.space_before = Pt(0)
    p_title.paragraph_format.space_after = Pt(28 if not is_inner_cover else 24)
    p_title.paragraph_format.line_spacing = 1.18
    p_title.paragraph_format.first_line_indent = Cm(0)
    r_title = p_title.add_run(f"ĐỀ TÀI: {THESIS_TITLE}")
    _set_run_font(r_title, FONT_MAIN, size_pt=18.0, bold=True, color=INK_RGB)

    # Khối thông tin: bảng không viền 3 cột (nhãn | dấu : | giá trị) thẳng hàng tuyệt đối
    student_lines = [f"{m['name']} – {m['student_id']}" for m in GROUP_MEMBERS]
    info_rows: list[tuple[str, list[str]]] = [
        ("Giảng viên hướng dẫn", [ADVISOR_NAME]),
    ]
    if is_inner_cover:
        info_rows.append(("Giảng viên phản biện", [REVIEWER_NAME]))
    info_rows.append(("Sinh viên thực hiện", student_lines))
    info_rows.append(("Khóa", [COHORT_NAME]))
    info_rows.append(("Hệ", [TRAINING_SYSTEM]))

    tbl = doc.add_table(rows=len(info_rows), cols=3)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, 15.75)
    _set_borderless_table(tbl)
    row_pad_v = 55 if not is_inner_cover else 40
    student_after_pt = 2.0 if not is_inner_cover else 1.5
    for i, (label, values) in enumerate(info_rows):
        row = tbl.rows[i]
        _set_row_cant_split(row)
        c0, c1, c2 = row.cells[0], row.cells[1], row.cells[2]
        _set_cell_width(c0, 5.05)
        _set_cell_width(c1, 0.35)
        _set_cell_width(c2, 10.35)
        _set_cell_margins(c0, top=row_pad_v, bottom=row_pad_v, left=25, right=15)
        _set_cell_margins(c1, top=row_pad_v, bottom=row_pad_v, left=5, right=5)
        _set_cell_margins(c2, top=row_pad_v, bottom=row_pad_v, left=15, right=15)
        c0.vertical_alignment = WD_ALIGN_VERTICAL.TOP
        c1.vertical_alignment = WD_ALIGN_VERTICAL.TOP
        c2.vertical_alignment = WD_ALIGN_VERTICAL.TOP

        p0 = c0.paragraphs[0]
        p0.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p0.paragraph_format.space_before = Pt(0)
        p0.paragraph_format.space_after = Pt(0)
        p0.paragraph_format.line_spacing = 1.15
        p0.paragraph_format.first_line_indent = Cm(0)
        r0 = p0.add_run(label)
        _set_run_font(r0, FONT_MAIN, size_pt=14.0, bold=True, color=INK_RGB)

        p1 = c1.paragraphs[0]
        p1.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p1.paragraph_format.space_before = Pt(0)
        p1.paragraph_format.space_after = Pt(0)
        p1.paragraph_format.line_spacing = 1.15
        p1.paragraph_format.first_line_indent = Cm(0)
        r1 = p1.add_run(":")
        _set_run_font(r1, FONT_MAIN, size_pt=14.0, bold=True, color=INK_RGB)

        for vi, val in enumerate(values):
            p2 = c2.paragraphs[0] if vi == 0 else c2.add_paragraph()
            p2.alignment = WD_ALIGN_PARAGRAPH.LEFT
            p2.paragraph_format.space_before = Pt(0)
            p2.paragraph_format.space_after = Pt(student_after_pt if vi < len(values) - 1 else 0)
            p2.paragraph_format.line_spacing = 1.15
            p2.paragraph_format.first_line_indent = Cm(0)
            r2 = p2.add_run(val)
            _set_run_font(r2, FONT_MAIN, size_pt=14.0, bold=True, color=INK_RGB)

    p_year = doc.add_paragraph()
    p_year.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_year.paragraph_format.space_before = Pt(58 if not is_inner_cover else 33)
    p_year.paragraph_format.space_after = Pt(0)
    p_year.paragraph_format.line_spacing = 1.15
    p_year.paragraph_format.first_line_indent = Cm(0)
    r_year = p_year.add_run(ACADEMIC_YEAR)
    _set_run_font(r_year, FONT_MAIN, size_pt=14.0, bold=True, color=INK_RGB)


def _add_assignment_sheet(doc: Document) -> None:
    """Phiếu giao nhiệm vụ đồ án tốt nghiệp chuẩn khung PTIT."""
    add_front_heading(doc, "PHIẾU GIAO NHIỆM VỤ ĐỒ ÁN TỐT NGHIỆP", page_break=False)

    p_grp = add_para(
        doc,
        "",
        indent=False,
        bold_prefix="1. Nhóm sinh viên thực hiện:",
        space_after=4,
    )
    p_grp.alignment = WD_ALIGN_PARAGRAPH.LEFT
    add_styled_table(
        doc,
        headers=["STT", "Họ và tên sinh viên", "Mã sinh viên", "Phân hệ phụ trách chính"],
        rows=[[m["stt"], m["name"], m["student_id"], m["role"]] for m in GROUP_MEMBERS],
        col_widths=[1.4, 5.1, 3.2, 6.3],
        align_cols=["C", "L", "C", "L"],
    )

    add_para(doc, THESIS_TITLE, indent=False, bold_prefix="2. Tên đề tài: ", space_after=3)
    add_para(
        doc,
        "Xây dựng nền tảng thương mại điện tử đa cửa hàng NexusMart theo kiến trúc Microservice (13 dịch vụ "
        "backend Go/Rust, web Next.js 15 làm BFF, 11 CSDL PostgreSQL tách biệt), mỗi người bán có website riêng "
        "theo Host; tích hợp tìm kiếm lai tiếng Việt, Trợ lý AI (RAG, công cụ chạy bằng JWT người dùng), dịch vụ "
        "AIOps (Rust), Helm chart (kiểm trên kind) và bộ kiểm thử tự động.",
        indent=False,
        bold_prefix="3. Nội dung & yêu cầu thực hiện: ",
        space_after=3,
    )

    add_para(
        doc,
        "01 quyển báo cáo đồ án tốt nghiệp; mã nguồn (backend Go/Rust, web Next.js 15, Protobuf, migration SQL, "
        "Helm chart), bộ kiểm thử tự động, kịch bản dựng demo (make demo) và tài liệu cài đặt, vận hành (docs/INSTALL.md).",
        indent=False,
        bold_prefix="4. Sản phẩm giao nộp: ",
        space_after=3,
    )
    add_para(doc, "từ ngày 12/9/2026 đến ngày 13/12/2026", indent=False, bold_prefix="5. Thời gian thực hiện: ", space_after=4)

    # Khung chữ ký (chỉ Giảng viên hướng dẫn đặt bên phải trang)
    p_sign = doc.add_paragraph()
    p_sign.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_sign.paragraph_format.left_indent = Cm(8.0)
    p_sign.paragraph_format.right_indent = Cm(0)
    p_sign.paragraph_format.space_before = Pt(8)
    p_sign.paragraph_format.space_after = Pt(0)
    p_sign.paragraph_format.first_line_indent = Cm(0)
    p_sign.paragraph_format.keep_together = True
    r1 = p_sign.add_run("GIẢNG VIÊN HƯỚNG DẪN\n")
    _set_run_font(r1, FONT_MAIN, size_pt=12.0, bold=True)
    r2 = p_sign.add_run("(Ký và ghi rõ họ tên)\n\n\n")
    _set_run_font(r2, FONT_MAIN, size_pt=11.5, italic=True)
    r3 = p_sign.add_run(ADVISOR_NAME)
    _set_run_font(r3, FONT_MAIN, size_pt=12.0, bold=True)


def _add_evaluation_sheet(doc: Document, heading: str, role_title: str, signer_name: str) -> None:
    """Trang nhận xét của GVHD hoặc GVPB chuẩn mẫu PTIT."""
    p_hdr = add_front_heading(doc, heading, page_break=True)
    p_hdr.paragraph_format.space_before = Pt(0)

    criteria = [
        "1. Đánh giá về tinh thần, thái độ làm việc và mức độ hoàn thành tiến độ:",
        "2. Đánh giá về nội dung khoa học, kiến trúc kỹ thuật và sản phẩm thực nghiệm:",
        "3. Đánh giá về hình thức trình bày quyển báo cáo:",
        "4. Những hạn chế, góp ý và câu hỏi bảo vệ (nếu có):",
    ]
    for c_title in criteria:
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(8)
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.first_line_indent = Cm(0)
        r = p.add_run(c_title)
        _set_run_font(r, FONT_MAIN, size_pt=12.5, bold=True, color=INK_RGB)
        for _ in range(4):
            add_dot_fill_line(
                doc,
                dot_size_pt=12.0,
                space_before_pt=0.0,
                space_after_pt=5.0,
            )

    add_dot_fill_line(
        doc,
        prefix="Kết luận (Đề nghị cho bảo vệ / Không cho bảo vệ): ",
        prefix_size_pt=12.5,
        prefix_bold=True,
        dot_size_pt=12.0,
        space_before_pt=12.0,
        space_after_pt=0.0,
    )

    p_score = doc.add_paragraph()
    p_score.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p_score.paragraph_format.space_before = Pt(0)
    p_score.paragraph_format.space_after = Pt(18)
    p_score.paragraph_format.first_line_indent = Cm(0)
    rs = p_score.add_run("Điểm đánh giá: ....... / 10")
    _set_run_font(rs, FONT_MAIN, size_pt=12.5, bold=True, color=INK_RGB)

    p_sign = doc.add_paragraph()
    p_sign.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_sign.paragraph_format.left_indent = Cm(8.0)
    p_sign.paragraph_format.right_indent = Cm(0)
    p_sign.paragraph_format.space_before = Pt(12)
    p_sign.paragraph_format.first_line_indent = Cm(0)
    r_date = p_sign.add_run("Hà Nội, ngày ..... tháng ..... năm 2026\n")
    _set_run_font(r_date, FONT_MAIN, size_pt=12.0, italic=True)
    r_role = p_sign.add_run(f"{role_title}\n")
    _set_run_font(r_role, FONT_MAIN, size_pt=12.5, bold=True)
    r_note = p_sign.add_run("(Ký và ghi rõ họ tên)\n\n\n\n")
    _set_run_font(r_note, FONT_MAIN, size_pt=11.5, italic=True)
    r_nm = p_sign.add_run(signer_name)
    _set_run_font(r_nm, FONT_MAIN, size_pt=12.0, bold=True)


def build_front_matter(doc: Document) -> None:
    """Xây dựng trọn bộ Phần đầu quyển theo đúng thứ tự templates.md."""
    # 1. Bìa chính & Bìa phụ (trong Section 0 - khung ảnh hoa văn PTIT, không số trang)
    _render_single_cover(doc, is_inner_cover=False)
    _render_single_cover(doc, is_inner_cover=True)

    # Chuyển sang Section 1: gỡ viền bìa, đánh số La Mã (i, ii, iii...)
    start_front_matter_section(doc)

    # 2. Phiếu giao nhiệm vụ
    _add_assignment_sheet(doc)

    # 3. Nhận xét GVHD & GVPB
    _add_evaluation_sheet(
        doc,
        "NHẬN XÉT CỦA GIẢNG VIÊN HƯỚNG DẪN",
        "GIẢNG VIÊN HƯỚNG DẪN",
        ADVISOR_NAME,
    )
    _add_evaluation_sheet(
        doc,
        "NHẬN XÉT CỦA GIẢNG VIÊN PHẢN BIỆN",
        "GIẢNG VIÊN PHẢN BIỆN",
        REVIEWER_NAME,
    )

    # 4. Lời cảm ơn
    add_front_heading(doc, "LỜI CẢM ƠN", page_break=True)
    add_para(
        doc,
        "Để hoàn thành Đồ án Tốt nghiệp với đề tài \"Xây dựng nền tảng thương mại điện tử đa cửa hàng "
        "theo kiến trúc Microservice, tích hợp Trợ lý AI và Giám sát thông minh (AIOps)\", nhóm sinh viên "
        "xin cảm ơn Ban Giám đốc Học viện Công nghệ Bưu chính Viễn thông và các thầy cô Khoa Công nghệ "
        "Thông tin 1 đã giảng dạy và tạo điều kiện cho nhóm trong suốt quá trình học tập tại trường.",
    )
    add_para(
        doc,
        "Nhóm xin chân thành cảm ơn giảng viên hướng dẫn đã định hướng bài toán, theo dõi các mốc thiết kế và "
        "góp ý về tính thực tiễn, bảo mật và cách đánh giá bằng số liệu cho NexusMart.",
    )
    add_para(
        doc,
        "Nhóm cũng cảm ơn gia đình và bạn bè đã động viên trong thời gian thực hiện đồ án. Phạm vi đề tài "
        "rộng và thời gian có hạn nên báo cáo khó tránh khỏi thiếu sót; nhóm mong nhận được góp ý của Hội "
        "đồng để tiếp tục hoàn thiện hệ thống.",
    )
    p_sig = doc.add_paragraph()
    p_sig.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_sig.paragraph_format.left_indent = Cm(8.0)
    p_sig.paragraph_format.right_indent = Cm(0)
    p_sig.paragraph_format.space_before = Pt(20)
    p_sig.paragraph_format.first_line_indent = Cm(0)
    p_sig.paragraph_format.keep_together = True
    r_date = p_sig.add_run("Hà Nội, tháng 12 năm 2026\n")
    _set_run_font(r_date, FONT_MAIN, size_pt=12.5, italic=True, bold=False)
    r_grp = p_sig.add_run("Nhóm sinh viên thực hiện")
    _set_run_font(r_grp, FONT_MAIN, size_pt=12.5, bold=True, italic=False)

    # 5. Mục lục (TOC động)
    add_front_heading(doc, "MỤC LỤC", page_break=True)
    add_toc_field(doc)

    # 6. Danh mục hình ảnh (LOF động)
    add_front_heading(doc, "DANH MỤC HÌNH ẢNH", page_break=True)
    add_lof_field(doc)

    # 7. Danh mục bảng biểu (LOT động)
    add_front_heading(doc, "DANH MỤC BẢNG BIỂU", page_break=True)
    add_lot_field(doc)

    # 8. Danh mục các từ viết tắt (2 cột gọn, bỏ viết tắt phổ thông và nhãn chỉ có trên sơ đồ)
    add_front_heading(doc, "DANH MỤC CÁC TỪ VIẾT TẮT", page_break=True)
    abbrevs = [
        ("ACID", "Atomicity, Consistency, Isolation, Durability – toàn vẹn giao dịch"),
        ("ACL", "Access Control List – kiểm soát quyền truy cập subject NATS"),
        ("ADR", "Architecture Decision Record – hồ sơ quyết định kiến trúc"),
        ("AES-256-CBC", "Advanced Encryption Standard 256-bit (CBC) – mã hóa sao lưu"),
        ("AES-GCM", "Advanced Encryption Standard – Galois/Counter Mode (AES-256-GCM)"),
        ("AIOps", "Artificial Intelligence for IT Operations – giám sát thông minh"),
        ("BFF", "Backend for Frontend – lớp API phía web xử lý phiên và Host"),
        ("BOLA / IDOR", "Broken Object Level Authorization / Insecure Direct Object Reference"),
        ("BR", "Business Rule – quy tắc nghiệp vụ"),
        ("CI/CD", "Continuous Integration / Continuous Deployment"),
        ("COD", "Cash On Delivery – thanh toán tiền mặt khi nhận hàng"),
        ("CORS", "Cross-Origin Resource Sharing – kiểm soát chia sẻ khác nguồn"),
        ("CSKH", "Chăm sóc khách hàng"),
        ("CSRF", "Cross-Site Request Forgery – giả mạo yêu cầu liên trang"),
        ("DLQ", "Dead-Letter Queue – hàng đợi thông điệp xử lý thất bại"),
        ("DSN", "Data Source Name – chuỗi kết nối cơ sở dữ liệu"),
        ("E2E", "End-to-End – kiểm thử đầu-cuối trên stack chạy thật"),
        ("EdDSA", "Edwards-curve Digital Signature Algorithm (Ed25519)"),
        ("ERD", "Entity Relationship Diagram – sơ đồ thực thể – liên kết"),
        ("EWMA", "Exponentially Weighted Moving Average – trung bình trượt mũ"),
        ("FR", "Functional Requirement – yêu cầu chức năng"),
        ("GHN", "Giao Hàng Nhanh – đơn vị vận chuyển nội địa"),
        ("GHTK", "Giao Hàng Tiết Kiệm – đơn vị vận chuyển nội địa"),
        ("gRPC", "gRPC Remote Procedure Call – gọi thủ tục qua HTTP/2, Protobuf"),
        ("HMAC", "Hash-based Message Authentication Code (HMAC-SHA256)"),
        ("HNSW", "Hierarchical Navigable Small World – chỉ mục vector pgvector"),
        ("HPA", "Horizontal Pod Autoscaler – tự co giãn Pod trên Kubernetes"),
        ("JSONB", "Binary JSON – kiểu JSON nhị phân có chỉ mục của PostgreSQL"),
        ("JWT", "JSON Web Token – mã xác thực có chữ ký số"),
        ("K8s", "Kubernetes – hệ thống điều phối container"),
        ("KYC", "Know Your Customer – xác minh hồ sơ người bán"),
        ("LLM", "Large Language Model – mô hình ngôn ngữ lớn"),
        ("MVCC", "Multi-Version Concurrency Control – đa phiên bản PostgreSQL"),
        ("NAT64", "Network Address Translation 64 – ánh xạ IPv6 sang IPv4"),
        ("NATS", "NATS JetStream – hàng đợi sự kiện lưu bền giữa các dịch vụ"),
        ("NFR", "Non-Functional Requirement – yêu cầu phi chức năng"),
        ("OAuth", "Open Authorization – chuẩn ủy quyền đăng nhập (OAuth 2.0)"),
        ("OTel", "OpenTelemetry – chuẩn thu thập log, metric và trace phân tán"),
        ("OTLP", "OpenTelemetry Protocol – giao thức truyền dữ liệu OpenTelemetry"),
        ("OTP", "One-Time Password – mã xác thực dùng một lần"),
        ("OWASP", "Open Worldwide Application Security Project – chuẩn bảo mật"),
        ("PBKDF2", "Password-Based Key Derivation Function 2 – hàm dẫn xuất khóa"),
        ("PII", "Personally Identifiable Information – dữ liệu định danh cá nhân"),
        ("PITR", "Point-in-Time Recovery – khôi phục CSDL theo thời điểm"),
        ("PKCE", "Proof Key for Code Exchange – bảo vệ mã ủy quyền OAuth 2.0"),
        ("RAG", "Retrieval-Augmented Generation – sinh câu trả lời có truy xuất"),
        ("RBAC", "Role-Based Access Control – phân quyền theo vai trò và quyền"),
        ("RCA", "Root Cause Analysis – phân tích nguyên nhân gốc sự cố"),
        ("RED", "Rate, Errors, Duration – chỉ số tốc độ, tỷ lệ lỗi và độ trễ"),
        ("RRF", "Reciprocal Rank Fusion – gộp thứ hạng từ khóa và ngữ nghĩa"),
        ("S3", "Simple Storage Service – giao diện lưu trữ đối tượng (SeaweedFS)"),
        ("SHA-256", "Secure Hash Algorithm 256-bit – hàm băm mật mã 256 bit"),
        ("SKU", "Stock Keeping Unit – đơn vị lưu kho theo biến thể sản phẩm"),
        ("SLO", "Service Level Objective – mục tiêu mức dịch vụ"),
        ("SRE", "Site Reliability Engineering – kỹ thuật độ tin cậy hệ thống"),
        ("SSE", "Server-Sent Events – kênh máy chủ đẩy dữ liệu một chiều"),
        ("SSRF / XSS", "Server-Side Request Forgery / Cross-Site Scripting"),
        ("TTFT", "Time To First Token – thời gian tới token đầu tiên của LLM"),
        ("TXT", "Text Record – bản ghi DNS văn bản xác minh tên miền riêng"),
        ("UC", "Use Case – ca sử dụng"),
        ("VU", "Virtual User – người dùng ảo trong kiểm thử tải k6"),
        ("WAL", "Write-Ahead Log – nhật ký ghi trước của PostgreSQL"),
        ("WCAG", "Web Content Accessibility Guidelines – chuẩn tiếp cận web"),
    ]
    add_styled_table(
        doc,
        headers=["Từ viết tắt", "Thuật ngữ đầy đủ và ý nghĩa ngắn gọn"],
        rows=abbrevs,
        col_widths=[3.3, 12.7],
        align_cols=["L", "L"],
    )

    # 9. Bảng phân công nhiệm vụ & tỷ lệ đóng góp thành viên
    add_front_heading(doc, "PHÂN CÔNG NHIỆM VỤ VÀ TỶ LỆ ĐÓNG GÓP", page_break=True)
    add_para(
        doc,
        "Bảng 0.1 tóm tắt phân công theo dịch vụ và tỷ lệ đóng góp của 05 thành viên.",
        space_after=2,
    )
    member_rows = [
        [m["stt"], f"{m['name']}\n({m['student_id']})", f"{m['role']}: {m['scope']}", m["weight"]]
        for m in GROUP_MEMBERS
    ]
    member_rows.append(["", "Tổng cộng", "Cả nhóm: Tích hợp liên dịch vụ, kiểm thử E2E, tải, chaos và viết báo cáo.", "100%"])
    add_styled_table(
        doc,
        headers=["STT", "Thành viên (Mã SV)", "Phân hệ và phạm vi thực hiện chính", "Tỷ lệ"],
        rows=member_rows,
        col_widths=[1.4, 3.8, 9.2, 1.6],
        table_num="0.1",
        caption="Phân công nhiệm vụ và tỷ lệ đóng góp của các thành viên trong nhóm thực hiện",
        align_cols=["C", "L", "L", "C"],
    )

    # 10. Lời mở đầu
    add_front_heading(doc, "LỜI MỞ ĐẦU", page_break=True)
    add_para(
        doc,
        "Người bán nhỏ và vừa ở Việt Nam thường đứng giữa hai lựa chọn: bán trên sàn tập trung thì khó xây thương "
        "hiệu riêng và bị so giá trực tiếp, còn tự làm website thì phải tự gánh thanh toán, vận chuyển, tồn kho, "
        "bảo mật và chăm sóc khách hàng.",
    )
    add_para(
        doc,
        "Đề tài xây dựng NexusMart – nền tảng thương mại điện tử đa cửa hàng theo kiến trúc Microservice (13 dịch "
        "vụ backend Go/Rust, 11 CSDL PostgreSQL tách biệt và web Next.js 15 làm BFF). Mỗi người bán sau khi duyệt "
        "có một website cửa hàng (storefront) riêng theo tên miền phụ hoặc tên miền riêng, dùng chung đơn hàng, "
        "sổ cái thanh toán VND, vận chuyển, tìm kiếm lai tiếng Việt, Tin nhắn và Trợ lý AI. Hệ thống đang chạy thử "
        "nghiệm bằng Docker Compose trên một máy chủ tại nexusmartai.store (các cổng thanh toán, vận chuyển và DNS "
        "tên miền riêng ở chế độ mock), còn stack giám sát và dịch vụ AIOps (Rust, mặc định dry-run) chạy cục bộ.",
    )
    add_para(
        doc,
        "Báo cáo tập trung vào thiết kế, cài đặt và kết quả kiểm chứng, không trình bày lại lý thuyết phổ thông. "
        "Nội dung gồm 05 chương, Kết luận, Tài liệu tham khảo và 04 Phụ lục:",
    )
    add_bullet(doc, "Bài toán, mục tiêu, phạm vi 100 Use Case (65 Đủ, 27 Một phần, 8 Chưa có mức Thấp), đối tượng và quy trình tổng quát.", bold_prefix="Chương 1 – Tổng quan hệ thống NexusMart: ")
    add_bullet(doc, "Tác nhân, phân quyền (6 vai trò, 56 quyền), yêu cầu, quy tắc nghiệp vụ, sơ đồ Use Case, đặc tả 12 Use Case, biểu đồ hoạt động và tuần tự.", bold_prefix="Chương 2 – Phân tích hệ thống: ")
    add_bullet(doc, "Công nghệ, kiến trúc 13 dịch vụ, 11 CSDL, hợp đồng REST/gRPC/NATS, Checkout Saga, Flash Sale, sổ cái kép, Outbox/DLQ, tách Host, Trợ lý AI, bảo mật và giao diện.", bold_prefix="Chương 3 – Thiết kế hệ thống: ")
    add_bullet(doc, "Môi trường triển khai, kết quả cài đặt các phân hệ (kèm ảnh chụp giao diện) và kết quả kiểm thử chức năng, tải, độ tin cậy, bảo mật và Trợ lý AI.", bold_prefix="Chương 4 – Cài đặt và kiểm thử: ")
    add_bullet(doc, "Đánh giá hoàn thành so với đặc tả, số liệu thực nghiệm, hạn chế (tích hợp còn mock, tải một bản sao, chưa chạy Kubernetes trên prod) và hướng phát triển.", bold_prefix="Chương 5 – Đánh giá kết quả và hướng phát triển: ")
