# Bộ dữ liệu chuẩn, đa dạng — Implementation Plan

> **For agentic workers:** mỗi task giao một swarm agy (`./scripts/agy.sh`, model đã ghim). Worker KHÔNG commit, KHÔNG chạy
> `make up|seed|e2e|e2e-web`, `nm-mac`, docker, rebuild container (chỉ Claude/QA). Steps dùng checkbox (`- [ ]`).

**Goal:** Thay dữ liệu mẫu bằng một bộ dữ liệu 3 lớp (Nền / Trưng bày / Hoạt động), nạp qua `tools/seed` bằng API thật,
dùng cho dev (cả 3 lớp) và prod (Nền + Trưng bày).

**Architecture:** Dữ liệu mới nằm ở `tools/seed/data/*.json` theo hợp đồng §Hợp đồng bên dưới; seed đọc JSON và gọi Gateway
REST. Ảnh lấy từ Pixabay/Openverse vào cache gitignored `tools/seed/.cache/images/`, seed tải lên SeaweedFS qua
`POST /api/v1/seller/media`. Web chỉ sửa 2 chỗ spike tìm thấy.

**Tech Stack:** Node 24 (ESM, `node:test`, không thêm dependency), Go (catalog-gen), Next.js 15 (web), ffmpeg (WebP).

**Spec:** `.agents/briefs/du-lieu-chuan/design.md` (đã duyệt 01/12). Người làm đọc cả hai file.

## Global Constraints

- Tiền `int64` VND (`*_vnd`), không số thực; `price_vnd > 0`, `stock >= 0`, `weight_grams > 0`.
- Không ghi thẳng DB; mọi ghi qua Gateway REST (`SEED_GATEWAY_URL`) + webhook ký HMAC như seed hiện có.
- Không đổi slug/email/mật khẩu dev/SKU code của 4 shop may mặc và slug danh mục hiện có.
- Không thêm dependency npm/Go. Không ghi key Pixabay vào file trong repo, log, brief hay output (đọc `PIXABAY_API_KEY`
  từ env; người gọi nạp từ `~/.config/nexusmart/pixabay.key`).
- Chữ hiển thị tiếng Việt theo `.agents/briefs/thuat-ngu-chuan/glossary.md`; không thương hiệu thật, không người thật, không
  lời hứa chữa bệnh; mô tả/tagline shop không chứa giá (`tests/e2e-web/01_root_platform.test.mjs:120`).
- Mô tả mọi shop trưng bày (14) mở đầu đúng chuỗi `Cửa hàng mẫu minh hoạ nền tảng NexusMart.`
- Ảnh: chỉ `isAiGenerated=false`, `isLowQuality=false`, `type=photo` (Pixabay) hoặc CC0/PDM (Openverse); WebP cạnh dài
  ≤ 1200px, ≤ 200 KB/ảnh, tổng ≤ 80 MB.
- **Cấm đụng** (phiên kien-truc-3-4-6 đang sửa, chưa commit): `pkg/common/**`, `services/**`, `proto/**`, `gen/**`,
  `tools/catalog-gen/**` (trừ Task 4), `tools/keys/**`, `docker-compose.yml`, `.env.example`, `tests/e2e/**`, `tests/load/**`,
  `web/src/features/seller/**`, `web/src/app/(seller)/**`, `evals/**`, `deploy/**`, `docs/contracts.md`.

## Luật an toàn cho worker (chép nguyên vào mọi prompt)

Cùng working tree có ~190 file CHƯA commit của phiên khác. Cấm: `git stash|checkout|restore|reset|clean|add|commit`;
formatter/sinh mã toàn repo (`npm run format`, `prettier --write` ngoài file mình sở hữu, `gofmt -w .`, `go mod tidy`,
`make proto`, `sqlc generate`); `make up|seed|e2e|e2e-web`, `nm-mac`, `docker`. Chỉ sửa file trong danh sách Files của task.
Test/lint/build đỏ ở file mình không sở hữu → báo lại, không sửa. Build web với `NEXT_DIST_DIR`: chép `web/tsconfig.json`
ra chỗ khác trước khi build và chép lại sau (không dùng git để hoàn nguyên).

## Review Focus

1. **Chạy seed mới trên DB đã seed bằng bản cũ** (danh mục phẳng, lịch phí +365 ngày, 4 shop cũ): phải hội tụ — đổi cha danh
   mục, không tạo trùng, không lỗi. → Task 2, test `converges on legacy category tree`.
2. **Ảnh thiếu trong cache / manifest thiếu khoá**: seed dừng trước khi ghi bất cứ gì cho shop đó, báo danh sách khoá thiếu.
   → Task 2, test `aborts shop when image keys missing`; Task 3 `check:data` bắt khoá không có trong manifest.
3. **Prod lỡ chạy lớp Hoạt động hoặc mật khẩu dev**: `SEED_PROFILE=prod` từ chối `hoat-dong` và từ chối chạy khi thiếu file
   mật khẩu/không tạo được. → Task 2, test `prod profile rejects activity layer`.
4. **Từ khoá cấm khớp chữ của SP trưng bày** (lần quét lại sẽ ẩn SP): chốt chặn chính là so khớp tĩnh trong `check:data`
   (Task 3). Preview là lớp phụ: dừng khi `samples` có SP của 14 shop, hoặc khi `affected_count` > số `samples` (tối đa 20,
   có thể bị 20k SP che). → Task 2 test `banned keyword preview guard`.
5. **Gateway/Media trả 429** (180 req/phút/user; media `Retry-After: 5`): chờ rồi thử lại, không bỏ bước. → Task 2 test
   `retries 429 honoring Retry-After`.

---

## Hợp đồng dữ liệu (Task 2 đọc, Task 3 viết — chốt, không tự đổi)

Mọi file UTF-8 JSON, khoá snake_case. "image key" = chuỗi `<shop-slug>/<tên>` có trong `images.json`.

**`tools/seed/data/images.json`** — `{ "<image key>": ImageEntry }`
```json
{ "gom-men-lam/binh-hoa-1": { "source": "pixabay", "id": 10258355, "page_url": "https://pixabay.com/...", "author": "…",
  "license": "Pixabay Content License" },
  "gom-men-lam/dia-2": { "source": "openverse", "id": "uuid", "download_url": "https://…", "page_url": "https://…",
  "author": "…", "license": "cc0" } }
```
File cache: `${SEED_IMAGE_DIR:-tools/seed/.cache/images}/<image key>.webp` (dấu `/` trong khoá = thư mục con).

**`tools/seed/data/categories.json`** — `{ "roots": [CategoryNode] }`, `CategoryNode = { "slug", "name",
"commission_rate_bps"?: int 0..10000, "children"?: [CategoryNode] }`. Thiếu `commission_rate_bps` → lấy của cha gần nhất.
Chứa toàn bộ cây §6.3 của design (gồm 6 slug may mặc + 15 slug con hiện có, gốc mới `thoi-trang`, nhánh `ao-khoac`).

**`tools/seed/data/banned-keywords.json`** — `[{ "term", "category", "action": "BLOCK" | "REVIEW" }]` (20–30 mục).

**`tools/seed/data/shops/<shop-slug>.json`** (10 file, shop mới)
```json
{ "slug": "gom-men-lam-bat-trang", "name": "Gốm Men Lam Bát Tràng", "subdomain": "gom-men-lam",
  "description": "Cửa hàng mẫu minh hoạ nền tảng NexusMart. …", "tagline": "…",
  "seller": { "full_name": "…", "phone": "09xxxxxxxx", "email_local": "gom-men-lam" },
  "pickup_address": { "recipient_name": "…", "phone": "09xxxxxxxx", "province": "Hà Nội", "ward": "Bát Tràng", "street": "…" },
  "logo_image": "gom-men-lam/logo", "banner_image": "gom-men-lam/banner",
  "products": [ { "key": "binh-hoa-men-lam", "name": "…", "category_slug": "gom-su-my-nghe", "description": "…",
      "images": ["gom-men-lam/binh-hoa-1", "gom-men-lam/binh-hoa-2"],
      "skus": [ { "sku_code": "GML-BH01-L", "name": "…", "attributes": { "Dung tích": "1,2 lít" }, "price_vnd": 450000,
                 "stock": 24, "weight_grams": 1200, "image": "gom-men-lam/binh-hoa-1" } ] } ],
  "collections": [ { "slug": "…", "title": "…", "description": "…", "cover_image": "gom-men-lam/…", "product_keys": ["…"] } ],
  "vouchers": [ { "code": "…", "name": "…", "discount_type": "PERCENT"|"FIXED", "value": 10, "max_discount_vnd": 50000,
      "min_order_vnd": 300000, "quota": 200, "days": 365 } ],
  "site": { "template_key": "<một trong 8 mẫu, TRỪ craft-atelier>", "config": { … } } }
```
- (sửa 01/12 sau thí điểm) Voucher SHOP thuộc lớp **Trưng bày** (cấu hình shop, không phải hoạt động bịa): `vouchers` trong file
  shop; voucher SHOP của 4 shop cũ (`web/src/data/vouchers.ts`, scope shop) cũng chuyển sang Trưng bày. Voucher sàn/freeship,
  flash sale vẫn ở Hoạt động. `value`: PERCENT 1..90, FIXED > 0 VND nguyên. Mã voucher duy nhất toàn bộ dữ liệu.
- Không dùng mẫu `craft-atelier` cho shop mới: phần Chính sách của mẫu này gắn cứng 4 ảnh sợi bông
  (`CRAFT_FILMSTRIP_IMAGES`, `web/src/features/site/SiteRenderer.tsx:70`) và config chưa có trường ảnh cho mục đó.
- `email_local` → email `<email_local>@shop-mau.nexusmart.invalid` (cả dev lẫn prod). SKU code duy nhất toàn bộ dữ liệu.
- `site.config` theo Template JSON v2 như `buildShowcaseSiteSpecs` (`tools/seed/seed.mjs:1626`) đang gửi; **mọi chuỗi bắt đầu
  `img:` trong `site.config`** (ví dụ `"img:gom-men-lam/hero"`) được seed thay bằng URL media đã tải lên. Ghi đè hết ảnh/chữ
  mặc định của mẫu (mẫu mặc định mang ảnh xưởng dệt `/banners/vietnam-workshop.jpg`, `/atmosphere/cotton-*`, chữ "Sản phẩm từ
  xưởng"), có câu nhãn cửa hàng mẫu ở khối đầu trang và trang Giới thiệu, dòng "Ảnh minh hoạ: Pixabay".

**`tools/seed/data/activity.json`** (chỉ dev)
```json
{ "buyers": [ { "key": "b01", "full_name": "…", "email_local": "b01", "phone": "09xxxxxxxx", "coins": 20000,
      "address": { "recipient_name": "…", "phone": "…", "province": "…", "ward": "…", "street": "…" } } ],
  "orders": [ { "key": "o01", "buyer": "b01", "shop_slug": "…", "items": [ { "sku_code": "…", "quantity": 1 } ],
      "payment_method": "COD"|"VIETQR"|"ZALOPAY", "voucher_code"?: "…",
      "target_status": "CONFIRMED"|"PREPARING"|"SHIPPING"|"SHIPPING_REDELIVERY"|"DELIVERED"|"COMPLETED"|"CANCELLED"|"RETURN_REQUESTED"|"RETURNED",
      "review"?: { "rating": 1..5, "comment": "…" } } ],
  "chats": [ { "shop_slug": "…", "buyer": "b01", "messages": [ { "from": "buyer"|"seller", "text": "…" } ] } ],
  "moderation_products": [ { "shop_slug": "…", "status": "PENDING"|"REJECTED"|"HIDDEN", "reason"?: "…",
      "product": { /* cùng dạng một phần tử products[] của shop */ } } ] }
```
- Email buyer `<email_local>@nexusmart.local`, mật khẩu dev `BuyerDemo123!`. `review` chỉ hợp lệ khi `target_status = COMPLETED`.
  Đánh giá không kèm ảnh: `image_urls` chỉ nhận `/products/…` hoặc `https://` (`services/product/internal/server/reviews.go:143`),
  không nhận `/media/shops/…`.
  `SHIPPING_REDELIVERY` = đơn đang giao có một lần giao thất bại rồi giao lại (đơn vẫn `SHIPPING`).

---

## Thứ tự & song song

| Đợt | Task | Swarm | Chạy khi |
|---|---|---|---|
| A1 | 1 Web; 2 Seed **lượt 1** (lớp, profile prod, 429, địa chỉ, danh mục, từ khoá, `media.mjs`, `verticals.mjs`); 3 Dữ liệu **lượt 1** (`.gitignore` trước tiên, `categories.json`, `banned-keywords.json`, `fetch-images.mjs`, `check:data`, đúng 1 shop `gom-men-lam-bat-trang` đủ ảnh) | 3 swarm song song | ngay |
| A2 | Claude chạy thí điểm 1 shop trên dev (Nền + Trưng bày) → sửa | Claude | A1 xong |
| A3 | 2 Seed **lượt 2** (`activity.mjs`, `demo-reset`); 3 Dữ liệu **lượt 2** (9 shop còn lại + `activity.json`) — nối đúng conversation lượt 1 | 2 swarm | thí điểm đạt |
| B | 4 catalog-gen (Go) — chạy song song với A3 | 1 swarm | phiên kien-truc-3-4-6 đã commit `tools/catalog-gen` (XONG `20f116f8`) |
| C | 5 Gate dev + nghiệm thu | Claude | A + B xong |
| D | 6 Diễn tập prod trên dev → prod | Claude, hỏi từng bước | C xanh, người dùng đồng ý |

---

### Task 1: Web — danh mục backend ở trang đơn hàng + nhánh Áo khoác

Spike 01/12 (site `gom-u3vtc5c3`, SP `nha-cua-doi-song`, ảnh `/media/`): trang chủ, danh sách, PDP hiển thị đúng (thuộc tính
"Màu men", không bảng size); chữ/ảnh xưởng dệt là dữ liệu site config, không phải code. Còn 2 lỗi code.

**Files:**
- Modify: `web/src/lib/catalog.ts` (`loadCatalogLookups`, ~dòng 101)
- Modify: `web/src/data/products.ts` (`CategorySlug`, `CATEGORIES`, `categorySlug` của SP áo khoác gió)
- Modify nếu cần: `web/src/lib/catalog-map.ts`
- Test: `web/src/lib/catalog.test.mjs` (tạo mới hoặc thêm vào test sẵn có cùng thư mục)

**Interfaces:**
- Produces: `CategorySlug` có thêm `"ao-khoac"`; `CATEGORIES` có mục `{ slug: "ao-khoac", name: "Áo khoác", subCategories:
  [{ slug: "ao-khoac-gio", … }] }`, mục `tat-phu-kien` bỏ `ao-khoac-gio`. Task 2 dựa vào đây (seed import `CATEGORIES`).

- [ ] **Step 1: Test hỏng** — `loadCatalogLookups includes backend-only categories`: GwProduct có `category_id` trỏ danh mục
  backend `gom-su-my-nghe` (không có trong `CATEGORIES`) → kết quả lookup có SP đó với `categorySlug === "gom-su-my-nghe"`.
  `static jacket maps to ao-khoac`: SP tĩnh áo khoác gió có `categorySlug === "ao-khoac"`.
- [ ] **Step 2:** `cd web && npm run test:unit` → 2 test trên FAIL.
- [ ] **Step 3:** Trong `loadCatalogLookups` gọi `extendCategoryIndexForShopProducts(mergeCategories(gwCats, CATEGORIES), gwCats,
  products)` như `lib/server/sites.ts:424`; sửa dữ liệu tĩnh như Interfaces.
- [ ] **Step 4:** `npm run test:unit`, `npm run lint`, `npm run format:check`, `npm run check:data`,
  `NEXT_DIST_DIR=.next-w1 npm run build` → tất cả 0; hoàn nguyên `web/tsconfig.json` nếu build chèn dòng.
  `web/scripts/check-data.mjs` thuộc Task 3: nếu `check:data` đỏ vì đổi `ao-khoac`, KHÔNG sửa file đó — báo dòng lỗi.
- [ ] **Step 5:** Báo: file đổi, output các lệnh. (Claude commit.)

---

### Task 2: Seed — lớp, profile prod, hội tụ, ảnh, shop mới, hoạt động

**Files:**
- Modify: `tools/seed/seed.mjs`, `tools/seed/seed.test.mjs`, `tools/seed/README.md`, `Makefile` (thêm `demo-reset`),
  `web/src/data/shops.ts` (chỉ chuỗi địa chỉ/kho: "Phường Thảo Điền" đã sáp nhập sau cải cách 2025 — đổi sang phường mới có
  trong danh sách `wards` của shipping, và các câu nhắc "kho Thảo Điền" trong `seed.mjs` cho khớp)
- Create: `tools/seed/lib/media.mjs`, `tools/seed/lib/verticals.mjs`, `tools/seed/lib/activity.mjs` (+ test cùng tên `.test.mjs`)

**Interfaces:**
- Consumes: hợp đồng dữ liệu trên; `CATEGORIES`/`PRODUCTS` từ `web/src/data/products.ts` (Task 1 thêm `ao-khoac`).
- Produces (Task 4 dùng): `uploadImage(apiFn, sellerToken, imageKey, imageDir) -> Promise<string /* /media/shops/... */>`
  trong `lib/media.mjs`; seed ghi `tools/seed/.cache/catalog-image-pool.json` = `{ "<category leaf slug>": ["/media/shops/<catalog_shop_id>/…"] }`
  trước khi gọi catalog-gen.

Hành vi chốt:
- Nguồn cây danh mục duy nhất là `categories.json` (bỏ `GENERAL_MARKETPLACE_CATEGORIES` và cây dựng từ `CATEGORIES`);
  `CATEGORIES`/`SUBCATEGORY_PRODUCT_MATCHERS` chỉ còn dùng để gán 18 SP cũ vào lá.
- `SEED_LAYERS` (mặc định `nen,trung-bay,hoat-dong`), giá trị lạ → thoát 2. Ánh xạ bước hiện có:
  Nền = admin login, danh mục (từ `categories.json`, đổi `parent_id` cho slug đã có, cập nhật `commission_rate_bps`), từ khoá cấm
  (chạy cuối lớp Trưng bày, xem dưới). Trưng bày = 4 shop cũ + SP + bộ sưu tập + site (KHÔNG tên miền riêng) + 10 shop mới.
  Hoạt động = shop đại lý thứ 5 + 20k SP, voucher, flash sale, chương trình giảm giá shop, lịch phí +365 ngày, buyer demo +
  6 đơn hiện có, `activity.json`, chat, tên miền riêng.
- `SEED_PROFILE=prod`: cấm `hoat-dong` (thoát 2); email seller của cả 14 shop = `<email_local>@shop-mau.nexusmart.invalid`
  (4 shop cũ: `email_local` = slug shop); mật khẩu đọc từ `SEED_PASSWORDS_FILE` (JSON `{ "<email>": "<mật khẩu>" }`), thiếu
  mục thì sinh 24 ký tự ngẫu nhiên (`crypto.randomBytes`) và ghi lại file với mode 0600; không bao giờ in mật khẩu.
  Profile dev giữ nguyên email/mật khẩu hiện có của 4 shop cũ.
- `apiRequest`: 429 → chờ `Retry-After` giây (không có thì 5 s, nhân đôi tới 60 s), tối đa 6 lần, rồi mới lỗi.
- `ShippingDirectory.resolveLocation`: không khớp tỉnh hoặc phường → ném lỗi nêu tỉnh/phường gợi ý (bỏ fallback `wards[0]`).
  Sửa chuỗi địa chỉ cũ bị lệch ("Thảo Điền" vs mã phường) trong dữ liệu 4 shop cho khớp.
- Mô tả shop: 4 shop cũ được thêm tiền tố nhãn nếu chưa có (không lặp tiền tố); site 4 shop cũ thêm câu nhãn ở hero + trang Giới thiệu.
- Shop mới (`lib/verticals.mjs`): đọc mọi `tools/seed/data/shops/*.json`; trước khi ghi gì cho shop, kiểm mọi image key tồn tại
  trong manifest + cache, thiếu thì bỏ qua shop đó, in danh sách và kết thúc seed với mã 1 sau khi xong các shop khác. Đăng ký
  seller (OTP Mailpit như `ensureUser`), địa chỉ lấy hàng, đăng ký shop + admin duyệt, tải ảnh (`uploadImage`, tuần tự), tạo SP
  (admin duyệt), bộ sưu tập MANUAL, site (thay `img:`), xuất bản. Idempotent: tìm theo slug/sku_code trước khi tạo.
- Từ khoá cấm: với mỗi mục gọi `POST /api/v1/admin/banned-keywords/preview`; nếu `samples` có SP thuộc 14 shop trưng bày → thoát 1
  nêu từ + SP; không thì tạo (bỏ qua mục đã có cùng `term`).
- Hoạt động (`lib/activity.mjs`): buyer (xác minh SĐT như `ensureBuyerPhoneVerified`, địa chỉ, xu qua admin), voucher shop,
  đơn tới `target_status` bằng các bước API + webhook như `seedDemoOrders` (`Idempotency-Key` = `seed-activity-<key>`; đơn đã
  qua trạng thái đích thì bỏ qua), đánh giá cho đơn `COMPLETED`, chat, `moderation_products` (tạo SP rồi để `PENDING`, hoặc
  admin từ chối kèm `reason`, hoặc seller ẩn). Không tạo đơn `PENDING`.
- `make demo-reset`: `docker compose down -v && docker compose up -d --build && $(MAKE) seed` (chạy trên Mac qua `nm-mac demo-reset`).

- [ ] **Step 1: Test hỏng** (trong `seed.test.mjs` / `lib/*.test.mjs`, mock `apiFn` như test hiện có):
  `parses SEED_LAYERS and rejects unknown`; `prod profile rejects activity layer`; `prod profile writes generated passwords with mode 0600 and never logs them`;
  `retries 429 honoring Retry-After`; `resolveLocation throws on unknown ward`;
  `converges on legacy category tree` (danh mục cũ phẳng → PUT `parent_id` đúng, 0 POST trùng; chạy lần 2 → 0 lời gọi ghi);
  `aborts shop when image keys missing` (0 lời gọi ghi cho shop đó);
  `replaces img: strings in site config recursively`; `banned keyword preview guard`;
  `label prefix is added once`; `activity skips orders already at target status`; `review only for COMPLETED`.
- [ ] **Step 2:** `node --test tools/seed/` → các test trên FAIL.
- [ ] **Step 3:** Hiện thực theo "Hành vi chốt".
- [ ] **Step 4:** `node --test tools/seed/` → PASS toàn bộ (cả test cũ); `node --check tools/seed/seed.mjs`.
- [ ] **Step 5:** Báo: file đổi, output test, bước nào chưa làm. (Claude commit; Claude chạy `nm-mac demo-reset`.)

---

### Task 3: Dữ liệu + ảnh + kiểm tĩnh

**Files:**
- Create: `tools/seed/data/{categories,banned-keywords,images,activity}.json`, `tools/seed/data/shops/*.json` (10 file),
  `tools/seed/fetch-images.mjs`
- Modify: `web/scripts/check-data.mjs` (+ test sẵn có của nó nếu có), `.gitignore` (thêm `tools/seed/.cache/`)

**Interfaces:**
- Produces: các file theo §Hợp đồng; `node tools/seed/fetch-images.mjs` (đọc `PIXABAY_API_KEY`, `SEED_IMAGE_DIR`) tải mọi khoá
  trong manifest chưa có trong cache, Pixabay gọi `?id=` lấy `largeImageURL`, 429/HTML → chờ ≥ 5 s thử lại tối đa 6 lần, chuyển
  WebP bằng `ffmpeg` (cạnh dài ≤ 1200, chỉnh chất lượng tới ≤ 200 KB), in tổng dung lượng; thiếu key mà cần gọi Pixabay → thoát 2.

Nội dung (theo design §6.3–6.5): cây danh mục đầy đủ + phí theo ngành; 10 shop của bảng §6.4 (được đổi tên nếu cần), mỗi shop
8–16 SP chọn theo ảnh tìm được, 2 bộ sưu tập, site đủ chữ/ảnh riêng (8 mẫu, không lặp mẫu liên tiếp); ~20 buyer ở ≥ 10 tỉnh;
60–80 đơn trên ≥ 10 shop phủ mọi `target_status`; đánh giá 1–5 sao nghiêng 4–5 có cả chê; 1–3 chat/shop; voucher shop cho shop mới.
Địa chỉ dùng tên tỉnh/phường đúng theo đơn vị hành chính mới (đối chiếu `GET /api/v1/shipping/provinces` + `/wards`: đọc từ dữ
liệu tỉnh/phường trong `services/shipping` hoặc `web/src/lib/provinces.ts` — chỉ đọc).

Chọn ảnh: một truy vấn Pixabay cho mỗi SP (`image_type=photo&safesearch=true`), chọn tay theo nội dung, không quét hàng loạt;
lưu kết quả vào `images.json` ngay để không gọi lại. Gọi API bằng `curl`/`fetch` với key từ env, không in URL có key.

- [ ] **Step 0:** thêm `tools/seed/.cache/` vào `.gitignore` trước khi tải bất kỳ ảnh nào.
- [ ] **Step 1: Test hỏng** cho `check:data` mở rộng: thêm vào test sẵn có (hoặc `web/scripts/check-data.test.mjs`) các ca:
  khoá ảnh không có trong manifest → lỗi; `price_vnd` không nguyên → lỗi; SKU code trùng → lỗi; `category_slug` không có trong
  `categories.json` hoặc không phải lá → lỗi; `review` ở đơn không `COMPLETED` → lỗi; mô tả shop thiếu nhãn → lỗi; chữ SP khớp
  `term` trong `banned-keywords.json` (so sau chuẩn hoá bỏ dấu, chữ thường) → lỗi; tagline/mô tả shop có chuỗi giá → lỗi.
- [ ] **Step 2:** `cd web && npm run test:unit` → FAIL.
- [ ] **Step 3:** Hiện thực kiểm trong `web/scripts/check-data.mjs` (đọc `../tools/seed/data`).
- [ ] **Step 4:** Viết `fetch-images.mjs`; soạn dữ liệu + chọn ảnh; `PIXABAY_API_KEY=$(cat ~/.config/nexusmart/pixabay.key) node tools/seed/fetch-images.mjs`
  → mọi khoá có file, tổng ≤ 80 MB.
- [ ] **Step 5:** `npm run check:data`, `npm run test:unit`, `npm run lint`, `npm run format:check` → 0. `git status` không có ảnh.
- [ ] **Step 6:** Báo: số shop/SP/ảnh/MB, khoá ảnh đổi SP so với bảng design, output các lệnh. (Claude commit.)

---

### Task 4: catalog-gen đúng ngành (đợt B)

**Files:** Modify `tools/catalog-gen/**` (Go) — chỉ phía catalog-gen. Phần `seed.mjs` (`seedLargeCatalog` dựng pool + truyền cờ)
do Task 2 lượt 2 làm, để hai swarm không cùng sửa `seed.mjs`. Nền: `20f116f8` (bỏ danh mục cấm + con của nó) — giữ hành vi đó.

**Interfaces:** Consumes `tools/seed/.cache/catalog-image-pool.json` = `{ "<leaf slug>": ["<url ảnh hợp lệ cho SP>", …] }`
(URL `/media/shops/<catalog_shop_id>/…` hoặc ảnh tĩnh `/products/…`, `/models/…`). Produces cờ `--image-pool <file>` (bắt buộc
khi không `--dry-run`); danh mục lá không có trong pool hoặc không có mẫu → không sinh SP vào đó; danh mục không phải lá → không
sinh. Mẫu SP đặt trong code Go theo slug lá của `tools/seed/data/categories.json` (test đọc file này để đối chiếu).

- [ ] **Step 1: Test hỏng** `generator_test.go`: `TestEveryLeafHasArchetype` (mọi lá trong `categories.json` có mẫu);
  `TestNamesHaveNoCodeSuffix` (không tên nào khớp `\(NM\d+\)`); `TestNamesMatchCategory` (SP ở lá ngoài cây Thời trang không chứa
  áo/quần/tất/polo/jogger/boxer/brief); `TestUniqueSlugsAt20000` (20.000 tên → slug không trùng); `TestDeterministicSeed`.
- [ ] **Step 2:** `cd tools/catalog-gen && go test ./...` → FAIL.
- [ ] **Step 3:** Thêm mẫu cho mọi lá; tên = tổ hợp thuộc tính tự nhiên đủ khác nhau; ảnh lấy từ pool theo lá.
- [ ] **Step 4:** `go test -race ./...`, `gofmt -l .` rỗng, `golangci-lint run ./...` → 0.
- [ ] **Step 5:** Báo. (Claude commit.)

---

### Task 5: Gate dev + nghiệm thu (Claude)

- [ ] `make lint`, `make test`, web 5 lệnh, `nm-mac test-db`.
- [ ] `nm-mac demo-reset` (đồng bộ cả `tools/seed/.cache/images`); seed chạy lần 2 → 0 bản ghi mới, mã 0.
- [ ] `nm-mac e2e`, `nm-mac e2e-web`, journey 22/22, `make eval-assistant` (so với trước).
- [ ] SQL + HTTP theo design §8 (danh mục đúng ngành, 0 `(NM`, ảnh 200, trạng thái đơn, ≥ 10 shop có đơn, địa chỉ khớp phường).
- [ ] Playwright 390 + 1440: `/shops`, ≥ 3 site khác ngành, PDP, bộ sưu tập, giỏ → checkout COD.
- [ ] Review diff theo skill QA (`code-review`, `simplify`, `ponytail-review`); lỗi → gửi lại đúng conversation agy.
- [ ] Commit sạch; hỏi push.

### Task 6: Prod (Claude, hỏi trước mỗi bước)

- [ ] Diễn tập trên dev: container `node:24` trên mạng compose, `SEED_PROFILE=prod SEED_LAYERS=nen,trung-bay`, file mật khẩu tạm.
- [ ] Hỏi deploy commit mới lên prod (`~/nexusmart-prod/deploy.sh`), backup trước.
- [ ] Theo design §6.6 bước 1–6; kiểm theo §8 phần Prod; ghi kết quả vào HANDOFF.
