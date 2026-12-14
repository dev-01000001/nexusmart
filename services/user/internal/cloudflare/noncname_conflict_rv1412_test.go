package cloudflare

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRV1412_EnsureSubdomainRecordDetectsExistingNonCNAMERecord(t *testing.T) {
	cases := []struct {
		name       string
		recordType string
		content    string
	}{
		{name: "existing A record", recordType: "A", content: "203.0.113.10"},
		{name: "existing AAAA record", recordType: "AAAA", content: "2001:db8::10"},
		{name: "existing TXT record", recordType: "TXT", content: "v=spf1 -all"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var sawPost bool
			var gotTypeParam string
			var gotNameParam string

			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				switch r.Method {
				case http.MethodGet:
					gotTypeParam = r.URL.Query().Get("type")
					gotNameParam = r.URL.Query().Get("name")
					if gotTypeParam != "" && !strings.EqualFold(gotTypeParam, tc.recordType) {
						_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":[]}`))
						return
					}
					_, _ = w.Write([]byte(`{"success":true,"errors":[],"result":[{"id":"rec-conflict-1","type":"` + tc.recordType + `","name":"vpn.nexusmart.vn","content":"` + tc.content + `"}]}`))
				case http.MethodPost:
					sawPost = true
					w.WriteHeader(http.StatusBadRequest)
					_, _ = w.Write([]byte(`{"success":false,"errors":[{"code":81053,"message":"An A, AAAA, or CNAME record with that host already exists."}]}`))
				default:
					http.Error(w, "unexpected method", http.StatusMethodNotAllowed)
				}
			}))
			defer srv.Close()

			client := newTestLiveClient(t, srv.URL, "cf-token-rv1412")
			id, created, err := client.EnsureSubdomainRecord(context.Background(), "vpn.nexusmart.vn")
			if !errors.Is(err, ErrDNSRecordConflict) {
				t.Fatalf("expected ErrDNSRecordConflict for %s, got id=%q created=%v err=%v", tc.recordType, id, created, err)
			}
			if id != "" || created {
				t.Fatalf("expected empty id and created=false on conflict, got (%q, %v)", id, created)
			}
			if sawPost {
				t.Fatalf("must not issue POST when existing %s record conflicts", tc.recordType)
			}
			if gotTypeParam != "" {
				t.Fatalf("GET query must not filter by type, got type=%q", gotTypeParam)
			}
			if gotNameParam != "vpn.nexusmart.vn" {
				t.Fatalf("GET query name = %q, want %q", gotNameParam, "vpn.nexusmart.vn")
			}
		})
	}
}
