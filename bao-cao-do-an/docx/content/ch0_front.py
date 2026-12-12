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
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Pt, RGBColor

from config import (
    ACADEMIC_YEAR,
    ADVISOR_NAME,
    CLASS_NAME,
    FACULTY_NAME,
    FONT_MAIN,
    GROUP_MEMBERS,
    MAJOR_NAME,
    REPORT_TYPE,
    REVIEWER_NAME,
    THESIS_SUBTITLE,
    THESIS_TITLE,
    UNIVERSITY_NAME,
)
from docx_helpers import (
    INK_RGB,
    MUTED_RGB,
    PRINT_WIDTH_CM,
    _set_cell_margins,
    _set_cell_width,
    _set_row_cant_split,
    _set_run_font,
    _set_table_width,
    add_bullet,
    add_callout,
    add_front_heading,
    add_lof_field,
    add_lot_field,
    add_para,
    add_styled_table,
    add_toc_field,
    start_front_matter_section,
)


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
    """Vẽ một trang bìa chuẩn PTIT (dùng chung cho Bìa chính và Bìa phụ)."""
    p_uni = doc.add_paragraph()
    p_uni.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_uni.paragraph_format.space_before = Pt(12)
    p_uni.paragraph_format.space_after = Pt(4)
    p_uni.paragraph_format.first_line_indent = Cm(0)
    r_uni = p_uni.add_run(UNIVERSITY_NAME)
    _set_run_font(r_uni, FONT_MAIN, size_pt=14.0, bold=True, color=INK_RGB)

    p_fac = doc.add_paragraph()
    p_fac.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_fac.paragraph_format.space_before = Pt(0)
    p_fac.paragraph_format.space_after = Pt(6)
    p_fac.paragraph_format.first_line_indent = Cm(0)
    r_fac = p_fac.add_run(FACULTY_NAME)
    _set_run_font(r_fac, FONT_MAIN, size_pt=13.5, bold=True, color=INK_RGB)

    p_sep = doc.add_paragraph()
    p_sep.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_sep.paragraph_format.space_before = Pt(0)
    p_sep.paragraph_format.space_after = Pt(36)
    p_sep.paragraph_format.first_line_indent = Cm(0)
    r_sep = p_sep.add_run("─────────────── ★ ───────────────")
    _set_run_font(r_sep, FONT_MAIN, size_pt=12.0, color=MUTED_RGB)

    p_type = doc.add_paragraph()
    p_type.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_type.paragraph_format.space_before = Pt(8)
    p_type.paragraph_format.space_after = Pt(18)
    p_type.paragraph_format.first_line_indent = Cm(0)
    r_type = p_type.add_run(REPORT_TYPE)
    _set_run_font(r_type, FONT_MAIN, size_pt=18.0, bold=True, color=INK_RGB)

    p_lbl = doc.add_paragraph()
    p_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_lbl.paragraph_format.space_before = Pt(4)
    p_lbl.paragraph_format.space_after = Pt(10)
    p_lbl.paragraph_format.first_line_indent = Cm(0)
    r_lbl = p_lbl.add_run("ĐỀ TÀI:")
    _set_run_font(r_lbl, FONT_MAIN, size_pt=13.5, bold=True, color=MUTED_RGB)

    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.paragraph_format.space_before = Pt(4)
    p_title.paragraph_format.space_after = Pt(10)
    p_title.paragraph_format.line_spacing = 1.3
    p_title.paragraph_format.left_indent = Cm(0.5)
    p_title.paragraph_format.right_indent = Cm(0.5)
    p_title.paragraph_format.first_line_indent = Cm(0)
    r_title = p_title.add_run(THESIS_TITLE)
    _set_run_font(r_title, FONT_MAIN, size_pt=16.5, bold=True, color=RGBColor(0x00, 0x00, 0x00))

    if is_inner_cover:
        p_sub = doc.add_paragraph()
        p_sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_sub.paragraph_format.space_before = Pt(2)
        p_sub.paragraph_format.space_after = Pt(28)
        p_sub.paragraph_format.left_indent = Cm(0.8)
        p_sub.paragraph_format.right_indent = Cm(0.8)
        p_sub.paragraph_format.first_line_indent = Cm(0)
        r_sub = p_sub.add_run(f"({THESIS_SUBTITLE})")
        _set_run_font(r_sub, FONT_MAIN, size_pt=12.0, italic=True, color=MUTED_RGB)
    else:
        p_sp = doc.add_paragraph()
        p_sp.paragraph_format.space_after = Pt(34)

    # Bảng thông tin GVHD + Nhóm 5 SV căn gọn giữa trang
    info_rows = [
        ("Giảng viên hướng dẫn:", ADVISOR_NAME),
    ]
    if is_inner_cover:
        info_rows.append(("Giảng viên phản biện:", REVIEWER_NAME))
    for idx, m in enumerate(GROUP_MEMBERS):
        lbl = "Sinh viên thực hiện:" if idx == 0 else ""
        info_rows.append((lbl, f"{m['stt']}. {m['name']} – {m['student_id']}"))
    info_rows.append(("Lớp / Khóa:", CLASS_NAME))
    info_rows.append(("Ngành đào tạo:", MAJOR_NAME))

    tbl = doc.add_table(rows=len(info_rows), cols=2)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(tbl, 14.6)
    _set_borderless_table(tbl)
    for i, (k, v) in enumerate(info_rows):
        row = tbl.rows[i]
        _set_row_cant_split(row)
        c0, c1 = row.cells[0], row.cells[1]
        _set_cell_width(c0, 5.2)
        _set_cell_width(c1, 9.4)
        _set_cell_margins(c0, top=45, bottom=45, left=60, right=60)
        _set_cell_margins(c1, top=45, bottom=45, left=60, right=60)
        p0 = c0.paragraphs[0]
        p0.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p0.paragraph_format.space_after = Pt(0)
        p0.paragraph_format.first_line_indent = Cm(0)
        r0 = p0.add_run(k)
        _set_run_font(r0, FONT_MAIN, size_pt=13.0, bold=True, color=INK_RGB)

        p1 = c1.paragraphs[0]
        p1.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p1.paragraph_format.space_after = Pt(0)
        p1.paragraph_format.first_line_indent = Cm(0)
        r1 = p1.add_run(v)
        _set_run_font(r1, FONT_MAIN, size_pt=13.0, bold=(i == 0), color=INK_RGB)

    p_year = doc.add_paragraph()
    p_year.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_year.paragraph_format.space_before = Pt(64 if not is_inner_cover else 40)
    p_year.paragraph_format.space_after = Pt(0)
    p_year.paragraph_format.first_line_indent = Cm(0)
    r_year = p_year.add_run(ACADEMIC_YEAR)
    _set_run_font(r_year, FONT_MAIN, size_pt=13.5, bold=True, color=INK_RGB)


def _add_assignment_sheet(doc: Document) -> None:
    """Phiếu giao nhiệm vụ đồ án tốt nghiệp chuẩn khung PTIT."""
    add_front_heading(doc, "PHIẾU GIAO NHIỆM VỤ ĐỒ ÁN TỐT NGHIỆP", page_break=False)

    add_para(
        doc,
        f"1. Nhóm sinh viên thực hiện ({len(GROUP_MEMBERS)} thành viên – Ngành {MAJOR_NAME}, Lớp {CLASS_NAME}):",
        indent=False,
        bold_prefix="",
        space_after=4,
    )
    add_styled_table(
        doc,
        headers=["STT", "Họ và tên sinh viên", "Mã sinh viên", "Phân hệ phụ trách chính"],
        rows=[[m["stt"], m["name"], m["student_id"], m["role"]] for m in GROUP_MEMBERS],
        col_widths=[1.1, 4.7, 3.0, 7.2],
        font_size=10.0,
        align_cols=["C", "L", "C", "L"],
    )

    add_para(doc, THESIS_TITLE, indent=False, bold_prefix="2. Tên đề tài: ", space_after=3)
    add_para(
        doc,
        "Xây dựng nền tảng thương mại điện tử đa cửa hàng NexusMart theo kiến trúc Microservice (13 dịch vụ "
        "backend viết bằng Go và Rust, ứng dụng web Next.js làm BFF, 11 cơ sở dữ liệu PostgreSQL tách biệt). "
        "Mỗi người bán có website cửa hàng riêng theo Host. Hệ thống có tìm kiếm lai tiếng Việt, trợ lý AI "
        "dùng RAG với công cụ chạy bằng JWT của người dùng, dịch vụ AIOps, 14 Helm chart (kiểm trên kind) và "
        "các bộ kiểm thử unit, E2E, Playwright, k6, chaos, diễn tập khôi phục.",
        indent=False,
        bold_prefix="3. Nội dung & yêu cầu thực hiện: ",
        space_after=3,
    )

    add_para(
        doc,
        "01 quyển báo cáo đồ án tốt nghiệp; mã nguồn (backend Go/Rust, frontend Next.js, 11 tệp Protobuf, "
        "131 tệp migration SQL, 14 Helm chart), bộ kiểm thử tự động và tài liệu vận hành.",
        indent=False,
        bold_prefix="4. Sản phẩm giao nộp: ",
        space_after=3,
    )
    add_para(doc, "[Điền ngày giao] – [Điền ngày nộp]", indent=False, bold_prefix="5. Thời gian thực hiện: ", space_after=6)

    # Khung chữ ký
    sig = doc.add_table(rows=1, cols=2)
    sig.alignment = WD_TABLE_ALIGNMENT.CENTER
    _set_table_width(sig, PRINT_WIDTH_CM)
    _set_borderless_table(sig)
    _set_row_cant_split(sig.rows[0])
    for idx, (top_txt, sub_txt) in enumerate(
        [
            ("TRƯỞNG BỘ MÔN\n(Ký và ghi rõ họ tên)", "\n\n\n\n............................................"),
            ("GIẢNG VIÊN HƯỚNG DẪN\n(Ký và ghi rõ họ tên)", f"\n\n\n\n{ADVISOR_NAME}"),
        ]
    ):
        c = sig.cell(0, idx)
        _set_cell_width(c, 8.0)
        p = c.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(14)
        p.paragraph_format.first_line_indent = Cm(0)
        r1 = p.add_run(top_txt)
        _set_run_font(r1, FONT_MAIN, size_pt=12.0, bold=True)
        r2 = p.add_run(sub_txt)
        _set_run_font(r2, FONT_MAIN, size_pt=11.5, italic=True)


def _add_evaluation_sheet(doc: Document, heading: str, role_title: str, signer_name: str) -> None:
    """Trang nhận xét của GVHD hoặc GVPB chuẩn mẫu PTIT."""
    add_front_heading(doc, heading, page_break=True)

    criteria = [
        "1. Đánh giá về tinh thần, thái độ làm việc và mức độ hoàn thành tiến độ:",
        "2. Đánh giá về nội dung khoa học, kiến trúc kỹ thuật và sản phẩm thực nghiệm:",
        "3. Đánh giá về hình thức trình bày quyển báo cáo:",
        "4. Những hạn chế, góp ý và câu hỏi bảo vệ (nếu có):",
    ]
    for c_title in criteria:
        p = doc.add_paragraph()
        p.paragraph_format.space_before = Pt(8)
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.first_line_indent = Cm(0)
        r = p.add_run(c_title)
        _set_run_font(r, FONT_MAIN, size_pt=12.5, bold=True, color=INK_RGB)
        for _ in range(4):
            pd = doc.add_paragraph()
            pd.paragraph_format.space_before = Pt(0)
            pd.paragraph_format.space_after = Pt(5)
            pd.paragraph_format.first_line_indent = Cm(0)
            rd = pd.add_run("." * 108)
            _set_run_font(rd, FONT_MAIN, size_pt=12.0, color=MUTED_RGB)

    p_score = doc.add_paragraph()
    p_score.paragraph_format.space_before = Pt(12)
    p_score.paragraph_format.space_after = Pt(18)
    p_score.paragraph_format.first_line_indent = Cm(0)
    rs = p_score.add_run("Kết luận (Đề nghị cho bảo vệ / Không cho bảo vệ): ....................................................   Điểm đánh giá: ....... / 10")
    _set_run_font(rs, FONT_MAIN, size_pt=12.5, bold=True, color=INK_RGB)

    p_sign = doc.add_paragraph()
    p_sign.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p_sign.paragraph_format.right_indent = Cm(1.0)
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
    # 1. Bìa chính & Bìa phụ (trong Section 0 - có khung viền đôi PTIT, không số trang)
    _render_single_cover(doc, is_inner_cover=False)
    doc.add_page_break()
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
        f"Nhóm xin cảm ơn {ADVISOR_NAME} đã định hướng bài toán, theo dõi các mốc thiết kế và góp ý về "
        "tính thực tiễn, bảo mật và cách đánh giá bằng số liệu cho NexusMart.",
    )
    add_para(
        doc,
        "Nhóm cũng cảm ơn gia đình và bạn bè đã động viên trong thời gian thực hiện đồ án. Phạm vi đề tài "
        "rộng và thời gian có hạn nên báo cáo khó tránh khỏi thiếu sót; nhóm mong nhận được góp ý của Hội "
        "đồng để tiếp tục hoàn thiện hệ thống.",
    )
    p_sig = doc.add_paragraph()
    p_sig.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    p_sig.paragraph_format.space_before = Pt(20)
    p_sig.paragraph_format.right_indent = Cm(0.8)
    p_sig.paragraph_format.first_line_indent = Cm(0)
    r_s = p_sig.add_run("Hà Nội, tháng ..... năm 2026\nNhóm sinh viên thực hiện")
    _set_run_font(r_s, FONT_MAIN, size_pt=12.5, italic=True, bold=True)

    # 5. Mục lục (TOC động)
    add_front_heading(doc, "MỤC LỤC", page_break=True)
    add_toc_field(doc)

    # 6. Danh mục hình ảnh (LOF động)
    add_front_heading(doc, "DANH MỤC HÌNH ẢNH", page_break=True)
    add_lof_field(doc)

    # 7. Danh mục bảng biểu (LOT động)
    add_front_heading(doc, "DANH MỤC BẢNG BIỂU", page_break=True)
    add_lot_field(doc)

    # 8. Danh mục các từ viết tắt
    add_front_heading(doc, "DANH MỤC CÁC TỪ VIẾT TẮT", page_break=True)
    abbrevs = [
        ("ACID", "Atomicity, Consistency, Isolation, Durability", "Bốn tính chất bảo đảm toàn vẹn giao dịch cơ sở dữ liệu"),
        ("ADR", "Architecture Decision Record", "Hồ sơ ghi lại một quyết định kiến trúc (thư mục docs/adr)"),
        ("AES-GCM", "Advanced Encryption Standard – Galois/Counter Mode", "Mã hoá đối xứng có xác thực, dùng cho số tài khoản ngân hàng"),
        ("AIOps", "Artificial Intelligence for IT Operations", "Dùng thống kê và AI để giám sát, phân tích và khắc phục sự cố vận hành"),
        ("API", "Application Programming Interface", "Giao diện lập trình ứng dụng"),
        ("BFF", "Backend for Frontend", "Lớp API phía web: giữ cookie phiên, xác định cửa hàng theo Host, gọi API Gateway"),
        ("BOLA / IDOR", "Broken Object Level Authorization / Insecure Direct Object Reference", "Lỗ hổng cho phép truy cập tài nguyên của người dùng hoặc cửa hàng khác"),
        ("CI/CD", "Continuous Integration / Continuous Deployment", "Tích hợp liên tục và triển khai liên tục"),
        ("COD", "Cash On Delivery", "Thanh toán tiền mặt khi nhận hàng"),
        ("CSDL", "Cơ sở dữ liệu", "Viết tắt tiếng Việt dùng trong báo cáo"),
        ("CSKH", "Chăm sóc khách hàng", "Nhân viên xử lý phiếu hỗ trợ và khiếu nại"),
        ("CSRF", "Cross-Site Request Forgery", "Tấn công giả mạo yêu cầu từ trang khác"),
        ("CSV", "Comma-Separated Values", "Tệp dữ liệu dạng bảng, dùng để nhập sản phẩm hàng loạt"),
        ("DLQ", "Dead-Letter Queue", "Hàng đợi chứa thông điệp xử lý thất bại sau khi hết số lần thử lại"),
        ("DNS", "Domain Name System", "Hệ thống tên miền; bản ghi TXT/CNAME dùng để xác minh tên miền riêng"),
        ("E2E", "End-to-End", "Kiểm thử đầu-cuối qua API hoặc trình duyệt trên stack chạy thật"),
        ("ERD", "Entity Relationship Diagram", "Sơ đồ thực thể – liên kết"),
        ("EWMA", "Exponentially Weighted Moving Average", "Trung bình trượt có trọng số mũ, dùng phát hiện bất thường"),
        ("gRPC", "gRPC Remote Procedure Call", "Giao thức gọi thủ tục từ xa qua HTTP/2 và Protobuf"),
        ("HMAC", "Hash-based Message Authentication Code", "Mã xác thực thông điệp bằng khoá bí mật, dùng kiểm webhook"),
        ("HNSW", "Hierarchical Navigable Small World", "Chỉ mục đồ thị tìm láng giềng gần đúng cho vector (pgvector)"),
        ("HPA", "Horizontal Pod Autoscaler", "Tự tăng giảm số bản sao Pod theo tải trên Kubernetes"),
        ("HTTP", "Hypertext Transfer Protocol", "Giao thức truyền tải siêu văn bản"),
        ("JSON", "JavaScript Object Notation", "Định dạng dữ liệu dạng văn bản"),
        ("JWT", "JSON Web Token", "Mã thông báo xác thực có chữ ký số (Ed25519 trong NexusMart)"),
        ("K8s", "Kubernetes", "Hệ thống điều phối container"),
        ("KYC", "Know Your Customer", "Xác minh danh tính và hồ sơ người bán trước khi mở cửa hàng"),
        ("LLM", "Large Language Model", "Mô hình ngôn ngữ lớn dùng cho trợ lý AI"),
        ("MVCC", "Multi-Version Concurrency Control", "Cơ chế nhiều phiên bản của PostgreSQL, cho phép sao lưu nhất quán khi hệ thống đang chạy"),
        ("NATS", "NATS JetStream", "Hệ thống thông điệp có lưu bền, dùng cho sự kiện giữa các dịch vụ"),
        ("NFR", "Non-Functional Requirement", "Yêu cầu phi chức năng"),
        ("OAuth", "Open Authorization", "Chuẩn uỷ quyền, dùng cho đăng nhập bằng tài khoản bên thứ ba"),
        ("OTel", "OpenTelemetry", "Chuẩn thu thập log, metric và trace phân tán"),
        ("OTP", "One-Time Password", "Mã xác thực dùng một lần, có thời hạn ngắn"),
        ("PDF", "Portable Document Format", "Định dạng tài liệu, dùng cho nhãn vận đơn"),
        ("PII", "Personally Identifiable Information", "Dữ liệu định danh cá nhân, cần che trong log, DLQ và prompt"),
        ("PITR", "Point-in-Time Recovery", "Khôi phục CSDL về một thời điểm bất kỳ nhờ lưu WAL liên tục"),
        ("QR", "Quick Response code", "Mã vạch hai chiều, dùng cho thanh toán VietQR"),
        ("RAG", "Retrieval-Augmented Generation", "Truy xuất dữ liệu liên quan rồi mới cho LLM sinh câu trả lời"),
        ("RBAC", "Role-Based Access Control", "Phân quyền theo vai trò và tập quyền (capability)"),
        ("RCA", "Root Cause Analysis", "Phân tích nguyên nhân gốc của sự cố"),
        ("RED", "Rate, Errors, Duration", "Ba chỉ số giám sát: số yêu cầu, tỷ lệ lỗi, độ trễ"),
        ("REST", "Representational State Transfer", "Kiểu thiết kế API trên HTTP"),
        ("RPC", "Remote Procedure Call", "Lời gọi thủ tục từ xa"),
        ("RRF", "Reciprocal Rank Fusion", "Cách gộp thứ hạng của tìm kiếm từ khoá và tìm kiếm ngữ nghĩa"),
        ("S3", "Simple Storage Service", "Giao diện lưu trữ đối tượng; SeaweedFS tương thích giao diện này"),
        ("SKU", "Stock Keeping Unit", "Đơn vị lưu kho, ứng với một tổ hợp biến thể (màu, cỡ) của sản phẩm"),
        ("SLO", "Service Level Objective", "Mục tiêu mức dịch vụ, làm căn cứ cảnh báo"),
        ("SQL", "Structured Query Language", "Ngôn ngữ truy vấn CSDL quan hệ"),
        ("SRE", "Site Reliability Engineering", "Kỹ sư vận hành, bảo đảm độ tin cậy hệ thống"),
        ("SSE", "Server-Sent Events", "Kênh máy chủ đẩy dữ liệu một chiều (trả lời của trợ lý AI, trạng thái VietQR)"),
        ("SSRF / XSS", "Server-Side Request Forgery / Cross-Site Scripting", "Hai nhóm lỗ hổng web cần chặn ở URL và nội dung giao diện"),
        ("TLS", "Transport Layer Security", "Mã hoá kênh truyền"),
        ("TTFT", "Time To First Token", "Thời gian đến khi trợ lý AI trả về token đầu tiên"),
        ("TTL", "Time To Live", "Thời gian sống của một khoá hoặc bản ghi tạm"),
        ("UC", "Use Case", "Ca sử dụng"),
        ("URL", "Uniform Resource Locator", "Địa chỉ tài nguyên web"),
        ("UUID", "Universally Unique Identifier", "Mã định danh 128 bit"),
        ("VND", "Việt Nam Đồng", "Đơn vị tiền; lưu bằng số nguyên int64"),
        ("WAL", "Write-Ahead Log", "Nhật ký ghi trước của PostgreSQL"),
        ("WCAG", "Web Content Accessibility Guidelines", "Hướng dẫn khả năng tiếp cận, gồm yêu cầu độ tương phản màu"),
        ("WS", "WebSocket", "Kết nối hai chiều thời gian thực, dùng cho chat"),
    ]
    add_styled_table(
        doc,
        headers=["Từ viết tắt", "Thuật ngữ đầy đủ", "Giải thích ngắn gọn trong ngữ cảnh NexusMart"],
        rows=abbrevs,
        col_widths=[2.6, 5.6, 7.8],
        font_size=10.5,
        align_cols=["L", "L", "L"],
    )

    # 9. Bảng phân công nhiệm vụ & tỷ lệ đóng góp thành viên
    add_front_heading(doc, "BẢNG PHÂN CÔNG NHIỆM VỤ VÀ TỶ LỆ ĐÓNG GÓP THÀNH VIÊN", page_break=True)
    add_para(
        doc,
        "NexusMart gồm 13 dịch vụ backend, ứng dụng web đa cửa hàng, hạ tầng triển khai và giám sát, cùng "
        "các bộ kiểm thử tự động. Nhóm 05 sinh viên chia phạm vi theo dịch vụ; các phần giao nhau được chốt "
        "trước bằng hợp đồng giao tiếp (Protobuf, REST, sự kiện NATS). Bảng 0.1 ghi phạm vi và tỷ lệ đóng góp.",
    )
    member_rows = [
        [m["stt"], f"{m['name']}\n({m['student_id']})", m["role"], m["scope"], m["weight"]]
        for m in GROUP_MEMBERS
    ]
    member_rows.append(["", "Tổng cộng", "Cả nhóm", "Tích hợp giữa các dịch vụ, kiểm thử E2E, tải, chaos và viết báo cáo.", "100%"])
    add_styled_table(
        doc,
        headers=["STT", "Thành viên (Mã SV)", "Phân hệ phụ trách", "Phạm vi thiết kế, cài đặt và kiểm thử chi tiết", "Tỷ lệ"],
        rows=member_rows,
        col_widths=[1.0, 3.3, 3.2, 7.2, 1.3],
        table_num="0.1",
        caption="Phân công nhiệm vụ và tỷ lệ đóng góp của các thành viên trong nhóm thực hiện",
        font_size=10.5,
        align_cols=["C", "L", "L", "L", "C"],
    )

    # 10. Lời mở đầu
    add_front_heading(doc, "LỜI MỞ ĐẦU", page_break=True)
    add_para(
        doc,
        "Người bán nhỏ và vừa ở Việt Nam đang đứng giữa hai lựa chọn. Bán trên sàn tập trung thì khó xây "
        "thương hiệu riêng, bị so giá ngay trên trang sản phẩm và không nắm được dữ liệu khách hàng. Tự làm "
        "website thì phải tự lo thanh toán, vận chuyển, tồn kho, bảo mật và chăm sóc khách hàng, vượt quá "
        "nguồn lực kỹ thuật của phần lớn cửa hàng.",
    )
    add_para(
        doc,
        "Đề tài xây dựng NexusMart, một nền tảng thương mại điện tử đa cửa hàng theo kiến trúc Microservice. "
        "Mỗi người bán sau khi được duyệt có một website cửa hàng (storefront) riêng trên tên miền phụ hoặc "
        "tên miền riêng, và dùng chung các dịch vụ xác thực, đơn hàng, sổ cái thanh toán VND, vận chuyển nội "
        "địa, tìm kiếm tiếng Việt, chat và trợ lý AI. Về vận hành, hệ thống thu đủ log, metric, trace và có "
        "dịch vụ AIOps viết bằng Rust để phát hiện bất thường, gợi ý nguyên nhân gốc và đề xuất khắc phục ở "
        "chế độ chạy thử (dry-run).",
    )
    add_para(
        doc,
        "Báo cáo tập trung vào thiết kế, cài đặt và kết quả kiểm thử của NexusMart, không trình bày lại lý "
        "thuyết phổ thông. Nội dung gồm 05 chương, phần Kết luận, Tài liệu tham khảo và 04 Phụ lục:",
    )
    add_bullet(doc, "Bài toán, mục tiêu, phạm vi 100 Use Case, đối tượng sử dụng và quy trình tổng quát.", bold_prefix="Chương I – Tổng quan hệ thống NexusMart: ")
    add_bullet(doc, "Tác nhân, phân quyền (6 vai trò, 56 quyền), yêu cầu chức năng và phi chức năng, quy tắc nghiệp vụ, sơ đồ Use Case, đặc tả 12 Use Case chính, biểu đồ hoạt động và tuần tự.", bold_prefix="Chương II – Phân tích hệ thống: ")
    add_bullet(doc, "Công nghệ, kiến trúc 13 dịch vụ, dữ liệu trên 11 CSDL, hợp đồng REST/gRPC/NATS, các cơ chế Checkout Saga, Flash Sale, sổ cái ghi kép, Outbox/DLQ, tách dữ liệu theo Host, trợ lý AI, bảo mật, triển khai và giao diện.", bold_prefix="Chương III – Thiết kế hệ thống: ")
    add_bullet(doc, "Môi trường triển khai, kết quả cài đặt từng phân hệ (kèm vị trí ảnh giao diện) và kết quả kiểm thử chức năng, tích hợp, tải, độ tin cậy, bảo mật và trợ lý AI.", bold_prefix="Chương IV – Cài đặt và kiểm thử: ")
    add_bullet(doc, "Mức hoàn thành so với đặc tả, đánh giá số liệu, các hạn chế (tích hợp còn mock, ngưỡng tải khi chạy một bản sao, chưa chạy trên cloud) và hướng phát triển.", bold_prefix="Chương V – Đánh giá kết quả và hướng phát triển: ")
