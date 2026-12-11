Lượt cuối task B: thay số E2E bằng kết quả gate manager vừa chạy (11/12/2026 23:09–23:19, commit 65df36be, stack đầy đủ):
- make e2e: 71 tệp, 120 ca kiểm thử (hàm Test cấp cao nhất; 121 hàm `func Test` gồm cả `TestMain` nên không tính), 119 đạt, 1 bỏ qua có chủ đích (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, kịch bản lỗi phải tắt search thủ công), 0 lỗi, 427,5 s.
- make e2e-web: 24 tệp, 94 ca, 94 đạt, 0 lỗi, 73,5 s.

Sửa trong `bao-cao-do-an/docx/content/`:
1. Mọi chỗ "121 ca kiểm thử" → "120 ca kiểm thử" (ch4_impl_test.py:254, 275, 492; ch5_eval_appendix.py:181, 291, 462 và chỗ khác nếu có).
2. Bảng 4.2 (ch4_impl_test.py:275-276):
   - Hàng make e2e: cột "Số ca / Mục" → "71 tệp kiểm thử,\n120 ca kiểm thử"; cột kết quả "PASS 100% (18,71 s)" → "119 đạt, 1 bỏ qua có chủ đích, 0 lỗi (427,5 s)".
   - Hàng make e2e-web: cột kết quả "PASS 100% (14,06 s)" → "PASS 100% (73,5 s)".
3. ch4_impl_test.py:266 "(cập nhật ngày 2026-12-07)" → "(lần chạy gần nhất ngày 2026-12-11 trên commit 65df36be)". Nếu câu "Toàn bộ ... đều đạt trạng thái xanh (EXIT 0)" cần thêm nửa câu cho đúng với ca bỏ qua thì thêm ngắn gọn; không viết lại đoạn.
4. Chỗ nào nói E2E backend "PASS 100%"/"100% đạt" thì sửa cho khớp "119/119 ca chạy đạt, 1 ca bỏ qua có chủ đích". Không đụng ch5_eval_appendix.py:340 (mốc 2026-12-07 của trạng thái Use Case) và các số đo khác (k6, chaos, restore drill, coverage, Rust 64/64...).
5. Build lại như lượt trước (`.venv/bin/python build_docx.py --no-word-update`, không `--render-diagrams`). Không commit, không docker.
6. Báo: bảng file:dòng trước → sau, output build, và grep xác nhận không còn "121 ca", "18,71", "14,06" trong content/ và docx.
