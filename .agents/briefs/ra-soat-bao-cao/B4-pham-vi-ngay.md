Sửa một câu (chỉ `bao-cao-do-an/docx/content/ch4_impl_test.py` ~dòng 265-266), không commit, không docker.
Câu hiện tại gắn "lần chạy gần nhất ngày 2026-12-11 trên commit 65df36be" cho mọi bộ kiểm thử của Bảng 4.2, nhưng tối 11/12 chỉ chạy lại make e2e, make e2e-web và Web unit test. Các hàng Playwright, Payment Rust, Go Unit & DB Integration, Helm vẫn là số đo ngày 2026-12-07.
Viết lại phần ngoặc cho đúng phạm vi, ví dụ: "(make e2e, make e2e-web và Web unit test chạy lại ngày 2026-12-11 trên commit 65df36be; các bộ còn lại theo lần chạy ngày 2026-12-07)". Giữ nguyên nửa câu về 119/119 ca chạy và 1 ca bỏ qua có chủ đích. Không đổi gì khác.
Build lại: `cd bao-cao-do-an/docx && .venv/bin/python build_docx.py --no-word-update`. Báo câu trước → sau và output build.
