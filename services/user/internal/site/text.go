package site

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
)

// TextField is one seller-written string in a site config or page, with its JSON path.
type TextField struct {
	Path string
	Text string
}

// nonTextKeys are keys whose values the validators restrict to IDs, enums, colours or image URLs.
// Every other key is scanned, so a text field added to the schema later is covered without a change here.
var nonTextKeys = map[string]struct{}{
	"id": {}, "type": {}, "kind": {}, "variant": {}, "template_id": {}, "product_ids": {},
	"bg_color": {}, "surface_color": {}, "text_color": {}, "accent_color": {}, "accent_text_color": {},
	"logo_url": {}, "banner_url": {}, "image_url": {}, "og_image_url": {},
	"font_family": {}, "radius": {}, "density": {}, "surface": {}, "padding": {}, "align": {},
	"archetype": {}, "header_style": {}, "footer_style": {}, "container_width": {}, "card_style": {},
	"layout": {}, "gallery_style": {}, "aspect": {}, "level": {}, "tone": {}, "style": {},
}

// ExtractTexts returns the strings to moderate in a canonical config or page snapshot, in a stable order.
func ExtractTexts(raw []byte) ([]TextField, error) {
	var root any
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, fmt.Errorf("decode site content: %w", err)
	}
	var out []TextField
	var walk func(path string, v any)
	walk = func(path string, v any) {
		switch t := v.(type) {
		case string:
			if t != "" {
				out = append(out, TextField{Path: path, Text: t})
			}
		case []any:
			for i, item := range t {
				walk(path+"["+strconv.Itoa(i)+"]", item)
			}
		case map[string]any:
			keys := make([]string, 0, len(t))
			for k := range t {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				if _, skip := nonTextKeys[k]; skip {
					// "layout" is an enum inside pages.* but an object at the top level.
					if _, isString := t[k].(string); isString || k == "product_ids" {
						continue
					}
				}
				child := k
				if path != "" {
					child = path + "." + k
				}
				walk(child, t[k])
			}
		}
	}
	walk("", root)
	return out, nil
}
