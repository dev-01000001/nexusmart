# Bảng thuật ngữ và URL chuẩn — NexusMart (chốt 27/11/2026, bổ sung 12/12/2026)

Nguồn sự thật duy nhất cho đợt "thuật ngữ chuẩn". Mọi swarm làm theo bảng này. Gặp khái niệm chưa có trong bảng: chọn cách gọi
các nền tảng TMĐT Việt Nam đang dùng (Shopee Kênh Người Bán, Sapo, Haravan), ghi vào báo cáo cuối mục "Thuật ngữ tự chọn" để manager duyệt.

Hướng chung: **tiếng Việt chuẩn ngành TMĐT**, trang trọng, gọn, nhất quán. Không chuyển giao diện sang tiếng Anh. Thuật ngữ tiếng Anh
chỉ giữ khi đã là chuẩn ngành ở Việt Nam: `SKU`, `COD`, `VietQR`, `ZaloPay`, `Flash Sale`, `OTP`, `DNS`, `CSV`, `AI`, `Email`, `Website`; riêng báo cáo quản trị: `GMV`.

## 1. URL (slug tiếng Anh, theo chuẩn Shopify/Haravan/Sapo)

Đổi tên thư mục route trong `web/src/app`, mọi `href`, `router.push`, `redirect()`, `revalidatePath`, sitemap, middleware, link do backend
sinh ra. URL cũ **308** sang URL mới, giữ nguyên phần còn lại của path và query string, trên cả host gốc lẫn host site.

### Host site cửa hàng (`(site)/s/[host]`)
| Cũ | Mới |
|---|---|
| `/san-pham` | `/products` |
| `/san-pham/[slug]` | `/products/[slug]` |
| `/tim-kiem` | `/search` |
| `/flash-sale` | `/flash-sale` (giữ) |
| `/voucher` | `/vouchers` |
| `/gio-hang` | `/cart` |
| `/thanh-toan` | `/checkout` |
| `/thanh-toan/cho/[id]` | `/checkout/pending/[id]` |
| `/thanh-toan/mock-zalopay` | `/checkout/mock-zalopay` |
| `/don-hang` | `/orders` |
| `/don-hang/[id]` | `/orders/[id]` |
| `/tra-cuu-don-hang` | `/track-order` |
| `/tra-cuu-don` (trang alias) | bỏ trang, 308 → `/track-order` |
| `/tai-khoan` | `/account` |
| `/gioi-thieu` | `/about` |
| `/chinh-sach` | `/policies` |
| `/dang-nhap` | `/login` |
| `/dang-ky` | `/register` |
| `/quen-mat-khau` | `/forgot-password` |
| `/dat-lai-mat-khau` | `/reset-password` |

### Host gốc nền tảng (`(shop)`)
| Cũ | Mới |
|---|---|
| `/ve-nexusmart` | `/about` |
| `/tro-giup` | `/help` |
| `/cua-hang` | `/shops` |
| `/dang-nhap`, `/dang-ky`, `/quen-mat-khau`, `/dat-lai-mat-khau` | `/login`, `/register`, `/forgot-password`, `/reset-password` |
| `/gian-hang/[slug]`, `/san-pham/[slug]` (route 308 cũ sang site) | giữ nguyên route cũ; đích chuyển sang path mới của site (`/products/[slug]`) |

### Kênh người bán (`/seller`)
| Cũ | Mới |
|---|---|
| `/seller/san-pham` | `/seller/products` |
| `/seller/san-pham/moi` | `/seller/products/new` |
| `/seller/san-pham/[id]` | `/seller/products/[id]` |
| `/seller/don-hang`, `/seller/don-hang/[id]` | `/seller/orders`, `/seller/orders/[id]` |
| `/seller/tra-hang` | `/seller/returns` |
| `/seller/khuyen-mai` | `/seller/promotions` |
| `/seller/tai-chinh` | `/seller/finance` |
| `/seller/site` | giữ |
| `/seller/site/ten-mien` | `/seller/site/domains` |
| `/seller/site/xem-truoc` | `/seller/site/preview` |
| `/seller/chat` | giữ |
| `/seller/bao-cao-ai` | `/seller/ai-reports` |
| `/seller/ho-so` | `/seller/profile` |
| `/seller/tuong-tac` | `/seller/engagement` |

### Trang quản trị (`/admin`)
| Cũ | Mới |
|---|---|
| `/admin/gian-hang` | `/admin/shops` |
| `/admin/kiem-duyet` | `/admin/moderation` |
| `/admin/sites`, `/admin/flash-sale`, `/admin/audit-log` | giữ |
| `/admin/doi-soat` | `/admin/reconciliation` |
| `/admin/khieu-nai` | `/admin/disputes` |
| `/admin/cau-hinh` | `/admin/settings` |

### Giá trị query/hash
Giá trị tiếng Việt trong query (`?tab=dia-chi`, `?tab=voucher`…) và `#anchor` đổi sang tiếng Anh (`addresses`, `vouchers`…); vẫn nhận giá trị
cũ (map cũ → mới) để link cũ không hỏng. Không đổi route BFF `/api/*` và `/media/*` (đã tiếng Anh).

## 2. Thuật ngữ

| Không dùng | Dùng | Ghi chú |
|---|---|---|
| gian hàng, shop (trong câu chữ), Shop | **cửa hàng** | Danh từ duy nhất cho đơn vị bán. Giữ tên riêng trong dữ liệu mẫu. |
| site gian hàng, site bán hàng, site riêng, site công khai, Site | **website cửa hàng** (ngắn: **website**) | "Xem website", "Xuất bản website", "Tạm khóa website". |
| Site Studio | **Thiết kế website** (menu), **trình chỉnh sửa giao diện** (trong câu) | |
| danh bạ, danh bạ site/gian hàng | **danh sách cửa hàng** | |
| Cổng quản trị, Hệ thống quản trị | **Trang quản trị** | |
| Kênh người bán | **Kênh Người Bán** (giữ, viết hoa như Shopee) | |
| Mở gian hàng | **Mở cửa hàng** | |
| Hồ sơ gian hàng / Hồ sơ | **Hồ sơ cửa hàng** | |
| Duyệt gian hàng | **Duyệt cửa hàng** | |
| Duyệt sản phẩm | **Kiểm duyệt sản phẩm** | |
| Site gian hàng (menu admin) | **Website cửa hàng** | |
| Cấu hình sàn | **Cài đặt nền tảng** | |
| Nhật ký kiểm toán | **Nhật ký hoạt động** | |
| Đối soát & sổ cái | **Đối soát & sổ cái** (giữ) | |
| Tương tác | **Thông báo & đánh giá** | |
| sàn, Sàn NexusMart, phí sàn, hoa hồng sàn, voucher sàn | **nền tảng**, phí nền tảng, hoa hồng nền tảng, mã giảm giá của nền tảng | Ngoại lệ: nhãn kênh bán `MARKETPLACE` vẫn là "Sàn NexusMart". |
| Kênh bán "Site riêng" (`STOREFRONT`) | **Website cửa hàng** | |
| khách mua, người mua (giọng seller/admin) | **khách hàng** | Với chính người mua thì xưng "bạn". |
| Voucher, voucher (trong câu chữ) | **mã giảm giá** | Giữ `voucher` trong identifier/URL code. |
| Flash sale | **Flash Sale** | |
| hãng, hãng vận chuyển, hãng (trong "file hãng") | **đơn vị vận chuyển** | |
| Chờ hãng lấy hàng | **Chờ lấy hàng** | |
| Trả hàng (menu, tiêu đề) | **Trả hàng/Hoàn tiền** | |
| Đăng sản phẩm lên kệ, lên kệ | **đăng bán sản phẩm** | |
| tệp khách | **tập khách hàng** | |
| phí ship, ship, Freeship | **phí vận chuyển**, giao hàng, **Miễn phí vận chuyển** | |
| GPKD | **giấy phép kinh doanh** | Viết tắt chỉ được trong bảng hẹp, kèm tooltip. |
| Shop đã nhận, Shop từ chối | **Cửa hàng đã nhận**, **Cửa hàng từ chối** | |
| Báo cáo AI, Trợ lý AI, Tin nhắn, Tổng quan, Tài chính, Khuyến mãi, Đơn hàng, Sản phẩm, Tồn kho, SKU, Vận đơn, Thu hộ COD, Bản nháp, Xuất bản, Tên miền riêng | **giữ** | Đã chuẩn. |

### Bổ sung đã duyệt (28/11, từ "Thuật ngữ tự chọn" của các swarm)
| Không dùng | Dùng |
|---|---|
| mã ưu đãi | **mã giảm giá** |
| Site Studio (trong câu), block / block con | **trình chỉnh sửa giao diện**; **thành phần** / **thành phần con** (khối = section) |
| PDP, SP, SĐT, STK, HSD, SL, VD (viết tắt trên nhãn) | **trang chi tiết sản phẩm**, **sản phẩm**, **số điện thoại**, **số tài khoản**, **hạn sử dụng**, **số lượng**, **ví dụ** |
| WCAG (nhãn trạng thái) | **đạt chuẩn tương phản** |
| đặt đơn, chốt đơn | **đặt hàng** |
| tính cước, cước vận chuyển, phí giao hàng (khách hàng thấy) | **phí vận chuyển**; riêng nhãn vận đơn in: **Cước phí** |
| 200k, 300k | **200.000₫**, **300.000₫** |
| Escrow | **ký quỹ** (tiền ký quỹ) |
| Maker–Checker | **phê duyệt 2 người** |
| Trên sàn / file hãng (đối soát) | **trên hệ thống** / **tệp đơn vị vận chuyển** |
| Yêu cầu đổi trả (luồng) | **yêu cầu trả hàng/hoàn tiền**; giữ "Chính sách đổi trả" (tên chính sách chuẩn ngành) |
| Chép / Đã chép | **Sao chép** / **Đã sao chép** |

### Bổ sung đã duyệt (12/12, phiên 5 `cau-chu`, nguồn ở `docs/research/cau-chu/de-xuat.md` §3)
| Khái niệm / Không dùng | Dùng |
|---|---|
| Ngành hàng, Nhóm sản phẩm | **Danh mục** (phân loại của nền tảng, gắn hoa hồng) · **Bộ sưu tập** (nhóm do cửa hàng tự tạo) |
| Phân loại / Tùy chọn / Biến thể / Thuộc tính lẫn nhau | Người bán, quản trị: **Biến thể**. Người mua: **Phân loại** |
| size, Size (trong câu chữ) | **kích cỡ**; màu: **màu** |
| xác thực / xác minh lẫn nhau | **Xác thực**: email, số điện thoại, mã OTP. **Xác minh**: giấy tờ, tên miền, chủ sở hữu |
| Hoàn thành (trạng thái đơn) | **Hoàn tất** cho trạng thái đơn; **hoàn thành** chỉ cho bước, nhiệm vụ |
| In nhãn, Nhãn vận đơn | **In vận đơn**, **phiếu vận đơn** |
| Chat, Trò chuyện (menu, nút) | **Tin nhắn** (menu), **Nhắn tin cho cửa hàng** (nút), **hội thoại** (một chuỗi trao đổi) |
| tạm ngưng | **tạm ngừng**. **Tạm khóa** = chế tài của quản trị, **Tạm nghỉ** = cửa hàng tự nghỉ |
| VNĐ, VND (trong câu), 450k₫ | **199.000₫** (₫ liền sau số). Nhãn ô nhập: `(₫)`. Ngoại lệ: nhãn trục biểu đồ được viết gọn (`450k₫`, `1,2tr₫`) |
| ngày giờ nhiều kiểu | **14:35, 12/12/2026** ở cả web và email |
| ví điện tử ZaloPay | **Ví ZaloPay** |
| đối tác vận chuyển | **đơn vị vận chuyển** |
| Trợ lý AI | **Trợ lý AI**, **câu hỏi thường gặp**, **phiếu hỗ trợ** (không "yêu cầu hỗ trợ"), **giờ làm việc**; mức giọng **Trang trọng** (mặc định) / **Thân thiện** |
| chuyển cho người bán (hội thoại) | **chuyển cho nhân viên cửa hàng** |
| tập khách hàng | **giữ** (Shopify bản Việt dùng "tệp khách hàng", không theo) |
| tag (khách hàng) | **nhãn** ("Nhãn", "Lọc theo nhãn", "Chưa gắn nhãn nào."). Không còn xung đột vì vận đơn đã dùng "vận đơn", không dùng "nhãn" |
| Lý do hủy đơn (cửa hàng chọn) | "Hết hàng", "Khách hàng yêu cầu hủy", "Không liên lạc được khách hàng", "Sai giá hoặc sai thông tin sản phẩm", "Lý do khác" |
| Danh sách khách hàng (menu) · Thông báo & đánh giá (menu) · Hồ sơ cửa hàng (menu) | **Khách hàng** · **Đánh giá** (thông báo chuyển sang nút chuông) · **Cài đặt** (tiêu đề trang: **Cài đặt cửa hàng**). Thay hàng "Tương tác" và "Hồ sơ cửa hàng" ở §2 |
| Trả lời tự động khi ngoại tuyến | **Lời chào tự động** (gửi cho mọi hội thoại mới) |
| SEO, SEO trang chủ, Tiêu đề SEO, Mô tả SEO | **Tối ưu tìm kiếm** (menu, nhãn: "Tối ưu tìm kiếm trang chủ"); ô nhập: **Tiêu đề tìm kiếm**, **Mô tả tìm kiếm**. Chỉ được ghi "(SEO)" trong câu mô tả, không đưa vào menu, tiêu đề hay nhãn |
| Yêu cầu trả hàng về (nút của cửa hàng) | **Yêu cầu gửi hàng về** (nút); câu đầy đủ để trong hộp thoại |

Chính tả: đặt dấu kiểu cũ thống nhất — **hủy, xóa, khóa, hóa, thủy, lũy** (không "huỷ, xoá, khoá, hoá").

## 3. Giọng văn

- Cách viết câu chi tiết (xưng hô, câu báo lỗi, trạng thái trống, hộp xác nhận, toast, tiền, ngày giờ, email): `docs/research/cau-chu/giong-van.md` (duyệt 12/12).
- Trang trọng, trung tính, ngắn. Không "nhé, nha, ạ, nè, ơi, xịn, chốt đơn, lên đơn". Không "Bạn vui lòng" → "Vui lòng".
  Ngoại lệ (duyệt 12/12): câu trả lời của Trợ lý AI ở mức giọng "Thân thiện" do cửa hàng chọn được dùng "ạ" hoặc "nhé" cuối câu, tối đa một lần mỗi câu trả lời. Chữ trên giao diện vẫn theo luật này.
- Thông báo lỗi = vấn đề + cách xử lý: "Không thể tải ảnh lên. Vui lòng thử lại sau." / "Mất kết nối mạng. Vui lòng kiểm tra và thử lại."
  Không xin lỗi dài dòng, không đổ lỗi người dùng.
- Nút là động từ ngắn: "Lưu", "Hủy", "Xóa", "Xuất bản", "Tạo vận đơn". Không "Bấm vào đây".
- Viết hoa kiểu câu (chỉ chữ đầu và tên riêng): "Thêm sản phẩm mới", không "Thêm Sản Phẩm Mới". Tên riêng chức năng giữ hoa: Kênh Người Bán,
  Flash Sale.
- "bấm"/"nhấn" trong hướng dẫn → "chọn" (vd "chọn **Xuất bản**").
- Văn quảng cáo trang chủ nền tảng: giọng SaaS chuyên nghiệp, không ẩn dụ chợ búa ("chung kệ", "lên kệ", "tệp khách").
- Giữ nguyên dấu ba chấm hiện có (`...`), không đổi hàng loạt sang `…`.
- Không lộ thuật ngữ kỹ thuật nội bộ với người mua (JWT, HMAC, saga, Redis, sandbox, optimistic locking) — luật cũ vẫn giữ.

## 4. Không được đổi

- Dữ liệu mẫu: tên sản phẩm, tên cửa hàng mẫu, trục phân loại mẫu ("Màu men", "Quy cách", "Bộ 7 món"), địa chỉ mẫu.
- Identifier, tên biến, key JSON, enum, tên route `/api/*`, tên file không phải route.
- Danh sách từ khóa dùng để **nhận diện** đầu vào: guardrail/prompt-injection của assistant, moderation (`services/product/internal/moderation`),
  chuẩn hóa tìm kiếm (`textnorm`, `search`), parser lý do trả hàng. Chỉ đổi chuỗi **xuất ra** cho người dùng.
- Migration đã merge (forward-only). Dữ liệu cũ trong DB chứa URL cũ được xử lý bằng 308, không viết migration sửa dữ liệu.
