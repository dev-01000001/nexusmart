<!-- Báo cáo agy ux-researcher (gemini-4-neon-xhigh), 12/12/2026, conversation deeb416c-ca7a-4d9a-afb1-a2c1e5360853. Nguồn công khai; chưa kiểm chéo trừ khi ghi rõ. -->

# Nghiên cứu UX: Trình sửa giao diện website bán hàng của Sapo

**Phiên bản & mốc tài liệu:** Sapo Web & Sapo Omnichannel / Sapo OmniAI (ra mắt 15/10/2024, `inferred` từ VnExpress) kênh Website. Các bài trên `help.sapo.vn` không hiển thị ngày cập nhật công khai; toàn bộ ghi nhận đối chiếu theo bộ tài liệu Sapo Web và Sapo OmniAI hiện hành (2025–2026).

---

## 1. Tóm tắt luồng chính, thuật ngữ & số thao tác

**Luồng chính:** Trong quản trị Sapo, khu website tách thành các mục độc lập dưới menu trái **`Website`**: `Giao diện`, `Blog`, `Trang nội dung`, `Menu`, `Tùy chọn` (SEO trang chủ), còn `Tên miền` nằm tại `Cấu hình > Tên miền` (hoặc `Website > Tên miền` tùy bản giao diện) (`observed`, `help.sapo.vn`). Luồng sửa giao diện gồm 4 bước:
1. Vào `Website > Giao diện` → chọn mẫu từ `Kho giao diện` (miễn phí) hoặc `Giao diện đã mua` (trả phí) → `Xem thử` → đồng ý điều khoản → chọn `Thêm vào danh sách giao diện` (chưa chạy) hoặc `Thêm và sử dụng làm mặc định` (xuất bản ngay).
2. Bấm `Tùy chỉnh giao diện` (giao diện đang dùng) hoặc `Tùy chỉnh` (mẫu trong `Danh sách giao diện`) để mở trình thiết lập.
3. Thay đổi các nhóm cấu hình do mẫu định nghĩa sẵn (`settings_schema.json`) → bấm `Lưu` (áp dụng ngay nếu đang sửa giao diện chính; không có nút Lưu nháp riêng).
4. Với giao diện nháp trong danh sách: bấm `Thao tác > Sử dụng giao diện này` → chọn `Giao diện chính` (hoặc `Giao diện di động`) → `Sử dụng giao diện` để xuất bản.

**Mặc định quan trọng:** Tên miền phụ mặc định `*.mysapo.net`; tối đa **8 giao diện** trong danh sách và **20 tên miền**; tự động sinh `sitemap.xml`, `robots.txt` (`Disallow: /admin`) và chuyển hướng 301 khi đổi URL; chứng chỉ SSL Let's Encrypt miễn phí (`observed`, `help.sapo.vn`).

**Thuật ngữ tiếng Việt Sapo dùng (`observed`, `help.sapo.vn`):** `Giao diện`, `Kho giao diện`, `Danh sách giao diện`, `Giao diện đã mua`, `Giao diện chính`, `Giao diện di động`, `Tùy chỉnh giao diện` / `Thiết lập giao diện`, `Sử dụng giao diện này`, `Chỉnh sửa HTML/CSS`, `Sao chép`, `Trang nội dung`, `Blog`, `Menu`, `Thêm liên kết`, `Gắn lên menu`, `Chuyển hướng 301`, `Tên miền chính`, `Địa chỉ IP cửa hàng`, `Cập nhật SSL`.

**Đếm số click cho 6 việc (tính từ khi mở trình sửa giao diện):**
1. **Đổi logo:** Luồng `Mục Header → Logo → Tải ảnh → Lưu` (`help.sapo.vn/tuy-chinh-giao-dien-website-tren-sapo`), nhưng **không thấy được** màn hình quản trị trực tiếp để chốt số click (nhóm mục phụ thuộc từng theme, `inferred`).
2. **Đổi ảnh banner trang chủ:** Luồng `Slide trang chủ/Banner → Chọn slide → Thay ảnh (+ gắn link) → Lưu`; **không thấy được** màn hình trực tiếp để đếm số click chính xác (`inferred`).
3. **Đổi màu nhấn và font:** Chỉ làm được nếu theme khai báo trường `color`/font trong `settings_schema.json`; **không thấy được** màn hình chi tiết để đếm click (`inferred`).
4. **Thêm khối, ẩn khối, đưa khối lên đầu trang:** Ẩn khối dùng ô `checkbox` `Hiển thị` trong mục Trang chủ → `Lưu` (**không thấy được** số click); thêm khối mới tùy ý và kéo thả đưa khối lên đầu trang **không có cơ chế kéo thả chuẩn** trên trình Thiết lập giao diện (phải sửa `index.bwt` trong `Chỉnh sửa HTML/CSS`, trừ trường hợp theme tự bổ sung ô số thứ tự, `inferred` từ tài liệu cấu trúc `.bwt`).
5. **Thêm mục menu trỏ tới trang tĩnh (`observed`):** Không nằm trong trình sửa giao diện; từ `Website` cần **7 thao tác**: `Menu` (1) → chọn menu (2) → `Thêm liên kết` (3) → nhập tên & chọn loại `Trang nội dung` (4) → chọn trang tĩnh (5) → `Hoàn thành` (6) → `Lưu` (7). Lối tắt: dùng hộp `Gắn lên menu` ngay lúc tạo Trang nội dung (`help.sapo.vn/tao-moi-trang-noi-dung-tren-website-sapo`).
6. **Xem trước di động, xuất bản, quay lại bản trước:** Chuyển chế độ xem di động **không thấy được** vị trí nút trực tiếp để đếm click; xuất bản 1 mẫu sẵn trong `Danh sách giao diện` mất **4 click** từ `Website > Giao diện` (`Thao tác` → `Sử dụng giao diện này` → chọn `Giao diện chính` → `Sử dụng giao diện`, `observed`); quay lại bản trước **không có nút khôi phục tích hợp**, phải tự kích hoạt lại bản đã `Sao chép` trước đó hoặc dùng app trả phí `Sao lưu dữ liệu`.

---

## 2. Bảng phân tích theo hạng mục

| Hạng mục | Sapo làm gì (hành vi, trạng thái, giới hạn) | Bằng chứng (URL) | Mức xác thực | Gợi ý cho NexusMart |
|---|---|---|---|---|
| **Kho giao diện & cài theme** | >400 mẫu Responsive (miễn phí & có phí ~1,7–3 triệu đ); có `Xem thử` demo. Cài chọn `Thêm vào danh sách` hoặc `Thêm và sử dụng làm mặc định`. Không cho người bán tự tải file `.zip` lên; đối tác gửi duyệt theo checklist. | https://themes.sapo.vn <br> https://help.sapo.vn/cai-dat-giao-dien-cho-website-sapo | `observed` | Giữ kho mẫu gọn (8 mẫu) nhưng thêm nút `Xem thử` mẫu kèm dữ liệu mẫu thực tế cho cả di động/máy tính trước khi áp dụng. |
| **Quản lý nhiều theme & xuất bản** | Lưu tối đa **8 giao diện** trong `Danh sách giao diện`. `Thao tác`: `Sử dụng giao diện này` (cho chọn `Giao diện chính` hoặc `Giao diện di động`), `Xem trước`, `Sao chép`, `Đổi tên`, `Xóa` (không khôi phục được). | https://help.sapo.vn/cai-dat-giao-dien-cho-website-sapo-omniainew | `observed` | Học nút `Sao chép` bản cấu hình để shop chuẩn bị sẵn giao diện chiến dịch (Tết, Sale) mà không làm rối kho mẫu. |
| **Trình tùy chỉnh (bố cục, màu, font, logo, banner)** | Giao diện sinh động từ `configs/settings_schema.json` (gồm các kiểu `text`, `textarea`, `color`, `image`, `checkbox`, `select`, `link_list`, `collection`, `product`, `page`, `blog`), lưu vào `settings_data.json`. Cột trái nhóm mục (Header, Slide, Trang chủ, Footer…), cột phải xem trước. Chi tiết từng nút UI **không thấy được**. | https://help.sapo.vn/thiet-lap-giao-dien <br> https://help.sapo.vn/tuy-chinh-giao-dien-website-tren-sapo | `observed` (schema, luồng); `inferred` (bố cục 2 cột chi tiết) | Giữ nhóm tùy chỉnh đồng nhất cho mọi mẫu (màu nhấn, 5 font, sáng/tối, logo, banner) để người bán không phải học lại khi đổi mẫu. |
| **Khối trang chủ (section/kéo thả) & di động** | Theme Liquid `.bwt` chỉ có 5 thư mục (`layouts`, `templates`, `snippets`, `assets`, `configs`), không có `sections/` kéo thả kiểu OS 2.0. Chủ yếu bật/tắt bằng `checkbox` `Hiển thị`; đổi thứ tự thường phải sửa code. Có chuyển xem trước Máy tính/Di động. | https://help.sapo.vn/huong-dan-thiet-ke-giao-dien-chuan-seo-cho-website <br> https://help.sapo.vn/tuy-chinh-giao-dien-website-sapo-omniainew | `observed` (5 thư mục, xem trước di động); `inferred` (không kéo thả chuẩn) | Khả năng thêm/ẩn/đưa khối lên đầu ở tab `Tuỳ chỉnh` của NexusMart là ưu thế lớn; đặt nút xem trước Di động ngay thanh trên cùng, mặc định ưu tiên mobile. |
| **Lưu, nháp, khôi phục & sửa code** | Bấm `Lưu` áp dụng thẳng lên web nếu sửa giao diện chính; không có nút Lưu nháp riêng, không có lịch sử rollback từng lần sửa hay tải `.zip`. Muốn khôi phục phải `Sao chép` thủ công hoặc mua app **Sao lưu dữ liệu** (**300.000 đ/3 tháng**). `Chỉnh sửa HTML/CSS` dành cho lập trình viên. | https://apps.sapo.vn/sao-luu-du-lieu <br> https://help.sapo.vn/huong-dan-thiet-ke-giao-dien-chuan-seo-cho-website | `observed` | Giữ lợi thế Lưu nháp + Xuất bản + Khôi phục miễn phí ở tab `Phiên bản`; ẩn/đưa `Mã JSON` xuống mục nâng cao thay vì để ngang hàng tab chính. |
| **Menu (Điều hướng)** | Quản lý `Main menu`, `Footer menu`, hỗ trợ menu đa cấp (cấp 2, cấp 3); trỏ tới Trang chủ, Danh mục, Sản phẩm, Blog, Trang nội dung, URL. Có hộp `Gắn lên menu` ngay trong màn hình Trang nội dung. | https://help.sapo.vn/them-sua-xoa-va-thay-doi-thu-tu-hien-thi-lien-ket-cua-menu-tren-website-sapo <br> https://help.sapo.vn/thiet-lap-menu-cap-2-3-tren-website-sapo | `observed` | Đổi nhãn `Điều hướng` thành `Menu` cho dễ hiểu; thêm lối tắt `Gắn lên menu` ngay khi tạo trang tĩnh/danh mục. |
| **Trang nội dung & Blog** | Tách 2 mục: `Trang nội dung` (Giới thiệu, Chính sách, Liên hệ; ẩn/hiện, SEO riêng, gắn menu) và `Blog` (danh mục tin, bài viết, bình luận, cho trỏ blog ngoài). | https://help.sapo.vn/tao-moi-trang-noi-dung-tren-website-sapo <br> https://help.sapo.vn/tim-hieu-ve-trang-blog-tren-website-sapo | `observed` | Khi mở rộng trang tĩnh (Giới thiệu/Chính sách), đặt sẵn 3–4 mẫu trang mặc định kèm chữ tiếng Việt để chủ shop chỉ sửa thông tin. |
| **SEO & Chuyển hướng 301** | SEO trang chủ ở `Website > Tùy chọn`/`Cấu hình chung` (tiêu đề <70, mô tả <300 ký tự); SEO riêng từng trang/sản phẩm. Tự sinh `sitemap.xml`, `robots.txt` (cho sửa), tự tạo `Chuyển hướng 301` khi đổi URL + nhập Excel 301 hàng loạt. | https://help.sapo.vn/seo-onpage-tren-sapo-web <br> https://help.sapo.vn/sua-url-than-thien-voi-cong-cu-tim-kiem <br> https://help.sapo.vn/huong-dan-chinh-file-robot-txt | `observed` | Tự sinh `sitemap.xml`, `robots.txt` và 301 khi đổi slug; hiển thị bộ đếm ký tự + xem trước kết quả Google ngay trong tab `SEO`. |
| **Tên miền, DNS & SSL** | Mặc định `*.mysapo.net`; gắn tối đa **20 tên miền**; đặt `Tên miền chính` + chuyển hướng toàn bộ truy cập về tên miền chính. Trỏ bản ghi **A** về `Địa chỉ IP cửa hàng` và **CNAME** (`www`), hỗ trợ tick Cloudflare; Sapo kiểm tra IP khi lưu. SSL Let's Encrypt bấm `Cập nhật SSL` (chờ ~50 giây, cảnh báo bản ghi **CAA**); hỗ trợ tải SSL riêng (`.crt`/`.key`). | https://help.sapo.vn/them-ten-mien-vao-website-sapo <br> https://help.sapo.vn/bat-cau-hinh-ssl <br> https://help.sapo.vn/cap-nhat-cau-hinh-ssl-rieng-cho-website-sapo | `observed` | Hiển thị sẵn giá trị bản ghi A/CNAME có nút sao chép, nút kiểm tra DNS kèm trạng thái SSL và cảnh báo lỗi `CAA`/Cloudflare bằng tiếng Việt dễ hiểu. |

---

## 3. 5 điểm đáng học nhất & 3 điểm không nên học

**5 điểm đáng học nhất:**
1. **Lối tắt `Gắn lên menu` ngay lúc tạo Trang nội dung:** Cắt giảm thao tác chuyển qua lại giữa quản lý trang và quản lý menu — rất hợp người bán nhỏ hay quên gắn trang Chính sách lên thanh menu.
2. **Tự động hóa SEO nền (tự sinh `sitemap.xml`, `robots.txt`, tự tạo 301 khi đổi URL):** Chủ shop không rành kỹ thuật vẫn không bị gãy link hay mất thứ hạng Google.
3. **Luồng Tên miền & SSL rõ trạng thái cho thị trường Việt Nam:** Kiểm tra trỏ IP ngay khi bấm Lưu, nút `Cập nhật SSL` báo thời gian chờ (~50 giây), nhắc cụ thể bản ghi `CAA` và Cloudflare giúp giảm ticket hỗ trợ.
4. **Tách `Thêm vào danh sách` và `Sử dụng làm mặc định` + nút `Sao chép`:** Giúp người bán chuẩn bị trước giao diện mùa cao điểm mà không ảnh hưởng website đang chạy.
5. **Thuật ngữ tiếng Việt sát thực tế chủ shop VN (`Giao diện`, `Menu`, `Trang nội dung`, `Tên miền chính`):** Dễ tiếp cận hơn các nhãn kỹ thuật như `Điều hướng` hay `Mã JSON`.

**3 điểm không nên học:**
1. **Thiếu lưu nháp & thu phí sao lưu/khôi phục giao diện (app 300.000 đ/3 tháng):** Rủi ro cao cho người bán nhỏ dễ sửa hỏng web; NexusMart nên giữ lưu nháp + tab `Phiên bản` (khôi phục 1-click miễn phí) làm điểm mạnh cốt lõi.
2. **Mở trình sửa code `HTML/CSS` trực tiếp không có rollback và để cấu hình tùy chỉnh thiếu đồng nhất giữa các theme:** Quá nặng với người bán quen Shopee, dễ gây vỡ giao diện và tăng chi phí hỗ trợ kỹ thuật; mô hình khóa theme + đổi khối chuẩn hóa của NexusMart an toàn hơn nhiều.
3. **Cho chọn riêng `Giao diện chính` và `Giao diện di động`, cùng luồng tải file SSL riêng (`.crt`/`.key`):** Là tàn dư cũ và quá phức tạp so với nhu cầu shop nhỏ VN; một giao diện Responsive duy nhất kèm SSL tự động là đủ và gọn nhẹ hơn.
