package policy

import "context"

// Chunk represents a single retrievable policy section with a stable citation link.
type Chunk struct {
	ID       string  `json:"id"`
	DocSlug  string  `json:"doc_slug"`
	DocTitle string  `json:"doc_title"`
	Section  string  `json:"section"`
	Citation string  `json:"citation"`
	Content  string  `json:"content"`
	Source   string  `json:"source,omitempty"` // "platform" | "shop_policy" | "shop_faq"
	Score    float64 `json:"score,omitempty"`
}

// PolicyDocument represents an admin-managed Markdown policy document stored in DB
// and merged over embedded/disk policy files by slug (UC-AI11).
type PolicyDocument struct {
	Slug         string
	Title        string
	BodyMarkdown string
}

// DBDocLoader loads persisted policy documents from the backing store for RAG merging.
type DBDocLoader func(ctx context.Context) ([]PolicyDocument, error)

// Retriever retrieves relevant policy sections from the embedded/configured repo policy corpus.
type Retriever interface {
	Search(ctx context.Context, query string, topK int) ([]Chunk, error)
	Reload(ctx context.Context) error
}
