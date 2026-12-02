// Package presets holds the built-in prompt preset seed files. Seed text lives
// outside the prompt template registry: registry texts are redacted on every
// response, while only the one preset selected for a request may enter the
// per-request literal cache.
package presets

import (
	"embed"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"
)

//go:embed seed/*.json
var seedFiles embed.FS

// Seed is one built-in preset as shipped with this release.
type Seed struct {
	Key       string   `json:"key"`
	Scope     string   `json:"scope"`
	SortOrder int      `json:"sortOrder"`
	NameZh    string   `json:"nameZh"`
	NameEn    string   `json:"nameEn"`
	SummaryZh string   `json:"summaryZh"`
	SummaryEn string   `json:"summaryEn"`
	Prompt    string   `json:"prompt"`
	Starters  []string `json:"starters"`
}

var scopes = []string{"chat", "optimize-image", "optimize-video", "optimize-music"}

// ByKey returns the seed entry for one built-in preset.
func ByKey(key string) (Seed, bool) {
	items, err := All()
	if err != nil {
		return Seed{}, false
	}
	for _, item := range items {
		if item.Key == key {
			return item, true
		}
	}
	return Seed{}, false
}

// All returns the seed files in a stable scope/key order.
func All() ([]Seed, error) {
	var out []Seed
	for _, scope := range scopes {
		data, err := seedFiles.ReadFile("seed/" + scope + ".json")
		if err != nil {
			return nil, fmt.Errorf("读取内置预设失败：%w", err)
		}
		var items []Seed
		if err := json.Unmarshal(data, &items); err != nil {
			return nil, fmt.Errorf("解析内置预设失败：%w", err)
		}
		for _, item := range items {
			if item.Key == "" || item.Scope != scope {
				return nil, fmt.Errorf("内置预设的编号或范围无效：%s/%s", scope, item.Key)
			}
			if utf8.RuneCountInString(item.Prompt) > 4000 || utf8.RuneCountInString(item.NameZh) > 20 ||
				utf8.RuneCountInString(item.SummaryZh) > 80 || len(item.Starters) > 4 {
				return nil, fmt.Errorf("内置预设超出长度限制：%s", item.Key)
			}
			for _, starter := range item.Starters {
				if utf8.RuneCountInString(starter) > 40 {
					return nil, fmt.Errorf("内置预设的开场白超过 40 字：%s", item.Key)
				}
			}
			out = append(out, item)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Scope != out[j].Scope {
			return strings.Compare(out[i].Scope, out[j].Scope) < 0
		}
		if out[i].SortOrder != out[j].SortOrder {
			return out[i].SortOrder < out[j].SortOrder
		}
		return out[i].Key < out[j].Key
	})
	return out, nil
}
