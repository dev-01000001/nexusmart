#!/usr/bin/env python3
"""Unit tests for import_vn_legacy_mappings.py using minimal synthetic XLSX archives."""

import io
import os
import tempfile
import unittest
import xml.sax.saxutils as saxutils
import zipfile

import import_vn_legacy_mappings as mod


def build_synthetic_xlsx(rows: list[list[str]], sheet_name: str = "Tổng hợp_không merge ") -> bytes:
    """Create a valid minimal OOXML .xlsx archive in memory with inline strings / numeric cells."""
    buf = io.BytesIO()
    cols = ["A", "B", "C", "D", "E", "F", "G", "H"]
    row_xml = []
    for r_idx, row in enumerate(rows, start=1):
        cells = []
        for c_idx, val in enumerate(row):
            if val == "":
                continue
            ref = f"{cols[c_idx]}{r_idx}"
            esc = saxutils.escape(val)
            cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{esc}</t></is></c>')
        row_xml.append(f'<row r="{r_idx}">{"".join(cells)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(row_xml)}</sheetData>'
        "</worksheet>"
    )
    wb_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        f'<sheet name="{saxutils.escape(sheet_name)}" sheetId="1" r:id="rId1"/>'
        "</sheets></workbook>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/workbook.xml", wb_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", rels_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


SAMPLE_VALID_PROVS = {
    "01": "Thành phố Hà Nội",
    "04": "Tỉnh Cao Bằng",
    "08": "Tỉnh Tuyên Quang",
    "44": "Tỉnh Quảng Trị",
}

SAMPLE_VALID_WARDS = {
    "00541": ("01", "Xã Phù Đổng"),
    "00562": ("01", "Xã Thuận An"),
    "01636": ("04", "Xã Bế Văn Đàn"),
    "01648": ("04", "Xã Phục Hòa"),
    "02458": ("08", "Xã Trung Sơn"),
    "02494": ("08", "Xã Thái Bình"),
    "19742": ("44", "Đặc khu Cồn Cỏ"),
}


def sample_rows_with_all_4_errata() -> list[list[str]]:
    return [
        ["Đơn vị hành chính từ ngày 01/7/2025", "", "", "Đơn vị hành chính trước ngày 01/7/2025", "", "", "", ""],
        ["Tỉnh, thành phố", "Tên Xã mới", "Mã Xã mới", "Tên Xã cũ", "Mã Xã cũ", "Ghi chú", "Quận/huyện", "Tỉnh cũ"],
        # Erratum 1: Dang Xa split (00556 -> 00541 land-only; typo 00553 -> 00562 all-pop)
        ["Thành phố Hà Nội (01)", "Xã Phù Đổng", "541", "Xã Đặng Xá", "556", "Nhâp một phần diện tích", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
        ["Thành phố Hà Nội (01)", "Xã Thuận An", "562", "Xã Đặng Xá", "553", "Nhập một phần diện tích, toàn bộ dân số", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
        # Erratum 2: My Hung typo 01615 -> 01651 (original 01615 belongs to Hong Quang)
        ["Tỉnh Cao Bằng (04)", "Xã Bế Văn Đàn", "01636", "Xã Hồng Quang", "01615", "Nhập toàn bộ", "Huyện Quảng Hòa (049)", "Tỉnh Cao Bằng (04)"],
        ["Tỉnh Cao Bằng (04)", "Xã Phục Hòa", "01648", "Xã Mỹ Hưng", "01615", "Nhập toàn bộ", "Huyện Quảng Hòa (049)", "Tỉnh Cao Bằng (04)"],
        # Erratum 3: Phu Thinh typo 02485 -> 02482 (original 02485 belongs to Cong Da)
        ["Tỉnh Tuyên Quang (08)", "Xã Trung Sơn", "2458", "Xã Công Đa", "02485", "Nhập toàn bộ", "Huyện Yên Sơn (075)", "Tỉnh Tuyên Quang (08)"],
        ["Tỉnh Tuyên Quang (08)", "Xã Thái Bình", "2494", "Xã Phú Thịnh", "02485", "Nhập toàn bộ", "Huyện Yên Sơn (075)", "Tỉnh Tuyên Quang (08)"],
        # Erratum 4: Con Co island district old_prov_code 44 -> 45
        ["Tỉnh Quảng Trị (44)", "Đặc khu Cồn Cỏ", "19742", "", "", "Sắp xếp toàn bộ huyện Cồn Cỏ thành đặc khu Cồn Cỏ", "Huyện Cồn Cỏ (471)", "Quảng Trị (44)"],
    ]


class TestImportVNLegacyMappings(unittest.TestCase):
    def test_errata_applied_and_zfill_and_scopes(self) -> None:
        xlsx = build_synthetic_xlsx(sample_rows_with_all_4_errata())
        res = mod.parse_and_validate_nso(
            xlsx,
            SAMPLE_VALID_PROVS,
            SAMPLE_VALID_WARDS,
            expected_sha256=mod.sha256_bytes(xlsx),
            apply_nso_errata=True,
            enforce_national_counts=False,
        )
        self.assertEqual(
            res["_meta"]["errata_hits"],
            {
                "dang_xa_00553_to_00556": 1,
                "my_hung_01615_to_01651": 1,
                "phu_thinh_02485_to_02482": 1,
                "con_co_44_to_45": 1,
            },
        )
        ward_rows = [m for m in res["mappings"] if m["merge_scope"] != "PROVINCE_DEFAULT"]
        by_pair = {(m["legacy_ward_code"], m["ward_code"]): m for m in ward_rows}

        # Erratum 1 fixed 00553 -> 00556, zfill(5) padded 541/562, scopes classified accurately.
        self.assertEqual(by_pair[("00556", "00541")]["merge_scope"], "PARTIAL_LAND_ONLY")
        self.assertFalse(by_pair[("00556", "00541")]["is_default_target"])
        self.assertEqual(by_pair[("00556", "00562")]["merge_scope"], "PARTIAL_ALL_POP")
        self.assertTrue(by_pair[("00556", "00562")]["is_default_target"])

        # Errata 2 & 3 separated colliding codes 01615/01651 and 02485/02482.
        self.assertIn(("01615", "01636"), by_pair)
        self.assertIn(("01651", "01648"), by_pair)
        self.assertIn(("02485", "02458"), by_pair)
        self.assertIn(("02482", "02494"), by_pair)

        # Erratum 4 fixed Con Co island district old_prov_code 44 -> 45.
        con_co = by_pair[("", "19742")]
        self.assertEqual(con_co["legacy_province_code"], "45")
        self.assertEqual(con_co["legacy_province"], "Tỉnh Quảng Trị")
        self.assertEqual(con_co["merge_scope"], "FULL")
        self.assertTrue(con_co["is_default_target"])

    def test_sha256_mismatch_fails_fast(self) -> None:
        xlsx = build_synthetic_xlsx(sample_rows_with_all_4_errata())
        with self.assertRaisesRegex(ValueError, "SHA256 mismatch"):
            mod.parse_and_validate_nso(
                xlsx,
                SAMPLE_VALID_PROVS,
                SAMPLE_VALID_WARDS,
                expected_sha256="0" * 64,
                apply_nso_errata=True,
                enforce_national_counts=False,
            )

    def test_missing_erratum_fails_assertion(self) -> None:
        rows = sample_rows_with_all_4_errata()
        # Simulate upstream fixing erratum #2 without updating script errata table.
        rows[5][4] = "01651"
        xlsx = build_synthetic_xlsx(rows)
        with self.assertRaisesRegex(AssertionError, "my_hung_01615_to_01651"):
            mod.parse_and_validate_nso(
                xlsx,
                SAMPLE_VALID_PROVS,
                SAMPLE_VALID_WARDS,
                expected_sha256="",
                apply_nso_errata=True,
                enforce_national_counts=False,
            )

    def test_invariant_rejects_full_on_split_ward(self) -> None:
        rows = [
            ["Tỉnh, thành phố", "Tên Xã mới", "Mã Xã mới", "Tên Xã cũ", "Mã Xã cũ", "Ghi chú", "Quận/huyện", "Tỉnh cũ"],
            ["Thành phố Hà Nội (01)", "Xã Phù Đổng", "00541", "Xã Đặng Xá", "00556", "Nhập toàn bộ", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
            ["Thành phố Hà Nội (01)", "Xã Thuận An", "00562", "Xã Đặng Xá", "00556", "Nhập một phần", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
        ]
        xlsx = build_synthetic_xlsx(rows)
        with self.assertRaisesRegex(ValueError, "includes FULL"):
            mod.parse_and_validate_nso(
                xlsx,
                SAMPLE_VALID_PROVS,
                SAMPLE_VALID_WARDS,
                expected_sha256="",
                apply_nso_errata=False,
                enforce_national_counts=False,
            )

    def test_invariant_rejects_partial_on_single_target_ward(self) -> None:
        rows = [
            ["Tỉnh, thành phố", "Tên Xã mới", "Mã Xã mới", "Tên Xã cũ", "Mã Xã cũ", "Ghi chú", "Quận/huyện", "Tỉnh cũ"],
            ["Thành phố Hà Nội (01)", "Xã Phù Đổng", "00541", "Xã Đặng Xá", "00556", "Nhập một phần", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
        ]
        xlsx = build_synthetic_xlsx(rows)
        with self.assertRaisesRegex(ValueError, "has 1 target"):
            mod.parse_and_validate_nso(
                xlsx,
                SAMPLE_VALID_PROVS,
                SAMPLE_VALID_WARDS,
                expected_sha256="",
                apply_nso_errata=False,
                enforce_national_counts=False,
            )

    def test_invariant_rejects_unknown_target_ward_fk(self) -> None:
        rows = [
            ["Tỉnh, thành phố", "Tên Xã mới", "Mã Xã mới", "Tên Xã cũ", "Mã Xã cũ", "Ghi chú", "Quận/huyện", "Tỉnh cũ"],
            ["Thành phố Hà Nội (01)", "Xã Ảo", "99999", "Xã Đặng Xá", "00556", "Nhập toàn bộ", "Huyện Gia Lâm (018)", "Thành phố Hà Nội (01)"],
        ]
        xlsx = build_synthetic_xlsx(rows)
        with self.assertRaisesRegex(ValueError, "unknown target ward_code"):
            mod.parse_and_validate_nso(
                xlsx,
                SAMPLE_VALID_PROVS,
                SAMPLE_VALID_WARDS,
                expected_sha256="",
                apply_nso_errata=False,
                enforce_national_counts=False,
            )

    def test_deterministic_gzip_output(self) -> None:
        xlsx = build_synthetic_xlsx(sample_rows_with_all_4_errata())
        res = mod.parse_and_validate_nso(
            xlsx,
            SAMPLE_VALID_PROVS,
            SAMPLE_VALID_WARDS,
            expected_sha256="",
            apply_nso_errata=True,
            enforce_national_counts=False,
        )
        with tempfile.TemporaryDirectory() as tmp:
            p1 = os.path.join(tmp, "out1.json.gz")
            p2 = os.path.join(tmp, "out2.json.gz")
            j1, gz1 = mod.write_deterministic_gzip_json(res, p1)
            j2, gz2 = mod.write_deterministic_gzip_json(res, p2)
            self.assertEqual(j1, j2)
            self.assertEqual(gz1, gz2)


if __name__ == "__main__":
    unittest.main()
