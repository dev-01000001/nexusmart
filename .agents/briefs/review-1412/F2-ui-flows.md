# F2: đưa `tests/ui-flows` về khớp UI hiện tại (L-12, L-13), rồi đi trọn luồng

- **Nhánh:** `fix/review-1412`.
- **Worktree:** `/Users/Apple/Document/nexusmart-rv1412-fix`. Một agy khác (F1) đang sửa `web/` trong cùng worktree.
- **Chỉ sửa** `tests/ui-flows/**`. Cấm đụng `web/`, `services/` và các file khác. Nếu UI hỏng thật thì ghi vào báo cáo, không sửa.
- **Đọc trước:** `AGENTS.md`.

## Bối cảnh

Manager chạy `tests/ui-flows/run.mjs --port 43000` trên stack audit (bản `85ac4150`, cùng code với prod `8e19863c`) lúc 15/12 00:06. Log ở `/Users/Apple/Document/nexusmart/.runs/review-1412/ui-flows-<area>.log`.

| Vùng | Kết quả |
|---|---|
| platform | 5/5 |
| site | 36/36 |
| admin | 6/6 |
| seller | 11/13 |
| templates | 0/8 |
| journey | 1/22 |

Các bài đỏ đã soi:

- **`seller:orders-filter`:** chờ tab "Chờ thanh toán / Hủy / Trả". Tab này đã tách thành "Chờ thanh toán", "Đã hủy", "Trả hàng/Hoàn tiền" (phiên 3).
- **`seller:profile`:** chờ h1 "Hồ sơ". Trang nay là "Cài đặt cửa hàng".
- **`templates:*` (8 bài):** chờ nút "Áp dụng vào bản nháp" trong alertdialog. Nút đã đổi thành "Áp dụng mẫu này" (`web/src/features/seller/site/TemplateGalleryTab.tsx:358`, commit `f38e98be`).
- **`journey:s02`:** `getByLabel('Giấy phép kinh doanh')` khớp 2 phần tử. Phần tử thứ hai là "Tệp giấy tờ xác minh (giấy phép kinh doanh / CCCD)". Cần `exact: true`, hoặc dùng `#shop-reg-license`. s03–s22 bị bỏ qua vì s02 đỏ.
- **Danh sách chữ đã đổi có chủ đích:** `docs/research/on-dinh-dong-goi/loi.md`, mục "Test phải sửa khi các phiên merge" (dòng 81–106).

## Yêu cầu

1. **Sửa từng bài đỏ theo UI hiện tại.** Mỗi lần đổi selector hay chữ, kiểm chữ mới đúng là thay đổi có chủ đích: tìm commit bằng `git log -S"<chữ>" -- web/src`, hoặc đối chiếu danh sách ở `loi.md`.
   - Ưu tiên selector bền: role cùng tên chính xác, hoặc `id` có sẵn.
   - Không nới assertion cho qua. Ví dụ không được bỏ kiểm số tiền hay trạng thái.
2. **Chạy lại cho tới khi hết đỏ**, theo thứ tự: `seller`, `templates`, `journey`. journey đi trọn s01–s22, gồm đơn COD, VietQR + webhook, trả hàng, hoàn tiền, đối soát, rút tiền.

   ```bash
   export PLAYWRIGHT_MODULE=/Users/Apple/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs
   node tests/ui-flows/run.mjs --port 43000 --area <area> [--only <tên bài>]
   ```

   - Manager đang giữ khoá stack, nên chỉ bạn chạy ui-flows lúc này.
   - Cấm docker, `make up|seed|e2e|e2e-web|test-db` và rebuild.
   - Không chạy hai vùng cùng lúc.
3. **Khi một bước đỏ vì UI hỏng hay backend lỗi thật** (không phải chữ hay selector cũ):
   - dừng sửa test ở bước đó;
   - ghi vào báo cáo: bước, URL, việc đang làm, kết quả mong đợi, kết quả thực tế, ảnh chụp (`.runs/review-1412/shots/`) và nghi vấn `file:dòng` trong `web/` hoặc `services/`;
   - nếu các bước sau phụ thuộc bước này thì ghi rõ chuỗi bị chặn.
   Phân biệt cho rõ: test cũ thì sửa; lỗi thật thì báo.
4. **L-13:** lib đã đọc được `PLAYWRIGHT_MODULE` (`tests/ui-flows/lib.mjs:41`). Kiểm không còn đường dẫn Linux `/home/tai` ghi cứng: `rg /home/tai tests/ui-flows`.
5. **Unit test của lib phải xanh:** `node --test tests/ui-flows/lib.test.mjs`.

## Báo cáo

Ghi vào `/Users/Apple/Document/nexusmart/.runs/review-1412/F2-report.md`, gồm:
- mỗi bài đã sửa: chữ hay selector cũ → mới, kèm commit UI làm đổi;
- kết quả chạy cuối của từng vùng (dòng `SUMMARY`);
- danh sách lỗi thật tìm được, theo mục 3;
- phần chưa làm.

Không commit.
