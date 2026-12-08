package policy

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestUCAI11_PolicyDirectoryUpdateAutoReloads(t *testing.T) {
	dir := t.TempDir()
	policyFile := filepath.Join(dir, "shipping.md")
	initial := "# Chính sách vận chuyển\n\n## Phí vận chuyển\n\nMiễn phí vận chuyển cho đơn từ 500.000₫.\n"
	if err := os.WriteFile(policyFile, []byte(initial), 0o600); err != nil {
		t.Fatalf("write initial policy: %v", err)
	}

	rag, err := NewRAG(dir, "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}

	// Unchanged directory must be a no-op.
	if reloaded, err := rag.ReloadIfChanged(context.Background()); err != nil || reloaded {
		t.Fatalf("unchanged dir: expected reloaded=false err=nil, got reloaded=%v err=%v", reloaded, err)
	}

	var (
		logMu  sync.Mutex
		logBuf bytes.Buffer
	)
	log := slog.New(slog.NewJSONHandler(&syncWriter{mu: &logMu, buf: &logBuf}, nil))

	var okCount, errCount atomic.Int64
	ctx, cancel := context.WithCancel(context.Background())
	done := rag.StartWatcher(ctx, 15*time.Millisecond, log, func(status string) {
		switch status {
		case "ok":
			okCount.Add(1)
		case "error":
			errCount.Add(1)
		}
	})
	defer func() {
		cancel()
		<-done
	}()

	// Update policy file on disk.
	updated := "# Chính sách vận chuyển\n\n## Phí vận chuyển\n\nMiễn phí vận chuyển cho đơn từ 199.000₫ toàn quốc.\n"
	if err := os.WriteFile(policyFile, []byte(updated), 0o600); err != nil {
		t.Fatalf("write updated policy: %v", err)
	}

	// Wait for watcher to detect the change and re-index automatically.
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		chunks, sErr := rag.Search(context.Background(), "miễn phí vận chuyển bao nhiêu", 2)
		if sErr == nil && len(chunks) > 0 && strings.Contains(chunks[0].Content, "199.000₫") {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	chunks, err := rag.Search(context.Background(), "miễn phí vận chuyển bao nhiêu", 2)
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(chunks) == 0 || !strings.Contains(chunks[0].Content, "199.000₫") {
		t.Fatalf("expected updated policy text (199.000₫) after auto reload, got %+v", chunks)
	}
	if okCount.Load() != 1 || errCount.Load() != 0 {
		t.Fatalf("expected okCount=1 errCount=0, got ok=%d err=%d", okCount.Load(), errCount.Load())
	}

	logMu.Lock()
	logs := logBuf.String()
	logMu.Unlock()
	if !strings.Contains(logs, "policy RAG index reloaded") {
		t.Fatalf("expected reload info log, got %q", logs)
	}
}

func TestUCAI11_PolicyReloadErrorKeepsOldIndexAndLogs(t *testing.T) {
	dir := t.TempDir()
	policyFile := filepath.Join(dir, "returns.md")
	initial := "# Chính sách đổi trả\n\n## Thời hạn đổi trả\n\nKhách hàng được đổi trả trong 15 ngày.\n"
	if err := os.WriteFile(policyFile, []byte(initial), 0o600); err != nil {
		t.Fatalf("write initial policy: %v", err)
	}

	rag, err := NewRAG(dir, "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}

	var (
		logMu  sync.Mutex
		logBuf bytes.Buffer
	)
	log := slog.New(slog.NewJSONHandler(&syncWriter{mu: &logMu, buf: &logBuf}, nil))

	var okCount, errCount atomic.Int64
	ctx, cancel := context.WithCancel(context.Background())
	done := rag.StartWatcher(ctx, 15*time.Millisecond, log, func(status string) {
		switch status {
		case "ok":
			okCount.Add(1)
		case "error":
			errCount.Add(1)
		}
	})
	defer func() {
		cancel()
		<-done
	}()

	// Break policy directory by removing all .md files.
	if err := os.Remove(policyFile); err != nil {
		t.Fatalf("remove policy file: %v", err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && errCount.Load() == 0 {
		time.Sleep(10 * time.Millisecond)
	}
	if errCount.Load() == 0 {
		t.Fatalf("expected watcher to record reload error metric")
	}

	// Old index MUST still serve queries cleanly despite reload errors.
	chunks, err := rag.Search(context.Background(), "thời hạn đổi trả bao nhiêu ngày", 2)
	if err != nil {
		t.Fatalf("Search during broken reload failed: %v", err)
	}
	if len(chunks) == 0 || !strings.Contains(chunks[0].Content, "15 ngày") {
		t.Fatalf("expected previous index preserved on reload error, got %+v", chunks)
	}

	logMu.Lock()
	logs := logBuf.String()
	logMu.Unlock()
	if !strings.Contains(logs, "policy RAG reload failed; keeping previous index") {
		t.Fatalf("expected reload warning log, got %q", logs)
	}

	// Restoring an updated policy file recovers automatically.
	recovered := "# Chính sách đổi trả\n\n## Thời hạn đổi trả\n\nKhách hàng được đổi trả trong 30 ngày.\n"
	if err := os.WriteFile(policyFile, []byte(recovered), 0o600); err != nil {
		t.Fatalf("write recovered policy: %v", err)
	}
	deadline = time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && okCount.Load() == 0 {
		time.Sleep(10 * time.Millisecond)
	}
	chunks, err = rag.Search(context.Background(), "thời hạn đổi trả bao nhiêu ngày", 2)
	if err != nil || len(chunks) == 0 || !strings.Contains(chunks[0].Content, "30 ngày") {
		t.Fatalf("expected recovered index (30 ngày), got chunks=%+v err=%v", chunks, err)
	}
}

func TestUCAI11_ConcurrentSearchAndReloadRaceFree(t *testing.T) {
	dir := t.TempDir()
	policyFile := filepath.Join(dir, "payment.md")
	if err := os.WriteFile(policyFile, []byte("# Thanh toán\n\n## COD\n\nHạn mức COD 5.000.000₫.\n"), 0o600); err != nil {
		t.Fatalf("write initial policy: %v", err)
	}
	rag, err := NewRAG(dir, "mock")
	if err != nil {
		t.Fatalf("NewRAG: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := rag.StartWatcher(ctx, 5*time.Millisecond, slog.Default(), nil)

	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 40; j++ {
				chunks, sErr := rag.Search(context.Background(), "hạn mức COD", 2)
				if sErr != nil || len(chunks) == 0 {
					t.Errorf("concurrent Search failed: chunks=%d err=%v", len(chunks), sErr)
					return
				}
			}
		}()
	}

	for rev := 0; rev < 5; rev++ {
		content := "# Thanh toán\n\n## COD\n\nHạn mức COD cập nhật lần " + string(rune('1'+rev)) + " là 5.000.000₫.\n"
		_ = os.WriteFile(policyFile, []byte(content), 0o600)
		time.Sleep(10 * time.Millisecond)
	}

	wg.Wait()
	cancel()
	<-done
}

type syncWriter struct {
	mu  *sync.Mutex
	buf *bytes.Buffer
}

func (w *syncWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.buf.Write(p)
}
