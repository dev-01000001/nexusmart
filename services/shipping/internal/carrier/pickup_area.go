package carrier

import (
	"strings"

	"github.com/nexusmart/core/services/shipping/internal/address"
)

// Extreme offshore special zones (Decision 19/2025/QD-TTg) where no commercial express carrier
// operates regular warehouse pickup (also flagged cod_supported = false in the official catalog).
var extremeOffshoreWardCodes = map[string]bool{
	"20333": true, // Đặc khu Hoàng Sa (Đà Nẵng)
	"22736": true, // Đặc khu Trường Sa (Khánh Hòa)
}

// Remote offshore island special zones where GHN does not operate regular warehouse pickup.
var ghnUnsupportedOffshoreWardCodes = map[string]bool{
	"07192": true, // Đặc khu Cô Tô (Quảng Ninh)
	"11948": true, // Đặc khu Bạch Long Vĩ (Hải Phòng)
	"19742": true, // Đặc khu Cồn Cỏ (Quảng Trị)
	"21548": true, // Đặc khu Lý Sơn (Quảng Ngãi)
	"23272": true, // Đặc khu Phú Quý (Lâm Đồng)
	"26732": true, // Đặc khu Côn Đảo (TP.HCM)
	"31105": true, // Đặc khu Thổ Châu (An Giang)
	"31108": true, // Đặc khu Kiên Hải (An Giang)
}

// Small offshore island special zones without mainland road/ferry logistics where GHTK does not pick up.
var ghtkUnsupportedOffshoreWardCodes = map[string]bool{
	"07192": true, // Đặc khu Cô Tô (Quảng Ninh)
	"11948": true, // Đặc khu Bạch Long Vĩ (Hải Phòng)
	"19742": true, // Đặc khu Cồn Cỏ (Quảng Trị)
	"31105": true, // Đặc khu Thổ Châu (An Giang)
	"31108": true, // Đặc khu Kiên Hải (An Giang)
}

func checkBasePickupArea(addr Address) (bool, string) {
	provCode := strings.TrimSpace(addr.ProvinceCode)
	wardCode := strings.TrimSpace(addr.WardCode)
	if provCode == "" {
		return true, ""
	}
	prov, ok := address.ProvinceByCode(provCode)
	if !ok || (prov.Region != address.RegionNorth && prov.Region != address.RegionCentral && prov.Region != address.RegionSouth) {
		return false, "tỉnh/thành phố kho lấy hàng nằm ngoài phạm vi phục vụ"
	}
	if addr.CODUnsupported || extremeOffshoreWardCodes[wardCode] {
		return false, "khu vực hải đảo xa (Hoàng Sa/Trường Sa) không nằm trong vùng lấy hàng"
	}
	if wardCode != "" {
		if w, wOK := address.WardByCode(wardCode); wOK {
			if w.ProvinceCode != provCode {
				return false, "phường/xã lấy hàng không khớp với tỉnh/thành phố đã chọn"
			}
			if !w.CODSupported {
				return false, "khu vực hải đảo xa không nằm trong vùng lấy hàng"
			}
		}
	}
	return true, ""
}

func isGHNUnsupportedOffshoreWard(wardCode string) bool {
	return ghnUnsupportedOffshoreWardCodes[strings.TrimSpace(wardCode)]
}

func isGHTKUnsupportedOffshoreWard(wardCode string) bool {
	return ghtkUnsupportedOffshoreWardCodes[strings.TrimSpace(wardCode)]
}
