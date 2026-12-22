package server

import (
	"context"
	"fmt"
	"strings"
	"testing"

	productv1 "github.com/nexusmart/core/gen/go/nexusmart/product/v1"
)

// Variants are read in the order the seller typed them. Rows saved before each one got its own
// created_at share one timestamp, and fall back to colour then clothing size.
func TestPG_SkusKeepTheSellersOrder(t *testing.T) {
	e := newW2CollectionsPG(t)
	_, seller := e.shop("order")

	typed := []string{"Đỏ/XL", "Đỏ/S", "Đỏ/M", "Be/L", "Be/2XL", "Be/XS", "Be/S"}
	inputs := make([]*productv1.SKUInput, 0, len(typed))
	for i, name := range typed {
		color, size, _ := strings.Cut(name, "/")
		inputs = append(inputs, &productv1.SKUInput{
			SkuCode: fmt.Sprintf("%s-%d", e.prefix, i), Name: name, PriceVnd: 100000, Stock: 5, WeightGrams: 200,
			Attributes: map[string]string{"color": color, "size": size},
		})
	}
	created, err := e.srv.CreateProduct(seller, &productv1.CreateProductRequest{
		CategoryId: e.cats[0], Name: "Áo thử thứ tự " + e.prefix, Skus: inputs,
	})
	if err != nil {
		t.Fatalf("CreateProduct: %v", err)
	}
	id := created.GetProduct().GetId()

	names := func() string {
		t.Helper()
		skus, listErr := e.st.ListSKUsByProductIDs(context.Background(), []string{id})
		if listErr != nil {
			t.Fatalf("ListSKUsByProductIDs: %v", listErr)
		}
		got := make([]string, len(skus))
		for i, s := range skus {
			got[i] = s.Name
		}
		return strings.Join(got, " ")
	}
	if got, want := names(), strings.Join(typed, " "); got != want {
		t.Fatalf("new product: got %s, want %s", got, want)
	}

	if _, err := e.pool.Exec(context.Background(), `UPDATE skus SET created_at = NOW() WHERE product_id = $1`, id); err != nil {
		t.Fatalf("share one timestamp: %v", err)
	}
	if got, want := names(), "Be/XS Be/S Be/L Be/2XL Đỏ/S Đỏ/M Đỏ/XL"; got != want {
		t.Fatalf("older product: got %s, want %s", got, want)
	}
}
