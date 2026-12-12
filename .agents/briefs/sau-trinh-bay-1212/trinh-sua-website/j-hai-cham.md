# Brief J, tàu 3, phiên 1: lý do tạm khóa website không còn hiện ".."

- **Nhánh:** `feat/r2-trinh-sua-website-t3`. Đã gộp `origin/release/r2-t3`, nên đã có `web/src/features/seller/sellerHelpers.ts`.
- **Thư mục làm việc:** `/Users/Apple/Document/nexusmart-trinh-sua-website`.
- **Không commit, không build, không chạy `make`.**

## File được sửa (chỉ những file này)

- `web/src/features/seller/site/SellerSiteEditorClient.tsx`
- `web/src/features/seller/site/siteEditorState.test.mjs`

Không sửa `sellerHelpers.ts` hay test của nó; đó là file của phiên khác. Nếu cần sửa file nào khác thì dừng lại và báo.

## Lỗi

`SellerSiteEditorClient.tsx`, khoảng dòng 1433, trong `Alert` "Quản trị viên NexusMart đã tạm khóa website cửa hàng":

```tsx
{site?.suspended_reason ? `Lý do: ${site.suspended_reason}. ` : ""}
```

Lý do đã kết thúc bằng dấu chấm sẽ hiện thành `Lý do: Vi phạm chính sách..`. Lý do chỉ toàn khoảng trắng thì hiện `Lý do:  .`.

## Cách sửa

1. Dùng lại `endsWithSentencePunctuation` trong `web/src/features/seller/sellerHelpers.ts`, giống cách `ProductFormView.tsx` đã dùng ở commit `86f70574`. **Không viết helper mới.**
2. Cắt khoảng trắng hai đầu lý do.
   - Lý do rỗng hoặc chỉ có khoảng trắng: không hiện phần "Lý do".
   - Lý do đã có dấu kết câu (`.`, `!`, `?`, `…`): không thêm dấu chấm.
   - Các trường hợp còn lại: thêm một dấu chấm.
3. Giữ một khoảng trắng trước câu "Cửa hàng vẫn có thể chỉnh sửa…", như code hiện tại.
4. Không đổi câu chữ nào khác.

## Test (1 test, trong `siteEditorState.test.mjs`)

Theo cách file này đang đọc mã nguồn `SellerSiteEditorClient.tsx`.

- Mã nguồn có import và gọi `endsWithSentencePunctuation(`.
- Mã nguồn không còn chuỗi `` `Lý do: ${site.suspended_reason}. ` ``.
- Gọi helper với lý do tiếng Việt:
  - `"Vi phạm chính sách."` cho `true`;
  - `"Vi phạm chính sách"` cho `false`.

Test phải fail trên code cũ.

## Lệnh phải chạy xanh (trong `web/`)

```bash
npm run lint
npm run format:check
npx tsc --noEmit
npm run test:unit
```

## Báo lại

- Diff ngắn.
- Kết quả từng lệnh: số test pass và fail.
- Bằng chứng test fail trên code cũ.
