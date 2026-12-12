# Swarm G: chữ trong hộp cảnh báo bị tách dòng (tàu 2)

Đọc `CHUNG.md` và `P2-CHUNG.md` cùng thư mục trước. Nhánh: `feat/r2-website-cua-hang-t2` (từ `082f9c61`). Phiên 6 báo lỗi qua phiên điều phối.

## Lỗi

Trang đơn của người mua: hộp "Đơn hàng đã thanh toán trước. Phí vận chuyển mới tăng thêm …" (`features/account/OrderDetailClientView.tsx:2677-2685`) hiển thị sai:
- "8.000₫" nằm riêng một dòng;
- dòng sau bắt đầu bằng ". Địa chỉ cũ…".

Lỗi có ở cả 390 và 1440 px.

**Gốc:** `AlertDescription` (`components/ui/alert.tsx:53`) dàn kiểu `grid` và chờ con là `<p>`. Khi con trực tiếp là chữ trần lẫn thẻ nội dòng (`<strong>`, `{" "}`, `<span>`, `<a>`, `<Link>`), mỗi node thành một ô grid riêng.

## File được sửa

- Các file phía người mua có dùng `AlertDescription`:
  - `web/src/features/account/**`;
  - `web/src/app/(site)/**`;
  - `web/src/features/site/**`, trừ các file cấm ở `CHUNG.md` và `P2-CHUNG.md`;
  - `web/src/features/commerce/**`, trừ `checkoutErrors.ts`.
- Không sửa `components/ui/alert.tsx` (phiên 3).

## Cần

1. Tìm mọi `<AlertDescription>` trong các file trên có con trực tiếp là chữ trần lẫn thẻ nội dòng. Gói cả câu vào **một** `<p>`.
   - Nếu đã có nhiều đoạn thì mỗi đoạn một `<p>`.
   - Nội dung chỉ là chữ trần, không có thẻ nội dòng: không cần sửa.
2. Không đổi chữ, không đổi logic.
3. Ghi trong báo cáo:
   - danh sách chỗ đã sửa (`file:dòng`);
   - các chỗ cùng lỗi **ngoài** phạm vi trên (người bán, quản trị), chỉ liệt kê, không sửa.
4. Không viết test giả. Manager kiểm trên trình duyệt.

## Lệnh phải xanh (trong `web/`)

- `npx eslint` và `npx prettier --check` trên các file đã sửa.
- `npx tsc --noEmit -p .`
- `npm run test:unit`

Không commit, không build.
