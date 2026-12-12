# Swarm B: khung, Tổng quan, menu, ⌘K, Tin nhắn, Đánh giá

Đọc `contract.md` cùng thư mục trước. Căn cứ: `docs/research/kenh-nguoi-ban/de-xuat.md` (L1, L5, L8, C1, C6, C10, P2b, mục 5 "Đề xuất menu").

`AppShell.tsx` dùng chung với admin. Mọi thay đổi ở đây phải là prop tuỳ chọn, và admin phải giữ nguyên (`contract.md` §2).

## 1. L1: số liệu Tổng quan lấy từ `status_counts`

Hiện tại `app/(seller)/seller/page.tsx:110` gọi `loadSellerOrders(100)`, rồi `SellerOverviewClient.tsx:287-288` đếm CONFIRMED và PREPARING trong 100 đơn đó. Kết quả: Bạch Đằng hiện 19 trong khi thực tế có 76. Badge ở menu thì đúng, vì dùng `status_counts` qua `resolveSellerPendingOrdersCount` (`web/src/lib/a8-types.ts:721`).

- Gọi loader với `includeStatusCounts = true`. Xem chữ ký `loadSellerOrders` trong `features/seller/sellerServer.ts`; file này thuộc swarm D, **không sửa**. Nếu cần sửa thì ghi vào báo cáo.
- Truyền `status_counts` xuống client. Mọi số "Đơn mới cần xử lý", "Đang chuẩn bị" và nút liên quan đều lấy từ nguồn này. Danh sách "6 đơn mới" vẫn lấy từ 100 đơn.
- Nút trên Tổng quan: "Xem {n} đơn cần xử lý", là liên kết tới `/seller/orders?status=CONFIRMED`. Không phải nút thao tác, và không dùng nhãn "Chuẩn bị hàng" (L2).
- Tách hàm đếm thành hàm thuần, kèm unit test. Phải có ca: `status_counts` lớn hơn số đơn trong mảng.

## 2. C1: "Hôm nay cần làm gì?" lên đầu

Thứ tự hiện tại: `SetupGuide` (`SellerOverviewClient.tsx:535`), rồi `SellerSiteStatus` (`:542`), rồi "Hôm nay cần làm gì?" (`:585`). Ở 390 px, khối việc cần làm nằm ngoài màn hình đầu.

- Thứ tự mới:
  1. `PageHeader`
  2. "Hôm nay cần làm gì?"
  3. `SetupGuide`, chỉ khi chưa xong. Nếu đã xong ít nhất một bước thì hiện thu gọn (component đã có trạng thái thu gọn, lưu vào `localStorage`).
  4. `SellerSiteStatus`
  5. các phần còn lại.
- Mỗi số đếm trong khối việc cần làm là một liên kết tới danh sách đã lọc, theo `contract.md` §3:
  - đơn mới → `/seller/orders?status=CONFIRMED`
  - đang chuẩn bị → `?status=PREPARING`
  - trả hàng/hoàn tiền → `/seller/returns`
  - sắp hết hàng → `/seller/products?filter=low_stock`
  - tin nhắn chưa đọc → `/seller/chat`
- Tiêu chí: ở 390×844, tiêu đề và ít nhất 2 số đếm của khối việc cần làm nằm trong 844 px đầu.

## 3. L5: header ở 390 px

Ở `components/app/AppShell.tsx:190-235`, dưới `sm`, icon tìm kiếm đè lên huy hiệu `areaLabel` ("Người bán" / "Quản trị").
- Sửa sao cho hai phần không giao nhau. Ví dụ: ẩn huy hiệu dưới `sm`, hoặc giữ huy hiệu nhưng chừa chỗ cho nút tìm.
- Áp dụng cho cả seller và admin, vì đây là lỗi chung.
- Ảnh ở 1440 px không đổi.

## 4. L8: badge Tin nhắn đếm số hội thoại

Hiện badge ở menu là số **tin** chưa đọc (`sellerShellData.ts:97`, `unread_chat_count`). Bộ lọc "Chưa đọc (n)" trong `/seller/chat` (`SellerChatClient.tsx:1584`) lại đếm số **hội thoại**.
- Thống nhất cả hai về số hội thoại chưa đọc, áp dụng cho menu, `SellerMobileNav` và Tổng quan.
- Tìm nguồn số liệu: BFF đang trả gì, và API chat có trả số hội thoại chưa đọc không.
- Nếu backend không có số này: ghi vào báo cáo (việc đó chuyển phiên 6), và **không** tự đếm bằng cách tải toàn bộ hội thoại.

## 5. Menu mới (chủ dự án đã duyệt Q1)

Sửa trong `features/seller/shell/sellerNav.ts`. Giữ nguyên mọi URL. **Không đụng** mục "Báo cáo AI": giữ nguyên chỗ, nhãn, href, cả ở menu lẫn bảng tìm nhanh, vì phiên 2 đang đổi mục này.

- **Vận hành:**
  - Tổng quan
  - Đơn hàng (mục con: "Trả hàng/Hoàn tiền" `/seller/returns`). Badge trả hàng hiện ở mục con. Khi mục cha đang đóng thì cộng vào badge của mục cha, hoặc hiện ở mục cha theo cách `AppShell` đang làm với mục con.
  - Sản phẩm (mục con: Thêm sản phẩm, Bộ sưu tập)
  - Khuyến mãi
  - Tài chính (chuyển từ nhóm Cửa hàng lên đây)
- **Khách hàng:**
  - "Khách hàng" (đổi tên từ "Danh sách khách hàng")
  - Tin nhắn
  - "Đánh giá" (đổi tên từ "Thông báo & đánh giá"; href `/seller/engagement?tab=reviews`; mục menu vẫn sáng với mọi `?tab`)
- **Cửa hàng:**
  - Thiết kế website (giữ các mục con)
  - Xem website
  - Báo cáo AI (giữ nguyên, phiên 2 sửa)
  - "Cài đặt" (đổi tên từ "Hồ sơ cửa hàng"; href `/seller/profile`)

Áp dụng chung:
- Bảng tìm nhanh (`buildSellerCommandItems`) đổi nhãn theo, và giữ từ khoá cũ để ai gõ tên cũ vẫn tìm ra.
- `SellerMobileNav` (mục "Thêm") lấy theo `navGroups`, nên tự đổi theo. Kiểm lại ở 390 px.
- `sellerNav.ts:60` và `:264` "SEO trang chủ": chữ tiếng Anh trên nhãn. Đổi thành "Tối ưu tìm kiếm trang chủ" và ghi vào báo cáo để phiên 5 chốt.

## 6. C6: ⌘K tìm được mã đơn và sản phẩm

Hiện ⌘K chỉ lọc tên mục menu (`AppShell.tsx:430-456`).
- Thêm prop tuỳ chọn vào `AppShell`, ví dụ `searchActions?: (query: string) => AppCommandItem[]`. Khi người dùng đã gõ ≥ 2 ký tự, các mục này hiện ở cuối danh sách, trong nhóm "Tìm trong dữ liệu".
- Seller truyền 2 mục:
  - "Tìm đơn hàng “{query}”" → `/seller/orders?q={query}`
  - "Tìm sản phẩm “{query}”" → `/seller/products?q={query}`
  - Dùng `encodeURIComponent`.
- Các mục này phải luôn hiện. `cmdk` lọc theo `value`, nên đặt `value` hoặc `keywords` sao cho không bị lọc mất. Gõ mã đơn rồi Enter thì đi tới trang Đơn hàng.
- Admin không truyền prop, nên không đổi gì.
- Unit test hàm dựng mục, gồm ca chuỗi có ký tự đặc biệt.

## 7. C10: Đánh giá và thông báo

Trang `app/(seller)/seller/engagement/SellerInteractionClient.tsx` có 2 tab `reviews` (`:371`) và `notifications` (`:377`).
- Đọc `?tab=reviews|notifications`, mặc định `reviews`. Tiêu đề `h1` theo tab: "Đánh giá" hoặc "Thông báo".
- Thêm prop tuỳ chọn `headerActions?: React.ReactNode` vào `AppShell`, hiện ở header cạnh nút tìm, cả 1440 và 390 px.
- Seller truyền một nút chuông, là liên kết tới `/seller/engagement?tab=notifications`, `aria-label="Thông báo"`. Nếu đã có sẵn số thông báo chưa đọc thì hiện badge; không có thì không hiện, và không thêm API mới.
- Admin không truyền prop.
- Kiểm ở 390 px: chuông, nút tìm và huy hiệu không chồng nhau (cùng chỗ với L5).

## 8. P2b: nút "Tóm tắt AI" ở trang Đánh giá

Chỉ hiện nút khi sản phẩm có ít nhất 1 đánh giá, và dùng kiểu nút phụ (`variant="outline"` hoặc `secondary`), không dùng nút chính. Không sửa phần gọi API AI.

## 9. Chữ

Các dòng "Phiên 3" trong `kiem-ke-chu.md` thuộc file của B:
- `SellerOverviewClient.tsx:493` "Yêu cầu trả hàng" → "Yêu cầu trả hàng/hoàn tiền"
- `SellerInteractionClient.tsx:601` → "trả hàng/hoàn tiền"
- `SellerChatClient.tsx:1446` "TB" → "trung bình"
- `SellerChatClient.tsx:1911` "HSD:" → "Hạn sử dụng:"
- `sellerNav.ts:60,264` (xem mục 5)

Rà thêm trong các file của B: "huỷ/xoá/khoá", "Bạn có chắc", chữ tiếng Anh lộ ra UI.

## 10. Không làm

- Không thêm API tìm kiếm chung.
- Không sửa `features/chat/**` (L7 tên khách thuộc phiên 6 và 4).
- Không đổi `SellerMobileNav` ngoài phần tự đổi theo menu. Thanh tab ở đáy đã có sẵn.
