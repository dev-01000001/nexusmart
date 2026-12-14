# S-security: rà bảo mật các bản sửa review-1412 (chỉ đọc)

Worktree: `/Users/Apple/Document/nexusmart-rv1412-rel`, nhánh `release/review-1412`. Dải cần rà: `git diff main..release/review-1412`. `main` là `8e19863c`, prod `v1.0.1`.

## Luật chung

- **Chỉ đọc.** Không sửa file nào, không commit, không chạy docker hay `make`.
  - Được chạy `git diff`, `git show`, `rg`, đọc file, và unit test không cần hạ tầng (`go test`, `cargo test`, `npm run test:unit`) nếu cần chứng minh.
- **Chỉ xét code mà dải này thêm hoặc đổi.** Lỗi có từ trước thì ghi riêng ở cuối, mức `pre_existing`.
- **Mỗi phát hiện ghi:**
  - mức: P0 (sai tiền, lộ dữ liệu, vượt quyền), P1, P2, P3;
  - `file:dòng`;
  - kịch bản khai thác cụ thể: ai gửi gì, kết quả sai ra sao;
  - mức chắc chắn: `CONFIRMED` (có test hoặc chứng minh) hay `PLAUSIBLE`;
  - đề xuất sửa (một câu).
- Không có phát hiện nào thì ghi rõ "0 phát hiện" kèm danh sách những gì đã kiểm.
- **Đối chiếu ràng buộc ở `AGENTS.md`:**
  - tiền là `int64` VND;
  - lọc theo `shop_id` lấy từ claims;
  - RPC nội bộ phải có trong allowlist;
  - không log PII hay secret;
  - tool của trợ lý chạy bằng JWT người dùng.

## Vùng

### S1: tiền (`services/payment`, `services/order`)

- **Chặn duyệt rút tiền khi nợ phí** (`validate_seller_payout_approval_balance`, `lock_seller_payout_accounts_tx`):
  - TOCTOU giữa lúc kiểm và lúc ghi;
  - thứ tự khoá và deadlock;
  - đường nào khác vẫn duyệt được mà bỏ qua bước kiểm này.
- **Nhập đối soát COD:**
  - khoá `payments` trước, thử lại khi gặp `40P01`;
  - lần thử lại có ghi trùng bút toán hay dòng đối soát không.
- **Tổng F11 24 giờ** (`find_linked_f11_payments_tx`): có cách nào lách ngưỡng phê duyệt 2 người không.
- **`DecideRefundApproval` với `validate_create_refund_eligibility`.**
- **order:**
  - `computeReturnOrderNetCap`, `recomputeUncreatedLegAmount`: có hoàn thừa không, có số âm không, có tràn `int64` không;
  - `HasBlockingExternalRefund`, `DeferRefundDone`;
  - thử lại hoàn phụ phí đổi địa chỉ bằng khoá `address-surcharge-refund:<ch>:r<n>`: có hoàn hai lần không;
  - thu hồi xu khi `REFUNDED`;
  - sự kiện `order.return_updated` có `refund_amount_vnd` và `refund_method`: có lộ dữ liệu sang người khác không.

### S2: xác thực và dịch vụ (`services/user`, `services/notification`, `services/search`, `services/gateway`)

- **user:**
  - `cappedRefreshExpiry` và cột `expires_cap_at` (migration `0021`): xoay token, đổi mật khẩu hoặc đăng nhập lại có làm phiên handoff sống quá hạn trần không;
  - giá trị NULL ở dữ liệu cũ;
  - Cloudflare live lookup `?name=`.
- **notification:**
  - danh sách chặn SSRF của Web Push: IPv4-mapped, NAT64 `64:ff9b::/96`, `0.0.0.0/8`, `100.64.0.0/10`, `169.254.0.0/16`, tên miền phân giải ra IP nội bộ (DNS rebinding giữa lúc kiểm và lúc gửi), redirect;
  - khử trùng lặp push theo `DedupKey`: người khác có cài được khoá để chặn thông báo của người dùng không.
- **search:** reindex khoá theo thứ tự.
- **gateway:**
  - `extractDomainCode` và ánh xạ `PAYOUT_BLOCKED_BY_FEE_DEBT` và `PROVIDER_CIRCUIT_OPEN`;
  - message chi tiết từ service (số dư, `fee_receivable_vnd`) có lọt ra client không;
  - PATCH `controls` của trợ lý: kiểm quyền.

### S3: trợ lý AI và web (`services/assistant`, `web/`)

- **assistant:**
  - làm sạch hồ sơ, bọc `<untrusted_assistant_name>`: còn đường nào chèn chỉ thị (tên, câu hỏi gợi ý, chủ đề chuyển nhân viên, `SuggestReply`, lịch sử chat);
  - tách phiên preview: kiểm quyền theo đối tượng, người bán A có đọc hay gửi được vào hội thoại của B không;
  - cache chính sách shop: đầu độc cache, rò dữ liệu giữa các shop;
  - usage và fallback: có cách nào lách hạn mức chi phí không.
- **web:**
  - BFF mới `GET /api/checkout/flash-sales/usage`: `shop_id` lấy từ Host, xác thực, cache (`no-store`), có lộ số lượt của người khác không;
  - `hasSpecificGatewayMessage` và `error-map.ts`: có đưa nguyên message nội bộ của gateway ra trình duyệt không;
  - `web/scripts/patch-next-react-replay-hydration.mjs` và `postinstall`:
    - chỉ sửa đúng file trong `node_modules/next/dist/compiled/react-dom`;
    - an toàn khi chạy lại;
    - khi mẫu cần vá không khớp (Next đổi bản) thì fail hay im lặng;
    - `web/Dockerfile` chạy với user không phải root.

## Báo cáo

Ghi `/Users/Apple/Document/nexusmart/.runs/review-1412/<S1|S2|S3>-report.md`, theo đúng khuôn ở mục "Luật chung".
