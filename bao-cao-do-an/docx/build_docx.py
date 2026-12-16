"""
Script tổng hợp biên dịch Báo cáo Đồ án Tốt nghiệp NexusMart ra file Word (.docx).

Cách chạy nhanh:
    python build_docx.py                    # Dựng lại Quyen_DATN_NexusMart_TS_Le_Van_Vinh.docx từ 20 PNG hiện có (~1-2 giây)
    python build_docx.py --render-diagrams  # Vẽ lại toàn bộ 20 sơ đồ SVG->PNG trước khi dựng DOCX

Cấu trúc modular dễ chỉnh sửa:
    - config.py                     : Thông tin bìa, GVHD, 5 thành viên, màu sắc, đường dẫn.
    - diagrams_ch1_ch2.py           : 13 sơ đồ Chương I & II (Visual Paradigm style).
    - diagrams_ch3.py               : 7 sơ đồ Chương III (Visual Paradigm style).
    - content/ch0_front.py          : Bìa chính/phụ, Phiếu NV, Nhận xét, Cảm ơn, TOC/LOF/LOT, Từ viết tắt, Phân công, Lời mở đầu.
    - content/ch1_overview.py       : Chương I – Tổng quan hệ thống NexusMart.
    - content/ch2_analysis.py       : Chương II – Phân tích hệ thống (12 sơ đồ UML + 12 đặc tả UC 9 dòng).
    - content/ch3_design.py         : Chương III – Thiết kế hệ thống (7 sơ đồ + 16 bảng CSDL 4 cột + 4 khung UI).
    - content/ch4_impl_test.py      : Chương IV – Cài đặt và kiểm thử (10 khung ảnh + số liệu định lượng).
    - content/ch5_eval_appendix.py  : Chương V + Kết luận + Tài liệu tham khảo + Phụ lục A–D (100 Use Case).
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from config import OUTPUT_DOCX
from content.ch0_front import build_front_matter
from content.ch1_overview import build_chapter_1
from content.ch2_analysis import build_chapter_2
from content.ch3_design import build_chapter_3
from content.ch4_impl_test import build_chapter_4
from content.ch5_eval_appendix import build_chapter_5_and_ending
from docx_helpers import create_ptit_document, start_body_section, sync_table_grids


def update_word_toc_via_com(docx_path: Path, export_pdf: Path | None = None) -> int | None:
    """
    Dùng Microsoft Word COM (nếu máy Windows đã cài Word) để tự động cập nhật
    Mục lục, Danh mục hình ảnh và Danh mục bảng biểu với số trang chính xác.
    """
    if sys.platform != "win32":
        return None
    pdf_cmd = f'$doc.ExportAsFixedFormat("{export_pdf}", 17)' if export_pdf else ""
    ps_script = f'''
$word = $null
try {{
    $word = New-Object -ComObject Word.Application
    $word.Visible = $false
    $word.DisplayAlerts = 0
    $word.AutomationSecurity = 3
    $doc = $word.Documents.Open("{docx_path}", $false, $false, $false)
    # TOC 1-3 (-20..-22) và Table of Figures (-36). LineSpacing tính bằng point nên phải quy đổi từ số dòng.
    foreach ($stId in @(-20, -21, -22, -36)) {{
        $st = $doc.Styles.Item($stId)
        $st.Font.Name = "Times New Roman"
        $st.Font.Size = 11.5
        $st.ParagraphFormat.LineSpacingRule = 5
        $st.ParagraphFormat.LineSpacing = $word.LinesToPoints(1.15)
        $st.ParagraphFormat.SpaceBefore = 0
        $st.ParagraphFormat.SpaceAfter = 2
    }}
    $doc.Repaginate()
    for ($i = 1; $i -le $doc.TablesOfContents.Count; $i++) {{
        $doc.TablesOfContents.Item($i).Update()
    }}
    $doc.Repaginate()
    for ($i = 1; $i -le $doc.TablesOfContents.Count; $i++) {{
        $doc.TablesOfContents.Item($i).UpdatePageNumbers()
    }}
    $pages = $doc.ComputeStatistics(2)
    $doc.Save()
    {pdf_cmd}
    Write-Output "WORD_PAGES:$pages"
    $doc.Close(0)
}} catch {{
    Write-Output "WORD_SKIP:$($_.Exception.Message)"
}} finally {{
    if ($word) {{
        $word.Quit(0)
        [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
        [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    }}
}}
'''
    res = subprocess.run(
        ["powershell", "-NoProfile", "-Command", ps_script],
        capture_output=True,
        text=True,
        timeout=400,
    )
    for line in res.stdout.splitlines():
        if line.startswith("WORD_PAGES:"):
            return int(line.split(":", 1)[1].strip())
    return None


def build_report(render_diagrams: bool = False, update_word_fields: bool = True, export_pdf: Path | None = None) -> tuple[Path, int | None]:
    if render_diagrams:
        import render_diagrams as rd
        rd.main()

    # Chỉ bật cờ nhắc updateFields khi không tự động cập nhật qua Word COM
    doc = create_ptit_document(prompt_update_fields=not update_word_fields)

    # Phần đầu quyển (Section 0: Bìa đôi có khung; Section 1: Số trang La Mã i, ii...)
    build_front_matter(doc)

    # Thân báo cáo (Section 2: Số trang Ả Rập bắt đầu lại từ 1)
    start_body_section(doc)
    build_chapter_1(doc)
    build_chapter_2(doc)
    build_chapter_3(doc)
    build_chapter_4(doc)
    build_chapter_5_and_ending(doc)

    sync_table_grids(doc)
    OUTPUT_DOCX.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(OUTPUT_DOCX))

    pages = None
    if update_word_fields:
        pages = update_word_toc_via_com(OUTPUT_DOCX, export_pdf=export_pdf)
    return OUTPUT_DOCX, pages


def main() -> None:
    parser = argparse.ArgumentParser(description="Biên dịch Báo cáo ĐATN NexusMart (.docx)")
    parser.add_argument(
        "--render-diagrams",
        action="store_true",
        help="Render lại toàn bộ 20 sơ đồ SVG -> PNG trước khi tạo file DOCX.",
    )
    parser.add_argument(
        "--no-word-update",
        action="store_true",
        help="Bỏ qua bước gọi Microsoft Word COM cập nhật số trang Mục lục/LOF/LOT.",
    )
    parser.add_argument(
        "--export-pdf",
        type=Path,
        default=None,
        help="(Tùy chọn) Đường dẫn xuất kèm bản PDF từ Word để kiểm tra trang in.",
    )
    args = parser.parse_args()
    out, pages = build_report(
        render_diagrams=args.render_diagrams,
        update_word_fields=not args.no_word_update,
        export_pdf=args.export_pdf,
    )
    page_info = f", {pages} trang A4 thực tế" if pages else ""
    print(f"[OK] Đã tạo báo cáo: {out} ({out.stat().st_size / 1024:.1f} KB{page_info})")


if __name__ == "__main__":
    main()
