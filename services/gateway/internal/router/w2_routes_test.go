package router

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	userv1 "github.com/nexusmart/core/gen/go/nexusmart/user/v1"
	"github.com/nexusmart/core/pkg/common/auth"
	"github.com/nexusmart/core/pkg/common/auth/authtest"
	"github.com/nexusmart/core/pkg/common/logger"
	"github.com/nexusmart/core/services/gateway/internal/clients"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	w2ShopAID   = "11111111-1111-4111-8111-111111111111"
	w2ShopBID   = "22222222-2222-4222-8222-222222222222"
	w2BuyerID   = "33333333-3333-4333-8333-333333333333"
	w2ColID     = "44444444-4444-4444-8444-444444444444"
	w2ColOther  = "55555555-5555-4555-8555-555555555555"
	w2PageID    = "66666666-6666-4666-8666-666666666666"
	w2SiteID    = "77777777-7777-4777-8777-777777777777"
	w2ProdID    = "88888888-8888-4888-8888-888888888888"
	w2SKUID     = "99999999-9999-4999-8999-999999999999"
	w2OrderID   = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	w2CatID     = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	w2SiteHost  = "gom-bat-trang.nexusmart.localhost"
	w2OrderCode = "NM-20261130-0001"
)

func w2OutgoingAuthHeader(ctx context.Context) []string {
	md, ok := metadata.FromOutgoingContext(ctx)
	if !ok {
		return nil
	}
	return md.Get("authorization")
}

type w2FakeOrderClient struct {
	orderv1.OrderServiceClient
	mu            sync.Mutex
	lastListReq   *orderv1.ListShopCustomersRequest
	lastGetReq    *orderv1.GetShopCustomerRequest
	lastUpdateReq *orderv1.UpdateShopCustomerCRMRequest
	listErr       error
	getErr        error
	updateErr     error
}

func sampleShopCustomer(shopID, buyerID string) *orderv1.ShopCustomer {
	ts := timestamppb.New(time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC))
	return &orderv1.ShopCustomer{
		ShopId:               shopID,
		BuyerId:              buyerID,
		DisplayName:          "Lê Thu Hà",
		PhoneMasked:          "090***6789",
		OrdersCount:          3,
		CompletedOrdersCount: 2,
		CancelledOrdersCount: 1,
		ReturnedOrdersCount:  0,
		TotalSpentVnd:        850000,
		LastOrderId:          w2OrderID,
		LastOrderCode:        w2OrderCode,
		LastOrderStatus:      orderv1.OrderStatus_ORDER_STATUS_COMPLETED,
		LastOrderAt:          ts,
		FirstOrderAt:         ts,
		LastShippingAddress: &orderv1.OrderAddressSnapshot{
			RecipientName:  "Lê Thu Hà",
			RecipientPhone: "090***6789",
			ProvinceCode:   "01",
			ProvinceName:   "Hà Nội",
			WardCode:       "00001",
			WardName:       "Phường Phúc Xá",
			StreetAddress:  "12 Hàng Đào",
		},
		Note:          "Khách thân thiết",
		Tags:          []string{"vip", "mua-si"},
		NoteUpdatedAt: ts,
	}
}

func (f *w2FakeOrderClient) ListShopCustomers(_ context.Context, in *orderv1.ListShopCustomersRequest, _ ...grpc.CallOption) (*orderv1.ListShopCustomersResponse, error) {
	f.mu.Lock()
	f.lastListReq = in
	err := f.listErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &orderv1.ListShopCustomersResponse{
		Customers:     []*orderv1.ShopCustomer{sampleShopCustomer(in.GetShopId(), w2BuyerID)},
		Total:         1,
		AvailableTags: []string{"mua-si", "vip"},
	}, nil
}

func (f *w2FakeOrderClient) GetShopCustomer(_ context.Context, in *orderv1.GetShopCustomerRequest, _ ...grpc.CallOption) (*orderv1.GetShopCustomerResponse, error) {
	f.mu.Lock()
	f.lastGetReq = in
	err := f.getErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	ts := timestamppb.New(time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC))
	return &orderv1.GetShopCustomerResponse{
		Customer: sampleShopCustomer(in.GetShopId(), in.GetBuyerId()),
		RecentOrders: []*orderv1.ShopCustomerOrderSummary{
			{
				OrderId:         w2OrderID,
				OrderCode:       w2OrderCode,
				Status:          orderv1.OrderStatus_ORDER_STATUS_COMPLETED,
				TotalPayableVnd: 450000,
				RefundedVnd:     50000,
				CreatedAt:       ts,
			},
		},
		OrdersTotal: 1,
	}, nil
}

func (f *w2FakeOrderClient) UpdateShopCustomerCRM(_ context.Context, in *orderv1.UpdateShopCustomerCRMRequest, _ ...grpc.CallOption) (*orderv1.UpdateShopCustomerCRMResponse, error) {
	f.mu.Lock()
	f.lastUpdateReq = in
	err := f.updateErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	c := sampleShopCustomer(in.GetShopId(), in.GetBuyerId())
	if in.GetHasNote() {
		c.Note = in.GetNote()
	}
	if in.GetHasTags() {
		c.Tags = append([]string{}, in.GetTags()...)
	}
	return &orderv1.UpdateShopCustomerCRMResponse{Customer: c}, nil
}

type w2FakeProductClient struct {
	productv1.ProductServiceClient
	mu             sync.Mutex
	lastListReq    *productv1.ListCollectionsRequest
	lastListAuth   []string
	lastGetReq     *productv1.GetCollectionRequest
	lastGetAuth    []string
	lastCreateReq  *productv1.CreateCollectionRequest
	lastUpdateReq  *productv1.UpdateCollectionRequest
	lastSetProdReq *productv1.SetCollectionProductsRequest
	lastDeleteReq  *productv1.DeleteCollectionRequest

	getShopOverride string
	listErr         error
	getErr          error
	createErr       error
	updateErr       error
	setProdErr      error
	deleteErr       error
}

func sampleCollectionProto(id, shopID string, kind productv1.CollectionType) *productv1.Collection {
	ts := timestamppb.New(time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC))
	col := &productv1.Collection{
		Id:            id,
		ShopId:        shopID,
		Title:         "Gốm tuyển chọn",
		Slug:          "gom-tuyen-chon",
		Description:   "Các mẫu gốm thủ công",
		CoverImageUrl: "/media/shops/" + shopID + "/" + strings.Repeat("a", 64) + ".jpg",
		Type:          kind,
		SortOrder:     productv1.CollectionSortOrder_COLLECTION_SORT_ORDER_MANUAL,
		IsVisible:     true,
		Position:      1,
		ProductCount:  1,
		CreatedAt:     ts,
		UpdatedAt:     ts,
	}
	if kind == productv1.CollectionType_COLLECTION_TYPE_MANUAL {
		col.ManualProductIds = []string{w2ProdID}
	} else {
		col.SmartRules = &productv1.CollectionSmartRules{
			Match:       productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ALL,
			CategoryIds: []string{w2CatID},
			MinPriceVnd: 100000,
			MaxPriceVnd: 500000,
			InStockOnly: true,
		}
	}
	return col
}

func sampleCollectionProductProto(shopID string) *productv1.Product {
	return &productv1.Product{
		Id:              w2ProdID,
		ShopId:          shopID,
		CategoryId:      w2CatID,
		Name:            "Ấm trà men ngọc",
		Slug:            "am-tra-men-ngoc",
		Description:     "Gốm thủ công",
		Images:          []string{"/products/ceramic.jpg"},
		Status:          productv1.ProductStatus_PRODUCT_STATUS_APPROVED,
		RejectionReason: "internal-note",
		MinPriceVnd:     250000,
		MaxPriceVnd:     250000,
		FlaggedKeywords: []string{"flagged-term"},
		Skus: []*productv1.SKU{
			{
				Id:                w2SKUID,
				ProductId:         w2ProdID,
				ShopId:            shopID,
				SkuCode:           "AM-01",
				Name:              "Mặc định",
				PriceVnd:          250000,
				Stock:             10,
				AvailableStock:    10,
				CommissionRateBps: 500,
				IsActive:          true,
			},
		},
	}
}

func (f *w2FakeProductClient) ListCollections(ctx context.Context, in *productv1.ListCollectionsRequest, _ ...grpc.CallOption) (*productv1.ListCollectionsResponse, error) {
	f.mu.Lock()
	f.lastListReq = in
	f.lastListAuth = w2OutgoingAuthHeader(ctx)
	err := f.listErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &productv1.ListCollectionsResponse{
		Collections: []*productv1.Collection{sampleCollectionProto(w2ColID, in.GetShopId(), productv1.CollectionType_COLLECTION_TYPE_MANUAL)},
		Total:       1,
	}, nil
}

func (f *w2FakeProductClient) GetCollection(ctx context.Context, in *productv1.GetCollectionRequest, _ ...grpc.CallOption) (*productv1.GetCollectionResponse, error) {
	f.mu.Lock()
	f.lastGetReq = in
	f.lastGetAuth = w2OutgoingAuthHeader(ctx)
	shopID := in.GetShopId()
	if shopID == "" {
		shopID = w2ShopAID
	}
	if f.getShopOverride != "" {
		shopID = f.getShopOverride
	}
	err := f.getErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	colID := in.GetId()
	if colID == "" {
		colID = w2ColID
	}
	prods := []*productv1.Product{}
	var total int64
	if in.GetIncludeProducts() {
		prods = []*productv1.Product{sampleCollectionProductProto(shopID)}
		total = 1
	}
	return &productv1.GetCollectionResponse{
		Collection:    sampleCollectionProto(colID, shopID, productv1.CollectionType_COLLECTION_TYPE_MANUAL),
		Products:      prods,
		ProductsTotal: total,
	}, nil
}

func (f *w2FakeProductClient) CreateCollection(_ context.Context, in *productv1.CreateCollectionRequest, _ ...grpc.CallOption) (*productv1.CreateCollectionResponse, error) {
	f.mu.Lock()
	f.lastCreateReq = in
	err := f.createErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	col := sampleCollectionProto(w2ColID, w2ShopAID, in.GetType())
	col.Title = in.GetTitle()
	col.IsVisible = in.GetIsVisible()
	return &productv1.CreateCollectionResponse{Collection: col}, nil
}

func (f *w2FakeProductClient) UpdateCollection(_ context.Context, in *productv1.UpdateCollectionRequest, _ ...grpc.CallOption) (*productv1.UpdateCollectionResponse, error) {
	f.mu.Lock()
	f.lastUpdateReq = in
	err := f.updateErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	col := sampleCollectionProto(in.GetId(), w2ShopAID, productv1.CollectionType_COLLECTION_TYPE_SMART)
	if in.GetTitle() != "" {
		col.Title = in.GetTitle()
	}
	col.Description = in.GetDescription()
	if in.GetHasIsVisible() {
		col.IsVisible = in.GetIsVisible()
	}
	return &productv1.UpdateCollectionResponse{Collection: col}, nil
}

func (f *w2FakeProductClient) SetCollectionProducts(_ context.Context, in *productv1.SetCollectionProductsRequest, _ ...grpc.CallOption) (*productv1.SetCollectionProductsResponse, error) {
	f.mu.Lock()
	f.lastSetProdReq = in
	err := f.setProdErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	col := sampleCollectionProto(in.GetCollectionId(), w2ShopAID, productv1.CollectionType_COLLECTION_TYPE_MANUAL)
	col.ManualProductIds = append([]string{}, in.GetProductIds()...)
	col.ProductCount = int32(len(in.GetProductIds()))
	return &productv1.SetCollectionProductsResponse{Collection: col}, nil
}

func (f *w2FakeProductClient) DeleteCollection(_ context.Context, in *productv1.DeleteCollectionRequest, _ ...grpc.CallOption) (*productv1.DeleteCollectionResponse, error) {
	f.mu.Lock()
	f.lastDeleteReq = in
	err := f.deleteErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &productv1.DeleteCollectionResponse{Ok: true}, nil
}

type w2FakeUserClient struct {
	userv1.UserServiceClient
	mu                sync.Mutex
	lastPublicListReq *userv1.ListPublicSitePagesByHostRequest
	lastPublicListAut []string
	lastPublicGetReq  *userv1.GetPublicSitePageByHostRequest
	lastPublicGetAut  []string
	lastListReq       *userv1.ListSitePagesRequest
	lastGetReq        *userv1.GetSitePageRequest
	lastCreateReq     *userv1.CreateSitePageRequest
	lastUpdateReq     *userv1.UpdateSitePageDraftRequest
	lastPublishReq    *userv1.PublishSitePageRequest
	lastUnpublishReq  *userv1.UnpublishSitePageRequest
	lastDeleteReq     *userv1.DeleteSitePageRequest

	publicListErr error
	publicGetErr  error
	listErr       error
	getErr        error
	createErr     error
	updateErr     error
	publishErr    error
	unpublishErr  error
	deleteErr     error
}

func sampleSitePageProto(shopID string, status userv1.SitePageStatus) *userv1.SitePage {
	ts := timestamppb.New(time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC))
	return &userv1.SitePage{
		Id:                    w2PageID,
		SiteId:                w2SiteID,
		ShopId:                shopID,
		Slug:                  "huong-dan-bao-quan",
		IsSystem:              false,
		Status:                status,
		Title:                 "Hướng dẫn bảo quản",
		MetaTitle:             "Hướng dẫn bảo quản gốm",
		MetaDescription:       "Cách vệ sinh và giữ độ bền sản phẩm.",
		OgImageUrl:            "/banners/vietnam-workshop.jpg",
		BlocksJson:            `[{"id":"b1","type":"heading","props":{"text":"Lưu ý","level":"h2"}}]`,
		HasUnpublishedChanges: true,
		PublishedAt:           ts,
		CreatedAt:             ts,
		UpdatedAt:             ts,
	}
}

func (f *w2FakeUserClient) ListPublicSitePagesByHost(ctx context.Context, in *userv1.ListPublicSitePagesByHostRequest, _ ...grpc.CallOption) (*userv1.ListPublicSitePagesByHostResponse, error) {
	f.mu.Lock()
	f.lastPublicListReq = in
	f.lastPublicListAut = w2OutgoingAuthHeader(ctx)
	err := f.publicListErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(w2ShopAID, userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED)
	p.BlocksJson = ""
	return &userv1.ListPublicSitePagesByHostResponse{Pages: []*userv1.SitePage{p}}, nil
}

func (f *w2FakeUserClient) GetPublicSitePageByHost(ctx context.Context, in *userv1.GetPublicSitePageByHostRequest, _ ...grpc.CallOption) (*userv1.GetPublicSitePageByHostResponse, error) {
	f.mu.Lock()
	f.lastPublicGetReq = in
	f.lastPublicGetAut = w2OutgoingAuthHeader(ctx)
	err := f.publicGetErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(w2ShopAID, userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED)
	p.Slug = in.GetSlug()
	return &userv1.GetPublicSitePageByHostResponse{Page: p}, nil
}

func (f *w2FakeUserClient) ListSitePages(_ context.Context, in *userv1.ListSitePagesRequest, _ ...grpc.CallOption) (*userv1.ListSitePagesResponse, error) {
	f.mu.Lock()
	f.lastListReq = in
	err := f.listErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &userv1.ListSitePagesResponse{
		Pages: []*userv1.SitePage{sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED)},
		Total: 1,
	}, nil
}

func (f *w2FakeUserClient) GetSitePage(_ context.Context, in *userv1.GetSitePageRequest, _ ...grpc.CallOption) (*userv1.GetSitePageResponse, error) {
	f.mu.Lock()
	f.lastGetReq = in
	err := f.getErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &userv1.GetSitePageResponse{
		Page: sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_DRAFT),
	}, nil
}

func (f *w2FakeUserClient) CreateSitePage(_ context.Context, in *userv1.CreateSitePageRequest, _ ...grpc.CallOption) (*userv1.CreateSitePageResponse, error) {
	f.mu.Lock()
	f.lastCreateReq = in
	err := f.createErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_DRAFT)
	p.Slug = in.GetSlug()
	p.Title = in.GetTitle()
	p.BlocksJson = in.GetBlocksJson()
	p.HasUnpublishedChanges = false
	return &userv1.CreateSitePageResponse{Page: p}, nil
}

func (f *w2FakeUserClient) UpdateSitePageDraft(_ context.Context, in *userv1.UpdateSitePageDraftRequest, _ ...grpc.CallOption) (*userv1.UpdateSitePageDraftResponse, error) {
	f.mu.Lock()
	f.lastUpdateReq = in
	err := f.updateErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED)
	p.Title = in.GetTitle()
	p.BlocksJson = in.GetBlocksJson()
	return &userv1.UpdateSitePageDraftResponse{Page: p}, nil
}

func (f *w2FakeUserClient) PublishSitePage(_ context.Context, in *userv1.PublishSitePageRequest, _ ...grpc.CallOption) (*userv1.PublishSitePageResponse, error) {
	f.mu.Lock()
	f.lastPublishReq = in
	err := f.publishErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_PUBLISHED)
	p.HasUnpublishedChanges = false
	return &userv1.PublishSitePageResponse{Page: p}, nil
}

func (f *w2FakeUserClient) UnpublishSitePage(_ context.Context, in *userv1.UnpublishSitePageRequest, _ ...grpc.CallOption) (*userv1.UnpublishSitePageResponse, error) {
	f.mu.Lock()
	f.lastUnpublishReq = in
	err := f.unpublishErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	p := sampleSitePageProto(in.GetShopId(), userv1.SitePageStatus_SITE_PAGE_STATUS_HIDDEN)
	p.HasUnpublishedChanges = false
	return &userv1.UnpublishSitePageResponse{Page: p}, nil
}

func (f *w2FakeUserClient) DeleteSitePage(_ context.Context, in *userv1.DeleteSitePageRequest, _ ...grpc.CallOption) (*userv1.DeleteSitePageResponse, error) {
	f.mu.Lock()
	f.lastDeleteReq = in
	err := f.deleteErr
	f.mu.Unlock()
	if err != nil {
		return nil, err
	}
	return &userv1.DeleteSitePageResponse{Ok: true}, nil
}

type w2TestEnv struct {
	handler         http.Handler
	orders          *w2FakeOrderClient
	products        *w2FakeProductClient
	users           *w2FakeUserClient
	sellerATok      string
	sellerNoShopTok string
	buyerTok        string
	adminTok        string
}

func newW2TestEnv(t *testing.T) *w2TestEnv {
	t.Helper()
	mgr, err := authtest.NewManager("w2-router-test-secret", 15*time.Minute)
	if err != nil {
		t.Fatalf("auth.NewManager: %v", err)
	}
	sign := func(uid, role, shopID string) string {
		tok, _, _, sErr := mgr.SignAccessToken(uid, role, shopID)
		if sErr != nil {
			t.Fatalf("SignAccessToken: %v", sErr)
		}
		return tok
	}
	orders := &w2FakeOrderClient{}
	products := &w2FakeProductClient{}
	users := &w2FakeUserClient{}
	h := New(Dependencies{
		ServiceName: "gateway-w2-test",
		Clients: &clients.Clients{
			Order:   orders,
			Product: products,
			User:    users,
			Timeout: 5 * time.Second,
		},
		AuthManager: mgr,
		Logger:      logger.New("gateway-w2-test", logger.WithWriter(io.Discard)),
	})
	return &w2TestEnv{
		handler:         h,
		orders:          orders,
		products:        products,
		users:           users,
		sellerATok:      sign("seller-a", auth.RoleSeller, w2ShopAID),
		sellerNoShopTok: sign("seller-none", auth.RoleSeller, ""),
		buyerTok:        sign(w2BuyerID, auth.RoleBuyer, ""),
		adminTok:        sign("admin-1", auth.RoleAdmin, ""),
	}
}

func (e *w2TestEnv) do(t *testing.T, method, target, tok, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var bodyReader io.Reader
	if body != "" {
		bodyReader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, target, bodyReader)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	var parsed map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &parsed)
	return rec, parsed
}

func TestW2SellerRoutesRBACAndShopIsolation(t *testing.T) {
	env := newW2TestEnv(t)

	sellerRoutes := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodGet, "/api/v1/seller/customers", ""},
		{http.MethodGet, "/api/v1/seller/customers/" + w2BuyerID, ""},
		{http.MethodPatch, "/api/v1/seller/customers/" + w2BuyerID, `{"note":"ok"}`},
		{http.MethodGet, "/api/v1/seller/collections", ""},
		{http.MethodPost, "/api/v1/seller/collections", `{"title":"T","type":"MANUAL"}`},
		{http.MethodGet, "/api/v1/seller/collections/" + w2ColID, ""},
		{http.MethodPut, "/api/v1/seller/collections/" + w2ColID, `{"title":"T"}`},
		{http.MethodPut, "/api/v1/seller/collections/" + w2ColID + "/products", `{"product_ids":[]}`},
		{http.MethodDelete, "/api/v1/seller/collections/" + w2ColID, ""},
		{http.MethodGet, "/api/v1/seller/site/pages", ""},
		{http.MethodPost, "/api/v1/seller/site/pages", `{"slug":"faq","title":"FAQ","blocks":[]}`},
		{http.MethodGet, "/api/v1/seller/site/pages/" + w2PageID, ""},
		{http.MethodPut, "/api/v1/seller/site/pages/" + w2PageID, `{"slug":"faq","title":"FAQ","blocks":[]}`},
		{http.MethodPost, "/api/v1/seller/site/pages/" + w2PageID + "/publish", ""},
		{http.MethodPost, "/api/v1/seller/site/pages/" + w2PageID + "/unpublish", ""},
		{http.MethodDelete, "/api/v1/seller/site/pages/" + w2PageID, ""},
	}

	for _, rt := range sellerRoutes {
		if rec, _ := env.do(t, rt.method, rt.path, "", rt.body); rec.Code != http.StatusUnauthorized {
			t.Errorf("anonymous %s %s: want 401, got %d (%s)", rt.method, rt.path, rec.Code, rec.Body.String())
		}
		for role, tok := range map[string]string{
			"buyer":          env.buyerTok,
			"admin":          env.adminTok,
			"seller_no_shop": env.sellerNoShopTok,
		} {
			if rec, _ := env.do(t, rt.method, rt.path, tok, rt.body); rec.Code != http.StatusForbidden {
				t.Errorf("%s %s %s: want 403, got %d (%s)", role, rt.method, rt.path, rec.Code, rec.Body.String())
			}
		}
	}

	// Seller cannot spoof shop_id via query or body.
	rec, _ := env.do(t, http.MethodGet, "/api/v1/seller/customers?shop_id="+w2ShopBID, env.sellerATok, "")
	if rec.Code != http.StatusOK || env.orders.lastListReq.GetShopId() != w2ShopAID {
		t.Fatalf("seller customers shop isolation failed: code=%d shop=%q", rec.Code, env.orders.lastListReq.GetShopId())
	}

	rec, _ = env.do(t, http.MethodPatch, "/api/v1/seller/customers/"+w2BuyerID, env.sellerATok, `{"shop_id":"`+w2ShopBID+`","note":"vip"}`)
	if rec.Code != http.StatusOK || env.orders.lastUpdateReq.GetShopId() != w2ShopAID {
		t.Fatalf("seller update customer shop isolation failed: code=%d shop=%q", rec.Code, env.orders.lastUpdateReq.GetShopId())
	}

	rec, _ = env.do(t, http.MethodGet, "/api/v1/seller/collections?shop_id="+w2ShopBID, env.sellerATok, "")
	if rec.Code != http.StatusOK || env.products.lastListReq.GetShopId() != w2ShopAID || !env.products.lastListReq.GetIncludeHidden() {
		t.Fatalf("seller collections shop isolation failed: code=%d req=%+v", rec.Code, env.products.lastListReq)
	}

	// Accessing another shop's visible collection via seller GET /{id} must return 403.
	env.products.getShopOverride = w2ShopBID
	rec, _ = env.do(t, http.MethodGet, "/api/v1/seller/collections/"+w2ColOther, env.sellerATok, "")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("seller GET foreign collection: want 403, got %d (%s)", rec.Code, rec.Body.String())
	}
	env.products.getShopOverride = ""

	rec, _ = env.do(t, http.MethodGet, "/api/v1/seller/site/pages?shop_id="+w2ShopBID, env.sellerATok, "")
	if rec.Code != http.StatusOK || env.users.lastListReq.GetShopId() != w2ShopAID {
		t.Fatalf("seller site pages shop isolation failed: code=%d shop=%q", rec.Code, env.users.lastListReq.GetShopId())
	}

	rec, _ = env.do(t, http.MethodPost, "/api/v1/seller/site/pages", env.sellerATok, `{"shop_id":"`+w2ShopBID+`","slug":"faq","title":"FAQ","blocks":[]}`)
	if rec.Code != http.StatusCreated || env.users.lastCreateReq.GetShopId() != w2ShopAID {
		t.Fatalf("seller create site page shop isolation failed: code=%d shop=%q", rec.Code, env.users.lastCreateReq.GetShopId())
	}
}

func TestW2PublicRoutesStripAuthorizationAndFilterDTOs(t *testing.T) {
	env := newW2TestEnv(t)

	// 1. GET /api/v1/collections?shop_id=<uuid> strips Authorization header.
	rec, body := env.do(t, http.MethodGet, "/api/v1/collections?shop_id="+w2ShopAID+"&page=1&page_size=200", env.sellerATok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /collections: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if len(env.products.lastListAuth) != 0 {
		t.Fatalf("GET /collections leaked Authorization to upstream: %v", env.products.lastListAuth)
	}
	if env.products.lastListReq.GetIncludeHidden() || env.products.lastListReq.GetPageSize() != 100 {
		t.Fatalf("GET /collections unexpected req: %+v", env.products.lastListReq)
	}
	items, _ := body["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("GET /collections want 1 item, got %+v", body)
	}
	firstCol, _ := items[0].(map[string]any)
	if _, hasManual := firstCol["manual_product_ids"]; hasManual {
		t.Fatalf("public collection list leaked manual_product_ids: %+v", firstCol)
	}

	// Missing/non-UUID shop_id -> 400.
	for _, bad := range []string{"/api/v1/collections", "/api/v1/collections?shop_id=not-a-uuid"} {
		if r, _ := env.do(t, http.MethodGet, bad, "", ""); r.Code != http.StatusBadRequest {
			t.Errorf("GET %s: want 400, got %d", bad, r.Code)
		}
	}

	// 2. GET /api/v1/collections/slug/{slug}?shop_id=<uuid> strips Authorization & hides internal product fields.
	rec, body = env.do(t, http.MethodGet, "/api/v1/collections/slug/gom-tuyen-chon?shop_id="+w2ShopAID+"&sort_by=PRICE_ASC", env.adminTok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /collections/slug: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if len(env.products.lastGetAuth) != 0 {
		t.Fatalf("GET /collections/slug leaked Authorization: %v", env.products.lastGetAuth)
	}
	if !env.products.lastGetReq.GetIncludeProducts() || env.products.lastGetReq.GetSortBy() != "price_asc" {
		t.Fatalf("GET /collections/slug unexpected req: %+v", env.products.lastGetReq)
	}
	colMap, _ := body["collection"].(map[string]any)
	if _, hasManual := colMap["manual_product_ids"]; hasManual {
		t.Fatalf("public collection detail leaked manual_product_ids: %+v", colMap)
	}
	prods, _ := body["products"].([]any)
	if len(prods) != 1 {
		t.Fatalf("expected 1 product, got %+v", body)
	}
	p0, _ := prods[0].(map[string]any)
	if _, hasFlagged := p0["flagged_keywords"]; hasFlagged {
		t.Fatalf("public collection product leaked flagged_keywords: %+v", p0)
	}
	skus, _ := p0["skus"].([]any)
	sku0, _ := skus[0].(map[string]any)
	if _, hasComm := sku0["commission_rate_bps"]; hasComm {
		t.Fatalf("public collection SKU leaked commission_rate_bps: %+v", sku0)
	}

	// Non-UUID shop_id -> 400.
	if r, _ := env.do(t, http.MethodGet, "/api/v1/collections/slug/gom?shop_id=bad", "", ""); r.Code != http.StatusBadRequest {
		t.Fatalf("GET /collections/slug invalid shop_id: want 400, got %d", r.Code)
	}

	// 3. GET /api/v1/sites/by-host/pages?host=... strips Authorization and returns compact list.
	rec, body = env.do(t, http.MethodGet, "/api/v1/sites/by-host/pages?host="+w2SiteHost, env.sellerATok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /sites/by-host/pages: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if len(env.users.lastPublicListAut) != 0 {
		t.Fatalf("GET /sites/by-host/pages leaked Authorization: %v", env.users.lastPublicListAut)
	}
	pages, _ := body["pages"].([]any)
	if len(pages) != 1 {
		t.Fatalf("expected 1 public page, got %+v", body)
	}
	pg0, _ := pages[0].(map[string]any)
	if pg0["slug"] != "huong-dan-bao-quan" || pg0["title"] != "Hướng dẫn bảo quản" {
		t.Fatalf("unexpected public page list item: %+v", pg0)
	}
	if _, hasBlocks := pg0["blocks"]; hasBlocks {
		t.Fatalf("compact public page list should omit blocks: %+v", pg0)
	}
	if r, _ := env.do(t, http.MethodGet, "/api/v1/sites/by-host/pages", "", ""); r.Code != http.StatusBadRequest {
		t.Fatalf("GET /sites/by-host/pages missing host: want 400, got %d", r.Code)
	}

	// 4. GET /api/v1/sites/by-host/pages/{slug}?host=... strips Authorization and returns blocks[].
	rec, body = env.do(t, http.MethodGet, "/api/v1/sites/by-host/pages/huong-dan-bao-quan?host="+w2SiteHost, env.adminTok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /sites/by-host/pages/{slug}: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if len(env.users.lastPublicGetAut) != 0 {
		t.Fatalf("GET /sites/by-host/pages/{slug} leaked Authorization: %v", env.users.lastPublicGetAut)
	}
	pageObj, _ := body["page"].(map[string]any)
	if _, hasUnpub := pageObj["has_unpublished_changes"]; hasUnpub {
		t.Fatalf("public site page leaked has_unpublished_changes: %+v", pageObj)
	}
	blocks, ok := pageObj["blocks"].([]any)
	if !ok || len(blocks) != 1 {
		t.Fatalf("public site page blocks should be JSON array of 1: %+v", pageObj)
	}
	if r, _ := env.do(t, http.MethodGet, "/api/v1/sites/by-host/pages/about", "", ""); r.Code != http.StatusBadRequest {
		t.Fatalf("GET /sites/by-host/pages/{slug} missing host: want 400, got %d", r.Code)
	}
}

func TestW2CustomersJSONAndPaginationClamping(t *testing.T) {
	env := newW2TestEnv(t)

	// List clamps page_size > 100 to 100 (no 400, contract §9.5) and returns §4.1 JSON keys.
	rec, body := env.do(t, http.MethodGet, "/api/v1/seller/customers?keyword=Ha&tag=vip&min_spent_vnd=100000&min_orders=2&sort_by=total_spent_desc&page=1&page_size=500", env.sellerATok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /seller/customers: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if env.orders.lastListReq.GetPageSize() != 100 || env.orders.lastListReq.GetMinSpentVnd() != 100000 || env.orders.lastListReq.GetMinOrders() != 2 {
		t.Fatalf("unexpected ListShopCustomers req: %+v", env.orders.lastListReq)
	}
	if body["page_size"] != float64(100) || body["total"] != float64(1) {
		t.Fatalf("unexpected customers pagination envelope: %+v", body)
	}
	availTags, _ := body["available_tags"].([]any)
	if len(availTags) != 2 {
		t.Fatalf("expected available_tags, got %+v", body)
	}
	items, _ := body["items"].([]any)
	cust, _ := items[0].(map[string]any)
	if _, hasEmail := cust["email_masked"]; hasEmail {
		t.Fatalf("customer DTO must not include email_masked: %+v", cust)
	}
	if cust["display_name"] != "Lê Thu Hà" || cust["phone_masked"] != "090***6789" || cust["total_spent_vnd"] != float64(850000) || cust["last_order_status"] != "COMPLETED" {
		t.Fatalf("unexpected customer DTO: %+v", cust)
	}

	// Pagination overflow & negative filters -> 400.
	for _, bad := range []string{
		"/api/v1/seller/customers?page=999999999",
		"/api/v1/seller/customers?min_spent_vnd=-1",
		"/api/v1/seller/customers?min_orders=-2",
		"/api/v1/seller/customers?sort_by=bogus",
	} {
		if r, _ := env.do(t, http.MethodGet, bad, env.sellerATok, ""); r.Code != http.StatusBadRequest {
			t.Errorf("GET %s: want 400, got %d", bad, r.Code)
		}
	}

	// Get customer clamps orders_page_size > 50 to 50 and returns PII-free orders.
	rec, body = env.do(t, http.MethodGet, "/api/v1/seller/customers/"+w2BuyerID+"?orders_page=1&orders_page_size=250", env.sellerATok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /seller/customers/{buyer_id}: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if env.orders.lastGetReq.GetOrdersPageSize() != 50 || body["orders_page_size"] != float64(50) || body["orders_total"] != float64(1) {
		t.Fatalf("orders_page_size clamping failed: req=%+v body=%+v", env.orders.lastGetReq, body)
	}
	orders, _ := body["orders"].([]any)
	o0, _ := orders[0].(map[string]any)
	if o0["order_id"] != w2OrderID || o0["order_code"] != w2OrderCode || o0["status"] != "COMPLETED" || o0["total_payable_vnd"] != float64(450000) || o0["refunded_vnd"] != float64(50000) {
		t.Fatalf("unexpected order summary DTO: %+v", o0)
	}
	if r, _ := env.do(t, http.MethodGet, "/api/v1/seller/customers/"+w2BuyerID+"?orders_page=999999999", env.sellerATok, ""); r.Code != http.StatusBadRequest {
		t.Fatalf("orders_page overflow: want 400, got %d", r.Code)
	}
	if r, _ := env.do(t, http.MethodGet, "/api/v1/seller/customers/bad!id", env.sellerATok, ""); r.Code != http.StatusBadRequest {
		t.Fatalf("invalid buyer_id: want 400, got %d", r.Code)
	}

	// PATCH customer CRM presence flags.
	if r, _ := env.do(t, http.MethodPatch, "/api/v1/seller/customers/"+w2BuyerID, env.sellerATok, `{}`); r.Code != http.StatusBadRequest {
		t.Fatalf("empty PATCH customer: want 400, got %d", r.Code)
	}
	rec, _ = env.do(t, http.MethodPatch, "/api/v1/seller/customers/"+w2BuyerID, env.sellerATok, `{"note":"Ưu tiên"}`)
	if rec.Code != http.StatusOK || !env.orders.lastUpdateReq.GetHasNote() || env.orders.lastUpdateReq.GetHasTags() || env.orders.lastUpdateReq.GetNote() != "Ưu tiên" {
		t.Fatalf("PATCH note only failed: code=%d req=%+v", rec.Code, env.orders.lastUpdateReq)
	}
	rec, _ = env.do(t, http.MethodPatch, "/api/v1/seller/customers/"+w2BuyerID, env.sellerATok, `{"tags":["vip"]}`)
	if rec.Code != http.StatusOK || env.orders.lastUpdateReq.GetHasNote() || !env.orders.lastUpdateReq.GetHasTags() || len(env.orders.lastUpdateReq.GetTags()) != 1 {
		t.Fatalf("PATCH tags only failed: code=%d req=%+v", rec.Code, env.orders.lastUpdateReq)
	}
}

func TestW2CollectionsSemanticsAndJSON(t *testing.T) {
	env := newW2TestEnv(t)

	// POST defaults is_visible=true when omitted (§9.5).
	rec, body := env.do(t, http.MethodPost, "/api/v1/seller/collections", env.sellerATok, `{"title":"Mới về","type":"MANUAL"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /seller/collections: want 201, got %d (%s)", rec.Code, rec.Body.String())
	}
	if !env.products.lastCreateReq.GetIsVisible() || env.products.lastCreateReq.GetType() != productv1.CollectionType_COLLECTION_TYPE_MANUAL {
		t.Fatalf("POST default is_visible=true failed: %+v", env.products.lastCreateReq)
	}
	if col, _ := body["collection"].(map[string]any); col["id"] != w2ColID || col["type"] != "MANUAL" {
		t.Fatalf("unexpected created collection JSON: %+v", body)
	}

	// POST explicit is_visible=false is honored.
	rec, _ = env.do(t, http.MethodPost, "/api/v1/seller/collections", env.sellerATok, `{"title":"Ẩn","type":"SMART","is_visible":false,"smart_rules":{"match":"ANY","in_stock_only":true}}`)
	if rec.Code != http.StatusCreated || env.products.lastCreateReq.GetIsVisible() || env.products.lastCreateReq.GetSmartRules().GetMatch() != productv1.CollectionRuleMatch_COLLECTION_RULE_MATCH_ANY {
		t.Fatalf("POST explicit is_visible=false failed: code=%d req=%+v", rec.Code, env.products.lastCreateReq)
	}

	// PUT without optional fields keeps has_* false while sending text fields (§9.5).
	rec, _ = env.do(t, http.MethodPut, "/api/v1/seller/collections/"+w2ColID, env.sellerATok, `{"title":"Đổi tên","slug":"doi-ten","description":"","cover_image_url":""}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /seller/collections: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	upd := env.products.lastUpdateReq
	if upd.GetHasSmartRules() || upd.GetHasIsVisible() || upd.GetHasPosition() || upd.GetTitle() != "Đổi tên" || upd.GetSlug() != "doi-ten" {
		t.Fatalf("PUT without optional fields set wrong flags: %+v", upd)
	}

	// PUT with smart_rules, is_visible, position sets all has_* true.
	rec, _ = env.do(t, http.MethodPut, "/api/v1/seller/collections/"+w2ColID, env.sellerATok, `{"title":"Smart","smart_rules":{"match":"ALL","min_price_vnd":100000},"is_visible":false,"position":3}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /seller/collections with optional fields: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	upd = env.products.lastUpdateReq
	if !upd.GetHasSmartRules() || !upd.GetHasIsVisible() || upd.GetIsVisible() || !upd.GetHasPosition() || upd.GetPosition() != 3 {
		t.Fatalf("PUT optional has_* flags mismatch: %+v", upd)
	}

	// GET seller collection retains seller fields (manual_product_ids, product commission_rate_bps, flagged_keywords).
	rec, body = env.do(t, http.MethodGet, "/api/v1/seller/collections/"+w2ColID, env.sellerATok, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /seller/collections/{id}: want 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	colMap, _ := body["collection"].(map[string]any)
	if ids, ok := colMap["manual_product_ids"].([]any); !ok || len(ids) != 1 {
		t.Fatalf("seller collection detail missing manual_product_ids: %+v", colMap)
	}
	prods, _ := body["products"].([]any)
	p0, _ := prods[0].(map[string]any)
	if _, hasFlagged := p0["flagged_keywords"]; !hasFlagged {
		t.Fatalf("seller collection product should retain flagged_keywords: %+v", p0)
	}

	// PUT /products requires product_ids array; empty array clears.
	if r, _ := env.do(t, http.MethodPut, "/api/v1/seller/collections/"+w2ColID+"/products", env.sellerATok, `{}`); r.Code != http.StatusBadRequest {
		t.Fatalf("PUT /products missing array: want 400, got %d", r.Code)
	}
	rec, _ = env.do(t, http.MethodPut, "/api/v1/seller/collections/"+w2ColID+"/products", env.sellerATok, `{"product_ids":["`+w2ProdID+`"]}`)
	if rec.Code != http.StatusOK || len(env.products.lastSetProdReq.GetProductIds()) != 1 {
		t.Fatalf("PUT /products failed: code=%d req=%+v", rec.Code, env.products.lastSetProdReq)
	}

	// DELETE returns {"ok":true}.
	rec, body = env.do(t, http.MethodDelete, "/api/v1/seller/collections/"+w2ColID, env.sellerATok, "")
	if rec.Code != http.StatusOK || body["ok"] != true {
		t.Fatalf("DELETE /seller/collections/{id}: want 200 ok=true, got %d %+v", rec.Code, body)
	}
}

func TestW2SitePagesJSONAndWorkflow(t *testing.T) {
	env := newW2TestEnv(t)

	// POST creates page and forwards blocks JSON verbatim.
	rec, body := env.do(t, http.MethodPost, "/api/v1/seller/site/pages", env.sellerATok,
		`{"slug":"huong-dan","title":"Hướng dẫn","meta_title":"HD","meta_description":"Mô tả","og_image_url":"/banners/vietnam-workshop.jpg","blocks":[{"id":"b1","type":"paragraph","props":{"text":"Xin chào"}}]}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /seller/site/pages: want 201, got %d (%s)", rec.Code, rec.Body.String())
	}
	if env.users.lastCreateReq.GetBlocksJson() != `[{"id":"b1","type":"paragraph","props":{"text":"Xin chào"}}]` {
		t.Fatalf("blocks not forwarded verbatim: %q", env.users.lastCreateReq.GetBlocksJson())
	}
	pageObj, _ := body["page"].(map[string]any)
	if pageObj["status"] != "DRAFT" || pageObj["slug"] != "huong-dan" {
		t.Fatalf("unexpected created site page JSON: %+v", pageObj)
	}

	// POST without blocks defaults to "[]".
	rec, _ = env.do(t, http.MethodPost, "/api/v1/seller/site/pages", env.sellerATok, `{"slug":"gioi-thieu","title":"Giới thiệu"}`)
	if rec.Code != http.StatusCreated || env.users.lastCreateReq.GetBlocksJson() != "[]" {
		t.Fatalf("POST without blocks should send []: code=%d blocks=%q", rec.Code, env.users.lastCreateReq.GetBlocksJson())
	}

	// GET list returns pages + pagination.
	rec, body = env.do(t, http.MethodGet, "/api/v1/seller/site/pages?page=1&page_size=200", env.sellerATok, "")
	if rec.Code != http.StatusOK || body["page_size"] != float64(100) || body["total"] != float64(1) {
		t.Fatalf("GET /seller/site/pages: got %d %+v", rec.Code, body)
	}
	pages, _ := body["pages"].([]any)
	pg0, _ := pages[0].(map[string]any)
	if pg0["has_unpublished_changes"] != true {
		t.Fatalf("seller site page missing has_unpublished_changes: %+v", pg0)
	}

	// GET, PUT, publish, unpublish, DELETE.
	rec, body = env.do(t, http.MethodGet, "/api/v1/seller/site/pages/"+w2PageID, env.sellerATok, "")
	if rec.Code != http.StatusOK || body["page"] == nil {
		t.Fatalf("GET /seller/site/pages/{id}: got %d %+v", rec.Code, body)
	}
	rec, body = env.do(t, http.MethodPut, "/api/v1/seller/site/pages/"+w2PageID, env.sellerATok, `{"slug":"huong-dan","title":"Cập nhật","blocks":[]}`)
	if rec.Code != http.StatusOK || body["page"] == nil {
		t.Fatalf("PUT /seller/site/pages/{id}: got %d %+v", rec.Code, body)
	}
	rec, body = env.do(t, http.MethodPost, "/api/v1/seller/site/pages/"+w2PageID+"/publish", env.sellerATok, "")
	if rec.Code != http.StatusOK || body["page"].(map[string]any)["status"] != "PUBLISHED" {
		t.Fatalf("POST publish: got %d %+v", rec.Code, body)
	}
	rec, body = env.do(t, http.MethodPost, "/api/v1/seller/site/pages/"+w2PageID+"/unpublish", env.sellerATok, "")
	if rec.Code != http.StatusOK || body["page"].(map[string]any)["status"] != "HIDDEN" {
		t.Fatalf("POST unpublish: got %d %+v", rec.Code, body)
	}
	rec, body = env.do(t, http.MethodDelete, "/api/v1/seller/site/pages/"+w2PageID, env.sellerATok, "")
	if rec.Code != http.StatusOK || body["ok"] != true {
		t.Fatalf("DELETE site page: got %d %+v", rec.Code, body)
	}
}

func TestW2DomainErrorMapping(t *testing.T) {
	cases := []struct {
		name        string
		setup       func(env *w2TestEnv)
		method      string
		path        string
		body        string
		wantStatus  int
		wantErrCode string
	}{
		{
			name: "SITE_PAGE_RESERVED_SLUG",
			setup: func(env *w2TestEnv) {
				env.users.createErr = status.Error(codes.InvalidArgument, "SITE_PAGE_RESERVED_SLUG: Đường dẫn này trùng với trang hệ thống.")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/site/pages",
			body:        `{"slug":"products","title":"SP","blocks":[]}`,
			wantStatus:  http.StatusBadRequest,
			wantErrCode: "SITE_PAGE_RESERVED_SLUG",
		},
		{
			name: "COLLECTION_SLUG_TAKEN",
			setup: func(env *w2TestEnv) {
				env.products.createErr = status.Error(codes.AlreadyExists, "COLLECTION_SLUG_TAKEN: collection slug already exists in this shop")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/collections",
			body:        `{"title":"Gốm","slug":"gom","type":"MANUAL"}`,
			wantStatus:  http.StatusConflict,
			wantErrCode: "COLLECTION_SLUG_TAKEN",
		},
		{
			name: "SITE_PAGE_SLUG_TAKEN",
			setup: func(env *w2TestEnv) {
				env.users.createErr = status.Error(codes.AlreadyExists, "SITE_PAGE_SLUG_TAKEN: Đường dẫn trang nội dung đã tồn tại trên website.")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/site/pages",
			body:        `{"slug":"faq","title":"FAQ","blocks":[]}`,
			wantStatus:  http.StatusConflict,
			wantErrCode: "SITE_PAGE_SLUG_TAKEN",
		},
		{
			name: "COLLECTION_LIMIT_EXCEEDED",
			setup: func(env *w2TestEnv) {
				env.products.createErr = status.Error(codes.FailedPrecondition, "COLLECTION_LIMIT_EXCEEDED: shop has reached the maximum of 100 collections")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/collections",
			body:        `{"title":"Gốm","type":"MANUAL"}`,
			wantStatus:  http.StatusConflict,
			wantErrCode: "COLLECTION_LIMIT_EXCEEDED",
		},
		{
			name: "SITE_PAGE_LIMIT_EXCEEDED",
			setup: func(env *w2TestEnv) {
				env.users.createErr = status.Error(codes.FailedPrecondition, "SITE_PAGE_LIMIT_EXCEEDED: Website đã đạt giới hạn tối đa 30 trang nội dung.")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/site/pages",
			body:        `{"slug":"p31","title":"Trang 31","blocks":[]}`,
			wantStatus:  http.StatusConflict,
			wantErrCode: "SITE_PAGE_LIMIT_EXCEEDED",
		},
		{
			name: "SITE_PAGE_SYSTEM_PROTECTED",
			setup: func(env *w2TestEnv) {
				env.users.deleteErr = status.Error(codes.FailedPrecondition, "SITE_PAGE_SYSTEM_PROTECTED: Trang hệ thống không thể xóa.")
			},
			method:      http.MethodDelete,
			path:        "/api/v1/seller/site/pages/" + w2PageID,
			wantStatus:  http.StatusConflict,
			wantErrCode: "SITE_PAGE_SYSTEM_PROTECTED",
		},
		{
			name: "SITE_SUSPENDED",
			setup: func(env *w2TestEnv) {
				env.users.publishErr = status.Error(codes.FailedPrecondition, "SITE_SUSPENDED: Website cửa hàng hiện đang bị tạm khóa.")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/site/pages/" + w2PageID + "/publish",
			wantStatus:  http.StatusConflict,
			wantErrCode: "SITE_SUSPENDED",
		},
		{
			name: "generic AlreadyExists preserved",
			setup: func(env *w2TestEnv) {
				env.users.createErr = status.Error(codes.AlreadyExists, "duplicate record")
			},
			method:      http.MethodPost,
			path:        "/api/v1/seller/site/pages",
			body:        `{"slug":"dup","title":"Dup","blocks":[]}`,
			wantStatus:  http.StatusConflict,
			wantErrCode: "ALREADY_EXISTS",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newW2TestEnv(t)
			tc.setup(env)
			rec, body := env.do(t, tc.method, tc.path, env.sellerATok, tc.body)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status: want %d, got %d (%s)", tc.wantStatus, rec.Code, rec.Body.String())
			}
			errObj, _ := body["error"].(map[string]any)
			if errObj["code"] != tc.wantErrCode {
				t.Fatalf("error.code: want %q, got %q (%s)", tc.wantErrCode, errObj["code"], rec.Body.String())
			}
		})
	}
}
