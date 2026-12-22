# Kiểm duyệt trước khi xuất bản website: thiết kế

Trạng thái: chờ chủ dự án duyệt. Cỡ: một dự án nhỏ (backend `user`, gateway, web người bán, web quản trị, thông báo).

Ký hiệu: **[CDA]** là điều chủ dự án đã chọn, **[ĐX]** là đề xuất của Claude Code, sửa được khi duyệt.

## 1. Mục đích

Hiện người bán chọn **Xuất bản** là nội dung lên website công khai ngay. `PublishSite` chỉ kiểm cửa hàng `ACTIVE`, website không bị khóa và cấu hình đúng định dạng (`services/user/internal/service/sites.go`). Từ khóa cấm (UC-A15) đang áp dụng cho sản phẩm, đánh giá và chat, chưa áp dụng cho website. Quản trị chỉ có thể tạm khóa website sau khi nội dung vi phạm đã hiện.

Cần: nội dung website qua kiểm duyệt theo bộ quy tắc mà quản trị tự cấu hình, không sửa code. **[CDA]**

**Đạt khi**
- Không đường nào đưa nội dung website lên công khai mà bỏ qua bộ quy tắc.
- Quản trị đổi quy tắc trên giao diện và lần xuất bản kế tiếp áp dụng ngay.
- Cửa hàng không vướng quy tắc nào vẫn xuất bản tức thì như hiện nay.
- Trong lúc chờ duyệt, khách vẫn thấy bản đang chạy.

**Không làm**
- Trình tạo quy trình tự do (thêm bước, nhánh rẽ, thời hạn). **[CDA]**
- Kiểm duyệt ảnh tự động. Người duyệt xem ảnh trong bản xem trước.
- Quét lại website đang chạy khi thêm từ khóa mới. Website được quét ở lần xuất bản sau; cần gỡ ngay thì dùng "Tạm khóa website".
- Kiểm duyệt tên và mô tả cửa hàng, bộ sưu tập, tên miền riêng.

**Coi là hỏng nếu**: website đang chạy bị gỡ hoặc đổi vì một yêu cầu đang chờ; quản trị duyệt nội dung A nhưng nội dung B lên web; lỗi khi quét từ khóa làm nội dung tự lên web.

## 2. Các cách đã cân nhắc

| Cách | Đánh đổi | Kết quả |
|---|---|---|
| Bộ quy tắc có sẵn, bật/tắt và chọn mức | Đủ linh hoạt, khó cấu hình sai. Quy tắc loại mới cần code | **Đã chọn [CDA]** |
| Trình tạo quy trình tự do | Linh hoạt nhất, lớn hơn nhiều, cấu hình sai làm kẹt việc xuất bản | Bỏ |

## 3. Bộ quy tắc

Bốn quy tắc cố định. Mỗi quy tắc có công tắc bật/tắt và số người duyệt (1 hoặc 2).

| Quy tắc | Khi nào trúng | Mặc định |
|---|---|---|
| `KEYWORD` Có từ khóa cấm | Nội dung chứa từ khóa đang bật | Bật, 1 người |
| `FIRST_PUBLISH` Xuất bản lần đầu | Website chưa từng có bản công khai | Bật, 1 người |
| `PAST_VIOLATION` Cửa hàng từng vi phạm | Có vi phạm nội dung trong N ngày (mặc định 90, cho phép 1–365) | Bật, **2 người** |
| `ALL` Mọi lần xuất bản còn lại | Luôn trúng | **Tắt** (tức là tự động xuất bản) |

- `KEYWORD` dùng mức đã đặt cho từng từ khóa ở trang Kiểm duyệt: mức **Chặn** thì từ chối ngay và báo người bán trường nào chứa từ nào; mức **Chờ duyệt** thì tạo yêu cầu. Không thêm mức thứ hai ở đây để tránh hai nơi nói khác nhau. **[ĐX]**
- `PAST_VIOLATION` chỉ tính `PROHIBITED_CATEGORY_PRODUCT` và `PRICE_INFLATION`. Xác nhận hoặc giao đơn trễ không phải vi phạm nội dung. **[ĐX]**
- Trúng nhiều quy tắc: Chặn thắng Chờ duyệt; số người duyệt lấy mức cao nhất; lưu mọi lý do.
- Không lấy được danh sách từ khóa (kể cả bộ nhớ đệm): chuyển thành Chờ duyệt với lý do "Chưa quét được từ khóa", không tự xuất bản. **[ĐX]**
- Đổi quy tắc không ảnh hưởng yêu cầu đang chờ; số người duyệt được chốt lúc gửi.

**Văn bản được quét**: mọi chuỗi người bán nhập trong `ConfigV2` (khối, menu, SEO, chân trang), tên miền con, và tiêu đề, meta, khối của trang nội dung. Bỏ qua ID, mã màu, tên kiểu và URL ảnh. Dùng `pkg/common/moderation.MatchCompiled`, quét từng trường riêng.

## 4. Các đường phải đi qua bộ quy tắc

| Đường | Xử lý |
|---|---|
| `PublishSite` | Đánh giá quy tắc |
| `RollbackSite` | Đánh giá quy tắc trên nội dung phiên bản được khôi phục |
| `PublishSitePage` | Đánh giá quy tắc trên bản nháp của trang |
| `SaveSiteDraft` khi đổi tên miền con | Quét tên miền con với từ khóa mức Chặn, vì đổi trên website đang chạy có hiệu lực ngay. Trúng thì từ chối lưu. Không quét được: từ chối nếu website đang chạy, cho lưu nếu chưa xuất bản |
| `UnpublishSitePage`, `DeleteSitePage` | Không cần: chỉ gỡ nội dung |
| `SuspendSite` mở khóa | Không cần: do quản trị thực hiện |

## 5. Vòng đời yêu cầu

```
Xuất bản ─► Đánh giá ─┬─ tự động ──► lên web ngay
                      ├─ chặn ─────► báo lỗi, không tạo yêu cầu
                      └─ chờ duyệt ► PENDING ─┬─ đủ người duyệt ► APPROVED, lên web
                                              ├─ một người từ chối ► REJECTED (bắt buộc lý do)
                                              └─ người bán rút hoặc gửi bản mới ► CANCELLED
```

- **Duyệt đúng thứ đã xem**: yêu cầu lưu bản chụp nội dung lúc gửi. Khi duyệt, hệ thống xuất bản bản chụp, không đọc lại bản nháp. Người bán sửa tiếp bản nháp trong lúc chờ mà không ảnh hưởng yêu cầu, và bản nháp không bị ghi đè khi duyệt.
- Mỗi website có tối đa một yêu cầu `PENDING` cho nội dung website (xuất bản và khôi phục dùng chung), và mỗi trang nội dung tối đa một. Gửi lại thì yêu cầu cũ thành `CANCELLED`, các lượt duyệt cũ không được cộng sang.
- **Phê duyệt 2 người**: hai tài khoản quản trị khác nhau, đều khác người gửi.
- Lúc duyệt lần cuối, trong cùng transaction kiểm lại: cửa hàng `ACTIVE`, website không bị khóa, tên miền con hợp lệ, không trúng từ khóa mức Chặn. Không đạt thì trả lỗi và yêu cầu vẫn `PENDING`; quản trị vẫn từ chối được.
- Số phiên bản chỉ cấp khi lên web, nên bản bị từ chối không làm nhảy số.
- `published_by` của phiên bản là người bán đã gửi; người duyệt nằm trong nhật ký và bảng lượt duyệt.

## 6. Dữ liệu (`user_db`, migration mới, forward-only)

Lấy số kế tiếp tại lúc làm: `0022` đang nằm trong thay đổi chưa commit của đợt vòng đời đơn hàng.

- `site_publish_rules`: `rule` (PK), `enabled`, `required_approvals` (1–2), `lookback_days`, `updated_by`, `updated_at`. Migration nạp 4 dòng mặc định ở mục 3.
- `site_publish_reviews`: `id`, `site_id`, `shop_id`, `kind` (`SITE`/`ROLLBACK`/`PAGE`), `page_id`, `version_id`, `snapshot` JSONB, `subdomain`, `note`, `reasons` JSONB (quy tắc, trường, từ khóa), `required_approvals`, `status`, `submitted_by`, `created_at`, `closed_at`. Hai unique index một phần cho `PENDING`: theo `site_id` khi `kind <> 'PAGE'`, theo `page_id` khi `kind = 'PAGE'`.
- `site_publish_review_decisions`: khóa chính `(review_id, decided_by)`, `decision`, `reason`, `created_at`.

Không đặt trạng thái duyệt vào `site_versions`: bảng này có trigger cấm sửa.

## 7. API

Sửa proto trước, `make proto`, cập nhật `docs/contracts.md` trong cùng thay đổi.

- `POST /seller/site/publish`, `/seller/site/rollback`, `/seller/site/pages/{id}/publish`: thêm `outcome` (`PUBLISHED` hoặc `PENDING_REVIEW`) và `review`. Khi `PENDING_REVIEW` thì `version` là null.
- Bị chặn: lỗi `SITE_CONTENT_BLOCKED`, kèm danh sách trường và từ khóa. Mã HTTP theo đúng cách sản phẩm đang trả khi trúng từ khóa mức Chặn.
- `GET /seller/site` và trang nội dung: thêm yêu cầu gần nhất (`PENDING` hoặc `REJECTED` kèm lý do).
- `POST /seller/site/publish-reviews/{id}/cancel`: người bán rút yêu cầu, chỉ của cửa hàng mình.
- `GET /admin/site-publish-reviews`, `GET /admin/site-publish-reviews/{id}`, `POST /admin/site-publish-reviews/{id}/decide`.
- `GET` và `PUT /admin/site-publish-rules`.

**Quyền mới** trong `pkg/common/auth/capabilities.json`: `sites.review` (super_admin, admin, moderator); `sites.publish_rules.write` (super_admin, admin). Xem quy tắc dùng `sites.read` sẵn có. Kiểm ở cả gateway và `user`. Đổi quy tắc, duyệt và từ chối đều ghi nhật ký quản trị có trước và sau.

**Sự kiện**: `user.site_publish_reviewed` qua `outbox_events` khi duyệt xong hoặc từ chối. `notification` báo người bán trong ứng dụng và qua email, kèm lý do và liên kết `/seller/site`. Quản trị thấy việc chờ qua số đếm trên menu, chưa gửi thông báo riêng.

## 8. Giao diện

**Người bán, Thiết kế website**
```
Thiết kế website  [Đang hoạt động v4] [Chờ duyệt]
┌──────────────────────────────────────────────────────────────┐
│ Bản cập nhật đang chờ duyệt, gửi lúc 20:15. Khách vẫn thấy v4.│
│ Lý do: Xuất bản lần đầu                        [Rút yêu cầu] │
└──────────────────────────────────────────────────────────────┘
```
- Chờ duyệt thì thông báo ghi "Đã gửi duyệt", không ghi "Đã xuất bản phiên bản v…".
- Bị từ chối: hiện lý do và cho gửi lại sau khi sửa. Bị chặn: chỉ rõ trường và từ khóa.
- Trang nội dung có cùng trạng thái.

**Quản trị, Website cửa hàng**: thêm hai tab.
```
[Website] [Chờ duyệt 3] [Quy tắc duyệt]

Quy tắc duyệt
 [x] Có từ khóa cấm           Theo mức của từ khóa   Người duyệt [1 v]
 [x] Xuất bản lần đầu         Chờ duyệt              Người duyệt [1 v]
 [x] Từng vi phạm trong [90] ngày  Chờ duyệt         Người duyệt [2 v]
 [ ] Mọi lần xuất bản còn lại Đang tự động xuất bản
                                                          [Lưu]
```
- Trang chi tiết: bản đang chạy và bản chờ duyệt cạnh nhau, dùng lại khung xem trước của người bán; danh sách lý do và từ khóa; số lượt đã duyệt (1/2); nút **Duyệt** và **Từ chối**.
- Đặt 2 người duyệt khi có dưới 2 tài khoản đủ quyền: cảnh báo ngay cạnh ô chọn.

## 9. Ràng buộc khi làm

- Tách phần xuất bản của `PublishSite`, gồm cả tạo và dọn bản ghi DNS Cloudflare khi lỗi, thành một hàm nhận bản chụp. Xuất bản tự động và duyệt cùng gọi hàm này.
- Thứ tự khóa giữ như hiện nay: cửa hàng, website, rồi yêu cầu. Quét từ khóa trước khi mở transaction, không gọi gRPC khi đang giữ khóa.
- `chat` và `assistant` mỗi bên đã có một client lấy từ khóa. Không tạo bản thứ ba: đưa phần dùng chung vào `pkg/common`, và để thay đổi ở hai service kia nhỏ nhất có thể.
- `user` hiện chỉ xác minh token service, chưa ký. Cần nối `USER_SERVICE_JWT_PRIVATE_KEY` (đã có trong `.env.example`) và `PRODUCT_GRPC_ADDR` vào compose, helm và k3s; thêm `user-service` vào allowlist của `ListBannedKeywords`. Trước khi push phải xác nhận `.env` prod có khóa này, thiếu thì service không khởi động.

## 10. Ảnh hưởng tới phần đang chạy

- Website đã xuất bản giữ nguyên. Chỉ lần xuất bản sau mới qua quy tắc.
- Website mới mặc định phải chờ duyệt, nên các luồng sau phải thêm bước quản trị duyệt: `tools/seed` (kể cả script nạp dữ liệu prod), `tests/e2e/56_shop_trust_test.go`, `tests/e2e-web` bài 04, 08, 23, `tests/ui-flows` (`journey.mjs`, `templates.mjs`). Không tắt quy tắc để test xanh.

## 11. Nghiệm thu

1. Từng quy tắc có test bật và tắt; trúng nhiều quy tắc thì lấy mức nghiêm nhất.
2. Cả ba đường (xuất bản, khôi phục, trang nội dung) với từ khóa mức Chặn đều bị từ chối, trang công khai không đổi.
3. Gửi duyệt, sửa bản nháp, rồi duyệt: trang công khai hiện đúng bản chụp, bản nháp mới còn nguyên.
4. Hai người duyệt: cùng một người duyệt hai lần không đủ; hai người duyệt đồng thời chỉ tạo một phiên bản (chạy trên Postgres thật).
5. `product` ngừng chạy và chưa có bộ nhớ đệm: yêu cầu vào Chờ duyệt.
6. Vai trò không có quyền nhận 403 ở cả gateway và service; người bán không rút được yêu cầu của cửa hàng khác.
7. Khóa cửa hàng hoặc website khi đang chờ: không duyệt được.
8. Người bán nhận đúng một thông báo và một email cho mỗi kết quả.
9. `make lint`, `make test`, `make test-db`, `make e2e`, `make e2e-web` xanh, và chạy tay trọn luồng trên trình duyệt thật.

## 12. Để người làm tự quyết

Tên hàm và file, cách phân trang danh sách, bố cục chi tiết theo skill `design-system`, câu chữ theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.
