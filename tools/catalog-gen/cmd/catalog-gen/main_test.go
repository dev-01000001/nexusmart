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
		count:       330,
		concurrency: 1,
		seed:        generator.DefaultSeed,
		dryRun:      true,
	}
	summary, err := buildDryRunSummary(cfg)
	if err != nil {
		t.Fatalf("buildDryRunSummary: %v", err)
	}
	if summary.Generated != 330 {
		t.Fatalf("expected 330 generated products, got %d", summary.Generated)
	}
	if summary.Categories != 165 {
		t.Fatalf("expected 165 eligible leaf categories, got %d", summary.Categories)
	}
	if len(summary.CategoryCounts) != 165 {
		t.Fatalf("expected 165 leaf entries in CategoryCounts, got %d", len(summary.CategoryCounts))
	}
	if _, hasBooks := summary.CategoryCounts["sach-van-hoc"]; hasBooks {
		t.Fatal("sach-van-hoc must not appear in dry-run CategoryCounts")
	}
}

func TestDryRunWithExplicitImagePoolFile(t *testing.T) {
	dir := t.TempDir()
	poolPath := filepath.Join(dir, "pool.json")
	poolJSON := `{
  "binh-hoa-lo-gom": ["/media/shops/s5/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp"],
  "ca-phe-hat": ["/media/shops/s5/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.webp"],
  "sach-van-hoc": ["/media/shops/s5/cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc.webp"]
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
	if summary.CategoryCounts["binh-hoa-lo-gom"] != 20 || summary.CategoryCounts["ca-phe-hat"] != 20 {
		t.Fatalf("unexpected CategoryCounts: %+v", summary.CategoryCounts)
	}
	if len(summary.CategoryCounts) != 2 {
		t.Fatalf("expected only 2 leaves in CategoryCounts, got %+v", summary.CategoryCounts)
	}
}
