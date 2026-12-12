# Prompt cho từng phiên: vòng chỉnh sau buổi trình bày 12/12/2026

Mỗi khối dưới đây là một prompt hoàn chỉnh, dán vào một phiên Claude Code mới mở ở repo này. Quy ước chung (5 bước, worktree, khoá stack, sở hữu file, nguồn tham chiếu) nằm ở `COMMON.md` cùng thư mục, nên prompt chỉ ghi phần riêng của từng khu.

## Thứ tự chạy

- **Mở cùng lúc được cả 5 phiên.** Bước 1–4 chỉ ghi vào `docs/research/<khu>/` nên các phiên không giẫm lên nhau. Cố chạy bước 1 (chụp hiện trạng) của mọi phiên trước khi có phiên nào nạp nhánh mới lên stack audit.
- **Duyệt phiên 5 (câu chữ) sớm nhất**, vì hướng dẫn giọng văn của phiên này được các phiên khác dùng.
- **Thực hiện (bước 5):**
  - Phiên 1, 2 và 3 chạy song song được, vì sở hữu file khác nhau.
  - Phiên 4 chạy sau khi phiên 1 merge, nếu phải sửa phần render section.
  - Phiên 6 chạy sau phiên 3, vì dùng component do phiên 3 giữ.
  - Phiên 5 rà lại toàn bộ chữ ở cuối vòng.
- **Muốn phiên xem tận mắt Shopify admin, theme editor của Shopify hay Shopee Kênh Người Bán** thì đăng nhập sẵn trong Chrome (ví dụ một store dùng thử Shopify), rồi thay dòng `Truy cập:` trong prompt thành "Được dùng Chrome đã đăng nhập: <tài khoản nào>". Đáng làm nhất cho phiên 1 và phiên 2.
- Dòng `Góp ý sau buổi trình bày:` dùng để dán nhận xét của giảng viên cho phần đó. Không có nhận xét thì xoá dòng.

---

## Phiên 1: Trình sửa giao diện website cửa hàng

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: trinh-sua-website. Dừng ở bước 4 để chờ tôi duyệt.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: người bán không rành kỹ thuật tự sửa giao diện website cửa hàng mình dễ như dùng theme editor của Shopify. Các việc thường làm phải nhanh và khó làm sai: đổi logo, banner, màu, font; thêm, ẩn và sắp xếp khối trên trang; sửa menu; xem trước trên di động; xuất bản và quay lại bản cũ.

Hiện trạng cần đọc:
- /seller/site có 7 tab: Mẫu giao diện, Tuỳ chỉnh (theme và sections), Điều hướng, SEO, Mã JSON, Tên miền, Phiên bản. Router tab ở web/src/app/(seller)/seller/site/page.tsx.
- Code chính: web/src/features/seller/site/SellerSiteEditorClient.tsx (~106 KB), SectionEditorPanel.tsx (~75 KB), siteEditorUtils.ts. Khung xem trước: SitePreviewFrame.tsx và SitePreviewContent.tsx.
- Trang tĩnh ở /seller/site/pages, tên miền ở /seller/site/domains. Dữ liệu site lưu ở services/user. Kiểu dữ liệu ở web/src/lib/site/types.ts.
- Nghiên cứu cũ: docs/research/sites/shopify.md.

Nghiên cứu, Shopify trước, chạy một agy ux-researcher cho mỗi nền tảng:
- Shopify theme editor (Online Store 2.0, theme Horizon và Dawn):
  - Bố cục 3 cột: cây section theo trang ở trái (nhóm header, template, footer), xem trước ở giữa, cài đặt ở phải. Chuyển giữa các trang (trang chủ, sản phẩm, danh mục, giỏ hàng) ở đâu.
  - Bấm vào xem trước để chọn section. Thêm section hoặc khối từ thư viện có ảnh minh hoạ. Kéo thả, ẩn, nhân bản, xoá.
  - Undo/redo, lưu và xuất bản, xem trước desktop/di động/toàn màn hình.
  - Theme settings: bảng màu (color schemes), chữ, nút, logo, favicon, mạng xã hội.
  - Vòng đời theme: thư viện theme, thử theme trước khi xuất bản, bản nháp, đổi theme mà giữ nội dung, lịch sử phiên bản.
  - Các mục khác trong Online Store: Pages, Navigation (menu nhiều cấp, kéo thả), Preferences (tiêu đề và mô tả SEO, ảnh chia sẻ), Domains (luồng kết nối, kiểm tra DNS).
  - Chỉnh sửa bằng AI (khối do AI tạo, Sidekick): chỉ ghi nhận, và chỉ đề xuất nếu làm được rẻ.
- Shopee "Trang trí shop": module kéo thả, mẫu có sẵn, hẹn lịch, ưu tiên di động.
- Trình sửa giao diện của Haravan và Sapo. Wix và Squarespace: họ làm gì để người bán không làm vỡ bản di động.

Câu hỏi phải trả lời trong de-xuat.md:
- Có nên gộp 7 tab thành bố cục 3 cột như Shopify không?
- Có nên giấu tab "Mã JSON" khỏi người bán thường (Shopify để code sau mục "Edit code") không?
- Lần đầu mở trình sửa thì người bán thấy gì?
- Đếm số click của 6 việc thường làm, trước và sau khi sửa.

Ràng buộc:
- Hợp đồng UI ở .agents/briefs/ui-unify/contract.md (theme chỉ khác màu nhấn, font, sáng/tối) mặc định giữ nguyên. Nếu cần nới thì hỏi tôi ở bước 4, không tự nới.
- Xem trước phải dùng chung bộ render với site thật.
- Site đã lưu vẫn phải mở được: đổi schema thì viết migration forward-only theo skill add-migration. Đổi API thì sửa proto trước, rồi cập nhật docs/contracts.md.
```

---

## Phiên 2: Cấu hình trợ lý AI

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: tro-ly-ai. Dừng ở bước 4 để chờ tôi duyệt.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: người bán cấu hình được trợ lý AI trên website cửa hàng của mình đủ sâu, như các công cụ trợ lý AI cho shop đang làm. Quản trị sàn có công cụ để giám sát.

Hiện trạng cần đọc:
- Cấu hình theo cửa hàng chỉ có một trường suggest_reply_enabled (GetShopSettings/UpdateShopSettings trong proto/nexusmart/assistant/v1/assistant.proto). Khối cài đặt nằm lẫn trong hồ sơ cửa hàng (web/src/app/(seller)/seller/profile/SellerProfileClient.tsx).
- Trình sửa website có công tắc layout.slots.assistant để bật/tắt trợ lý trên site.
- Công cụ AI của người bán: viết mô tả sản phẩm, gợi ý trả lời, báo cáo AI (/seller/ai-reports).
- Quản trị: tài liệu chính sách (/admin/policies) và thống kê chất lượng.
- Widget người mua: web/src/features/assistant/SiteAssistantWidget.tsx và web/src/features/site/SiteSupportDock.tsx.
- Service: services/assistant (prompt hiện ở prompt_v5, guardrail, retriever, tools). Bộ chấm: evals/assistant.

Nghiên cứu, chạy một agy ux-researcher cho mỗi nền tảng:
- Shopify: Shopify Inbox (lời chào, câu trả lời nhanh và câu hỏi thường gặp, giờ hoạt động, gợi ý trả lời bằng AI, cài đặt nút chat: màu, vị trí, câu hỏi gợi ý); ứng dụng Knowledge Base cho AI agent (nếu có); Shopify Magic và Sidekick.
- Shopee: trợ lý và chatbot trong Shopee Chat, tin nhắn tự động, câu hỏi thường gặp, tự trả lời khi người bán vắng mặt.
- Chatbot AI của Sapo và Haravan.
- Intercom Fin, Gorgias AI Agent, Tidio Lyro: nguồn kiến thức, giọng điệu, hướng dẫn hành vi (guidance), quy tắc chuyển cho người thật, khu chạy thử, xem lại hội thoại, chỉ số (tỉ lệ tự giải quyết, tỉ lệ chuyển người).

de-xuat.md phải trả lời:
- Có nên đưa cấu hình ra một trang "Trợ lý AI" riêng trong Kênh Người Bán không?
- Người bán chỉnh được gì:
  - tên, lời chào, giọng điệu;
  - kiến thức riêng của cửa hàng: câu hỏi thường gặp, chính sách giao hàng và đổi trả, bảng size;
  - câu hỏi gợi ý hiện trên widget;
  - khi nào chuyển sang chat với người bán (giờ làm việc, khách yêu cầu, chủ đề nhạy cảm);
  - khu chạy thử trước khi bật;
  - xem lại hội thoại và chỉ số.
- Quản trị sàn cần thêm gì: giới hạn, giám sát, phiên bản prompt.

Ràng buộc bắt buộc:
- Mọi chữ người bán nhập đều thành đầu vào của model, nên phải coi là dữ liệu không tin cậy: đi qua guardrail chống prompt injection, giới hạn độ dài, lọc từ cấm bằng pkg/common/moderation.
- Không cấu hình nào được cho tool thêm quyền: tool vẫn chạy bằng JWT của người dùng.
- Thứ tự sửa: proto, rồi make proto, rồi docs/contracts.md, rồi migration assistant 000006_ (theo skill add-rpc và add-migration).
- make eval-assistant phải xanh (100 ca + 36 ca injection). Thêm ca kiểm tra cho cấu hình mới, ví dụ người bán chèn lệnh vào câu hỏi thường gặp.
- Chạy security-review và security-audit trước khi nghiệm thu. Đọc skill claude-api trước khi sửa phần gọi model.
- Không sửa .env của prod.
```

---

## Phiên 3: Kênh Người Bán

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: kenh-nguoi-ban. Dừng ở bước 4 để chờ tôi duyệt.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: UI/UX của Kênh Người Bán đạt chuẩn của Shopify admin, đồng thời quen tay với người bán đã dùng Shopee. Ưu tiên các việc hằng ngày:
- xử lý đơn;
- đăng và sửa sản phẩm, tồn kho;
- khuyến mãi và voucher;
- tin nhắn;
- trả hàng;
- tài chính;
- trang tổng quan.

Phạm vi:
- Toàn bộ /seller/*, trừ /seller/site (phiên 1) và phần trợ lý AI (phiên 2).
- Phiên này là chủ sở hữu duy nhất của web/src/components/{app,ui} và web/src/styles/ui.css. Đề xuất cho các phần dùng chung này từ phiên 1, 2, 4 và 6 sẽ chuyển về đây.

Hiện trạng cần đọc: web/src/features/seller/**, web/src/components/app/ (AppShell, IndexTable, PageHeader, SaveBar, SetupGuide, MetricStrip, DetailLayout) và skill design-system.

Nghiên cứu, chạy một agy ux-researcher cho mỗi nền tảng:
- Shopify admin và Polaris:
  - bố cục trang, menu trái, tìm kiếm toàn cục;
  - bảng danh sách: lọc, sắp xếp, chọn nhiều để làm hàng loạt, lưu chế độ xem;
  - trang chi tiết 2 cột, thanh lưu theo ngữ cảnh, trạng thái trống, setup guide ở trang chủ, toast, phím tắt;
  - cách Shopify làm cho di động.
- Shopee Kênh Người Bán:
  - luồng xử lý đơn: chờ xác nhận, chờ lấy hàng, in phiếu giao hàng hàng loạt;
  - đăng sản phẩm có chấm chất lượng nội dung;
  - trang dữ liệu bán hàng;
  - cách Shopee chia menu.
- Trang quản trị của Sapo và Haravan.

de-xuat.md phải có:
- Số click của 5 việc hằng ngày, trước và sau khi sửa.
- Danh sách trang danh sách còn thiếu lọc, tìm, sắp xếp hoặc trạng thái trống.
- Đề xuất menu: có gộp hay đổi tên mục nào không, có đối chiếu với Shopify và Shopee.
- Những chỗ ở 390 px không dùng được.

Ràng buộc:
- Hợp đồng UI mặc định giữ nguyên. Nếu cần nới thì hỏi tôi ở bước 4.
- Dữ liệu người bán lọc theo shop_id lấy từ claims.
- Tiền là int64 VND.
- Không bỏ tính năng đang có mà chưa hỏi tôi.
```

---

## Phiên 4: Website cửa hàng (luồng người mua)

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: website-cua-hang. Dừng ở bước 4 để chờ tôi duyệt.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: luồng mua trên website cửa hàng (/s/[host]) đạt chuẩn của theme Shopify và quen với người mua Việt đã dùng Shopee. Luồng gồm: trang chủ, danh mục và bộ lọc, tìm kiếm, trang sản phẩm, giỏ hàng, thanh toán, tài khoản, đơn hàng, theo dõi đơn, voucher, flash sale.

Phạm vi:
- web/src/app/(site)/** và các trang trong web/src/features/{site,product,checkout,commerce,account,search,chat}.
- Phần render section (SiteRenderer, SiteContentBlocks, SiteChrome, web/src/lib/site) do phiên 1 giữ. Trợ lý AI do phiên 2 giữ.

Nghiên cứu, chạy một agy ux-researcher cho mỗi nền tảng:
- Demo theme Dawn và Horizon trên themes.shopify.com, xem ở cả desktop và di động:
  - lọc và sắp xếp danh mục;
  - trang sản phẩm: chọn biến thể, thư viện ảnh, bảng size, mua ngay và thêm vào giỏ, thanh thêm vào giỏ dính đáy trên di động;
  - giỏ hàng dạng ngăn kéo hay trang riêng;
  - thanh toán một trang;
  - tài khoản khách đăng nhập bằng OTP;
  - trang trạng thái đơn hàng.
- Shopee (shopee.vn và app): voucher của shop, flash sale, đánh giá có ảnh, chat với shop, theo dõi đơn, cách hiện phí vận chuyển.
- Hướng dẫn của Baymard cho trang sản phẩm, giỏ hàng, thanh toán và di động.
- Nghiên cứu Coolmate cũ ở .taste-skill/research/.

de-xuat.md phải có:
- Số bước từ trang chủ đến lúc đặt hàng xong, trước và sau khi sửa, trên 390 px và 1440 px.
- Danh sách trạng thái trống, trạng thái lỗi và lúc đang tải chưa có hướng dẫn.
- Những chỗ người mua phải đoán (phí ship, thời gian giao, lý do voucher không dùng được).

Ràng buộc:
- Không còn sàn chung; BFF không bao giờ gửi MARKETPLACE.
- Giá hiển thị theo web/src/features/site/cardPricing.ts (đã tính flash sale).
- Hợp đồng UI mặc định giữ nguyên. Nếu cần nới thì hỏi tôi ở bước 4.
- Không đụng dữ liệu demo trên prod (đơn COD, hội thoại chat).
```

---

## Phiên 5: Câu chữ và thuật ngữ

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: cau-chu. Dừng ở bước 4 để chờ tôi duyệt. Phần giọng văn của phiên này nên xong sớm nhất, vì các phiên khác dùng.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: toàn bộ chữ trên NexusMart cùng một giọng văn, dùng thuật ngữ chuẩn ngành thương mại điện tử Việt Nam, không nghe như máy dịch hay AI viết. Áp dụng cho người mua, người bán và quản trị.

Phạm vi:
- Phiên này là chủ sở hữu duy nhất của .agents/briefs/thuat-ngu-chuan/glossary.md.
- Bước 5 chỉ sửa phần không phiên nào giữ: trang nền tảng (shop) (giới thiệu, danh sách cửa hàng), đăng nhập, đăng ký, quên mật khẩu, mẫu email và thông báo (services/notification), câu báo lỗi backend trả cho người dùng.
- Cuối vòng, sau khi các phiên khác merge, rà toàn bộ một lượt.

Nghiên cứu, chạy một agy ux-researcher cho mỗi nguồn:
- Shopify admin bản tiếng Việt (kiểm tra có không, và help.shopify.com/vi): Shopify gọi bằng tiếng Việt thế nào các khái niệm Products, Orders, Fulfillment, Discounts, Online Store, Themes, Collections, Customers, Payouts.
- Hướng dẫn nội dung của Polaris: giọng văn, chữ trên nút, câu báo lỗi, trạng thái trống, hộp xác nhận.
- Shopee Kênh Người Bán và app người mua bằng tiếng Việt.
- Sapo và Haravan: thuật ngữ mà người bán Việt đã quen.

Sản phẩm:
- docs/research/cau-chu/giong-van.md, dài tối đa 2 trang. Gồm: xưng hô với người mua và với người bán, giọng văn, cách viết nút, câu báo lỗi (chuyện gì xảy ra và người dùng làm gì tiếp), trạng thái trống, hộp xác nhận, cách viết số, tiền, ngày giờ. Mỗi quy tắc có một ví dụ đúng và một ví dụ sai lấy từ chính app.
- Bảng cập nhật glossary.md: thuật ngữ đổi, thuật ngữ thêm, mỗi dòng ghi nguồn đối chiếu.
- Danh sách chữ cần sửa theo file, chia theo phiên sở hữu.

Đo khi nghiệm thu:
- rg không còn thuật ngữ đã bị loại.
- 0 chữ tiếng Anh lọt ra UI, trừ tên riêng.
- Mọi câu báo lỗi đều nói rõ chuyện gì xảy ra và người dùng làm gì tiếp.
- Chạy skill dslop trên phần đã sửa nếu máy có. Không có thì rà tay theo giong-van.md.
```

---

## Phiên 6 (tuỳ chọn): Trang quản trị sàn

```text
Đọc .agents/briefs/sau-trinh-bay-1212/COMMON.md và làm đúng 5 bước trong đó. Khu: quan-tri. Dừng ở bước 4 để chờ tôi duyệt. Bước 5 chạy sau khi phiên 3 (kenh-nguoi-ban) merge, vì dùng component do phiên 3 giữ.

Góp ý sau buổi trình bày: <dán vào đây>
Truy cập: chỉ dùng nguồn công khai.

Mục tiêu: các màn quản trị sàn dùng thuận tay cho việc hằng ngày của 6 vai trò quản trị:
- duyệt cửa hàng và sản phẩm;
- kiểm duyệt từ khoá;
- khiếu nại và trả hàng;
- đối soát và chi trả;
- flash sale;
- cài đặt phí, hãng vận chuyển, phương thức thanh toán;
- nhật ký kiểm toán.

Phạm vi: /admin/* trừ phần trợ lý AI (phiên 2). Quyền đọc từ pkg/common/auth/capabilities.json.

Nghiên cứu, chạy một agy ux-researcher cho mỗi nguồn:
- Polaris: mẫu hàng đợi duyệt, bảng lọc, trang chi tiết có dòng thời gian.
- Shopee Kênh Người Bán phía vi phạm và khiếu nại, xem từ góc nhìn sàn.
- Hướng dẫn quản trị sàn (marketplace) công khai của Sapo và Haravan, nếu có.

de-xuat.md phải có: số click để xử lý xong một khiếu nại và để duyệt một cửa hàng, trước và sau khi sửa; các hàng đợi chưa có lọc, SLA hay thao tác hàng loạt.

Ràng buộc: giữ phân quyền theo vai trò; mọi thao tác quản trị vẫn ghi nhật ký kiểm toán.
```
