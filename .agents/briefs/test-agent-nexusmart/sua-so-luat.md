# Brief: sửa sổ luật nexusmart theo báo cáo 4 cụm kịch bản (17/12/2026)

Sổ luật `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/so-luat-nexusmart.md` (bản v1 đã lưu ở `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/so-luat-nexusmart.v1.md`) và 144 kịch bản `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/kich-ban/nexusmart/*.md`
trích NGUYÊN VĂN luật của sổ. Bốn báo cáo `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/kich-ban/bao-cao-{A,B,C,D}.md` có mục «Luật thiếu trong sổ»: luật ghi sai, luật thiếu, và chỗ mã
tự mâu thuẫn. Em CHỈ đọc repo (worktree này, commit 32ca5883) và sửa các tệp trong `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart`. Không sửa mã, không chạy stack, không gọi prod, không commit.

## Việc
1. Với mỗi mục «Luật thiếu trong sổ» của 4 báo cáo: tự kiểm lại trên mã (đừng tin báo cáo). Rồi:
   - Luật trong sổ SAI so với mã ⇒ sửa câu luật cho đúng mã.
   - Luật THIẾU ⇒ thêm luật mới vào đúng mục H2/H3, cùng dạng (nguồn, «kiểm lần cuối: 2026-12-17»).
   - Mã TỰ MÂU THUẪN hay nghi là LỖI SẢN PHẨM (ví dụ giao diện chặn 90% mà backend cho 99%; `/help#bao-mat` mở sai thẻ; ngưỡng số điện thoại
     trình duyệt khác máy chủ; ô kiểm tên miền phụ bỏ sót tiền tố cấm; lý do 3 ký tự ở màn này 4 ký tự ở màn kia): KHÔNG viết thành luật như hành vi
     đúng. Ghi vào tệp mới `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/loi-doc-ma.md`: mỗi lỗi một mục (tiêu đề, hành vi hiện tại `tệp:dòng`, vì sao nghi là lỗi, mức P1/P2/P3, đề xuất sửa
     một câu). Nếu sổ luật đang ghi hành vi lỗi như luật thì sửa câu luật để không khẳng định phần lỗi.
2. Câu luật nào em sửa: grep mọi kịch bản trích câu cũ (`so-luat/nexusmart.md`: "…") và thay bằng câu mới NGUYÊN VĂN. Nếu nội dung mới làm điều kiện
   «Phải đúng» của kịch bản đó sai thì sửa điều kiện/bước tối thiểu cho khớp mã (giữ phần đầu, H1, giọng văn, đánh số).
3. Không đổi chữ của các luật không liên quan (kịch bản trích nguyên văn).
4. Bản khai hệ `/Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/he-thong-nexusmart.md` KHÔNG sửa (manager sửa).

## Kiểm trước khi báo xong
`python3 /Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/cong-cu/soat_kb.py /Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/kich-ban/nexusmart /Users/Apple/Document/nexusmart-test-agent` ⇒ `loi` rỗng.
`diff /Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/du-lieu/so-luat-nexusmart.v1.md /Users/Apple/Document/nexusmart/_ledgers/2026-12-17-test-agent-nexusmart/so-luat-nexusmart.md | head` để tự xem phạm vi sửa.

## Báo cuối (≤ 15 dòng)
Số luật sửa / thêm, số lỗi ghi vào `loi-doc-ma.md` theo mức, số kịch bản đã cập nhật câu trích, kết quả soát.
