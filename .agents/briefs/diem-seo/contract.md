# Điểm SEO cho người bán (23/12/2026)

Hai việc: (1) bước "Tối ưu tìm kiếm" trong thẻ hướng dẫn thiết lập ở Tổng quan; (2) chấm điểm SEO từng sản phẩm trong form sản phẩm, AI viết lại tên và mô tả.
Không đổi DB, proto, route, biến môi trường, gói npm. Không lưu điểm: tính lại từ dữ liệu đang có.

## Google thấy gì ở trang sản phẩm
Tiêu đề `<tên sản phẩm> · <tên cửa hàng> · NexusMart`. Mô tả = 160 ký tự đầu của mô tả sản phẩm (`buildSiteProductMetadata`, `clipAtWord` trong `web/src/lib/site/seo.ts`). Sản phẩm không có trường SEO riêng, nên điểm chấm trên tên, mô tả, ảnh, danh mục, đường dẫn.

## File `web/src/features/seller/productSeo.ts` (thuần, chạy được bằng node --test, import tương đối có đuôi .ts, không alias @/)
```ts
export interface ProductSeoInput { name: string; description: string; images: readonly string[]; categoryName: string; slug: string }
export interface ProductSeoCheck { id: string; ok: boolean; points: number; label: string; todo: string }
export interface ProductSeoResult { score: number; tone: "success" | "attention" | "critical"; toneLabel: string; checks: ProductSeoCheck[] }
export function scoreProductSeo(input: ProductSeoInput): ProductSeoResult
export function checkSeoKeyword(input: Pick<ProductSeoInput, "name" | "description">, keyword: string): { inName: boolean; inOpening: boolean } | null // null khi keyword rỗng
export const SEO_KEYWORD_ATTRIBUTE = "Từ khóa khách hay tìm"
```
Tổng 100 điểm: tên dài 25 đến 70 ký tự 20 · tên không viết hoa toàn bộ, không emoji, không dấu lặp (!!!), không lời rao ("sale", "giá rẻ", "giảm giá", "hot", "freeship") 10 · mô tả từ 300 ký tự 20 · 160 ký tự đầu của mô tả có hai từ đầu của tên (so không phân biệt hoa thường, chuẩn hoá NFC, nguyên từ) 15 · có ít nhất 1 ảnh 15 · có từ 3 ảnh 10 · đã chọn danh mục 5 · đường dẫn tối đa 80 ký tự (rỗng thì tính theo tên như form đang tự tạo) 5.
Tên rỗng thì mục tên và đường dẫn đều không đạt. Độ dài đếm bằng `Array.from(...)`. Mức: từ 80 `success` "Tốt", từ 50 `attention` "Cần cải thiện", dưới 50 `critical` "Yếu".
Từ khóa KHÔNG tính vào điểm (không lưu ở đâu, tải lại trang sẽ mất), chỉ báo có hay chưa trong tên và phần mở đầu.
`todo` là việc cần làm kèm số đo hiện tại, ví dụ "Tên có 14 ký tự. Thêm chất liệu, màu hoặc công dụng."

## Component `web/src/features/seller/ProductSeoCard.tsx`
```ts
export interface ProductSeoCardProps extends ProductSeoInput {
  shopName: string
  keyword: string; onKeywordChange: (v: string) => void
  aiLoading: boolean; onRewrite: () => void
}
```
Thẻ ở cột bên của form: tiêu đề "Điểm SEO", điểm lớn `tabular-nums` "72/100", `StatusBadge` theo tone, `Progress`; danh sách mục (chưa đạt đứng trước, kiểu `SeoChecklistCard`); ô "Từ khóa khách hay tìm (không bắt buộc)" tối đa 60 ký tự kèm báo có/chưa có trong tên và phần mở đầu; nút "Viết lại tên và mô tả bằng AI" (đang chạy: "Đang viết..."); khung xem trước kết quả Google (tiêu đề, đường dẫn, mô tả cắt 160).

## Form `ProductFormView.tsx`
- Đặt `ProductSeoCard` ở cột bên, ngay sau thẻ "Phân loại". Điểm đổi theo khi gõ.
- Nút của thẻ gọi đúng hàm tạo bản nháp AI đang có, thêm từ khóa vào `attributes[SEO_KEYWORD_ATTRIBUTE]` khi có nhập, rồi cuộn tới bản nháp.
- Bản nháp AI: thêm nút "Dùng tên này" (đổi tên sản phẩm, trong ô nhập, chưa lưu) và "Dùng cả tên và mô tả"; hiện "Điểm SEO: 55 → 90" nếu áp dụng cả hai. Nút cũ giữ nguyên hành vi.
- Đổi tên không tự đổi đường dẫn đã lưu của sản phẩm đang bán (đường dẫn cũ đang có trên Google).

## Tổng quan
`SellerSetupInput` thêm `seo: { passed: number; total: number; todo: string[] } | null` và `seoError: string | null`; bước mới `id: "seo"`, đứng sau "site", trước "domain", BẮT BUỘC (không optional): đạt đủ mọi mục thì "done", còn lại "todo"; lỗi tải thì "unknown". Tiêu đề "Tối ưu để khách tìm thấy trên Google", mô tả ghi "Đạt 5/7 mục. Cần làm: ..." (tối đa 2 mục), huy hiệu "Đạt 5/7 mục". Thẻ thu gọn vẫn hiện "Tiếp theo: ..." kèm huy hiệu và nút của bước bắt buộc kế tiếp. Chưa có website thì nói chọn mẫu và xuất bản trước. Nút "Xem và sửa" tới `/seller/site?tab=seo`.
Số mục phải trùng với thẻ "Kiểm tra SEO" ở tab Tối ưu tìm kiếm: dùng lại `buildSeoChecklist` với cùng nguồn (bản nháp website đã chuẩn hoá, trang nội dung, sản phẩm), tính ở server trong `(seller)/seller/page.tsx`.

## Prompt AI (`services/assistant`, describe-product)
`title_suggestion` là TÊN SẢN PHẨM: 25 đến 70 ký tự, loại hàng đứng đầu rồi tới chất liệu, đặc điểm, không tên cửa hàng, không giá, không lời rao, không viết hoa toàn bộ. `description` 300 đến 900 ký tự; câu đầu dưới 160 ký tự, có hai từ đầu của tên và nói sản phẩm là gì, hợp với ai. Thuộc tính "Từ khóa khách hay tìm" (nếu có và đúng với sản phẩm) xuất hiện tự nhiên một lần trong tên và một lần ở câu đầu; đó không phải thông số của sản phẩm, không nhồi, không nhắc tới chữ "từ khóa". Vẫn không bịa thông số.

## Chia file
- A `web/src/features/seller/ops/sellerSetup.ts` + test mới `ops/sellerSetup.test.mjs`, `SellerOverviewClient.tsx`, `web/src/app/(seller)/seller/page.tsx`, `shell/sellerOverviewCounts*` nếu cần
- B `web/src/features/seller/productSeo.ts` + `productSeo.test.mjs`, `ProductSeoCard.tsx`
- C `web/src/features/seller/ProductFormView.tsx`, `ProductFormView.variants.ts` + test của nó, `web/src/app/api/seller/assistant/describe-product/route.ts` nếu cần
- D `services/assistant/internal/service/seller.go` và test của describe-product
- E `docs/**`, `web/FEATURE_MATRIX.md`, `tests/ui-flows/**`, `tests/e2e-web/**`
