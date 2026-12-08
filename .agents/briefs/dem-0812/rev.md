# Swarm `rev` — review CHỈ ĐỌC các commit của tác giả `thai` (07–08/12)

## Phạm vi: chỉ đọc
Không sửa/tạo/xoá file nào trừ file kết quả `.runs/dem-0812/review-thai.md`. Không chạy build/test/docker/mạng; chỉ `git log/show/diff`, rg, sed,
cat, codebase-memory. Các swarm khác đang sửa working tree: đọc code theo commit (`git show <sha>:<file>`) khi cần bản gốc.

## Việc
Review tìm LỖI THẬT (không góp ý phong cách) trong các commit `git log --author=thai 5f465e8d..HEAD` (khoảng 60 commit). Thứ tự ưu tiên:
1. Tiền/sổ cái: `309f1ba1` (payment), `ecaa4558` (order), `e259436a` (promotion), `613d7c28` (cart).
2. Xác thực/phiên/quyền: `75996bca`, `08f4476c`, `d95e8bc1`, `426a07ca`, `7d41ab44`, `fb620c1a` (user), `024635e1`, `04b06f97` (gateway),
   `1b9c6b7e`, `203a5888`, `dea6359e` (web BFF), `c084ec44` (secretbox/shipping fail-fast).
3. Bất đồng bộ/khoá/outbox: `17b27c26`, `45a71f20`, `66d40bfc`, `619d07f9` (chat), `30f6363d`, `b5f089b5`, `b6a944c2`, `d78f8f47` (assistant),
   `47205eb0` (shipping poller lease), `e5e9e951` (search), `cf449f72` (product import), `57dd8283`, `4ce6d6ed` (notification).
4. Hạ tầng: `a691c92b` (helm), `17669c20` (k8s secrets/backup/Dockerfiles/compose).
Với mỗi phát hiện: tự kiểm lại bằng cách đọc code tới dòng (gọi hàm, nhánh lỗi, transaction, khoá) trước khi ghi. Chỉ ghi khi có kịch bản cụ thể
(đầu vào/trạng thái → kết quả sai). Đã biết, KHÔNG ghi lại: (a) e2e PAY_B2 409→200 do đổi split hoàn tiền sau tất toán; (b) ảnh chat
`cdn.example.com` bị probe; (c) rate limit auth làm e2e chờ + hai nhóm auth chung khoá Redis; (d) gofmt `server_test.go`; (e) đổi email xong
web không đăng xuất.

## Kết quả `.runs/dem-0812/review-thai.md`
Bảng: mức (Cao/Vừa/Thấp) | commit | file:dòng | lỗi | kịch bản | đề xuất sửa (1 dòng). Cao = mất/sai tiền, lộ dữ liệu, vượt quyền, mất event,
deadlock/treo. Tối đa 25 dòng, xếp theo mức. Cuối file: danh sách commit đã đọc. Câu trả lời cuối: in lại bảng.
