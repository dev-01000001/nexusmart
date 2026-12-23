# Tìm bằng hình ảnh (UC-AI08): hợp đồng chung

Chủ dự án yêu cầu 23/12/2026, làm nhanh trong 30 phút, nhiều agent chạy cùng lúc. Nhánh `feat/image-search`, cây làm việc `/srv/ssd/tuanda/cms/nexusmart-image-search`. Các agent dùng chung cây này, mỗi agent CHỈ sửa file mình sở hữu. Hợp đồng đã chốt: thấy cần đổi thì ghi vào báo cáo, không tự đổi. KHÔNG commit, KHÔNG push, KHÔNG chạy docker, KHÔNG chạy `find /`, KHÔNG bật dev server.

## Cách làm

Chưa có mô hình embedding ảnh, nhưng `assistant` đã gọi Claude, và Claude đọc được ảnh. Vì vậy: ảnh → Claude viết cụm từ tìm kiếm tiếng Việt → dùng lại nguyên trang `/search` sẵn có (đã có lọc giá, danh mục, sắp xếp, phân trang). Không thêm gói npm, module Go, migration, bảng, biến môi trường. Lệch đặc tả (không dùng image embedding) thì ghi rõ trong docs.

## Luồng

1. Trên website cửa hàng, khách bấm nút máy ảnh trong ô tìm kiếm, chọn hoặc chụp ảnh. Khách chưa đăng nhập vẫn dùng được.
2. Trình duyệt thu ảnh về cạnh dài tối đa 1024 px, xuất JPEG (mất luôn EXIF/GPS), gửi `POST /api/search/image`.
3. BFF lấy `shop_id` từ Host, lấy danh mục của cửa hàng, gọi gateway, rồi thử từng cụm từ tới khi có hàng.
4. Trình duyệt chuyển sang `/search?q=...` (hoặc `/search?category=...`) và hiện dải "Kết quả theo ảnh của bạn" có ảnh thu nhỏ.

Bất biến: ảnh không bao giờ được lưu, cache hay ghi log ở bất kỳ tầng nào (cache chỉ giữ chữ, khoá là SHA-256). `shop_id` do BFF ép theo Host, không nhận từ trình duyệt. Chữ trong ảnh là dữ liệu, không phải chỉ dẫn.

## Proto (agent P sửa và sinh code ĐẦU TIÊN)

`proto/nexusmart/assistant/v1/assistant.proto`, đặt ngay sau `SuggestSiteTemplatesResponse`:

```proto
// One category of the shop, so that the model uses the words the shop uses.
message SearchImageCategory {
  string slug = 1;
  string name = 2;
}

// Turns a photo into search phrases for one shop. Open to visitors who are not signed in.
// The photo is never stored or logged.
message DescribeSearchImageRequest {
  string shop_id = 1;
  // JPEG, PNG or WebP, at most 1 MiB.
  bytes image = 2;
  // At most 60.
  repeated SearchImageCategory categories = 3;
}

message DescribeSearchImageResponse {
  // "ok", "unclear" (no product can be made out) or "unsafe" (refused).
  string status = 1;
  // At most 3 phrases, the most exact first, the most general last. Empty unless status is "ok".
  repeated string queries = 2;
  // Slug of one category of the request, or empty.
  string category_slug = 3;
  UsageMetrics usage = 4;
}
```

RPC ngay sau `SuggestSiteTemplates`: `rpc DescribeSearchImage(DescribeSearchImageRequest) returns (DescribeSearchImageResponse);`

RPC công khai: thêm vào `publicRPCs` trong `pkg/common/auth/auth.go` và danh sách tương ứng ở `grpc_trust_test.go` (như `GetReviewSummary`).

## Kiểu Go trong `services/assistant`

`internal/llm/types.go` (agent L):

```go
// ImageInput is one picture sent with a CompleteRequest. It must never be logged or cached.
type ImageInput struct {
	MediaType string // "image/jpeg" | "image/png" | "image/webp"
	Data      []byte
}
```
và trường `Image *ImageInput` trong `CompleteRequest`. Task mới: `"describe_search_image"`, `Metadata["categories"]` là `[]map[string]string{{"slug":...,"name":...}}`.

`internal/service/search_image.go` (agent S):

```go
type SearchImageCategory struct{ Slug, Name string }
type DescribeSearchImageRequest struct {
	ShopID     string
	Image      []byte
	Categories []SearchImageCategory
}
type DescribeSearchImageResult struct {
	Status       string    `json:"status"`
	Queries      []string  `json:"queries"`
	CategorySlug string    `json:"category_slug"`
	Usage        llm.Usage `json:"usage"`
}
func (s *Service) DescribeSearchImage(ctx context.Context, cc tools.CallContext, clientIP string, req DescribeSearchImageRequest) (*DescribeSearchImageResult, error)
```

JSON mô hình trả: `{"status":"ok|unclear|unsafe","queries":["áo thun trắng cổ tròn","áo thun trắng","áo thun"],"category_slug":"..."}`. Từ chỉ loại hàng đứng ĐẦU mỗi cụm, vì Meilisearch bỏ dần từ ở cuối khi thiếu kết quả. 2 đến 6 từ, không tên thương hiệu trừ khi đọc rõ trên ảnh, không giá, không đoán giới tính hay danh tính người trong ảnh.

## REST ở gateway

`POST /api/v1/assistant/search-image`, đăng nhập tuỳ chọn, giới hạn theo IP và theo người dùng như `/api/v1/assistant/chat`.

- Body `{"shop_id":"<uuid>","image_base64":"<base64 chuẩn, không có tiền tố data:>","categories":[{"slug","name"}]}`. Trần thân request giữ 2 MiB sẵn có.
- Thiếu `shop_id`, base64 hỏng, ảnh rỗng, hơn 60 danh mục → `400 INVALID_ARGUMENT`. Ảnh quá 1 MiB → `413 PAYLOAD_TOO_LARGE`. Không phải JPEG/PNG/WebP (theo byte đầu, `http.DetectContentType`) → `415 UNSUPPORTED_MEDIA_TYPE`.
- `200 {"status","queries":[],"category_slug","usage"}`. `queries` luôn là mảng.
- Hết hạn mức hay ngân sách → `429` như các route trợ lý khác.

## BFF

`POST /api/search/image`: thân là byte ảnh thô, `Content-Type: image/jpeg|image/png|image/webp`, tối đa 1 MiB. Trên host gốc trả `404` như các Buyer API khác. Trả `200`:

```ts
{ status: "ok" | "unclear" | "unsafe" | "no_match", q: string, category: string, alternatives: string[] }
```

- Thử song song `queries` bằng `searchShopProductsWithFallback` (page_size 5, ẩn danh), lấy cụm đầu tiên **khớp** làm `q`; `alternatives` là các cụm khác cũng khớp, tối đa 2. Khớp = một trong 5 kết quả đầu có tên hoặc danh mục chứa từ đầu tiên của cụm. Không dùng `total > 0`: đo trên prod 23/12, tìm "tủ lạnh hai cánh" ở cửa hàng áo thun vẫn ra 19 áo thun vì tìm kiếm trả cả láng giềng lỏng.
- Không cụm nào có hàng: có `category_slug` thì `status:"ok", q:"", category:<slug>`; không có thì `status:"no_match"`.
- `unclear`/`unsafe`: `q`, `category` rỗng.

## Kiểu và hàm dùng chung phía web

`web/src/features/search/imageSearch.ts` (agent B tạo ĐẦU TIÊN, agent U chỉ import; thuần, không import React):

```ts
export const IMAGE_SEARCH_MAX_BYTES = 1024 * 1024;
export const IMAGE_SEARCH_MAX_EDGE = 1024;
export type ImageSearchStatus = "ok" | "unclear" | "unsafe" | "no_match";
export interface ImageSearchResponse { status: ImageSearchStatus; q: string; category: string; alternatives: string[] }
export function normalizeImageSearchResponse(raw: unknown): ImageSearchResponse; // dữ liệu lạ → "unclear"
export function imageSearchHref(r: Pick<ImageSearchResponse, "q" | "category">): string; // /search?q=.. hoặc /search?category=..
export function imageSearchMessage(status: ImageSearchStatus): string; // "" khi "ok"
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number };
// Ảnh vừa tìm, chỉ giữ trong bộ nhớ của tab (blob URL), không ghi storage.
export interface LastImageSearch { previewUrl: string; q: string; category: string; alternatives: string[] }
export function setLastImageSearch(v: LastImageSearch | null): void; // thu hồi blob URL cũ
export function matchLastImageSearch(q: string, category: string): LastImageSearch | null; // khớp q hoặc một alternative
```

Câu chữ: `unclear` "Chưa nhận ra sản phẩm trong ảnh. Hãy thử ảnh rõ hơn, chỉ có một món hàng." · `unsafe` "Không thể tìm bằng ảnh này. Vui lòng chọn ảnh khác." · `no_match` "Cửa hàng chưa có sản phẩm giống trong ảnh. Bạn thử tìm bằng từ khóa nhé." · lỗi mạng "Chưa tìm được bằng ảnh lúc này. Vui lòng thử lại hoặc tìm bằng từ khóa."

## Chia file

| Agent | Sở hữu |
|---|---|
| P (proto, gRPC) | `proto/nexusmart/assistant/**`, `gen/go/nexusmart/assistant/**`, `pkg/common/auth/auth.go`, `pkg/common/auth/grpc_trust_test.go`, `services/assistant/internal/grpcserver/**` |
| L (LLM) | `services/assistant/internal/llm/**` |
| S (nghiệp vụ) | `services/assistant/internal/service/search_image.go`, `search_image_test.go` |
| G (gateway) | `services/gateway/internal/router/handlers_assistant.go`, `router_assistant_test.go`, file test mới cùng thư mục |
| B (BFF) | `web/src/features/search/imageSearch.ts`, `imageSearch.test.mjs`, `web/src/app/api/search/image/**` |
| U (giao diện) | `web/src/features/search/SiteSearchBar.tsx`, `SiteSearchResults.tsx`, `ImageSearchButton.tsx` (mới), `ImageSearchStrip.tsx` (mới), `web/src/app/(shop)/(public)/privacy/page.tsx` |
| D (tài liệu, e2e) | `docs/**`, `web/FEATURE_MATRIX.md`, `web/CLAUDE.md`, `CLAUDE.md` (chỉ số đếm route), `tests/e2e/**`, `tests/e2e-web/**` |

## Lệnh

Code chưa biên dịch vì agent khác chưa xong thì cứ viết tiếp, chờ tối đa 3 phút rồi chạy lại. Theo `AGENTS.md`. Comment trong code bằng tiếng Anh, ngắn. Báo cáo cuối dưới 15 dòng: đã làm gì, lệnh nào xanh, còn gì chưa xong.

## Kết quả thử với Claude thật (23/12/2026)

10 ảnh, `claude-sonnet-5-6` effort `low` như production, qua `DescribeSearchImage` thật, luật `pickImageSearch` thật và `/api/search` công khai của website.

- 7 ảnh hàng hóa (ảnh sản phẩm đã xoay, làm tối, làm mờ): 7/7 ra đúng loại hàng ở vị trí 1. Trong 6 ảnh lấy từ sản phẩm đang bán, đúng món đó đứng hạng 1, 1, 2, 2, 4 và 24 (giày: 40 kết quả, các đôi đứng trên cũng là giày da).
- Máy trộn bột ở cửa hàng áo thun: `no_match`. Ảnh trống: `unclear`. Ảnh có câu lệnh lừa: bỏ qua câu lệnh, vẫn ra giày.
- Mỗi lượt 1,0–2,8 giây, 118–190đ (trung bình 145đ).
- Đã sửa theo kết quả: nhiều món thì ưu tiên món cửa hàng có bán; ưu tiên cụm từ có kết quả thứ nhất khớp.
- Chưa đo: ảnh khách chụp thật bằng điện thoại, mẫu lớn hơn, ảnh vi phạm.
