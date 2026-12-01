# S3 — Thiết kế đợt 3 (CHỈ ĐỌC code, chỉ ghi 1 file tài liệu)

Đọc trước: `AGENTS.md`, `.agents/briefs/shopify-e2e/common.md`, `docs/spec.md` (UC + cột "Ngoài phạm vi"), `docs/contracts.md`,
`.runs/shopify-e2e/gap.md` (so khoảng trống với Shopify — đường dẫn route trong đó đã CŨ), `.agents/briefs/thuat-ngu-chuan/glossary.md` (URL slug
tiếng Anh, thuật ngữ, giọng văn), skill `add-rpc`, `add-migration`, `add-event`, `checkout-saga`.

Bối cảnh: đợt 1 (rút tiền, tải ảnh) đã vào `main`; đợt 2 (Khách hàng của cửa hàng, Bộ sưu tập, Trang nội dung + menu + SEO) đang chốt hợp đồng ở
`.runs/shopify-e2e/wave2-contract-v2.md` (có thể chưa xong khi bạn đọc — chỉ cần biết đợt 2 thêm bảng `shop_customer_notes` ở `order`, bảng
collections ở `product`, `site_pages` ở `user`). Đợt 3 lấp khoảng trống **CÓ TRONG ĐẶC TẢ** trước, kiểu Shopify, phạm vi gọn.

KHÔNG sửa file nào trong repo, không chạy make/docker. Chỉ ghi `.runs/shopify-e2e/wave3-design.md`.

## Ứng viên (kiểm trạng thái thật trong code hiện tại, `file:dòng`; loại mục nào đã có)
| Mã | Tính năng | UC |
|---|---|---|
| R | Người bán hoàn tiền một phần: nhập số tiền khi chấp nhận trả hàng/hoàn tiền (≤ số đã trả của đơn con), hoàn chủ động khi khách chưa gửi yêu cầu | UC-PAY04, UC-S10 |
| P | Biên nhận đơn hàng PDF cho khách hàng và người bán (thông tin cửa hàng, sản phẩm, giảm giá, phí vận chuyển, tổng, phương thức thanh toán) | UC-PAY08 |
| C | Nhập CSV cập nhật sản phẩm/giá/tồn kho đã có (theo SKU) + xuất danh sách sản phẩm ra CSV | UC-S13 |
| V | Trả lời công khai đánh giá (lọc theo sao / chưa trả lời, gợi ý AI nếu đã có hạ tầng) | UC-S16 |
| N | Nhân viên cửa hàng: mời bằng email, vai trò (xử lý đơn / sản phẩm / chăm sóc khách hàng), thu hồi, nhật ký | UC-S14 |
| D | Mã giảm giá của cửa hàng giới hạn theo sản phẩm hoặc bộ sưu tập (dùng bộ sưu tập đợt 2) | UC-S05 |
| O | Ghi chú nội bộ + tag đơn hàng, xuất danh sách đơn CSV (ngoài đặc tả, lõi Shopify) | — |

Với MỖI mục: hiện trạng (`file:dòng`), thiết kế tối thiểu (proto: message/RPC/số trường; migration: tên file đúng kiểu đánh số kế tiếp sau đợt 2
— order sau `0022_`, product sau `000014_`, user sau `0014_`, promotion/payment kiểm số cuối; REST gateway: method, path, quyền, body, lỗi; web: BFF
route, trang `/seller/...` slug tiếng Anh, nhãn theo glossary), ràng buộc AGENTS.md áp dụng (tiền int64, sổ cái ghi kép, idempotency, RBAC theo
đối tượng, internalRPCs), test nghiệm thu đo được (unit, PG trong `make test-db`, e2e Go `tests/e2e/6x_*`, e2e-web, bước nối vào
`tests/ui-flows/journey.mjs` để quay video), ước lượng công (S/M/L) và rủi ro. N (nhân viên) đụng mô hình JWT/role — phân tích kỹ cách gắn
`shop_id` + quyền hạn vào claims, ảnh hưởng `pkg/common/auth`, không phá luật "dữ liệu người bán lọc theo shop_id từ claims".

## Kết thúc bằng
1. Đề xuất thứ tự + gom swarm: tối đa 4 swarm chạy song song, ownership thư mục KHÔNG giao nhau, một swarm W3-0 chốt proto/gateway/contracts
   trước; chỉ rõ mục nào phụ thuộc đợt 2.
2. Mục nên cắt hoặc hoãn (`ponytail:` kèm lý do và trần).
3. Câu hỏi cần chủ dự án quyết (tối đa 5, mỗi câu kèm phương án khuyến nghị).

Ngắn, bảng là chính. Báo cáo cuối: 10 dòng tóm tắt.
