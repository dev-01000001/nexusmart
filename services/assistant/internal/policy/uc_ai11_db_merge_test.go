package policy

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
)

func TestUCAI11_RAGMergesDBDocsOverEmbedded_DBWinsBySlugAndRevertsOnDelete(t *testing.T) {
	rag, err := NewRAG("", "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}
	if rag.ReloadedAt().IsZero() {
		t.Fatalf("expected non-zero ReloadedAt after NewRAG")
	}

	var (
		mu   sync.RWMutex
		docs []PolicyDocument
	)
	rag.SetDBLoader(func(_ context.Context) ([]PolicyDocument, error) {
		mu.RLock()
		defer mu.RUnlock()
		out := make([]PolicyDocument, len(docs))
		copy(out, docs)
		return out, nil
	})

	// 1. Add DB override for embedded "shipping" + brand-new custom slug "bao-hanh-vip".
	mu.Lock()
	docs = []PolicyDocument{
		{
			Slug:         "shipping",
			Title:        "Chính sách vận chuyển cập nhật",
			BodyMarkdown: "## Phí vận chuyển ưu đãi\n\nMiễn phí vận chuyển toàn quốc cho đơn hàng từ 249.000₫ với mã Freeship DB.\n",
		},
		{
			Slug:         "bao-hanh-vip",
			Title:        "Chính sách bảo hành điện tử VIP",
			BodyMarkdown: "## Thời hạn bảo hành VIP\n\nSản phẩm điện tử chính hãng được bảo hành điện tử 24 tháng đổi mới trong 30 ngày.\n",
		},
	}
	mu.Unlock()

	if err := rag.Reload(context.Background()); err != nil {
		t.Fatalf("Reload with DB docs: %v", err)
	}

	// Verify DB override won over embedded shipping.md.
	shipChunks, err := rag.Search(context.Background(), "miễn phí vận chuyển 249.000 freeship db", 3)
	if err != nil {
		t.Fatalf("Search shipping: %v", err)
	}
	foundOverride := false
	for _, ch := range shipChunks {
		if ch.DocSlug == "shipping" && strings.Contains(ch.Content, "249.000₫") {
			foundOverride = true
			if ch.DocTitle != "Chính sách vận chuyển cập nhật" {
				t.Fatalf("expected DB title on shipping chunk, got %q", ch.DocTitle)
			}
		}
	}
	if !foundOverride {
		t.Fatalf("expected DB shipping override (249.000₫) in RAG results, got %+v", shipChunks)
	}

	// Verify custom DB doc is searchable alongside embedded docs (e.g., returns.md still present).
	vipChunks, err := rag.Search(context.Background(), "bảo hành điện tử vip 24 tháng", 3)
	if err != nil {
		t.Fatalf("Search vip: %v", err)
	}
	foundVIP := false
	for _, ch := range vipChunks {
		if ch.DocSlug == "bao-hanh-vip" && strings.Contains(ch.Content, "24 tháng") {
			foundVIP = true
		}
	}
	if !foundVIP {
		t.Fatalf("expected custom DB doc bao-hanh-vip in RAG results, got %+v", vipChunks)
	}

	retChunks, err := rag.Search(context.Background(), "thời hạn trả hàng hoàn tiền 7 ngày", 3)
	if err != nil || len(retChunks) == 0 {
		t.Fatalf("expected embedded returns.md to remain indexed, got chunks=%+v err=%v", retChunks, err)
	}

	// 2. ReloadIfChanged detects DB-only change even when policiesDir == "".
	if changed, err := rag.ReloadIfChanged(context.Background()); err != nil || changed {
		t.Fatalf("expected unchanged DB to return changed=false, got changed=%v err=%v", changed, err)
	}

	// Remove DB override for "shipping" -> ReloadIfChanged must detect removal and fall back to embedded shipping.md.
	mu.Lock()
	docs = docs[1:]
	mu.Unlock()

	changed, err := rag.ReloadIfChanged(context.Background())
	if err != nil || !changed {
		t.Fatalf("expected ReloadIfChanged=true after DB delete, got changed=%v err=%v", changed, err)
	}
	afterDelChunks, err := rag.Search(context.Background(), "đơn vị vận chuyển GHN GHTK", 4)
	if err != nil {
		t.Fatalf("Search shipping after delete: %v", err)
	}
	foundEmbedded := false
	for _, ch := range afterDelChunks {
		if ch.DocSlug == "shipping" && strings.Contains(ch.Content, "249.000₫") {
			t.Fatalf("deleted DB shipping override still present in RAG: %+v", ch)
		}
		if ch.DocSlug == "shipping" && strings.Contains(ch.Content, "GHN") {
			foundEmbedded = true
		}
	}
	if !foundEmbedded {
		t.Fatalf("expected embedded shipping.md (GHN/GHTK) restored after DB override deleted, got %+v", afterDelChunks)
	}
}

func TestUCAI11_RAGDBLoaderErrorPreservesPreviousIndex(t *testing.T) {
	rag, err := NewRAG("", "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}
	prevCount := rag.ChunkCount()
	prevAt := rag.ReloadedAt()

	rag.SetDBLoader(func(_ context.Context) ([]PolicyDocument, error) {
		return nil, errors.New("postgres unavailable")
	})

	if err := rag.Reload(context.Background()); err == nil {
		t.Fatalf("expected Reload error when DB loader fails")
	}
	if rag.ChunkCount() != prevCount {
		t.Fatalf("chunk count changed after failed Reload: got %d want %d", rag.ChunkCount(), prevCount)
	}
	if !rag.ReloadedAt().Equal(prevAt) {
		t.Fatalf("ReloadedAt changed after failed Reload: got %v want %v", rag.ReloadedAt(), prevAt)
	}
}
