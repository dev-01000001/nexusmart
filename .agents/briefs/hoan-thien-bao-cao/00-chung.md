# Hoàn thiện báo cáo đồ án để nộp: luật chung cho 4 luồng song song

Báo cáo Word `bao-cao-do-an/docx/Bao_cao_DATN_NexusMart.docx` được sinh từ Python: `build_docx.py` gọi `content/ch*.py`, style ở `docx_helpers.py`, sơ đồ vẽ bằng `diagrams_ch1_ch2.py`, `diagrams_ch3.py` (thư viện `diagram_lib.py`, kiểu Visual Paradigm). Khung mục lục: `templates.md`.

Bản hiện tại build ngày 12/12/2026 (commit `598ac772`) với số liệu gate ngày 11/12. Sau đó dự án đã qua vòng ổn định và 3 bản phát hành: `v1.0.0` (13/12), `v1.0.1` (14/12), `v1.0.2` (15/12). Đợt này là bản nộp chính thức: mọi số liệu, tính năng và hạn chế phải khớp mã nguồn tại HEAD.

**HEAD `e38dab36`. Mã nguồn sản phẩm giống hệt `593ec39a` = bản `v1.0.2` đang chạy trên `https://nexusmartai.store` từ 15/12/2026 14:08** (`git diff 593ec39a HEAD -- services web pkg proto tests gen infra deploy` rỗng).

## Ba việc trong file được giao

1. **Số liệu và sự thật kỹ thuật.** Mọi con số, tên bảng/cột, RPC, route, subject NATS, tên mẫu giao diện, cổng, phiên bản phải khớp code tại HEAD. Tự kiểm bằng `rg`/`find`/đọc code. Không tin báo cáo cũ, và không tin `AGENTS.md`/`CLAUDE.md`/`RELEASE_NOTES.md` khi chúng lệch code hoặc lệch bảng dưới. Chỗ không xác minh được thì giữ câu và ghi vào báo lại.
2. **Cập nhật nội dung mới từ sau 12/12.** Đọc `RELEASE_NOTES.md` (v1.0.0 mục 1–4, v1.0.1, v1.0.2), `docs/TEST_REPORT.md`, `docs/SECURITY_REPORT.md`, `docs/research/on-dinh-dong-goi/ma-tran-luong.md`. Đưa vào báo cáo những thay đổi thuộc phạm vi chương của bạn (ví dụ: trang cài đặt Trợ lý AI của cửa hàng, trình thiết kế website mới, hoàn tiền theo từng khoản, số dư có thể rút, `make demo`/`docs/INSTALL.md`). Viết ở mức báo cáo đồ án: cơ chế và kết quả, không liệt kê mã lỗi nội bộ `L-xx`, `v-xx`, `R3-xx` hay mã commit trong thân báo cáo.
3. **Không nói quá, viết gọn.** Không mô tả là "hoàn thành/thật" cái đang là mock, sandbox hay `dry-run`. Bỏ từ phóng đại: "triệt để", "tuyệt đối", "hoàn hảo", "trọn vẹn", "chặt chẽ", "mạnh mẽ", "vượt trội", "đột phá", "0 quyền ngầm"… Văn khoa học tiếng Việt, câu ngắn, một ý một câu. Chữ trên giao diện theo `.agents/briefs/thuat-ngu-chuan/glossary.md`.

## Bản nộp: không còn chỗ chờ

- Không còn chữ `[Điền …]`, `TODO`, "khung chờ ảnh", "ảnh sẽ chèn sau", "cập nhật sau" trong phần bạn sở hữu. Thông tin bìa (GVHD, lớp, ngày) do manager gửi sau; luồng W1 xử lý.
- Không nhắc tên công cụ AI, agent hay người viết báo cáo. Không đưa đường dẫn `.runs/`, `.agents/` vào thân báo cáo.

## Số liệu chuẩn tại HEAD (manager đã đếm; dùng đúng các số này để 4 luồng khớp nhau)

| Mục | Giá trị | Cách đếm |
|---|---|---|
| Dịch vụ backend | 13: 11 Go (gateway, user, product, cart, promotion, order, shipping, notification, search, chat, assistant), 2 Rust (payment, aiops) | `ls services` |
| CSDL PostgreSQL | 11: 10 DB trên `postgres` (`user`, `product`, `promotion`, `order`, `payment`, `shipping`, `notification`, `chat`, `assistant`, `aiops` + `_db`) và `search_db` trên `search-postgres` (pgvector) | `infra/postgres/init-dbs.sql`, `docker-compose.yml` |
| Tệp migration SQL | 137 tệp / 11 dịch vụ: user 21, product 17, order 28, payment 25, shipping 12, promotion 8, notification 7, search 7, chat 5, assistant 6, aiops 1 | `find services -path '*migrations*' -name '*.sql'` |
| Protobuf | 11 tệp `.proto`, 293 RPC: user 84, product 42, order 32, payment 28, promotion 28, assistant 26, chat 17, shipping 15, search 8, notification 7, cart 6 | `grep -cE '^\s*rpc ' proto/nexusmart/*/v1/*.proto` |
| Web | 67 trang (`page.tsx`), 263 BFF route | `find web/src/app -name page.tsx`, `find web/src/app/api -name route.ts` |
| RBAC | 6 vai trò quản trị, 56 capabilities | `pkg/common/auth/capabilities.json` |
| Mẫu giao diện site | 8: minimal-fashion, editorial, dense-grid, craft-atelier, sport-active, luxury-maison, one-page-launch, multi-sku-catalog | `web/src/features/site/templateCatalog.ts` |
| Helm chart | 14 (13 dịch vụ + web) | `find deploy -name Chart.yaml` |
| ADR | 13 quyết định (0001–0012, có hai tệp 0001) | `ls docs/adr` |
| Use case | 100 UC: 65 Đủ, 27 Một phần, 8 Chưa có (cả 8 đều mức Thấp, đặc tả cho phép không cài): UC-A08, UC-A16, UC-AI08, UC-B24, UC-B27, UC-PAY08, UC-S14, UC-S16 | `docs/research/on-dinh-dong-goi/ma-tran-luong.md`. Nếu file này có cập nhật sau v1.0.0 thì theo file và báo lại. |

### Kết quả kiểm thử (ghi kèm mã nguồn và ngày chạy)

| Hạng mục | Kết quả | Mã nguồn · ngày |
|---|---|---|
| `make up` | `rc=0`, mọi container backend healthy | `593ec39a` · 15/12/2026 |
| `make lint` | `rc=0` (buf, Go, Rust fmt + clippy) | `593ec39a` · 15/12/2026 |
| `make test` | `rc=0`: 122 gói Go `ok`, 399 test Rust | `593ec39a` · 15/12/2026 |
| `make test-db` | 11/11 dịch vụ, 0 skip (PostgreSQL 16, Redis 7, NATS, pgvector thật) | `593ec39a` · 15/12/2026 |
| `make test-db` số ca | 2.761 test/subtest (order 937, user 338, payment 334, promotion 292, product 281, notification 239, shipping 195, search 67, aiops 49, assistant 20, chat 9) | `f3ffa54d` · 13/12/2026 (số chi tiết đo lần gần nhất) |
| `make e2e` | 73 tệp; 481 PASS (122 bài cấp trên + 359 subtest), 0 FAIL, 1 SKIP chạy tay có chủ đích (`TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, cần dừng `search` bằng tay) | `593ec39a` · 15/12/2026 |
| `make e2e-web` | 25 tệp, 97/97 | `593ec39a` · 15/12/2026 |
| Web tĩnh và unit | lint 0, format 0, `tsc` 0, unit 1.617/1.617, `check:data` 12/12 | `web/` không đổi từ `06970d57` đến HEAD · 15/12/2026 |
| `ui-flows` (trình duyệt thật, 390 và 1440 px) | 90/90: nền tảng 5, website cửa hàng 36, quản trị 6, người bán 13, mẫu giao diện 8, hành trình 22 | `593ec39a` · 15/12/2026 |
| Eval Trợ lý AI | 109/109 ca, prompt injection 51/51, chấm ở chế độ `mock` (chưa chấm trên mô hình thật) | `593ec39a` · 15/12/2026 |
| Coverage (`make coverage`, PG thật) | order 80,0% (bỏ mã sinh 80,8%), promotion 78,6% (80,2%), payment 87,54%; mục tiêu ≥ 60% | `f3ffa54d` · 13/12/2026 |
| Rà soát bảo mật | 6 lượt S1–S6 không còn P0/P1; vòng làm cứng 3 lượt rà độc lập, lượt cuối 0 P0/P1 | `d1ffc4d4`, `593ec39a` · 15/12/2026 |

Cách viết E2E thống nhất ở mọi chỗ: "73 tệp kiểm thử, 122 bài kiểm thử cấp trên với 359 kiểm thử con: 481 đạt, 0 lỗi, 1 bỏ qua có chủ đích". Các số đo cũ (k6, độ trễ, chaos 5/5, restore drill, 20.021 sản phẩm, 1.000 kết nối WebSocket…) là kết quả đo: giữ số, ghi đúng ngày đo gốc trong `docs/EVAL_REPORT.md`/`docs/TEST_REPORT.md`, không gán cho bản v1.0.2.

### Môi trường vận hành thật (manager đọc cấu hình prod ngày 15/12/2026, chỉ khoá chế độ, không có secret)

- `https://nexusmartai.store`: Docker Compose trên **một máy chủ**, Cloudflare Tunnel; push `main` tự build, đổi bản, kiểm health và tự quay về bản trước nếu lỗi. Kubernetes/Helm chỉ được kiểm bằng lint, `kubeconform` và cụm `kind` cục bộ, **không chạy trên môi trường vận hành**.
- Trợ lý AI: `LLM_MODE=anthropic`, mô hình chính Claude Sonnet 5.5, dự phòng Claude Haiku 5.5 (mô hình thật). Embedding: `mock`. (`RELEASE_NOTES.md` v1.0.0 mục 4.2 ghi LLM mock trên prod là sai, theo đúng dòng này.)
- Email: SMTP qua Resend (gửi thật). Cục bộ dùng Mailpit.
- **Chạy mock:** VietQR, Ví ZaloPay, GHN, GHTK, chi hộ ngân hàng, Cloudflare DNS cho tên miền riêng. Google OAuth tắt.
- Stack giám sát (Prometheus, Alertmanager, Loki, Tempo, Grafana) và dịch vụ `aiops` **không chạy trên prod**; chạy cục bộ bằng `make obs-up` (profile `obs`). AIOps tự khắc phục mặc định `dry-run`.

## Ràng buộc

- Chỉ sửa đúng file ghi trong brief riêng. Không sửa `docx_helpers.py`, `build_docx.py`, `render_diagrams.py`, `diagram_lib.py`, file của luồng khác, code sản phẩm, `bao-cao-do-an/slides/`.
- Giữ khung mục theo `templates.md`, giữ tên hàm helper và tham số style (`font_size`, `col_widths`, `align_cols`…). Được thêm/bớt hàng bảng, đoạn văn. Thêm hoặc bỏ hình/bảng thì đánh lại số trong file của mình và ghi vào báo lại mọi chỗ chương khác đang tham chiếu số đó.
- Chữ viết tắt lần đầu dùng phải có trong Danh mục từ viết tắt (`content/ch0_front.py`, luồng W1). Luồng khác ghi viết tắt mới vào báo lại.
- Không build docx, không render sơ đồ, không commit, không chạy docker, không đụng prod. Manager build, render và chụp ảnh giao diện.
- Máy là Mac (zsh, BSD userland). Python: `bao-cao-do-an/docx/.venv/bin/python`. Kiểm cú pháp:
  ```bash
  cd bao-cao-do-an/docx && .venv/bin/python -m py_compile <file> && .venv/bin/python -c "import sys; sys.path.insert(0,'.'); import content.<module>"
  ```
  Thêm kiểm nhanh bằng cách dựng riêng chương của bạn vào thư mục tạm (không ghi đè `Bao_cao_DATN_NexusMart.docx`):
  ```bash
  cd bao-cao-do-an/docx && .venv/bin/python -c "import sys; sys.path.insert(0,'.'); from docx_helpers import create_ptit_document, start_body_section; from content.<module> import <hàm build>; d=create_ptit_document(prompt_update_fields=False); start_body_section(d); <hàm build>(d); d.save('/private/tmp/claude-501/<tên luồng>.docx')"
  ```

## Báo lại (cuối phiên)

1. Bảng số liệu/sự thật đã sửa: file:dòng, cũ → mới, bằng chứng (file code hoặc lệnh).
2. Nội dung mới thêm (mục, tóm tắt một dòng, nguồn).
3. Hình/bảng thêm, bỏ hoặc đánh lại số, và tham chiếu chéo cần luồng khác sửa.
4. Chỗ còn nghi ngờ hoặc không xác minh được.
5. Viết tắt mới cần thêm vào danh mục (nếu không thuộc W1).
6. Output lệnh kiểm cú pháp và lệnh dựng thử.
