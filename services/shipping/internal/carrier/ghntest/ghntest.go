// Package ghntest fakes GHN's address catalogue for tests.
package ghntest

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/nexusmart/core/services/shipping/internal/address"
)

// UnknownWard is a ward that GHN's real catalogue does not list, so the fake one omits it too.
const UnknownWard = "06187"

// WardID is the fake GHN ID of a national ward code.
func WardID(wardCode string) int {
	n, _ := strconv.Atoi(wardCode)
	return 1_000_000 + n
}

// WithUnits answers the province and ward lists the way GHN does and passes every other request to next.
func WithUnits(next http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		type unit struct {
			ID   int    `json:"_id"`
			Name string `json:"name"`
		}
		var units []unit
		switch r.URL.Path {
		case "/v3/master-data/province/all":
			for _, p := range address.Provinces() {
				name := strings.TrimPrefix(strings.TrimPrefix(p.Name, "Thành phố "), "Tỉnh ")
				units = append(units, unit{ID: WardID(p.Code), Name: name})
			}
		case "/v3/master-data/ward/all-by-province-id":
			for _, wd := range address.Wards() {
				if strconv.Itoa(WardID(wd.ProvinceCode)) == r.URL.Query().Get("province_id") && wd.Code != UnknownWard {
					units = append(units, unit{ID: WardID(wd.Code), Name: wd.Name})
				}
			}
		default:
			next(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"code": 200, "message": "Success", "data": units})
	})
}
