# T29 — Bản nháp `docs/SECURITY_REPORT.md` cho bộ nộp

Đọc `CHUNG.md` cùng thư mục trước. Thư mục làm việc: `/Users/Apple/nm-snap/odg-p24` (git worktree, detached HEAD).
Chỉ tạo đúng một file mới: `docs/SECURITY_REPORT.md`. Không sửa code, không commit, không chạy docker.

## Người đọc

Giảng viên chấm đồ án và chủ dự án. Họ đọc để biết hệ thống đã được rà bảo mật ra sao, đã sửa gì và còn hở gì. Viết
tiếng Việt, câu ngắn, thuật ngữ theo `.agents/briefs/thuat-ngu-chuan/glossary.md`. Không viết giọng quảng cáo, không
khen, không dùng từ như "toàn diện", "mạnh mẽ", "đảm bảo tuyệt đối".

## Nguồn

- `docs/research/on-dinh-dong-goi/kien-truc-bao-mat.md` (rà của phiên 6: mục 2.2 ứng viên, 2.3 đối chiếu 0A, 2.4
  trạng thái sửa).
- `docs/SECURITY_0A_REPORT.md` (báo cáo bảo mật đợt 0A).
- `docs/research/on-dinh-dong-goi/loi.md` (các lỗi sổ cái L-29 đến L-34 có liên quan an toàn tiền).
- Báo cáo agy trong `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/` có tên bắt đầu bằng `t6-sec`,
  `t17`, `t24`, nếu có.
- Mã nguồn tại HEAD của worktree này (đã gồm mọi bản sửa trên `main` và tàu 2).

## Yêu cầu

1. **Kiểm từng mục "đã sửa" bằng mã nguồn**, không chép lại tài liệu. Với mỗi mục, ghi `file:dòng` nơi kiểm soát
   nằm hiện nay. Nếu không tìm thấy kiểm soát trong code thì ghi "chưa xác nhận được" và nêu lý do.
2. **Trạng thái phát hành** của mỗi bản sửa, theo commit. Dùng `git merge-base --is-ancestor <commit> origin/main`
   và `origin/release/r2-t2`.
   - "Đã lên prod" nếu commit có trên `origin/main`.
   - "Trên tàu 2, chưa lên prod" nếu commit chỉ có trên `release/r2-t2`.
   - "Chưa sửa" nếu chưa có commit.
3. **Cấu trúc file:**
   - Phạm vi và cách rà: đọc mã nguồn, skill đã dùng, các nhóm (JWT và token service, RBAC theo đối tượng, lọc
     `shop_id`, webhook HMAC và chống replay, rate limit, upload, SSRF, injection, secret trong repo, header bảo
     mật).
   - Mô hình tin cậy hiện tại: gateway, JWT người dùng EdDSA, token service Ed25519 theo từng service, allowlist
     theo RPC, 6 vai trò quản trị. Mỗi ý có `file:dòng`.
   - Bảng đối chiếu 5 mục còn mở của báo cáo 0A §5: trạng thái hiện nay.
   - Bảng phát hiện: mã (v-xx, L-xx), mức, mô tả một câu, trạng thái, commit, `file:dòng` kiểm soát.
   - Phần còn mở: mức, lý do chưa sửa, cách giảm thiểu hiện có, việc cần làm. Gồm thu hồi `jti` ở downstream (v-06,
     v-15, v-21), NATS không xác thực trong mạng nội bộ, và mọi mục P3 hay để sau bản phát hành.
   - Ngoài phạm vi: những gì chưa rà (ví dụ pentest động trên prod, phụ thuộc bên thứ ba ngoài phần Trivy trong CI).
4. **Không đưa vào file:** secret, mật khẩu, khoá, tên miền tunnel nội bộ, IP máy chủ, đường dẫn máy cá nhân.
5. Nếu có số liệu đếm (số phát hiện theo mức, số đã sửa), đếm từ chính bảng trong file, không ước lượng.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t29-security-report.md`:
- danh sách mục không xác nhận được bằng code;
- mục có trạng thái lệch với `kien-truc-bao-mat.md`;
- số dòng của `docs/SECURITY_REPORT.md`.
