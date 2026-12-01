package generator

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// ImagePool maps a normalized leaf category slug to valid image URLs for that leaf.
type ImagePool map[string][]string

// LoadImagePool reads a JSON file of the form { "<leaf slug>": ["<url>", ...] }
// and returns a normalized, deduplicated ImagePool without empty entries.
func LoadImagePool(path string) (ImagePool, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read image pool %s: %w", path, err)
	}
	var parsed map[string][]string
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, fmt.Errorf("parse image pool %s: %w", path, err)
	}
	return normalizeImagePool(parsed), nil
}

func normalizeImagePool(in ImagePool) ImagePool {
	out := make(ImagePool, len(in))
	for rawSlug, rawURLs := range in {
		slug := strings.ToLower(strings.TrimSpace(rawSlug))
		if slug == "" || len(rawURLs) == 0 {
			continue
		}
		seen := make(map[string]struct{}, len(rawURLs))
		cleaned := make([]string, 0, len(rawURLs))
		for _, rawURL := range rawURLs {
			u := strings.TrimSpace(rawURL)
			if u == "" {
				continue
			}
			if _, dup := seen[u]; dup {
				continue
			}
			seen[u] = struct{}{}
			cleaned = append(cleaned, u)
		}
		if len(cleaned) > 0 {
			out[slug] = cleaned
		}
	}
	return out
}

// DefaultImagePool returns a static placeholder image pool covering all supported
// leaf categories, intended strictly for --dry-run mode and offline unit tests.
func DefaultImagePool() ImagePool {
	pool := ImagePool{
		// 15 fashion leaves using bundled static apparel assets.
		"cotton-compact": {
			"/products/ao-thun-cotton-trang.png",
			"/products/ao-thun-cotton-xam-da.png",
			"/products/ao-thun-cotton-xanh-than.png",
			"/models/model-ao-thun-trang.jpg",
			"/models/model-ao-thun-xam-da.jpg",
			"/models/model-ao-thun-xanh-than.jpg",
		},
		"the-thao-dryfit": {
			"/products/ao-thun-dryfit-co-vit.png",
			"/models/model-ao-thun-dryfit.jpg",
		},
		"oversize-260gsm": {
			"/products/ao-thun-oversize-than-chi.png",
			"/models/model-ao-thun-oversize.jpg",
		},
		"polo-pique": {
			"/products/ao-polo-pique-kem.png",
			"/products/ao-polo-pique-xanh-da.png",
			"/models/model-polo-kem.jpg",
			"/models/model-polo-xanh-da.jpg",
		},
		"polo-det-kim": {
			"/products/ao-polo-det-kim-den.png",
			"/models/model-polo-det-kim-den.jpg",
		},
		"ao-khoac-gio": {
			"/products/ao-khoac-gio-xam-tro.png",
			"/models/model-ao-khoac-gio.jpg",
		},
		"short-daily": {
			"/products/quan-short-daily-be.png",
			"/models/model-short-daily-be.jpg",
		},
		"short-chay-bo": {
			"/products/quan-short-run-xam-dam.png",
			"/models/model-short-run-xam.jpg",
		},
		"short-linen": {
			"/products/quan-short-linen-xam-da.png",
			"/models/model-short-linen-xam.jpg",
		},
		"jogger-terry": {
			"/products/quan-jogger-terry-xam.png",
			"/models/model-jogger-terry-xam.jpg",
		},
		"jogger-tech": {
			"/products/quan-jogger-tech-den.png",
			"/models/model-jogger-tech-den.jpg",
		},
		"boxer-modal": {
			"/products/do-lot-boxer-modal-3.png",
			"/models/model-mac-nha-modal.jpg",
		},
		"brief-tre": {
			"/products/do-lot-brief-tre-3.png",
			"/models/model-mac-nha-bamboo.jpg",
		},
		"tat-co-trung": {
			"/products/tat-cotton-co-trung-5.png",
			"/models/model-tat-co-trung.jpg",
		},
		"tat-the-thao": {
			"/products/tat-the-thao-co-thap-4.png",
			"/models/model-tat-the-thao.jpg",
		},
	}

	// Non-fashion supported leaves get deterministic leaf-specific static dry-run URLs.
	for _, cat := range DefaultCategories() {
		if _, ok := pool[cat.Slug]; ok {
			continue
		}
		pool[cat.Slug] = []string{
			fmt.Sprintf("/products/dryrun-%s-1.webp", cat.Slug),
			fmt.Sprintf("/products/dryrun-%s-2.webp", cat.Slug),
		}
	}
	return pool
}
