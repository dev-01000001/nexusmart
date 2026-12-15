"""
Định nghĩa 13 sơ đồ SVG cho Chương I và Chương II theo phong cách Visual Paradigm / UML 2.5.
"""

from diagram_lib import (
    ACT_BLUE,
    INK,
    PASTEL_GREEN,
    VP_BLUE,
    VP_YELLOW,
    activity_action,
    activity_decision,
    activity_end,
    activity_start,
    actor_stickman,
    build_sequence_svg,
    connector,
    multiline_text,
    polyline_connector,
    svg_wrap,
    swimlane_frame,
    system_boundary,
    uml_note,
    usecase_oval,
)


def fig_1_1_business_flow() -> str:
    """Hình 1.1: Quy trình hoạt động tổng quát nền tảng đa cửa hàng NexusMart (4 swimlane)."""
    lanes = [
        ("Người bán", 240),
        ("Quản trị nền tảng", 240),
        ("Website cửa hàng & Nền tảng", 280),
        ("Người mua", 240),
    ]
    h = 620
    frame, cx = swimlane_frame(lanes, h)
    p = [frame]

    # Lane 0: Seller
    p.append(activity_start(cx[0], 78))
    p.append(activity_action(cx[0], 132, 196, 44, ["Đăng ký mở cửa hàng", "(KYC & địa chỉ kho)"]))
    p.append(activity_action(cx[0], 228, 196, 48, ["Đăng sản phẩm / SKU,", "Thiết kế website (8 mẫu)"]))
    p.append(activity_action(cx[0], 396, 196, 46, ["Xác nhận đơn, tạo vận đơn", "GHN/GHTK/Mock & giao hàng"]))
    p.append(activity_action(cx[0], 548, 196, 48, ["Nhận giải ngân vào số dư", "có thể rút & rút tiền"]))

    # Lane 1: Admin
    p.append(activity_action(cx[1], 132, 196, 44, ["Thẩm định & duyệt", "hồ sơ cửa hàng (RBAC)"]))
    p.append(activity_action(cx[1], 228, 196, 44, ["Kiểm duyệt sản phẩm", "& ghi Nhật ký hoạt động"]))
    p.append(activity_action(cx[1], 548, 196, 48, ["Đối soát sổ cái VND,", "duyệt rút tiền & phân xử"]))

    # Lane 2: Platform / Storefront
    p.append(activity_action(cx[2], 228, 232, 48, ["Xuất bản website theo Host", "& đồng bộ chỉ mục Search"]))
    p.append(activity_action(cx[2], 320, 248, 52, ["Điều phối Checkout Saga:", "Giữ tồn + Flash Sale + Thanh toán"]))
    p.append(activity_action(cx[2], 474, 232, 50, ["Webhook giao thành công,", "chốt sổ cái & ký quỹ 72 giờ"]))

    # Lane 3: Buyer
    p.append(activity_action(cx[3], 228, 196, 48, ["Truy cập website cửa hàng,", "tìm kiếm & hỏi Trợ lý AI"], fill=VP_YELLOW))
    p.append(activity_action(cx[3], 320, 196, 48, ["Thêm giỏ, áp mã giảm giá", "& chọn COD/VietQR/ZaloPay"]))
    p.append(activity_action(cx[3], 474, 210, 48, ["Nhận hàng, xác nhận hoàn tất", "(hoặc trả hàng <= 7 ngày)"]))
    p.append(activity_end(cx[3], 560))

    # Arrows
    p.append(polyline_connector([(cx[0], 89), (cx[0], 110)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[0] + 98, 132), (cx[1] - 98, 132)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 154), (cx[1], 178), (cx[0], 178), (cx[0], 204)], marker_end="arrow-open", label="[Đã duyệt]", label_pos=(cx[0] + 120, 172)))
    p.append(polyline_connector([(cx[0] + 98, 228), (cx[1] - 98, 228)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] + 98, 228), (cx[2] - 116, 228)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2] + 116, 228), (cx[3] - 98, 228)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[3], 252), (cx[3], 296)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[3] - 98, 320), (cx[2] + 124, 320)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 346), (cx[2], 396), (cx[0] + 98, 396)], marker_end="arrow-open", label="[Đơn CONFIRMED]", label_pos=(cx[1] + 20, 388)))
    p.append(polyline_connector([(cx[0], 419), (cx[0], 474), (cx[2] - 116, 474)], marker_end="arrow-open", label="[Đã giao hàng]", label_pos=(cx[1] + 10, 466)))
    p.append(polyline_connector([(cx[2] + 116, 474), (cx[3] - 105, 474)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[3], 498), (cx[3], 548)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 499), (cx[2], 548), (cx[1] + 98, 548)], marker_end="arrow-open", label="[Sau 72h ký quỹ]", label_pos=(cx[2] - 80, 540)))
    p.append(polyline_connector([(cx[1] - 98, 548), (cx[0] + 98, 548)], marker_end="arrow-open"))

    return svg_wrap(1032, h + 32, "\n".join(p))


def fig_2_1_uc_overview() -> str:
    """Hình 2.1: Biểu đồ Use Case tổng quát hệ thống NexusMart (phong cách image1.jpg)."""
    w, h = 1180, 868
    p = [system_boundary(190, 16, 766, 775, "Nền tảng Thương mại Điện tử Đa cửa hàng NexusMart", fill=VP_BLUE)]

    # Left Actors
    p.append(actor_stickman(90, 120, ["Khách vãng lai"]))
    p.append(actor_stickman(90, 390, ["Người mua"]))
    p.append(actor_stickman(90, 680, ["Người bán"]))
    # Inheritance: Người mua -> Khách vãng lai
    p.append(connector(90, 345, 90, 185, marker_end="arrow-inherit"))

    # Right Actors
    p.append(actor_stickman(1068, 250, ["Quản trị nền tảng", "(6 vai trò RBAC)"]))
    p.append(actor_stickman(1068, 620, ["Hệ thống ngoài & Ops", "(Thanh toán / Vận chuyển", "/ LLM / Email / AIOps)"]))

    # Column 1 (Buyer/Guest/Seller UCs)
    ucs_left = [
        (376, 80, 150, 24, ["Duyệt website cửa hàng & tìm kiếm lai"], VP_BLUE),
        (376, 142, 150, 24, ["Xem sản phẩm & tra cứu đơn hàng"], VP_BLUE),
        (376, 204, 150, 24, ["Đăng ký OTP & Đăng nhập"], VP_BLUE),
        (376, 266, 150, 24, ["Quản lý hồ sơ, phiên & đổi email OTP"], VP_BLUE),
        (376, 328, 150, 24, ["Quản lý giỏ hàng & áp mã giảm giá"], VP_BLUE),
        (376, 390, 150, 24, ["Đặt hàng (COD / VietQR / Ví ZaloPay)"], VP_BLUE),
        (376, 452, 150, 24, ["Theo dõi, đổi địa chỉ, trả & đánh giá"], VP_BLUE),
        (376, 514, 150, 24, ["Nhắn tin thời gian thực & nhận thông báo"], VP_BLUE),
        (376, 576, 150, 25, ["Hỏi Trợ lý AI (RAG, tra đơn, thẻ giỏ)"], VP_YELLOW),
        (376, 646, 150, 24, ["Mở cửa hàng & quản lý sản phẩm/SKU"], VP_BLUE),
        (376, 708, 150, 24, ["Xử lý đơn, vận đơn, khuyến mãi & rút tiền"], VP_BLUE),
        (376, 764, 150, 24, ["Thiết kế website 8 mẫu & Cài Trợ lý AI"], VP_YELLOW),
    ]

    # Column 2 (Admin / System UCs)
    ucs_right = [
        (752, 110, 150, 24, ["Duyệt hồ sơ cửa hàng & tài khoản NH"], VP_BLUE),
        (752, 178, 150, 24, ["Kiểm duyệt sản phẩm & từ khóa cấm"], VP_BLUE),
        (752, 246, 150, 24, ["Quản lý người dùng, RBAC & Nhật ký"], VP_BLUE),
        (752, 314, 150, 24, ["Phân xử khiếu nại & phiếu hỗ trợ CSKH"], VP_YELLOW),
        (752, 382, 150, 24, ["Đối soát sổ cái VND, hoàn tiền & rút tiền"], VP_BLUE),
        (752, 450, 150, 24, ["Cấu hình phí, vận chuyển & thanh toán"], VP_BLUE),
        (752, 550, 150, 25, ["Xử lý Webhook Thanh toán & Vận chuyển"], VP_BLUE),
        (752, 625, 150, 25, ["Suy luận LLM/RAG & Guardrail AI"], VP_YELLOW),
        (752, 700, 150, 25, ["Giám sát RED/Trace & AIOps RCA (cục bộ)"], VP_YELLOW),
    ]

    # Connections before ovals so lines sit neatly behind
    for idx in [0, 1, 2]:
        uc = ucs_left[idx]
        p.append(connector(106, 120, uc[0] - uc[2], uc[1]))
    for idx in [3, 4, 5, 6, 7, 8]:
        uc = ucs_left[idx]
        p.append(connector(106, 390, uc[0] - uc[2], uc[1]))
    for idx in [7, 9, 10, 11]:
        uc = ucs_left[idx]
        p.append(connector(106, 680, uc[0] - uc[2], uc[1]))

    for idx in [0, 1, 2, 3, 4, 5]:
        uc = ucs_right[idx]
        p.append(connector(1051, 250, uc[0] + uc[2], uc[1]))
    for idx in [6, 7, 8]:
        uc = ucs_right[idx]
        p.append(connector(1051, 620, uc[0] + uc[2], uc[1]))

    for cx, cy, rx, ry, lines, fill in ucs_left + ucs_right:
        p.append(usecase_oval(cx, cy, rx, ry, lines, fill=fill, font_size=11.3))

    p.append(
        uml_note(
            456,
            802,
            500,
            48,
            [
                "Màu vàng: Nhóm Use Case Trợ lý AI / Chuyển tiếp CSKH / AIOps",
                "Ghi chú: 8 UC mức Thấp chưa cài không vẽ trong biểu đồ",
            ],
            fill=VP_BLUE,
        )
    )
    return svg_wrap(w, h, "\n".join(p))


def fig_2_2_uc_buyer() -> str:
    """Hình 2.2: Biểu đồ Use Case chi tiết phân hệ Người mua."""
    w, h = 1040, 752
    p = [system_boundary(195, 16, 815, 665, "Phân hệ Người mua (Website cửa hàng độc lập theo Host)", fill=VP_BLUE)]
    p.append(actor_stickman(95, 190, ["Khách vãng lai"]))
    p.append(actor_stickman(95, 480, ["Người mua", "(đã xác thực)"]))
    p.append(connector(95, 435, 95, 255, marker_end="arrow-inherit"))

    col1 = [
        (390, 82, 148, 24, ["UC-B03/B12: Tìm kiếm lai & gợi ý"], VP_BLUE),
        (390, 146, 148, 24, ["UC-B04/B20*: Xem sản phẩm & phân loại"], VP_BLUE),
        (390, 210, 148, 24, ["UC-B01/B02/B11: Đăng ký OTP & Đăng nhập"], VP_BLUE),
        (390, 274, 148, 24, ["UC-B19: Quản lý phiên & đổi email OTP"], VP_BLUE),
        (390, 338, 148, 24, ["UC-B05: Quản lý giỏ hàng theo cửa hàng"], VP_BLUE),
        (390, 402, 148, 24, ["UC-B06*/B16: Đặt hàng & mua Flash Sale"], VP_BLUE),
        (390, 466, 148, 24, ["UC-B08/B17/B26: Theo dõi & đổi địa chỉ"], VP_BLUE),
        (390, 530, 148, 24, ["UC-B09/B10: Trả hàng/hoàn tiền & đánh giá"], VP_BLUE),
        (390, 594, 148, 24, ["UC-B14/B23*: Nhắn tin & nhận thông báo"], VP_BLUE),
        (390, 648, 148, 24, ["UC-AI01/02/11*: Trợ lý AI tư vấn & RAG"], VP_YELLOW),
    ]
    col2 = [
        (795, 146, 148, 24, ["UC-AI05: Xem tóm tắt đánh giá AI"], VP_YELLOW),
        (795, 274, 148, 24, ["UC-SHIP01*: Sổ địa chỉ 34 tỉnh 2 cấp"], VP_BLUE),
        (795, 366, 148, 24, ["UC-B15*/B22: Lưu & áp mã giảm giá"], VP_BLUE),
        (795, 434, 148, 24, ["UC-B07/PAY01*/02/B25: COD/VietQR/ZaloPay"], VP_BLUE),
        (795, 594, 148, 24, ["UC-AI12*: Chuyển tiếp nhân viên CSKH"], VP_YELLOW),
        (795, 648, 148, 24, ["UC-AI03/04: Tra đơn & thẻ thêm giỏ AI"], VP_YELLOW),
    ]

    for i in [0, 1, 2]:
        p.append(connector(112, 190, col1[i][0] - col1[i][2], col1[i][1]))
    for i in range(3, len(col1)):
        p.append(connector(112, 480, col1[i][0] - col1[i][2], col1[i][1]))

    # include / extend dashed links
    p.append(connector(col1[1][0] + col1[1][2], col1[1][1], col2[0][0] - col2[0][2], col2[0][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[3][0] + col1[3][2], col1[3][1], col2[1][0] - col2[1][2], col2[1][1], dashed=True, marker_end="arrow-open", label="<<include>>"))
    p.append(connector(col1[5][0] + col1[5][2], col1[5][1], col2[2][0] - col2[2][2], col2[2][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[5][0] + col1[5][2], col1[5][1], col2[3][0] - col2[3][2], col2[3][1], dashed=True, marker_end="arrow-open", label="<<include>>"))
    p.append(connector(col1[9][0] + col1[9][2], col1[9][1], col2[4][0] - col2[4][2], col2[4][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[9][0] + col1[9][2], col1[9][1], col2[5][0] - col2[5][2], col2[5][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))

    for cx, cy, rx, ry, lines, fill in col1 + col2:
        p.append(usecase_oval(cx, cy, rx, ry, lines, fill=fill, font_size=11.1))
    p.append(
        uml_note(
            525,
            690,
            485,
            48,
            [
                "Màu vàng: Chức năng Trợ lý AI / RAG / Chuyển tiếp CSKH",
                "Dấu (*): Triển khai một phần; không vẽ UC-B24, UC-B27 (chưa cài)",
            ],
            fill=VP_BLUE,
        )
    )
    return svg_wrap(w, h, "\n".join(p))


def fig_2_3_uc_seller() -> str:
    """Hình 2.3: Biểu đồ Use Case chi tiết phân hệ Người bán."""
    w, h = 1020, 696
    p = [system_boundary(195, 16, 795, 610, "Phân hệ Người bán (Kênh Người Bán /seller)", fill=VP_BLUE)]
    p.append(actor_stickman(95, 320, ["Người bán", "(Chủ cửa hàng)"]))

    col1 = [
        (395, 84, 152, 24, ["UC-S01/SHIP06*: Mở cửa hàng & kho lấy hàng"], VP_BLUE),
        (395, 154, 152, 24, ["UC-S02/S03/S07: Sản phẩm, biến thể & tồn kho"], VP_BLUE),
        (395, 224, 152, 24, ["UC-S04/S15: Xử lý đơn & in vận đơn"], VP_BLUE),
        (395, 294, 152, 24, ["UC-S10: Xử lý yêu cầu trả hàng/hoàn tiền"], VP_BLUE),
        (395, 364, 152, 24, ["UC-S05/S08*/S18: Mã giảm giá & Flash Sale"], VP_BLUE),
        (395, 434, 158, 24, ["UC-S06/S17/PAY05: Số dư có thể rút & rút tiền"], VP_BLUE),
        (395, 504, 152, 24, ["UC-S12: Thiết kế website 8 mẫu & tên miền"], VP_BLUE),
        (395, 574, 152, 24, ["UC-S09: Tin nhắn & lời chào tự động"], VP_BLUE),
    ]
    col2 = [
        (790, 120, 148, 24, ["UC-S13: Nhập sản phẩm hàng loạt CSV"], VP_BLUE),
        (790, 188, 148, 24, ["UC-AI06: AI sinh mô tả sản phẩm"], VP_YELLOW),
        (790, 258, 148, 24, ["UC-SHIP03/08: Tạo vận đơn chiều đi/hoàn"], VP_BLUE),
        (790, 434, 148, 24, ["UC-AI09*: Báo cáo AI & Cài đặt Trợ lý AI"], VP_YELLOW),
        (790, 504, 148, 24, ["Trang nội dung, bộ sưu tập & khách hàng"], VP_BLUE),
        (790, 574, 148, 24, ["UC-AI10: AI gợi ý câu trả lời Tin nhắn"], VP_YELLOW),
    ]

    for uc in col1:
        p.append(connector(112, 320, uc[0] - uc[2], uc[1]))
    p.append(connector(col1[1][0] + col1[1][2], col1[1][1], col2[0][0] - col2[0][2], col2[0][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[1][0] + col1[1][2], col1[1][1], col2[1][0] - col2[1][2], col2[1][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[2][0] + col1[2][2], col1[2][1], col2[2][0] - col2[2][2], col2[2][1], dashed=True, marker_end="arrow-open", label="<<include>>"))
    p.append(connector(col1[5][0] + col1[5][2], col1[5][1], col2[3][0] - col2[3][2], col2[3][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[6][0] + col1[6][2], col1[6][1], col2[4][0] - col2[4][2], col2[4][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))
    p.append(connector(col1[7][0] + col1[7][2], col1[7][1], col2[5][0] - col2[5][2], col2[5][1], dashed=True, marker_end="arrow-open", label="<<extend>>"))

    for cx, cy, rx, ry, lines, fill in col1 + col2:
        p.append(usecase_oval(cx, cy, rx, ry, lines, fill=fill, font_size=11.1))
    p.append(
        uml_note(
            515,
            634,
            475,
            48,
            [
                "Màu vàng: Trợ lý AI & công cụ AI hỗ trợ Người bán (JWT cửa hàng)",
                "Dấu (*): Triển khai một phần; không vẽ UC-S14, UC-S16 (chưa cài)",
            ],
            fill=VP_BLUE,
        )
    )
    return svg_wrap(w, h, "\n".join(p))


def fig_2_4_uc_admin() -> str:
    """Hình 2.4: Biểu đồ Use Case chi tiết phân hệ Quản trị nền tảng (6 vai trò RBAC)."""
    w, h = 1060, 728
    p = [system_boundary(210, 16, 640, 640, "Phân hệ Quản trị nền tảng (/admin — RBAC 6 vai trò / 56 quyền)", fill=VP_BLUE)]

    # Left 3 roles
    p.append(actor_stickman(95, 130, ["super_admin /", "admin"]))
    p.append(actor_stickman(95, 340, ["moderator", "(Kiểm duyệt)"]))
    p.append(actor_stickman(95, 550, ["cskh", "(Chăm sóc KH)"]))

    # Right 2 roles
    p.append(actor_stickman(955, 220, ["accountant", "(Kế toán)"]))
    p.append(actor_stickman(955, 480, ["ops", "(Vận hành)"]))

    ucs = [
        (530, 80, 200, 23, ["UC-A03/A11: Quản lý tài khoản, vai trò & Nhật ký"], VP_BLUE),
        (530, 146, 200, 23, ["UC-A01: Duyệt KYC cửa hàng & tạm khóa 2 người"], VP_BLUE),
        (530, 212, 200, 23, ["UC-A02/A15: Kiểm duyệt sản phẩm & từ khóa cấm"], VP_BLUE),
        (530, 278, 200, 23, ["Quản lý Website cửa hàng & tạm khóa website"], VP_BLUE),
        (530, 344, 200, 23, ["UC-A05: Phân xử khiếu nại trả hàng leo thang"], VP_BLUE),
        (530, 410, 200, 23, ["UC-AI12*: Hàng đợi phiếu hỗ trợ CSKH (/admin/support)"], VP_YELLOW),
        (530, 476, 200, 23, ["UC-PAY03*/04*/05/07/A14: Đối soát, hoàn & rút tiền"], VP_BLUE),
        (530, 542, 200, 23, ["UC-A09/A12/A13: Cấu hình phí, vận chuyển & thanh toán"], VP_BLUE),
        (530, 608, 200, 23, ["UC-A04*/A06/A07: Danh mục, thống kê, Flash Sale, Reindex"], VP_BLUE),
    ]

    # Connections matching pkg/common/auth/capabilities.json
    for i in [0, 1, 2]:
        p.append(connector(112, 130, ucs[i][0] - ucs[i][2], ucs[i][1]))
    for i in [1, 2, 3]:
        p.append(connector(112, 340, ucs[i][0] - ucs[i][2], ucs[i][1]))
    for i in [4, 5]:
        p.append(connector(112, 550, ucs[i][0] - ucs[i][2], ucs[i][1]))
    for i in [6, 7]:
        p.append(connector(938, 220, ucs[i][0] + ucs[i][2], ucs[i][1]))
    for i in [1, 3, 4, 5, 7, 8]:
        p.append(connector(938, 480, ucs[i][0] + ucs[i][2], ucs[i][1]))

    for cx, cy, rx, ry, lines, fill in ucs:
        p.append(usecase_oval(cx, cy, rx, ry, lines, fill=fill, font_size=11.0))
    p.append(
        uml_note(
            180,
            668,
            700,
            46,
            [
                "super_admin (56 quyền), admin (54 quyền) truy cập đủ 9 nhóm; vai trò khác xem Bảng 2.2",
                "Dấu (*): Triển khai một phần; không vẽ UC-A08, UC-A16 (mức Thấp, chưa cài đặt)",
            ],
            fill=VP_BLUE,
        )
    )
    return svg_wrap(w, h, "\n".join(p))


def fig_2_5_act_auth() -> str:
    """Hình 2.5: Activity Swimlane — Đăng ký tài khoản OTP & rollback lỗi Redis/NATS (chuẩn image4.png)."""
    lanes = [("Người dùng", 250), ("Web BFF / Gateway", 260), ("User Service & Infra", 340)]
    h = 770
    frame, cx = swimlane_frame(lanes, h)
    p = [frame]

    p.append(activity_start(cx[0], 78))
    p.append(activity_action(cx[0], 132, 214, 44, ["Họ tên, email, điện thoại,", "mật khẩu (>= 8 ký tự) & gửi"]))
    p.append(activity_action(cx[1], 132, 210, 44, ["Kiểm tra Origin CSRF,", "Rate Limit & chuyển gRPC"]))
    p.append(activity_action(cx[2], 132, 264, 44, ["Chuẩn hóa email / điện thoại VN,", "kiểm tra trùng lặp trong DB"]))
    p.append(activity_decision(cx[2], 216, 78, 28, ["Hợp lệ &", "chưa tồn tại?"]))
    p.append(activity_action(cx[1], 216, 200, 42, ["Trả lỗi 400 / 409", "tiếng Việt an toàn"]))
    p.append(activity_action(cx[2], 304, 260, 44, ["Băm Argon2id & tạo user", "trạng thái PENDING_VERIFICATION"]))
    p.append(activity_action(cx[2], 386, 260, 46, ["Lưu OTP 6 số vào Redis", "& publish user.registered (NATS)"]))
    p.append(activity_decision(cx[2], 472, 85, 28, ["Redis & NATS", "thành công?"]))
    p.append(activity_action(cx[1], 472, 216, 48, ["Trả 503 lỗi tạm thời", "& ghi log chẩn đoán an toàn"]))
    p.append(activity_action(cx[2], 558, 285, 48, ["Rollback: Xóa OTP Redis &", "xóa user PENDING_VERIFICATION"], fill="#FCE8E6"))
    p.append(activity_action(cx[0], 630, 228, 46, ["Nhận email OTP (Resend/Mailpit)", "& nhập mã OTP 6 số"]))
    p.append(activity_action(cx[2], 630, 260, 46, ["Xác thực OTP nguyên tử (Lua)", "& kích hoạt status = ACTIVE"]))
    p.append(activity_action(cx[0], 714, 228, 42, ["Tự đăng nhập (hoặc Đăng nhập)", "và cấp phiên làm việc"]))
    p.append(activity_end(cx[2], 714))

    # Edges
    p.append(polyline_connector([(cx[0], 89), (cx[0], 110)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[0] + 107, 132), (cx[1] - 105, 132)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] + 105, 132), (cx[2] - 132, 132)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 154), (cx[2], 188)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2] - 78, 216), (cx[1] + 100, 216)], marker_end="arrow-open", label="[Không]", label_pos=(cx[2] - 115, 208)))
    p.append(polyline_connector([(cx[1], 237), (cx[1], 266), (cx[0], 266), (cx[0], 154)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 244), (cx[2], 282)], marker_end="arrow-open", label="[Có]", label_pos=(cx[2] + 22, 264)))
    p.append(polyline_connector([(cx[2], 326), (cx[2], 363)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 409), (cx[2], 444)], marker_end="arrow-open"))
    # Failure rollback branch
    p.append(polyline_connector([(cx[2], 500), (cx[2], 534)], marker_end="arrow-open", label="[Không]", label_pos=(cx[2] + 28, 518)))
    p.append(polyline_connector([(cx[2] - 142, 558), (cx[1], 558), (cx[1], 496)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] - 108, 472), (cx[0] + 40, 472), (cx[0] + 40, 154)], marker_end="arrow-open"))
    # Success branch
    p.append(polyline_connector([(cx[2] + 85, 472), (cx[2] + 155, 472), (cx[2] + 155, 594), (cx[0], 594), (cx[0], 607)], marker_end="arrow-open", label="[Có — 201]", label_pos=(cx[2] + 115, 464)))
    p.append(polyline_connector([(cx[0] + 114, 630), (cx[2] - 130, 630)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 653), (cx[2], 676), (cx[0], 676), (cx[0], 693)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[0] + 114, 714), (cx[2] - 12, 714)], marker_end="arrow-open"))

    return svg_wrap(882, h + 32, "\n".join(p))


def fig_2_6_act_checkout() -> str:
    """Hình 2.6: Activity Swimlane — Quy trình đặt hàng đa phương thức (COD / VietQR / Ví ZaloPay)."""
    lanes = [("Người mua", 240), ("Order Service (Saga)", 310), ("Product / Promo / Payment", 310)]
    h = 770
    frame, cx = swimlane_frame(lanes, h)
    p = [frame]

    p.append(activity_start(cx[0], 76))
    p.append(activity_action(cx[0], 130, 212, 46, ["Chọn sản phẩm, địa chỉ,", "mã giảm giá & chọn Đặt hàng"]))
    p.append(activity_action(cx[1], 130, 244, 46, ["Kiểm tra Idempotency-Key,", "phí vận chuyển & rủi ro COD"]))
    p.append(activity_action(cx[2], 216, 256, 46, ["Giữ tồn SKU (Optimistic Lock)", "& giữ suất Flash Sale / mã (Lua)"]))
    p.append(activity_decision(cx[1], 298, 86, 28, ["Giữ tồn &", "khuyến mãi OK?"]))
    p.append(activity_action(cx[0], 298, 196, 44, ["Nhận thông báo hết hàng /", "hết suất & quay lại giỏ"]))
    p.append(activity_action(cx[1], 382, 250, 46, ["Lưu checkout_groups + orders", "+ outbox_events trong 1 TX"]))
    p.append(activity_action(cx[2], 464, 268, 46, ["CreatePayment (Rust): tạo giao dịch", "COD / mã VietQR / Ví ZaloPay"]))
    p.append(activity_decision(cx[1], 546, 86, 28, ["Tạo thanh toán", "thành công?"]))
    p.append(activity_action(cx[2], 546, 250, 46, ["Bù trừ Saga: hủy đơn, trả tồn", "SKU & hoàn suất khuyến mãi"], fill="#FCE8E6"))
    p.append(activity_decision(cx[0], 630, 82, 28, ["Phương thức", "COD?"]))
    p.append(activity_action(cx[1], 630, 240, 44, ["Chuyển CONFIRMED ngay", "& đẩy event order.confirmed"]))
    p.append(activity_action(cx[0], 714, 212, 46, ["Quét VietQR / Ví ZaloPay,", "nhận kết quả (SSE / polling)"]))
    p.append(activity_action(cx[2], 714, 246, 46, ["Webhook tiền về -> ghi sổ cái", "kép & phát payment.succeeded"]))
    p.append(activity_end(cx[1], 714))

    p.append(polyline_connector([(cx[0], 87), (cx[0], 107)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[0] + 106, 130), (cx[1] - 122, 130)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 153), (cx[1], 216), (cx[2] - 128, 216)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 239), (cx[2], 260), (cx[1], 260), (cx[1], 270)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] - 86, 298), (cx[0] + 98, 298)], marker_end="arrow-open", label="[Không]", label_pos=(cx[1] - 120, 290)))
    p.append(polyline_connector([(cx[1], 326), (cx[1], 359)], marker_end="arrow-open", label="[Có]", label_pos=(cx[1] + 22, 344)))
    p.append(polyline_connector([(cx[1], 405), (cx[1], 464), (cx[2] - 134, 464)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2], 487), (cx[2], 506), (cx[1], 506), (cx[1], 518)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] + 86, 546), (cx[2] - 125, 546)], marker_end="arrow-open", label="[Không]", label_pos=(cx[1] + 122, 538)))
    p.append(polyline_connector([(cx[1], 574), (cx[1], 594), (cx[0], 594), (cx[0], 602)], marker_end="arrow-open", label="[Có]", label_pos=(cx[1] - 30, 588)))
    p.append(polyline_connector([(cx[0] + 82, 630), (cx[1] - 120, 630)], marker_end="arrow-open", label="[COD]", label_pos=(cx[0] + 115, 622)))
    p.append(polyline_connector([(cx[0], 658), (cx[0], 691)], marker_end="arrow-open", label="[Online]", label_pos=(cx[0] + 32, 676)))
    p.append(polyline_connector([(cx[0] + 106, 714), (cx[1] - 12, 714)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[2] - 123, 714), (cx[1] + 12, 714)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 652), (cx[1], 702)], marker_end="arrow-open"))

    return svg_wrap(892, h + 32, "\n".join(p))


def fig_2_7_act_return() -> str:
    """Hình 2.7: Activity Swimlane — Quy trình trả hàng/hoàn tiền và phân xử khiếu nại."""
    lanes = [("Người mua", 220), ("Người bán", 230), ("Quản trị (Admin/CSKH)", 230), ("Order / Payment / Ship", 240)]
    h = 650
    frame, cx = swimlane_frame(lanes, h)
    p = [frame]

    p.append(activity_start(cx[0], 76))
    p.append(activity_action(cx[0], 130, 198, 46, ["Gửi yêu cầu trả hàng", "(<= 7 ngày) + bằng chứng"]))
    p.append(activity_action(cx[1], 130, 194, 46, ["Xem xét yêu cầu trả hàng", "(tự duyệt sau 3 ngày)"]))
    p.append(activity_decision(cx[1], 220, 74, 28, ["Người bán", "chấp nhận?"]))
    p.append(activity_action(cx[0], 220, 184, 46, ["Khiếu nại leo thang", "(ESCALATED)"]))
    p.append(activity_action(cx[2], 298, 210, 48, ["Nhận thông báo theo quyền", "& phân xử (REFUND/EXCHANGE)"]))
    p.append(activity_action(cx[3], 386, 210, 48, ["Tạo vận đơn chiều hoàn", "(GHN/GHTK/Mock, COD = 0)"]))
    p.append(activity_action(cx[1], 472, 194, 44, ["Xác nhận đã nhận lại hàng", "& cộng lại tồn kho ngay"]))
    p.append(activity_action(cx[3], 556, 224, 50, ["Hoàn từng khoản (cả phụ phí):", "VietQR 2 bước / ZaloPay"]))
    p.append(activity_end(cx[0], 556))

    p.append(polyline_connector([(cx[0], 87), (cx[0], 107)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[0] + 99, 130), (cx[1] - 97, 130)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 153), (cx[1], 192)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1] - 74, 220), (cx[0] + 92, 220)], marker_end="arrow-open", label="[Từ chối]", label_pos=(cx[1] - 102, 212)))
    p.append(polyline_connector([(cx[0], 243), (cx[0], 298), (cx[2] - 105, 298)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 248), (cx[1], 386), (cx[3] - 105, 386)], marker_end="arrow-open", label="[Yêu cầu gửi về]", label_pos=(cx[1] + 55, 378)))
    p.append(polyline_connector([(cx[2], 322), (cx[2], 350), (cx[3], 350), (cx[3], 362)], marker_end="arrow-open", label="[Hoàn tiền/Trả hàng]", label_pos=(cx[2] + 90, 343)))
    p.append(polyline_connector([(cx[3], 410), (cx[3], 472), (cx[1] + 97, 472)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[1], 494), (cx[1], 556), (cx[3] - 112, 556)], marker_end="arrow-open"))
    p.append(polyline_connector([(cx[3], 581), (cx[3], 612), (cx[0], 612), (cx[0], 568)], marker_end="arrow-open", label="[REFUNDED]", label_pos=(cx[2], 605)))

    return svg_wrap(952, h + 32, "\n".join(p))


def fig_2_8_seq_login() -> str:
    """Hình 2.8: Sequence BCE — Đăng nhập & xoay vòng Refresh Token qua BFF."""
    participants = [
        ("u", "actor", ["Người dùng"]),
        ("bff", "boundary", ["Web BFF", "(/api/auth/login)"]),
        ("gw", "control", ["API Gateway", "(RateLimit)"]),
        ("usr", "control", ["UserService", "(Argon2id/Ed25519)"]),
        ("db", "entity", ["PostgreSQL &", "Redis Security"]),
    ]
    messages = [
        (0, 1, "1: Nhập email, mật khẩu và chọn Đăng nhập", "sync"),
        (1, 1, "2: Kiểm tra CSRF Origin / Same-Origin", "self"),
        (1, 2, "3: POST /api/v1/auth/login (traceparent, XFF)", "sync"),
        (2, 2, "4: Kiểm tra RateLimitAuth (30 req/phút/IP)", "self"),
        (2, 3, "5: gRPC UserService.Login(email, password)", "sync"),
        (3, 4, "6: IsLoginLocked(email) & GetUserByEmail", "sync"),
        (4, 3, "7: Trả bản ghi user (hash Argon2id, status)", "ret"),
        (3, 3, "8: Verify(password, hash) & kiểm tra ACTIVE", "self"),
        (3, 3, "9: Ký Access JWT (Ed25519, 15m) + Refresh Token", "self"),
        (3, 4, "10: Lưu refresh_tokens (family_id) & activity log", "sync"),
        (4, 3, "11: Commit giao dịch & xóa bộ đếm sai mật khẩu", "ret"),
        (3, 2, "12: LoginResponse(access_token, refresh_token, user)", "ret"),
        (2, 1, "13: 200 OK JSON + X-Trace-Id", "ret"),
        (1, 1, "14: Set Cookie HttpOnly Host-Only (__Host-nm_at/rt)", "self"),
        (1, 0, "15: Trả user JSON & chuyển hướng theo vai trò", "ret"),
        (1, 2, "16: Access JWT hết hạn -> POST /api/v1/auth/refresh", "sync"),
        (2, 3, "17: gRPC UserService.RefreshToken(refresh_token)", "sync"),
        (3, 4, "18: [Hợp lệ] Xoay vòng token cùng family_id (giữ hạn trần)", "sync"),
        (3, 1, "19: Trả cặp token mới -> BFF cập nhật cookie phiên", "ret"),
        (3, 4, "20: [Dùng lại token cũ] Thu hồi toàn bộ family_id", "sync"),
        (3, 1, "21: Trả 401 -> BFF xóa cookie, buộc đăng nhập lại", "ret"),
    ]
    frames = [("alt", "[Refresh Token hợp lệ] / [Dùng lại token cũ]", 17, 20, 19)]
    return build_sequence_svg(participants, messages, frames=frames, col_spacing=248, step_h=42)


def fig_2_9_seq_checkout_saga() -> str:
    """Hình 2.9: Sequence BCE — Checkout Saga & xử lý bù trừ khi thanh toán thất bại."""
    participants = [
        ("u", "actor", ["Người mua"]),
        ("ord", "control", ["OrderService", "(Saga Orchestrator)"]),
        ("prd", "entity", ["ProductService", "(SKU Lock)"]),
        ("prm", "entity", ["PromotionService", "(Redis Lua)"]),
        ("pay", "entity", ["PaymentService", "(Rust Ledger)"]),
    ]
    messages = [
        (0, 1, "1: POST /api/checkout (Idempotency-Key)", "sync"),
        (1, 1, "2: Kiểm Idempotency, tính phí ship (Shipping) & rủi ro COD", "self"),
        (1, 2, "3: ReserveStock(skus) [Token order-service, Optimistic Lock]", "sync"),
        (2, 1, "4: Reserved OK (reservation_group_id)", "ret"),
        (1, 3, "5: ReservePromotion(vouchers, flash) [Redis Lua]", "sync"),
        (3, 1, "6: Promotion Reserved OK", "ret"),
        (1, 1, "7: TX DB: Lưu checkout_groups + orders + outbox", "self"),
        (1, 4, "8: CreatePayment(checkout_group_id, method, amount_vnd)", "sync"),
        (4, 1, "9: [Thành công] PaymentCreated (COD / QR / Ví ZaloPay)", "ret"),
        (1, 0, "10: Trả 201 Created + thông tin thanh toán", "ret"),
        (4, 1, "11: [Lỗi tạo thanh toán] Trả lỗi / Timeout", "ret"),
        (1, 3, "12: Bù trừ: ReleasePromotion(checkout_group_id)", "sync"),
        (1, 2, "13: Bù trừ: ReleaseStock(checkout_group_id)", "sync"),
        (1, 0, "14: Hủy nhóm đơn & trả lỗi an toàn", "ret"),
    ]
    frames = [("alt", "[CreatePayment OK] / [Lỗi -> Bù trừ Saga]", 8, 13, 10)]
    return build_sequence_svg(participants, messages, frames=frames, col_spacing=252, step_h=42)


def fig_2_10_seq_webhook_ledger() -> str:
    """Hình 2.10: Sequence BCE — Xử lý Webhook thanh toán (HMAC/Replay/Idempotent) & Sổ cái kép."""
    participants = [
        ("p", "actor", ["Cổng thanh toán", "(VietQR/ZaloPay)"]),
        ("gw", "boundary", ["API Gateway", "(Webhook Route)"]),
        ("pay", "control", ["PaymentService", "(Rust Axum)"]),
        ("db", "entity", ["payment_db", "(Ledger & Outbox)"]),
        ("nats", "entity", ["NATS JetStream", "& OrderService"]),
    ]
    messages = [
        (0, 1, "1: POST /webhooks/{vietqr|zalopay|payment} (HMAC, X-Timestamp)", "sync"),
        (1, 2, "2: Chuyển tiếp raw body & headers (RateLimitWebhook)", "sync"),
        (2, 2, "3: Kiểm tra HMAC-SHA256 (constant-time) & |Δt| <= 300s", "self"),
        (2, 3, "4: INSERT webhook_events (UNIQUE provider_tx_id)", "sync"),
        (3, 2, "5: [Trùng giao dịch] Bỏ qua, trả 200 OK (Idempotent)", "ret"),
        (2, 2, "6: Đối chiếu mã đơn & kiểm khớp chính xác amount_vnd", "self"),
        (2, 3, "7: TX: Ghi cặp bút toán Nợ/Có (SUM debit == SUM credit)", "sync"),
        (2, 3, "8: TX: Cập nhật payment=PAID + outbox payment.succeeded", "sync"),
        (3, 2, "9: Commit TX thành công (Trigger DB kiểm cân bằng)", "ret"),
        (2, 0, "10: Trả 200 OK xác nhận đã tiếp nhận webhook", "ret"),
        (3, 4, "11: OutboxRelay phát payment.succeeded -> Order CONFIRMED", "async"),
    ]
    frames = [("opt", "[Webhook gửi lặp lại cùng provider_tx_id]", 3, 4, None)]
    return build_sequence_svg(participants, messages, frames=frames, col_spacing=248, step_h=42, left_pad=140)


def fig_2_11_seq_ai_rag() -> str:
    """Hình 2.11: Sequence BCE — Trợ lý AI RAG, Guardrail & Tool Calling theo JWT."""
    participants = [
        ("u", "actor", ["Người mua"]),
        ("bff", "boundary", ["Web BFF", "(/api/assistant/chat)"]),
        ("ai", "control", ["AssistantService", "(Guardrail/Quota)"]),
        ("srch", "entity", ["SearchService", "(Meili+pgvector)"]),
        ("llm", "entity", ["LLM API &", "Gateway Tools"]),
    ]
    messages = [
        (0, 1, "1: Gửi câu hỏi tư vấn / tra đơn trên website cửa hàng", "sync"),
        (1, 2, "2: POST SSE (đính kèm User JWT + shop_id từ Host)", "sync"),
        (2, 2, "3: Kiểm Redis Quota (50k token/user, 50k₫/shop) & Guardrail", "self"),
        (2, 3, "4: gRPC Search(query, shop_id) + Chính sách/câu hỏi shop", "sync"),
        (3, 2, "5: Trả sản phẩm đúng cửa hàng + tài liệu chính sách", "ret"),
        (2, 2, "6: Chuẩn hóa ký tự ẩn, lọc Injection & bọc <untrusted_data>", "self"),
        (2, 4, "7: Gọi LLM với ngữ cảnh RAG + 7 Tools theo vai trò", "sync"),
        (4, 2, "8: Yêu cầu gọi Tool (vd: get_order_status / handoff)", "ret"),
        (2, 4, "9: Gọi Gateway bằng CHÍNH User JWT (không có quyền riêng)", "sync"),
        (4, 2, "10: Trả dữ liệu đúng quyền user (hoặc thẻ xác nhận / phiếu CSKH)", "ret"),
        (2, 2, "11: Grounding Check (ID/giá VND) & lọc PII/Secret đầu ra", "self"),
        (2, 0, "12: Stream câu trả lời SSE + thẻ sản phẩm / xác nhận giỏ", "ret"),
    ]
    return build_sequence_svg(participants, messages, col_spacing=248, step_h=40)


def fig_2_12_seq_chat_offline() -> str:
    """Hình 2.12: Sequence BCE — Chat WebSocket đa bản sao & thông báo người nhận offline (UC-B14)."""
    participants = [
        ("u", "actor", ["Người gửi", "(Mua / Bán)"]),
        ("chat", "control", ["ChatService", "(WS Hub)"]),
        ("db", "entity", ["chat_db", "(Msg + Outbox)"]),
        ("redis", "entity", ["Redis Pub/Sub", "& Presence"]),
        ("notif", "entity", ["NATS JetStream", "& Notification"]),
    ]
    messages = [
        (0, 1, "1: Gửi tin nhắn qua WebSocket (đã xác thực ws-ticket)", "sync"),
        (1, 3, "2: Kiểm tra hiện diện đa bản sao (isRecipientOnline)", "sync"),
        (3, 1, "3: Trả trạng thái online / offline của người nhận", "ret"),
        (1, 2, "4: TX: Lưu chat_messages (seq tăng dần) & cập nhật hội thoại", "sync"),
        (1, 2, "5: TX: Ghi chat.message_created vào outbox", "sync"),
        (2, 1, "6: Commit giao dịch thành công", "ret"),
        (1, 3, "7: Publish tin nhắn lên kênh Redis Pub/Sub (đồng bộ bản sao)", "async"),
        (1, 0, "8: Trả ACK tin nhắn (id, seq, created_at) qua WS", "ret"),
        (2, 4, "9: OutboxRelay đẩy chat.message_created lên NATS NEXUSMART", "async"),
        (4, 4, "10: Notification tạo thông báo & Web Push", "self"),
    ]
    frames = [("opt", "[Người nhận offline]", 4, 4, None)]
    return build_sequence_svg(participants, messages, frames=frames, col_spacing=264, step_h=42, right_pad=350)


CH1_CH2_DIAGRAMS = {
    "fig_1_1_business_flow": fig_1_1_business_flow,
    "fig_2_1_uc_overview": fig_2_1_uc_overview,
    "fig_2_2_uc_buyer": fig_2_2_uc_buyer,
    "fig_2_3_uc_seller": fig_2_3_uc_seller,
    "fig_2_4_uc_admin": fig_2_4_uc_admin,
    "fig_2_5_act_auth": fig_2_5_act_auth,
    "fig_2_6_act_checkout": fig_2_6_act_checkout,
    "fig_2_7_act_return": fig_2_7_act_return,
    "fig_2_8_seq_login": fig_2_8_seq_login,
    "fig_2_9_seq_checkout_saga": fig_2_9_seq_checkout_saga,
    "fig_2_10_seq_webhook_ledger": fig_2_10_seq_webhook_ledger,
    "fig_2_11_seq_ai_rag": fig_2_11_seq_ai_rag,
    "fig_2_12_seq_chat_offline": fig_2_12_seq_chat_offline,
}
