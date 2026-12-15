# P1: cây danh mục 3 cấp + công cụ tìm ảnh Pixabay

Đọc trước `.agents/briefs/seed-data-v2/contract.md` (bắt buộc). Bạn là worker **P1**; sửa đúng file ở mục 6 của hợp đồng.
Các worker nội dung đang chờ kết quả của bạn, nên làm gọn và nhanh.

## Việc 1: `tools/seed/data/categories.json`

Dựng lại cây danh mục 3 cấp phủ mọi ngành của 20 shop đa ngành (10 shop cũ trong `tools/seed/data/shops/*.json` và
10 shop mới ở mục 2 hợp đồng) cùng thời trang, giày dép, túi da, trang sức.

Ràng buộc:
- Giữ **mọi slug đang có** (cấp 1, 2, 3) và vị trí cha của chúng. Nhánh `thoi-trang` hiện có giữ nguyên.
- Thêm lá cấp 3 dưới các nút cấp 2 đang là lá. Ví dụ dưới `tra-ca-phe` thêm `ca-phe-hat`, `ca-phe-bot`,
  `tra-xanh-tra-den`, `tra-hoa-thao-moc`, `dung-cu-pha-che`. Thêm gốc hoặc cấp 2 mới khi cần, ví dụ gốc
  `the-thao-da-ngoai`, `thu-cung`, `nhac-cu`; `giay-dep`, `tui-vi-da`, `trang-suc` dưới `thoi-trang`; `cay-canh-lam-vuon`,
  `chan-ga-goi-nem` dưới `nha-cua-doi-song`; `trang-diem` dưới `suc-khoe-lam-dep`.
- Mỗi cấp 2 có 3–8 lá; tổng khoảng 120–180 lá. Lá phải đủ cụ thể để 40 SP mỗi shop chia được vào 4–10 lá.
- Slug ascii kebab-case, duy nhất. Tên tiếng Việt chuẩn ngành, theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.
- `commission_rate_bps`:
  - Gốc mới và cấp 2 mới phải có giá trị, khoảng 300–1.200 theo thông lệ sàn Việt Nam: điện tử thấp, mỹ phẩm và trang sức
    cao hơn.
  - Lá kế thừa cha nếu không ghi.
- Seed hội tụ danh mục trên DB cũ (đổi `parent_id`, cập nhật hoa hồng, không tạo trùng). Đọc phần xử lý danh mục trong
  `tools/seed/seed.mjs` để chắc file mới không phá luật đó, ví dụ độ sâu tối đa và trường bắt buộc.
- Chạy `cd tools/seed && node --test seed.test.mjs lib/*.test.mjs` và giữ xanh. Nếu test khoá cứng số danh mục cũ, ghi lại
  trong báo cáo (worker CODE sửa test), đừng sửa test.

Viết `.agents/briefs/seed-data-v2/leaves.md`:
- bảng mọi lá cấp 3: `slug`, tên, đường dẫn cha;
- nhóm theo shop gợi ý dùng: với mỗi shop trong 20 shop, liệt kê 4–10 lá hợp với ngành của shop đó.

## Việc 2: `tools/seed/pixabay-search.mjs` (+ `tools/seed/pixabay-search.test.mjs`)

CLI Node 24, không thêm dependency. Tái dùng hàm có sẵn trong `tools/seed/fetch-images.mjs` (retry, backoff, đọc
`Retry-After`) nếu hợp; export thêm ở đó nếu cần, nhưng không đổi hành vi của nó.

- `node tools/seed/pixabay-search.mjs search "<truy vấn>" [--lang vi|en] [--per-page 50] [--orientation horizontal|vertical] [--category <pixabay category>]`
  - Gọi `https://pixabay.com/api/` với `image_type=photo&safesearch=true`.
  - In mỗi ảnh một dòng JSON: `id`, `tags`, `user`, `page_url` (`pageURL`), `width`, `height`, `likes`, `preview` (đường dẫn
    tệp xem trước đã tải, xem dưới).
  - Tải sẵn ảnh xem trước (`webformatURL`, ~640 px) của các kết quả vào `tools/seed/.cache/pixabay-preview/<id>.jpg`, không
    tải lại nếu đã có, để worker mở xem bằng công cụ đọc ảnh.
  - Cache kết quả tìm kiếm ở `tools/seed/.cache/pixabay-search/<sha1(query+tham số)>.json`, hết hạn sau 24 giờ.
- `node tools/seed/pixabay-search.mjs show <id>...`: lấy ảnh theo id (`&id=`), in như trên và tải ảnh xem trước.
- `--help` in cách dùng.
- `PIXABAY_API_KEY` đọc từ env, nếu thiếu thì từ `.env` ở gốc repo. Thiếu key: thoát mã 2 với thông báo rõ.
  - Không bao giờ in key.
  - Không ghi key vào cache: lưu `pageURL` và `webformatURL` nhưng cắt query string chứa key nếu có.
- **Giới hạn tần suất:** Pixabay cho 100 request/60 s mỗi key, và tới 10 tiến trình worker gọi cùng lúc.
  - Đọc `X-RateLimit-Remaining` và `X-RateLimit-Reset`: còn dưới 5 thì ngủ tới khi reset.
  - Nhận 429 thì chờ `Retry-After`, hoặc backoff 5→60 s.
  - Thêm khoá giữa tiến trình đơn giản để các worker không dồn request cùng lúc, ví dụ tệp khoá
    `tools/seed/.cache/pixabay-search/.lock` có giãn cách ≥ 700 ms giữa hai request.
- Test (`node --test`), không gọi mạng thật:
  - hàm dựng URL không để lộ key ra chuỗi in hay cache;
  - khoá cache ổn định;
  - xử lý header rate-limit (hàm thuần).
- Thử thật (cần key trong `.env`): `node tools/seed/pixabay-search.mjs search "ceramic tea cup" --per-page 5`. Nếu `.env`
  chưa có key thì bỏ bước này, ghi rõ trong báo cáo.

## Báo xong

Ghi `.agents/briefs/seed-data-v2/reports/P1.md` theo mục 7 hợp đồng, có:
- đầu ra lệnh test;
- số lá;
- đầu ra lệnh tìm thử, hoặc lý do bỏ qua.
