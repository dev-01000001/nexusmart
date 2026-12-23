package llm

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/nexusmart/core/services/assistant/internal/resilience"
)

const (
	defaultAnthropicBaseURL  = "https://api.anthropic.com"
	defaultAnthropicModel    = "claude-opus-5-5"
	defaultAnthropicVersion  = "2023-06-01"
	defaultMaxTokens         = 2048
	thinkingHeadroomTokens   = 2048
	maxSSEScannerBufBytes    = 1024 * 1024 // 1 MiB
	maxErrorBodyBytes        = 4096
	maxAnthropicErrTypeRunes = 128
	maxAnthropicErrMsgRunes  = 512
)

// ErrMaxTokensToolUse is returned when an Anthropic stream hits stop_reason=max_tokens
// while generating a tool_use block, allowing StreamChat to invoke its LLM fallback path.
var ErrMaxTokensToolUse = errors.New("anthropic stream truncated by max_tokens during tool_use")

// AnthropicAPIError wraps a non-2xx HTTP status response from the Anthropic API,
// preserving parsed API error type and message for logging while unwrapping to
// *resilience.HTTPStatusError for retry and circuit-breaker classification.
type AnthropicAPIError struct {
	StatusErr    *resilience.HTTPStatusError
	ErrorType    string
	ErrorMessage string
}

// Error formats the HTTP status along with Anthropic's API error type and message when present.
func (e *AnthropicAPIError) Error() string {
	if e == nil || e.StatusErr == nil {
		return ""
	}
	statusText := http.StatusText(e.StatusErr.StatusCode)
	var base string
	if statusText != "" {
		base = fmt.Sprintf("anthropic api error %d %s", e.StatusErr.StatusCode, statusText)
	} else {
		base = fmt.Sprintf("anthropic api error %d", e.StatusErr.StatusCode)
	}
	switch {
	case e.ErrorType != "" && e.ErrorMessage != "":
		return fmt.Sprintf("%s (%s): %s", base, e.ErrorType, e.ErrorMessage)
	case e.ErrorType != "":
		return fmt.Sprintf("%s (%s)", base, e.ErrorType)
	case e.ErrorMessage != "":
		return fmt.Sprintf("%s: %s", base, e.ErrorMessage)
	default:
		return base
	}
}

// Unwrap returns the underlying *resilience.HTTPStatusError.
func (e *AnthropicAPIError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.StatusErr
}

type anthropicErrorEnvelope struct {
	Type  string `json:"type"`
	Error *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

// Compile-time check that AnthropicProvider implements Provider.
var _ Provider = (*AnthropicProvider)(nil)

// AnthropicConfig configures AnthropicProvider.
type AnthropicConfig struct {
	BaseURL            string
	APIKey             string
	Model              string
	Effort             string
	Timeout            time.Duration
	USDVNDRate         int64
	InputCostVNDPer1K  int64
	OutputCostVNDPer1K int64
}

// AnthropicProvider calls the Anthropic Messages API using Go stdlib net/http
// with SSE streaming, retries with exponential backoff, and a circuit breaker.
type AnthropicProvider struct {
	cfg           AnthropicConfig
	client        *http.Client
	breaker       *resilience.CircuitBreaker
	retryAttempts int
	retryBackoff  time.Duration
}

// NewAnthropicProvider validates configuration (including SSRF scheme/host checks)
// and constructs an AnthropicProvider.
func NewAnthropicProvider(cfg AnthropicConfig) (*AnthropicProvider, error) {
	base := strings.TrimSpace(cfg.BaseURL)
	if base == "" {
		base = defaultAnthropicBaseURL
	}
	parsed, err := url.Parse(base)
	if err != nil {
		return nil, fmt.Errorf("invalid anthropic base url: %w", err)
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || strings.TrimSpace(parsed.Host) == "" {
		return nil, fmt.Errorf("invalid anthropic base url: scheme must be http or https with non-empty host")
	}
	cfg.BaseURL = strings.TrimRight(base, "/")

	if strings.TrimSpace(cfg.Model) == "" {
		cfg.Model = defaultAnthropicModel
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = 45 * time.Second
	}
	if cfg.USDVNDRate <= 0 {
		cfg.USDVNDRate = DefaultUSDVNDRate
	}
	if normEffort, ok := NormalizeEffort(cfg.Effort); ok {
		cfg.Effort = normEffort
	} else {
		cfg.Effort = ""
	}
	if cfg.InputCostVNDPer1K < 0 {
		cfg.InputCostVNDPer1K = 0
	}
	if cfg.OutputCostVNDPer1K < 0 {
		cfg.OutputCostVNDPer1K = 0
	}

	return &AnthropicProvider{
		cfg: cfg,
		client: &http.Client{
			Transport: &http.Transport{
				MaxIdleConns:          32,
				IdleConnTimeout:       60 * time.Second,
				ResponseHeaderTimeout: cfg.Timeout,
			},
		},
		breaker:       resilience.NewCircuitBreaker(5, 15*time.Second),
		retryAttempts: 3,
		retryBackoff:  150 * time.Millisecond,
	}, nil
}

// Name returns the provider identifier.
func (p *AnthropicProvider) Name() string {
	return "anthropic"
}

type anthropicCacheControl struct {
	Type string `json:"type"`
}

type anthropicSystemBlock struct {
	Type         string                 `json:"type"`
	Text         string                 `json:"text"`
	CacheControl *anthropicCacheControl `json:"cache_control,omitempty"`
}

type anthropicOutputConfig struct {
	Effort string `json:"effort,omitempty"`
}

type anthropicRequest struct {
	Model        string                 `json:"model"`
	MaxTokens    int                    `json:"max_tokens"`
	Temperature  *float64               `json:"temperature,omitempty"`
	OutputConfig *anthropicOutputConfig `json:"output_config,omitempty"`
	CacheControl *anthropicCacheControl `json:"cache_control,omitempty"`
	System       any                    `json:"system,omitempty"`
	Messages     []anthropicMessage     `json:"messages"`
	Tools        []anthropicTool        `json:"tools,omitempty"`
	Stream       bool                   `json:"stream"`
}

type anthropicMessage struct {
	Role    string `json:"role"`
	Content any    `json:"content"`
}

type anthropicThinkingBlock struct {
	Type      string `json:"type"`
	Thinking  string `json:"thinking"`
	Signature string `json:"signature"`
}

type anthropicRedactedThinkingBlock struct {
	Type string `json:"type"`
	Data string `json:"data"`
}

type anthropicTextBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type anthropicImageBlock struct {
	Type   string               `json:"type"`
	Source anthropicImageSource `json:"source"`
}

type anthropicImageSource struct {
	Type      string `json:"type"`
	MediaType string `json:"media_type"`
	Data      []byte `json:"data"` // encoding/json writes standard base64
}

type anthropicToolUseBlock struct {
	Type  string         `json:"type"`
	ID    string         `json:"id"`
	Name  string         `json:"name"`
	Input map[string]any `json:"input"`
}

type anthropicToolResultBlock struct {
	Type      string `json:"type"`
	ToolUseID string `json:"tool_use_id"`
	Content   string `json:"content,omitempty"`
	IsError   bool   `json:"is_error,omitempty"`
}

func newAnthropicToolUseBlock(id, name string, args map[string]any) anthropicToolUseBlock {
	if args == nil {
		args = map[string]any{}
	}
	return anthropicToolUseBlock{
		Type:  "tool_use",
		ID:    id,
		Name:  name,
		Input: args,
	}
}

type anthropicTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description,omitempty"`
	InputSchema map[string]any `json:"input_schema"`
}

type anthropicCompleteResponse struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	StopReason string `json:"stop_reason"`
	Usage      struct {
		InputTokens              int `json:"input_tokens"`
		CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
		CacheReadInputTokens     int `json:"cache_read_input_tokens"`
		OutputTokens             int `json:"output_tokens"`
	} `json:"usage"`
}

type streamResponseHandle struct {
	resp   *http.Response
	cancel context.CancelFunc
}

func (h *streamResponseHandle) close() {
	if h == nil {
		return
	}
	if h.resp != nil && h.resp.Body != nil {
		_ = h.resp.Body.Close()
	}
	if h.cancel != nil {
		h.cancel()
	}
}

// StreamChat invokes POST <BaseURL>/v1/messages with stream=true, retrying transient
// errors before the stream begins, and emits text/tool-call SSE events via onEvent.
func (p *AnthropicProvider) StreamChat(ctx context.Context, req ChatRequest, onEvent func(StreamEvent) error) (Usage, error) {
	if strings.TrimSpace(p.cfg.APIKey) == "" {
		return Usage{}, errors.New("anthropic api key is required")
	}

	model, payload, err := p.buildChatPayload(req, true)
	if err != nil {
		return Usage{}, err
	}

	handle, err := p.openStreamWithRetry(ctx, payload)
	if err != nil {
		return Usage{}, err
	}
	defer handle.close()

	return p.consumeSSE(ctx, model, handle.resp.Body, onEvent)
}

// Complete invokes POST <BaseURL>/v1/messages with stream=false and returns the text and usage.
func (p *AnthropicProvider) Complete(ctx context.Context, req CompleteRequest) (CompleteResponse, error) {
	if strings.TrimSpace(p.cfg.APIKey) == "" {
		return CompleteResponse{}, errors.New("anthropic api key is required")
	}

	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = p.cfg.Model
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" && len(req.Metadata) > 0 {
		metaBytes, _ := json.Marshal(req.Metadata)
		prompt = string(metaBytes)
	}
	if prompt == "" {
		return CompleteResponse{}, errors.New("complete prompt must not be empty")
	}

	var content any = prompt
	if req.Image != nil {
		content = []any{
			anthropicImageBlock{Type: "image", Source: anthropicImageSource{
				Type: "base64", MediaType: req.Image.MediaType, Data: req.Image.Data,
			}},
			anthropicTextBlock{Type: "text", Text: prompt},
		}
	}

	body := anthropicRequest{
		Model:     model,
		MaxTokens: outputLimit(model, req.MaxTokens),
		Messages: []anthropicMessage{
			{Role: RoleUser, Content: content},
		},
		Stream: false,
	}
	if req.SystemPrompt != "" {
		body.System = req.SystemPrompt
	}
	applyModelParams(&body, model, req.Temperature, p.cfg.Effort)

	payload, err := json.Marshal(body)
	if err != nil {
		return CompleteResponse{}, fmt.Errorf("marshal anthropic request: %w", err)
	}

	endpoint := p.cfg.BaseURL + "/v1/messages"
	parsed, err := resilience.CallWithRetry(
		ctx,
		p.breaker,
		p.retryAttempts,
		p.retryBackoff,
		p.cfg.Timeout,
		resilience.IsTransientHTTPError,
		func(attemptCtx context.Context) (anthropicCompleteResponse, error) {
			var out anthropicCompleteResponse
			httpReq, reqErr := http.NewRequestWithContext(attemptCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
			if reqErr != nil {
				return out, reqErr
			}
			p.applyHeaders(httpReq, false)

			resp, doErr := p.client.Do(httpReq)
			if doErr != nil {
				return out, doErr
			}
			defer func() { _ = resp.Body.Close() }()

			if resp.StatusCode < 200 || resp.StatusCode >= 300 {
				errBody, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))
				return out, p.newHTTPStatusError(resp.StatusCode, errBody)
			}

			if decErr := json.NewDecoder(resp.Body).Decode(&out); decErr != nil {
				return out, fmt.Errorf("decode anthropic response: %w", decErr)
			}
			return out, nil
		},
	)
	if err != nil {
		return CompleteResponse{}, err
	}

	var textBuilder strings.Builder
	for _, blk := range parsed.Content {
		if blk.Type == "text" {
			textBuilder.WriteString(blk.Text)
		}
	}

	usage := p.buildUsage(
		model,
		parsed.Usage.InputTokens,
		parsed.Usage.CacheCreationInputTokens,
		parsed.Usage.CacheReadInputTokens,
		parsed.Usage.OutputTokens,
	)
	return CompleteResponse{
		Text:       textBuilder.String(),
		Usage:      usage,
		StopReason: parsed.StopReason,
	}, nil
}

func (p *AnthropicProvider) openStreamWithRetry(ctx context.Context, payload []byte) (*streamResponseHandle, error) {
	endpoint := p.cfg.BaseURL + "/v1/messages"
	return resilience.CallWithRetry(
		ctx,
		p.breaker,
		p.retryAttempts,
		p.retryBackoff,
		p.cfg.Timeout,
		resilience.IsTransientHTTPError,
		func(attemptCtx context.Context) (*streamResponseHandle, error) {
			// Bind the HTTP request to a stream-scoped context so CallWithRetry's
			// defer cancel(attemptCtx) does not kill the SSE body after headers arrive.
			streamCtx, streamCancel := context.WithTimeout(ctx, p.cfg.Timeout)
			stopForward := context.AfterFunc(attemptCtx, streamCancel)

			httpReq, reqErr := http.NewRequestWithContext(streamCtx, http.MethodPost, endpoint, bytes.NewReader(payload))
			if reqErr != nil {
				stopForward()
				streamCancel()
				return nil, reqErr
			}
			p.applyHeaders(httpReq, true)

			//nolint:bodyclose // Closed on error paths here and on success via handle.close() in StreamChat.
			resp, doErr := p.client.Do(httpReq)
			if doErr != nil {
				stopForward()
				streamCancel()
				return nil, doErr
			}

			if resp.StatusCode < 200 || resp.StatusCode >= 300 {
				errBody, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBodyBytes))
				_ = resp.Body.Close()
				stopForward()
				streamCancel()
				return nil, p.newHTTPStatusError(resp.StatusCode, errBody)
			}

			if !stopForward() {
				_ = resp.Body.Close()
				streamCancel()
				return nil, context.DeadlineExceeded
			}

			return &streamResponseHandle{resp: resp, cancel: streamCancel}, nil
		},
	)
}

func (p *AnthropicProvider) applyHeaders(req *http.Request, stream bool) {
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", p.cfg.APIKey)
	req.Header.Set("anthropic-version", defaultAnthropicVersion)
	if stream {
		req.Header.Set("Accept", "text/event-stream")
		// Disable transparent gzip compression so SSE chunks are flushed incrementally rather than buffered in gzip frames.
		req.Header.Set("Accept-Encoding", "identity")
	}
}

// outputLimit turns the size a caller wants for the answer into max_tokens, against which the API
// counts thinking too.
func outputLimit(model string, answerTokens int) int {
	switch {
	case answerTokens <= 0:
		return defaultMaxTokens
	case ModelCapabilitiesFor(model).ThinksByDefault:
		return answerTokens + thinkingHeadroomTokens
	}
	return answerTokens
}

func applyModelParams(body *anthropicRequest, model string, temperature float64, effort string) {
	caps := ModelCapabilitiesFor(model)
	if caps.SupportsTemperature && temperature > 0 {
		t := temperature
		body.Temperature = &t
	} else {
		body.Temperature = nil
	}
	if caps.SupportsEffort {
		if norm, ok := NormalizeEffort(effort); ok && norm != "" {
			body.OutputConfig = &anthropicOutputConfig{Effort: norm}
		}
	}
}

func (p *AnthropicProvider) buildChatPayload(req ChatRequest, stream bool) (string, []byte, error) {
	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = p.cfg.Model
	}
	msgs := convertToAnthropicMessages(req.Messages)
	if len(msgs) == 0 {
		return "", nil, errors.New("chat messages must not be empty")
	}

	tools := make([]anthropicTool, 0, len(req.Tools))
	for _, t := range req.Tools {
		schema := t.InputSchema
		if schema == nil {
			schema = map[string]any{"type": "object", "properties": map[string]any{}}
		}
		tools = append(tools, anthropicTool{
			Name:        t.Name,
			Description: t.Description,
			InputSchema: schema,
		})
	}

	var sysBlocks []anthropicSystemBlock
	if req.SystemPrompt != "" {
		sysBlocks = append(sysBlocks, anthropicSystemBlock{
			Type:         "text",
			Text:         req.SystemPrompt,
			CacheControl: &anthropicCacheControl{Type: "ephemeral"},
		})
	}
	if req.SystemContext != "" {
		sysBlocks = append(sysBlocks, anthropicSystemBlock{
			Type: "text",
			Text: req.SystemContext,
		})
	}

	body := anthropicRequest{
		Model:        model,
		MaxTokens:    outputLimit(model, req.MaxTokens),
		CacheControl: &anthropicCacheControl{Type: "ephemeral"},
		Messages:     msgs,
		Tools:        tools,
		Stream:       stream,
	}
	if len(sysBlocks) > 0 {
		body.System = sysBlocks
	}
	applyModelParams(&body, model, req.Temperature, p.cfg.Effort)
	raw, err := json.Marshal(body)
	return model, raw, err
}

func convertToAnthropicMessages(messages []Message) []anthropicMessage {
	out := make([]anthropicMessage, 0, len(messages))
	for i := 0; i < len(messages); i++ {
		m := messages[i]
		switch m.Role {
		case RoleUser:
			out = append(out, anthropicMessage{
				Role:    RoleUser,
				Content: m.Content,
			})
		case RoleAssistant:
			if len(m.Raw) > 0 {
				out = append(out, anthropicMessage{Role: RoleAssistant, Content: m.Raw})
				continue
			}
			if len(m.ThinkingBlocks) == 0 && len(m.ToolCalls) == 0 {
				out = append(out, anthropicMessage{
					Role:    RoleAssistant,
					Content: m.Content,
				})
				continue
			}
			blocks := make([]any, 0, len(m.ThinkingBlocks)+len(m.ToolCalls)+1)
			for _, tb := range m.ThinkingBlocks {
				switch tb.Type {
				case "redacted_thinking":
					blocks = append(blocks, anthropicRedactedThinkingBlock{
						Type: "redacted_thinking",
						Data: tb.Data,
					})
				default:
					blocks = append(blocks, anthropicThinkingBlock{
						Type:      "thinking",
						Thinking:  tb.Thinking,
						Signature: tb.Signature,
					})
				}
			}
			if m.Content != "" {
				blocks = append(blocks, anthropicTextBlock{
					Type: "text",
					Text: m.Content,
				})
			}
			for _, tc := range m.ToolCalls {
				blocks = append(blocks, newAnthropicToolUseBlock(tc.ID, tc.Name, tc.Arguments))
			}
			out = append(out, anthropicMessage{
				Role:    RoleAssistant,
				Content: blocks,
			})
		case RoleTool:
			// Merge consecutive tool results into a single user message per Anthropic API rules.
			var blocks []anthropicToolResultBlock
			for i < len(messages) && messages[i].Role == RoleTool {
				tm := messages[i]
				blocks = append(blocks, anthropicToolResultBlock{
					Type:      "tool_result",
					ToolUseID: tm.ToolCallID,
					Content:   tm.Content,
					IsError:   tm.IsError,
				})
				i++
			}
			i--
			out = append(out, anthropicMessage{
				Role:    RoleUser,
				Content: blocks,
			})
		}
	}
	return out
}

type sseToolBlock struct {
	id         string
	name       string
	initialArg map[string]any
	jsonBuf    strings.Builder
}

type sseThinkingBlock struct {
	blockType string
	thinking  strings.Builder
	signature strings.Builder
	data      string
}

type sseUsagePayload struct {
	InputTokens              int `json:"input_tokens"`
	CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int `json:"cache_read_input_tokens"`
	OutputTokens             int `json:"output_tokens"`
}

type sseEnvelope struct {
	Type    string `json:"type"`
	Index   int    `json:"index"`
	Message *struct {
		Usage sseUsagePayload `json:"usage"`
	} `json:"message"`
	ContentBlock *struct {
		Type      string         `json:"type"`
		Text      string         `json:"text"`
		Thinking  string         `json:"thinking"`
		Signature string         `json:"signature"`
		Data      string         `json:"data"`
		ID        string         `json:"id"`
		Name      string         `json:"name"`
		Input     map[string]any `json:"input"`
	} `json:"content_block"`
	Delta *struct {
		Type        string `json:"type"`
		Text        string `json:"text"`
		Thinking    string `json:"thinking"`
		Signature   string `json:"signature"`
		PartialJSON string `json:"partial_json"`
		StopReason  string `json:"stop_reason"`
	} `json:"delta"`
	Usage *sseUsagePayload `json:"usage"`
	Error *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

func (p *AnthropicProvider) consumeSSE(ctx context.Context, model string, body io.Reader, onEvent func(StreamEvent) error) (Usage, error) {
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 0, 64*1024), maxSSEScannerBufBytes)

	var (
		inputTokens              int
		cacheCreationInputTokens int
		cacheReadInputTokens     int
		outputTokens             int
		stopReason               string
		sawToolUseBlock          bool
		eventName                string
		dataLines                []string
		toolBlocks               = make(map[int]*sseToolBlock)
		thinkingBlocks           = make(map[int]*sseThinkingBlock)
		text                     strings.Builder
		turn                     []any // the content blocks in the order they arrived
		stopped                  bool
	)

	applyUsage := func(u sseUsagePayload) {
		if u.InputTokens > 0 {
			inputTokens = u.InputTokens
		}
		if u.CacheCreationInputTokens > 0 {
			cacheCreationInputTokens = u.CacheCreationInputTokens
		}
		if u.CacheReadInputTokens > 0 {
			cacheReadInputTokens = u.CacheReadInputTokens
		}
		if u.OutputTokens > 0 {
			outputTokens = u.OutputTokens
		}
	}

	currentUsage := func() Usage {
		return p.buildUsage(model, inputTokens, cacheCreationInputTokens, cacheReadInputTokens, outputTokens)
	}

	dispatch := func() error {
		if len(dataLines) == 0 {
			eventName = ""
			return nil
		}
		raw := strings.TrimSpace(strings.Join(dataLines, "\n"))
		dataLines = dataLines[:0]
		evType := eventName
		eventName = ""

		if raw == "" || raw == "[DONE]" {
			return nil
		}

		var env sseEnvelope
		if err := json.Unmarshal([]byte(raw), &env); err != nil {
			return fmt.Errorf("decode anthropic sse event: %w", err)
		}
		if env.Type != "" {
			evType = env.Type
		}

		switch evType {
		case "message_start":
			if env.Message != nil {
				applyUsage(env.Message.Usage)
			}
		case "content_block_start":
			if env.ContentBlock != nil {
				switch env.ContentBlock.Type {
				case "thinking":
					tb := &sseThinkingBlock{blockType: "thinking"}
					tb.thinking.WriteString(env.ContentBlock.Thinking)
					tb.signature.WriteString(env.ContentBlock.Signature)
					thinkingBlocks[env.Index] = tb
				case "redacted_thinking":
					thinkingBlocks[env.Index] = &sseThinkingBlock{
						blockType: "redacted_thinking",
						data:      env.ContentBlock.Data,
					}
				case "tool_use":
					sawToolUseBlock = true
					toolBlocks[env.Index] = &sseToolBlock{
						id:         env.ContentBlock.ID,
						name:       env.ContentBlock.Name,
						initialArg: env.ContentBlock.Input,
					}
				case "text":
					text.WriteString(env.ContentBlock.Text)
					if env.ContentBlock.Text != "" && onEvent != nil {
						if err := onEvent(StreamEvent{Type: EventToken, Text: env.ContentBlock.Text}); err != nil {
							return err
						}
					}
				}
			}
		case "content_block_delta":
			if env.Delta != nil {
				switch env.Delta.Type {
				case "text_delta":
					text.WriteString(env.Delta.Text)
					if env.Delta.Text != "" && onEvent != nil {
						if err := onEvent(StreamEvent{Type: EventToken, Text: env.Delta.Text}); err != nil {
							return err
						}
					}
				case "thinking_delta":
					if tb, ok := thinkingBlocks[env.Index]; ok {
						tb.thinking.WriteString(env.Delta.Thinking)
					}
				case "signature_delta":
					if tb, ok := thinkingBlocks[env.Index]; ok {
						tb.signature.WriteString(env.Delta.Signature)
					}
				case "input_json_delta":
					if blk, ok := toolBlocks[env.Index]; ok {
						blk.jsonBuf.WriteString(env.Delta.PartialJSON)
					}
				}
			}
		case "content_block_stop":
			if strings.TrimSpace(text.String()) != "" { // the API refuses a blank text block
				turn = append(turn, anthropicTextBlock{Type: "text", Text: text.String()})
			}
			text.Reset()
			if tb, ok := thinkingBlocks[env.Index]; ok {
				delete(thinkingBlocks, env.Index)
				if tb.blockType == "redacted_thinking" {
					turn = append(turn, anthropicRedactedThinkingBlock{Type: tb.blockType, Data: tb.data})
				} else {
					turn = append(turn, anthropicThinkingBlock{Type: tb.blockType, Thinking: tb.thinking.String(), Signature: tb.signature.String()})
				}
				if onEvent != nil {
					if err := onEvent(StreamEvent{
						Type: EventThinkingBlock,
						ThinkingBlock: &ThinkingBlock{
							Type:      tb.blockType,
							Thinking:  tb.thinking.String(),
							Signature: tb.signature.String(),
							Data:      tb.data,
						},
					}); err != nil {
						return err
					}
				}
			}
			if blk, ok := toolBlocks[env.Index]; ok {
				delete(toolBlocks, env.Index)
				args := map[string]any{}
				if len(blk.initialArg) > 0 {
					args = blk.initialArg
				}
				if rawJSON := strings.TrimSpace(blk.jsonBuf.String()); rawJSON != "" {
					var parsed map[string]any
					if err := json.Unmarshal([]byte(rawJSON), &parsed); err != nil {
						return fmt.Errorf("decode anthropic tool input json: %w", err)
					}
					if parsed != nil {
						args = parsed
					}
				}
				turn = append(turn, newAnthropicToolUseBlock(blk.id, blk.name, args))
				if onEvent != nil {
					if err := onEvent(StreamEvent{
						Type: EventToolCall,
						ToolCall: &ToolCall{
							ID:        blk.id,
							Name:      blk.name,
							Arguments: args,
						},
					}); err != nil {
						return err
					}
				}
			}
		case "message_delta":
			if env.Usage != nil {
				applyUsage(*env.Usage)
			}
			if env.Delta != nil && strings.TrimSpace(env.Delta.StopReason) != "" {
				stopReason = strings.TrimSpace(env.Delta.StopReason)
				if onEvent != nil {
					if err := onEvent(StreamEvent{Type: EventStopReason, StopReason: stopReason}); err != nil {
						return err
					}
				}
			}
		case "message_stop":
			stopped = true
		case "error":
			if env.Error != nil {
				return fmt.Errorf("anthropic stream error (%s): %s", env.Error.Type, env.Error.Message)
			}
			return errors.New("anthropic stream error")
		}
		return nil
	}

	for scanner.Scan() {
		if err := ctx.Err(); err != nil {
			return currentUsage(), err
		}
		line := strings.TrimRight(scanner.Text(), "\r")
		if line == "" {
			if err := dispatch(); err != nil {
				return currentUsage(), err
			}
			if stopped {
				break
			}
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if strings.HasPrefix(line, "event:") {
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			continue
		}
		if strings.HasPrefix(line, "data:") {
			dataLines = append(dataLines, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}

	if err := scanner.Err(); err != nil {
		return currentUsage(), fmt.Errorf("read anthropic sse stream: %w", err)
	}
	if !stopped {
		if err := dispatch(); err != nil {
			return currentUsage(), err
		}
	}
	if stopReason == "max_tokens" && (len(toolBlocks) > 0 || sawToolUseBlock) {
		return currentUsage(), ErrMaxTokensToolUse
	}
	if sawToolUseBlock && onEvent != nil {
		raw, err := json.Marshal(turn)
		if err != nil {
			return currentUsage(), fmt.Errorf("marshal assistant turn: %w", err)
		}
		if err := onEvent(StreamEvent{Type: EventToolTurn, Raw: raw}); err != nil {
			return currentUsage(), err
		}
	}

	return currentUsage(), nil
}

func (p *AnthropicProvider) newHTTPStatusError(statusCode int, rawBody []byte) error {
	trimmed := strings.TrimSpace(string(rawBody))
	statusErr := &resilience.HTTPStatusError{
		StatusCode: statusCode,
		Body:       trimmed,
	}
	var env anthropicErrorEnvelope
	if trimmed != "" && json.Unmarshal([]byte(trimmed), &env) == nil && env.Error != nil {
		return &AnthropicAPIError{
			StatusErr:    statusErr,
			ErrorType:    sanitizeAnthropicErrorField(env.Error.Type, p.cfg.APIKey, maxAnthropicErrTypeRunes),
			ErrorMessage: sanitizeAnthropicErrorField(env.Error.Message, p.cfg.APIKey, maxAnthropicErrMsgRunes),
		}
	}
	return &AnthropicAPIError{
		StatusErr: statusErr,
	}
}

// base64RunRe matches image data that an upstream error message echoes back.
var base64RunRe = regexp.MustCompile(`[A-Za-z0-9+/]{64,}={0,2}`)

func sanitizeAnthropicErrorField(raw, apiKey string, maxRunes int) string {
	cleaned := strings.Join(strings.Fields(raw), " ")
	if cleaned == "" {
		return ""
	}
	if len(apiKey) >= 8 {
		cleaned = strings.ReplaceAll(cleaned, apiKey, "[REDACTED]")
	}
	cleaned = base64RunRe.ReplaceAllString(cleaned, "[REDACTED]")
	runes := []rune(cleaned)
	if maxRunes > 0 && len(runes) > maxRunes {
		return string(runes[:maxRunes]) + "..."
	}
	return cleaned
}

func (p *AnthropicProvider) buildUsage(model string, inputTokens, cacheCreationInputTokens, cacheReadInputTokens, outputTokens int) Usage {
	u := Usage{
		InputTokens:              inputTokens,
		CacheCreationInputTokens: cacheCreationInputTokens,
		CacheReadInputTokens:     cacheReadInputTokens,
		OutputTokens:             outputTokens,
		TotalTokens:              inputTokens + cacheCreationInputTokens + cacheReadInputTokens + outputTokens,
	}
	u.CostVND = EstimateUsageCostVND(model, u, p.cfg.USDVNDRate, p.cfg.InputCostVNDPer1K, p.cfg.OutputCostVNDPer1K)
	return u
}
