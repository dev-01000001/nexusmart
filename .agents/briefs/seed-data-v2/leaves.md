# Danh sách lá danh mục cấp 3 (`tools/seed/data/categories.json`)

Tổng cộng: **11** danh mục gốc, **43** danh mục cấp 2, **170** lá cấp 3 (trong đó 15 lá thời trang may mặc hiện có và 155 lá mở rộng cho 20 cửa hàng đa ngành và danh mục bổ trợ).

Mọi sản phẩm (cũ và mới) của 20 cửa hàng đa ngành phải gán `category_slug` vào đúng một `slug` trong bảng dưới đây. Nếu thiếu lá phù hợp, báo manager, không tự sửa `categories.json`.

## 1. Bảng toàn bộ 170 lá cấp 3

| # | `slug` | Tên danh mục lá | Đường dẫn cha (tên) | Đường dẫn cha (`slug`) | Hoa hồng hiệu lực (bps) |
|---|---|---|---|---|---|
| 1 | `cotton-compact` | Cotton Compact 220gsm | Thời trang > Áo thun | `thoi-trang / ao-thun` | 500 |
| 2 | `the-thao-dryfit` | Thể thao Dry-Fit | Thời trang > Áo thun | `thoi-trang / ao-thun` | 500 |
| 3 | `oversize-260gsm` | Oversize 260gsm | Thời trang > Áo thun | `thoi-trang / ao-thun` | 500 |
| 4 | `polo-pique` | Polo Pique mắt chim | Thời trang > Áo polo | `thoi-trang / ao-polo` | 550 |
| 5 | `polo-det-kim` | Polo dệt kim mịn | Thời trang > Áo polo | `thoi-trang / ao-polo` | 500 |
| 6 | `ao-khoac-gio` | Áo khoác gió gấp gọn | Thời trang > Áo khoác | `thoi-trang / ao-khoac` | 500 |
| 7 | `short-daily` | Short Daily 7 inch | Thời trang > Quần short | `thoi-trang / quan-short` | 500 |
| 8 | `short-chay-bo` | Short chạy bộ 5 inch | Thời trang > Quần short | `thoi-trang / quan-short` | 500 |
| 9 | `short-linen` | Short Linen pha Cotton | Thời trang > Quần short | `thoi-trang / quan-short` | 550 |
| 10 | `jogger-terry` | Jogger Nỉ chân cua | Thời trang > Quần jogger | `thoi-trang / quan-jogger` | 500 |
| 11 | `jogger-tech` | Jogger vải kỹ thuật | Thời trang > Quần jogger | `thoi-trang / quan-jogger` | 500 |
| 12 | `boxer-modal` | Boxer sợi Modal | Thời trang > Đồ lót | `thoi-trang / do-lot` | 500 |
| 13 | `brief-tre` | Brief sợi tre | Thời trang > Đồ lót | `thoi-trang / do-lot` | 550 |
| 14 | `tat-co-trung` | Tất cổ trung công sở | Thời trang > Tất & phụ kiện | `thoi-trang / tat-phu-kien` | 500 |
| 15 | `tat-the-thao` | Tất thể thao cổ thấp | Thời trang > Tất & phụ kiện | `thoi-trang / tat-phu-kien` | 500 |
| 16 | `giay-da-cong-so` | Giày da công sở | Thời trang > Giày dép | `thoi-trang / giay-dep` | 650 |
| 17 | `giay-luoi-boot-da` | Giày lười & Boot da | Thời trang > Giày dép | `thoi-trang / giay-dep` | 650 |
| 18 | `giay-the-thao-sneaker` | Giày thể thao & Sneaker vải | Thời trang > Giày dép | `thoi-trang / giay-dep` | 650 |
| 19 | `sandal-dep-thu-cong` | Sandal & Dép thủ công | Thời trang > Giày dép | `thoi-trang / giay-dep` | 650 |
| 20 | `phu-kien-cham-soc-giay` | Phụ kiện & Chăm sóc giày | Thời trang > Giày dép | `thoi-trang / giay-dep` | 650 |
| 21 | `tui-xach-tui-tote-da` | Túi xách & Túi tote da | Thời trang > Túi xách & Ví da | `thoi-trang / tui-vi-da` | 700 |
| 22 | `tui-deo-cheo-ba-lo-da` | Túi đeo chéo & Ba lô da | Thời trang > Túi xách & Ví da | `thoi-trang / tui-vi-da` | 700 |
| 23 | `vi-da-vi-dung-the` | Ví da & Ví đựng thẻ | Thời trang > Túi xách & Ví da | `thoi-trang / tui-vi-da` | 700 |
| 24 | `that-lung-da` | Thắt lưng da | Thời trang > Túi xách & Ví da | `thoi-trang / tui-vi-da` | 700 |
| 25 | `phu-kien-da-thu-cong` | Phụ kiện da thủ công | Thời trang > Túi xách & Ví da | `thoi-trang / tui-vi-da` | 700 |
| 26 | `nhan-bac` | Nhẫn bạc | Thời trang > Trang sức | `thoi-trang / trang-suc` | 900 |
| 27 | `day-chuyen-mat-bac` | Dây chuyền & Mặt dây bạc | Thời trang > Trang sức | `thoi-trang / trang-suc` | 900 |
| 28 | `lac-tay-lac-chan-bac` | Lắc tay, vòng tay & Lắc chân bạc | Thời trang > Trang sức | `thoi-trang / trang-suc` | 900 |
| 29 | `khuyen-tai-bac` | Khuyên tai bạc | Thời trang > Trang sức | `thoi-trang / trang-suc` | 900 |
| 30 | `charm-phu-kien-trang-suc` | Hạt charm & Chăm sóc trang sức | Thời trang > Trang sức | `thoi-trang / trang-suc` | 900 |
| 31 | `bat-dia-gom-su` | Bát đĩa gốm sứ | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 32 | `coc-ly-binh-nuoc-gom-su` | Cốc, ly & Bình rót gốm sứ | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 33 | `bo-am-chen-pha-tra` | Bộ ấm chén pha trà | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 34 | `hu-dung-gia-vi-bao-quan` | Hũ đựng trà, gia vị & Thực phẩm | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 35 | `noi-chao-dung-cu-nau-an` | Nồi chảo & Dụng cụ nấu ăn | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 36 | `dung-cu-so-che-lam-banh` | Dụng cụ sơ chế & Làm bánh | Nhà cửa & Đời sống > Gốm sứ & Đồ bếp | `nha-cua-doi-song / gom-su-do-bep` | 500 |
| 37 | `den-ban-den-trang-tri` | Đèn bàn & Đèn trang trí | Nhà cửa & Đời sống > Trang trí nhà cửa | `nha-cua-doi-song / trang-tri-nha-cua` | 500 |
| 38 | `dong-ho-tranh-treo-tuong` | Đồng hồ & Tranh treo tường | Nhà cửa & Đời sống > Trang trí nhà cửa | `nha-cua-doi-song / trang-tri-nha-cua` | 500 |
| 39 | `hop-khay-dung-do-trang-tri` | Hộp & Khay đựng đồ trang trí | Nhà cửa & Đời sống > Trang trí nhà cửa | `nha-cua-doi-song / trang-tri-nha-cua` | 500 |
| 40 | `tam-lot-phu-kien-ban-an` | Tấm lót & Phụ kiện bàn ăn | Nhà cửa & Đời sống > Trang trí nhà cửa | `nha-cua-doi-song / trang-tri-nha-cua` | 500 |
| 41 | `nen-thom-khuech-tan-huong` | Nến thơm & Khuếch tán hương | Nhà cửa & Đời sống > Trang trí nhà cửa | `nha-cua-doi-song / trang-tri-nha-cua` | 500 |
| 42 | `ban-tra-ban-phu-go` | Bàn trà & Bàn phụ gỗ | Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ | `nha-cua-doi-song / do-go-noi-that-nho` | 500 |
| 43 | `ghe-don-ghe-tua-thu-cong` | Ghế đôn & Ghế tựa thủ công | Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ | `nha-cua-doi-song / do-go-noi-that-nho` | 500 |
| 44 | `ke-tu-go-nho` | Kệ & Tủ gỗ nhỏ | Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ | `nha-cua-doi-song / do-go-noi-that-nho` | 500 |
| 45 | `thot-khay-do-bep-go` | Thớt, khay & Đồ bếp gỗ | Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ | `nha-cua-doi-song / do-go-noi-that-nho` | 500 |
| 46 | `bo-chan-ga-goi` | Bộ chăn ga gối | Nhà cửa & Đời sống > Chăn ga gối nệm | `nha-cua-doi-song / chan-ga-goi-nem` | 550 |
| 47 | `chan-men-phu-giuong` | Chăn & Mền phủ giường | Nhà cửa & Đời sống > Chăn ga gối nệm | `nha-cua-doi-song / chan-ga-goi-nem` | 550 |
| 48 | `goi-ngu-vo-goi` | Gối ngủ & Vỏ gối | Nhà cửa & Đời sống > Chăn ga gối nệm | `nha-cua-doi-song / chan-ga-goi-nem` | 550 |
| 49 | `ga-trai-giuong-tam-bao-ve-nem` | Ga trải giường & Tấm bảo vệ nệm | Nhà cửa & Đời sống > Chăn ga gối nệm | `nha-cua-doi-song / chan-ga-goi-nem` | 550 |
| 50 | `phu-kien-lua-phong-ngu` | Phụ kiện lụa phòng ngủ | Nhà cửa & Đời sống > Chăn ga gối nệm | `nha-cua-doi-song / chan-ga-goi-nem` | 550 |
| 51 | `cay-canh-noi-that` | Cây cảnh nội thất | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 52 | `sen-da-xuong-rong` | Sen đá & Xương rồng | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 53 | `chau-cay-khay-trong` | Chậu cây & Khay trồng | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 54 | `hat-giong-cay-giong` | Hạt giống & Cây giống | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 55 | `dat-trong-phan-bon` | Đất trồng & Phân bón | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 56 | `dung-cu-lam-vuon` | Dụng cụ làm vườn | Nhà cửa & Đời sống > Cây cảnh & Làm vườn | `nha-cua-doi-song / cay-canh-lam-vuon` | 500 |
| 57 | `binh-hoa-lo-gom` | Bình hoa & Lọ gốm | Thủ công mỹ nghệ > Gốm sứ mỹ nghệ | `thu-cong-my-nghe / gom-su-my-nghe` | 500 |
| 58 | `lu-xong-tram-do-tho-gom` | Lư xông trầm & Đồ thờ gốm | Thủ công mỹ nghệ > Gốm sứ mỹ nghệ | `thu-cong-my-nghe / gom-su-my-nghe` | 500 |
| 59 | `tuong-gom-chan-nen-trang-tri` | Tượng gốm & Chân nến trang trí | Thủ công mỹ nghệ > Gốm sứ mỹ nghệ | `thu-cong-my-nghe / gom-su-my-nghe` | 500 |
| 60 | `chau-cay-gom-thu-cong` | Chậu cây gốm thủ công | Thủ công mỹ nghệ > Gốm sứ mỹ nghệ | `thu-cong-my-nghe / gom-su-my-nghe` | 500 |
| 61 | `gio-may-khay-may` | Giỏ mây & Khay mây | Thủ công mỹ nghệ > Mây tre đan | `thu-cong-my-nghe / may-tre-dan` | 500 |
| 62 | `hop-coi-sot-dung-do` | Hộp cói & Sọt đựng đồ | Thủ công mỹ nghệ > Mây tre đan | `thu-cong-my-nghe / may-tre-dan` | 500 |
| 63 | `tui-coi-tui-may-dan` | Túi cói & Túi mây đan | Thủ công mỹ nghệ > Mây tre đan | `thu-cong-my-nghe / may-tre-dan` | 500 |
| 64 | `met-tre-do-bep-may-tre` | Mẹt tre & Đồ bếp mây tre | Thủ công mỹ nghệ > Mây tre đan | `thu-cong-my-nghe / may-tre-dan` | 500 |
| 65 | `chau-coi-den-may-trang-tri` | Chậu cói & Đèn mây trang trí | Thủ công mỹ nghệ > Mây tre đan | `thu-cong-my-nghe / may-tre-dan` | 500 |
| 66 | `thiep-giay-thu-cong` | Thiệp & Giấy viết thư thủ công | Thủ công mỹ nghệ > Quà tặng thủ công | `thu-cong-my-nghe / qua-tang-thu-cong` | 500 |
| 67 | `con-dau-sap-phu-kien-thu-tin` | Con dấu sáp & Phụ kiện thư tín | Thủ công mỹ nghệ > Quà tặng thủ công | `thu-cong-my-nghe / qua-tang-thu-cong` | 500 |
| 68 | `hop-qua-bo-qua-thu-cong` | Hộp quà & Bộ quà thủ công | Thủ công mỹ nghệ > Quà tặng thủ công | `thu-cong-my-nghe / qua-tang-thu-cong` | 500 |
| 69 | `do-luu-niem-thu-cong` | Đồ lưu niệm thủ công | Thủ công mỹ nghệ > Quà tặng thủ công | `thu-cong-my-nghe / qua-tang-thu-cong` | 500 |
| 70 | `hai-san-kho` | Hải sản khô | Thực phẩm & Đồ uống > Đặc sản khô | `thuc-pham-do-uong / dac-san-kho` | 400 |
| 71 | `thit-kho-cha-bong` | Thịt khô & Chà bông | Thực phẩm & Đồ uống > Đặc sản khô | `thuc-pham-do-uong / dac-san-kho` | 400 |
| 72 | `mat-ong-do-ngam` | Mật ong & Đồ ngâm | Thực phẩm & Đồ uống > Đặc sản khô | `thuc-pham-do-uong / dac-san-kho` | 400 |
| 73 | `gia-vi-nong-san-kho` | Gia vị, mắm & Nông sản khô | Thực phẩm & Đồ uống > Đặc sản khô | `thuc-pham-do-uong / dac-san-kho` | 400 |
| 74 | `ca-phe-hat` | Cà phê hạt | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 75 | `ca-phe-bot` | Cà phê bột & Túi lọc | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 76 | `tra-xanh-tra-den` | Trà xanh, Ô Long & Hồng trà | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 77 | `tra-hoa-thao-moc` | Trà hoa & Thảo mộc | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 78 | `bot-tra-matcha-cacao` | Bột trà Matcha & Cacao | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 79 | `dung-cu-pha-che` | Dụng cụ pha chế | Thực phẩm & Đồ uống > Trà & Cà phê | `thuc-pham-do-uong / tra-ca-phe` | 400 |
| 80 | `hat-dinh-duong` | Hạt dinh dưỡng | Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt | `thuc-pham-do-uong / banh-keo-do-an-vat` | 400 |
| 81 | `trai-cay-say` | Trái cây sấy | Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt | `thuc-pham-do-uong / banh-keo-do-an-vat` | 400 |
| 82 | `banh-quy-ngu-coc` | Bánh quy & Thanh ngũ cốc | Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt | `thuc-pham-do-uong / banh-keo-do-an-vat` | 400 |
| 83 | `keo-mut-dac-san` | Kẹo & Mứt đặc sản | Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt | `thuc-pham-do-uong / banh-keo-do-an-vat` | 400 |
| 84 | `sua-rua-mat-tay-trang` | Sữa rửa mặt & Tẩy trang | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 85 | `nuoc-can-bang-tinh-chat` | Nước cân bằng & Tinh chất | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 86 | `kem-duong-am` | Kem dưỡng ẩm | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 87 | `kem-chong-nang` | Kem chống nắng | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 88 | `mat-na-tay-da-chet-mat` | Mặt nạ & Tẩy tế bào chết mặt | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 89 | `duong-moi-duong-mat` | Dưỡng môi & Dưỡng mắt | Sức khỏe & Làm đẹp > Chăm sóc da | `suc-khoe-lam-dep / cham-soc-da` | 600 |
| 90 | `xa-phong-sua-tam` | Xà phòng & Sữa tắm | Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc | `suc-khoe-lam-dep / cham-soc-co-the-toc` | 600 |
| 91 | `dau-goi-cham-soc-toc` | Dầu gội & Chăm sóc tóc | Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc | `suc-khoe-lam-dep / cham-soc-co-the-toc` | 600 |
| 92 | `duong-the-muoi-tam` | Tẩy tế bào chết, muối tắm & Dưỡng thể | Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc | `suc-khoe-lam-dep / cham-soc-co-the-toc` | 600 |
| 93 | `tinh-dau-thien-nhien` | Tinh dầu thiên nhiên | Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc | `suc-khoe-lam-dep / cham-soc-co-the-toc` | 600 |
| 94 | `xit-thom-sap-thom-thao-moc` | Xịt thơm & Sáp thơm thảo mộc | Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc | `suc-khoe-lam-dep / cham-soc-co-the-toc` | 600 |
| 95 | `vitamin-khoang-chat` | Vitamin & Khoáng chất | Sức khỏe & Làm đẹp > Thực phẩm bổ sung | `suc-khoe-lam-dep / thuc-pham-bo-sung` | 600 |
| 96 | `collagen-ho-tro-lam-dep` | Collagen & Hỗ trợ làm đẹp | Sức khỏe & Làm đẹp > Thực phẩm bổ sung | `suc-khoe-lam-dep / thuc-pham-bo-sung` | 600 |
| 97 | `thao-duoc-bo-sung-dinh-duong` | Thảo dược & Bổ sung dinh dưỡng | Sức khỏe & Làm đẹp > Thực phẩm bổ sung | `suc-khoe-lam-dep / thuc-pham-bo-sung` | 600 |
| 98 | `son-moi` | Son môi | Sức khỏe & Làm đẹp > Trang điểm | `suc-khoe-lam-dep / trang-diem` | 800 |
| 99 | `trang-diem-nen` | Trang điểm nền | Sức khỏe & Làm đẹp > Trang điểm | `suc-khoe-lam-dep / trang-diem` | 800 |
| 100 | `trang-diem-mat` | Trang điểm mắt | Sức khỏe & Làm đẹp > Trang điểm | `suc-khoe-lam-dep / trang-diem` | 800 |
| 101 | `ma-hong-tao-khoi` | Má hồng & Tạo khối | Sức khỏe & Làm đẹp > Trang điểm | `suc-khoe-lam-dep / trang-diem` | 800 |
| 102 | `dung-cu-trang-diem` | Dụng cụ trang điểm | Sức khỏe & Làm đẹp > Trang điểm | `suc-khoe-lam-dep / trang-diem` | 800 |
| 103 | `cap-sac-cu-sac` | Cáp sạc & Củ sạc | Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính | `dien-tu-phu-kien / phu-kien-dien-thoai-may-tinh` | 300 |
| 104 | `pin-sac-du-phong-de-sac` | Pin sạc dự phòng & Đế sạc | Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính | `dien-tu-phu-kien / phu-kien-dien-thoai-may-tinh` | 300 |
| 105 | `ban-phim-chuot` | Bàn phím & Chuột máy tính | Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính | `dien-tu-phu-kien / phu-kien-dien-thoai-may-tinh` | 300 |
| 106 | `bo-chuyen-doi-luu-tru` | Bộ chuyển đổi & Lưu trữ | Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính | `dien-tu-phu-kien / phu-kien-dien-thoai-may-tinh` | 300 |
| 107 | `gia-do-den-ban-phu-kien` | Giá đỡ, đèn bàn & Phụ kiện máy tính | Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính | `dien-tu-phu-kien / phu-kien-dien-thoai-may-tinh` | 300 |
| 108 | `tai-nghe-chup-tai` | Tai nghe chụp tai | Điện tử & Phụ kiện > Thiết bị âm thanh | `dien-tu-phu-kien / thiet-bi-am-thanh` | 300 |
| 109 | `tai-nghe-nhet-tai-khong-day` | Tai nghe nhét tai không dây | Điện tử & Phụ kiện > Thiết bị âm thanh | `dien-tu-phu-kien / thiet-bi-am-thanh` | 300 |
| 110 | `loa-di-dong-loa-de-ban` | Loa di động & Loa để bàn | Điện tử & Phụ kiện > Thiết bị âm thanh | `dien-tu-phu-kien / thiet-bi-am-thanh` | 300 |
| 111 | `micro-phu-kien-thu-am` | Micro & Phụ kiện thu âm | Điện tử & Phụ kiện > Thiết bị âm thanh | `dien-tu-phu-kien / thiet-bi-am-thanh` | 300 |
| 112 | `am-sieu-toc-binh-thuy-dien` | Ấm siêu tốc & Bình thủy điện | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 113 | `may-xay-may-ep-trai-cay` | Máy xay & Máy ép trái cây | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 114 | `may-pha-ca-phe-do-uong` | Máy pha cà phê & Đồ uống | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 115 | `may-nuong-lo-nuong-noi-chien` | Máy nướng, lò nướng & Nồi chiên | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 116 | `may-tron-bot-danh-trung` | Máy trộn bột & Đánh trứng | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 117 | `noi-dien-bep-dien-mini` | Nồi điện & Bếp điện mini | Điện tử & Phụ kiện > Gia dụng điện nhỏ | `dien-tu-phu-kien / gia-dung-dien-nho` | 300 |
| 118 | `do-an-dam-binh-uong` | Đồ ăn dặm & Bình uống cho bé | Mẹ & Bé > Đồ dùng cho bé | `me-va-be / do-dung-cho-be` | 450 |
| 119 | `khan-tam-chan-xo-be` | Khăn tắm & Chăn xô cho bé | Mẹ & Bé > Đồ dùng cho bé | `me-va-be / do-dung-cho-be` | 450 |
| 120 | `cui-noi-giac-ngu-be` | Cũi, nôi & Giấc ngủ cho bé | Mẹ & Bé > Đồ dùng cho bé | `me-va-be / do-dung-cho-be` | 450 |
| 121 | `giay-tap-di-cham-soc-be` | Giày tập đi & Chăm sóc bé | Mẹ & Bé > Đồ dùng cho bé | `me-va-be / do-dung-cho-be` | 450 |
| 122 | `do-choi-go-montessori` | Đồ chơi gỗ & Montessori | Mẹ & Bé > Đồ chơi giáo dục | `me-va-be / do-choi-giao-duc` | 450 |
| 123 | `do-choi-nghe-thuat-thu-cong-be` | Đồ chơi vẽ & Thủ công cho bé | Mẹ & Bé > Đồ chơi giáo dục | `me-va-be / do-choi-giao-duc` | 450 |
| 124 | `thu-bong-do-choi-van-dong-be` | Thú bông & Đồ chơi vận động | Mẹ & Bé > Đồ chơi giáo dục | `me-va-be / do-choi-giao-duc` | 450 |
| 125 | `goi-bau-ho-tro-giac-ngu-me` | Gối bầu & Hỗ trợ giấc ngủ | Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh | `me-va-be / cham-soc-me-bau-sau-sinh` | 450 |
| 126 | `do-dung-cho-con-bu-sau-sinh` | Đồ dùng cho con bú & Sau sinh | Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh | `me-va-be / cham-soc-me-bau-sau-sinh` | 450 |
| 127 | `tui-bim-sua-diu-em-be` | Túi bỉm sữa & Địu em bé | Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh | `me-va-be / cham-soc-me-bau-sau-sinh` | 450 |
| 128 | `so-tay-giay-thu-cong` | Sổ tay giấy thủ công | Văn phòng phẩm & Sách > Sổ tay & Bút viết | `van-phong-pham-sach / so-tay-but-viet` | 450 |
| 129 | `so-ke-hoach-so-ghi-chep` | Sổ kế hoạch & Sổ ghi chép | Văn phòng phẩm & Sách > Sổ tay & Bút viết | `van-phong-pham-sach / so-tay-but-viet` | 450 |
| 130 | `but-may-but-ky` | Bút máy, bút ký & Mực viết | Văn phòng phẩm & Sách > Sổ tay & Bút viết | `van-phong-pham-sach / so-tay-but-viet` | 450 |
| 131 | `but-chi-but-mau-but-gel` | Bút chì, bút gel & Bút màu | Văn phòng phẩm & Sách > Sổ tay & Bút viết | `van-phong-pham-sach / so-tay-but-viet` | 450 |
| 132 | `hoa-cu-giay-ve-my-thuat` | Họa cụ & Giấy vẽ mỹ thuật | Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng | `van-phong-pham-sach / dung-cu-hoc-tap-van-phong` | 450 |
| 133 | `ong-cam-but-do-de-ban` | Ống cắm bút & Đồ để bàn | Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng | `van-phong-pham-sach / dung-cu-hoc-tap-van-phong` | 450 |
| 134 | `kep-tai-lieu-phu-kien-van-phong` | Kẹp tài liệu & Phụ kiện văn phòng | Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng | `van-phong-pham-sach / dung-cu-hoc-tap-van-phong` | 450 |
| 135 | `sach-van-hoc` | Sách văn học | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 136 | `sach-thieu-nhi` | Sách thiếu nhi | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 137 | `sach-ky-nang-kinh-doanh` | Sách kỹ năng & Kinh doanh | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 138 | `sach-lich-su-van-hoa` | Sách lịch sử & Văn hóa | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 139 | `sach-khoa-hoc-doi-song` | Sách khoa học & Đời sống | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 140 | `phu-kien-doc-sach` | Phụ kiện đọc sách | Văn phòng phẩm & Sách > Sách & Ấn phẩm | `van-phong-pham-sach / sach-an-pham` | 450 |
| 141 | `leu-bat-cam-trai` | Lều & Bạt cắm trại | Thể thao & Dã ngoại > Cắm trại & Dã ngoại | `the-thao-da-ngoai / cam-trai-da-ngoai` | 550 |
| 142 | `tui-ngu-tham-cach-nhiet` | Túi ngủ & Thảm cách nhiệt | Thể thao & Dã ngoại > Cắm trại & Dã ngoại | `the-thao-da-ngoai / cam-trai-da-ngoai` | 550 |
| 143 | `ban-ghe-bep-da-ngoai` | Bàn ghế & Bếp dã ngoại | Thể thao & Dã ngoại > Cắm trại & Dã ngoại | `the-thao-da-ngoai / cam-trai-da-ngoai` | 550 |
| 144 | `den-pin-den-cam-trai` | Đèn pin & Đèn cắm trại | Thể thao & Dã ngoại > Cắm trại & Dã ngoại | `the-thao-da-ngoai / cam-trai-da-ngoai` | 550 |
| 145 | `ba-lo-leo-nui` | Ba lô leo núi & Dã ngoại | Thể thao & Dã ngoại > Leo núi & Trekking | `the-thao-da-ngoai / leo-nui-trekking` | 550 |
| 146 | `gay-trekking-phu-kien-leo-nui` | Gậy trekking & Phụ kiện leo núi | Thể thao & Dã ngoại > Leo núi & Trekking | `the-thao-da-ngoai / leo-nui-trekking` | 550 |
| 147 | `binh-nuoc-tui-chong-nuoc` | Bình nước & Túi chống nước | Thể thao & Dã ngoại > Leo núi & Trekking | `the-thao-da-ngoai / leo-nui-trekking` | 550 |
| 148 | `tham-yoga-gach-tap` | Thảm tập Yoga & Gạch tập | Thể thao & Dã ngoại > Yoga & Thể hình | `the-thao-da-ngoai / yoga-the-hinh` | 600 |
| 149 | `day-khang-luc-day-nhay` | Dây kháng lực & Dây nhảy | Thể thao & Dã ngoại > Yoga & Thể hình | `the-thao-da-ngoai / yoga-the-hinh` | 600 |
| 150 | `ta-tay-dung-cu-the-hinh` | Tạ tay & Dụng cụ thể hình | Thể thao & Dã ngoại > Yoga & Thể hình | `the-thao-da-ngoai / yoga-the-hinh` | 600 |
| 151 | `hat-kho-cho-meo` | Hạt khô cho chó mèo | Thú cưng > Thức ăn thú cưng | `thu-cung / thuc-an-thu-cung` | 500 |
| 152 | `pate-thuc-an-uot-thu-cung` | Pate & Thức ăn ướt | Thú cưng > Thức ăn thú cưng | `thu-cung / thuc-an-thu-cung` | 500 |
| 153 | `banh-thuong-dinh-duong-thu-cung` | Bánh thưởng & Dinh dưỡng | Thú cưng > Thức ăn thú cưng | `thu-cung / thuc-an-thu-cung` | 500 |
| 154 | `cat-ve-sinh-khay-cat` | Cát vệ sinh & Khay cát | Thú cưng > Vệ sinh & Chăm sóc thú cưng | `thu-cung / ve-sinh-cham-soc-thu-cung` | 550 |
| 155 | `sua-tam-khu-mui-thu-cung` | Sữa tắm & Khử mùi thú cưng | Thú cưng > Vệ sinh & Chăm sóc thú cưng | `thu-cung / ve-sinh-cham-soc-thu-cung` | 550 |
| 156 | `luoc-chai-cat-mong-thu-cung` | Lược chải lông & Cắt móng | Thú cưng > Vệ sinh & Chăm sóc thú cưng | `thu-cung / ve-sinh-cham-soc-thu-cung` | 550 |
| 157 | `o-nem-nha-thu-cung` | Ổ nệm & Nhà thú cưng | Thú cưng > Phụ kiện & Đồ chơi thú cưng | `thu-cung / phu-kien-do-choi-thu-cung` | 600 |
| 158 | `day-dat-vong-co-thu-cung` | Dây dắt & Vòng cổ thú cưng | Thú cưng > Phụ kiện & Đồ chơi thú cưng | `thu-cung / phu-kien-do-choi-thu-cung` | 600 |
| 159 | `bat-an-binh-nuoc-thu-cung` | Bát ăn & Bình nước thú cưng | Thú cưng > Phụ kiện & Đồ chơi thú cưng | `thu-cung / phu-kien-do-choi-thu-cung` | 600 |
| 160 | `do-choi-van-chuyen-thu-cung` | Đồ chơi, trụ cào & Vận chuyển | Thú cưng > Phụ kiện & Đồ chơi thú cưng | `thu-cung / phu-kien-do-choi-thu-cung` | 600 |
| 161 | `dan-guitar` | Đàn Guitar | Nhạc cụ > Nhạc cụ dây & Phím | `nhac-cu / nhac-cu-day-phim` | 450 |
| 162 | `dan-ukulele` | Đàn Ukulele | Nhạc cụ > Nhạc cụ dây & Phím | `nhac-cu / nhac-cu-day-phim` | 450 |
| 163 | `dan-kalimba` | Đàn Kalimba | Nhạc cụ > Nhạc cụ dây & Phím | `nhac-cu / nhac-cu-day-phim` | 450 |
| 164 | `dan-phim-melodica` | Đàn phím & Melodica | Nhạc cụ > Nhạc cụ dây & Phím | `nhac-cu / nhac-cu-day-phim` | 450 |
| 165 | `sao-truc-tieu` | Sáo trúc & Tiêu | Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc | `nhac-cu / nhac-cu-hoi-go-dan-toc` | 500 |
| 166 | `ken-harmonica` | Kèn Harmonica | Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc | `nhac-cu / nhac-cu-hoi-go-dan-toc` | 500 |
| 167 | `trong-cajon-bo-go` | Trống Cajon & Bộ gõ | Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc | `nhac-cu / nhac-cu-hoi-go-dan-toc` | 500 |
| 168 | `day-dan-phim-gay` | Dây đàn & Phím gảy | Nhạc cụ > Phụ kiện nhạc cụ | `nhac-cu / phu-kien-nhac-cu` | 550 |
| 169 | `capo-may-len-day` | Capo & Máy lên dây | Nhạc cụ > Phụ kiện nhạc cụ | `nhac-cu / phu-kien-nhac-cu` | 550 |
| 170 | `bao-dan-gia-do-nhac-cu` | Bao đàn & Giá đỡ nhạc cụ | Nhạc cụ > Phụ kiện nhạc cụ | `nhac-cu / phu-kien-nhac-cu` | 550 |

## 2. Nhóm lá gợi ý theo 20 cửa hàng đa ngành

Mỗi cửa hàng được gợi ý 5–10 lá cấp 3 phù hợp để phân bổ 40 sản phẩm đều và đúng ngành. Ngoài danh sách gợi ý chính dưới đây, cửa hàng vẫn có thể chọn thêm lá liên quan trong bảng mục 1 nếu phù hợp sản phẩm (ví dụ `hop-qua-bo-qua-thu-cong`, `do-luu-niem-thu-cong`, `duong-moi-duong-mat`, `vitamin-khoang-chat`...).

### Cửa hàng hiện có

#### Trà Cà Phê Cao Nguyên (`tra-ca-phe-cao-nguyen` · `caonguyen-coffee`) — 6 lá

- `ca-phe-hat` — Cà phê hạt _(Thực phẩm & Đồ uống > Trà & Cà phê)_
- `ca-phe-bot` — Cà phê bột & Túi lọc _(Thực phẩm & Đồ uống > Trà & Cà phê)_
- `tra-xanh-tra-den` — Trà xanh, Ô Long & Hồng trà _(Thực phẩm & Đồ uống > Trà & Cà phê)_
- `tra-hoa-thao-moc` — Trà hoa & Thảo mộc _(Thực phẩm & Đồ uống > Trà & Cà phê)_
- `bot-tra-matcha-cacao` — Bột trà Matcha & Cacao _(Thực phẩm & Đồ uống > Trà & Cà phê)_
- `dung-cu-pha-che` — Dụng cụ pha chế _(Thực phẩm & Đồ uống > Trà & Cà phê)_

#### Gốm Men Lam Bát Tràng (`gom-men-lam-bat-trang` · `menlam-ceramics`) — 8 lá

- `binh-hoa-lo-gom` — Bình hoa & Lọ gốm _(Thủ công mỹ nghệ > Gốm sứ mỹ nghệ)_
- `lu-xong-tram-do-tho-gom` — Lư xông trầm & Đồ thờ gốm _(Thủ công mỹ nghệ > Gốm sứ mỹ nghệ)_
- `tuong-gom-chan-nen-trang-tri` — Tượng gốm & Chân nến trang trí _(Thủ công mỹ nghệ > Gốm sứ mỹ nghệ)_
- `chau-cay-gom-thu-cong` — Chậu cây gốm thủ công _(Thủ công mỹ nghệ > Gốm sứ mỹ nghệ)_
- `bat-dia-gom-su` — Bát đĩa gốm sứ _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_
- `coc-ly-binh-nuoc-gom-su` — Cốc, ly & Bình rót gốm sứ _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_
- `bo-am-chen-pha-tra` — Bộ ấm chén pha trà _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_
- `hu-dung-gia-vi-bao-quan` — Hũ đựng trà, gia vị & Thực phẩm _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_

#### Đồ Gỗ Mộc Đồng Kỵ (`do-go-moc-dong-ky` · `dongky-woodworks`) — 7 lá

- `ban-tra-ban-phu-go` — Bàn trà & Bàn phụ gỗ _(Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ)_
- `ghe-don-ghe-tua-thu-cong` — Ghế đôn & Ghế tựa thủ công _(Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ)_
- `ke-tu-go-nho` — Kệ & Tủ gỗ nhỏ _(Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ)_
- `thot-khay-do-bep-go` — Thớt, khay & Đồ bếp gỗ _(Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ)_
- `den-ban-den-trang-tri` — Đèn bàn & Đèn trang trí _(Nhà cửa & Đời sống > Trang trí nhà cửa)_
- `dong-ho-tranh-treo-tuong` — Đồng hồ & Tranh treo tường _(Nhà cửa & Đời sống > Trang trí nhà cửa)_
- `hop-khay-dung-do-trang-tri` — Hộp & Khay đựng đồ trang trí _(Nhà cửa & Đời sống > Trang trí nhà cửa)_

#### Bếp Nhỏ Tiện Ích (`bep-nho-tien-ich` · `bepnho-kitchen`) — 8 lá

- `am-sieu-toc-binh-thuy-dien` — Ấm siêu tốc & Bình thủy điện _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `may-xay-may-ep-trai-cay` — Máy xay & Máy ép trái cây _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `may-pha-ca-phe-do-uong` — Máy pha cà phê & Đồ uống _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `may-nuong-lo-nuong-noi-chien` — Máy nướng, lò nướng & Nồi chiên _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `may-tron-bot-danh-trung` — Máy trộn bột & Đánh trứng _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `noi-dien-bep-dien-mini` — Nồi điện & Bếp điện mini _(Điện tử & Phụ kiện > Gia dụng điện nhỏ)_
- `noi-chao-dung-cu-nau-an` — Nồi chảo & Dụng cụ nấu ăn _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_
- `dung-cu-so-che-lam-banh` — Dụng cụ sơ chế & Làm bánh _(Nhà cửa & Đời sống > Gốm sứ & Đồ bếp)_

#### Linh Kiện Số Phố Huế (`linh-kien-so-pho-hue` · `phohue-tech`) — 9 lá

- `cap-sac-cu-sac` — Cáp sạc & Củ sạc _(Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính)_
- `pin-sac-du-phong-de-sac` — Pin sạc dự phòng & Đế sạc _(Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính)_
- `ban-phim-chuot` — Bàn phím & Chuột máy tính _(Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính)_
- `bo-chuyen-doi-luu-tru` — Bộ chuyển đổi & Lưu trữ _(Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính)_
- `gia-do-den-ban-phu-kien` — Giá đỡ, đèn bàn & Phụ kiện máy tính _(Điện tử & Phụ kiện > Phụ kiện điện thoại & Máy tính)_
- `tai-nghe-chup-tai` — Tai nghe chụp tai _(Điện tử & Phụ kiện > Thiết bị âm thanh)_
- `tai-nghe-nhet-tai-khong-day` — Tai nghe nhét tai không dây _(Điện tử & Phụ kiện > Thiết bị âm thanh)_
- `loa-di-dong-loa-de-ban` — Loa di động & Loa để bàn _(Điện tử & Phụ kiện > Thiết bị âm thanh)_
- `micro-phu-kien-thu-am` — Micro & Phụ kiện thu âm _(Điện tử & Phụ kiện > Thiết bị âm thanh)_

#### Nhà Có Bé (`nha-co-be` · `nhacobe-kids`) — 10 lá

- `do-an-dam-binh-uong` — Đồ ăn dặm & Bình uống cho bé _(Mẹ & Bé > Đồ dùng cho bé)_
- `khan-tam-chan-xo-be` — Khăn tắm & Chăn xô cho bé _(Mẹ & Bé > Đồ dùng cho bé)_
- `cui-noi-giac-ngu-be` — Cũi, nôi & Giấc ngủ cho bé _(Mẹ & Bé > Đồ dùng cho bé)_
- `giay-tap-di-cham-soc-be` — Giày tập đi & Chăm sóc bé _(Mẹ & Bé > Đồ dùng cho bé)_
- `do-choi-go-montessori` — Đồ chơi gỗ & Montessori _(Mẹ & Bé > Đồ chơi giáo dục)_
- `do-choi-nghe-thuat-thu-cong-be` — Đồ chơi vẽ & Thủ công cho bé _(Mẹ & Bé > Đồ chơi giáo dục)_
- `thu-bong-do-choi-van-dong-be` — Thú bông & Đồ chơi vận động _(Mẹ & Bé > Đồ chơi giáo dục)_
- `goi-bau-ho-tro-giac-ngu-me` — Gối bầu & Hỗ trợ giấc ngủ _(Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh)_
- `do-dung-cho-con-bu-sau-sinh` — Đồ dùng cho con bú & Sau sinh _(Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh)_
- `tui-bim-sua-diu-em-be` — Túi bỉm sữa & Địu em bé _(Mẹ & Bé > Chăm sóc mẹ bầu & Sau sinh)_

#### Mây Tre Phú Vinh (`may-tre-phu-vinh` · `phuvinh-rattan`) — 7 lá

- `gio-may-khay-may` — Giỏ mây & Khay mây _(Thủ công mỹ nghệ > Mây tre đan)_
- `hop-coi-sot-dung-do` — Hộp cói & Sọt đựng đồ _(Thủ công mỹ nghệ > Mây tre đan)_
- `tui-coi-tui-may-dan` — Túi cói & Túi mây đan _(Thủ công mỹ nghệ > Mây tre đan)_
- `met-tre-do-bep-may-tre` — Mẹt tre & Đồ bếp mây tre _(Thủ công mỹ nghệ > Mây tre đan)_
- `chau-coi-den-may-trang-tri` — Chậu cói & Đèn mây trang trí _(Thủ công mỹ nghệ > Mây tre đan)_
- `tam-lot-phu-kien-ban-an` — Tấm lót & Phụ kiện bàn ăn _(Nhà cửa & Đời sống > Trang trí nhà cửa)_
- `ghe-don-ghe-tua-thu-cong` — Ghế đôn & Ghế tựa thủ công _(Nhà cửa & Đời sống > Đồ gỗ & Nội thất nhỏ)_

#### Mộc Lan Thảo Mộc (`moc-lan-thao-moc` · `moclan-botanics`) — 9 lá

- `xa-phong-sua-tam` — Xà phòng & Sữa tắm _(Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc)_
- `dau-goi-cham-soc-toc` — Dầu gội & Chăm sóc tóc _(Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc)_
- `duong-the-muoi-tam` — Tẩy tế bào chết, muối tắm & Dưỡng thể _(Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc)_
- `tinh-dau-thien-nhien` — Tinh dầu thiên nhiên _(Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc)_
- `xit-thom-sap-thom-thao-moc` — Xịt thơm & Sáp thơm thảo mộc _(Sức khỏe & Làm đẹp > Chăm sóc cơ thể & Tóc)_
- `nen-thom-khuech-tan-huong` — Nến thơm & Khuếch tán hương _(Nhà cửa & Đời sống > Trang trí nhà cửa)_
- `kem-duong-am` — Kem dưỡng ẩm _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `nuoc-can-bang-tinh-chat` — Nước cân bằng & Tinh chất _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `duong-moi-duong-mat` — Dưỡng môi & Dưỡng mắt _(Sức khỏe & Làm đẹp > Chăm sóc da)_

#### Đặc Sản Miệt Vườn (`dac-san-miet-vuon` · `mietvuon-pantry`) — 8 lá

- `hai-san-kho` — Hải sản khô _(Thực phẩm & Đồ uống > Đặc sản khô)_
- `thit-kho-cha-bong` — Thịt khô & Chà bông _(Thực phẩm & Đồ uống > Đặc sản khô)_
- `mat-ong-do-ngam` — Mật ong & Đồ ngâm _(Thực phẩm & Đồ uống > Đặc sản khô)_
- `gia-vi-nong-san-kho` — Gia vị, mắm & Nông sản khô _(Thực phẩm & Đồ uống > Đặc sản khô)_
- `hat-dinh-duong` — Hạt dinh dưỡng _(Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt)_
- `trai-cay-say` — Trái cây sấy _(Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt)_
- `banh-quy-ngu-coc` — Bánh quy & Thanh ngũ cốc _(Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt)_
- `keo-mut-dac-san` — Kẹo & Mứt đặc sản _(Thực phẩm & Đồ uống > Bánh kẹo & Đồ ăn vặt)_

#### Giấy Dó & Sổ Tay Huế (`giay-do-so-tay-hue` · `hue-paperworks`) — 9 lá

- `so-tay-giay-thu-cong` — Sổ tay giấy thủ công _(Văn phòng phẩm & Sách > Sổ tay & Bút viết)_
- `so-ke-hoach-so-ghi-chep` — Sổ kế hoạch & Sổ ghi chép _(Văn phòng phẩm & Sách > Sổ tay & Bút viết)_
- `but-may-but-ky` — Bút máy, bút ký & Mực viết _(Văn phòng phẩm & Sách > Sổ tay & Bút viết)_
- `but-chi-but-mau-but-gel` — Bút chì, bút gel & Bút màu _(Văn phòng phẩm & Sách > Sổ tay & Bút viết)_
- `hoa-cu-giay-ve-my-thuat` — Họa cụ & Giấy vẽ mỹ thuật _(Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng)_
- `ong-cam-but-do-de-ban` — Ống cắm bút & Đồ để bàn _(Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng)_
- `kep-tai-lieu-phu-kien-van-phong` — Kẹp tài liệu & Phụ kiện văn phòng _(Văn phòng phẩm & Sách > Dụng cụ học tập & Văn phòng)_
- `thiep-giay-thu-cong` — Thiệp & Giấy viết thư thủ công _(Thủ công mỹ nghệ > Quà tặng thủ công)_
- `con-dau-sap-phu-kien-thu-tin` — Con dấu sáp & Phụ kiện thư tín _(Thủ công mỹ nghệ > Quà tặng thủ công)_

### Cửa hàng mới

#### Chăn Ga Lụa Vạn Phúc (`chan-ga-van-phuc` · `vanphuc-bedding`) — 5 lá

- `bo-chan-ga-goi` — Bộ chăn ga gối _(Nhà cửa & Đời sống > Chăn ga gối nệm)_
- `chan-men-phu-giuong` — Chăn & Mền phủ giường _(Nhà cửa & Đời sống > Chăn ga gối nệm)_
- `goi-ngu-vo-goi` — Gối ngủ & Vỏ gối _(Nhà cửa & Đời sống > Chăn ga gối nệm)_
- `ga-trai-giuong-tam-bao-ve-nem` — Ga trải giường & Tấm bảo vệ nệm _(Nhà cửa & Đời sống > Chăn ga gối nệm)_
- `phu-kien-lua-phong-ngu` — Phụ kiện lụa phòng ngủ _(Nhà cửa & Đời sống > Chăn ga gối nệm)_

#### Vườn Ươm Đà Lạt (`vuon-uom-da-lat` · `dalat-garden`) — 6 lá

- `cay-canh-noi-that` — Cây cảnh nội thất _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_
- `sen-da-xuong-rong` — Sen đá & Xương rồng _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_
- `chau-cay-khay-trong` — Chậu cây & Khay trồng _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_
- `hat-giong-cay-giong` — Hạt giống & Cây giống _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_
- `dat-trong-phan-bon` — Đất trồng & Phân bón _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_
- `dung-cu-lam-vuon` — Dụng cụ làm vườn _(Nhà cửa & Đời sống > Cây cảnh & Làm vườn)_

#### Nhạc Cụ Bến Thành (`nhac-cu-ben-thanh` · `benthanh-music`) — 10 lá

- `dan-guitar` — Đàn Guitar _(Nhạc cụ > Nhạc cụ dây & Phím)_
- `dan-ukulele` — Đàn Ukulele _(Nhạc cụ > Nhạc cụ dây & Phím)_
- `dan-kalimba` — Đàn Kalimba _(Nhạc cụ > Nhạc cụ dây & Phím)_
- `dan-phim-melodica` — Đàn phím & Melodica _(Nhạc cụ > Nhạc cụ dây & Phím)_
- `sao-truc-tieu` — Sáo trúc & Tiêu _(Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc)_
- `ken-harmonica` — Kèn Harmonica _(Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc)_
- `trong-cajon-bo-go` — Trống Cajon & Bộ gõ _(Nhạc cụ > Nhạc cụ hơi, gõ & Dân tộc)_
- `day-dan-phim-gay` — Dây đàn & Phím gảy _(Nhạc cụ > Phụ kiện nhạc cụ)_
- `capo-may-len-day` — Capo & Máy lên dây _(Nhạc cụ > Phụ kiện nhạc cụ)_
- `bao-dan-gia-do-nhac-cu` — Bao đàn & Giá đỡ nhạc cụ _(Nhạc cụ > Phụ kiện nhạc cụ)_

#### Mỹ Phẩm Sen Hồng (`my-pham-sen-hong` · `senhong-beauty`) — 10 lá

- `son-moi` — Son môi _(Sức khỏe & Làm đẹp > Trang điểm)_
- `trang-diem-nen` — Trang điểm nền _(Sức khỏe & Làm đẹp > Trang điểm)_
- `trang-diem-mat` — Trang điểm mắt _(Sức khỏe & Làm đẹp > Trang điểm)_
- `ma-hong-tao-khoi` — Má hồng & Tạo khối _(Sức khỏe & Làm đẹp > Trang điểm)_
- `dung-cu-trang-diem` — Dụng cụ trang điểm _(Sức khỏe & Làm đẹp > Trang điểm)_
- `sua-rua-mat-tay-trang` — Sữa rửa mặt & Tẩy trang _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `nuoc-can-bang-tinh-chat` — Nước cân bằng & Tinh chất _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `kem-duong-am` — Kem dưỡng ẩm _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `kem-chong-nang` — Kem chống nắng _(Sức khỏe & Làm đẹp > Chăm sóc da)_
- `mat-na-tay-da-chet-mat` — Mặt nạ & Tẩy tế bào chết mặt _(Sức khỏe & Làm đẹp > Chăm sóc da)_

#### Pet Shop Mèo Mun (`pet-shop-meo-mun` · `meomun-pets`) — 10 lá

- `hat-kho-cho-meo` — Hạt khô cho chó mèo _(Thú cưng > Thức ăn thú cưng)_
- `pate-thuc-an-uot-thu-cung` — Pate & Thức ăn ướt _(Thú cưng > Thức ăn thú cưng)_
- `banh-thuong-dinh-duong-thu-cung` — Bánh thưởng & Dinh dưỡng _(Thú cưng > Thức ăn thú cưng)_
- `cat-ve-sinh-khay-cat` — Cát vệ sinh & Khay cát _(Thú cưng > Vệ sinh & Chăm sóc thú cưng)_
- `sua-tam-khu-mui-thu-cung` — Sữa tắm & Khử mùi thú cưng _(Thú cưng > Vệ sinh & Chăm sóc thú cưng)_
- `luoc-chai-cat-mong-thu-cung` — Lược chải lông & Cắt móng _(Thú cưng > Vệ sinh & Chăm sóc thú cưng)_
- `o-nem-nha-thu-cung` — Ổ nệm & Nhà thú cưng _(Thú cưng > Phụ kiện & Đồ chơi thú cưng)_
- `day-dat-vong-co-thu-cung` — Dây dắt & Vòng cổ thú cưng _(Thú cưng > Phụ kiện & Đồ chơi thú cưng)_
- `bat-an-binh-nuoc-thu-cung` — Bát ăn & Bình nước thú cưng _(Thú cưng > Phụ kiện & Đồ chơi thú cưng)_
- `do-choi-van-chuyen-thu-cung` — Đồ chơi, trụ cào & Vận chuyển _(Thú cưng > Phụ kiện & Đồ chơi thú cưng)_

#### Nhà Sách Văn Miếu (`nha-sach-van-mieu` · `vanmieu-books`) — 6 lá

- `sach-van-hoc` — Sách văn học _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_
- `sach-thieu-nhi` — Sách thiếu nhi _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_
- `sach-ky-nang-kinh-doanh` — Sách kỹ năng & Kinh doanh _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_
- `sach-lich-su-van-hoa` — Sách lịch sử & Văn hóa _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_
- `sach-khoa-hoc-doi-song` — Sách khoa học & Đời sống _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_
- `phu-kien-doc-sach` — Phụ kiện đọc sách _(Văn phòng phẩm & Sách > Sách & Ấn phẩm)_

#### Dã Ngoại Fansipan (`da-ngoai-fansipan` · `fansipan-outdoor`) — 10 lá

- `leu-bat-cam-trai` — Lều & Bạt cắm trại _(Thể thao & Dã ngoại > Cắm trại & Dã ngoại)_
- `tui-ngu-tham-cach-nhiet` — Túi ngủ & Thảm cách nhiệt _(Thể thao & Dã ngoại > Cắm trại & Dã ngoại)_
- `ban-ghe-bep-da-ngoai` — Bàn ghế & Bếp dã ngoại _(Thể thao & Dã ngoại > Cắm trại & Dã ngoại)_
- `den-pin-den-cam-trai` — Đèn pin & Đèn cắm trại _(Thể thao & Dã ngoại > Cắm trại & Dã ngoại)_
- `ba-lo-leo-nui` — Ba lô leo núi & Dã ngoại _(Thể thao & Dã ngoại > Leo núi & Trekking)_
- `gay-trekking-phu-kien-leo-nui` — Gậy trekking & Phụ kiện leo núi _(Thể thao & Dã ngoại > Leo núi & Trekking)_
- `binh-nuoc-tui-chong-nuoc` — Bình nước & Túi chống nước _(Thể thao & Dã ngoại > Leo núi & Trekking)_
- `tham-yoga-gach-tap` — Thảm tập Yoga & Gạch tập _(Thể thao & Dã ngoại > Yoga & Thể hình)_
- `day-khang-luc-day-nhay` — Dây kháng lực & Dây nhảy _(Thể thao & Dã ngoại > Yoga & Thể hình)_
- `ta-tay-dung-cu-the-hinh` — Tạ tay & Dụng cụ thể hình _(Thể thao & Dã ngoại > Yoga & Thể hình)_

#### Giày Thủ Công Chợ Lớn (`giay-thu-cong-cho-lon` · `cholon-footwear`) — 5 lá

- `giay-da-cong-so` — Giày da công sở _(Thời trang > Giày dép)_
- `giay-luoi-boot-da` — Giày lười & Boot da _(Thời trang > Giày dép)_
- `giay-the-thao-sneaker` — Giày thể thao & Sneaker vải _(Thời trang > Giày dép)_
- `sandal-dep-thu-cong` — Sandal & Dép thủ công _(Thời trang > Giày dép)_
- `phu-kien-cham-soc-giay` — Phụ kiện & Chăm sóc giày _(Thời trang > Giày dép)_

#### Đồ Da Hàng Bè (`do-da-hang-be` · `hangbe-leather`) — 5 lá

- `tui-xach-tui-tote-da` — Túi xách & Túi tote da _(Thời trang > Túi xách & Ví da)_
- `tui-deo-cheo-ba-lo-da` — Túi đeo chéo & Ba lô da _(Thời trang > Túi xách & Ví da)_
- `vi-da-vi-dung-the` — Ví da & Ví đựng thẻ _(Thời trang > Túi xách & Ví da)_
- `that-lung-da` — Thắt lưng da _(Thời trang > Túi xách & Ví da)_
- `phu-kien-da-thu-cong` — Phụ kiện da thủ công _(Thời trang > Túi xách & Ví da)_

#### Trang Sức Bạc Châu Khê (`bac-chau-khe` · `chaukhe-silver`) — 5 lá

- `nhan-bac` — Nhẫn bạc _(Thời trang > Trang sức)_
- `day-chuyen-mat-bac` — Dây chuyền & Mặt dây bạc _(Thời trang > Trang sức)_
- `lac-tay-lac-chan-bac` — Lắc tay, vòng tay & Lắc chân bạc _(Thời trang > Trang sức)_
- `khuyen-tai-bac` — Khuyên tai bạc _(Thời trang > Trang sức)_
- `charm-phu-kien-trang-suc` — Hạt charm & Chăm sóc trang sức _(Thời trang > Trang sức)_
