package server

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
	"github.com/nexusmart/core/services/product/internal/store"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestValidateReviewImageURLs_BuyerMediaOwnershipAndLegacyFormats(t *testing.T) {
	buyerID := uuid.NewString()
	otherUserID := uuid.NewString()
	h64 := strings.Repeat("f", 64)

	cases := []struct {
		name     string
		urls     []string
		callerID string
		wantCode codes.Code
	}{
		{
			name:     "own buyer media jpg accepted",
			urls:     []string{"/media/users/" + buyerID + "/" + h64 + ".jpg"},
			callerID: buyerID,
			wantCode: codes.OK,
		},
		{
			name:     "own buyer media png and webp accepted",
			urls:     []string{"/media/users/" + buyerID + "/" + h64 + ".png", "/media/users/" + buyerID + "/" + h64 + ".webp"},
			callerID: buyerID,
			wantCode: codes.OK,
		},
		{
			name:     "other user media rejected with InvalidArgument",
			urls:     []string{"/media/users/" + otherUserID + "/" + h64 + ".png"},
			callerID: buyerID,
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "empty caller rejected for buyer media",
			urls:     []string{"/media/users/" + buyerID + "/" + h64 + ".png"},
			callerID: "",
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "malformed buyer media svg rejected",
			urls:     []string{"/media/users/" + buyerID + "/" + h64 + ".svg"},
			callerID: buyerID,
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "malformed buyer media traversal rejected",
			urls:     []string{"/media/users/" + buyerID + "/../" + h64 + ".jpg"},
			callerID: buyerID,
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "malformed buyer media short hash rejected",
			urls:     []string{"/media/users/" + buyerID + "/abc123.jpg"},
			callerID: buyerID,
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "shop media path rejected for review",
			urls:     []string{"/media/shops/" + buyerID + "/" + h64 + ".jpg"},
			callerID: buyerID,
			wantCode: codes.InvalidArgument,
		},
		{
			name:     "legacy /products/ path still accepted",
			urls:     []string{"/products/demo-item.png"},
			callerID: buyerID,
			wantCode: codes.OK,
		},
		{
			name:     "legacy https URL still accepted",
			urls:     []string{"https://cdn.example.com/reviews/photo.jpg"},
			callerID: buyerID,
			wantCode: codes.OK,
		},
		{
			name:     "mixed own buyer media and legacy formats accepted",
			urls:     []string{"/media/users/" + buyerID + "/" + h64 + ".png", "/products/legacy.jpg", "https://cdn.example.com/ok.webp"},
			callerID: buyerID,
			wantCode: codes.OK,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := validateReviewImageURLs(tc.urls, tc.callerID)
			if status.Code(err) != tc.wantCode {
				t.Fatalf("validateReviewImageURLs(%v, %q) code=%v err=%v, want %v", tc.urls, tc.callerID, status.Code(err), err, tc.wantCode)
			}
			if tc.wantCode == codes.OK && len(got) != len(tc.urls) {
				t.Fatalf("returned len=%d, want %d", len(got), len(tc.urls))
			}
		})
	}
}

type stubReviewOrderClient struct {
	orderv1.OrderServiceClient
	getOrder func(ctx context.Context, req *orderv1.GetOrderRequest) (*orderv1.GetOrderResponse, error)
}

func (s *stubReviewOrderClient) GetOrder(ctx context.Context, req *orderv1.GetOrderRequest, _ ...grpc.CallOption) (*orderv1.GetOrderResponse, error) {
	return s.getOrder(ctx, req)
}

func TestCreateReview_BuyerMediaOwnershipEnforced(t *testing.T) {
	mem := store.NewMemoryStore()
	srv := New(mem, nil)

	adminCtx := ctxWithRole(uuid.NewString(), "admin", "")
	shopID := uuid.NewString()
	sellerCtx := ctxWithRole(uuid.NewString(), "seller", shopID)
	buyerID := uuid.NewString()
	otherBuyerID := uuid.NewString()
	buyerCtx := ctxWithRoleAndToken(buyerID, "buyer", "", "Bearer tok-buyer-media")

	cat, err := srv.CreateCategory(adminCtx, &productv1.CreateCategoryRequest{
		Name: "Review Media Cat", Slug: "review-media-cat", CommissionRateBps: 500,
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	prod, err := srv.CreateProduct(sellerCtx, &productv1.CreateProductRequest{
		CategoryId:  cat.GetCategory().GetId(),
		Name:        "Áo sơ mi review media",
		Description: "Mô tả sản phẩm",
		Skus: []*productv1.SKUInput{
			{SkuCode: "RM-01", Name: "M", PriceVnd: 150000, Stock: 10, WeightGrams: 300},
		},
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	if _, err := srv.AdminReviewProduct(adminCtx, &productv1.AdminReviewProductRequest{
		ProductId: prod.GetProduct().GetId(),
		Decision:  productv1.ProductReviewDecision_PRODUCT_REVIEW_DECISION_APPROVE,
	}); err != nil {
		t.Fatalf("AdminReviewProduct: %v", err)
	}
	prodID := prod.GetProduct().GetId()
	skuID := prod.GetProduct().GetSkus()[0].GetId()

	srv.SetOrderClient(&stubReviewOrderClient{
		getOrder: func(_ context.Context, _ *orderv1.GetOrderRequest) (*orderv1.GetOrderResponse, error) {
			return &orderv1.GetOrderResponse{
				Order: &orderv1.Order{
					Id:      "ord-rm-1",
					BuyerId: buyerID,
					ShopId:  shopID,
					Status:  orderv1.OrderStatus_ORDER_STATUS_COMPLETED,
					Items: []*orderv1.OrderItem{
						{Id: "oi-rm-1", OrderId: "ord-rm-1", ProductId: prodID, SkuId: skuID, SkuName: "M"},
					},
				},
			}, nil
		},
	})

	h64 := strings.Repeat("b", 64)

	// Other user's uploaded media URL must be rejected with InvalidArgument (400).
	if _, err := srv.CreateReview(buyerCtx, &productv1.CreateReviewRequest{
		OrderId:     "ord-rm-1",
		OrderItemId: "oi-rm-1",
		Rating:      5,
		Comment:     "Rất đẹp",
		ImageUrls:   []string{"/media/users/" + otherBuyerID + "/" + h64 + ".png"},
	}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("other user's media URL: want InvalidArgument, got %v", err)
	}

	// Own uploaded media URL succeeds and is persisted on the review.
	ownURL := "/media/users/" + buyerID + "/" + h64 + ".png"
	rev, err := srv.CreateReview(buyerCtx, &productv1.CreateReviewRequest{
		OrderId:     "ord-rm-1",
		OrderItemId: "oi-rm-1",
		Rating:      5,
		Comment:     "Đúng mô tả",
		ImageUrls:   []string{ownURL},
	})
	if err != nil {
		t.Fatalf("CreateReview with own buyer media failed: %v", err)
	}
	if len(rev.GetReview().GetImageUrls()) != 1 || rev.GetReview().GetImageUrls()[0] != ownURL {
		t.Fatalf("persisted image_urls = %v, want [%s]", rev.GetReview().GetImageUrls(), ownURL)
	}
}
