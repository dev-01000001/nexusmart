# Nghiệm thu bước 5, phiên 1: trình sửa website cửa hàng (bước một)

- **Phạm vi chủ dự án duyệt:** "giữ hợp đồng UI, làm bước một trước". Gồm các lỗi B2–B6 và các cải tiến U1, U2, U4–U8, U10, U12.
- **Phạm vi thêm:**
  - W1–W3 do phiên 4 chuyển sang;
  - v-31 do phiên 6 chuyển sang, là mục bảo mật;
  - U5-T1, lỗi tìm ra trong lúc nghiệm thu;
  - prop `headerStyle` cho trình sửa menu, chủ dự án yêu cầu.
- **Nhánh:** `feat/r2-trinh-sua-website`, đã merge `origin/main` `0337f1c2`. Commit mới nhất xem `git log`.
- **Môi trường nghiệm thu:**
  - stack audit trên Mac: gateway `127.0.0.1:48080`, `CF_MODE=mock`;
  - bản web build từ worktree, chạy `next start` ở cổng 43311 (`http://nexusmart.localhost:43311`);
  - tài khoản: người bán `Sợi Tự Nhiên Đà Nẵng` (shop `da-nang`); website `bach-dang` dùng cho W2 và W3.
- **Ảnh chụp:** `.runs/trinh-sua-website/shots/` ở cây chính. Ảnh "trước" là ảnh `01`–`26` của bước 1; ảnh "sau" có tiền tố `after-` và `w*-after-`.

## 1. Năm tiêu chí của giảng viên

| # | Tiêu chí | Kết quả |
|---|---|---|
| 1 | Gate đầy đủ (`make lint`, `make test`, `make test-db`, `make e2e`, `make e2e-web`) | **Đạt, qua tàu r2-t1 và r2-t2.** Phiên điều phối gom phiên 1–5 vào một gate. Bản tàu `f1b7e1f8` chứa bản merge `7a22255f` của phiên 1. Kết quả: `testdb` đạt cả 11 service, `e2e` 0 lỗi, `e2e-web` 97/97, `make lint` và `make test` 0. Bài Go của v-31 nằm trong `make test`. Trên `7a22255f`, phiên 1 chạy thêm phần web: `lint`, `format:check`, `tsc`, `check:data`, `w2a-web` (14/14) và `next build` đều 0; unit 1439/1439. Tàu r2-t1 lên prod lúc 02:51 ngày 13/12, healthy. Tàu r2-t2: gate xanh trên `3ec51fce` và đã lên prod (push `main` lúc 04:09 ngày 13/12). |
| 2 | Đi trình duyệt ở 390 và 1440 px | **Đạt.** Chi tiết ở mục 2 và 3. |
| 3 | `security-review` | **Đạt, rà tay** (skill tạo subagent Claude, bị cấm). Kết quả ở mục 5. |
| 4 | Kiểm kiến trúc | **Đạt.** Kết quả ở mục 6. |
| 5 | Mỗi lỗi đã sửa có test hồi quy | **Đạt**, trừ W3 là lỗi bố cục CSS. W3 kiểm bằng trình duyệt ở 390, 768 và 1440 px. Danh sách ở mục 4. |

## 2. Lỗi: trước và sau

| Mã | Trước | Sau (đã thấy trên trình duyệt) |
|---|---|---|
| B1 | Xuất bản hoặc khôi phục không tới website, do cache fetch của Next | **Không thuộc phiên 1.** Đã chuyển phiên 6 (L-14). |
| B2 | Rời trang hoặc tải lại là mất bản nháp chưa lưu, không có cảnh báo | Đổi màu rồi bấm "Tổng quan": hộp "Bạn có thay đổi chưa lưu" hiện, bấm "Ở lại" thì thay đổi còn nguyên. Có nút "Bỏ thay đổi" kèm xác nhận. Liên kết `?tab=` trong cùng trang không bị chặn và không mất thay đổi. Shop chưa có website mà chưa sửa gì thì không bị hỏi. `beforeunload` đã thử bằng Playwright ngày 13/12, sau một lần gõ thật vào ô "Khẩu hiệu ngắn": đóng tab hay tải lại khi chưa lưu thì trình duyệt hỏi; chọn ở lại thì trang và thay đổi còn nguyên, lệnh tải lại bị hủy. Chưa sửa gì thì đóng tab không bị hỏi. |
| B3 | Đổi mẫu thay hết khối, màu, font mà không cảnh báo | Hộp xác nhận nêu rõ phần bị thay và phần giữ nguyên: tên cửa hàng, khẩu hiệu, logo, menu, phần tối ưu tìm kiếm. Áp "Lưới dày hiệu suất" rồi bấm "Hoàn tác đổi mẫu" (thông báo hiện 20 giây): bản nháp về lại "Thời trang tối giản", thứ tự khối như cũ. Đây là bản tối thiểu, chủ dự án chưa chọn bản đầy đủ. |
| B4 | Xem trước dùng mã giảm giá mẫu `SHOP30K` và sản phẩm dự phòng | Xem trước hiện mã thật `DANANG30` và sản phẩm thật "Combo 3 Quần lót Brief Sợi tre 209.000đ". Shop chưa có sản phẩm thì hiện ghi chú, không bịa sản phẩm. |
| B5 | Lỗi 404 của trang nội dung nói về "cấu hình website hoặc phiên bản" | Thông báo mới: "Không tìm thấy trang nội dung này. Có thể trang đã bị xóa; tải lại danh sách trang để xem bản mới nhất." (BFF trả 404 cho cả lệnh xuất bản lẫn lệnh xóa). |
| B6 | Thêm mục menu khi đang dùng menu mặc định thì mất 4 mục mặc định | Tab Điều hướng hiện sẵn 4 mục. Chỉ mở tab thì vẫn "Đã đồng bộ". Thêm "Hàng mới" rồi xuất bản: website có đủ 5 mục. Đã khôi phục về v1 sau khi thử. |
| W1 | Mục "Flash Sale" luôn hiện, bấm vào thì trang báo "chưa mở khung Flash Sale" | Cả 14 shop trên stack đều không có khung Flash Sale đang chạy hay sắp tới, và cả 14 đều đã ẩn mục này ở đầu trang và chân trang (kiểm trên HTML). Menu điện thoại và hộp tìm kiếm chỉ hiện khi bấm, nên kiểm trên trình duyệt ở 390 px với 5 shop (`da-nang`, `bach-dang`, `gom-men-lam`, `sai-gon`, `tra-ca-phe-cao-nguyen`): cả 5 đều không có mục hay liên kết `/flash-sale`. URL `/flash-sale` vẫn mở được (200). Chiều ngược lại (có khung thì hiện mục) kiểm bằng unit test: stack không có shop nào vừa có website vừa có khung Flash Sale. |
| W2 | Khối danh mục của `bach-dang` ghi "189.000₫" cho áo Xám đá, các khối khác ghi "-12% từ 166.320₫" | Khối danh mục và trang `/collections/cotton-220gsm-bach-dang` đều ghi "-12% từ 166.320₫". Nguyên nhân gốc: `loadPublicCollectionProductsBySlug` không áp giảm giá shop. |
| W3 | Ở 390 px, thẻ chữ của hero kiểu atelier che gần hết ảnh (`w3-before-390-atelier.png`) | Ở 390 px, ảnh 4:3 nằm trên, thẻ chữ nằm dưới. Ở 768 và 1440 px vẫn giữ bố cục đè như cũ (`w3-after-{390,768,1440}-atelier.png`). |
| U5-T1 | (Tìm ra khi nghiệm thu) Xóa khối, sửa thêm một thao tác, rồi bấm "Hoàn tác" trên thông báo xóa: thao tác sau bị hoàn tác nhầm, khối vẫn mất | Nay hiện thông báo "Không hoàn tác được vì bạn đã sửa thêm sau khi xóa khối…" và không đổi gì. Xóa rồi bấm "Hoàn tác" ngay thì khối về đúng chỗ và trạng thái về "Đã đồng bộ". |
| v-31 | Hai shop cùng giành một subdomain có thể nhận hoặc xóa bản ghi DNS của nhau | Mỗi host chỉ được xử lý một lần một shop (khóa advisory theo host, giữ trong transaction). Bản ghi DNS lạ thì từ chối (`SUBDOMAIN_TAKEN`). Khi rollback hoặc đổi subdomain, chỉ xóa bản ghi do chính lần này tạo, và chỉ khi không còn dòng `domains` nào giữ host đó. Thêm `shops` và `origin` vào danh sách subdomain dành riêng. |
| G2 | Trên xem trước trang Thông tin, các khối chữ của trang chủ (`<article>`) không có `id` nên không bấm chọn được từ xem trước | Gắn `id` cho khối chữ trang chủ trên xem trước trang Thông tin (bỏ qua khi trùng `id` với khối của trang Thông tin). Bấm vào khối (`article#dn-text`) thì danh sách khối chuyển sang "Trang chủ" và chọn đúng khối; bản xem trước vẫn ở "Thông tin"; viền chọn liền 2 px. Đã kiểm ở 1440 px và 390 px trên `da-nang` (mục 10). |
| Lỗi ".." | Thông báo tạm khóa website luôn nối thêm dấu chấm sau `suspended_reason`, nên lý do đã có dấu câu cuối bị hiện ".." | Kiểm tra bằng `endsWithSentencePunctuation` trước khi nối dấu chấm. Không thử trên trình duyệt vì phải tạm khóa site; đã kiểm bằng unit test (mục 10). |

## 3. Cải tiến: trước và sau

| Mã | Trước | Sau |
|---|---|---|
| U1 | Luôn mở tab Mẫu | Shop có website: mở tab "Tùy chỉnh", danh sách 6 khối hiện ngay khi tải (đã đo). Shop chưa có website: mở tab Mẫu. |
| U2 | Không chọn được khối trên xem trước | Bấm khối "Giặt mềm enzyme…" trên xem trước: khối đó được chọn trong danh sách, cài đặt cuộn vào tầm nhìn, khối có viền. Mã chọn khối chỉ có trong xem trước: tải HTML trang chủ thật của `da-nang` bằng `curl` (143 KB), không có `data-nm-*` nào, không có `onSelectSection` hay `selectableSectionIds`. |
| U4 | Hero hiện "Số cột", "Giới hạn mục", ID khối | Hero chỉ còn các ô: Biến thể, Bề mặt nền, Tiêu đề chính, Mô tả ngắn, Ảnh chủ đạo. ID khối nằm trong mục "Nâng cao", mặc định đóng. |
| U5 | Không có hoàn tác | Có nút Hoàn tác/Làm lại, phím ⌘Z / ⌘⇧Z / Ctrl+Y (bỏ qua khi đang gõ trong ô nhập), tối đa 50 bước. Xóa khối hiện thông báo kèm nút "Hoàn tác". Hoàn tác hết thì trạng thái về "Đã đồng bộ". |
| U6 | Chỉ có ↑/↓ | Kéo thả bằng chuột (đã thử: "Mua sắm an tâm" từ vị trí 6 lên vị trí 2). Menu "…" có Lên đầu, Xuống cuối, Thêm khối phía trên/dưới, Ẩn, Xóa. Vẫn giữ ↑/↓ cho người dùng bàn phím. |
| U7 | Dropdown không hình, khối mới luôn vào cuối | Hộp "Chọn khối muốn thêm" có 11 thẻ, mỗi thẻ có hình phác và mô tả. Khối mới chèn ngay sau khối đang chọn. |
| U8 | "Ảnh bìa mặc định" dễ hiểu nhầm là ảnh hero | Đổi tên thành "Ảnh dự phòng cho các khối", kèm mô tả rằng ảnh đầu trang chủ đổi trong khối Banner đầu trang. |
| U10 | Xem trước mặc định 1440 px cả trên điện thoại | Màn dưới 768 px thì mặc định 390, ở cả trình sửa lẫn `/seller/site/preview`. Chọn tay khổ khác thì giữ nguyên lựa chọn đó. |
| U12 | Tab "Mã JSON" ngang hàng các tab khác | Bỏ tab đó. Mở "Thêm thao tác" → "Chỉnh sửa mã (nâng cao)": 2 lần bấm. |
| Thuật ngữ | "SEO trang chủ", "Meta title" | "Tối ưu tìm kiếm", "Tiêu đề tìm kiếm", "Mô tả tìm kiếm", theo bảng thuật ngữ của phiên 5. |
| U9 | Thêm trang vào menu phải chọn loại liên kết, chọn trang, gõ tên; lỗi "Vui lòng nhập tên hiển thị" hiện ngay khi vừa thêm mục; không có lối tắt từ trang nội dung | Ô "Thêm trang nội dung vào menu" thêm sẵn mục có tên và đích, giữ 4 mục mặc định. Hết trang để chọn thì ô tự ẩn. Lỗi tên trống chỉ hiện khi rời ô. Trang nội dung đã xuất bản có nút "Thêm vào menu đầu trang"; nút mở trình sửa với mục đã thêm, ở trạng thái chưa lưu, có thông báo "Chọn Xuất bản để cập nhật website". Sau đó tham số `add_page` bị bỏ khỏi URL. ⌘Z hoàn tác được. Slug không có thì báo "Không tìm thấy trang nội dung này", menu giữ nguyên. Ở 390 px ô nằm dưới nút "Thêm mục menu", không tràn ngang. |
| Xóa khối | Xóa khối đang chọn thì vùng chọn nhảy về khối đầu trang | Xóa khối thứ 3 (đang chọn) thì khối thứ 4 cũ được chọn. Xóa khối cuối thì khối liền trước được chọn. Đã thử trên `bach-dang` rồi bấm "Bỏ thay đổi". |
| Câu chữ trình kiểm cấu hình | Khoảng 50 câu lộ chữ kỹ thuật (`schema v2`, `pdp`, `JSON`, `CSS`, `section.props`…) | Viết lại theo glossary và giọng văn của phiên 5: nói việc gì xảy ra, rồi cách sửa. Mã lỗi (`code`) giữ nguyên. Bảng câu cũ → mới trong báo cáo agy `.runs/trinh-sua-website/agy/swarm-g-r1.json`. Các câu do nhánh này thêm đã bỏ "bạn" và đổi "bấm" thành "chọn". |
| `headerStyle` | Kiểu đầu trang "Điều hướng neo" tự tạo liên kết tới các khối, nhưng trình sửa menu không nói gì | Trình sửa menu ghi rõ: trên máy tính, liên kết tới khối được tạo tự động; trên điện thoại, menu hiện 4 mục mặc định. |

**Số lần bấm** (1440 px, đo thật, tính cả "Xuất bản" và bước xác nhận):

| Việc | Trước | Mục tiêu | Sau |
|---|---|---|---|
| Đổi logo | ~5 | ≤ 4 | 3 |
| Đổi banner trang chủ | ~6, phải cuộn khoảng 2.500 px | ≤ 4, không cuộn | 4, không cuộn |
| Đổi màu nhấn và font | ~6 | ≤ 6 | 5 |
| Thêm 1 khối, ẩn 1 khối, đưa khối mới lên đầu | ~14 | ≤ 7 | 7 |
| Thêm mục menu tới một trang nội dung | ~10 | ≤ 6 | **5** (sau U9): tab Điều hướng, mở ô "Thêm trang nội dung vào menu", chọn trang, Xuất bản, "Lưu nháp & xuất bản". Đo trên shop `bach-dang`, dừng ở hộp xác nhận rồi bấm Hủy, không xuất bản. |
| Xem trên điện thoại, xuất bản, khôi phục | ~7 | ≤ 6 | 6. Ở dưới 768 px thì 5, vì xem trước đã mặc định 390 |

## 4. Test hồi quy (fail trên code cũ, pass sau khi sửa)

| Mã | Test |
|---|---|
| B2 | `siteEditorState.test.mjs`: dirty chuẩn hóa; shop chưa có website không bị chặn; liên kết cùng trang không bị chặn. Kịch bản trình duyệt `seller:site-editor-leave-guard` trong `tests/ui-flows/seller.mjs`: sửa ô rồi bấm "Tổng quan" thì hộp hiện; "Ở lại" giữ thay đổi; trả về như cũ thì bấm không bị hỏi. Không lưu gì. Chạy `node tests/ui-flows/run.mjs --port 43311 --area seller --only site-editor-leave-guard`: PASS. |
| B3 | `siteEditorState.test.mjs`: body PUT của bản chụp, và kiểm rằng trình sửa chụp bản nháp trước khi áp mẫu |
| B4 | `previewData.test.mjs`: không còn dữ liệu mẫu |
| B5 | `siteError.test.mjs` |
| B6 | `navEditorUtils.test.mjs` |
| U4 | `sectionEditorFields.test.mjs` |
| U5 và U5-T1 | `editorHistory.test.mjs`: 14 test, gồm 4 ca `undoIfTag` |
| U6, U7 | `sectionListOps.test.mjs` |
| Xóa khối | `sectionListOps.test.mjs`: `adjacentSectionIdAfterDelete` ở 5 ca (giữa, cuối, đầu, còn một khối, id không có) |
| U9 | `navEditorUtils.test.mjs`: giữ menu mặc định khi thêm trang, không thêm trùng, tránh trùng id, cắt tên dài, không tìm thấy, menu đầy; lỗi tên trống chỉ hiện sau khi rời ô |
| Câu chữ | `templateValidator.test.mjs`: mã lỗi giữ nguyên, câu không còn chữ kỹ thuật bị cấm |
| W1 | `siteNav.test.mjs`: lọc liên kết; `loadShopHasFlashSale` ở 3 ca (không có đợt; chỉ shop khác có đợt; gateway lỗi thì vẫn hiện mục) |
| W2 | `lib/server/collectionsShopDiscount.test.mjs`: khối danh mục và trang danh mục áp giảm giá; gateway giảm giá lỗi thì giữ giá gốc |
| v-31 | `services/user/internal/service/sites_v31_dns_test.go` và các test cập nhật trong `cloudflare`, `site`. Chạy `go test -race`, xanh. |
| W3 | Không có unit test (CSS). Đã kiểm trên trình duyệt ở 390, 768 và 1440 px. |
| G2 | `previewSectionSelect.test.mjs`: 6 test cho chọn khối chữ trang chủ từ xem trước trang Thông tin, ưu tiên `id` khối trang Thông tin khi trùng, trang chủ, trang phụ khác, bỏ qua `id` rỗng và nối mã ở `SitePreviewContent` / `SellerSiteEditorClient`. |
| Lỗi ".." | `siteEditorState.test.mjs`: 1 test kiểm `SellerSiteEditorClient` dùng `endsWithSentencePunctuation` cho `suspended_reason` và không nối cứng dấu chấm. |

## 5. Rà bảo mật (tay)

- **Web:**
  - không có `dangerouslySetInnerHTML`, `innerHTML`, `eval` hay `postMessage`;
  - không dùng localStorage hay sessionStorage;
  - `shopId` của xem trước lấy từ phiên đã xác minh (`requireSellerPage`);
  - bộ chặn rời trang chỉ `router.push` tới link cùng origin;
  - id khối đưa vào CSS được escape bằng `CSS.escape`;
  - mã chọn khối chỉ chạy trong iframe xem trước.
- **W1, W2:** chỉ gọi API công khai (`/api/v1/flash-sales`, `/api/v1/shop-discounts/active`) với `auth: "none"`. `shop_id` lấy từ host của website, không từ tham số client. Gọi lỗi thì vẫn hiện mục menu (W1) hoặc giữ giá gốc (W2), không lộ lỗi.
- **v-31:**
  - Mỗi host chỉ được xử lý một lần một shop: khóa theo thứ tự shop → site → host, giữ trong transaction.
  - Không nhận và không xóa bản ghi DNS không do mình tạo.
  - Lỗi Cloudflare ghi log qua `SanitizeError`, trả `Unavailable` hoặc `AlreadyExists` mà không lộ chi tiết.
- **Môi trường đã kiểm v-31:**
  - unit test dùng Cloudflare giả (`httptest`) và giả lập khóa trong bộ nhớ;
  - stack audit chạy `CF_MODE=mock`;
  - **chưa tạo hay xóa bản ghi DNS thật nào.**

## 6. Kiểm kiến trúc

- Không đổi proto, REST hay migration. Không có service nào đọc DB của service khác.
- BFF giữ nguyên kiểm phiên và CSRF.
- Không thêm phụ thuộc mới. Kéo thả dùng HTML5 gốc, thông báo dùng `sonner` có sẵn.
- **Giữ hợp đồng UI:**
  - không thêm màu hex, không thêm `text-[..]` hay `rounded-[..]`;
  - W3 dùng `aspect-[4/3]`, cùng kiểu `aspect-[16/10]` đã có trong `SiteRenderer`.
- **Ranh giới server/client:** `DEFAULT_NAV_ITEMS` đặt ở `siteNav.ts`, không đặt trong file `"use client"`, để `SiteShell` (chạy ở server) gọi được `.filter()`.
- **Phối hợp file:**
  - `app/(site)/s/[host]/layout.tsx`: phiên 4 xác nhận nhánh P2 của họ không sửa file này. Họ chỉ sửa `template.tsx`, phiên 1 không đụng `template.tsx`.
  - Phiên 1 không sửa `sites.ts`, `sitePages.ts` hay `siteContext.server.ts` (phiên 6), cũng không sửa `catalog-map.ts` (phiên 4).

## 7. Chưa đạt hoặc còn giới hạn

1. **Gate:** đã đạt qua tàu r2-t1 và lên prod ngày 13/12 (mục 1).
2. **U9** đã làm, 5 lần bấm. Lối tắt từ trang nội dung đi qua trình sửa website (mục chưa lưu), không ghi thẳng vào bản nháp, để không ghi đè bản nháp đang sửa dở. Vì vậy vẫn cần bấm Xuất bản website, chưa đạt "0 bấm thêm" như `de-xuat.md` mục 3.4 mơ ước. Đã kiểm trọn trên bản tàu `f1b7e1f8` (mục 8). Trình sửa menu vẫn liệt kê mục mặc định "Flash Sale"; website ẩn mục này khi shop không có khung Flash Sale (W1), nhưng trình sửa chưa ghi chú điều đó.
3. **Nút Back của trình duyệt** không bị B2 chặn. Mới chặn được tải lại, đóng tab, và bấm liên kết trong trang. Phiên điều phối chấp nhận đây là giới hạn đã biết (13/12).
4. **B6:** xóa hết các mục menu thì website quay về menu mặc định. Đây là quy ước có sẵn: menu rỗng nghĩa là dùng mặc định.
5. **U2, trang Thông tin:** các thẻ `<article>` ở `SitePreviewContent.tsx:235-248` là khối chữ của **trang chủ** hiện lại trên trang Thông tin, không phải khối của trang Thông tin. Thêm `id` sẽ trùng với khối trang chủ, và phải đổi cả logic chọn khối giữa hai trang. Theo quyết định của phiên điều phối, việc này để P2. Khối riêng của trang Thông tin vẫn chọn được, vì `SiteRenderer` đã gắn `id`.
6. **Xóa khối:** đã sửa. Vùng chọn sang khối kề bên (mục 2).
7. **Kéo thả:** thả dựa vào trạng thái do sự kiện `dragover` đặt. Kéo bằng chuột thật thì chạy đúng. `dragTo` của Playwright chỉ phát một `dragover` nên không thả được.
8. **Ở 390 px:** hàng tab của trình sửa xuống 2 dòng. Huy hiệu "Người bán" ở đầu trang Kênh Người Bán chạm biểu tượng tìm kiếm; file đó thuộc phần shell chung, không thuộc phiên 1. Phiên điều phối đã chuyển việc này cho phiên 3.
9. **W1:** nếu mọi sản phẩm trong đợt đều đã ẩn hoặc xóa, menu vẫn hiện trong khi trang báo rỗng. Có ghi chú `ponytail:` trong `siteFlashNav.server.ts`.
10. **v-31:**
    - Lời gọi Cloudflare nằm trong transaction, giữ khóa dòng tối đa 15 giây.
    - **Trước khi bật `CF_MODE=live` trên prod, phải kiểm danh sách bản ghi DNS của zone.** Bản ghi đã có sẵn mà không phải CNAME trỏ về origin sẽ bị coi là xung đột (`SUBDOMAIN_TAKEN`).
11. **Quyết định của phiên điều phối (13/12), không phải chủ dự án trực tiếp:**
    - Đã làm trong vòng này (brief `g-u9-va-sua-nho.md`): U9, vùng chọn sau khi xóa, câu chữ trình kiểm cấu hình. `id` cho trang Thông tin để P2 (mục 5).
    - Câu còn dùng "bạn" hoặc "Bạn có chắc…" trong trình sửa website: phiên 5 chốt câu thay thế, đã sửa ở tàu 2. Gồm tên miền riêng, trang nội dung, menu, khôi phục phiên bản, đổi mẫu, ảnh ngoài thư viện, và tên dự phòng "Tên cửa hàng".
    - U19 (công tắc trợ lý AI): chờ công tắc của phiên 2 vào main.
    - B3 bản đầy đủ và U3 (bố cục 3 cột): không làm trong vòng này. Đã ghi vào `de-xuat.md` mục 7, "Việc sau khi phát hành".

## 8. Đi trình duyệt trên bản tàu r2-t1

Ngày 13/12, sau khi gate tàu xanh. Thử trên stack audit (`:43000`, chạy `f1b7e1f8`), shop `da-nang`, vì phiên 4 đang dùng `bach-dang`. Kết quả: **đạt**.

| Bước | Kết quả |
|---|---|
| Trước khi thử | Đầu trang 1440 px có 3 mục: Sản phẩm, Mã giảm giá, Giới thiệu. Flash Sale bị ẩn (W1). Menu điện thoại 390 px có thêm "Chính sách". |
| Tạo trang "Thử menu U9" rồi xuất bản trang | Tạo: 201. Xuất bản: 200. Nút "Thêm vào menu đầu trang" có hiện. |
| Bấm "Thêm vào menu đầu trang" | Trình sửa mở tab Điều hướng, có thông báo "Đã thêm … Chọn Xuất bản để cập nhật website". URL đã bỏ `add_page`. Menu = 4 mục mặc định cộng mục mới. |
| Xuất bản website (v4) | 200. Khoảng 10 giây sau, đầu trang 1440 px và menu điện thoại 390 px đều có "Thử menu U9", trỏ `/pages/thu-menu-u9`, mở đúng trang. Không tràn ngang ở 390 px. **U9 và B1 đạt.** |
| Khôi phục v1 | 200. Khoảng 10 giây sau, website về đúng như lúc trước khi thử, ở cả hai khổ. |
| Xóa trang thử | 200. Sau khoảng 1,6 giây, `/pages/thu-menu-u9` trả 404 "Trang này không tồn tại". **Phần xóa trang của B1 đạt.** |
| Console và mạng | 0 lỗi ngoài ý muốn, 0 response 5xx. Ba lỗi được ghi đều có lý do: hai lần 401 ở `/api/auth/login` do thử nhầm email người bán, một lần 404 có chủ ý sau khi xóa trang. |

- **Ảnh:** `.runs/trinh-sua-website/shots/t1-*.png` ở cây chính.
- **Phát hiện:** khi menu đầu trang đã tùy chỉnh, menu điện thoại mất mục "Chính sách". Đã sửa ở tàu 2: hàm `withPoliciesLink` trong `siteNav.ts` thêm lại mục này nếu menu tùy chỉnh chưa có liên kết `/policies`. Có test trong `siteNav.test.mjs`.

## 9. Đi trình duyệt trên bản tàu r2-t2

Ngày 13/12, trên stack audit (`:43000`, chạy `3ec51fce`), shop `da-nang`. Kết quả: **đạt**.

| Bước | Kết quả |
|---|---|
| Trước khi thử | Menu điện thoại 390 px có Sản phẩm, Mã giảm giá, Giới thiệu, Chính sách, Đăng nhập, Tạo tài khoản, Tra cứu đơn hàng. |
| Tab Điều hướng, 1440 px | Câu ghi chú menu mặc định là câu mới, không còn "bạn". Hộp "Dùng lại menu mặc định?" dùng câu mới; đã chọn Hủy. Thêm mục "Thử menu tàu 2" (`/products`) không hiện lỗi. |
| Xuất bản (v5) | 200. Khoảng 12 giây sau, đầu trang 1440 px có Sản phẩm, Mã giảm giá, Giới thiệu, Thử menu tàu 2; Flash Sale vẫn ẩn. Menu điện thoại 390 px có các mục đó cộng **Chính sách**, rồi các mục tài khoản; không tràn ngang (`scrollWidth` 390). Chọn "Chính sách" mở `/policies`. **H2 đạt.** |
| Câu chữ, 1440 px | Không còn chữ "bạn" ở cả 6 tab của trình sửa. Hộp đổi mẫu: "Áp dụng mẫu Thời trang tối giản?", hai nút Hủy và "Áp dụng mẫu này"; đã chọn Hủy. Hộp khôi phục: "Khôi phục về phiên bản v1?", hai nút Hủy và "Khôi phục". |
| Khôi phục v1 | 200. Website trở về như lúc trước khi thử, ở 1440 px (3 mục) và 390 px (có Chính sách, không tràn ngang). DB: bản đang chạy là v1, bản nháp không còn mục thử, chỉ v5 (lưu trữ) còn mục đó. |
| Console và mạng | 0 lỗi của sản phẩm, 0 response 5xx. Hai lần 404 là do gõ nhầm host `da-nang.shop.localhost`. |

- **Ảnh:** `.runs/trinh-sua-website/shots/t2-*.png` ở cây chính.
- **Ghi chú:** `t2-rollback-dialog-1440.png` chụp lúc hộp còn đang hiện dần nên chữ mờ; tiêu đề và nút của hộp đó đã đọc lại từ DOM.

## 10. Tàu r2-t4: G2 và lỗi ".."

Đi trình duyệt G2 bằng build riêng chạy ở cổng 43311, trỏ vào gateway audit (stack chạy `784df0c4`), shop `da-nang`. Kết quả: **đạt**.

| Bước | Kết quả |
|---|---|
| Kiểm web trên `b9796b7f` | `lint`, `format`, `tsc`, `check:data` đều 0; unit 1505/1505; `w2a` 14/14; build 0. |
| 1440 px, xem trước trang Thông tin | `article#dn-text` có `id`; iframe có 3 `id`, không trùng. Bấm vào khối thì danh sách khối chuyển sang "Trang chủ" và chọn đúng "Giặt mềm enzyme…"; bản xem trước vẫn ở "Thông tin"; viền chọn liền 2 px. |
| Trang chủ, 1440 px và 390 px | Bấm vào khối (`dn-featured` ở 390 px) thì chọn đúng, có viền 2 px. |
| 390 px, trang Thông tin | Danh sách khối từ "Thông tin" chuyển sang "Trang chủ" và chọn đúng khối; bản xem trước vẫn ở "Thông tin"; có viền 2 px; không tràn ngang (`scrollWidth` 390). |
| Trạng thái, console và mạng | Không có thay đổi chưa lưu. Console 0 lỗi; mạng 0 response 4xx/5xx. |
| Lỗi ".." | Không thử trên trình duyệt, vì phải tạm khóa site, tức là đổi dữ liệu. Có test trong `siteEditorState.test.mjs`, fail trên code cũ và pass sau khi sửa. |

- **Phạm vi:** nhánh `feat/r2-trinh-sua-website-t3` = `b9796b7f`, đã vào `release/r2-t4` bằng commit `a9ef3b3f`. Phiên điều phối review đạt.
- **Ảnh:** `.runs/trinh-sua-website/shots/t4-g2-info-select-1440.png`, `t4-g2-info-select-390.png` ở cây chính.
- **Phát hiện:** bản xem trước vẫn hiện "Flash Sale", còn website thật đã ẩn mục này (W1). Sửa ở tàu 5 (brief `k-xem-truoc-flash.md`).

## 11. Dữ liệu đã đổi trên stack audit

- **Shop `da-nang`:** đã xuất bản v3 có thêm mục "Hàng mới", rồi khôi phục về v1. Website hiện đúng như trước khi thử. Danh sách phiên bản giờ có thêm v3.
- **Bản nháp của `da-nang`:** áp mẫu "Lưới dày hiệu suất" rồi hoàn tác, bản nháp về lại như cũ.
- **Shop `bach-dang`** (tài khoản người bán thử `seller@nexusmart.local`): thử U9 và xóa khối, rồi bấm Hủy ở hộp xuất bản và "Bỏ thay đổi". Không xuất bản, danh sách phiên bản vẫn chỉ có v1.
- **Shop `da-nang`, lượt thử trên bản tàu (mục 8):** tạo trang thử, xuất bản v4, khôi phục v1, rồi xóa trang thử. Danh sách phiên bản có thêm v4 (lưu trữ). Website đang chạy v1 và không còn trang nội dung.
- **Shop `da-nang`, lượt thử trên bản tàu r2-t2 (mục 9):** có thêm v5 (lưu trữ), bản đang chạy là v1.
- **Shop `da-nang`, lượt thử G2 trên tàu r2-t4 (mục 10):** không lưu và không xuất bản; `da-nang` vẫn chạy v1.
- Các lần thử khác đều bấm "Bỏ thay đổi", không lưu gì.
