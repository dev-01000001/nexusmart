package site

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	stdpath "path"
	"regexp"
	"strings"
)

// Wave 2 (W2-C): trang nội dung (site_pages). Schema khối an toàn ADR-0001, hợp đồng §5.4 mục 1.
const (
	MaxPageBlocksBytes   = 64 * 1024
	MaxPageBlocks        = 40
	MaxPageBlocksDepth   = 6
	MaxPageSlugLength    = 80
	MaxPageTitleRunes    = 120
	MaxPageMetaTitle     = 70
	MaxPageMetaDesc      = 160
	pageBlockErrorPrefix = "INVALID_SITE_PAGE"
)

var (
	pageSlugRe       = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	pageBlockIDRe    = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)
	shopMediaFileRe  = regexp.MustCompile(`^[0-9a-f]{64}\.(jpg|png|webp)$`)
	pageImageAspects = map[string]struct{}{"": {}, "16:9": {}, "4:3": {}, "3:4": {}, "1:1": {}}
)

// SystemPageSlugs are the system pages served at /about and /policies (is_system = true).
var SystemPageSlugs = map[string]struct{}{"about": {}, "policies": {}}

// reservedPageSlugs are site route segments and infra/admin prefixes that a custom page may not use (§1.2).
var reservedPageSlugs = map[string]struct{}{
	"products": {}, "collections": {}, "pages": {}, "search": {}, "flash-sale": {}, "vouchers": {},
	"cart": {}, "checkout": {}, "orders": {}, "track-order": {}, "account": {}, "login": {},
	"register": {}, "forgot-password": {}, "reset-password": {},
	"api": {}, "s": {}, "seller": {}, "admin": {}, "media": {}, "robots": {}, "sitemap": {},
	"new": {}, "edit": {},
}

// ErrPageSlugReserved marks a slug that collides with a site route or infra prefix.
var ErrPageSlugReserved = errors.New("SITE_PAGE_RESERVED_SLUG: Đường dẫn này trùng với trang hệ thống. Vui lòng chọn đường dẫn khác.")

// NormalizePageSlug trims/lowercases and validates a page slug: regex, 1..80, not reserved.
// System slugs (about, policies) are valid; callers decide is_system from IsSystemPageSlug.
func NormalizePageSlug(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" || len(s) > MaxPageSlugLength || !pageSlugRe.MatchString(s) {
		return "", fmt.Errorf("%s: Đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang, tối đa %d ký tự.", pageBlockErrorPrefix, MaxPageSlugLength)
	}
	if _, ok := reservedPageSlugs[s]; ok {
		return "", ErrPageSlugReserved
	}
	return s, nil
}

// IsSystemPageSlug reports whether slug is a system page slug (about, policies).
func IsSystemPageSlug(slug string) bool {
	_, ok := SystemPageSlugs[slug]
	return ok
}

// PageMeta is the validated, trimmed text/SEO part of a site page.
type PageMeta struct {
	Title           string
	MetaTitle       string
	MetaDescription string
	OGImageURL      string
}

// ValidatePageMeta validates title (1..120), meta_title (0..70), meta_description (0..160)
// and og_image_url (ValidateImageURL + /media/shops/<shopID>/ ownership).
func ValidatePageMeta(title, metaTitle, metaDescription, ogImageURL, shopID string) (PageMeta, error) {
	var (
		out PageMeta
		err error
	)
	if out.Title, err = validateText("title", title, 1, MaxPageTitleRunes, false); err != nil {
		return PageMeta{}, err
	}
	if out.MetaTitle, err = validateText("meta_title", metaTitle, 0, MaxPageMetaTitle, false); err != nil {
		return PageMeta{}, err
	}
	if out.MetaDescription, err = validateText("meta_description", metaDescription, 0, MaxPageMetaDesc, false); err != nil {
		return PageMeta{}, err
	}
	if out.OGImageURL, err = ValidateShopImageURL("og_image_url", ogImageURL, shopID); err != nil {
		return PageMeta{}, err
	}
	return out, nil
}

// ValidateShopImageURL runs ValidateImageURL (https/relative only, no SVG, no javascript:, SSRF host
// block) then ValidateShopMediaOwnership. Empty input is allowed and returns "".
func ValidateShopImageURL(field, raw, shopID string) (string, error) {
	s, err := ValidateImageURL(raw)
	if err != nil {
		return "", fmt.Errorf("%s: %w", field, err)
	}
	if s == "" {
		return "", nil
	}
	if err := ValidateShopMediaOwnership(s, shopID); err != nil {
		return "", fmt.Errorf("%s: %w", field, err)
	}
	return s, nil
}

// ValidateShopMediaOwnership rejects any image whose path points into /media/shops/ unless it is
// exactly /media/shops/<shopID>/<sha256>.(jpg|png|webp). Percent-encoding, "..", query and fragment
// are rejected on such paths so that encoded or traversal variants cannot reach another shop's media.
func ValidateShopMediaOwnership(raw, shopID string) error {
	path, hasQueryOrFragment := raw, false
	if !strings.HasPrefix(raw, "/") {
		u, err := url.Parse(raw)
		if err != nil {
			return errors.New("UNSAFE_URL: invalid image url")
		}
		path, hasQueryOrFragment = u.EscapedPath(), u.RawQuery != "" || u.Fragment != ""
	}
	decoded := path
	for i := 0; i < 3; i++ {
		next, err := url.PathUnescape(decoded)
		if err != nil {
			return errors.New("UNSAFE_URL: invalid image path encoding")
		}
		if next == decoded {
			break
		}
		decoded = next
	}
	if strings.Contains(decoded, "..") || strings.Contains(decoded, "//") || strings.Contains(decoded, `\`) {
		return errors.New(`UNSAFE_URL: image path must not contain "..", "//" or "\"`)
	}
	// SECURITY (M-01): Canonicalize single-dot segments ("/./media/shops/...") before checking
	// prefix so RFC 3986 browser path normalization cannot bypass cross-shop media isolation.
	cleaned := stdpath.Clean(decoded)
	cleanedLower := strings.ToLower(cleaned)
	if strings.HasPrefix(cleanedLower, "/media/shops/") && cleaned != decoded {
		return errors.New("UNSAFE_URL: image path must not contain dot segments")
	}
	if !strings.HasPrefix(cleanedLower, "/media/shops/") {
		return nil
	}
	errNotOwned := errors.New("UNSAFE_URL: Ảnh phải thuộc thư viện ảnh của cửa hàng bạn.")
	owner := strings.ToLower(strings.TrimSpace(shopID))
	rest, ok := strings.CutPrefix(path, "/media/shops/")
	if !ok || owner == "" || hasQueryOrFragment || strings.ContainsAny(path, "%?#;") {
		return errNotOwned
	}
	mediaShopID, filename, ok := strings.Cut(rest, "/")
	if !ok || mediaShopID != owner || !shopMediaFileRe.MatchString(filename) {
		return errNotOwned
	}
	return nil
}

// PageBlock is one canonical content block. Props is one of the *BlockProps types below.
type PageBlock struct {
	ID    string `json:"id,omitempty"`
	Type  string `json:"type"`
	Props any    `json:"props"`
}

type PageHeadingBlockProps struct {
	Text  string `json:"text"`
	Level string `json:"level"`
}

type PageParagraphBlockProps struct {
	Text string `json:"text"`
}

type PageListBlockProps struct {
	Style string   `json:"style"`
	Items []string `json:"items"`
}

type PageImageBlockProps struct {
	ImageURL string `json:"image_url"`
	Alt      string `json:"alt"`
	Caption  string `json:"caption"`
	Aspect   string `json:"aspect"`
}

type PageFAQItem struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

type PageFAQBlockProps struct {
	Title string        `json:"title"`
	Items []PageFAQItem `json:"items"`
}

type rawPageBlock struct {
	ID    string          `json:"id"`
	Type  string          `json:"type"`
	Props json.RawMessage `json:"props"`
}

// ValidatePageBlocks validates a blocks_json payload (JSON array of {id?, type, props}) and returns the
// canonical JSON to store. Empty input means no blocks ("[]"). Checks happen before decoding:
// size <= 64 KiB, depth <= 6, no duplicate keys; then strict decode (unknown fields rejected),
// <= 40 blocks, optional unique id matching ^[a-z0-9-]{1,40}$, 5 allowed types, every string
// through validateText, images through ValidateShopImageURL.
func ValidatePageBlocks(raw []byte, shopID string) ([]byte, error) {
	if len(raw) > MaxPageBlocksBytes {
		return nil, fmt.Errorf("%s: Nội dung trang vượt quá %d KiB.", pageBlockErrorPrefix, MaxPageBlocksBytes/1024)
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return []byte("[]"), nil
	}
	if trimmed[0] != '[' {
		return nil, fmt.Errorf("%s: blocks must be a JSON array", pageBlockErrorPrefix)
	}
	if err := checkPageBlocksStructure(trimmed); err != nil {
		return nil, err
	}

	var rawBlocks []rawPageBlock
	if err := decodeStrictJSON(trimmed, &rawBlocks); err != nil {
		return nil, fmt.Errorf("%s: invalid blocks: %w", pageBlockErrorPrefix, err)
	}
	if len(rawBlocks) > MaxPageBlocks {
		return nil, fmt.Errorf("%s: Mỗi trang tối đa %d khối nội dung.", pageBlockErrorPrefix, MaxPageBlocks)
	}

	out := make([]PageBlock, 0, len(rawBlocks))
	seenIDs := make(map[string]struct{}, len(rawBlocks))
	for i, rb := range rawBlocks {
		prefix := fmt.Sprintf("blocks[%d]", i)
		if rb.ID != "" {
			if !pageBlockIDRe.MatchString(rb.ID) {
				return nil, fmt.Errorf("%s: %s.id must match ^[a-z0-9-]{1,40}$", pageBlockErrorPrefix, prefix)
			}
			if _, dup := seenIDs[rb.ID]; dup {
				return nil, fmt.Errorf("%s: duplicate block id %q", pageBlockErrorPrefix, rb.ID)
			}
			seenIDs[rb.ID] = struct{}{}
		}
		props, err := validatePageBlock(prefix, rb, shopID)
		if err != nil {
			return nil, err
		}
		out = append(out, PageBlock{ID: rb.ID, Type: rb.Type, Props: props})
	}
	canonical, err := json.Marshal(out)
	if err != nil {
		return nil, fmt.Errorf("%s: encode blocks: %w", pageBlockErrorPrefix, err)
	}
	return canonical, nil
}

func validatePageBlock(prefix string, rb rawPageBlock, shopID string) (any, error) {
	props := bytes.TrimSpace(rb.Props)
	if len(props) == 0 || props[0] != '{' {
		return nil, fmt.Errorf("%s: %s.props must be a JSON object", pageBlockErrorPrefix, prefix)
	}
	p := prefix + ".props"
	var err error
	switch rb.Type {
	case "heading":
		var v PageHeadingBlockProps
		if err = decodeStrictJSON(props, &v); err != nil {
			break
		}
		if v.Text, err = validateText(p+".text", v.Text, 1, 160, false); err != nil {
			return nil, err
		}
		if v.Level != "h2" && v.Level != "h3" {
			return nil, fmt.Errorf("%s: %s.level must be h2 or h3", pageBlockErrorPrefix, p)
		}
		return v, nil
	case "paragraph":
		var v PageParagraphBlockProps
		if err = decodeStrictJSON(props, &v); err != nil {
			break
		}
		if v.Text, err = validateText(p+".text", v.Text, 1, 4000, true); err != nil {
			return nil, err
		}
		return v, nil
	case "list":
		var v PageListBlockProps
		if err = decodeStrictJSON(props, &v); err != nil {
			break
		}
		if v.Style != "bullet" && v.Style != "ordered" {
			return nil, fmt.Errorf("%s: %s.style must be bullet or ordered", pageBlockErrorPrefix, p)
		}
		if len(v.Items) < 1 || len(v.Items) > 30 {
			return nil, fmt.Errorf("%s: %s.items must have 1..30 entries", pageBlockErrorPrefix, p)
		}
		for j := range v.Items {
			if v.Items[j], err = validateText(fmt.Sprintf("%s.items[%d]", p, j), v.Items[j], 1, 300, false); err != nil {
				return nil, err
			}
		}
		return v, nil
	case "image":
		var v PageImageBlockProps
		if err = decodeStrictJSON(props, &v); err != nil {
			break
		}
		if strings.TrimSpace(v.ImageURL) == "" {
			return nil, fmt.Errorf("%s: %s.image_url is required", pageBlockErrorPrefix, p)
		}
		if v.ImageURL, err = ValidateShopImageURL(p+".image_url", v.ImageURL, shopID); err != nil {
			return nil, err
		}
		if v.Alt, err = validateText(p+".alt", v.Alt, 0, 160, false); err != nil {
			return nil, err
		}
		if v.Caption, err = validateText(p+".caption", v.Caption, 0, 240, false); err != nil {
			return nil, err
		}
		if _, ok := pageImageAspects[v.Aspect]; !ok {
			return nil, fmt.Errorf("%s: %s.aspect is not supported", pageBlockErrorPrefix, p)
		}
		return v, nil
	case "faq":
		var v PageFAQBlockProps
		if err = decodeStrictJSON(props, &v); err != nil {
			break
		}
		if v.Title, err = validateText(p+".title", v.Title, 0, 120, false); err != nil {
			return nil, err
		}
		if len(v.Items) < 1 || len(v.Items) > 20 {
			return nil, fmt.Errorf("%s: %s.items must have 1..20 entries", pageBlockErrorPrefix, p)
		}
		for j := range v.Items {
			ip := fmt.Sprintf("%s.items[%d]", p, j)
			if v.Items[j].Question, err = validateText(ip+".question", v.Items[j].Question, 1, 200, false); err != nil {
				return nil, err
			}
			if v.Items[j].Answer, err = validateText(ip+".answer", v.Items[j].Answer, 1, 1500, true); err != nil {
				return nil, err
			}
		}
		return v, nil
	default:
		return nil, fmt.Errorf("%s: %s.type %q is not supported", pageBlockErrorPrefix, prefix, rb.Type)
	}
	return nil, fmt.Errorf("%s: invalid %s: %w", pageBlockErrorPrefix, p, err)
}

// checkPageBlocksStructure streams tokens to enforce depth <= MaxPageBlocksDepth (counting '{' and '['),
// no duplicate object keys at any level and no trailing tokens, before any typed decoding.
func checkPageBlocksStructure(data []byte) error {
	type frame struct {
		isObject  bool
		keys      map[string]struct{}
		expectKey bool
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	var stack []frame
	for {
		tok, err := dec.Token()
		if err != nil {
			return fmt.Errorf("%s: invalid JSON: %w", pageBlockErrorPrefix, err)
		}
		switch t := tok.(type) {
		case json.Delim:
			switch t {
			case '{', '[':
				if len(stack)+1 > MaxPageBlocksDepth {
					return fmt.Errorf("%s: JSON nesting depth exceeds %d", pageBlockErrorPrefix, MaxPageBlocksDepth)
				}
				stack = append(stack, frame{isObject: t == '{', keys: map[string]struct{}{}, expectKey: t == '{'})
			case '}', ']':
				stack = stack[:len(stack)-1]
				if len(stack) > 0 && stack[len(stack)-1].isObject {
					stack[len(stack)-1].expectKey = true
				}
			}
		case string:
			if top := &stack[len(stack)-1]; top.isObject {
				if top.expectKey {
					if _, dup := top.keys[t]; dup {
						return fmt.Errorf("%s: duplicate JSON key %q", pageBlockErrorPrefix, t)
					}
					top.keys[t] = struct{}{}
				}
				top.expectKey = !top.expectKey
			}
		default:
			if len(stack) == 0 {
				return fmt.Errorf("%s: blocks must be a JSON array", pageBlockErrorPrefix)
			}
			if top := &stack[len(stack)-1]; top.isObject {
				top.expectKey = true
			}
		}
		if len(stack) == 0 {
			break
		}
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return fmt.Errorf("%s: unexpected trailing JSON content", pageBlockErrorPrefix)
	}
	return nil
}
