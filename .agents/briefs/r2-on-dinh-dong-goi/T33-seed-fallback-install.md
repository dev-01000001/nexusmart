# T33 — `make demo` chạy được trên bản clone sạch: ảnh thay thế cho seed, hoàn thiện INSTALL

Nhánh `feat/r2-on-dinh-dong-goi`, worktree `/Users/Apple/Document/nexusmart-on-dinh-dong-goi`. Không commit (manager commit).

## Vấn đề

Bản clone sạch không có `tools/seed/.cache/images`, vì thư mục này bị gitignore. Hệ quả:
- `tools/seed/lib/verticals.mjs` bỏ qua cả 10 cửa hàng đa ngành;
- `seed.mjs` báo "Vertical shops skipped due to missing images" (khoảng dòng 3743–3760) và thoát mã 1 (khoảng dòng 4521);
- `make demo` dừng ở bước seed.

Người chấm tự build theo cách (a) và không có ảnh thật. Đưa ảnh thật vào repo cần kiểm giấy phép, việc đó chủ dự án quyết sau; T33 không làm.

## Yêu cầu

1. **Ảnh thay thế khi thiếu cache.** Chỉ áp dụng khi hồ sơ seed là `dev`.
   - Hồ sơ lấy từ `validateSeedConfig` (`tools/seed/seed.mjs:226-233`): `SEED_PROFILE` rỗng nghĩa là `dev`; `prod` bắt buộc `SEED_PASSWORDS_FILE` và mật khẩu admin thật.
   - Dùng đúng giá trị hồ sơ đã kiểm đó, không thêm biến mới.
   - Manager đã kiểm prod (chỉ đọc): `auto-deploy.sh` không chạy seed. Seed trên prod chỉ chạy tay với `SEED_PROFILE=prod`.
   - Khi một khoá ảnh trong `tools/seed/data/images.json` không có file trong `SEED_IMAGE_DIR`, seed dùng ảnh thay thế tạo tại chỗ.
   - Ảnh thay thế: PNG một màu, kích thước bằng tỉ lệ ảnh thật (ví dụ 800×800 hoặc 1200×600 cho banner), màu theo cửa hàng hoặc theo sản phẩm (băm từ khoá ảnh) để các ảnh không giống hệt nhau.
   - Lý do chọn PNG: upload ở gateway chỉ nhận `image/jpeg`, `image/png`, `image/webp`, decode thật và kiểm kích thước (`services/gateway/internal/router/handlers_media.go:175,225,424`), nên SVG bị từ chối.
   - Sinh PNG bằng `node:zlib` (deflate) và CRC32 viết tay vài dòng. Không dùng `zlib.crc32`, vì máy người chấm có thể chạy Node cũ hơn.
   - Nếu `findMissingImageKeys` hoặc manifest `images.json` kiểm checksum hay kích thước ảnh thật, ảnh thay thế phải đi được qua lớp kiểm đó mà không nới lỏng nó ở hồ sơ prod. Không tải từ mạng, không cần `ffmpeg`, không thêm thư viện mới. Không cần vẽ chữ lên ảnh.
   - Ảnh thay thế phải khác nhau theo khoá. Nếu seed khử trùng ảnh theo hash nội dung, ảnh trùng có thể làm sai số ảnh.
   - Seed in một dòng cảnh báo rõ: bao nhiêu ảnh dùng bản thay thế, và cách tải ảnh thật (`fetch-images.mjs`).
   - Seed chạy xong với mã 0.
   - `SEED_PROFILE=prod` giữ nguyên hành vi cũ: thiếu ảnh thì bỏ qua và thoát 1. Không bao giờ dùng ảnh thay thế trên prod.
   - Khi đã có cache thật thì hành vi y như cũ, kể cả kết quả idempotent khi chạy lại.
   - **Từ ảnh thay thế lên ảnh thật.** Kiểm trường hợp: đã seed bằng ảnh thay thế, sau đó chạy `fetch-images.mjs` rồi `make seed` lại. Sản phẩm, banner và bộ sưu tập đã có có được thay sang ảnh thật không? Đọc luồng cập nhật sản phẩm đã tồn tại trong `lib/verticals.mjs` (từ khoảng dòng 699).
     - Nếu đã thay được: viết test cho trường hợp này.
     - Nếu không thay được: không viết lại luồng idempotent. INSTALL ghi đúng thứ tự: chạy `fetch-images.mjs` trước `make demo`, hoặc chạy `make demo-reset` sau khi tải ảnh. Báo rõ chọn hướng nào.
2. **Test** trong `tools/seed/seed.test.mjs` hoặc file test cạnh `lib/verticals.mjs`:
   - thư mục ảnh rỗng ở hồ sơ dev: dùng ảnh thay thế, không bỏ qua cửa hàng nào, mã 0;
   - hồ sơ prod: giữ hành vi bỏ qua và thoát 1;
   - có cache thật: không dùng ảnh thay thế.
3. **`docs/INSTALL.md`:**
   - Bỏ chữ "bản nháp" ở tiêu đề.
   - Mục 6 (ảnh dữ liệu mẫu): nói rõ bản clone dùng ảnh thay thế, muốn ảnh thật thì chạy `fetch-images.mjs`; bỏ dòng "chờ chủ dự án chọn".
   - Mục 7 (lỗi hay gặp): sửa lỗi số 4 cho khớp hành vi mới. Giữ lỗi Google Fonts `ETIMEDOUT`, nói rõ build cần mạng ngoài cho base image, Go module, npm và font.
   - Mục "Yêu cầu máy": liệt kê công cụ phải có trên máy chủ kèm phiên bản tối thiểu: Docker và Compose, git, make, Node (seed chạy bằng `node` trên máy chủ, xem target `seed` trong `Makefile`), và các công cụ khác mà `make demo` gọi. Đọc `Makefile` và `tools/seed` để lập danh sách, không đoán.
   - Thêm chỗ trống có đánh dấu `<!-- đo trên máy sạch -->` cho hai mục manager sẽ điền sau bài thử trên máy sạch: RAM thực tế của `make demo`, và thời gian từ lúc clone đến lúc chạy được.
   - Thêm mục "Trợ lý AI khi không có khoá": đọc code `services/assistant` để mô tả hành vi khi thiếu khoá provider (ví dụ `ANTHROPIC_API_KEY` hoặc biến tương ứng trong `.env.example`): trả lời mẫu, báo lỗi, hay tắt. Dẫn `file:dòng`. Đánh dấu `<!-- manager kiểm trên stack -->`, manager sẽ kiểm trên máy sạch rồi mới bỏ dấu.
4. **`Makefile` target `demo`:** chỉ sửa nếu cần cho yêu cầu 1, ví dụ in cảnh báo ảnh thay thế. Không đổi `demo-reset`, `up` hay `seed`.

## Phạm vi

- **Được sửa:** `tools/seed/` (trừ `tools/seed/data/shops/*.json`, `tools/seed/data/images.json` và dữ liệu sản phẩm), `docs/INSTALL.md`, `Makefile` (chỉ target `demo`).
- **Cấm:**
  - `web/`, `services/`, `proto/`;
  - `docs/DEMO.md`, `RELEASE_NOTES.md`, `docs/TEST_REPORT.md`, `docs/SECURITY_REPORT.md`: T34 làm song song;
  - `bao-cao-do-an/`.

## Lệnh phải xanh

```bash
node --test tools/seed/seed.test.mjs tools/seed/fetch-images.test.mjs   # và file test mới nếu có
node --check tools/seed/seed.mjs
```

Không chạy `make up`, `make seed` hay `make demo`. Manager chạy trên máy sạch.

## Báo cáo

Liệt kê:
- file đã sửa;
- cách sinh PNG và cách bảo đảm mỗi khoá ra một ảnh khác nhau;
- output các lệnh test;
- hành vi trợ lý khi thiếu khoá, kèm `file:dòng`.
