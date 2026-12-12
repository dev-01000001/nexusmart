# T19 — `make demo`, `docs/DEMO.md` (L-11) và bản nháp `docs/INSTALL.md`

Đọc `CHUNG.md` trước. Kế hoạch đóng gói: `docs/research/on-dinh-dong-goi/dong-goi.md`. Không chạy docker hay `make` các đích dựng stack: chỉ kiểm cú pháp bằng `make -n demo`.

## Được sửa
- `Makefile`: chỉ thêm đích `demo` (và khai báo trong `.PHONY`). Không đổi các đích khác.
- `docs/DEMO.md` (viết lại phần đã cũ).
- `docs/INSTALL.md` (file mới).

## Yêu cầu
1. `make demo`: nếu chưa có `.env` thì chép từ `.env.example` và in một dòng báo đã chép; rồi `docker compose up -d --build --wait`; rồi `$(MAKE) seed`; cuối cùng in URL web, URL Mailpit và các tài khoản demo (lấy cổng từ `.env` giống cách đích `seed` đang đọc `.env`). Không xoá volume (đó là việc của `demo-reset`).
2. `docs/DEMO.md` (L-11, xem `docs/research/on-dinh-dong-goi/loi.md`): sửa theo dữ liệu seed hiện tại, lấy từ `tools/seed/seed.mjs`, `tools/seed/data/shops/*.json`, `tools/seed/README.md`, `web/src/data/shops.ts`, `.env.example`:
   - cổng mặc định của `.env.example` (web, gateway, Mailpit), và ghi chú cổng khác thì đổi trong `.env`;
   - tài khoản admin, người mua, đủ 14 người bán với tên cửa hàng thật (ví dụ "Kho Basic Sài Gòn", không còn "Sài Gòn Activewear"), host website của từng cửa hàng;
   - tài khoản nhân viên 6 vai trò nếu seed tạo; nếu seed không tạo thì ghi rõ là không có;
   - kịch bản demo khoảng 15 phút: người mua đặt COD trên website cửa hàng → người bán xác nhận, giao → admin xem đối soát hoặc duyệt → trợ lý AI trả lời một câu. Mỗi bước ghi URL và nút bấm thật; đọc code trang để lấy đúng chữ trên nút, theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.
   - Không chép mật khẩu prod. Chỉ dùng mật khẩu dev đã có trong `tools/seed/README.md`.
3. `docs/INSTALL.md` (bản nháp, ngắn): yêu cầu máy (Docker Desktop hoặc Docker Engine + Compose v2, RAM: stack chạy khoảng 3,7 GB, khuyên 8 GB trống trở lên; đĩa), những gì cần mạng ngoài lúc build và seed (base image, `npm ci`, Google Fonts của `next/font/google`, ảnh seed), một lệnh `make demo`, cổng, cách reset (`make demo-reset`), lỗi hay gặp (trùng cổng, `docker-credential-desktop` treo thì dùng `DOCKER_CONFIG` không có `credsStore`, build web lỗi `ETIMEDOUT` khi tải font thì chạy lại). Mục "Ảnh dữ liệu mẫu" ghi đúng hiện trạng: ảnh nằm ở `tools/seed/.cache/images` (gitignore), tải bằng `tools/seed/fetch-images.mjs` cần `PIXABAY_API_KEY` và `ffmpeg`; thiếu ảnh thì 10 cửa hàng đa ngành bị bỏ qua và seed thoát mã 1. Đánh dấu mục này "chờ chủ dự án chọn cách phát hành ảnh".
4. Mọi lệnh, đường dẫn, cổng trong hai file phải kiểm được trong repo: báo cáo liệt kê nguồn (`file:dòng`) cho từng con số và tài khoản.

Mã việc cho báo cáo: `t19-demo-install`.
