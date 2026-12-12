# T14 — L-14b: dữ liệu cửa hàng không được đứng yên hàng giờ sau khi máy ngủ

Đọc `CHUNG.md` trước. Được chạy `npm run build` với `NEXT_DIST_DIR=.next-t14` (hoàn nguyên `web/tsconfig.json` nếu build sửa nó).

## Bối cảnh
Next 15.5.29 tính tuổi mục fetch-cache bằng `performance.timeOrigin + performance.now()` (đồng hồ đơn điệu) so với `lastModified` ghi bằng `Date.now()` (`web/node_modules/next/dist/server/lib/incremental-cache/index.js` quanh dòng 361). Máy chạy Docker ngủ (Mac, laptop) thì đồng hồ đơn điệu trong VM đứng lại, nên mục cache ghi sau khi máy thức có tuổi âm và được coi là còn mới thêm đúng bằng thời gian máy đã ngủ. L-14 (`c8a4e6dd`) đã cho site theo host đi `no-store`. Còn 12 lời gọi `gw(..., { revalidate: 30 })` (sản phẩm, voucher, giảm giá cửa hàng, flash sale, danh mục, meta cửa hàng, trang site) trong các file của phiên 4: người bán sửa giá thì website cửa hàng có thể hiện giá cũ hàng giờ. Không ai gọi `revalidateTag` khi người bán sửa sản phẩm.

## Được sửa
- `web/src/lib/server/gateway.ts`
- Test mới cùng thư mục, ví dụ `web/src/lib/server/gwFetchCache.test.mjs` (xem cách `siteCacheNoStore.test.mjs` mock `fetch`).

## Yêu cầu
1. Trong `gw()`, chỉ giữ fetch cache của Next cho dữ liệu tham chiếu dài hạn: `revalidate >= 3600` hoặc `revalidate === false` (hiện chỉ có danh sách tỉnh, phường). Mọi `revalidate` nhỏ hơn 3600 đi `cache: "no-store"`. Sửa một chỗ (`cacheable`), không đụng file của phiên 4. Thêm comment `ponytail:` nêu lý do (đồng hồ đơn điệu của Next lệch sau khi máy ngủ) và hướng nâng cấp (cache handler riêng tính tuổi bằng `Date.now()`).
2. Cập nhật comment JSDoc của `revalidate` trong `GwOptions` cho đúng hành vi mới.
3. Test: `revalidate: 30` gọi `fetch` với `cache: "no-store"` và không có `next.revalidate`; `revalidate: 3600` vẫn có `next: { revalidate: 3600 }`; `revalidate: false` vẫn cache; không truyền gì thì `no-store` như cũ.
4. Chạy `npm run build` (NEXT_DIST_DIR riêng) để chắc không trang nào khai báo tĩnh mà vỡ vì `no-store`. Báo danh sách route đổi từ tĩnh/ISR sang động trong output build (so với build trước nếu có `.next-t1`, hoặc ghi rõ ký hiệu từng route trong bảng route của Next).
5. Không đo hiệu năng: manager đo p95 trên stack audit.

Mã việc cho báo cáo: `t14-l14b-fetch-cache`.
