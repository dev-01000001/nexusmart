package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/nexusmart/core/tools/catalog-gen/internal/generator"
)

func TestValidateImagePoolRequirement(t *testing.T) {
	cfg := cliConfig{
		mode:        "grpc",
		count:       10,
		concurrency: 1,
		seed:        generator.DefaultSeed,
		dryRun:      false,
		imagePool:   "",
	}
	err := runWithConfig(cfg)
	if err == nil || !strings.Contains(err.Error(), "--image-pool") {
		t.Fatalf("expected --image-pool required error when --dry-run=false, got: %v", err)
	}
}

func TestDryRunUsesStaticPoolByDefault(t *testing.T) {
	cfg := cliConfig{
		mode:        "rest",
		count:       70,
		concurrency: 1,
		seed:        generator.DefaultSeed,
		dryRun:      true,
	}
	summary, err := buildDryRunSummary(cfg)
	if err != nil {
		t.Fatalf("buildDryRunSummary: %v", err)
	}
	if summary.Generated != 70 {
		t.Fatalf("expected 70 generated products, got %d", summary.Generated)
	}
	if summary.Categories != 35 {
		t.Fatalf("expected 35 eligible leaf categories, got %d", summary.Categories)
	}
	if len(summary.CategoryCounts) != 35 {
		t.Fatalf("expected 35 leaf entries in CategoryCounts, got %d", len(summary.CategoryCounts))
	}
	if _, hasBooks := summary.CategoryCounts["sach-an-pham"]; hasBooks {
		t.Fatal("sach-an-pham must not appear in dry-run CategoryCounts")
	}
}

func TestDryRunWithExplicitImagePoolFile(t *testing.T) {
	dir := t.TempDir()
	poolPath := filepath.Join(dir, "pool.json")
	poolJSON := `{
  "gom-su-my-nghe": ["/media/shops/s5/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp"],
  "tra-ca-phe": ["/media/shops/s5/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.webp"],
  "sach-an-pham": ["/media/shops/s5/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc.webp"]
}`
	if err := os.WriteFile(poolPath, []byte(poolJSON), 0o600); err != nil {
		t.Fatalf("write pool: %v", err)
	}

	cfg := cliConfig{
		mode:        "rest",
		count:       40,
		concurrency: 1,
		seed:        generator.DefaultSeed,
		dryRun:      true,
		imagePool:   poolPath,
	}
	summary, err := buildDryRunSummary(cfg)
	if err != nil {
		t.Fatalf("buildDryRunSummary with explicit pool: %v", err)
	}
	if summary.Categories != 2 {
		t.Fatalf("expected 2 eligible categories, got %d", summary.Categories)
	}
	if summary.CategoryCounts["gom-su-my-nghe"] != 20 || summary.CategoryCounts["tra-ca-phe"] != 20 {
		t.Fatalf("unexpected CategoryCounts: %+v", summary.CategoryCounts)
	}
	if len(summary.CategoryCounts) != 2 {
		t.Fatalf("expected only 2 leaves in CategoryCounts, got %+v", summary.CategoryCounts)
	}
}
