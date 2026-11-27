# Swarm S1 — đổi URL web sang slug tiếng Anh + 308 từ URL cũ

Đọc trước: `.agents/briefs/thuat-ngu-chuan/common.md`, `.agents/briefs/thuat-ngu-chuan/glossary.md` §1 (bảng URL — làm đúng bảng, không tự đặt tên
khác), `web/CLAUDE.md`, `web/src/middleware.ts`, `web/next.config.ts`.

**Chỉ đổi URL. KHÔNG sửa chữ hiển thị** (nhãn, câu) — các swarm chữ làm sau bạn. Ngoại lệ: chữ trong test nếu test so khớp URL.

## Được sửa
- `web/**` (trừ `web/CLAUDE.md`, `web/*.md`): đổi tên thư mục route bằng `git mv`, mọi path trong `href`, `Link`, `router.push/replace`,
  `redirect()`, `permanentRedirect()`, `revalidatePath`, `NextResponse.redirect`, `sitemap.ts`, `robots.ts`, `middleware.ts`, `next.config.ts`
  (header `Referrer-Policy` cho `/reset-password` và `/s/:host/reset-password`), nav config, hằng route, `safeNextPath`/`safeInternalPath`, và
  `web/scripts/*.test.mjs`, `web/src/**/*.test.mjs`.
- `tests/ui-flows/**` (gồm `routes/*.txt`), `tests/e2e-web/**`, `tests/playwright/**`: chỉ path URL.
- `tools/seed/seed.mjs`: chỉ giá trị `cta_href` / href.

## Cấm sửa
`services/**` (swarm B đang sửa song song), `tests/e2e/**`, `evals/**`, `docs/**`, `*.md`, `.claude/**`, `.agents/**` (trừ báo cáo).

## Yêu cầu
1. Route mới đúng glossary §1 cho cả 4 route group. Trang alias `/(site)/s/[host]/tra-cuu-don` bỏ (thay bằng 308 → `/track-order`).
2. **308 từ URL cũ**: một module duy nhất (vd `web/src/lib/legacyPaths.ts`) chứa bảng cũ → mới, có unit test. Áp ở chỗ biết host (middleware) để:
   - host site: `/gio-hang` → `/cart`, `/san-pham/x?y=1` → `/products/x?y=1`, `/thanh-toan/cho/abc` → `/checkout/pending/abc`, `/tra-cuu-don` →
     `/track-order`…; host gốc: `/dang-nhap?next=…` → `/login?next=…`, `/cua-hang` → `/shops`, `/seller/san-pham/moi` → `/seller/products/new`,
     `/admin/doi-soat` → `/admin/reconciliation`…;
   - giữ query string; giữ đúng host (không đổi sang host khác);
   - KHÔNG phá 2 route 308 cũ trên host gốc `/gian-hang/[slug]`, `/san-pham/[slug]` — chúng vẫn chạy, chỉ đổi đích sang `/products/[slug]` của site;
   - `next` trong `?next=` chứa path cũ: chuẩn hóa sang path mới khi chuyển hướng sau đăng nhập (link cũ trong email vẫn đúng).
   - Thứ tự: redirect cũ → mới chạy trước kiểm phiên/rewrite host, để `/tai-khoan` cũ chưa đăng nhập đi `/account` rồi mới `/login?next=/account`.
3. Giá trị query/hash tiếng Việt → tiếng Anh, vẫn nhận giá trị cũ:
   - tab tài khoản: `tong-quan`→`overview`, `dia-chi`→`addresses`, `voucher`→`vouchers`, `yeu-thich`→`wishlist`; tab khác tự đặt tiếng Anh,
     ghi vào báo cáo. Backend (swarm B) sẽ sinh link `/account?tab=vouchers`.
   - anchor cố định: `#danh-ba-gian-hang`→`#shop-directory`, `#xac-minh-sdt`→`#verify-phone`, `#doi-tra`→`#returns`; anchor khác cố định trong
     code tự đặt tiếng Anh. Anchor sinh tự động từ tiêu đề do người bán viết thì giữ.
4. Chỗ kiểm URL nội bộ/URL thanh toán (vd allowlist đường dẫn `order_url` ZaloPay mock, `safeNextPath`): nhận cả path mới
   (`/checkout/mock-zalopay?…`, `/checkout/pending/<id>`) lẫn path cũ, vì payment (swarm B) sẽ sinh path mới còn DB còn path cũ.
5. Không còn path cũ nào trong `web/src` ngoài module bảng 308 và test của nó: kiểm bằng
   `rg -n -P '/(gio-hang|thanh-toan|don-hang|tra-cuu-don|tai-khoan|gioi-thieu|chinh-sach|dang-nhap|dang-ky|quen-mat-khau|dat-lai-mat-khau|san-pham|tim-kiem|ve-nexusmart|tro-giup|cua-hang|gian-hang|bao-cao-ai|ho-so|khuyen-mai|tai-chinh|tra-hang|tuong-tac|ten-mien|xem-truoc|cau-hinh|doi-soat|khieu-nai|kiem-duyet)\b' web/src tests/ui-flows tests/e2e-web tests/playwright tools/seed/seed.mjs`
   — dán kết quả vào báo cáo, mỗi dòng còn lại phải giải thích được.

## Lệnh kiểm phải xanh
`cd web && npm run lint && npm run format:check && npm run test:unit && npm run check:data && npx tsc --noEmit -p .`
Dán dòng tổng kết thật (số test pass/fail) vào báo cáo. Không chạy `npm run build`, không chạy stack/e2e.
