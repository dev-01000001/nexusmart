package main

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"

	"github.com/nexusmart/core/pkg/common/metrics"
)

func TestGatewayMetricsRegistryExposesProcessAndGoCollectors(t *testing.T) {
	reg := newMetricsRegistry()
	_ = metrics.NewRED("gateway", reg)
	ops := metrics.NewOpsHandler("gateway", nil, reg)

	rec := httptest.NewRecorder()
	ops.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /metrics, got %d", rec.Code)
	}
	body := rec.Body.String()
	expected := []string{
		"go_goroutines",
	}
	if runtime.GOOS == "linux" {
		expected = append(expected,
			"process_cpu_seconds_total",
			"process_resident_memory_bytes",
		)
	}
	for _, metricName := range expected {
		if !strings.Contains(body, metricName) {
			t.Fatalf("expected /metrics to expose %s", metricName)
		}
	}
}
