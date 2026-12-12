package policy

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	MaxShopPolicyChunks      = 24
	MaxShopPolicySectionRune = 160
	MaxShopPolicyContentRune = 800
)

// ExtractSitePagePolicyChunks parses structured blocks_json from a shop's /policies site page
// into policy chunks with relative citation "/policies".
func ExtractSitePagePolicyChunks(pageTitle, blocksJSON string) []Chunk {
	raw := strings.TrimSpace(blocksJSON)
	if raw == "" {
		return nil
	}
	var blocks []struct {
		Type  string          `json:"type"`
		Props json.RawMessage `json:"props"`
	}
	if err := json.Unmarshal([]byte(raw), &blocks); err != nil {
		return nil
	}

	pageTitle = strings.TrimSpace(pageTitle)
	if pageTitle == "" {
		pageTitle = "Quy định của cửa hàng"
	}

	var (
		chunks         []Chunk
		currentHeading = pageTitle
		currentLines   []string
	)
	flush := func() {
		if len(currentLines) == 0 {
			return
		}
		content := strings.TrimSpace(strings.Join(currentLines, "\n"))
		currentLines = nil
		if content == "" {
			return
		}
		chunks = append(chunks, Chunk{
			ID:       fmt.Sprintf("shop-page-%d", len(chunks)+1),
			DocSlug:  "shop-policies-page",
			DocTitle: pageTitle,
			Section:  currentHeading,
			Citation: "/policies",
			Content:  content,
			Source:   "shop_policy",
		})
	}

	for _, blk := range blocks {
		switch strings.ToLower(strings.TrimSpace(blk.Type)) {
		case "heading":
			var p struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && strings.TrimSpace(p.Text) != "" {
				flush()
				currentHeading = strings.TrimSpace(p.Text)
			}
		case "paragraph":
			var p struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && strings.TrimSpace(p.Text) != "" {
				currentLines = append(currentLines, strings.TrimSpace(p.Text))
			}
		case "list":
			var p struct {
				Items []string `json:"items"`
			}
			if json.Unmarshal(blk.Props, &p) == nil {
				for _, item := range p.Items {
					if trimmed := strings.TrimSpace(item); trimmed != "" {
						currentLines = append(currentLines, "- "+trimmed)
					}
				}
			}
		case "faq":
			var p struct {
				Title string `json:"title"`
				Items []struct {
					Question string `json:"question"`
					Answer   string `json:"answer"`
				} `json:"items"`
			}
			if json.Unmarshal(blk.Props, &p) == nil && len(p.Items) > 0 {
				flush()
				for _, item := range p.Items {
					q := strings.TrimSpace(item.Question)
					a := strings.TrimSpace(item.Answer)
					if q == "" || a == "" {
						continue
					}
					chunks = append(chunks, Chunk{
						ID:       fmt.Sprintf("shop-page-%d", len(chunks)+1),
						DocSlug:  "shop-policies-page",
						DocTitle: pageTitle,
						Section:  q,
						Citation: "/policies",
						Content:  a,
						Source:   "shop_policy",
					})
				}
			}
		}
	}
	flush()
	return chunks
}

// ExtractSiteConfigPolicyChunks extracts visible "policies" sections from a shop's site config_json.
func ExtractSiteConfigPolicyChunks(configJSON string) []Chunk {
	raw := strings.TrimSpace(configJSON)
	if raw == "" {
		return nil
	}
	var doc struct {
		Sections []struct {
			Type    string          `json:"type"`
			Visible *bool           `json:"visible"`
			Props   json.RawMessage `json:"props"`
			Blocks  []struct {
				Type  string          `json:"type"`
				Props json.RawMessage `json:"props"`
			} `json:"blocks"`
		} `json:"sections"`
	}
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return nil
	}

	var chunks []Chunk
	appendItem := func(docTitle, heading, detail string) {
		heading = strings.TrimSpace(heading)
		detail = strings.TrimSpace(detail)
		if heading == "" && detail == "" {
			return
		}
		if heading == "" {
			heading = docTitle
		}
		if detail == "" {
			detail = heading
		}
		chunks = append(chunks, Chunk{
			ID:       fmt.Sprintf("shop-site-%d", len(chunks)+1),
			DocSlug:  "shop-site-policies",
			DocTitle: docTitle,
			Section:  heading,
			Citation: "/policies",
			Content:  detail,
			Source:   "shop_policy",
		})
	}

	for _, sec := range doc.Sections {
		if !strings.EqualFold(strings.TrimSpace(sec.Type), "policies") {
			continue
		}
		if sec.Visible != nil && !*sec.Visible {
			continue
		}
		var props struct {
			Title string `json:"title"`
			Items []struct {
				Heading string `json:"heading"`
				Detail  string `json:"detail"`
			} `json:"items"`
		}
		_ = json.Unmarshal(sec.Props, &props)
		docTitle := strings.TrimSpace(props.Title)
		if docTitle == "" {
			docTitle = "Quy định của cửa hàng"
		}
		for _, item := range props.Items {
			appendItem(docTitle, item.Heading, item.Detail)
		}
		for _, blk := range sec.Blocks {
			if !strings.EqualFold(strings.TrimSpace(blk.Type), "policy") {
				continue
			}
			var bp struct {
				Heading string `json:"heading"`
				Detail  string `json:"detail"`
			}
			if json.Unmarshal(blk.Props, &bp) == nil {
				appendItem(docTitle, bp.Heading, bp.Detail)
			}
		}
	}
	return chunks
}

// DedupeShopPolicyChunks removes duplicate shop policy chunks while capping total count.
func DedupeShopPolicyChunks(chunks []Chunk) []Chunk {
	if len(chunks) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(chunks))
	out := make([]Chunk, 0, len(chunks))
	for _, c := range chunks {
		key := NormalizeVietnamese(c.Section) + "\x00" + NormalizeVietnamese(c.Content)
		if key == "\x00" {
			continue
		}
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, c)
		if len(out) >= MaxShopPolicyChunks {
			break
		}
	}
	return out
}

// SelectRelevantShopPolicies ranks shop policy or FAQ chunks by Vietnamese unigram + bigram overlap
// against query and returns up to topK highest-scoring chunks.
func SelectRelevantShopPolicies(chunks []Chunk, query string, topK int) []Chunk {
	if len(chunks) == 0 || topK <= 0 {
		return nil
	}
	if len(chunks) == 1 {
		return []Chunk{chunks[0]}
	}

	qTokens := TokenizeVietnamese(query)
	qUni := make(map[string]struct{}, len(qTokens))
	qBi := make(map[string]struct{}, len(qTokens))
	for i, tok := range qTokens {
		qUni[tok] = struct{}{}
		if i+1 < len(qTokens) {
			qBi[tok+"_"+qTokens[i+1]] = struct{}{}
		}
	}

	type scored struct {
		chunk Chunk
		score int
	}
	items := make([]scored, len(chunks))
	for i, c := range chunks {
		tokens := TokenizeVietnamese(c.Section + " " + c.Content)
		seenUni := make(map[string]struct{}, len(tokens))
		seenBi := make(map[string]struct{}, len(tokens))
		score := 0
		for j, tok := range tokens {
			if _, want := qUni[tok]; want {
				if _, dup := seenUni[tok]; !dup {
					seenUni[tok] = struct{}{}
					score++
				}
			}
			if j+1 < len(tokens) {
				bi := tok + "_" + tokens[j+1]
				if _, want := qBi[bi]; want {
					if _, dup := seenBi[bi]; !dup {
						seenBi[bi] = struct{}{}
						score += 3
					}
				}
			}
		}
		items[i] = scored{chunk: c, score: score}
	}

	sort.SliceStable(items, func(i, j int) bool {
		return items[i].score > items[j].score
	})

	limit := min(topK, len(items))
	out := make([]Chunk, limit)
	for i := 0; i < limit; i++ {
		out[i] = items[i].chunk
	}
	return out
}

// TruncateRunes truncates s to at most max Unicode runes.
func TruncateRunes(s string, max int) string {
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}
