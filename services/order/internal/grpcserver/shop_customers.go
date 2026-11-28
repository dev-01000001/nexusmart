package grpcserver

import (
	"context"

	orderv1 "github.com/nexusmart/core/gen/go/nexusmart/order/v1"
)

func (s *Server) ListShopCustomers(ctx context.Context, req *orderv1.ListShopCustomersRequest) (*orderv1.ListShopCustomersResponse, error) {
	return s.svc.ListShopCustomers(ctx, req)
}

func (s *Server) GetShopCustomer(ctx context.Context, req *orderv1.GetShopCustomerRequest) (*orderv1.GetShopCustomerResponse, error) {
	return s.svc.GetShopCustomer(ctx, req)
}

func (s *Server) UpdateShopCustomerCRM(ctx context.Context, req *orderv1.UpdateShopCustomerCRMRequest) (*orderv1.UpdateShopCustomerCRMResponse, error) {
	return s.svc.UpdateShopCustomerCRM(ctx, req)
}
