"""
Thư viện sinh sơ đồ vector SVG đúng chuẩn Visual Paradigm / UML 2.5
(tái hiện chính xác phong cách, icon BCE/Component/Deployment 3D và bảng màu
từ tài liệu mẫu 'Demo quyển đồ án (1).docx').
"""

from html import escape
from typing import Sequence

VP_BLUE = "#7ACFF5"
VP_BLUE_DARK = "#5ABBE8"
VP_YELLOW = "#FEF3C7"
ACT_BLUE = "#E0F2FE"
PASTEL_BLUE = "#E1EFFB"
PASTEL_GREEN = "#E8F4EB"
PASTEL_YELLOW = "#FFF5D2"
PASTEL_ROSE = "#FCE8E6"
INK = "#152330"
LINE = "#1E293B"
MUTED = "#475569"

FONT_FAMILY = "'Segoe UI', 'Arial', 'DejaVu Sans', sans-serif"


def svg_wrap(width: int, height: int, body: str, bg: str = "#FFFFFF") -> str:
    defs = f"""
  <defs>
    <marker id="arrow-solid" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="{INK}"/>
    </marker>
    <marker id="arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="{INK}" stroke-width="1.5"/>
    </marker>
    <marker id="arrow-inherit" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="10" markerHeight="10" orient="auto-start-reverse">
      <path d="M 1 1 L 11 6 L 1 11 z" fill="#FFFFFF" stroke="{INK}" stroke-width="1.3"/>
    </marker>
  </defs>"""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}" style="font-family:{FONT_FAMILY};">\n'
        f'  <rect width="{width}" height="{height}" fill="{bg}"/>\n'
        f"{defs}\n"
        f"{body}\n"
        f"</svg>\n"
    )


def multiline_text(
    x: float,
    y: float,
    lines: Sequence[str],
    font_size: float = 13,
    bold: bool = False,
    italic: bool = False,
    fill: str = INK,
    anchor: str = "middle",
    line_height: float = 1.25,
) -> str:
    weight = "700" if bold else "400"
    style = "italic" if italic else "normal"
    total_h = (len(lines) - 1) * font_size * line_height
    start_y = y - total_h / 2.0 + font_size * 0.35
    out = []
    for i, ln in enumerate(lines):
        ly = start_y + i * font_size * line_height
        out.append(
            f'<text x="{x:.1f}" y="{ly:.1f}" text-anchor="{anchor}" '
            f'font-size="{font_size}" font-weight="{weight}" font-style="{style}" fill="{fill}">'
            f"{escape(ln)}</text>"
        )
    return "\n".join(out)


def actor_stickman(cx: float, cy: float, label: Sequence[str], head_fill: str = VP_BLUE) -> str:
    """Visual Paradigm Actor stickman với đầu tô màu #7ACFF5."""
    parts = [
        f'<circle cx="{cx:.1f}" cy="{cy - 22:.1f}" r="9" fill="{head_fill}" stroke="{INK}" stroke-width="1.4"/>',
        f'<line x1="{cx:.1f}" y1="{cy - 13:.1f}" x2="{cx:.1f}" y2="{cy + 12:.1f}" stroke="{INK}" stroke-width="1.4"/>',
        f'<line x1="{cx - 15:.1f}" y1="{cy - 5:.1f}" x2="{cx + 15:.1f}" y2="{cy - 5:.1f}" stroke="{INK}" stroke-width="1.4"/>',
        f'<line x1="{cx:.1f}" y1="{cy + 12:.1f}" x2="{cx - 12:.1f}" y2="{cy + 30:.1f}" stroke="{INK}" stroke-width="1.4"/>',
        f'<line x1="{cx:.1f}" y1="{cy + 12:.1f}" x2="{cx + 12:.1f}" y2="{cy + 30:.1f}" stroke="{INK}" stroke-width="1.4"/>',
        multiline_text(cx, cy + 48, label, font_size=12.5, bold=True),
    ]
    return "\n".join(parts)


def usecase_oval(
    cx: float,
    cy: float,
    rx: float,
    ry: float,
    lines: Sequence[str],
    fill: str = VP_BLUE,
    font_size: float = 12,
) -> str:
    return (
        f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.2"/>\n'
        + multiline_text(cx, cy, lines, font_size=font_size)
    )


def system_boundary(x: float, y: float, w: float, h: float, title: str, fill: str = VP_BLUE) -> str:
    return (
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.4"/>\n'
        f'<text x="{x + w / 2:.1f}" y="{y + 22:.1f}" text-anchor="middle" '
        f'font-size="14" font-weight="700" fill="{INK}">{escape(title)}</text>'
    )


def uml_note(x: float, y: float, w: float, h: float, lines: Sequence[str], fill: str = VP_BLUE) -> str:
    fold = 14
    pts = f"{x},{y} {x+w-fold},{y} {x+w},{y+fold} {x+w},{y+h} {x},{y+h}"
    return (
        f'<polygon points="{pts}" fill="{fill}" stroke="{INK}" stroke-width="1.2"/>\n'
        f'<polyline points="{x+w-fold},{y} {x+w-fold},{y+fold} {x+w},{y+fold}" '
        f'fill="none" stroke="{INK}" stroke-width="1.2"/>\n'
        + multiline_text(x + w / 2, y + h / 2, lines, font_size=11.5)
    )


def connector(
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    dashed: bool = False,
    marker_end: str = "",
    label: str = "",
    label_dx: float = 0,
    label_dy: float = -6,
) -> str:
    dash = ' stroke-dasharray="6,4"' if dashed else ""
    me = f' marker-end="url(#{marker_end})"' if marker_end else ""
    out = [
        f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
        f'stroke="{INK}" stroke-width="1.25"{dash}{me}/>'
    ]
    if label:
        mx = (x1 + x2) / 2 + label_dx
        my = (y1 + y2) / 2 + label_dy
        out.append(
            f'<text x="{mx:.1f}" y="{my:.1f}" text-anchor="middle" '
            f'font-size="11" fill="{INK}">{escape(label)}</text>'
        )
    return "\n".join(out)


def polyline_connector(
    points: Sequence[tuple[float, float]],
    dashed: bool = False,
    marker_end: str = "arrow-open",
    label: str = "",
    label_pos: tuple[float, float] | None = None,
    stroke: str = INK,
    stroke_width: float = 1.3,
) -> str:
    pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in points)
    dash = ' stroke-dasharray="6,4"' if dashed else ""
    me = f' marker-end="url(#{marker_end})"' if marker_end else ""
    out = [
        f'<polyline points="{pts}" fill="none" stroke="{stroke}" '
        f'stroke-width="{stroke_width}"{dash}{me}/>'
    ]
    if label and label_pos:
        out.append(
            f'<text x="{label_pos[0]:.1f}" y="{label_pos[1]:.1f}" text-anchor="middle" '
            f'font-size="11" fill="{INK}">{escape(label)}</text>'
        )
    return "\n".join(out)


def component_glyph(x: float, y: float) -> str:
    """Icon component 2 chốt chuẩn UML ở góc phải trên (như image19/20/28)."""
    return (
        f'<g transform="translate({x:.1f},{y:.1f})">'
        f'<rect x="4" y="0" width="14" height="16" fill="#FFFFFF" stroke="{INK}" stroke-width="1.1"/>'
        f'<rect x="0" y="3" width="8" height="4" fill="#FFFFFF" stroke="{INK}" stroke-width="1.1"/>'
        f'<rect x="0" y="9" width="8" height="4" fill="#FFFFFF" stroke="{INK}" stroke-width="1.1"/>'
        f"</g>"
    )


def arch_box(
    x: float,
    y: float,
    w: float,
    h: float,
    title_lines: Sequence[str],
    sub_lines: Sequence[str] = (),
    fill: str = PASTEL_BLUE,
    show_glyph: bool = True,
    title_size: float = 13.5,
    sub_size: float = 11.5,
) -> str:
    """Khối kiến trúc chuẩn image19.png / image20.png."""
    out = [
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.6"/>'
    ]
    if show_glyph:
        out.append(component_glyph(x + w - 24, y + 7))
    if sub_lines:
        out.append(multiline_text(x + w / 2, y + h * 0.36, title_lines, font_size=title_size, bold=True))
        out.append(multiline_text(x + w / 2, y + h * 0.70, sub_lines, font_size=sub_size, fill=LINE))
    else:
        out.append(multiline_text(x + w / 2, y + h / 2, title_lines, font_size=title_size, bold=True))
    return "\n".join(out)


def uml_package(x: float, y: float, w: float, h: float, title: str, fill: str = VP_BLUE, tab_w: float = 120) -> str:
    tab_h = 22
    return (
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{tab_w:.1f}" height="{tab_h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.4"/>\n'
        f'<rect x="{x:.1f}" y="{y + tab_h:.1f}" width="{w:.1f}" height="{h - tab_h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.4"/>\n'
        f'<text x="{x + w / 2:.1f}" y="{y + tab_h + 20:.1f}" text-anchor="middle" '
        f'font-size="13.5" font-weight="700" fill="{INK}">{escape(title)}</text>'
    )


def uml_component(
    x: float,
    y: float,
    w: float,
    h: float,
    name_lines: Sequence[str],
    stereotype: str = "<<component>>",
    fill: str = VP_BLUE,
) -> str:
    out = [
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.25"/>',
        component_glyph(x + w - 23, y + 6),
    ]
    if stereotype:
        out.append(multiline_text(x + w / 2 - 6, y + 18, [stereotype], font_size=10.5))
        out.append(multiline_text(x + w / 2 - 4, y + h * 0.62, name_lines, font_size=12, bold=True))
    else:
        out.append(multiline_text(x + w / 2 - 4, y + h / 2, name_lines, font_size=12, bold=True))
    return "\n".join(out)


def uml_class_box(
    x: float,
    y: float,
    w: float,
    title: str,
    attrs: Sequence[str],
    fill: str = VP_BLUE,
    header_h: float = 28,
    row_h: float = 17,
) -> tuple[str, float]:
    body_h = max(24, len(attrs) * row_h + 12)
    total_h = header_h + body_h
    out = [
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{total_h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.3"/>',
        f'<line x1="{x:.1f}" y1="{y + header_h:.1f}" x2="{x + w:.1f}" y2="{y + header_h:.1f}" '
        f'stroke="{INK}" stroke-width="1.2"/>',
        f'<text x="{x + w / 2:.1f}" y="{y + 19:.1f}" text-anchor="middle" '
        f'font-size="13" font-weight="700" fill="{INK}">{escape(title)}</text>',
    ]
    for i, a in enumerate(attrs):
        ay = y + header_h + 16 + i * row_h
        out.append(
            f'<text x="{x + 8:.1f}" y="{ay:.1f}" text-anchor="start" '
            f'font-size="11.5" fill="{INK}">{escape(a)}</text>'
        )
    return "\n".join(out), total_h


def uml_node_3d(
    x: float,
    y: float,
    w: float,
    h: float,
    title: str,
    stereotype: str = "",
    depth: float = 13,
    fill: str = VP_BLUE,
) -> str:
    """Khối lập phương 3D UML Deployment chuẩn image29.png."""
    top_pts = f"{x},{y} {x+depth},{y-depth} {x+w+depth},{y-depth} {x+w},{y}"
    right_pts = f"{x+w},{y} {x+w+depth},{y-depth} {x+w+depth},{y+h-depth} {x+w},{y+h}"
    out = [
        f'<polygon points="{top_pts}" fill="{fill}" stroke="{INK}" stroke-width="1.3"/>',
        f'<polygon points="{right_pts}" fill="{VP_BLUE_DARK}" stroke="{INK}" stroke-width="1.3"/>',
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" fill="{fill}" stroke="{INK}" stroke-width="1.3"/>',
    ]
    if stereotype:
        out.append(multiline_text(x + w / 2, y + 18, [stereotype], font_size=11))
        out.append(multiline_text(x + w / 2, y + 36, [title], font_size=13, bold=True))
    else:
        out.append(multiline_text(x + w / 2, y + 22, [title], font_size=13.5, bold=True))
    return "\n".join(out)


def uml_artifact(x: float, y: float, w: float, h: float, title_lines: Sequence[str], fill: str = VP_BLUE) -> str:
    dx, dy = x + w - 20, y + 7
    doc_icon = (
        f'<polygon points="{dx},{dy} {dx+9},{dy} {dx+13},{dy+4} {dx+13},{dy+16} {dx},{dy+16}" '
        f'fill="#FFFFFF" stroke="{INK}" stroke-width="1.1"/>'
        f'<polyline points="{dx+9},{dy} {dx+9},{dy+4} {dx+13},{dy+4}" fill="none" stroke="{INK}" stroke-width="1.1"/>'
    )
    return (
        f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'fill="{fill}" stroke="{INK}" stroke-width="1.2"/>\n'
        f"{doc_icon}\n"
        + multiline_text(x + w / 2 - 8, y + 15, ["<<artifact>>"], font_size=10.2)
        + "\n"
        + multiline_text(x + w / 2 - 8, y + h * 0.67, title_lines, font_size=11.5, bold=True)
    )


def bce_participant_icon(kind: str, cx: float, cy: float, label: Sequence[str]) -> str:
    """Biểu tượng BCE chuẩn Visual Paradigm Sequence Diagram (image11.png)."""
    r = 16
    out = []
    if kind == "actor":
        out.extend([
            f'<circle cx="{cx:.1f}" cy="{cy - 18:.1f}" r="7" fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.3"/>',
            f'<line x1="{cx:.1f}" y1="{cy - 11:.1f}" x2="{cx:.1f}" y2="{cy + 4:.1f}" stroke="{INK}" stroke-width="1.3"/>',
            f'<line x1="{cx - 11:.1f}" y1="{cy - 5:.1f}" x2="{cx + 11:.1f}" y2="{cy - 5:.1f}" stroke="{INK}" stroke-width="1.3"/>',
            f'<line x1="{cx:.1f}" y1="{cy + 4:.1f}" x2="{cx - 9:.1f}" y2="{cy + 16:.1f}" stroke="{INK}" stroke-width="1.3"/>',
            f'<line x1="{cx:.1f}" y1="{cy + 4:.1f}" x2="{cx + 9:.1f}" y2="{cy + 16:.1f}" stroke="{INK}" stroke-width="1.3"/>',
        ])
    elif kind == "boundary":
        out.extend([
            f'<line x1="{cx - r - 10:.1f}" y1="{cy - r:.1f}" x2="{cx - r - 10:.1f}" y2="{cy + r:.1f}" stroke="{INK}" stroke-width="1.4"/>',
            f'<line x1="{cx - r - 10:.1f}" y1="{cy:.1f}" x2="{cx - r:.1f}" y2="{cy:.1f}" stroke="{INK}" stroke-width="1.4"/>',
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.3"/>',
        ])
    elif kind == "control":
        out.extend([
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.3"/>',
            f'<polyline points="{cx + 4:.1f},{cy - r - 5:.1f} {cx - 3:.1f},{cy - r:.1f} {cx + 4:.1f},{cy - r + 5:.1f}" '
            f'fill="none" stroke="{INK}" stroke-width="1.4"/>',
        ])
    elif kind == "entity":
        out.extend([
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.3"/>',
            f'<line x1="{cx - r - 6:.1f}" y1="{cy + r + 2:.1f}" x2="{cx + r + 6:.1f}" y2="{cy + r + 2:.1f}" stroke="{INK}" stroke-width="1.4"/>',
        ])
    else:
        out.append(
            f'<rect x="{cx - 58:.1f}" y="{cy - 18:.1f}" width="116" height="36" '
            f'fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.3"/>'
        )
    if kind != "box":
        out.append(multiline_text(cx, cy + 33, label, font_size=12, bold=True))
    else:
        out.append(multiline_text(cx, cy, label, font_size=12, bold=True))
    return "\n".join(out)


def build_sequence_svg(
    participants: Sequence[tuple[str, str, Sequence[str]]],
    messages: Sequence[tuple[int, int, str, str]],
    frames: Sequence[tuple[str, str, int, int, int | None]] = (),
    col_spacing: int = 250,
    step_h: int = 42,
    left_pad: int = 100,
    right_pad: int = 130,
) -> str:
    """
    Sinh Sequence Diagram chuẩn Visual Paradigm (như image11.png).
    participants: list of (id, kind['actor'|'boundary'|'control'|'entity'|'box'], label_lines)
    messages: list of (src_idx, dst_idx, text, msg_type['sync'|'ret'|'self'|'async'])
    frames: list of (kind['alt'|'opt'|'loop'], guard_label, start_step_idx, end_step_idx, else_step_idx_or_None)
    """
    n = len(participants)
    xs = [left_pad + i * col_spacing for i in range(n)]
    width = xs[-1] + right_pad
    top_y = 48
    lifeline_start = top_y + 52
    first_msg_y = lifeline_start + 34
    last_msg_y = first_msg_y + max(len(messages) - 1, 0) * step_h
    lifeline_end = last_msg_y + 46
    height = lifeline_end + 26

    parts: list[str] = []

    # 1. Lifelines (dashed)
    for x in xs:
        parts.append(
            f'<line x1="{x:.1f}" y1="{lifeline_start:.1f}" x2="{x:.1f}" y2="{lifeline_end:.1f}" '
            f'stroke="{INK}" stroke-width="1.2" stroke-dasharray="6,5"/>'
        )

    # 2. Activation bars (#7ACFF5) computed from first touch to last touch per participant
    act_spans: dict[int, list[int]] = {i: [] for i in range(n)}
    for idx, (s, d, _, _) in enumerate(messages):
        act_spans[s].append(idx)
        act_spans[d].append(idx)

    for p_idx, touches in act_spans.items():
        if not touches:
            continue
        x = xs[p_idx]
        if p_idx == 0 and participants[0][1] == "actor":
            y0 = lifeline_start + 10
            y1 = lifeline_end - 8
        else:
            y0 = first_msg_y + min(touches) * step_h - 8
            y1 = first_msg_y + max(touches) * step_h + 14
        parts.append(
            f'<rect x="{x - 5:.1f}" y="{y0:.1f}" width="10" height="{max(22, y1 - y0):.1f}" '
            f'fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.15"/>'
        )

    # 3. Combined Fragment frames (alt / opt / loop) drawn ABOVE activation bars with white guard pill
    for f_kind, guard, s_idx, e_idx, else_idx in frames:
        fx = xs[0] - 46
        fw = (xs[-1] - xs[0]) + 116
        fy = first_msg_y + s_idx * step_h - 32
        fh = (e_idx - s_idx + 1) * step_h + 36
        parts.append(
            f'<rect x="{fx:.1f}" y="{fy:.1f}" width="{fw:.1f}" height="{fh:.1f}" '
            f'fill="none" stroke="{INK}" stroke-width="1.35"/>'
        )
        tab_w = max(54, len(f_kind) * 10 + 24)
        parts.append(
            f'<polygon points="{fx},{fy} {fx+tab_w},{fy} {fx+tab_w},{fy+15} {fx+tab_w-8},{fy+22} {fx},{fy+22}" '
            f'fill="{VP_BLUE}" stroke="{INK}" stroke-width="1.2"/>'
        )
        parts.append(
            f'<text x="{fx + 10:.1f}" y="{fy + 15:.1f}" font-size="11.5" font-weight="700" fill="{INK}">{escape(f_kind)}</text>'
        )
        guard_w = len(guard) * 6.4 + 16
        parts.append(
            f'<rect x="{fx + tab_w + 6:.1f}" y="{fy + 3:.1f}" width="{guard_w:.1f}" height="18" fill="#FFFFFF" fill-opacity="0.95"/>'
        )
        parts.append(
            f'<text x="{fx + tab_w + 12:.1f}" y="{fy + 16:.1f}" font-size="11.2" font-weight="700" fill="{INK}">{escape(guard)}</text>'
        )
        if else_idx is not None:
            ey = first_msg_y + else_idx * step_h - 22
            parts.append(
                f'<line x1="{fx:.1f}" y1="{ey:.1f}" x2="{fx + fw:.1f}" y2="{ey:.1f}" '
                f'stroke="{INK}" stroke-width="1.15" stroke-dasharray="6,4"/>'
            )

    # 4. Participant headers (on top of lifeline top)
    for i, (_, kind, label) in enumerate(participants):
        parts.append(bce_participant_icon(kind, xs[i], top_y, label))

    # 5. Messages
    for idx, (s, d, text, mtype) in enumerate(messages):
        y = first_msg_y + idx * step_h
        if mtype == "self" or s == d:
            x = xs[s] + 5
            loop_w = 40
            loop_h = 18
            pts = f"{x:.1f},{y:.1f} {x+loop_w:.1f},{y:.1f} {x+loop_w:.1f},{y+loop_h:.1f} {x:.1f},{y+loop_h:.1f}"
            parts.append(
                f'<polyline points="{pts}" fill="none" stroke="{INK}" stroke-width="1.25" marker-end="url(#arrow-solid)"/>'
            )
            lbl_w = len(text) * 6.2 + 12
            parts.append(
                f'<rect x="{x + 8:.1f}" y="{y - 19:.1f}" width="{lbl_w:.1f}" height="15" fill="#FFFFFF" fill-opacity="0.95"/>'
            )
            parts.append(
                f'<text x="{x + 12:.1f}" y="{y - 7:.1f}" text-anchor="start" font-size="11.2" fill="{INK}">{escape(text)}</text>'
            )
        else:
            going_right = d > s
            x1 = xs[s] + (5 if going_right else -5)
            x2 = xs[d] + (-5 if going_right else 5)
            dashed = mtype == "ret"
            marker = "arrow-open" if mtype in ("ret", "async") else "arrow-solid"
            dash_attr = ' stroke-dasharray="6,4"' if dashed else ""
            parts.append(
                f'<line x1="{x1:.1f}" y1="{y:.1f}" x2="{x2:.1f}" y2="{y:.1f}" '
                f'stroke="{INK}" stroke-width="1.25"{dash_attr} marker-end="url(#{marker})"/>'
            )
            mx = (x1 + x2) / 2
            est_w = len(text) * 6.2 + 14
            parts.append(
                f'<rect x="{mx - est_w / 2:.1f}" y="{y - 19:.1f}" width="{est_w:.1f}" height="15" fill="#FFFFFF" fill-opacity="0.95"/>'
            )
            parts.append(
                f'<text x="{mx:.1f}" y="{y - 7:.1f}" text-anchor="middle" font-size="11.2" fill="{INK}">{escape(text)}</text>'
            )

    return svg_wrap(int(width), int(height), "\n".join(parts))


def activity_action(cx: float, cy: float, w: float, h: float, lines: Sequence[str], fill: str = ACT_BLUE) -> str:
    return (
        f'<rect x="{cx - w / 2:.1f}" y="{cy - h / 2:.1f}" width="{w:.1f}" height="{h:.1f}" '
        f'rx="10" ry="10" fill="{fill}" stroke="#3D3D3D" stroke-width="1.25"/>\n'
        + multiline_text(cx, cy, lines, font_size=12)
    )


def activity_decision(cx: float, cy: float, rx: float, ry: float, lines: Sequence[str] = (), fill: str = VP_YELLOW) -> str:
    pts = f"{cx:.1f},{cy - ry:.1f} {cx + rx:.1f},{cy:.1f} {cx:.1f},{cy + ry:.1f} {cx - rx:.1f},{cy:.1f}"
    out = [f'<polygon points="{pts}" fill="{fill}" stroke="#3D3D3D" stroke-width="1.25"/>']
    if lines:
        out.append(multiline_text(cx, cy, lines, font_size=11.5))
    return "\n".join(out)


def activity_start(cx: float, cy: float) -> str:
    return f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="11" fill="#111111"/>'


def activity_end(cx: float, cy: float) -> str:
    return (
        f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="12" fill="#FFFFFF" stroke="#111111" stroke-width="1.6"/>\n'
        f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="7.5" fill="#111111"/>'
    )


def swimlane_frame(lanes: Sequence[tuple[str, float]], height: float, top_pad: float = 16, left_pad: float = 16) -> tuple[str, list[float]]:
    """Khung swimlane chuẩn image4.png, trả về (svg_str, list_of_lane_center_x)."""
    total_w = sum(w for _, w in lanes)
    hdr_h = 34
    out = [
        f'<rect x="{left_pad:.1f}" y="{top_pad:.1f}" width="{total_w:.1f}" height="{height:.1f}" '
        f'fill="#FFFFFF" stroke="#111111" stroke-width="1.5"/>',
        f'<line x1="{left_pad:.1f}" y1="{top_pad + hdr_h:.1f}" x2="{left_pad + total_w:.1f}" y2="{top_pad + hdr_h:.1f}" '
        f'stroke="#111111" stroke-width="1.2"/>',
    ]
    centers = []
    cur_x = left_pad
    for idx, (title, lw) in enumerate(lanes):
        if idx > 0:
            out.append(
                f'<line x1="{cur_x:.1f}" y1="{top_pad:.1f}" x2="{cur_x:.1f}" y2="{top_pad + height:.1f}" '
                f'stroke="#111111" stroke-width="1.4"/>'
            )
        centers.append(cur_x + lw / 2)
        out.append(
            f'<text x="{cur_x + lw / 2:.1f}" y="{top_pad + 22:.1f}" text-anchor="middle" '
            f'font-size="13.5" font-weight="700" fill="{INK}">{escape(title)}</text>'
        )
        cur_x += lw
    return "\n".join(out), centers
