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
    _set_run_font(r_title, FONT_MAIN, size_pt=16.5, bold=True, color=RGBColor(0x0F, 0x2D, 0x52))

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
        "Xây dựng nền tảng thương mại điện tử đa cửa hàng (NexusMart) theo kiến trúc Microservice (13 dịch vụ "
        "backend Go/Rust + Web Next.js BFF, 10 CSDL PostgreSQL độc lập), mỗi người bán có storefront riêng theo "
        "Host; tích hợp tìm kiếm lai tiếng Việt, Trợ lý AI/RAG có kiểm soát quyền bằng JWT user, AIOps Rust, "
        "14 Helm Chart (kind) và bộ kiểm thử đa tầng (Unit, E2E, Playwright, k6, Chaos, Restore Drill).",
        indent=False,
        bold_prefix="3. Nội dung & yêu cầu thực hiện: ",
        space_after=3,
    )

    add_para(
        doc,
        "01 quyển báo cáo đồ án tốt nghiệp; mã nguồn hoàn chỉnh (backend Go/Rust, frontend Next.js, "
        "11 file Protobuf, 104 migration SQL, 14 Helm Chart, bộ kiểm thử tự động & tài liệu vận hành).",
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
        "xin gửi lời cảm ơn chân thành và sâu sắc nhất đến Ban Giám đốc Học viện Công nghệ Bưu chính "
        "Viễn thông cùng toàn thể quý thầy cô Khoa Công nghệ Thông tin 1 đã tận tình giảng dạy, truyền đạt "
        "nền tảng kiến thức vững chắc và tạo mọi điều kiện thuận lợi trong suốt quá trình học tập tại trường.",
    )
    add_para(
        doc,
        f"Nhóm đặc biệt gửi lời tri ân sâu sắc tới {ADVISOR_NAME}, người đã trực tiếp định hướng bài toán, "
        "theo sát từng mốc thiết kế kiến trúc, góp ý khắt khe về tính thực tiễn, bảo mật và phương pháp "
        "đánh giá định lượng để sản phẩm NexusMart hoàn thiện với chất lượng cao nhất.",
    )
    add_para(
        doc,
        "Nhóm cũng xin cảm ơn gia đình và bạn bè đã luôn đồng hành, động viên và hỗ trợ về tinh thần trong "
        "suốt thời gian nghiên cứu, triển khai và kiểm thử hệ thống. Do phạm vi của một nền tảng thương mại "
        "điện tử phân tán tích hợp AI rất rộng và thời gian có hạn, báo cáo chắc chắn không tránh khỏi những "
        "thiếu sót nhất định; nhóm rất mong nhận được những ý kiến đóng góp quý báu từ Hội đồng bảo vệ để "
        "tiếp tục hoàn thiện hệ thống trong tương lai.",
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
        ("ACID", "Atomicity, Consistency, Isolation, Durability", "Bốn tính chất đảm bảo toàn vẹn giao dịch cơ sở dữ liệu"),
        ("ADR", "Architecture Decision Record", "Hồ sơ ghi nhận quyết định kiến trúc hệ thống"),
        ("AES-GCM", "Advanced Encryption Standard – Galois/Counter Mode", "Thuật toán mã hóa đối xứng có xác thực toàn vẹn dữ liệu"),
        ("AIOps", "Artificial Intelligence for IT Operations", "Ứng dụng phân tích thống kê và AI vào giám sát, tự khắc phục hệ thống"),
        ("API", "Application Programming Interface", "Giao diện lập trình ứng dụng"),
        ("BFF", "Backend for Frontend", "Lớp trung gian phía Web xử lý cookie phiên, cô lập Host và chuyển tiếp API"),
        ("BOLA / IDOR", "Broken Object Level Authorization / Insecure Direct Object Reference", "Lỗ hổng truy cập trái phép tài nguyên thuộc người dùng/cửa hàng khác"),
        ("CI/CD", "Continuous Integration / Continuous Deployment", "Tích hợp liên tục và triển khai liên tục"),
        ("COD", "Cash On Delivery", "Hình thức thanh toán tiền mặt khi nhận hàng"),
        ("CORS / CSRF", "Cross-Origin Resource Sharing / Cross-Site Request Forgery", "Cơ chế kiểm soát nguồn gốc yêu cầu và phòng chống giả mạo yêu cầu liên trang"),
        ("CSKH", "Chăm sóc khách hàng", "Bộ phận hỗ trợ xử lý phiếu chuyển tiếp và khiếu nại người dùng"),
        ("DLQ", "Dead-Letter Queue", "Hàng đợi chứa thông điệp xử lý thất bại sau khi hết số lần thử lại"),
        ("ERD", "Entity Relationship Diagram", "Biểu đồ thực thể – liên kết thiết kế cơ sở dữ liệu"),
        ("EWMA", "Exponentially Weighted Moving Average", "Trung bình trượt có trọng số hàm mũ dùng phát hiện bất thường"),
        ("GMV", "Gross Merchandise Value", "Tổng giá trị hàng hóa giao dịch qua nền tảng"),
        ("gRPC", "Google Remote Procedure Call", "Giao thức gọi thủ tục từ xa hiệu năng cao qua HTTP/2 và Protobuf"),
        ("HMAC", "Hash-based Message Authentication Code", "Mã xác thực thông điệp bằng khóa bí mật dùng xác minh Webhook"),
        ("HNSW", "Hierarchical Navigable Small World", "Chỉ mục đồ thị xấp xỉ láng giềng gần nhất cho truy vấn vector (pgvector)"),
        ("HPA", "Horizontal Pod Autoscaler", "Cơ chế tự động mở rộng số bản sao Pod theo tải trên Kubernetes"),
        ("JWT", "JSON Web Token", "Chuỗi mã thông báo xác thực ký số bất đối xứng Ed25519"),
        ("K8s", "Kubernetes", "Hệ thống điều phối và tự động hóa triển khai container"),
        ("KYC", "Know Your Customer", "Quy trình định danh và xét duyệt hồ sơ người bán trước khi mở gian hàng"),
        ("LLM", "Large Language Model", "Mô hình ngôn ngữ lớn dùng cho Trợ lý AI và phân tích nguyên nhân gốc RCA"),
        ("NATS", "NATS JetStream", "Hệ thống hàng đợi thông điệp bền vững hỗ trợ truyền phát hướng sự kiện"),
        ("OTel", "OpenTelemetry", "Chuẩn thu thập log, metric và distributed trace trên toàn hệ thống phân tán"),
        ("OTP", "One-Time Password", "Mã xác thực dùng một lần có thời hạn ngắn (đăng ký, đổi email, khai báo NH)"),
        ("PII", "Personally Identifiable Information", "Dữ liệu định danh cá nhân cần che ẩn trong log, DLQ và prompt gửi AI"),
        ("PITR", "Point-in-Time Recovery", "Phục hồi cơ sở dữ liệu về một mốc thời điểm bất kỳ bằng WAL liên tục"),
        ("RAG", "Retrieval-Augmented Generation", "Kỹ thuật truy xuất ngữ cảnh thực trước khi sinh câu trả lời từ AI"),
        ("RBAC", "Role-Based Access Control", "Kiểm soát truy cập dựa trên vai trò và tập quyền chi tiết (capabilities)"),
        ("RCA", "Root Cause Analysis", "Phân tích nguyên nhân gốc rễ sự cố vận hành"),
        ("RED", "Rate, Errors, Duration", "Bộ ba chỉ số giám sát tốc độ yêu cầu, tỷ lệ lỗi và độ trễ dịch vụ"),
        ("RRF", "Reciprocal Rank Fusion", "Thuật toán hợp nhất thứ hạng giữa tìm kiếm từ khóa và tìm kiếm ngữ nghĩa"),
        ("SKU", "Stock Keeping Unit", "Đơn vị lưu kho ứng với từng tổ hợp biến thể (màu sắc, kích cỡ) của sản phẩm"),
        ("SLO", "Service Level Objective", "Mục tiêu mức độ dịch vụ làm căn cứ cảnh báo vận hành"),
        ("SSE", "Server-Sent Events", "Kênh đẩy dữ liệu một chiều thời gian thực từ máy chủ (AI streaming, VietQR)"),
        ("SSRF / XSS", "Server-Side Request Forgery / Cross-Site Scripting", "Hai nhóm lỗ hổng bảo mật web trọng yếu cần kiểm soát trên URL và template"),
        ("TTFT", "Time To First Token", "Thời gian phản hồi token đầu tiên của Trợ lý AI qua SSE"),
        ("WCAG", "Web Content Accessibility Guidelines", "Tiêu chuẩn khả năng tiếp cận và độ tương phản màu sắc giao diện Web"),
        ("WS", "WebSocket", "Giao thức kết nối song công thời gian thực phục vụ phân hệ Chat"),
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
        "Đề tài NexusMart có quy mô kiến trúc gồm 13 dịch vụ backend, ứng dụng Web BFF đa cửa hàng, "
        "hạ tầng Kubernetes/Observability và bộ kiểm thử tự động nhiều tầng. Để bảo đảm tiến độ, tính "
        "chuyên sâu kỹ thuật và sự phối hợp đồng bộ theo chuẩn hợp đồng giao tiếp (Protobuf/REST/NATS), "
        "nhóm 05 sinh viên phân chia phạm vi phụ trách và tỷ lệ đóng góp như Bảng 0.1 dưới đây.",
    )
    member_rows = [
        [m["stt"], f"{m['name']}\n({m['student_id']})", m["role"], m["scope"], m["weight"]]
        for m in GROUP_MEMBERS
    ]
    member_rows.append(["", "Tổng cộng", "05 thành viên phối hợp tích hợp toàn hệ thống", "Tích hợp liên dịch vụ, kiểm thử E2E/tải/Chaos và hoàn thiện báo cáo.", "100%"])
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
        "Sự phát triển mạnh mẽ của thương mại điện tử tại Việt Nam đặt các doanh nghiệp bán lẻ vừa và nhỏ "
        "trước một bài toán thực tế: nếu chỉ phụ thuộc vào các sàn giao dịch tập trung, người bán khó xây "
        "dựng bản sắc thương hiệu riêng, bị cạnh tranh trực tiếp về giá ngay trên trang sản phẩm và khó "
        "kiểm soát dữ liệu khách hàng; ngược lại, nếu tự đầu tư xây dựng website bán hàng độc lập từ đầu, "
        "chi phí vận hành hạ tầng thanh toán, vận chuyển, tồn kho, bảo mật và chăm sóc khách hàng lại vượt "
        "quá nguồn lực kỹ thuật của phần lớn cửa hàng.",
    )
    add_para(
        doc,
        "Xuất phát từ bài toán đó, đề tài xây dựng nền tảng thương mại điện tử đa cửa hàng NexusMart theo "
        "kiến trúc Microservice, cho phép mỗi người bán đăng ký, xét duyệt và vận hành một website cửa hàng "
        "(storefront) độc lập gắn với tên miền phụ hoặc tên miền riêng, đồng thời dùng chung hạ tầng lõi "
        "về xác thực, đơn hàng, sổ cái thanh toán VND, vận chuyển nội địa, tìm kiếm tiếng Việt, chat thời "
        "gian thực và Trợ lý AI tư vấn theo từng gian hàng. Ở tầng vận hành, hệ thống được trang bị đầy đủ "
        "khả năng quan sát (Observability) cùng động cơ giám sát thông minh (AIOps) viết bằng Rust nhằm phát "
        "hiện sớm bất thường, phân tích nguyên nhân gốc rễ và đề xuất khắc phục an toàn.",
    )
    add_para(
        doc,
        "Quyển báo cáo tập trung vào các phần thiết kế cốt lõi, cài đặt thực tế và kết quả kiểm chứng định "
        "lượng của NexusMart, tránh lan man lý thuyết phổ thông. Nội dung được tổ chức thành 05 chương chính "
        "cùng phần Kết luận, Tài liệu tham khảo và 04 Phụ lục tra cứu chi tiết:",
    )
    add_bullet(doc, "Trình bày bài toán đa cửa hàng độc lập, mục tiêu, phạm vi 100 Use Case, đối tượng sử dụng và quy trình tổng quát.", bold_prefix="Chương I – Tổng quan hệ thống NexusMart: ")
    add_bullet(doc, "Đặc tả tác nhân, phân quyền RBAC 6 vai trò / 56 quyền, yêu cầu chức năng/phi chức năng, quy tắc nghiệp vụ, sơ đồ Use Case, đặc tả 12 Use Case cốt lõi cùng các biểu đồ hoạt động và tuần tự trọng yếu.", bold_prefix="Chương II – Phân tích hệ thống: ")
    add_bullet(doc, "Trình bày lựa chọn công nghệ tập trung, kiến trúc 13 microservice, mô hình dữ liệu 10 CSDL độc lập, hợp đồng REST/gRPC/NATS, thiết kế 4 cơ chế kỹ thuật lõi (Checkout Saga, Flash Sale Lua, Sổ cái ghi kép Rust, Outbox/DLQ), cô lập đa cửa hàng theo Host, Trợ lý AI/RAG có guardrail, bảo mật, triển khai K8s/Helm và thiết kế giao diện.", bold_prefix="Chương III – Thiết kế hệ thống: ")
    add_bullet(doc, "Trình bày môi trường dựng stack, kết quả cài đặt các phân hệ chính kèm khung ảnh chụp màn hình và toàn bộ kết quả kiểm thử chức năng, tích hợp, chịu tải k6, độ tin cậy, bảo mật và AI.", bold_prefix="Chương IV – Cài đặt và kiểm thử: ")
    add_bullet(doc, "Tổng hợp mức độ hoàn thành so với đặc tả, đánh giá số liệu thực nghiệm, nêu thẳng thắn các hạn chế thực tế (tích hợp mock, ngưỡng tải đơn replica, hạ tầng cloud) và đề xuất hướng phát triển tiếp theo.", bold_prefix="Chương V – Đánh giá kết quả và hướng phát triển: ")
