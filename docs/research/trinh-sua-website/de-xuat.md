# Đề xuất cho trình sửa website cửa hàng (Phiên 1, bước 3)

**Mục tiêu:** người bán không rành kỹ thuật tự sửa website cửa hàng mình dễ như theme editor của Shopify. Các việc thường làm phải nhanh và khó làm sai.

**Căn cứ:**

- `hien-trang.md`: đã đi luồng trên stack audit commit `7d005f2c`. Code khu này không khác `main` `2670ec54`.
- `shopify-tan-mat.md` và `shopee-tan-mat.md`.
- 7 báo cáo agy: `shopify-theme-editor.md`, `shopify-online-store.md`, `shopee.md`, `haravan.md`, `sapo.md`, `wix.md`, `squarespace.md`.

**Ký hiệu nguồn:**

- **[thấy]**: đã thấy tận mắt.
- **[mã]**: đọc từ mã nguồn công khai của Shopify, chỉ để học, không chép.
- **[agy]**: lấy từ báo cáo nghiên cứu, chưa thấy tận mắt.
- **[ước]**: ước lượng.
- **Shopee chưa thấy tận mắt:** tài khoản trong Chrome chưa đăng ký người bán, nên mọi ô Shopee là [agy].

**Nguyên tắc** (theo yêu cầu của giảng viên): sửa lỗi trước, cải tiến sau. Sửa ít mà chắc, mỗi mục có rủi ro hồi quy và tiêu chí đo được. Không bỏ tính năng đang có khi chưa hỏi.

**Ràng buộc giữ nguyên:**

- Hợp đồng UI chỉ cho theme đổi màu nhấn, font, sáng/tối.
- Xem trước dùng chung bộ render với website thật.
- Website đã lưu vẫn phải mở được: đổi schema thì viết migration forward-only.
- Đổi API thì sửa proto trước, rồi `docs/contracts.md`.

## 1. Bảng lỗi (P0, làm trước mọi cải tiến)

| Mã | Mức | Lỗi | Sửa ở đâu, ai sửa | Đề xuất | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|---|
| B1 | **P0** | Xuất bản, khôi phục, xuất bản lại hoặc xóa trang nội dung không tới website (`hien-trang.md` §7) | Phần đọc cache nằm ở file **không thuộc phiên 1**: `web/src/features/site/siteContext.server.ts:45`, `:149-150` (phiên 4) và `web/src/lib/server/domains.ts:60-70` (dùng chung). Chuyển **phiên 6**, báo phiên 4. Phiên 1 chỉ sở hữu `siteServer.ts:123-170`. | 1. Tái hiện trước, theo `systematic-debugging`: chuỗi của bài 04 trên tiến trình web đã chạy lâu hoặc đi qua giấc ngủ của Mac. 2. Lấy cấu hình website đã xuất bản **không qua cache dữ liệu của Next** (`cache: "no-store"`; middleware đã có cache host 3 giây), hoặc đưa `published_version_id` vào khóa cache. Chọn cách đơn giản nhất mà qua được bài test. 3. Thêm vòng thứ hai vào bài E2E 04 trên cùng host: xuất bản v3 sau khi khôi phục, xóa một trang nội dung. | S–M | Thêm tải lên gateway mỗi lần tải trang. Đo p95 thời gian trả `/` của site trước và sau. | (1) **Điều kiện cấu trúc**: lệnh lấy website theo host và cấu hình website không còn lưu vào cache fetch của Next. Kiểm bằng unit test hoặc grep tùy chọn fetch. Sau một lần xuất bản, thư mục fetch-cache không có mục tag `site-host:`. (2) Cùng một host, xuất bản 2 lần, khôi phục 1 lần, xóa 1 trang: **mỗi bước hiện trên website trong ≤ 5 giây**. (3) Bài 04 thêm vòng hai và xanh. (4) p95 `/` tăng không quá 20%. Điều kiện (2) một mình chưa đủ: một tiến trình web mới vẫn qua (2) ngay cả khi chưa sửa gì. |
| B2 | P1 (mất dữ liệu) | Rời trình sửa hoặc tải lại thì mất bản nháp chưa lưu, không báo | `SellerSiteEditorClient.tsx` (state `dirty`, `:784`), phiên 1 | Chặn `beforeunload` khi tải lại hoặc đóng tab. Bắt click vào liên kết trong trang khi `dirty` và hiện AlertDialog "Bạn có thay đổi chưa lưu" (Ở lại / Bỏ thay đổi). Thêm thanh "Thay đổi chưa lưu · Bỏ · Lưu nháp" như Shopify [thấy `sh18`]. | S | Hộp thoại hiện cả khi đã lưu, hoặc chặn nhầm "Xem website" (mở tab mới). | Đổi màu rồi bấm mục ở thanh bên: hộp thoại hiện. Bấm "Ở lại": thay đổi còn nguyên. Đã lưu rồi bấm: không có hộp thoại. Tải lại khi chưa lưu: trình duyệt hỏi. Có kịch bản trong `tests/ui-flows`. |
| B3 | P1 (mất dữ liệu) | Đổi mẫu thay hết khối, màu, font, ảnh bìa; hộp xác nhận không cảnh báo | `services/user/internal/site/schema_v2.go:1338` (`ApplyTemplateToConfigForShop`), `TemplateGalleryTab.tsx:331-335`, phiên 1 | **Tối thiểu (S):** hộp xác nhận liệt kê rõ phần bị thay; tự lưu bản nháp hiện tại để có nút "Hoàn tác đổi mẫu". **Đầy đủ (M), cần chủ dự án chọn:** giữ nội dung khi đổi mẫu. Khối cùng loại giữ chữ, ảnh, sản phẩm đã chọn (hero → hero, text → text, featured_products → featured_products). Thêm tùy chọn "Giữ màu và font hiện tại". | S hoặc M | Ghép khối sai loại; cấu hình sau ghép không qua validator. Cần unit test Go cho từng cặp mẫu. | Đà Nẵng áp lần lượt cả 8 mẫu: tiêu đề và ảnh hero, đoạn văn, danh sách sản phẩm đã chọn còn nguyên (bản đầy đủ), hoặc "Hoàn tác đổi mẫu" đưa bản nháp về đúng như trước (bản tối thiểu). `go test` cho `ApplyTemplateToConfigForShop` xanh. |
| B4 | P1 | Xem trước dùng mã giảm giá mẫu và sản phẩm dự phòng | `previewData.ts:193`, `:199`, phiên 1 | Dùng mã giảm giá thật của cửa hàng qua BFF sẵn có. Cửa hàng chưa có mã thì khối mã giảm giá hiện "Cửa hàng chưa có mã giảm giá", không bịa mã. Bỏ sản phẩm dự phòng, hiện trạng thái trống. | S | Xem trước chậm hơn vì gọi thêm một API. | Cửa hàng 0 mã: xem trước không có mã nào. Cửa hàng có mã: đúng danh sách mã của cửa hàng. Cập nhật `previewData.test.mjs`. |
| B5 | P2 | Thông báo `404` của trang nội dung nói "cấu hình website hoặc phiên bản" | `siteError.ts:253`, phiên 1 | Thông báo theo ngữ cảnh: "Không tìm thấy trang nội dung này." | S | Thấp | Gỡ xuất bản trang đã xóa thì thấy thông báo mới. |
| B6 | P1 | Thêm mục menu khi đang dùng menu mặc định làm mất 4 mục mặc định | `SiteNavigationEditor.tsx:542-613`, phiên 1 | Khi `navigation` trống, editor hiện sẵn 4 mục mặc định như mục sửa được. Thêm mục thì nối vào sau. Bỏ nút "Khởi tạo từ mặc định", thay bằng "Khôi phục menu mặc định" có xác nhận. | S | Website đang dùng menu mặc định không được tự đổi khi chưa xuất bản. | Đà Nẵng bấm "Thêm mục menu": thấy 5 mục (4 mặc định và mục mới). Xuất bản: website có đủ 5 mục. |

## 2. Cải tiến

Thứ tự trong bảng là thứ tự nên làm. Các mục P1 làm được trong bố cục hiện tại, trước khi đổi sang 3 cột (U3).

| # | Ưu tiên | Hạng mục | Shopify | Shopee và nền tảng khác | NexusMart hiện tại | Đề xuất | Công sức | Rủi ro hồi quy | Tiêu chí nghiệm thu |
|---|---|---|---|---|---|---|---|---|---|
| U1 | P1 | Lần mở đầu | Mở thẳng editor ở trang chủ, cây khối bên trái [thấy `sh01`] | Squarespace có danh sách việc cần làm khi mới tạo [agy] | Luôn mở tab Mẫu, kể cả khi đã có website (`app/(seller)/seller/site/page.tsx:29`, ảnh `01`) | Đã có website: mở tab Tùy chỉnh. Chưa có website: mở Mẫu, chọn xong thì sang Tùy chỉnh. Liên kết `?tab=` giữ nguyên. | S | Thấp | Người bán đã có website mở `/seller/site`: thấy danh sách khối và xem trước, 0 bấm thêm. |
| U2 | P1 | Bấm vào xem trước để chọn khối | Chọn được tới khối sâu nhất, cây tự cuộn tới, cài đặt mở ngay [thấy `sh03`] | Shopee: điểm chạm trên ảnh [agy]; Wix: chọn trực tiếp trên trang [agy] | Không chọn được trên xem trước; phải mở accordion "Khối & thành phần" rồi cuộn khoảng 2.500 px (ảnh `04`, `05`) | `SiteRenderer` gắn `data-section-id` cho mỗi khối (vô hại với website thật). **Chỉ trong xem trước**, iframe gửi `postMessage` khi bấm; editor chọn khối, cuộn cài đặt vào tầm mắt, viền khối đang chọn. | M | Mã chọn khối lọt ra website thật; `postMessage` không kiểm nguồn gửi | Bấm hero trên xem trước: cài đặt hero mở sau 1 lần bấm, 0 cuộn. HTML website thật không chứa mã chọn khối (kiểm bằng `curl`). `postMessage` chỉ nhận từ iframe của chính editor. |
| U3 | P1 | Bố cục 3 cột (trả lời câu hỏi 1, mục 3.1) | Trái: cây khối theo trang; giữa: xem trước; cài đặt nằm cột phải khi ≥ 1600 px [agy], hoặc dưới cây ở cột trái khi hẹp hơn [thấy `sh02`] | Shopee: 3 cột, ưu tiên điện thoại [agy]; Haravan, Sapo: cột cài đặt trái và xem trước [agy] | 7 tab; Tùy chỉnh là một cột accordion cao khoảng 5.287 px; xem trước dính bên phải (ảnh `02`, `03`) | Ở ≥ 1280 px: trái = chọn trang và danh sách khối (luôn hiện, không nằm trong accordion), giữa = xem trước, phải = cài đặt của khối hoặc của giao diện. Dưới 1280 px: cài đặt xếp dưới danh sách như Shopify. Ở 390 px: danh sách và cài đặt mở dạng Sheet, có nút chuyển sang xem trước. | L | Cao: file 2.422 dòng. Chia nhiều bước, mỗi bước chụp ảnh đối chiếu 390/768/1440. | Ở 1440 px, danh sách khối và xem trước cùng hiện, không phải cuộn. Ở 390 px không tràn ngang. Số bấm 6 việc đạt mục 3.4. |
| U4 | P1 | Chỉ hiện ô đúng loại khối | Hero của Horizon có 45 cài đặt, 24 cài đặt có `visible_if` [mã] | Không rõ | Hero vẫn hiện "Số cột (0–5)", "Giới hạn mục (0–24)", "Biến thể & bố cục khối", "Thành phần con", và ID khối `dn-hero` (`SectionEditorPanel.tsx:672-800`, `:1829`) | Bảng ánh xạ "loại khối → các ô renderer thật sự đọc" cho 7 loại (`ALLOWED_SITE_SECTION_TYPES`). Ô không dùng thì ẩn. ID khối chuyển vào mục "Nâng cao". | S–M | Ẩn nhầm ô renderer có đọc | Hero không còn "Số cột", "Giới hạn mục". Unit test: mỗi ô hiện cho một loại khối đều được `SiteRenderer` đọc cho loại đó. |
| U5 | P1 | Hoàn tác/làm lại, xóa an toàn | ⌘Z, ⌘Y, ⌘S; thanh nổi có Nhân bản, Ẩn, Xóa; Lưu tự mờ lại khi hoàn tác hết [thấy `sh11`, `sh12`] | Wix có lịch sử trang [agy] | Không có hoàn tác; xóa khối không hỏi (`SellerSiteEditorClient.tsx:492`, `:1993`) | Ngăn xếp hoàn tác trong state của editor (tối đa 50 bản chụp cấu hình), có nút và phím tắt. Xóa khối hiện toast "Đã xóa khối · Hoàn tác". | M | `dirty` tính sai sau khi hoàn tác | Xóa khối rồi bấm Hoàn tác: khối về đúng vị trí, đúng dữ liệu. Đổi màu rồi ⌘Z: về màu cũ. Hoàn tác hết thì "Bản nháp chưa lưu" tắt. |
| U6 | P1 | Sắp xếp khối | Kéo thả trong cây [agy, chưa thử] | Shopee, Sapo: kéo thả [agy] | Chỉ có ↑/↓; đưa khối cuối lên đầu cần 6 lần bấm (`:1950`, `:1960`) | Kéo thả bằng HTML5 gốc (không thêm thư viện, theo ADR-0011). Giữ ↑/↓ cho bàn phím. Thêm "Lên đầu" và "Xuống cuối" trong menu của khối. | S–M | Kéo thả trên cảm ứng | Đưa khối cuối lên đầu: ≤ 2 thao tác. Bàn phím vẫn sắp xếp được. |
| U7 | P1 | Thêm khối | Có ô tìm kiếm, chia nhóm, ảnh minh họa khi rê chuột, preset [thấy `sh04`] | Squarespace: thư viện khối có ảnh [agy] | Dropdown không hình; khối mới luôn vào cuối trang (`:462`) | Lưới 7 thẻ (chỉ 7 loại khối nên không cần tìm kiếm), mỗi thẻ có hình phác bố cục vẽ bằng CSS (không dùng ảnh stock) và một câu mô tả. Thanh nổi của khối đang chọn có "Thêm phía trên" và "Thêm phía dưới"; nút thêm chung thì chèn sau khối đang chọn. | S–M | Thấp | Chọn hero rồi "Thêm phía trên": khối mới nằm trên cùng. Lưới hiện đủ 7 thẻ có mô tả. |
| U8 | P1 | Một chỗ đổi banner | Ảnh nằm trong cài đặt của chính phần Hero [thấy `sh02`] | — | "Ảnh bìa mặc định" ở trên cùng không đổi hero; chỉ là ảnh dự phòng cho khối bộ sưu tập, khối banner và trang Giới thiệu (`SiteRenderer.tsx:332-336`, `:527-530`) | Đổi tên thành "Ảnh dự phòng (dùng khi khối chưa có ảnh)", chuyển vào mục Nâng cao. Ảnh hero chỉ đổi trong cài đặt hero, mở bằng U2. | S | Thấp | Đổi banner trang chủ: 0 ô nằm sai chỗ. Ảnh đổi trên xem trước ngay. |
| U9 | P1 | Menu | Menu nằm ở Nội dung → Menu, ngoài editor; thêm mục ngay trong danh sách; chọn liên kết có tìm kiếm (Trang chủ, Bộ sưu tập ›, Sản phẩm ›, Trang ›, Chính sách ›…); có thanh "Thay đổi chưa lưu" [thấy `sh16`–`sh19`] | Haravan, Sapo: khi tạo trang có lối tắt gắn trang lên menu [agy] | Lỗi B6; thông báo lỗi hiện ngay khi vừa thêm mục; không có lối tắt khi tạo trang (ảnh `11`, `15`, `16`) | Sửa B6. Chỉ báo lỗi khi rời ô hoặc khi lưu. Nhãn tự điền theo trang đã chọn. Khi xuất bản trang nội dung có ô "Thêm vào menu đầu trang". | S | Ô "Thêm vào menu" ghi nhầm vào bản nháp đang dở. Cần quy tắc rõ: thêm vào bản nháp rồi báo người bán xuất bản. | Thêm mục tới trang có sẵn: ≤ 6 lần bấm, giữ menu mặc định. Tạo trang có đánh dấu "Thêm vào menu": website có mục đó sau khi xuất bản. |
| U10 | P1 | Xem trên điện thoại | 1 lần bấm chuyển máy tính/điện thoại, vẫn chọn được phần [thấy `sh09`] | Shopee: ưu tiên điện thoại; Wix: chỉnh riêng bản điện thoại [agy] | Có nút 390/768/1440 nhưng mặc định 1440 cả trên điện thoại (`SellerSiteEditorClient.tsx:307`, `SiteDraftPreviewClient.tsx:43`, ảnh `sweep/seller_site_preview-390`) | Màn dưới 768 px thì mặc định 390. Nút chuyển nằm sẵn trên thanh xem trước. | S | Thấp | Mở xem trước ở 390 px: khung 390, chữ đọc được. Chuyển máy tính/điện thoại: 1 lần bấm. |
| U11 | P2 | Phiên bản | Có "Lưu vào đợt triển khai" (ra mắt sau, thử A/B) [thấy `sh20`]; chưa thấy danh sách phiên bản để khôi phục | Wix: lịch sử trang có khôi phục [agy] | "Khôi phục" vẫn bấm được trên phiên bản đang hiển thị; không xem trước được từng phiên bản (ảnh `09`, `10`) | Phiên bản đang hiển thị thì không có nút Khôi phục, chỉ có nhãn "Đang hiển thị". Thêm "Xem trước" cho từng phiên bản (dùng lại `SitePreviewFrame`). **Giữ** nháp → xuất bản → phiên bản → khôi phục. | S | Thấp | Không khôi phục được vào chính phiên bản đang hiển thị. Xem trước một phiên bản cũ: 1 lần bấm. |
| U12 | P2 | Mã JSON (trả lời câu hỏi 2) | Sửa mã nằm trong menu "…" của editor và của thư viện theme [thấy `sh10`, `sh14`] | Haravan, Sapo: trình sửa mã tách riêng cho người rành kỹ thuật [agy] | Tab "Mã JSON" ngang hàng 6 tab khác (`SellerSiteEditorClient.tsx:895`, ảnh `13`) | Chuyển vào menu "…" thành "Chỉnh sửa mã (nâng cao)", có cảnh báo trước khi mở. **Không bỏ** tính năng. | S | Thấp | Hàng tab không còn "Mã JSON". Mở được trình sửa mã sau 2 lần bấm. |
| U13 | P2 | Bỏ màn trùng lặp | Một nơi cho mỗi việc | — | Tab Tên miền trùng trang `/seller/site/domains` (ảnh `14`, `20`) | Bỏ tab Tên miền trong editor, giữ trang riêng, đặt liên kết ở thanh trên editor. Phần thanh bên xem mục 6. | S | Liên kết cũ `?tab=domains` | `?tab=domains` chuyển sang `/seller/site/domains`. |
| U14 | P2 | Thẻ mẫu | Thẻ theme là ảnh chụp chính theme đó [thấy `sh13`] | Shopee: mẫu có sẵn [agy] | Thẻ mẫu là ảnh stock; "Áp dụng lại mẫu gốc" nằm ngay trên thẻ mẫu đang dùng (`TemplateGalleryTab.tsx:199`, ảnh `01`) | Ảnh thẻ là ảnh chụp mẫu dựng từ `SiteRenderer` với dữ liệu mẫu (chụp sẵn lúc build). Chuyển "Áp dụng lại mẫu gốc" vào menu "…" và kèm cảnh báo của B3. | S–M | Thấp | 8 thẻ hiện đúng bố cục của mẫu. Không còn nút đặt lại trên thẻ. |
| U15 | P2 | Ô logo | Ô chọn ảnh có nút "Chọn" [thấy `sh02`] | — | Hiện đường dẫn thô `/banners/campaign-green-fiber.jpg`; ảnh gợi ý là ảnh stock | Ô chọn ảnh có ảnh thu nhỏ, nút Tải lên và Xóa. Không hiện đường dẫn. Không gợi ý ảnh stock làm logo. | S | Thấp | Ô logo hiện ảnh thu nhỏ, không hiện đường dẫn. |
| U16 | P2 | Từ ngữ | Tiếng Việt nhưng nhiều nhãn cài đặt còn tiếng Anh (Typography, Color palette) [thấy] | — | "Mật độ", "Bố cục 4 trang phụ", "Meta title", "OG Image", "Mã JSON" | Gửi phiên 5 đề xuất từ ngữ, ví dụ "Khoảng cách", "Bố cục trang sản phẩm, danh mục, giỏ hàng, thông tin", "Tiêu đề trên Google", "Ảnh khi chia sẻ". Phiên 1 sửa theo bảng thuật ngữ cuối cùng. | S | Thấp | Không còn 5 cụm trên trong editor. |
| U17 | P2 | Danh sách việc cần làm khi mới mở | Trang chủ admin có hướng dẫn thiết lập [agy] | Squarespace: danh sách thiết lập [agy] | Không có | Dùng `SetupGuide` sẵn có (`web/src/components/app/SetupGuide.tsx`): Thêm logo → Chọn màu và font → Sửa banner → Xuất bản. Mỗi bước mở đúng ô cần sửa. | S | Thấp | Người bán mới thấy 4 bước kèm tiến độ; bấm một bước mở đúng ô. |
| U18 | P2 | Tên miền lỗi xác minh | "Verify connection" [agy] | — | "Xác minh thất bại" chỉ kèm bảng DNS. Nút "Kiểm tra lại" đã có (`SellerSiteDomainsSection.tsx:763`) | Câu hướng dẫn theo từng lỗi, ví dụ "Chưa thấy bản ghi CNAME trỏ về … Kiểm tra ở nhà cung cấp tên miền rồi bấm Kiểm tra lại". | S | Thấp | Mỗi mã lỗi xác minh có một câu hướng dẫn. |
| U19 | P2 | Công tắc trợ lý AI (D3, phiên 2 đã được duyệt) | — | — | Công tắc "Trợ lý AI tư vấn" trong editor (`SellerSiteEditorClient.tsx:1477`) | Đổi thành dòng trạng thái chỉ đọc kèm liên kết "Cài đặt trong Trợ lý AI" tới `/seller/assistant`. | S | Phải khớp lúc phiên 2 merge | Editor không còn công tắc; liên kết mở đúng trang. |

### 2.1 Việc phiên 4 chuyển cho phiên 1 (chưa kiểm lại)

Ba việc dưới đây nằm trong file phiên 1 sở hữu. Nguồn: `docs/research/website-cua-hang/de-xuat.md` mục 7, nhánh `feat/r2-website-cua-hang`. Phiên 1 chưa tái hiện, nên sẽ kiểm lại ở bước 5 trước khi làm.

| # | Ưu tiên (tạm) | Việc | File |
|---|---|---|---|
| W1 | P1 | Chỉ hiện mục menu "Flash Sale" khi đang có đợt Flash Sale | `web/src/features/site/SiteChrome.tsx` |
| W2 | P1 | Giá trong khối danh mục dùng `cardPricing` như các thẻ sản phẩm khác | `web/src/features/site/SiteContentBlocks.tsx` |
| W3 | P1 | Thẻ chữ của hero che ảnh ở 390 px | `web/src/features/site/SiteRenderer.tsx` |

## 3. Trả lời các câu hỏi bắt buộc

### 3.1 Có nên gộp 7 tab thành bố cục 3 cột như Shopify không?

**Có, theo hai bước.**

1. **Bước một: sửa trong bố cục hiện tại.** Làm B1–B6 và U1, U2, U4, U5, U6, U7, U8, U10, U12.
   - Phần lớn thời gian bị mất là do phải tìm khối trong accordion và cuộn, không phải do có nhiều tab. Bấm vào xem trước để chọn khối (U2) và chỉ hiện ô đúng loại (U4) giải quyết phần lớn chỗ đó.
   - Rủi ro thấp, làm xong trước khi phiên 6 chốt bản phát hành.
2. **Bước hai: đổi Tùy chỉnh thành không gian 3 cột (U3).**
   - Cột trái có chọn trang và danh sách khối, cùng một công tắc "Khối | Giao diện" giống icon Phần / Cài đặt chủ đề của Shopify [thấy].
   - Các tab còn lại thành mục phụ:
     - Mẫu: nút "Đổi mẫu";
     - Phiên bản: nút "Lịch sử";
     - Điều hướng và SEO: mục trong cột trái;
     - Mã JSON: vào menu "…";
     - Tên miền: trang riêng.
   - Đây là việc L trên file 2.422 dòng, nên chỉ làm khi chủ dự án duyệt và còn thời gian trước khi chốt bản phát hành.

### 3.2 Có nên giấu tab "Mã JSON" khỏi người bán thường không?

**Có, giấu chứ không bỏ.** Shopify để "Chỉnh sửa mã" trong menu "…" của editor và của thư viện theme [thấy `sh10`, `sh14`]. Đề xuất U12 chuyển tab vào menu "…" thành "Chỉnh sửa mã (nâng cao)", có cảnh báo trước khi mở. Người rành kỹ thuật vẫn dùng được sau 2 lần bấm.

### 3.3 Lần đầu mở trình sửa, người bán thấy gì?

- **Hiện tại, người bán đã có website** [thấy]: vào tab Mẫu, tức thư viện 8 mẫu ảnh stock. Thao tác đầu tiên được mời làm (đổi mẫu) lại là thao tác dễ mất nội dung nhất (B3).
- **Hiện tại, người bán chưa có website** [chỉ đọc code, chưa thấy tận mắt]: `createDefaultTemplateConfig(tên shop, mô tả)` với `dirty = true`, mở tab Mẫu, không có danh sách việc cần làm.
  - Bước 5 sẽ tạo một người bán mới trên stack audit để thấy tận mắt và nghiệm thu.
- **Đề xuất:**
  - Đã có website: mở thẳng không gian sửa ở Trang chủ (U1), xem trước rộng, chưa chọn khối nào. Nếu người bán chưa tùy chỉnh gì thì hiện danh sách 4 việc (U17).
  - Chưa có website: bước 1 chọn mẫu, áp dụng xong thì vào không gian sửa kèm danh sách 4 việc.

### 3.4 Số lần bấm cho 6 việc thường làm, trước và sau

- **Cách đếm** giống `hien-trang.md` §6: tính từ lúc mở `/seller/site`, ở 1440 px, gồm "Xuất bản" và xác nhận (2 lần bấm cố định). Không tính "Lưu nháp", vì "Xuất bản" tự lưu (`SellerSiteEditorClient.tsx:612-619`). Không tính chọn file.
- **Cột "Sau" là mục tiêu**, dùng làm tiêu chí nghiệm thu ở bước 5, chưa đo.
- **Cột Shopify** lấy từ `shopify-tan-mat.md` §10. Shopify chỉ cần một lần "Lưu" [ước], nên ít hơn NexusMart 1 lần bấm cố định.

| # | Việc | Trước | Sau (mục tiêu) | Thay đổi chính | Shopify |
|---|---|---|---|---|---|
| 1 | Đổi logo | khoảng 5, phải tìm trong accordion | ≤ 4, 0 cuộn | U1, U2, U15 | khoảng 5 [ước] |
| 2 | Đổi banner trang chủ | khoảng 6, cuộn khoảng 2.500 px, dễ sửa nhầm ô | ≤ 4, 0 cuộn, 1 chỗ đổi | U2, U8 | khoảng 4 [thấy tới nút Chọn] |
| 3 | Đổi màu nhấn và font | khoảng 6 | ≤ 6, cài đặt và xem trước cùng hiện | U3 | khoảng 7–8 [thấy một phần] |
| 4 | Thêm 1 khối, ẩn 1 khối, đưa khối mới lên đầu | khoảng 14 | ≤ 7: chọn khối đầu, "Thêm phía trên", chọn loại, chọn khối khác, ẩn, Xuất bản, xác nhận | U2, U6, U7 | khoảng 5–6 [một phần chưa thử] |
| 5 | Thêm mục menu tới trang nội dung | khoảng 10, phải biết bấm "Khởi tạo từ mặc định" | ≤ 6, giữ menu mặc định; 0 thêm nếu đánh dấu khi tạo trang | B6, U9 | khoảng 9 [thấy tới bước chọn liên kết] |
| 6 | Xem trên điện thoại, xuất bản, khôi phục | khoảng 7, website không cập nhật (B1) | ≤ 6: 390, Xuất bản, xác nhận, Lịch sử, Khôi phục, xác nhận; website hiện bản mới trong ≤ 5 giây | B1, U10, U11 | điện thoại 1, Lưu 1, khôi phục chưa thấy |

Việc 1–3 giảm ít lần bấm. Cái được chính là hết phải cuộn tìm, hết bẫy sửa nhầm ô, và cài đặt nằm cạnh xem trước. Việc 4–6 giảm rõ.

## 4. Không làm, và lý do

| Không làm | Lý do |
|---|---|
| Sửa mã template kiểu Liquid, chèn HTML/JS/CSS tùy ý | Ngoài phạm vi đặc tả. Mở đường XSS trên website cửa hàng. JSON có validator là đủ. |
| Ứng dụng nhúng, kho ứng dụng | Không có hệ sinh thái ứng dụng. |
| Khối do AI tạo, Sidekick trong editor | Chi phí cao. Trợ lý AI thuộc phiên 2. Shopify có [thấy], nhưng không rẻ. |
| Bản điện thoại và bản máy tính riêng (Shopee, Wix) | Gấp đôi dữ liệu, trái nguyên tắc xem trước dùng chung bộ render. Bộ render đã tự co giãn. "Ẩn trên điện thoại" cho từng khối cần đổi schema, để vòng sau. |
| Hẹn giờ xuất bản, thử A/B (Shopify "đợt triển khai", Shopee hẹn lịch) | Cần bộ lập lịch trong `services/user`. Chưa cần cho người bán nhỏ trong vòng đóng gói này. |
| Menu nhiều cấp | Đổi schema và bộ render. Shop nhỏ có tối đa 8 mục 1 cấp là đủ. Để vòng sau. |
| Kéo thả tự do trên trang (kiểu Wix) | Dễ vỡ bản điện thoại. Mô hình khối xếp dọc an toàn hơn. |
| Bảng phối màu theo từng khối, 4 vai trò font, nhiều cài đặt giao diện | Hợp đồng UI không cho. Đây là câu hỏi cho chủ dự án (mục 5), không tự nới. |

## 5. Câu hỏi cần chủ dự án quyết

1. **Hợp đồng UI.**
   - Shopify cho bảng phối màu (Dawn: mỗi bảng 7 màu, mỗi phần chọn một bảng [mã]; Horizon: bảng màu chung [thấy]) và 4 vai trò font (Body, Subheading, Heading, Accent [thấy]).
   - **Đề xuất giữ hợp đồng trong vòng này.** Nếu muốn nới, mức nhỏ nhất là cho mỗi khối chọn "nền thường / nền nhấn" từ bảng màu cố định.
   - Có nới không?
2. **Bố cục 3 cột (U3, cỡ L):** duyệt làm trong vòng này, hay chỉ làm bước một (sửa trong bố cục hiện tại)?
3. **B3 đổi mẫu:** chọn bản tối thiểu (cảnh báo và hoàn tác, cỡ S) hay bản đầy đủ (giữ nội dung, cỡ M, sửa `services/user`)?
4. **B1:** file cần sửa thuộc phiên 4 và phần dùng chung. Theo `COMMON.md` thì chuyển phiên 6. Đồng ý, hay cho phiên 1 sửa thẳng `siteContext.server.ts`?
5. **Shopee:** tài khoản trong Chrome chưa là người bán. Cấp tài khoản người bán, hay chấp nhận nguồn tài liệu công khai?
6. **D3 (công tắc trợ lý AI):** phiên 2 báo chủ dự án đã duyệt. Phiên 1 xin chủ dự án xác nhận trực tiếp trước khi làm U19.

## 6. Đề xuất cho phần dùng chung

Các file dưới đây không thuộc phiên 1.

| Việc | File | Phiên nhận | Ghi chú |
|---|---|---|---|
| B1: website không nhận bản mới sau xuất bản, khôi phục, xóa trang | `web/src/features/site/siteContext.server.ts:45`, `:140-195`; `web/src/lib/server/sites.ts:76`; `web/src/lib/server/domains.ts:60-70` | **Phiên 6** (đã nhận, mã L-14), báo phiên 4 | Tiêu chí cấu trúc và tiêu chí ≤ 5 giây ở mục 1. Bản tái hiện sống duy nhất là tiến trình `nexusmart-audit-web-1` hiện tại; `make e2e-web` hay snap-gate dựng lại web sẽ xóa nó, nên phải ghi lại trước. Phiên 1 sửa phần của mình trong `siteServer.ts` nếu cần. |
| Bài E2E 04 thêm vòng hai | `tests/e2e-web/04_site_lifecycle_and_seo.test.mjs` | Phiên 6 | Xuất bản v3 sau khi khôi phục, xóa một trang nội dung, kiểm ngay không chờ. |
| Chip "Người bán" đè icon tìm kiếm ở 390 px | Shell Kênh Người Bán (`web/src/features/seller/shell/`) | Phiên 3 | Ảnh `sweep/seller_site_preview-390`. |
| Thanh bên lặp lại các tab (Menu điều hướng, SEO trang chủ, Tên miền riêng) | `web/src/features/seller/shell/sellerNav.ts` | Phiên 3 | Sau U3 chỉ cần: Thiết kế website, Trang nội dung, Tên miền riêng, Xem website. |
| Từ ngữ (U16) | `.agents/briefs/thuat-ngu-chuan/glossary.md` | Phiên 5 | Mật độ, Bố cục 4 trang phụ, Meta title, OG Image, Mã JSON. |
| Công tắc trợ lý AI (U19, D3) | Điều kiện hiện widget | Phiên 2 | Phiên 1 chỉ đổi giao diện trong editor. |
| Phiên 4 chờ phiên 1 merge khi sửa phần render khối | `web/src/features/site/SiteRenderer.tsx` | Phiên 4 | U2 thêm `data-section-id` vào `SiteRenderer` (file phiên 1 sở hữu). |

## 7. Việc sau khi phát hành

Phiên điều phối quyết ngày 13/12: chưa làm hai việc dưới đây trong vòng này. Lý do: giảng viên yêu cầu đóng gói sớm, và hai việc này thay đổi lớn, dễ gây lỗi hồi quy.

| Việc | Phạm vi | Điều kiện để bắt đầu |
|---|---|---|
| U3: bố cục 3 cột | Như dòng U3 ở mục 2: danh sách khối, xem trước và cài đặt cùng hiện ở ≥ 1280 px; dạng Sheet ở 390 px. File `SellerSiteEditorClient.tsx` khoảng 3.100 dòng, nên chia nhiều bước. Mỗi bước chụp ảnh đối chiếu ở 390, 768 và 1440 px. | Bản phát hành đã ổn định trên prod. Kịch bản `tests/ui-flows` của trình sửa đã đủ để bắt lỗi hồi quy. |
| B3 bản đầy đủ: giữ nội dung khi đổi mẫu | Như dòng B3 ở mục 1: khối cùng loại giữ chữ, ảnh và sản phẩm đã chọn; thêm tùy chọn "Giữ màu và font hiện tại". Sửa `ApplyTemplateToConfigForShop` ở `services/user`, có `go test` cho từng cặp mẫu. | Chủ dự án chọn bản đầy đủ. Bản tối thiểu (hộp cảnh báo, nút "Hoàn tác đổi mẫu") đã có. |
