package policy

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/resilience"
)

const (
	// EmbedModeMock uses deterministic local HashEmbed256 (default; zero network calls).
	EmbedModeMock = "mock"
	// EmbedModeOpenAI calls an OpenAI-compatible POST {baseURL}/embeddings endpoint.
	EmbedModeOpenAI = "openai"

	DefaultOpenAIEmbeddingURL   = "https://api.openai.com/v1"
	DefaultOpenAIEmbeddingModel = "text-embedding-3-small"
	DefaultOpenAIEmbeddingDim   = 1536
	DefaultEmbeddingTimeout     = 5 * time.Second

	defaultEmbedRetryAttempts = 3
	defaultEmbedRetryBackoff  = 100 * time.Millisecond
	defaultEmbedCBFailures    = 5
	defaultEmbedCBReset       = 15 * time.Second
	maxEmbedRespBodyBytes     = 16 << 20
	maxEmbedErrorBodyBytes    = 4096
	maxEmbedBatchSize         = 64
)

// Embedder computes fixed-dimension L2-normalized dense embeddings for policy RAG text.
type Embedder interface {
	Embed(ctx context.Context, text string) ([]float32, error)
	Dim() int
	Mode() string
}

type batchEmbedder interface {
	EmbedBatch(ctx context.Context, texts []string) ([][]float32, error)
}

// EmbedderConfig configures the policy RAG embedder factory (UC-AI11).
type EmbedderConfig struct {
	Mode          string
	APIKey        string
	Model         string
	BaseURL       string
	Dim           int
	Timeout       time.Duration
	RetryAttempts int
	RetryBackoff  time.Duration
	Breaker       *resilience.CircuitBreaker
	HTTPClient    *http.Client
}

// NewEmbedder builds a policy Embedder (mock default; openai requires non-empty APIKey).
func NewEmbedder(cfg EmbedderConfig) (Embedder, error) {
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	if mode == "" {
		mode = EmbedModeMock
	}
	switch mode {
	case EmbedModeMock:
		return NewHashEmbedder(), nil
	case EmbedModeOpenAI:
		return NewOpenAIEmbedder(cfg)
	default:
		return nil, fmt.Errorf("unsupported embedding mode %q (allowed: %s, %s)", cfg.Mode, EmbedModeMock, EmbedModeOpenAI)
	}
}

// HashEmbedder implements Embedder using the deterministic 256-dim HashEmbed256 vector.
type HashEmbedder struct{}

// NewHashEmbedder returns the default offline mock embedder.
func NewHashEmbedder() *HashEmbedder {
	return &HashEmbedder{}
}

func (h *HashEmbedder) Dim() int     { return HashEmbedDim }
func (h *HashEmbedder) Mode() string { return EmbedModeMock }

func (h *HashEmbedder) Embed(ctx context.Context, text string) ([]float32, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return HashEmbed256(text), nil
}

func (h *HashEmbedder) EmbedBatch(ctx context.Context, texts []string) ([][]float32, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out := make([][]float32, len(texts))
	for i, text := range texts {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		out[i] = HashEmbed256(text)
	}
	return out, nil
}

// OpenAIEmbedder calls an OpenAI-compatible POST {baseURL}/embeddings endpoint
// using the assistant service's shared timeout, exponential backoff retry, and circuit breaker.
type OpenAIEmbedder struct {
	baseURL       string
	apiKey        string
	model         string
	dim           int
	timeout       time.Duration
	retryAttempts int
	retryBackoff  time.Duration
	breaker       *resilience.CircuitBreaker
	client        *http.Client
}

var (
	_ Embedder      = (*HashEmbedder)(nil)
	_ Embedder      = (*OpenAIEmbedder)(nil)
	_ batchEmbedder = (*HashEmbedder)(nil)
	_ batchEmbedder = (*OpenAIEmbedder)(nil)
)

// NewOpenAIEmbedder validates configuration and constructs an OpenAI-compatible embeddings client.
func NewOpenAIEmbedder(cfg EmbedderConfig) (*OpenAIEmbedder, error) {
	apiKey := strings.TrimSpace(cfg.APIKey)
	if apiKey == "" {
		return nil, errors.New("EMBEDDING_API_KEY is required when EMBEDDING_MODE=openai")
	}

	baseURL := strings.TrimSpace(cfg.BaseURL)
	if baseURL == "" {
		baseURL = DefaultOpenAIEmbeddingURL
	}
	parsed, err := url.Parse(baseURL)
	if err != nil {
		return nil, fmt.Errorf("invalid embedding base url: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || strings.TrimSpace(parsed.Host) == "" {
		return nil, errors.New("invalid embedding base url: scheme must be http or https with non-empty host")
	}
	baseURL = strings.TrimRight(baseURL, "/")

	model := strings.TrimSpace(cfg.Model)
	if model == "" {
		model = DefaultOpenAIEmbeddingModel
	}
	dim := cfg.Dim
	if dim <= 0 {
		dim = DefaultOpenAIEmbeddingDim
	}
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = DefaultEmbeddingTimeout
	}
	attempts := cfg.RetryAttempts
	if attempts <= 0 {
		attempts = defaultEmbedRetryAttempts
	}
	backoff := cfg.RetryBackoff
	if backoff <= 0 {
		backoff = defaultEmbedRetryBackoff
	}
	breaker := cfg.Breaker
	if breaker == nil {
		breaker = resilience.NewCircuitBreaker(defaultEmbedCBFailures, defaultEmbedCBReset)
	}

	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{
			Transport: &http.Transport{
				MaxIdleConns:          16,
				IdleConnTimeout:       60 * time.Second,
				ResponseHeaderTimeout: timeout,
			},
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	} else {
		cp := *client
		cp.CheckRedirect = func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}
		client = &cp
	}

	return &OpenAIEmbedder{
		baseURL:       baseURL,
		apiKey:        apiKey,
		model:         model,
		dim:           dim,
		timeout:       timeout,
		retryAttempts: attempts,
		retryBackoff:  backoff,
		breaker:       breaker,
		client:        client,
	}, nil
}

func (o *OpenAIEmbedder) Dim() int     { return o.dim }
func (o *OpenAIEmbedder) Mode() string { return EmbedModeOpenAI }

type openAIEmbedRequest struct {
	Model      string   `json:"model"`
	Input      []string `json:"input"`
	Dimensions int      `json:"dimensions,omitempty"`
}

type openAIEmbedResponse struct {
	Data []struct {
		Index     int       `json:"index"`
		Embedding []float32 `json:"embedding"`
	} `json:"data"`
}

// Embed computes a single L2-normalized embedding vector via POST {baseURL}/embeddings.
func (o *OpenAIEmbedder) Embed(ctx context.Context, text string) ([]float32, error) {
	vecs, err := o.EmbedBatch(ctx, []string{text})
	if err != nil {
		return nil, err
	}
	if len(vecs) != 1 {
		return nil, fmt.Errorf("expected 1 embedding, got %d", len(vecs))
	}
	return vecs[0], nil
}

// EmbedBatch computes L2-normalized embeddings for texts in bounded batches.
func (o *OpenAIEmbedder) EmbedBatch(ctx context.Context, texts []string) ([][]float32, error) {
	if len(texts) == 0 {
		return nil, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	out := make([][]float32, 0, len(texts))
	for start := 0; start < len(texts); start += maxEmbedBatchSize {
		end := start + maxEmbedBatchSize
		if end > len(texts) {
			end = len(texts)
		}
		chunkVecs, err := o.embedChunk(ctx, texts[start:end])
		if err != nil {
			return nil, err
		}
		out = append(out, chunkVecs...)
	}
	return out, nil
}

func (o *OpenAIEmbedder) embedChunk(ctx context.Context, texts []string) ([][]float32, error) {
	payload, err := json.Marshal(openAIEmbedRequest{
		Model:      o.model,
		Input:      texts,
		Dimensions: o.dim,
	})
	if err != nil {
		return nil, fmt.Errorf("marshal embedding request: %w", err)
	}

	endpoint := o.baseURL + "/embeddings"
	return resilience.CallWithRetry(
		ctx,
		o.breaker,
		o.retryAttempts,
		o.retryBackoff,
		o.timeout,
		resilience.IsTransientHTTPError,
		func(attemptCtx context.Context) ([][]float32, error) {
			req, reqErr := http.NewRequestWithContext(attemptCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
			if reqErr != nil {
				return nil, reqErr
			}
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+o.apiKey)

			resp, doErr := o.client.Do(req)
			if doErr != nil {
				return nil, fmt.Errorf("embedding request failed: %w", doErr)
			}
			defer func() { _ = resp.Body.Close() }()

			if resp.StatusCode < 200 || resp.StatusCode >= 300 {
				errBody, _ := io.ReadAll(io.LimitReader(resp.Body, maxEmbedErrorBodyBytes))
				return nil, &resilience.HTTPStatusError{
					StatusCode: resp.StatusCode,
					Body:       string(errBody),
				}
			}

			raw, readErr := io.ReadAll(io.LimitReader(resp.Body, maxEmbedRespBodyBytes))
			if readErr != nil {
				return nil, fmt.Errorf("read embedding response: %w", readErr)
			}

			var parsed openAIEmbedResponse
			if unmarshalErr := json.Unmarshal(raw, &parsed); unmarshalErr != nil {
				return nil, fmt.Errorf("decode embedding response: %w", unmarshalErr)
			}
			if len(parsed.Data) != len(texts) {
				return nil, fmt.Errorf("embedding response count mismatch: got %d want %d", len(parsed.Data), len(texts))
			}

			sort.Slice(parsed.Data, func(i, j int) bool {
				return parsed.Data[i].Index < parsed.Data[j].Index
			})

			vecs := make([][]float32, len(parsed.Data))
			for i, item := range parsed.Data {
				if item.Index != i {
					return nil, fmt.Errorf("embedding response index mismatch at position %d: got %d", i, item.Index)
				}
				if len(item.Embedding) != o.dim {
					return nil, fmt.Errorf("embedding[%d] dimension mismatch: got %d want %d", i, len(item.Embedding), o.dim)
				}
				vec := make([]float32, o.dim)
				copy(vec, item.Embedding)
				normalizeL2(vec)
				vecs[i] = vec
			}
			return vecs, nil
		},
	)
}

func normalizeL2(v []float32) {
	var sum float64
	for _, x := range v {
		sum += float64(x) * float64(x)
	}
	if sum <= 0 {
		return
	}
	inv := float32(1.0 / math.Sqrt(sum))
	for i := range v {
		v[i] *= inv
	}
}
