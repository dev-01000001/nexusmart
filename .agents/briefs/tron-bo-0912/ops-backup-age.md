CẤM: không đọc/ghi `~/nexusmart-prod/**` hay `~/nexusmart-prod-backups/**`; không chạy docker, docker compose, launchctl, systemctl; không commit. Chỉ sửa `tools/healthcheck/**` và `tools/backup/**`.

Bối cảnh: prod chạy trên Mac. launchd chạy `tools/backup/backup.sh --verify` lúc 02:30 mỗi ngày vào `~/nexusmart-prod-backups/daily`, và chạy `tools/healthcheck/prod_healthcheck.py` mỗi 5 phút bằng `/usr/bin/python3 -I` (Python 3.9). Health check hiện chỉ kiểm HTTP, docker, đĩa: backup ngừng chạy hay hỏng thì không ai biết. Bố cục thư mục backup (không cần mở thư mục thật): mỗi snapshot là thư mục tên `%Y%m%dT%H%M%SZ` (giờ UTC, ví dụ `20261211T134734Z`); `latest` là symlink tương đối trỏ tới tên một snapshot.

Việc:
1. **Sửa `backup.sh`**: hiện `ln -sfn "$TIMESTAMP" "${BACKUP_DIR}/latest"` (khoảng dòng 747) chạy TRƯỚC upload S3 và restore drill `--verify` (khoảng dòng 833), nên drill hỏng mỗi đêm thì `latest` vẫn tiến lên. Chuyển dòng `ln -sfn` xuống ngay trước `BACKUP_COMPLETED="true"`, để `latest` chỉ trỏ snapshot đã qua hết mọi bước (kể cả verify và upload). Giữ log "Snapshot complete" ở đâu cũng được. Đảm bảo retention vẫn không xoá snapshot vừa tạo.
2. **Thêm `check_backup_age(backup_dir, max_age_hours, now_ts)`** vào `prod_healthcheck.py`, cùng kiểu `check_disk` (trả list chuỗi lỗi tiếng Việt), gọi trong `run_once` cạnh disk:
   - Đọc `<backup_dir>/latest`, lấy tên thư mục đích, parse bằng `datetime.strptime(name, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)`.
   - Lỗi (không bao giờ coi là đạt): thiếu `latest`, symlink treo (đích không phải thư mục tồn tại), tên không parse được, tuổi > ngưỡng. Chuỗi lỗi ghi tuổi theo giờ (1 chữ số thập phân) và ngưỡng, ví dụ `backup: bản gần nhất 20261210T193000Z cách đây 31.0 giờ > ngưỡng 26 giờ`.
   - Cờ CLI `--backup-dir` (mặc định `~/nexusmart-prod-backups/daily`, giống các default prod khác để plist không phải sửa) và `--max-backup-age-hours` (float, mặc định 26). `run_once` nhận `backup_dir`/`max_backup_age_hours` làm tham số.
   - Test cũ gọi `run_once` KHÔNG được đọc thư mục backup thật của máy (máy này có `~/nexusmart-prod-backups` thật): sửa các test đó truyền thư mục tạm có snapshot mới, để test xanh trên máy có hay không có thư mục thật.
3. **Tương thích Python 3.9**: không `datetime.UTC`, không `fromisoformat` với chuỗi đuôi `Z`, không `match`, không `zip(strict=)`, không `X | Y` ngoài annotation.
4. **Test** (thư mục tạm, không đụng thư mục thật):
   - `test_prod_healthcheck.py`: snapshot mới → không lỗi; snapshot cũ hơn ngưỡng → lỗi có tuổi; thiếu `latest` → lỗi; symlink treo → lỗi; tên rác → lỗi; `run_once` trả 1 khi backup cũ dù HTTP/docker/đĩa khỏe.
   - `backup_test.py`: verify (restore drill) thất bại ⇒ thoát khác 0 VÀ `latest` vẫn trỏ snapshot cũ (theo mẫu `test_backup_mid_run_failure_exits_nonzero_and_preserves_latest`); lần chạy thành công vẫn cập nhật `latest`.
5. **README**: một dòng trong `tools/healthcheck/README.md` mô tả check mới và hai cờ; một dòng trong `tools/backup/README.md` nói `latest` chỉ đổi sau khi mọi bước (kể cả `--verify`) xong.

Lệnh phải xanh (dán output):
- `/usr/bin/python3 -I -m unittest discover -s tools/healthcheck -p 'test_*.py' -v`
- `/opt/homebrew/bin/python3 -I -m unittest discover -s tools/healthcheck -p 'test_*.py' -v`
- `/opt/homebrew/bin/python3 -I -m unittest discover -s tools/backup -p '*_test.py' -v`
- `PATH=/opt/homebrew/bin:$PATH make test-py`
- `/opt/homebrew/bin/bash -n tools/backup/backup.sh tools/backup/restore-drill.sh`, `shellcheck` nếu có.

Không commit. Báo diff stat, kết quả lệnh, phần chưa làm.
