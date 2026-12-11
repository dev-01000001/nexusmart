Sửa tiếp task B (báo cáo đồ án), chỉ trong `bao-cao-do-an/docx/`. Không commit, không chạy docker.

1. Sơ đồ còn số cũ: đổi đúng 4 chuỗi rồi render lại ĐÚNG 4 PNG này, không render lại 16 sơ đồ còn lại.
   - `diagrams_ch3.py:38` "64 trang · 219 BFF route" → "65 trang · 254 BFF route" (fig_3_1_arch_overview)
   - `diagrams_ch3.py:122` "(219 route · HttpOnly)" → "(254 route · HttpOnly)" (fig_3_2_component_diagram)
   - `diagrams_ch3.py:309` "219 BFF" → "254 BFF" (fig_3_5_multitenant_host)
   - `diagrams_ch1_ch2.py:243` "54 quyền" → "56 quyền" (fig_2_4_uc_admin)
   Cách render: venv `bao-cao-do-an/docx/.venv` (tạo nếu chưa có: `/opt/homebrew/bin/python3 -m venv .venv && .venv/bin/pip install python-docx playwright`). Máy có Google Chrome ở `/Applications/Google Chrome.app`, `render_diagrams.py` đã thử `channel="chrome"` trước, nên không cần `playwright install`. Viết một lệnh/đoạn Python nhỏ gọi đúng hàm vẽ của 4 sơ đồ trên và hàm render SVG→PNG có sẵn trong `render_diagrams.py` (cùng scale 2.5), ghi đè đúng 4 file PNG trong `diagrams/`. Không sửa `render_diagrams.py` trừ khi bắt buộc (nếu sửa, ghi rõ lý do). Trước khi ghi đè, chép 4 PNG cũ sang `/private/tmp/claude-501/s/575078714096/scratchpad/png_old/` để manager so sánh. Báo kích thước (px) cũ/mới của 4 PNG.
2. Bảng 3.26 (`content/ch3_design.py` ~dòng 831): thêm `/admin/policies` vào cột "Tuyến URL đại diện" của hàng Trang Quản Trị (11 trang), sau `/admin/settings`.
3. Web unit test: chạy thật hôm nay được `tests 1158 / pass 1158 / fail 0`, 192 tệp `*.test.mjs` (`cd web && npm run test:unit`). Thay "698" bằng số này ở mọi chỗ trong `content/`: `ch4_impl_test.py:48`, `ch4_impl_test.py:278` ("698 / 698\n(91 file)" → "1158 / 1158\n(192 tệp)"), `ch4_impl_test.py:492`, `ch5_eval_appendix.py:181`, `ch5_eval_appendix.py:292`, `ch5_eval_appendix.py:461`. Giữ nguyên câu chữ khác.
4. KHÔNG đụng các dòng E2E (Bảng 4.2 cột thời gian "(18,71 s)", "(14,06 s)", mốc "cập nhật ngày 2026-12-07", và mọi chỗ "71 tệp/121 ca", "24 tệp/94 ca"): manager đang chạy gate và sẽ gửi số đo thật ở lượt sau.
5. Build lại: `cd bao-cao-do-an/docx && .venv/bin/python build_docx.py --no-word-update` (hoặc python hệ thống như lượt trước). Không dùng `--render-diagrams`.
6. Báo cáo: danh sách file:dòng đã sửa (trước → sau), kích thước 4 PNG cũ/mới, output build.
