# T30 — e2e-web: số điện thoại test trùng (P3, tàu 4)

Đọc `CHUNG.md` cùng thư mục trước.

## Lỗi

Gate tàu 3 đỏ e2e-web một lần ở `tests/e2e-web/01_root_platform.test.mjs:290`. Lần đăng ký `rbac-buyer` trả 409
`ALREADY_EXISTS` vì số điện thoại đã được dùng. Chạy lại thì đạt 97/97.

Nguyên nhân nằm ở `uniquePhone()` (`tests/e2e-web/lib/fixtures.mjs:89`):
- `Date.now() * 17 % 80_000_000` lặp lại sau khoảng 78 phút;
- phần ngẫu nhiên chỉ rộng 1 triệu.

Vì vậy các lượt chạy rơi vào cùng một dải hẹp, mà DB audit đã tích luỹ hàng nghìn tài khoản test.

## Việc

1. `uniquePhone()` chọn đều trên toàn khoảng 80 triệu số bằng `crypto.randomInt`. Bỏ thành phần `Date.now()`.
2. `registerBuyer` (`fixtures.mjs:219`) và `createAndActivateStaff` (`fixtures.mjs:633`): khi đăng ký trả 409 và lỗi
   là do số điện thoại, thì sinh số mới và thử lại, tối đa 3 lần.
   - Đọc mã thật của gateway và user service để biết body 409 trùng số điện thoại khác body trùng email ở chỗ nào.
     Chỉ thử lại khi trùng số điện thoại.
   - Lỗi khác vẫn báo như cũ.
3. Không đổi hành vi nào khác của fixture. Không sửa file test nào khác.

## Thư mục

- Được sửa: `tests/e2e-web/lib/fixtures.mjs`.
- Cấm sửa mọi thứ khác.
- Không commit. Không chạy docker, `make e2e-web` hay `make e2e`.

## Kiểm

- `node --check tests/e2e-web/lib/fixtures.mjs`.
- Một script node nhỏ (không commit) gọi `uniquePhone()` 100.000 lần: mọi số khớp `^09\d{8}$` và không trùng nhau quá
  mức kỳ vọng ngẫu nhiên. Ghi lệnh và kết quả vào báo cáo.
- Prettier hoặc lint nếu `tests/e2e-web` có cấu hình.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/on-dinh-dong-goi/agy/t30-e2e-web-phone-report.md`:
- diff;
- body 409 trùng số điện thoại và `file:dòng` nơi sinh ra body đó;
- kết quả các lệnh kiểm.
