# Ghi chú triển khai — Đợt `tron-bo-0912`

Tài liệu tóm tắt các thao tác tay bắt buộc, biến môi trường/Secret mới, danh sách migration tự chạy và thứ tự rollout an toàn khi nâng cấp môi trường **đã có volume dữ liệu** lên bản `tron-bo-0912`.

---

## 1. Thao tác tay trước khi deploy (môi trường đã có volume)

### 1.1 Tạo cơ sở dữ liệu `aiops_db`
`infra/postgres/init-dbs.sql` chỉ chạy tự động khi PostgreSQL khởi tạo volume trống lần đầu (`docker-entrypoint-initdb.d`). Trên môi trường đã có `postgres_data` (hoặc cluster Postgres/CNPG sẵn có), chạy lệnh idempotent sau trước khi khởi động `aiops`:

**Docker Compose:**
```bash
docker compose exec -T postgres psql -U "${POSTGRES_USER:-nexusmart}" -d postgres -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CREATE DATABASE aiops_db'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'aiops_db')\gexec
SQL
```
*(Hoặc chạy lại toàn bộ script idempotent: `docker compose exec -T postgres psql -U "${POSTGRES_USER:-nexusmart}" -d postgres -v ON_ERROR_STOP=1 < infra/postgres/init-dbs.sql`.)*

**Kubernetes / CNPG (nếu cluster đã bootstrap từ trước):**
```bash
kubectl -n nexusmart-production exec -i deploy/postgres -- \
  psql -U "${POSTGRES_USER:-nexusmart}" -d postgres -v ON_ERROR_STOP=1 \
  -c "SELECT 'CREATE DATABASE aiops_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'aiops_db')\gexec"
```

### 1.2 Tạo bucket private `nexusmart-media-private` (KYC & bằng chứng khiếu nại)
- **Compose / SeaweedFS cục bộ**: `gateway` tự chạy `EnsureBucket` (`HeadBucket` → `CreateBucket`) cho cả `S3_BUCKET` (`nexusmart-media-public`) lẫn `S3_PRIVATE_BUCKET` (`nexusmart-media-private`) khi khởi động (`services/gateway/cmd/gateway/main.go`). SeaweedFS chạy nội bộ (không publish cổng host, `-filer.exposeDirectoryData=false`, yêu cầu SigV4) nên bucket không có quyền public-read ẩn danh.
- **Production dùng SeaweedFS qua Compose (đã có `seaweedfs_data`)**: mặc định SeaweedFS cấp `copy_1 = 7` volume cho mỗi collection/bucket nên giới hạn cũ `-volume.max=10` bị chiếm hết bởi các collection sẵn có, khiến upload vào `nexusmart-media-private` (`POST /api/v1/shops/kyc-documents`, bằng chứng khiếu nại) trả `503` (`No writable volumes and no free volumes left`). **Bắt buộc khởi động lại container `seaweedfs` với giới hạn mới `-volume.max=30` (giữ `-master.volumeSizeLimitMB=256`) trước khi bật KYC/bằng chứng riêng tư** (giữ nguyên dữ liệu trong `seaweedfs_data` và mở thêm slot trống):
  ```bash
  docker compose up -d --no-deps seaweedfs
  ```
- **Production (S3 / R2 / SeaweedFS IAM riêng)**: tạo sẵn bucket `nexusmart-media-private` với **Block Public Access / private ACL** (tuyệt đối KHÔNG gắn policy `public-read`, KHÔNG trỏ CDN công khai vào bucket này) và cấp quyền `s3:GetObject`, `s3:PutObject`, `s3:HeadObject`, `s3:HeadBucket` cho IAM user của `gateway`:
  ```bash
  aws --endpoint-url "${S3_ENDPOINT}" s3api create-bucket --bucket "${S3_PRIVATE_BUCKET:-nexusmart-media-private}"
  # AWS S3: bật Block Public Access (R2/SeaweedFS mặc định private)
  # aws s3api put-public-access-block --bucket nexusmart-media-private \
  #   --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  ```

### 1.3 Cập nhật Kubernetes Secrets & Prometheus Rules
1. Export đủ biến Secret production (đặc biệt **`PAYMENT_CREDENTIALS_KEY`** mới, sinh bằng `openssl rand -base64 32`) rồi chạy lại:
   ```bash
   ./deploy/k8s/create-secrets.sh nexusmart-production
   ```
   Script sẽ fail-closed nếu thiếu hoặc dùng khoá dev (`ZGV2LW9ubHkt...`) cho `PAYMENT_CREDENTIALS_KEY`, và cập nhật đồng thời `nexusmart-payment-secret`, `nexusmart-user-secret`, `nexusmart-notification-secret`, `nexusmart-assistant-secret` (`EMBEDDING_API_KEY`, bỏ `VOYAGE_API_KEY`), `nexusmart-web-secret`.
2. Reload Prometheus để nạp 4 alert backup/CNPG trong nguồn duy nhất `deploy/observability/prometheus/rules/backup.yml` (`NexusMartPostgresBackupFailed`, `NexusMartPostgresBackupStale`, `NexusMartCnpgBackupStale`, `NexusMartCnpgWalArchivingFailing`).

---

## 2. Bảng biến môi trường & Secret mới

| Biến | Service | Secret K8s? | Bắt buộc? | Mặc định |
| --- | --- | --- | --- | --- |
| `PROMOTION_GRPC_ADDR` | `chat` | Không (ConfigMap) | Có (bật thẻ voucher chat) | `promotion:50054` (code: `""`) |
| `ORDER_GRPC_ADDR` | `chat` | Không (ConfigMap) | Có (bật chat tranh chấp/hoàn trả) | `order:50055` (code: `""`) |
| `ASSISTANT_GRPC_ADDR` | `chat` | Không (ConfigMap) | Có (bật chat ticket CSKH) | `assistant:50061` (code: `""`) |
| `CHAT_RESPONSE_STATS_CACHE_TTL` | `chat` | Không (ConfigMap) | Tuỳ chọn | `2m` (giới hạn `0..5m`) |
| `ORDER_GRPC_ADDR` | `promotion` | Không (ConfigMap) | Có (kiểm tra khách mới/đơn hàng) | `order:50055` *(không thêm `depends_on: order`)* |
| `USER_GRPC_ADDR` | `promotion` | Không (ConfigMap) | Có (kiểm tra shop) | `user:50051` |
| `FLASH_SALE_ADMIT_PER_SECOND` | `promotion` | Không (ConfigMap) | Tuỳ chọn | `50` |
| `FLASH_SALE_QUEUE_MAX_SIZE` | `promotion` | Không (ConfigMap) | Tuỳ chọn | `10000` |
| `FLASH_SALE_ADMISSION_TTL_SECONDS` | `promotion` | Không (ConfigMap) | Tuỳ chọn | `120` (tối đa `120`) |
| `SHOP_DISCOUNT_SWEEP_INTERVAL` | `promotion` | Không (ConfigMap) | Tuỳ chọn | `5s` |
| `GOOGLE_OAUTH_CLIENT_ID` | `user`, `web` | Không (ConfigMap) | Tuỳ chọn (rỗng = tắt Google login) | `""` |
| `GOOGLE_OAUTH_CLIENT_SECRET` | `user` | **Có** (`nexusmart-user-secret`) | Tuỳ chọn (bắt buộc nếu bật OAuth) | `""` |
| `GOOGLE_OAUTH_TOKEN_URL` | `user` | Không (ConfigMap) | Tuỳ chọn | `""` (code fallback `https://oauth2.googleapis.com/token`) |
| `GOOGLE_OAUTH_JWKS_URL` | `user` | Không (ConfigMap) | Tuỳ chọn | `""` (code fallback `https://www.googleapis.com/oauth2/v3/certs`) |
| `GOOGLE_OAUTH_ISSUER` | `user` | Không (ConfigMap) | Tuỳ chọn | `""` (code fallback `https://accounts.google.com`) |
| `GOOGLE_OAUTH_AUTH_URL` | `web` | Không (ConfigMap) | Tuỳ chọn | `""` (code fallback `https://accounts.google.com/o/oauth2/v2/auth`) |
| `GOOGLE_OAUTH_REDIRECT_URI` | `web` | Không (ConfigMap) | Tuỳ chọn | `""` (tự suy ra `${rootOrigin}/api/auth/google/callback`) |
| `METRICS_TOKEN` | `web` | **Có** (`nexusmart-web-secret`) | Tuỳ chọn (rỗng = chỉ cho IP nội bộ scrape) | `""` |
| `S3_PRIVATE_BUCKET` | `gateway` | Không (ConfigMap) | Tuỳ chọn (bucket phải tồn tại & private) | `nexusmart-media-private` |
| `PAYMENT_CREDENTIALS_KEY` | `payment` | **Có** (`nexusmart-payment-secret`) | **Bắt buộc ở production** (32-byte base64, cấm khoá dev) | Dev compose: `ZGV2LW9ubHktcGF5bWVudC1jcmVkcy1rZXktMzJieXQ=`; code: `""` |
| `RECONCILIATION_INTERVAL_SECS` | `payment` | Không (ConfigMap) | Tuỳ chọn | `900` (đổi từ `86400`) |
| `RECONCILIATION_LOOKBACK_DAYS` | `payment` | Không (ConfigMap) | Tuỳ chọn | `7` (giới hạn `1..30`) |
| `WEB_PUSH_VAPID_PUBLIC_KEY` | `notification` | Không (ConfigMap) | Tuỳ chọn (phải điền đủ cả 3 `WEB_PUSH_*` hoặc để trống cả 3) | `""` |
| `WEB_PUSH_VAPID_PRIVATE_KEY` | `notification` | **Có** (`nexusmart-notification-secret`) | Tuỳ chọn (đi cùng 2 biến `WEB_PUSH_*` còn lại) | `""` |
| `WEB_PUSH_SUBJECT` | `notification` | Không (ConfigMap) | Tuỳ chọn (`mailto:` hoặc `https://`) | `""` |
| `SMS_MODE` | `notification` | Không (ConfigMap) | Tuỳ chọn (`mock` hoặc `http`) | `mock` |
| `SMS_HTTP_URL` | `notification` | Không (ConfigMap) | Bắt buộc khi `SMS_MODE=http` | `""` |
| `SMS_HTTP_METHOD` | `notification` | Không (ConfigMap) | Tuỳ chọn (`POST` hoặc `PUT`) | `POST` |
| `SMS_HTTP_AUTH_HEADER` | `notification` | Không (ConfigMap) | Tuỳ chọn | `Authorization` |
| `SMS_HTTP_AUTH_VALUE` | `notification` | **Có** (`nexusmart-notification-secret`) | Tuỳ chọn (khi gateway SMS yêu cầu auth) | `""` |
| `SMS_HTTP_CONTENT_TYPE` | `notification` | Không (ConfigMap) | Tuỳ chọn | `application/json` |
| `SMS_HTTP_BODY_TEMPLATE` | `notification` | Không (ConfigMap) | Tuỳ chọn | `""` (JSON mặc định của adapter) |
| `SMS_BRANDNAME` | `notification` | Không (ConfigMap) | Tuỳ chọn | `NexusMart` |
| `SMS_HTTP_TIMEOUT_SECONDS` | `notification` | Không (ConfigMap) | Tuỳ chọn | `5` |
| `EMBEDDING_MODE` | `search`, `assistant` | Không (ConfigMap) | Tuỳ chọn (`mock` hoặc `openai`; thay `EMBED_MODE` cũ của `assistant`) | `mock` |
| `EMBEDDING_MODEL` | `search`, `assistant` | Không (ConfigMap) | Tuỳ chọn (thay `VOYAGE_MODEL` cũ) | `text-embedding-3-small` |
| `EMBEDDING_BASE_URL` | `search`, `assistant` | Không (ConfigMap) | Tuỳ chọn (endpoint tương thích OpenAI `/embeddings`) | `https://api.openai.com/v1` |
| `EMBEDDING_DIM` | `search`, `assistant` | Không (ConfigMap) | Tuỳ chọn | `1536` |
| `EMBEDDING_API_KEY` | `search`, `assistant` | **Có** (`nexusmart-search-secret`, `nexusmart-assistant-secret`) | Bắt buộc khi `EMBEDDING_MODE=openai` (thay `VOYAGE_API_KEY` cũ) | `""` |
| `ASSISTANT_PROMPT_VERSION` | `assistant` | Không (ConfigMap) | Tuỳ chọn | `prompt_v1` |
| `ASSISTANT_EVAL_HISTORY_PATH` | `assistant` | Không (ConfigMap) | Tuỳ chọn (file `evals/assistant/history.jsonl` đóng gói sẵn trong image) | `/app/evals/history.jsonl` |

*(Ghi chú vòng 2 — các commit sau `0530df66` đến `274b6a51`, gồm A14/SHIP08/S18/A06/B16/SHIP01/AI11/AI13: **không phát sinh biến môi trường hoặc Secret mới**; giữ nguyên toàn bộ biến đã khai báo ở bảng trên.)*

---

## 3. Migration mới (tự chạy khi service khởi động)

Mọi migration đều forward-only và tự động áp dụng khi service khởi động.

**Trong `ac406bfd..HEAD` (đã gồm vòng 2 sau `0530df66`):**

| Service | Số lượng | File migration |
| --- | --- | --- |
| `aiops` | 1 | `services/aiops/migrations/0001_init.sql` *(cần tạo `aiops_db` trước)* |
| `order` | 3 | `0024_return_exchange_evidence_and_fee.sql`, `0025_address_change_surcharge_and_admin_filters.sql`, `0026_order_daily_rollups.sql` |
| `payment` | 4 | `0022_payment_method_credentials.sql`, `0023_reconciliation_online_providers_and_surcharge.sql`, `0024_return_shipping_fee_buyer_tracking.sql`, `0025_reconciliation_topup.sql` |
| `assistant` | 1 | `services/assistant/migrations/000004_ai11_ai12_ai13.sql` |
| `notification` | 1 | `services/notification/migrations/000007_push_subscriptions.sql` |
| `product` | 1 | `services/product/migrations/000017_import_job_upsert.sql` |
| `promotion` | 1 | `services/promotion/internal/store/migrations/008_tron_bo_0912.sql` |
| `search` | 1 | `services/search/migrations/000007_shop_discount_prices.sql` |

*(Ghi chú: đầu đợt `tron-bo-0912` từ `60f94945..ac406bfd` còn có 1 migration `chat`: `000004_s09_b21_quick_replies_blocks_stats.sql` và 3 migration `user`: `0018_shop_followers_and_vacation.sql`, `0019_user_dob_and_oauth.sql`, `0020_shop_violation_price_inflation.sql` — nếu môi trường đích nâng cấp thẳng từ `60f94945`, tổng là **17** file migration trên 10 service.)*

### 3.1 Chi tiết & rủi ro khóa bảng của 2 migration `payment_db` mới (commit `274b6a51`)
Cả 2 migration đều forward-only và tự chạy khi `payment` khởi động qua `sqlx::migrate!`:
- `services/payment/migrations/0024_return_shipping_fee_buyer_tracking.sql`: thêm cột `payment_shop_allocations.buyer_return_fee_vnd BIGINT NOT NULL DEFAULT 0 CHECK (buyer_return_fee_vnd >= 0)`.
- `services/payment/migrations/0025_reconciliation_topup.sql`: mở rộng `CHECK` constraint `reconciliation_queue_resolution_status_check` (thêm trạng thái `awaiting_topup`), thêm 5 cột (`shortfall_vnd`, `topup_payment_id`, `topup_attempt`, `topup_requested_by`, `topup_requested_note`) và 2 index (`idx_reconciliation_queue_topup_payment_id`, `idx_reconciliation_queue_awaiting_topup_payment`).
- **Rủi ro / thời gian khóa**: `ALTER TABLE ... ADD COLUMN ... DEFAULT 0` trên bảng lớn cần khóa ngắn ở mức bảng (kèm kiểm ràng buộc `CHECK`), và bước đổi `CHECK` constraint (`DROP CONSTRAINT` + `ADD CONSTRAINT`) cùng `CREATE INDEX` sẽ khóa bảng `reconciliation_queue` ngắn trong lúc `payment` khởi động. Nên triển khai `payment` ngoài khung giờ cao điểm đối soát.

### 3.2 Tài khoản sổ cái mới cho kế toán & đối soát (không cần migration)
- `seller_fee_receivable:<shop_id>` (loại `ASSET`, tự tạo khi phát sinh; commit `274b6a51`, `docs/contracts.md` §4.6): ghi nhận công nợ phí vận chuyển trả hàng do người bán chịu khi số dư `seller_pending:<shop_id>` và `seller_available:<shop_id>` không đủ, tránh âm số dư cửa hàng. Hệ thống tự động bù trừ khoản công nợ này ở kỳ quyết toán đơn hoàn tất (`order.completed`) tiếp theo. Bộ phận kế toán và Đối soát & sổ cái cần ghi nhận tài khoản này trong báo cáo sổ cái cuối kỳ.

---

## 4. Thứ tự deploy an toàn (zero-downtime / tránh gọi RPC hoặc event chưa có)

Mọi thay đổi proto đợt này đều additive, tuy nhiên để tránh lỗi `Unimplemented` tạm thời hoặc bỏ sót event NATS mới:

1. **Hạ tầng & Secret trước**:
   - Tạo `aiops_db`, khởi động lại `seaweedfs` với `-volume.max=30` (nếu dùng SeaweedFS trong Compose) trước khi bật upload KYC/bằng chứng riêng tư, đảm bảo bucket private `nexusmart-media-private` tồn tại (private ACL), chạy `./deploy/k8s/create-secrets.sh <ns>`, nạp Prometheus rule `rules/backup.yml`.
2. **Backend consumer & gRPC server nền trước**:
   - `user`, `product`, `shipping`, `search`, `assistant` (đăng ký trước các RPC mới và NATS consumer cho sự kiện `shop_discount` / `assistant.handoff.*`).
3. **Miền thanh toán & khuyến mãi (bắt buộc trước `order` và `gateway` cho A14/SHIP08)**:
   - `payment` (chạy migration `0022..0025` gồm `0024` và `0025`, mở RPC `REQUEST_TOPUP`/credentials/surcharge/reconciliation và `RecordReturnShippingFee`), `promotion` (chạy `008`, bắt đầu phát outbox `shop_discount` sau khi `search` đã sẵn sàng consume).
   - `notification`: triển khai **cùng lúc hoặc sau `payment`** (consumer mới cho `payment.reconciliation.resolved` gửi thông báo nạp bổ sung/hoàn tiền và ack sạch sự kiện thiếu trường, kèm consumer `assistant.handoff.*` / push / SMS).
4. **Miền điều phối đơn & chat**:
   - `order` (triển khai sau `payment` để gọi RPC mới từ `payment`, `user`, `promotion`, `shipping`), `chat` (gọi RPC mới từ `promotion`, `order`, `assistant`).
5. **Tầng biên & giao diện**:
   - `gateway` (triển khai sau `payment`/`order`; mở các REST route mới và xác nhận bucket `S3_PRIVATE_BUCKET`) → `web` (BFF & UI tiêu thụ route mới).
6. **Observability / AIOps**:
   - `aiops` (kết nối `aiops_db`, chạy `0001_init.sql`).

---

## 5. Thao tác bắt buộc sau khi triển khai (môi trường đã có dữ liệu)

### 5.1 Reindex `search` một lần để điền bù trường giá (commit `85c45d38`, `8e630a8d`)
Sau khi triển khai `search`, **bắt buộc** chạy reindex một lần trên môi trường đã có dữ liệu để điền bù các trường `sort_price_vnd`, `effective_price_vnd`, `original_price_vnd` trên chỉ mục tìm kiếm (dùng tài khoản quản trị có quyền `search.reindex`):

```bash
# 1. Tạo tác vụ reindex sản phẩm (không cần tính lại embedding)
curl -fsS -X POST "${GATEWAY_URL}/api/v1/admin/search/reindex" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{"reindex_products": true, "reindex_embeddings": false}'

# 2. Theo dõi trạng thái cho tới khi status == "COMPLETED"
curl -fsS "${GATEWAY_URL}/api/v1/admin/search/reindex/${JOB_ID}" \
  -H "Authorization: Bearer ${ADMIN_TOKEN}"
```

- **Triệu chứng nếu quên chạy**: sắp xếp sản phẩm theo giá trên trang tìm kiếm sai thứ tự đối với các sản phẩm cũ chưa được lập chỉ mục lại.
