# AI gợi ý website khi mở cửa hàng: hợp đồng chung

Chủ dự án yêu cầu 23/12/2026: khi tạo cửa hàng, AI gợi ý mẫu website, người bán xem trước rồi dùng luôn, và lúc tạo có animation theo phong cách Apple.

Nhánh `feat/ai-site-suggest`. Chủ dự án yêu cầu Claude tự code thay agy và chia nhiều agent chạy cùng lúc. Các agent dùng chung một cây làm việc, mỗi agent chỉ sửa file mình sở hữu. Hợp đồng này đã chốt: thấy cần đổi thì ghi vào báo cáo, không tự đổi.

## Luồng

1. `/seller` khi chưa có cửa hàng (người dùng vẫn là vai trò `buyer`, chưa có `shop_id`): form mở cửa hàng có thêm ô **Phong cách website (tùy chọn)**.
2. Bấm **Gợi ý bằng AI** → hộp thoại lớn: AI chọn tối đa 3 mẫu và viết sẵn lời giới thiệu trang chủ, màu nhấn.
3. Bấm vào một gợi ý → xem trước cả trang chủ với tên cửa hàng thật → **Dùng mẫu này** → về lại form, thấy mẫu đã chọn.
4. Gửi đăng ký → cửa hàng `PENDING` và site `DRAFT` được tạo trong **cùng một transaction** → animation dựng website.
5. Quản trị viên duyệt → `/seller/site` đã có sẵn bản nháp để chỉnh và xuất bản.

Bất biến:
- Xem trước là đúng cái sẽ lưu: cùng một object `config` được vẽ ra, gửi đi và ghi xuống DB.
- AI hỏng, hết lượt hay bị bỏ qua thì vẫn gửi đăng ký được như hiện nay.
- Không lưu gì vào `localStorage`. Không thêm gói npm, không thêm migration, không thêm bảng.

## Proto (đã sửa và sinh code xong, chỉ đọc)

`proto/nexusmart/assistant/v1/assistant.proto`, đặt ngay sau `SuggestSeoResponse`:

```proto
// Asks which platform site templates fit a shop, with copy written for it.
// Open to the roles that can register a shop, because the shop does not exist yet when it is asked.
// Nothing is saved: the seller sends the chosen design with RegisterShop.
message SuggestSiteTemplatesRequest {
  string shop_name = 1;
  string description = 2;
  // How the seller wants the site to feel, in their own words.
  string style = 3;
  // Templates already suggested, so that asking again gives different ones.
  repeated string seen_template_ids = 4;
}

message SiteTemplateSuggestion {
  // Id of an active platform template.
  string template_id = 1;
  // Why it fits this shop, at most 160 characters.
  string reason = 2;
  // At most 120 characters.
  string tagline = 3;
  // At most 70 characters.
  string hero_title = 4;
  // At most 160 characters.
  string hero_subtitle = 5;
  // #RRGGBB, or empty to keep the template's own colour.
  string accent_color = 6;
}

message SuggestSiteTemplatesResponse {
  repeated SiteTemplateSuggestion suggestions = 1;
  bool ai_generated = 2;
  UsageMetrics usage = 3;
}
```

RPC đặt ngay sau `SuggestSeo`: `rpc SuggestSiteTemplates(SuggestSiteTemplatesRequest) returns (SuggestSiteTemplatesResponse);`

`proto/nexusmart/user/v1/user.proto`, thêm vào `RegisterShopRequest`:

```proto
  // Theme JSON v2 for the shop's website draft, same format as SaveSiteDraftRequest.config_json.
  // If it is empty, a new shop has no website, and a shop that registers again keeps its draft.
  string site_config_json = 9;
```

## REST ở gateway

`POST /api/v1/assistant/suggest-site-templates`: người dùng đã đăng nhập, vai trò `buyer|seller|admin|super_admin` (đúng danh sách của `/shops/register`), không cần có cửa hàng.

- Body `{"shop_name","description","style","seen_template_ids":[]}`. `shop_name` bắt buộc, `<= 120` ký tự; `description <= 1000`; `style <= 200`; `seen_template_ids <= 20`. Sai → `400 INVALID_ARGUMENT`.
- Cả ba ô chữ đều do người bán gõ: guardrail, đếm vi phạm và từ khóa cấm áp dụng → `400 GUARDRAIL_BLOCKED`, `400 BANNED_CONTENT`, `429 ABUSE_LOCKED`.
- `200` `{"suggestions":[{"template_id","reason","tagline","hero_title","hero_subtitle","accent_color"}],"ai_generated":true,"usage":{...}}`. Từ 0 đến 3 phần tử, `template_id` không trùng nhau, đều là mẫu đang hoạt động và chưa nằm trong `seen_template_ids`. Đã xem hết mọi mẫu thì tính lại từ đầu. Danh sách rỗng là câu trả lời hợp lệ và không được cache.

`POST /api/v1/shops/register`: thêm trường tùy chọn `site_config` (object Theme JSON v2, giống `config` của `PUT /api/v1/seller/site/draft`). Vắng mặt hoặc `null` thì chạy như cũ. Có thì kiểm như bản nháp website; `template_id` bên trong phải là mẫu đang hoạt động; sai → `400 INVALID_ARGUMENT` và **không tạo cửa hàng**. Response không đổi.

## BFF

`POST /api/shops/suggest-site-templates` (đặt cạnh `register`, vì `/api/assistant/*` trả 404 trên host gốc). Body như REST ở trên. Trả về:

```ts
{ suggestions: SiteSuggestion[] }
```

Mẫu có ba khối chứa lời khách khen, số liệu và cam kết bịa sẵn (`testimonials`, `metrics_strip`, `policies`); BFF bỏ cả ba khỏi `config`, vì cửa hàng thật không được mang những lời đó.

`POST /api/shops/register`: nhận thêm `site_config`, kiểm bằng validator sẵn có của trình thiết kế website rồi chuyển tiếp.

## Kiểu dùng chung giữa hai phần web

`web/src/features/seller/site/siteSuggest.ts` (W3 tạo **đầu tiên**, W4 chỉ import):

```ts
export interface SiteSuggestion {
  template_id: string;
  template_name: string;
  /** Why it fits, written by the AI. */
  reason: string;
  /** What is previewed is exactly what gets saved. */
  config: SiteTemplateConfig;
}

export interface SuggestSitesInput {
  shop_name: string;
  description: string;
  style: string;
  seen_template_ids: string[];
}
```

Ba component do W4 viết, W3 nạp bằng `next/dynamic` (`ssr: false`), export có tên:

```ts
// web/src/features/seller/site/SiteThumbnail.tsx
// The home page drawn small. Not interactive, fills the width of its parent.
export function SiteThumbnail(props: {
  shopName: string;
  config: SiteTemplateConfig;
  /** Height in px of the visible part. */
  height: number;
}): React.ReactNode;

// web/src/features/seller/site/SiteSuggestDialog.tsx
// Mounted when the seller asks, unmounted when it closes. Asks for suggestions on mount.
export function SiteSuggestDialog(props: {
  shopName: string;
  description: string;
  style: string;
  onChoose: (site: SiteSuggestion) => void;
  onClose: () => void;
}): React.ReactNode;

// web/src/features/seller/site/SiteCreatedDialog.tsx
// Mounted once the server has saved the shop and its draft website.
export function SiteCreatedDialog(props: {
  shopName: string;
  config: SiteTemplateConfig;
  onClose: () => void;
}): React.ReactNode;
```

## Quyền sở hữu file

| Phần | Được sửa |
|---|---|
| W1 AI + gateway | `services/assistant/`, `services/gateway/`, `pkg/common/auth/`, `docs/contracts.md`, nhãn endpoint trong `deploy/observability/grafana/dashboards/assistant-llm-ops.json` |
| W2 user | `services/user/` |
| W3 web: dữ liệu + form | `web/src/app/api/shops/`, `web/src/app/(seller)/seller/page.tsx`, `web/src/features/seller/SellerShopOnboarding.tsx`, `sellerValidation.ts`, `sellerHelpers.test.mjs` (cùng thư mục), `web/src/features/seller/site/siteSuggest.ts` + test, số BFF route trong `CLAUDE.md`, `web/CLAUDE.md` |
| W4 web: sân khấu + animation | `web/src/features/seller/site/SiteSuggestDialog.tsx`, `SiteCreatedDialog.tsx`, `SiteThumbnail.tsx`, `web/src/styles/ui.css`, `web/src/styles/ui-vars.test.mjs` |
| W5 test | `tests/e2e/`, `tests/e2e-web/`, `tests/ui-flows/` |

## Luật chung

- Đọc `AGENTS.md`, brief của mình và hợp đồng này trước khi sửa. Không sửa file ngoài phần sở hữu, kể cả để cho test xanh.
- Không commit, không đổi nhánh, không `git stash`, không `git checkout`/`git restore` file của người khác. Không đụng `bao-cao-do-an/video/`.
- Không chạy Docker, `make up|seed|e2e|e2e-web|test-db|proto`, không bật dev server, không kill tiến trình nào. Máy này đang chạy container của nhiều dự án khác.
- Lời giải ngắn nhất chạy được: tái dùng hàm có sẵn, không trừu tượng thừa, không cờ cấu hình mới, không gói mới. Comment chỉ ghi điều code không tự nói được.
- Máy là Linux, `go` 1.27 và `node` 24 có sẵn; `golangci-lint`, `sqlc` không có trên máy.
- Báo cáo cuối: file đã sửa, lệnh đã chạy và kết quả thật, phần chưa làm hoặc chưa kiểm được. Test bị skip thì nói là skip.
