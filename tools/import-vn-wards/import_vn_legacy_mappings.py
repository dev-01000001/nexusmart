#!/usr/bin/env python3
"""Build and cross-check Vietnam's 2025 legacy-to-new administrative address mappings.

Primary source (Public Domain — Article 15, Vietnam Law on Intellectual Property):
  Official National Statistics Office (Cuc Thong ke) conversion workbook
  https://danhmuchanhchinh.nso.gov.vn/TAPTIN/BangChuyendoi%C4%90VHCmoi_cu_final.xlsx
  (sheet "Tổng hợp_không merge ", updated 2025-10-23)

Target catalog foreign-key source:
  services/shipping/internal/address/data/vn_admin_2025.json.gz (34 provinces, 3,321 wards)

Optional cross-check source (MIT, pinned commit):
  tranngocminhhieu/vietnamadminunits
  commit 5f6b79fa61170ebdcb912c3d796f01361d28e50c

Uses only Python 3 standard library.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone

SCRIPT_VERSION = "1.0.0"

NSO_LEGACY_XLSX_URL = (
    "https://danhmuchanhchinh.nso.gov.vn/TAPTIN/BangChuyendoi%C4%90VHCmoi_cu_final.xlsx"
)
EXPECTED_NSO_XLSX_SHA256 = (
    "213966723785859dedd7c88965d6f12f8c3c508c91796e003804cf60a1054fc2"
)

MIT_CROSSCHECK_COMMIT = "5f6b79fa61170ebdcb912c3d796f01361d28e50c"
MIT_CROSSCHECK_URL = (
    "https://raw.githubusercontent.com/tranngocminhhieu/vietnamadminunits/"
    f"{MIT_CROSSCHECK_COMMIT}/data/processed/"
    "convert_legacy_2025_with_location_and_default_ward.csv"
)

EXPECTED_COUNTS = {
    "legacy_provinces": 63,
    "legacy_districts": 696,
    "legacy_wards": 10035,
    "island_districts": 5,
    "new_provinces": 34,
    "new_wards": 3321,
}

XLSX_MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
XLSX_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
XLSX_NS = {"m": XLSX_MAIN_NS}

CODE_SUFFIX_RE = re.compile(r"^(.*?)\s*\((\d+)\)$")


def clean_text(raw: str) -> str:
    nfc = unicodedata.normalize("NFC", raw or "")
    return re.sub(r"\s+", " ", nfc).strip()


def normalize_district_casing(name: str) -> str:
    """Normalize inconsistent title casing in NSO district prefixes (e.g. Thị Xã -> Thị xã)."""
    if name.startswith("Thị Xã "):
        return "Thị xã " + name[len("Thị Xã ") :]
    if name.startswith("Thành Phố "):
        return "Thành phố " + name[len("Thành Phố ") :]
    return name


def split_name_and_code(raw: str, width: int) -> tuple[str, str]:
    cleaned = clean_text(raw)
    m = CODE_SUFFIX_RE.match(cleaned)
    if not m:
        raise ValueError(f"expected '<name> (<code>)' format, got {raw!r}")
    return clean_text(m.group(1)), m.group(2).zfill(width)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch_url_with_retry(url: str, timeout: int = 60, attempts: int = 3) -> bytes:
    last_err: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            req = urllib.request.Request(url, method="GET")
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_err = exc
            if attempt < attempts:
                time.sleep(attempt)
    assert last_err is not None
    raise last_err


def load_admin_catalog(path: str) -> tuple[dict[str, str], dict[str, tuple[str, str]]]:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        data = json.load(f)
    provs = {p["code"]: clean_text(p["name"]) for p in data["provinces"]}
    wards = {
        w["code"]: (w["province_code"], clean_text(w["name"])) for w in data["wards"]
    }
    return provs, wards


def classify_merge_scope(note: str) -> str:
    n = clean_text(note).lower()
    if (
        n in ("nhập toàn bộ", "giữ nguyên", "đổi tên", "đổi loại hình")
        or n.startswith("sắp xếp toàn bộ ")
    ):
        return "FULL"
    if n == "nhập một phần diện tích, toàn bộ dân số":
        return "PARTIAL_ALL_POP"
    if n in (
        "nhập một phần diện tích",
        "nhâp một phần diện tích",
        "nhập toàn bộ diện tích",
    ):
        return "PARTIAL_LAND_ONLY"
    if (
        n in ("nhập một phần", "nhập một phần dân số")
        or n.startswith("đổi tên từ một phần")
        or n.startswith("đổi tên, đổi loại hình từ một phần")
        or n.startswith("phần còn lại")
    ):
        return "PARTIAL"
    raise ValueError(f"unclassified NSO note value: {note!r}")


def _resolve_flat_sheet_path(zf: zipfile.ZipFile) -> str:
    """Resolve the flat unmerged sheet ('Tổng hợp_không merge') via workbook.xml rels."""
    names = set(zf.namelist())
    if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        rels = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rel_map = {
            rel.attrib["Id"]: rel.attrib["Target"]
            for rel in rels
            if "Id" in rel.attrib and "Target" in rel.attrib
        }
        sheets = wb.findall(".//m:sheet", XLSX_NS)
        for sh in sheets:
            sh_name = clean_text(sh.attrib.get("name", "")).lower()
            if "không merge" in sh_name or "khong merge" in sh_name:
                rid = sh.attrib.get(f"{{{XLSX_REL_NS}}}id", "")
                target = rel_map.get(rid, "").lstrip("/")
                if target and not target.startswith("xl/"):
                    target = "xl/" + target
                if target in names:
                    return target
        # Fallback to last sheet if custom test workbook uses another sheet name.
        if sheets:
            rid = sheets[-1].attrib.get(f"{{{XLSX_REL_NS}}}id", "")
            target = rel_map.get(rid, "").lstrip("/")
            if target and not target.startswith("xl/"):
                target = "xl/" + target
            if target in names:
                return target
    if "xl/worksheets/sheet2.xml" in names:
        return "xl/worksheets/sheet2.xml"
    if "xl/worksheets/sheet1.xml" in names:
        return "xl/worksheets/sheet1.xml"
    raise ValueError("cannot locate worksheet XML inside XLSX archive")


def read_xlsx_rows(xlsx_bytes: bytes) -> list[tuple[int, dict[str, str]]]:
    """Read flat worksheet rows as (row_number, {col_letter: cleaned_value})."""
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sroot = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sroot.findall("m:si", XLSX_NS):
                text = "".join(t.text or "" for t in si.iter(f"{{{XLSX_MAIN_NS}}}t"))
                shared_strings.append(clean_text(text))

        sheet_path = _resolve_flat_sheet_path(zf)
        sroot = ET.fromstring(zf.read(sheet_path))
        out: list[tuple[int, dict[str, str]]] = []
        for row_el in sroot.findall(".//m:sheetData/m:row", XLSX_NS):
            row_num = int(row_el.attrib.get("r", "0"))
            vals: dict[str, str] = {}
            for cell in row_el.findall("m:c", XLSX_NS):
                ref = cell.attrib.get("r", "")
                col = "".join(ch for ch in ref if ch.isalpha())
                cell_type = cell.attrib.get("t", "")
                v_el = cell.find("m:v", XLSX_NS)
                is_el = cell.find("m:is", XLSX_NS)
                if cell_type == "s" and v_el is not None and v_el.text is not None:
                    vals[col] = shared_strings[int(v_el.text)]
                elif cell_type == "inlineStr" and is_el is not None:
                    vals[col] = clean_text(
                        "".join(t.text or "" for t in is_el.iter(f"{{{XLSX_MAIN_NS}}}t"))
                    )
                elif v_el is not None and v_el.text is not None:
                    vals[col] = clean_text(v_el.text)
                else:
                    vals[col] = ""
            out.append((row_num, vals))
        return out


def parse_and_validate_nso(
    xlsx_bytes: bytes,
    valid_provs: dict[str, str],
    valid_wards: dict[str, tuple[str, str]],
    *,
    expected_sha256: str = EXPECTED_NSO_XLSX_SHA256,
    apply_nso_errata: bool = True,
    enforce_national_counts: bool = True,
) -> dict:
    actual_sha = sha256_bytes(xlsx_bytes)
    if expected_sha256 and actual_sha != expected_sha256:
        raise ValueError(
            f"NSO XLSX SHA256 mismatch: got {actual_sha}, expected {expected_sha256}"
        )

    raw_rows = read_xlsx_rows(xlsx_bytes)
    errata_hits = {
        "dang_xa_00553_to_00556": 0,
        "my_hung_01615_to_01651": 0,
        "phu_thinh_02485_to_02482": 0,
        "con_co_44_to_45": 0,
    }

    entries: list[dict] = []
    skipped_non_residential: list[dict] = []

    for row_num, vals in raw_rows:
        new_ward_raw = vals.get("C", "")
        # Skip header rows and province separator banner rows (empty C or non-digit header).
        if not new_ward_raw or not new_ward_raw.isdigit():
            continue

        _, new_prov_code = split_name_and_code(vals.get("A", ""), 2)
        new_ward_code = new_ward_raw.zfill(5)
        old_ward_name = clean_text(vals.get("D", ""))
        old_ward_raw = vals.get("E", "")
        if old_ward_raw and not old_ward_raw.isdigit():
            raise ValueError(f"row {row_num}: non-numeric old ward code {old_ward_raw!r}")
        old_ward_code = old_ward_raw.zfill(5) if old_ward_raw else ""
        note = clean_text(vals.get("F", ""))
        old_dist_name, old_dist_code = split_name_and_code(vals.get("G", ""), 3)
        old_dist_name = normalize_district_casing(old_dist_name)
        old_prov_name, old_prov_code = split_name_and_code(vals.get("H", ""), 2)

        # Apply the 4 assert-guarded NSO 2025-10-23 errata verified against NSO SOAP & UBTVQH15 resolutions.
        if apply_nso_errata:
            if (
                new_ward_code == "00562"
                and old_ward_name == "Xã Đặng Xá"
                and old_ward_code == "00553"
            ):
                old_ward_code = "00556"
                errata_hits["dang_xa_00553_to_00556"] += 1
            elif (
                new_ward_code == "01648"
                and old_ward_name == "Xã Mỹ Hưng"
                and old_ward_code == "01615"
            ):
                old_ward_code = "01651"
                errata_hits["my_hung_01615_to_01651"] += 1
            elif (
                new_ward_code == "02494"
                and old_ward_name == "Xã Phú Thịnh"
                and old_ward_code == "02485"
            ):
                old_ward_code = "02482"
                errata_hits["phu_thinh_02485_to_02482"] += 1
            elif (
                new_ward_code == "19742"
                and old_dist_code == "471"
                and old_prov_code == "44"
            ):
                old_prov_code = "45"
                old_prov_name = "Tỉnh Quảng Trị"
                errata_hits["con_co_44_to_45"] += 1

        # Non-residential coastal mudflat without legacy ward code (e.g. Kim Son coastal mudflat).
        if old_ward_code == "" and old_ward_name != "":
            skipped_non_residential.append(
                {
                    "row": row_num,
                    "old_ward_name": old_ward_name,
                    "new_ward_code": new_ward_code,
                }
            )
            continue

        scope = classify_merge_scope(note)

        # Foreign-key validation against vn_admin_2025.json.gz.
        if new_prov_code not in valid_provs:
            raise ValueError(
                f"row {row_num}: unknown target province_code {new_prov_code!r}"
            )
        if new_ward_code not in valid_wards:
            raise ValueError(
                f"row {row_num}: unknown target ward_code {new_ward_code!r}"
            )
        expected_prov = valid_wards[new_ward_code][0]
        if expected_prov != new_prov_code:
            raise ValueError(
                f"row {row_num}: target ward {new_ward_code} belongs to province "
                f"{expected_prov}, not {new_prov_code}"
            )

        is_default = scope in ("FULL", "PARTIAL_ALL_POP")
        entries.append(
            {
                "legacy_province": old_prov_name,
                "legacy_district": old_dist_name,
                "legacy_ward": old_ward_name,
                "province_code": new_prov_code,
                "ward_code": new_ward_code,
                "legacy_province_code": old_prov_code,
                "legacy_district_code": old_dist_code,
                "legacy_ward_code": old_ward_code,
                "merge_scope": scope,
                "is_default_target": is_default,
            }
        )

    if apply_nso_errata:
        for name, count in errata_hits.items():
            if count != 1:
                raise AssertionError(
                    f"erratum {name!r} expected exactly 1 match, got {count}"
                )

    # Structural invariants.
    seen_keys: set[tuple[str, str, str, str]] = set()
    by_old_ward: dict[str, list[dict]] = defaultdict(list)
    island_rows: list[dict] = []

    for e in entries:
        key = (
            e["legacy_province_code"],
            e["legacy_district_code"],
            e["legacy_ward_code"],
            e["ward_code"],
        )
        if key in seen_keys:
            raise ValueError(f"duplicate mapping 4-tuple: {key}")
        seen_keys.add(key)

        if e["legacy_ward_code"]:
            by_old_ward[e["legacy_ward_code"]].append(e)
        else:
            island_rows.append(e)

    for old_code, rows_for_old in by_old_ward.items():
        scopes = [r["merge_scope"] for r in rows_for_old]
        if len(rows_for_old) > 1 and "FULL" in scopes:
            raise ValueError(
                f"invariant violated: old_ward_code {old_code} has multiple targets "
                f"({len(rows_for_old)}) yet includes FULL"
            )
        if len(rows_for_old) == 1 and scopes[0] != "FULL":
            raise ValueError(
                f"invariant violated: old_ward_code {old_code} has 1 target "
                f"yet merge_scope={scopes[0]!r}"
            )
        if scopes.count("PARTIAL_ALL_POP") > 1:
            raise ValueError(
                f"invariant violated: old_ward_code {old_code} has multiple PARTIAL_ALL_POP rows"
            )

    old_prov_codes = {e["legacy_province_code"] for e in entries}
    old_dist_codes = {e["legacy_district_code"] for e in entries}
    old_ward_codes = set(by_old_ward.keys())
    new_prov_codes = {e["province_code"] for e in entries}
    new_ward_codes = {e["ward_code"] for e in entries}

    counts = {
        "legacy_provinces": len(old_prov_codes),
        "legacy_districts": len(old_dist_codes),
        "legacy_wards": len(old_ward_codes),
        "island_districts": len(island_rows),
        "new_provinces": len(new_prov_codes),
        "new_wards": len(new_ward_codes),
    }
    if enforce_national_counts:
        for k, want in EXPECTED_COUNTS.items():
            if counts[k] != want:
                raise ValueError(
                    f"national count invariant violated for {k}: got {counts[k]}, want {want}"
                )

    # Synthesize deterministic province-level default rows (1 per legacy province)
    # using the majority target province and smallest FULL ward_code (preferring unchanged code).
    by_old_prov: dict[str, list[dict]] = defaultdict(list)
    for e in entries:
        by_old_prov[e["legacy_province_code"]].append(e)

    province_defaults: list[dict] = []
    for lp_code in sorted(by_old_prov):
        prov_rows = by_old_prov[lp_code]
        target_prov_counts = Counter(r["province_code"] for r in prov_rows)
        majority_prov = sorted(
            target_prov_counts.items(), key=lambda kv: (-kv[1], kv[0])
        )[0][0]
        prov_name = prov_rows[0]["legacy_province"]
        same_prov_full = [
            r
            for r in prov_rows
            if r["province_code"] == majority_prov and r["merge_scope"] == "FULL"
        ]
        pool = same_prov_full or [
            r for r in prov_rows if r["province_code"] == majority_prov
        ]
        pool.sort(
            key=lambda r: (
                0 if r["legacy_ward_code"] == r["ward_code"] else 1,
                r["ward_code"],
            )
        )
        rep = pool[0]
        province_defaults.append(
            {
                "legacy_province": prov_name,
                "legacy_district": "",
                "legacy_ward": "",
                "province_code": majority_prov,
                "ward_code": rep["ward_code"],
                "legacy_province_code": lp_code,
                "legacy_district_code": "",
                "legacy_ward_code": "",
                "merge_scope": "PROVINCE_DEFAULT",
                "is_default_target": True,
            }
        )

    all_mappings = entries + province_defaults
    all_mappings.sort(
        key=lambda m: (
            m["legacy_province_code"],
            m["legacy_district_code"],
            m["legacy_ward_code"],
            m["ward_code"],
        )
    )

    counts["province_defaults"] = len(province_defaults)
    counts["mapping_rows"] = len(all_mappings)

    return {
        "schema_version": 1,
        "script_version": SCRIPT_VERSION,
        "source": "NSO BangChuyendoiĐVHCmoi_cu_final.xlsx (2025-10-23)",
        "source_sha256": actual_sha,
        "counts": counts,
        "mappings": all_mappings,
        "_meta": {
            "errata_hits": errata_hits,
            "skipped_non_residential": skipped_non_residential,
        },
    }


def cross_check_mit_csv(mappings: list[dict], mit_csv_bytes: bytes) -> dict:
    """Compare NSO (old_ward_code, new_ward_code) pairs against pinned MIT dataset."""
    nso_pairs = {
        (m["legacy_ward_code"], m["ward_code"])
        for m in mappings
        if m["legacy_ward_code"]
    }
    mit_pairs: set[tuple[str, str]] = set()
    reader = csv.DictReader(io.StringIO(mit_csv_bytes.decode("utf-8-sig")))
    for row in reader:
        wc_raw = (row.get("wardCode") or "").strip()
        nwc_raw = (row.get("newWardCode") or "").strip()
        if not wc_raw or not nwc_raw:
            continue
        wc = str(int(float(wc_raw))).zfill(5)
        nwc = str(int(float(nwc_raw))).zfill(5)
        mit_pairs.add((wc, nwc))

    shared = nso_pairs & mit_pairs
    only_nso = sorted(nso_pairs - mit_pairs)
    only_mit = sorted(mit_pairs - nso_pairs)
    return {
        "nso_pair_count": len(nso_pairs),
        "mit_pair_count": len(mit_pairs),
        "shared_count": len(shared),
        "only_nso_count": len(only_nso),
        "only_mit_count": len(only_mit),
        "only_nso_sample": only_nso[:10],
        "only_mit_sample": only_mit[:10],
    }


def write_deterministic_gzip_json(payload: dict, out_path: str) -> tuple[bytes, bytes]:
    clean_payload = {k: v for k, v in payload.items() if not k.startswith("_")}
    raw_json = json.dumps(
        clean_payload, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    out_dir = os.path.dirname(out_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(out_path, "wb") as raw_f:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw_f, mtime=0) as gz:
            gz.write(raw_json)
    with open(out_path, "rb") as f:
        gz_bytes = f.read()
    return raw_json, gz_bytes


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Import and validate Vietnam 2025 legacy-to-new administrative address mappings from NSO"
    )
    parser.add_argument(
        "--fetch",
        action="store_true",
        help="Download NSO legacy conversion XLSX (and optional MIT cross-check CSV) from public URLs",
    )
    parser.add_argument("--nso-xlsx", help="Local path to NSO BangChuyendoiĐVHCmoi_cu_final.xlsx")
    parser.add_argument("--mit-csv", help="Optional local path to pinned MIT vietnamadminunits CSV")
    parser.add_argument(
        "--skip-cross-check",
        action="store_true",
        help="Skip fetching MIT cross-check CSV when using --fetch",
    )
    parser.add_argument(
        "--expected-sha256",
        default=EXPECTED_NSO_XLSX_SHA256,
        help="Expected SHA256 hex digest of NSO XLSX (fail-fast on mismatch)",
    )
    parser.add_argument(
        "--catalog",
        default="services/shipping/internal/address/data/vn_admin_2025.json.gz",
        help="Path to vn_admin_2025.json.gz target catalog",
    )
    parser.add_argument(
        "--out",
        default="services/shipping/internal/address/data/vn_legacy_mappings_2025.json.gz",
        help="Output deterministic gzipped JSON path",
    )
    args = parser.parse_args(argv)

    if args.fetch:
        xlsx_bytes = fetch_url_with_retry(NSO_LEGACY_XLSX_URL)
    elif args.nso_xlsx:
        with open(args.nso_xlsx, "rb") as f:
            xlsx_bytes = f.read()
    else:
        parser.error("provide either --fetch or --nso-xlsx <path>")
        return 2

    valid_provs, valid_wards = load_admin_catalog(args.catalog)
    result = parse_and_validate_nso(
        xlsx_bytes,
        valid_provs,
        valid_wards,
        expected_sha256=args.expected_sha256,
    )

    mit_bytes: bytes | None = None
    mit_note = "skipped"
    if args.mit_csv:
        with open(args.mit_csv, "rb") as f:
            mit_bytes = f.read()
        mit_note = f"local ({args.mit_csv})"
    elif args.fetch and not args.skip_cross_check:
        try:
            mit_bytes = fetch_url_with_retry(MIT_CROSSCHECK_URL, timeout=30, attempts=2)
            mit_note = f"fetched ({MIT_CROSSCHECK_COMMIT})"
        except Exception as exc:  # noqa: BLE001 - non-blocking cross-check per brief
            mit_note = f"unavailable (non-blocking): {exc}"

    raw_json, gz_bytes = write_deterministic_gzip_json(result, args.out)

    print(f"Generated: {args.out} ({len(gz_bytes)} bytes gzipped, {len(raw_json)} bytes JSON)")
    print(f"Script version:        {SCRIPT_VERSION}")
    print(f"Counts:                {json.dumps(result['counts'], sort_keys=True)}")
    print(f"Errata applied:        {json.dumps(result['_meta']['errata_hits'], sort_keys=True)}")
    print(f"Skipped non-resid:     {len(result['_meta']['skipped_non_residential'])}")
    print(f"NSO XLSX SHA256:       {sha256_bytes(xlsx_bytes)}")
    print(f"Output JSON SHA256:    {sha256_bytes(raw_json)}")
    print(f"Output .json.gz SHA256:{sha256_bytes(gz_bytes)}")
    if mit_bytes is not None:
        cc = cross_check_mit_csv(result["mappings"], mit_bytes)
        print(f"MIT CSV SHA256:        {sha256_bytes(mit_bytes)} [{mit_note}]")
        print(
            f"MIT cross-check:       shared={cc['shared_count']}/{cc['nso_pair_count']} "
            f"only_nso={cc['only_nso_count']} only_mit={cc['only_mit_count']}"
        )
    else:
        print(f"MIT cross-check:       {mit_note}")
    print(f"Timestamp UTC:         {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
