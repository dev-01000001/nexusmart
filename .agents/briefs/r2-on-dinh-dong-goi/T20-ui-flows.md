# T20 — `tests/ui-flows` chạy được trên Mac và trên DB mới (L-12, L-13)

Đọc `CHUNG.md` trước. Không chạy trình duyệt hay script quét (cần stack). Kiểm bằng `node --check` và unit test nhỏ nếu thêm hàm thuần.

## Được sửa
- `tests/ui-flows/lib.mjs`, `tests/ui-flows/run.mjs`, `tests/ui-flows/routes/*.txt`.
- Không sửa `seller.mjs`, `journey.mjs` và các file kịch bản khác: chúng sẽ đổi khi phiên 3 merge.

## Yêu cầu
1. L-13: `lib.mjs:6-7` ghi cứng `/home/tai/.npm/_npx/.../playwright/index.mjs`. Khi không có `PLAYWRIGHT_MODULE`, thử `import("playwright")` theo cách Node tự tìm (repo có `tests/playwright` và `tests/e2e-web`: xem `package.json` nào khai báo `playwright` và dùng `createRequire` trỏ vào đó). Không tìm thấy thì báo lỗi một dòng hướng dẫn cách đặt `PLAYWRIGHT_MODULE`. Bỏ đường dẫn `/home/tai`.
2. L-12: `routes/seller.txt` ghi cứng UUID đơn, sản phẩm, bộ sưu tập, khách hàng; DB mới là 404. Cho phép placeholder trong file route, ví dụ `/seller/orders/{order}`, `/seller/products/{product}`, `/seller/products/collections/{collection}`, `/seller/customers/{customer}`. `run.mjs` thay placeholder bằng ID đầu tiên lấy từ BFF list API tương ứng của phiên đang đăng nhập (đọc route thật trong `web/src/app/api/seller/**` để lấy đúng đường dẫn và khoá JSON). Không lấy được thì bỏ route đó và in cảnh báo, không dừng cả lượt quét. Rà thêm các file route khác có UUID cứng và áp cùng cách.
3. Đối chiếu danh sách trang người bán trong `seller.txt` với `/Users/Apple/Document/nexusmart/.runs/kenh-nguoi-ban/routes.txt` (danh sách mới hơn của phiên 3) và bổ sung trang còn thiếu, dùng placeholder thay UUID.
4. Viết hàm thay placeholder dạng thuần (nhận chuỗi route và map ID) và một test `node:test` nhỏ cho nó.

Mã việc cho báo cáo: `t20-ui-flows`.
