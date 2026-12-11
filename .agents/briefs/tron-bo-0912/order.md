# Swarm `order` — service order cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `checkout-saga`, `add-migration`. Hợp đồng: `docs/contracts.md` + `proto/**` do swarm
`ct` vừa chốt. Bảng việc: `.runs/tron-bo-0912/uc-*.tsv` (A05, A06, A07, A14, B09, B16, B21, B22, B26, SHIP08).

## Được sửa
`services/order/**` (migration mới đánh số kế tiếp `00xx_`, `queries/*.sql` + `sqlc generate`). Cấm nơi khác; env mới ⇒ ghi báo cáo.
Service khác (user, promotion, payment, shipping) đang được swarm khác cài RPC mới: test order dùng client giả theo mẫu có sẵn.

## Việc (theo thứ tự)
1. B09/A05 đổi hàng: loại yêu cầu `REFUND|EXCHANGE`, `exchange_sku_id` (cùng sản phẩm, cùng shop), quyết định `EXCHANGE` của người bán/admin ⇒ giữ
   tồn SKU đổi (product ReserveStock như checkout) và tạo đơn thay thế 0 đồng (không thanh toán, kênh như đơn gốc, ghi `replacement_order_id`),
   không hoàn tiền; hết hàng ⇒ `EXCHANGE_OUT_OF_STOCK`; mọi bước trong transaction + outbox như luồng trả hàng hiện có; idempotent.
2. Ảnh bằng chứng: lưu `evidence_keys` (chỉ nhận khoá prefix `evidence/<order_id>/`), trả trong DTO yêu cầu đổi trả/khiếu nại.
3. B21 checkout từ chối shop đang nghỉ `SHOP_ON_VACATION` (lấy trạng thái theo contracts); B16 checkout có item flash sale đang bật hàng đợi phải
   có `admission_token` hợp lệ (gọi `ConsumeFlashSaleAdmission`) trước khi reserve; thiếu/sai ⇒ `FLASH_SALE_ADMISSION_REQUIRED`.
4. B22 `HasBuyerOrders(user_id, shop_id)` nội bộ (service token `promotion`), đếm đơn không huỷ.
5. B26 sửa địa chỉ khi `PENDING` (chưa có vận đơn: chỉ cập nhật đơn + tính lại phí qua shipping; online chưa thanh toán ⇒ cập nhật tổng phải trả +
   thay payment pending theo cách payment hỗ trợ; đơn trả trước tăng phí ⇒ theo contracts: tạo yêu cầu trả thêm hoặc giữ địa chỉ cũ), đã có vận
   đơn ⇒ gọi `shipping.UpdateShipment`, `UNSUPPORTED` ⇒ huỷ + tạo lại như hiện tại; outbox báo người bán.
6. A14 `AdminListOrders` lọc `amount_vnd`, `buyer_phone_suffix`, `order_code_prefix`, trả `payment_id`; index phù hợp; không lộ SĐT đầy đủ.
7. A07 `GetFlashSaleOrderStats`; A06 bảng tổng hợp theo ngày (giờ VN) + job cập nhật định kỳ (idempotent, chỉ cộng ngày đã qua + làm lại ngày hôm
   nay) + báo cáo dùng bảng khi khoảng > 90 ngày, bỏ chặn cứng 366 ngày (trần mới theo contracts).
8. SHIP08: khi hoàn tất trả hàng có `return_fee_vnd > 0` ⇒ gọi `payment.RecordReturnShippingFee` (idempotent theo `return_id`) qua outbox/consumer
   hoặc sau commit; lỗi ⇒ thử lại, không chặn hoàn tiền.

## Kiểm
`gofmt -l`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`, `go test -race -count=1` đích danh gói (PG test tự skip khi thiếu
`TEST_ORDER_DB_URL` — manager chạy Mac), `sqlc generate` sạch.
