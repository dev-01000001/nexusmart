# Hiện trạng trình sửa website cửa hàng (Phiên 1, bước 1)

Ngày đi luồng: 12/12/2026. Người đi: Claude Code (manager), Playwright Chrome, khổ 1440 và 390 px.

- Stack audit `http://nexusmart.localhost:43000` chạy bản chụp `g-r4`, tức commit `7d005f2c`. Web dựng lại lúc 08:13Z.
- So với `main` `2670ec54`, các file của khu này không đổi: `git diff --stat 7d005f2c 2670ec54` trên `web/src/{app/(seller)/seller/site,features/seller/site,lib/site,app/api/seller/site}`, `services/user` và `proto/nexusmart/user` rỗng.
- Tài khoản:
  - `danang@shop-mau.nexusmart.invalid` (Đà Nẵng, mẫu `minimal-fashion`) để thử ghi;
  - người bán Bạch Đằng (`--login seller` của `ui-shots.mjs`) để chụp;
  - người bán cửa hàng catalog (đã có website v8) để xem lần mở đầu.
- Ảnh: `.runs/trinh-sua-website/shots/` (`.runs/` bị gitignore, ảnh nằm ở repo chính `/Users/Apple/Document/nexusmart`). Bộ quét 390/1440 ở `shots/sweep/`: 22 ảnh, `report.txt`.

## 1. Bản đồ màn hình

Trình sửa nằm ở `/seller/site` với 7 tab. Mặc định mở tab **Mẫu**, kể cả khi cửa hàng đã có website đang chạy (`web/src/app/(seller)/seller/site/page.tsx:29` `resolveTabQuery`).

| Route / tab | Việc của người bán | Ảnh |
|---|---|---|
| `/seller/site` (tab Mẫu) | Chọn 1 trong 8 mẫu. Thẻ mẫu là ảnh chụp sản phẩm, không phải hình bố cục. Mẫu đang dùng có nút "Áp dụng lại mẫu gốc" | `01-templates-1440`, `21-templates-390`, `25-template-preview-dialog-1440` |
| `?tab=customize` (Tùy chỉnh) | Một cột accordion dài gồm Thương hiệu, Màu & font, Mật độ, Bố cục 4 trang phụ, Ảnh bìa mặc định, **Khối & thành phần (5 trang)** ở cuối. Khi mở hết, trang cao khoảng 5.287 px. Khung xem trước dính bên phải ở 1440 | `02`, `03`, `04`, `05`, `24`, `26` |
| `?tab=navigation` (Điều hướng) | Menu đầu trang tối đa 8 mục, chỉ 1 cấp. Chân trang tối đa 3 cột. Loại liên kết: Trang có sẵn, Trang nội dung, Bộ sưu tập, Sản phẩm, Liên kết ngoài | `11`, `15`, `16` |
| `?tab=seo` | Meta title, mô tả, OG Image, kèm xem trước kết quả Google và thẻ mạng xã hội | `12` |
| `?tab=code` (Mã JSON) | Sửa JSON Template v2 thô, có "Đặt lại mẫu gốc", hiện 5.205/131.072 B | `13` |
| `?tab=domains` (Tên miền) | Trùng với trang `/seller/site/domains` | `14`, `20` |
| `?tab=versions` (Phiên bản) | Danh sách phiên bản đã xuất bản, nút "Khôi phục" ở mọi dòng, kể cả phiên bản đang hiển thị | `09`, `10`, `sweep/seller_site_tab_versions-390` |
| `/seller/site/preview` | "Xem trước bản nháp" dạng iframe, tab theo trang (Trang chủ, Danh sách, Chi tiết, Giỏ hàng, Thông tin) và 3 khổ 390/768/1440. Mặc định 1440, kể cả trên điện thoại | `06`, `sweep/seller_site_preview-390` |
| `/seller/site/pages`, `/new`, `/[id]` | Trang nội dung: 2 trang hệ thống (Giới thiệu, Chính sách) và tối đa 30 trang riêng, 5 loại khối, tối đa 40 khối, 64 KB | `17`, `18`, `19` |
| `/seller/site/domains` | 1 tên miền riêng cho mỗi cửa hàng, bảng DNS (CNAME → `shops.nexusmart.localhost`, 2 bản ghi TXT), trạng thái xác minh | `20` |

Thanh bên Kênh Người Bán lặp lại các tab này thành 7 mục: Thiết kế website, Trang nội dung, Menu điều hướng, SEO trang chủ, Tên miền riêng, Xem trước, Xem website. Hai đường vào cùng một màn làm người bán khó biết mình đang ở đâu.

## 2. Đi từng luồng

### 2.1 Sửa → lưu nháp → xem trước → xuất bản → website hiển thị → khôi phục

Tài khoản Đà Nẵng, 1440 px.

1. Mở `/seller/site` thì vào tab Mẫu. Bấm tab Tùy chỉnh, mở accordion "Khối & thành phần", cuộn khoảng 2.500 px tới khối `dn-hero`, sửa tiêu đề thành "Thử nghiệm R2 tiêu đề mới".
2. Bấm "Lưu nháp": huy hiệu chuyển "Bản nháp chưa lưu" → "Đã đồng bộ". Website đang hiển thị vẫn bản cũ, đúng (`07-live-before-publish-1440`).
3. Bấm "Xem trước": trang `/seller/site/preview` hiện tiêu đề mới. Bộ dựng là `SiteRenderer` dùng chung với website thật, đạt ràng buộc.
4. Bấm "Xuất bản", ghi chú, xác nhận (`08-publish-dialog-1440`). Thông báo "Đã xuất bản phiên bản v2". Bảng phiên bản có v2.
5. **Website `da-nang.nexusmart.localhost:43000` vẫn hiện tiêu đề cũ** sau hơn 140 giây và các lần tải lại sau đó. Gateway trả v2 ngay. Xem lỗi **B1**.
6. Bấm "Khôi phục" ở v1 và xác nhận (`10-rollback-dialog-1440`): bản nháp về v1, phiên bản đang hiển thị trỏ về v1, không tạo phiên bản mới.

Số lần bấm từ lúc mở trình sửa đến khi xuất bản xong một thay đổi chữ ở banner trang chủ: khoảng 7, cộng một lần cuộn dài.

### 2.2 Đổi mẫu mà vẫn giữ nội dung

1. Tab Mẫu, chọn một mẫu khác, "Áp dụng". Hộp xác nhận chỉ nói bản nháp đổi và website đang hiển thị giữ nguyên (`web/src/features/seller/site/TemplateGalleryTab.tsx:331-335`).
2. Kết quả trong bản nháp, đã kiểm trên giao diện:
   - mọi khối bị thay bằng khối của mẫu, ví dụ hero "Lanh, tre và cotton…" thành "Tinh tế trong từng chi tiết";
   - màu nhấn thành `#1D4ED8`, font thành `plus-jakarta-sans`, ảnh bìa đổi;
   - chỉ tên thương hiệu, khẩu hiệu và logo được giữ.

   Theo code, menu và SEO cũng được giữ (`services/user/internal/site/schema_v2.go:1338-1405`), nhưng menu và SEO của Đà Nẵng đều trống nên chưa thấy tận mắt.
3. Không có hoàn tác. Cách duy nhất để lấy lại nội dung cũ là khôi phục v1. Nếu người bán đã lưu nháp sau khi đổi mẫu và chưa từng xuất bản phần sửa, phần sửa đó mất hẳn. Xem lỗi **B3**.

### 2.3 Trang nội dung và menu

- Tạo trang "Hướng dẫn bảo quản R2" mất 5 lần bấm (Trang nội dung → Tạo trang → nhập → Thêm khối → Xuất bản). URL `/pages/huong-dan-bao-quan-r2` hiện đúng ngay, vì URL mới chưa có trong cache.
- Sửa rồi xuất bản lại thì website vẫn hiện nội dung cũ sau hơn 40 giây. Xóa trang thì gateway trả `404`, nhưng web vẫn trả `200` kèm nội dung cũ. Cùng gốc với **B1**.
- Xóa khối trong trang nội dung không hỏi xác nhận. Xóa cả trang thì có hộp xác nhận.
- Menu:
  - Khi cửa hàng đang dùng menu mặc định (Sản phẩm, Flash Sale, Mã giảm giá, Giới thiệu), editor hiện danh sách trống (`SiteNavigationEditor.tsx:593`).
  - Bấm "Thêm mục menu" (`SiteNavigationEditor.tsx:542`, `:601`) thì menu chỉ còn mục mới, 4 mục mặc định biến mất khỏi website sau khi xuất bản. Muốn giữ chúng phải bấm "Khởi tạo từ mặc định" trước; nút này không giải thích gì (`15-nav-add-item-1440`).
  - Lỗi "Vui lòng chọn hoặc nhập đích đến" hiện ngay khi vừa thêm mục, trước khi người bán kịp nhập.
  - Không có lối tắt "gắn trang này lên menu" khi tạo trang nội dung; phải quay sang tab Điều hướng.
- Gắn một mục menu tới trang nội dung có sẵn: khoảng 11 lần bấm (tính "Khởi tạo từ mặc định"). Nếu phải tạo trang trước thì thêm khoảng 6.

### 2.4 Tên miền riêng

Chỉ đọc, không đổi dữ liệu.

- `curl -H 'Host: ha-noi.nexusmart.localhost:43000' /` trả `308` về `http://hanoi-knit.verified.test:43000/`. `/products?x=1` cũng giữ nguyên đường dẫn và tham số khi chuyển hướng.
- `Host: hanoi-knit.verified.test` trả `200`, tiêu đề "Dệt Kim Hà Nội · NexusMart".
- `Host: danang.pending.test` (đang chờ xác minh) trả `404`, đúng.
- Màn tên miền của Đà Nẵng hiện `danang.pending.test` "Xác minh thất bại" (quá 7 ngày) cùng bảng DNS 3 dòng, nhưng không nói người bán cần làm gì tiếp (`20-domains-page-1440`).
- Không thử thêm hay xóa tên miền, vì việc đó gọi Cloudflare custom hostname.

### 2.5 Người bán chỉ sửa được website của mình

Đã thử trực tiếp bằng tài khoản Đà Nẵng:

| Thử | Kết quả |
|---|---|
| `PUT /api/seller/site/draft` với `subdomain: "bach-dang"` | `409 SUBDOMAIN_TAKEN` |
| `GET` trang nội dung `2386df03-…` của Bạch Đằng | `404` |
| Gỡ xuất bản trang của Bạch Đằng | `404` |
| `GET /api/seller/site?shop_id=<id Bạch Đằng>` | Trả website Đà Nẵng, tham số bị bỏ qua |

Đọc code thì `resolveSiteShopID` (`services/user/internal/service/sites.go:21-59`) lấy `shop_id` từ claims đã xác minh. Người bán gửi `shop_id` khác thì bị `PermissionDenied`. Các RPC website đều chạy bằng JWT người dùng, không nằm trong `internalRPCs` (`pkg/common/auth/auth.go:81-99`). **Không thấy lỗ hổng cô lập.**

### 2.6 Phía back end

- Xuất bản, khôi phục và trang nội dung **không phát event**. `services/user` chỉ phát `user.shop_status_changed` qua `outbox_events`; `notification` đọc website bằng gRPC `GetSiteByShop`. Vì vậy không có outbox hay DLQ để kiểm cho luồng này.
- Website hiển thị bản mới chỉ nhờ cache của Next được làm mới:
  - lệnh `fetch` có `revalidate: 30` và tag `site-host:<host>` (`web/src/features/site/siteContext.server.ts:45`, `:149-150`);
  - khi xuất bản, BFF gọi `revalidateSiteCache` (`web/src/features/seller/site/siteServer.ts:123-170`) → `revalidateDomainCaches` (`web/src/lib/server/domains.ts:60-70`, gồm `revalidateTag('site-host:…')`, `revalidatePath('/s/…','layout')` và `revalidateTag('site-shop:…')`).

## 3. Lần mở đầu

- **Người bán đã có website** (Đà Nẵng, Bạch Đằng, catalog v8): luôn vào tab Mẫu, tức thư viện 8 mẫu, thay vì màn sửa website đang chạy. Việc đầu tiên họ thấy là lời mời đổi mẫu, đúng thao tác dễ làm mất nội dung nhất (B3).
- **Người bán chưa có website**: chỉ đọc code, chưa thấy tận mắt vì stack audit không có người bán nào chưa có website.
  - Trình sửa tạo cấu hình mặc định `createDefaultTemplateConfig(tên shop, mô tả)` với `dirty = true` và mở tab Mẫu.
  - Không có danh sách việc cần làm kiểu "Thêm logo → Chọn màu → Xuất bản".
- Ảnh `23-first-open-nosite-1440` thực ra là người bán catalog đã có website v8; tên file giữ nguyên để không đổi các tham chiếu cũ.

## 4. Chỗ người bán dễ kẹt hoặc hiểu sai

1. **Hai chỗ đổi banner.** "Ảnh bìa mặc định" (theme `banner_url`, `SellerSiteEditorClient.tsx:1208`) không đổi gì ở hero trang chủ; hero dùng ảnh riêng của khối hero (`26-cover-vs-hero-1440`). Người bán sửa ô nằm trên cùng mà trang chủ không đổi.
   - Đọc code thì ảnh này chỉ là **ảnh dự phòng** cho khối bộ sưu tập và khối banner chưa có ảnh riêng (`web/src/features/site/SiteRenderer.tsx:332-336`, `:527-530`) và cho trang Giới thiệu (`SiteInfoView.tsx:99-101`).
   - Tên ô không nói điều này. Không phải lỗi, nhưng rất dễ hiểu sai.
2. **Danh sách khối nằm cuối một cột accordion.** Phải mở "Khối & thành phần (5 trang)", chọn trang, rồi cuộn xuống. Cài đặt của khối hiện ngay dưới danh sách nên danh sách bị đẩy lên. Bấm vào khung xem trước không chọn được khối.
3. **Lộ chi tiết kỹ thuật:**
   - ID khối (`dn-hero`);
   - khối hero vẫn hiện "Số cột (0–5)", "Giới hạn mục (0–24)", "Biến thể & bố cục khối", "Thành phần con (0/12)", dù không áp dụng cho hero;
   - từ khó hiểu: "Mật độ", "Bố cục 4 trang phụ", "Meta title", "OG Image", "Mã JSON".
4. **Thao tác khối thiếu an toàn:**
   - chỉ có mũi tên ↑/↓, không kéo thả; đưa khối cuối lên đầu cần 6 lần bấm;
   - "Xóa" khối không hỏi xác nhận (`SellerSiteEditorClient.tsx:492`, `:1993`);
   - không có hoàn tác hay làm lại;
   - "Thêm khối" là một dropdown không có hình minh họa, và khối mới luôn thêm vào cuối trang (`:462`).
5. **Ô logo** hiện đường dẫn thô (`/banners/campaign-green-fiber.jpg`), ảnh gợi ý là ảnh chụp sản phẩm chứ không phải logo.
6. **Phiên bản:**
   - "Khôi phục" vẫn bấm được trên phiên bản đang hiển thị;
   - không xem trước được từng phiên bản;
   - ghi chú khôi phục để trống cũng được;
   - khôi phục không tạo dòng mới nên lịch sử không ghi lại lần khôi phục.
7. **Rời trang mất bản nháp không báo** (B2).
8. **Khổ 390 px:**
   - 7 tab xuống thành 3 hàng;
   - khung xem trước nằm dưới mọi cài đặt, phải cuộn khoảng 1.700 px;
   - xem trước mặc định ở khổ 1440, nên chữ quá nhỏ để đọc (`sweep/seller_site_preview-390`);
   - không tràn ngang;
   - chip "Người bán" ở đầu trang đè lên icon tìm kiếm. Đây là shell Kênh Người Bán, không thuộc phiên này.

## 5. Console và mạng

- Bộ quét `ui-shots.mjs` chạy 11 route × 2 khổ, đăng nhập người bán:
  - 22/22 route trả `200`;
  - 1 lần `/seller/site/pages` @390 hết thời gian 45 giây, chạy lại thì `200`;
  - `h1 = 1` trên mọi trang;
  - không tràn ngang (`overflow = -15`);
  - không lỗi console hay lỗi hydration (`shots/sweep/report.txt`).
- Khi đi luồng bằng tay, lỗi console duy nhất là các phản hồi `409` và `404` do chính tôi cố tình gửi lúc thử cô lập.

## 6. Số lần bấm cho 6 việc thường gặp (hiện tại, 1440 px)

Đếm từ `/seller/site` (mở vào tab Mẫu), gồm "Xuất bản" và xác nhận. **Không tính "Lưu nháp"**, vì "Xuất bản" tự lưu bản nháp chưa lưu trước khi xuất bản (`SellerSiteEditorClient.tsx:612-619`). Không đếm thao tác cuộn và chọn file.

| # | Việc | Số lần bấm | Ghi chú |
|---|---|---|---|
| 1 | Đổi logo | khoảng 5 | Kèm hộp chọn file |
| 2 | Đổi banner trang chủ | khoảng 6 | Phải mở "Khối & thành phần" và cuộn khoảng 2.500 px. Dễ sửa nhầm "Ảnh bìa mặc định" |
| 3 | Đổi màu nhấn và font | khoảng 6 | |
| 4 | Thêm 1 khối, ẩn 1 khối, đưa khối mới lên đầu | khoảng 14 | 6 lần bấm ↑ |
| 5 | Thêm mục menu tới trang nội dung | khoảng 10 | Phải bấm "Khởi tạo từ mặc định" trước, nếu không sẽ mất menu mặc định. Thêm khoảng 6 nếu phải tạo trang |
| 6 | Xem trên điện thoại, xuất bản, khôi phục | khoảng 7 | Xem trước, 390, Xuất bản, xác nhận, Phiên bản, Khôi phục, xác nhận. Website không đổi theo (B1) |

## 7. Lỗi

| Mã | Mức | Tóm tắt |
|---|---|---|
| B1 | **P0** (stack audit và demo trên Mac; thiết kế dễ vỡ) | Xuất bản, khôi phục, xuất bản lại hoặc xóa trang nội dung không tới website đang hiển thị |
| B2 | P1 (mất dữ liệu) | Rời trình sửa hoặc tải lại thì mất bản nháp chưa lưu mà không báo |
| B3 | P1 (mất dữ liệu) | Đổi mẫu thay toàn bộ khối, màu, font và ảnh bìa trong bản nháp; hộp xác nhận không cảnh báo |
| B4 | P1 | Xem trước dùng mã giảm giá mẫu và sản phẩm dự phòng, khác website thật |
| B5 | P2 | Thông báo `404` cho trang nội dung lại nói "cấu hình website hoặc phiên bản" |
| B6 | P1 | Menu mặc định đang hiển thị mà bấm "Thêm mục menu" thì 4 mục mặc định biến mất, không cảnh báo |

### B1. Website đang hiển thị không nhận bản mới

- **Tái hiện** (Đà Nẵng, 12/12 khoảng 21:22 giờ máy):
  1. Sửa tiêu đề hero, lưu nháp, xuất bản v2. Thông báo thành công.
  2. Tải lại `http://da-nang.nexusmart.localhost:43000/` nhiều lần trong hơn 140 giây.
  3. Tạo trang "Hướng dẫn bảo quản R2", xuất bản: trang hiện, vì URL mới. Sửa nội dung, xuất bản lại: vẫn nội dung cũ sau hơn 40 giây. Xóa trang: gateway `404`, web vẫn `200` kèm nội dung cũ.
- **Mong đợi:** website hiện bản mới trong vài giây sau khi xuất bản, khôi phục hoặc xóa trang. E2E web bài 04 cũng yêu cầu như vậy.
- **Thực tế:**
  - Gateway trả đúng: `curl /api/v1/sites/by-host?host=da-nang.nexusmart.localhost` trả v2, gọi từ host và từ trong container web đều vậy.
  - Mục fetch-cache tương ứng trong container web giữ nguyên mtime 14:21:25Z (`revalidate = 30`), không được ghi lại.
- **Đã xác định:**
  - Nhánh tự làm mới sau 30 giây không chạy vì đồng hồ đơn điệu của máy ảo Docker bị lệch. Máy Mac ngủ thì máy ảo dừng: uptime máy ảo 96.232 giây so với khoảng 114.528 giây đồng hồ thật kể từ lúc máy ảo khởi động, lệch tổng khoảng 5 giờ.
  - Next 15.5.29 tính tuổi cache bằng `performance.timeOrigin + performance.now()` nhưng ghi `lastModified` bằng `Date.now()` (`node_modules/next/dist/server/lib/incremental-cache/index.js:361`). Đồng hồ đơn điệu chậm hơn đồng hồ thật thì một mục mới ghi luôn bị coi là còn hạn.
  - Bằng chứng phân biệt: một mục cache khác (`/by-host/pages` của Bạch Đằng) ghi lúc 08:14Z, cũ hơn mức lệch, vẫn được làm mới khi có request (mtime chuyển 14:40:38Z). Các mục ghi lúc 14:21Z và 14:24Z thì không.
- **Chưa xác định:** vì sao `revalidateTag` gọi ngay lúc xuất bản cũng không có tác dụng.
  - Nghi vấn: `next/dist/server/lib/incremental-cache/file-system-cache.js:83` chỉ ghi thời điểm vô hiệu hóa của một tag ở lần đầu (`if (!tagsManifest.has(tag)) tagsManifest.set(tag, Date.now())`), nên từ lần xuất bản thứ hai trở đi trong cùng một tiến trình, tag không còn được làm mới.
  - Nhưng bài E2E web 04 (`tests/e2e-web/04_site_lifecycle_and_seo.test.mjs`) đi đúng kịch bản này và vẫn qua ở gate `g-r4` (97/97):
    - chờ v1 tối đa 5 giây (`:108-114`);
    - kiểm v2 **ngay** sau khi xuất bản, không chờ (`:148-151`);
    - kiểm khôi phục **ngay**, không chờ (`:160-163`);
    - cả ba bước trên cùng một host, tức cùng một tag bị vô hiệu hóa 3 lần.

    Nếu điều kiện `.has()` chặn các lần sau thì bài 04 phải hỏng ở bước v2. Nghi vấn này vì thế **không khớp với bằng chứng**.
  - Khác biệt duy nhất nhìn thấy được:
    - gate chạy xong khoảng 07:49Z trên tiến trình web cũ;
    - tiến trình web tôi thử đã chạy từ 08:13Z, đi qua giấc ngủ của Mac, đồng hồ đơn điệu chậm khoảng 5 giờ.

    - Đồng hồ lệch **giải thích được** vì sao nhánh tự làm mới sau 30 giây không chạy.
    - Đồng hồ lệch **không giải thích được** vì sao vô hiệu hóa theo tag không có tác dụng: nhánh này so `tagsManifest` với `lastModified` của mục cache, và cả hai đều lấy `Date.now()`, tức đồng hồ thật (`next/dist/server/lib/incremental-cache/tags-manifest.external.js:24-27`, `file-system-cache.js:84`, `:385`). Đồng hồ đơn điệu lệch không chạm tới phép so này.
    - Điều kiện `.has()` cũng không khớp với bài 04.

    Nguyên nhân của nhánh theo tag vì thế **vẫn chưa rõ**.
  - Bản tái hiện sống duy nhất là tiến trình `nexusmart-audit-web-1` hiện tại. `make e2e-web` hay snap-gate dựng lại web sẽ xóa nó. Muốn bắt nguyên nhân thì phải ghi lại trước lần dựng lại tiếp theo: số mục fetch-cache, `tagsManifest`, uptime so với giờ thật.
  - **Phiên 6 đã ghi lại** trước khi có ai dựng lại web, chỉ đọc, ở `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/b1-evidence/`:
    - đồng hồ máy ảo chậm khoảng 3,8 giờ, còn `Date.now()` khớp giờ thật;
    - chỉ có một tiến trình `next-server`, nên loại được khả năng nhiều worker giữ manifest riêng;
    - 92 mục fetch-cache. Mục by-host của da-nang ghi lần cuối lúc 14:21:25Z, tag `site-host:da-nang.nexusmart.localhost`;
    - `tagsManifest` chỉ nằm trong bộ nhớ, không có trên đĩa.
  - Không đọc thêm vì không được khởi động lại hay sửa container web dùng chung.
  - Bước 5 phải tái hiện trước khi sửa, theo `superpowers:systematic-debugging`: chạy lại chuỗi của bài 04 trên một tiến trình web đã chạy lâu, có lệch đồng hồ.
- **Phạm vi:**
  - Chắc chắn xảy ra trên stack audit chạy trên Mac (Docker Desktop, máy ngủ), tức đúng môi trường dùng để demo.
  - **Chưa kiểm prod** (Linux chạy liên tục, đồng hồ không lệch kiểu này). Không được đụng prod nên không khẳng định prod bị lỗi.
  - Dù vậy, việc xuất bản có hiện ra hay không đang dựa vào một lời gọi `revalidateTag`, không có lớp bảo vệ thứ hai. Đây là điểm thiết kế dễ vỡ.
- **File nghi ngờ:**
  - `web/src/features/site/siteContext.server.ts:45`, `:149-150` (`revalidate: 30`, tag theo host). Thuộc phiên 4.
  - `web/src/lib/server/domains.ts:60-70`. Phần dùng chung.
  - `web/src/features/seller/site/siteServer.ts:123-170` (`revalidateSiteCache`). Thuộc phiên 1.
- **Hướng sửa** (đưa vào `de-xuat.md`, mục phần dùng chung):
  - website lấy cấu hình đã xuất bản không qua cache dữ liệu của Next, hoặc khóa cache theo `published_version_id`;
  - kèm một bài kiểm thử tái hiện trên cùng một host: xuất bản 2 lần liên tiếp rồi xóa một trang, mỗi bước phải hiện ra trong vài giây.

### B2. Mất bản nháp chưa lưu khi rời trang

- **Tái hiện:**
  1. Tab Tùy chỉnh, đổi màu nhấn. Huy hiệu chuyển "Bản nháp chưa lưu" (`SellerSiteEditorClient.tsx:784`).
  2. Bấm một mục ở thanh bên (ví dụ Sản phẩm), hoặc tải lại trang.
- **Mong đợi:** hỏi "Bạn có thay đổi chưa lưu…" trước khi rời.
- **Thực tế:** rời trang ngay, mất thay đổi. Đã thử 2 lần. Cả `SellerSiteEditorClient.tsx` lẫn thư mục `features/seller/site/` không có `beforeunload` hay chặn điều hướng (`grep` rỗng).
- **File:** `web/src/features/seller/site/SellerSiteEditorClient.tsx` (state `dirty`).

### B3. Đổi mẫu xóa nội dung, không cảnh báo

- **Tái hiện:** Đà Nẵng, tab Mẫu, áp dụng một mẫu khác.
- **Mong đợi:** đặc tả phiên yêu cầu "đổi mẫu mà vẫn giữ nội dung". Tối thiểu, hộp xác nhận phải nói rõ phần nào bị thay, và phải có cách hoàn tác.
- **Thực tế:**
  - Bản nháp mất mọi khối và chữ đã sửa; màu nhấn, font và ảnh bìa theo mẫu mới. Chỉ giữ tên thương hiệu, khẩu hiệu, logo, và theo code thì cả menu và SEO.
  - Hộp xác nhận chỉ nói website đang hiển thị giữ nguyên.
  - Muốn lấy lại phải khôi phục phiên bản đã xuất bản. Phần sửa chưa từng xuất bản thì mất hẳn.
- **File:**
  - `services/user/internal/site/schema_v2.go:1338` (`ApplyTemplateToConfigForShop`, chỉ giữ brand, tagline, logo, navigation, seo);
  - `services/user/internal/service/site_templates.go:172`;
  - `web/src/features/seller/site/TemplateGalleryTab.tsx:331-335`.

### B4. Xem trước dùng dữ liệu mẫu

- **Tái hiện:** xem trước Trang chủ của Bạch Đằng.
- **Thực tế:**
  - Khối mã giảm giá hiện mã mẫu đổi tên (lấy `VOUCHERS` trong `src/data/vouchers`, lọc `scope === "shop"`) thay vì mã giảm giá thật của cửa hàng (`web/src/features/seller/site/previewData.ts:199`).
  - Cửa hàng chưa có sản phẩm thì hiện 8 sản phẩm mẫu (`previewData.ts:193`).
- **Mong đợi:** bộ dựng đã dùng chung, đạt. Dữ liệu phải là dữ liệu thật của cửa hàng; chỗ chưa có dữ liệu thì ghi rõ "chưa có mã giảm giá" thay vì hiện mã không tồn tại.
- **File:** `web/src/features/seller/site/previewData.ts:150-215`.

### B5. Thông báo lỗi sai ngữ cảnh

- **Tái hiện:** gỡ xuất bản trang nội dung không thuộc cửa hàng mình, hoặc trang đã bị xóa.
- **Thực tế:** "Không tìm thấy cấu hình website hoặc phiên bản yêu cầu." (`web/src/features/seller/site/siteError.ts:253`).
- **Mong đợi:** "Không tìm thấy trang nội dung này."

### B6. Thêm mục menu làm mất menu mặc định

- **Tái hiện:** Đà Nẵng (`navigation` đang trống, website hiện menu mặc định Sản phẩm, Flash Sale, Mã giảm giá, Giới thiệu). Vào tab Điều hướng, bấm "Thêm mục menu".
- **Thực tế:**
  - Danh sách trong editor đang trống (`SiteNavigationEditor.tsx:593`). Bấm thêm (`:542`, `:601`) tạo menu chỉ gồm một mục mới.
  - Khung xem trước của tab hiện đầu trang chỉ còn mục đó (`15-nav-add-item-1440`). Tôi không xuất bản.
  - Muốn giữ 4 mục mặc định phải bấm "Khởi tạo từ mặc định" trước; nút này không có lời giải thích.
- **Mong đợi:** editor hiện sẵn 4 mục mặc định như những mục sửa được; thêm mục mới thì nối vào sau.
- **File:** `web/src/features/seller/site/SiteNavigationEditor.tsx:542-613`.

## 8. Dữ liệu còn lại trên stack audit

- Đà Nẵng đã khôi phục về v1: phiên bản đang hiển thị là v1, bản nháp là nội dung v1, mẫu `minimal-fashion`.
- Còn lại:
  - lịch sử phiên bản của Đà Nẵng thêm một dòng v2 "R2 thử luồng xuất bản";
  - trang "Hướng dẫn bảo quản R2" đã xóa (gateway `404`) nhưng có thể vẫn được web phục vụ từ cache cho tới khi cache được làm mới.
- Thay đổi màu và ảnh bìa chưa lưu đã bị bỏ khi tải lại.
- Không chạy `make seed`, snap-gate hay khởi động lại container nào, nên không giữ khóa `~/.nexusmart-audit.lock`.
