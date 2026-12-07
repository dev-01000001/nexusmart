"""
Sinh toàn bộ 20 sơ đồ SVG chuẩn Visual Paradigm và render sang PNG độ phân giải cao (2.5x)
bằng Playwright Chromium để nhúng sắc nét vào file Word (.docx).

Chạy độc lập:
    python render_diagrams.py
"""

import re
from pathlib import Path
from playwright.sync_api import sync_playwright

from config import DIAGRAMS_PNG_DIR, DIAGRAMS_SVG_DIR
from diagrams_ch1_ch2 import CH1_CH2_DIAGRAMS
from diagrams_ch3 import CH3_DIAGRAMS

ALL_DIAGRAMS = {**CH1_CH2_DIAGRAMS, **CH3_DIAGRAMS}


def parse_svg_size(svg_text: str) -> tuple[int, int]:
    w_m = re.search(r'width="(\d+)"', svg_text)
    h_m = re.search(r'height="(\d+)"', svg_text)
    w = int(w_m.group(1)) if w_m else 1000
    h = int(h_m.group(1)) if h_m else 600
    return w, h


def render_all(scale: float = 2.5) -> dict[str, Path]:
    DIAGRAMS_SVG_DIR.mkdir(parents=True, exist_ok=True)
    DIAGRAMS_PNG_DIR.mkdir(parents=True, exist_ok=True)

    rendered: dict[str, Path] = {}
    svgs: dict[str, tuple[str, int, int]] = {}
    for name, fn in ALL_DIAGRAMS.items():
        svg_text = fn()
        svg_path = DIAGRAMS_SVG_DIR / f"{name}.svg"
        svg_path.write_text(svg_text, encoding="utf-8")
        w, h = parse_svg_size(svg_text)
        svgs[name] = (svg_text, w, h)

    with sync_playwright() as p:
        browser = None
        for kwargs in ({"channel": "chrome"}, {"channel": "msedge"}, {}):
            try:
                browser = p.chromium.launch(**kwargs)
                break
            except Exception:
                continue
        if browser is None:
            raise RuntimeError("No Chromium/Chrome/Edge executable available for Playwright")
        context = browser.new_context(device_scale_factor=scale)
        page = context.new_page()
        for name, (svg_text, w, h) in svgs.items():
            page.set_viewport_size({"width": w, "height": h})
            html = (
                "<!doctype html><html><head><meta charset='utf-8'/>"
                "<style>html,body{margin:0;padding:0;background:#fff;overflow:hidden;}"
                "svg{display:block;}</style></head><body>"
                f"{svg_text}</body></html>"
            )
            page.set_content(html, wait_until="load")
            png_path = DIAGRAMS_PNG_DIR / f"{name}.png"
            page.locator("svg").screenshot(path=str(png_path))
            rendered[name] = png_path
            print(f"Rendered {name}.png ({w}x{h} @ {scale}x)")
        browser.close()

    return rendered


if __name__ == "__main__":
    render_all()
    print(f"Done: {len(ALL_DIAGRAMS)} diagrams generated in {DIAGRAMS_PNG_DIR}")
