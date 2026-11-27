# Swarm D — cập nhật tài liệu theo URL mới + luật ngôn ngữ mới

Đọc trước: `common.md`, `glossary.md` (cùng thư mục). Chỉ sửa tài liệu, không sửa code.

## Được sửa
- `web/CLAUDE.md`: danh sách route (4 route group) theo URL mới; mục "Ngôn ngữ & a11y": thay "100% tiếng Việt tự nhiên" bằng luật mới —
  "tiếng Việt chuẩn ngành TMĐT theo `.agents/briefs/thuat-ngu-chuan/glossary.md` (thuật ngữ §2, giọng văn §3); URL slug tiếng Anh, URL cũ 308
  qua <module bảng 308 mà S1 tạo — tìm bằng `rg -l 'gio-hang' web/src/lib web/src/middleware.ts`>". Giữ nguyên các luật khác.
- `.claude/skills/design-system/SKILL.md`: mục ngôn ngữ/văn phong cùng nội dung trên (ngắn, trỏ về glossary).
- `docs/contracts.md`: mọi path trang web (host routing, link trong thông báo/email, mock ZaloPay) theo URL mới; thêm một đoạn ngắn "URL cũ
  308 sang URL mới" kèm bảng rút gọn.
- `web/FEATURE_MATRIX.md`: cột/đường dẫn route theo URL mới, tên chức năng theo thuật ngữ mới.
- `tests/ui-flows/README.md`, `tests/playwright/README.md` (nếu có path cũ).
- (thêm 28/11) `docs/UPGRADE_FROM_PHASE_0B.md`: chỉ giá trị `ZALOPAY_REDIRECT_URL` (`/thanh-toan/cho` → `/checkout/pending`).

## Không sửa
Báo cáo lịch sử (`docs/*_REPORT.md`, `web/DESIGN_REPORT.md`, `docs/adr/**`, `.agents/briefs/**` cũ, `.taste-skill/**`, `docs/research/**`): đó là
hồ sơ lịch sử, giữ nguyên. Không sửa `CLAUDE.md` gốc, `AGENTS.md` (manager tự sửa).

## Kiểm
`rg -n -P '/(gio-hang|thanh-toan|don-hang|tra-cuu-don|tai-khoan|gioi-thieu|chinh-sach|dang-nhap|dang-ky|quen-mat-khau|dat-lai-mat-khau|san-pham|tim-kiem|ve-nexusmart|tro-giup|cua-hang|gian-hang|bao-cao-ai|ho-so|khuyen-mai|tai-chinh|tra-hang|tuong-tac|ten-mien|xem-truoc|cau-hinh|doi-soat|khieu-nai|kiem-duyet)\b' <các file bạn sửa>`
chỉ còn dòng trong bảng 308 (cũ → mới). Báo cáo: file đã sửa + kết quả rg.
