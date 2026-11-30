package e2e

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

type w2CollectionSmartRulesDTO struct {
	Match       string   `json:"match"`
	CategoryIDs []string `json:"category_ids"`
	MinPriceVND int64    `json:"min_price_vnd"`
	MaxPriceVND int64    `json:"max_price_vnd"`
	InStockOnly bool     `json:"in_stock_only"`
}

type w2CollectionDTO struct {
	ID               string                     `json:"id"`
	ShopID           string                     `json:"shop_id"`
	Title            string                     `json:"title"`
	Slug             string                     `json:"slug"`
	Description      string                     `json:"description"`
	CoverImageURL    string                     `json:"cover_image_url"`
	Type             string                     `json:"type"`
	SmartRules       *w2CollectionSmartRulesDTO `json:"smart_rules"`
	SortOrder        string                     `json:"sort_order"`
	IsVisible        bool                       `json:"is_visible"`
	Position         int32                      `json:"position"`
	ProductCount     int32                      `json:"product_count"`
	ManualProductIDs []string                   `json:"manual_product_ids"`
}

type w2CollectionMutationResp struct {
	Collection w2CollectionDTO `json:"collection"`
}

type w2ListCollectionsResp struct {
	Items    []w2CollectionDTO `json:"items"`
	Page     int32             `json:"page"`
	PageSize int32             `json:"page_size"`
	Total    int64             `json:"total"`
}

type w2GetCollectionResp struct {
	Collection w2CollectionDTO `json:"collection"`
	Products   []ProductDTO    `json:"products"`
	Page       int32           `json:"page"`
	PageSize   int32           `json:"page_size"`
	Total      int64           `json:"total"`
}

func w2CreateCategory(t *testing.T, env *testEnv, adminTok, name, slug, parentID string) CategoryDTO {
	t.Helper()
	resp := env.mustDoJSON(t, http.MethodPost, "/api/v1/admin/categories", adminTok, nil, CreateCategoryRequest{
		Name:              name,
		Slug:              slug,
		ParentID:          parentID,
		CommissionRateBps: 500,
		SortOrder:         1,
	}, http.StatusCreated, http.StatusOK)
	var out CategoryResponse
	if err := DecodeJSON(resp, &out); err != nil || out.Category.ID == "" {
		t.Fatalf("create category %s: err=%v body=%s", slug, err, string(resp.Body))
	}
	return out.Category
}

func w2UpdateSKUStock(t *testing.T, env *testEnv, seller *sellerFixture, productID, skuID string, newStock int32) {
	t.Helper()
	sku := env.getProductSKU(t, productID, skuID)
	env.mustDoJSON(t, http.MethodPatch, fmt.Sprintf("/api/v1/seller/skus/%s/stock", url.PathEscape(skuID)), seller.AccessToken, nil, map[string]any{
		"new_stock":        newStock,
		"expected_version": sku.Version,
	}, http.StatusOK)
}

func w2ProductIDs(prods []ProductDTO) []string {
	ids := make([]string, len(prods))
	for i, p := range prods {
		ids[i] = p.ID
	}
	return ids
}

func TestE2E_W2_Collections_ManualSmartStockRealtimeAndIDOR(t *testing.T) {
	env := getEnv()
	adminTok := env.adminLogin(t)
	otherCat := env.ensureCategory(t)

	sellerA := env.createApprovedSeller(t, "w2col-a")
	sellerB := env.createApprovedSeller(t, "w2col-b")
	buyer := env.ensureVerifiedBuyer(t)

	// 2-level category hierarchy to verify SMART recursive descendant matching.
	parentCat := w2CreateCategory(t, env, adminTok, "W2 Gốm Cha "+env.runID, strings.ToLower(env.uniqueCode("w2p-")), "")
	childCat := w2CreateCategory(t, env, adminTok, "W2 Gốm Con "+env.runID, strings.ToLower(env.uniqueCode("w2c-")), parentCat.ID)

	prod1, sku1 := env.createApprovedProduct(t, sellerA, childCat.ID, "W2 Col Trà Sen "+env.runID, 150000, 10, 300)
	prod2, _ := env.createApprovedProduct(t, sellerA, childCat.ID, "W2 Col Bình Hoa "+env.runID, 450000, 10, 600)
	prod3, _ := env.createApprovedProduct(t, sellerA, otherCat.ID, "W2 Col Cao Cấp "+env.runID, 950000, 5, 800)
	prodB, _ := env.createApprovedProduct(t, sellerB, childCat.ID, "W2 Col Shop B "+env.runID, 220000, 10, 400)

	var manualColID string
	manualSlug := fmt.Sprintf("gom-tuyen-chon-%s", env.runID)

	t.Run("RBACAndPublicQueryValidation", func(t *testing.T) {
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", "", nil, map[string]any{
			"title": "Unauth", "type": "MANUAL",
		}, http.StatusUnauthorized)
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", buyer.AccessToken, nil, map[string]any{
			"title": "Buyer Forbidden", "type": "MANUAL",
		}, http.StatusForbidden)
		env.mustDoJSON(t, http.MethodGet, "/api/v1/collections", "", nil, nil, http.StatusBadRequest)
		env.mustDoJSON(t, http.MethodGet, "/api/v1/collections?shop_id=not-a-uuid", "", nil, nil, http.StatusBadRequest)
	})

	t.Run("ManualCollection_CRUD_Ordering_Visibility_AndPublicSanitization", func(t *testing.T) {
		// Create MANUAL collection (omit is_visible -> defaults to true per §9.5).
		createResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", sellerA.AccessToken, nil, map[string]any{
			"title":              "Gốm tuyển chọn",
			"slug":               manualSlug,
			"description":        "Bộ sưu tập thủ công W2 E2E",
			"cover_image_url":    "/banners/vietnam-workshop.jpg",
			"type":               "MANUAL",
			"sort_order":         "MANUAL",
			"position":           1,
			"manual_product_ids": []string{prod2.ID, prod1.ID},
		}, http.StatusCreated)
		var created w2CollectionMutationResp
		if err := DecodeJSON(createResp, &created); err != nil {
			t.Fatalf("decode create manual collection: %v", err)
		}
		if created.Collection.ID == "" || !created.Collection.IsVisible || created.Collection.ProductCount != 2 {
			t.Fatalf("unexpected created manual collection: %+v", created.Collection)
		}
		if !reflect.DeepEqual(created.Collection.ManualProductIDs, []string{prod2.ID, prod1.ID}) {
			t.Fatalf("manual_product_ids = %v, want [%s %s]", created.Collection.ManualProductIDs, prod2.ID, prod1.ID)
		}
		manualColID = created.Collection.ID

		// Duplicate explicit slug -> 409 COLLECTION_SLUG_TAKEN.
		dupResp := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", sellerA.AccessToken, nil, map[string]any{
			"title": "Trùng slug",
			"slug":  manualSlug,
			"type":  "MANUAL",
		}, http.StatusConflict)
		w2AssertErrorCode(t, "duplicate collection slug", dupResp, "COLLECTION_SLUG_TAKEN")

		// Public GET by slug preserves manual order [prod2, prod1] and strips internal fields.
		pubSlugPath := fmt.Sprintf("/api/v1/collections/slug/%s?shop_id=%s", url.PathEscape(manualSlug), url.QueryEscape(sellerA.ShopID))
		pubResp := env.mustDoJSON(t, http.MethodGet, pubSlugPath, "", nil, nil, http.StatusOK)
		var pubOut w2GetCollectionResp
		if err := DecodeJSON(pubResp, &pubOut); err != nil {
			t.Fatalf("decode public manual collection: %v", err)
		}
		if got := w2ProductIDs(pubOut.Products); !reflect.DeepEqual(got, []string{prod2.ID, prod1.ID}) {
			t.Fatalf("public manual order = %v, want [%s %s]", got, prod2.ID, prod1.ID)
		}
		var raw map[string]any
		if err := json.Unmarshal(pubResp.Body, &raw); err != nil {
			t.Fatalf("unmarshal raw public collection: %v", err)
		}
		if colMap, ok := raw["collection"].(map[string]any); ok {
			if _, exists := colMap["manual_product_ids"]; exists {
				t.Fatalf("public collection DTO must omit manual_product_ids")
			}
		}
		if prodsRaw, ok := raw["products"].([]any); ok {
			for i, item := range prodsRaw {
				pm, _ := item.(map[string]any)
				for _, forbidden := range []string{"commission_rate_bps", "flagged_keywords"} {
					if _, exists := pm[forbidden]; exists {
						t.Fatalf("public collection products[%d] leaked %q", i, forbidden)
					}
				}
			}
		}

		// Reorder to [prod1, prod2] via PUT /products -> immediately reflected publicly.
		setProdPath := fmt.Sprintf("/api/v1/seller/collections/%s/products", url.PathEscape(manualColID))
		env.mustDoJSON(t, http.MethodPut, setProdPath, sellerA.AccessToken, nil, map[string]any{
			"product_ids": []string{prod1.ID, prod2.ID},
		}, http.StatusOK)

		pubReordered := env.mustDoJSON(t, http.MethodGet, pubSlugPath, "", nil, nil, http.StatusOK)
		var reorderedOut w2GetCollectionResp
		if err := DecodeJSON(pubReordered, &reorderedOut); err != nil {
			t.Fatalf("decode reordered public collection: %v", err)
		}
		if got := w2ProductIDs(reorderedOut.Products); !reflect.DeepEqual(got, []string{prod1.ID, prod2.ID}) {
			t.Fatalf("after reorder, got %v, want [%s %s]", got, prod1.ID, prod2.ID)
		}

		// Override sort_by=price_desc -> [prod2 (450k), prod1 (150k)].
		descResp := env.mustDoJSON(t, http.MethodGet, pubSlugPath+"&sort_by=price_desc", "", nil, nil, http.StatusOK)
		var descOut w2GetCollectionResp
		if err := DecodeJSON(descResp, &descOut); err != nil {
			t.Fatalf("decode price_desc collection: %v", err)
		}
		if got := w2ProductIDs(descOut.Products); !reflect.DeepEqual(got, []string{prod2.ID, prod1.ID}) {
			t.Fatalf("sort_by=price_desc got %v, want [%s %s]", got, prod2.ID, prod1.ID)
		}

		// Hide collection -> seller list still sees it, public endpoint returns 404 even with seller JWT attached!
		colPath := fmt.Sprintf("/api/v1/seller/collections/%s", url.PathEscape(manualColID))
		env.mustDoJSON(t, http.MethodPut, colPath, sellerA.AccessToken, nil, map[string]any{
			"title":           "Gốm tuyển chọn",
			"slug":            manualSlug,
			"description":     "Đã ẩn tạm",
			"cover_image_url": "/banners/vietnam-workshop.jpg",
			"is_visible":      false,
		}, http.StatusOK)

		env.mustDoJSON(t, http.MethodGet, pubSlugPath, sellerA.AccessToken, nil, nil, http.StatusNotFound)

		sellerListResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/seller/collections", sellerA.AccessToken, nil, nil, http.StatusOK)
		var sellerList w2ListCollectionsResp
		if err := DecodeJSON(sellerListResp, &sellerList); err != nil {
			t.Fatalf("decode seller list collections: %v", err)
		}
		foundHidden := false
		for _, c := range sellerList.Items {
			if c.ID == manualColID && !c.IsVisible {
				foundHidden = true
			}
		}
		if !foundHidden {
			t.Fatalf("seller list must include hidden collection %s: %+v", manualColID, sellerList.Items)
		}

		// Re-show so public list sees it.
		env.mustDoJSON(t, http.MethodPut, colPath, sellerA.AccessToken, nil, map[string]any{
			"title":           "Gốm tuyển chọn",
			"slug":            manualSlug,
			"description":     "Hiển thị lại",
			"cover_image_url": "/banners/vietnam-workshop.jpg",
			"is_visible":      true,
		}, http.StatusOK)
		pubListResp := env.mustDoJSON(t, http.MethodGet, "/api/v1/collections?shop_id="+url.QueryEscape(sellerA.ShopID), "", nil, nil, http.StatusOK)
		var pubList w2ListCollectionsResp
		if err := DecodeJSON(pubListResp, &pubList); err != nil {
			t.Fatalf("decode public list collections: %v", err)
		}
		if pubList.Total < 1 {
			t.Fatalf("expected >= 1 visible collection in public list, got %+v", pubList)
		}
	})

	t.Run("SmartCollection_RulesAndRealtimeStockReflection", func(t *testing.T) {
		// Invalid SMART rules: empty conditions and min > max -> 400.
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", sellerA.AccessToken, nil, map[string]any{
			"title":       "Smart Empty",
			"type":        "SMART",
			"smart_rules": map[string]any{"match": "ALL"},
		}, http.StatusBadRequest)
		env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", sellerA.AccessToken, nil, map[string]any{
			"title": "Smart Bad Price",
			"type":  "SMART",
			"smart_rules": map[string]any{
				"match":         "ALL",
				"min_price_vnd": 500000,
				"max_price_vnd": 100000,
			},
		}, http.StatusBadRequest)

		// Create SMART collection matching parentCat (descendant childCat) + price 100k..500k + in_stock_only.
		smartSlug := fmt.Sprintf("san-pham-san-hang-%s", env.runID)
		createSmart := env.mustDoJSON(t, http.MethodPost, "/api/v1/seller/collections", sellerA.AccessToken, nil, map[string]any{
			"title":      "Sản phẩm sẵn hàng",
			"slug":       smartSlug,
			"type":       "SMART",
			"sort_order": "PRICE_ASC",
			"smart_rules": map[string]any{
				"match":         "ALL",
				"category_ids":  []string{parentCat.ID},
				"min_price_vnd": 100000,
				"max_price_vnd": 500000,
				"in_stock_only": true,
			},
		}, http.StatusCreated)
		var smartOut w2CollectionMutationResp
		if err := DecodeJSON(createSmart, &smartOut); err != nil {
			t.Fatalf("decode create SMART collection: %v", err)
		}
		smartID := smartOut.Collection.ID

		// SetCollectionProducts on SMART -> 409 FAILED_PRECONDITION.
		env.mustDoJSON(t, http.MethodPut, fmt.Sprintf("/api/v1/seller/collections/%s/products", url.PathEscape(smartID)), sellerA.AccessToken, nil, map[string]any{
			"product_ids": []string{prod1.ID},
		}, http.StatusConflict)

		// Initial public query returns [prod1 (150k), prod2 (450k)], excluding prod3 (950k/otherCat) and prodB (other shop).
		smartPubPath := fmt.Sprintf("/api/v1/collections/slug/%s?shop_id=%s", url.PathEscape(smartSlug), url.QueryEscape(sellerA.ShopID))
		r1 := env.mustDoJSON(t, http.MethodGet, smartPubPath, "", nil, nil, http.StatusOK)
		var out1 w2GetCollectionResp
		if err := DecodeJSON(r1, &out1); err != nil {
			t.Fatalf("decode SMART public #1: %v", err)
		}
		if got := w2ProductIDs(out1.Products); !reflect.DeepEqual(got, []string{prod1.ID, prod2.ID}) {
			t.Fatalf("SMART initial products = %v, want [%s %s] (must exclude out-of-range %s and foreign %s)", got, prod1.ID, prod2.ID, prod3.ID, prodB.ID)
		}

		// Deplete sku1 stock to 0 -> IMMEDIATELY excluded from GET /collections/slug/{smartSlug}!
		w2UpdateSKUStock(t, env, sellerA, prod1.ID, sku1.ID, 0)
		r2 := env.mustDoJSON(t, http.MethodGet, smartPubPath, "", nil, nil, http.StatusOK)
		var out2 w2GetCollectionResp
		if err := DecodeJSON(r2, &out2); err != nil {
			t.Fatalf("decode SMART public after stock=0: %v", err)
		}
		if got := w2ProductIDs(out2.Products); !reflect.DeepEqual(got, []string{prod2.ID}) || out2.Total != 1 {
			t.Fatalf("after stock=0, SMART products = %v (total=%d), want [%s]", got, out2.Total, prod2.ID)
		}

		// Restock sku1 back to 5 -> IMMEDIATELY re-included!
		w2UpdateSKUStock(t, env, sellerA, prod1.ID, sku1.ID, 5)
		r3 := env.mustDoJSON(t, http.MethodGet, smartPubPath, "", nil, nil, http.StatusOK)
		var out3 w2GetCollectionResp
		if err := DecodeJSON(r3, &out3); err != nil {
			t.Fatalf("decode SMART public after restock: %v", err)
		}
		if got := w2ProductIDs(out3.Products); !reflect.DeepEqual(got, []string{prod1.ID, prod2.ID}) || out3.Total != 2 {
			t.Fatalf("after restock=5, SMART products = %v (total=%d), want [%s %s]", got, out3.Total, prod1.ID, prod2.ID)
		}
	})

	t.Run("CrossShopIDOR_ForeignProduct_CoverSecurity_AndDelete", func(t *testing.T) {
		colPath := fmt.Sprintf("/api/v1/seller/collections/%s", url.PathEscape(manualColID))
		setProdPath := colPath + "/products"

		// Seller B cannot read, update, set products, or delete Seller A's collection -> 403/404.
		env.mustDoJSON(t, http.MethodGet, colPath, sellerB.AccessToken, nil, nil, http.StatusForbidden, http.StatusNotFound)
		env.mustDoJSON(t, http.MethodPut, colPath, sellerB.AccessToken, nil, map[string]any{
			"title": "Hijacked",
		}, http.StatusForbidden, http.StatusNotFound)
		env.mustDoJSON(t, http.MethodPut, setProdPath, sellerB.AccessToken, nil, map[string]any{
			"product_ids": []string{prodB.ID},
		}, http.StatusForbidden, http.StatusNotFound)
		env.mustDoJSON(t, http.MethodDelete, colPath, sellerB.AccessToken, nil, nil, http.StatusForbidden, http.StatusNotFound)

		// Seller A cannot attach Seller B's product to Seller A's collection -> 400.
		env.mustDoJSON(t, http.MethodPut, setProdPath, sellerA.AccessToken, nil, map[string]any{
			"product_ids": []string{prod1.ID, prodB.ID},
		}, http.StatusBadRequest)

		// Seller A cannot use another shop's media or external https URL as collection cover -> 400 (§9.1).
		otherMedia := fmt.Sprintf("/media/shops/%s/%s.png", sellerB.ShopID, strings.Repeat("a", 64))
		for _, badCover := range []string{otherMedia, "https://cdn.example.com/cover.png", "javascript:alert(1)"} {
			env.mustDoJSON(t, http.MethodPut, colPath, sellerA.AccessToken, nil, map[string]any{
				"title":           "Gốm tuyển chọn",
				"slug":            manualSlug,
				"cover_image_url": badCover,
			}, http.StatusBadRequest)
		}

		// Delete manual collection -> 200 ok=true, then 404 on seller & public.
		delResp := env.mustDoJSON(t, http.MethodDelete, colPath, sellerA.AccessToken, nil, nil, http.StatusOK)
		var delOut struct {
			OK bool `json:"ok"`
		}
		if err := DecodeJSON(delResp, &delOut); err != nil || !delOut.OK {
			t.Fatalf("delete collection unexpected response: err=%v body=%s", err, string(delResp.Body))
		}
		env.mustDoJSON(t, http.MethodGet, colPath, sellerA.AccessToken, nil, nil, http.StatusNotFound)
		env.mustDoJSON(t, http.MethodGet, fmt.Sprintf("/api/v1/collections/slug/%s?shop_id=%s", url.PathEscape(manualSlug), url.QueryEscape(sellerA.ShopID)), "", nil, nil, http.StatusNotFound)
	})
}
