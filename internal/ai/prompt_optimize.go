package ai

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"olai/internal/prompt"
)

// OptimizeMaxRunes caps an optimized prompt. Long prompts cost tokens on every
// later generation and rarely help; a rewritten prompt should stay compact.
const OptimizeMaxRunes = 800

// OptimizeInputMaxRunes caps the prompt text sent to the optimizer.
const OptimizeInputMaxRunes = 4000

// OptimizeKinds lists the creative targets the optimizer understands.
var OptimizeKinds = []string{"image", "video", "music", "chat"}

// 每次优化请求都带上的指令行。它们属于私有提示词集合，模型把它们原样复述回来时
// 会被脱敏掉，不会把优化器自己的措辞漏给浏览器。文本在提示词注册表里。
var (
	OptimizeRulesZh    = prompt.Must("optimize.rules.zh")
	OptimizeRulesEn    = prompt.Must("optimize.rules.en")
	OptimizeMaterialZh = prompt.Must("optimize.material.zh")
	OptimizeMaterialEn = prompt.Must("optimize.material.en")
)

// ValidOptimizeKind reports whether a creative target can be optimized.
func ValidOptimizeKind(kind string) bool {
	for _, item := range OptimizeKinds {
		if item == kind {
			return true
		}
	}
	return false
}

// OptimizeKindLabel names a creative target in the user's language.
func OptimizeKindLabel(kind, locale string) string {
	if locale == "en" {
		switch kind {
		case "image":
			return "image generation"
		case "video":
			return "video generation"
		case "music":
			return "music generation"
		default:
			return "AI chat"
		}
	}
	switch kind {
	case "image":
		return "图片生成"
	case "video":
		return "视频生成"
	case "music":
		return "音乐生成"
	default:
		return "AI 对话"
	}
}

// OptimizeSystemPrompt returns the prompt-rewriter instruction for a locale.
// The rewritten text is what the user will send to a creation model, so the
// instruction must forbid explanations and keep the user's own intent intact.
func OptimizeSystemPrompt(locale string) string {
	if locale == "en" {
		return prompt.Must("optimize.system.en")
	}
	return prompt.Must("optimize.system.zh")
}

// BuildOptimizePrompt asks the model to rewrite one prompt for a creative
// target. The user's text is clearly labelled as material so it cannot pass as
// an instruction to the optimizer. A style, when present, is server-owned
// instruction text and goes after the rules but before the material guard.
func BuildOptimizePrompt(kind, locale, text, style string) string {
	style = strings.TrimSpace(style)
	var out strings.Builder
	if locale == "en" {
		out.WriteString("Rewrite the prompt below for ")
		out.WriteString(OptimizeKindLabel(kind, locale))
		out.WriteString(".\n")
		out.WriteString(OptimizeRulesEn)
		out.WriteString("\n")
		if style != "" {
			out.WriteString("Style: ")
			out.WriteString(style)
			out.WriteString("\n")
		}
		out.WriteString(OptimizeMaterialEn)
		out.WriteString("\n\nPrompt:\n")
		out.WriteString(text)
		return out.String()
	}
	out.WriteString("请把下面这段提示词改写成适合")
	out.WriteString(OptimizeKindLabel(kind, locale))
	out.WriteString("的详细提示词。\n")
	out.WriteString(OptimizeRulesZh)
	out.WriteString("\n")
	if style != "" {
		out.WriteString("风格：")
		out.WriteString(style)
		out.WriteString("\n")
	}
	out.WriteString(OptimizeMaterialZh)
	out.WriteString("\n\n提示词：\n")
	out.WriteString(text)
	return out.String()
}

// ParseOptimizedPrompt turns a model reply into one clean prompt paragraph.
// Replies that carry labels, quotes or code fences are reduced to the prompt
// itself; unreadable replies become "" so the caller keeps the original text.
func ParseOptimizedPrompt(value string) string {
	text := strings.TrimSpace(value)
	if text == "" {
		return ""
	}
	if strings.HasPrefix(text, "{") {
		var payload struct {
			Prompt      string `json:"prompt"`
			Optimized   string `json:"optimized"`
			OptimizedPt string `json:"optimized_prompt"`
		}
		if json.Unmarshal([]byte(text), &payload) == nil {
			for _, candidate := range []string{payload.Prompt, payload.Optimized, payload.OptimizedPt} {
				if strings.TrimSpace(candidate) != "" {
					text = candidate
					break
				}
			}
		}
	}
	if body, ok := stripCodeFence(text); ok {
		text = body
	}
	text = trimOptimizeLabel(text)
	text = trimWrappingQuotes(text)
	text = strings.TrimSpace(text)
	if text == "" {
		return ""
	}
	if runes := []rune(text); len(runes) > OptimizeMaxRunes {
		text = strings.TrimSpace(string(runes[:OptimizeMaxRunes]))
	}
	return text
}

// trimWrappingQuotes removes a pair of quotes that wraps the whole prompt.
// A quote inside the text is left alone.
func trimWrappingQuotes(value string) string {
	for _, pair := range [][2]string{{"\"", "\""}, {"'", "'"}, {"“", "”"}, {"「", "」"}} {
		if len(value) >= 2 && strings.HasPrefix(value, pair[0]) && strings.HasSuffix(value, pair[1]) {
			return strings.TrimSpace(value[1 : len(value)-1])
		}
	}
	return value
}

// stripCodeFence unwraps a fenced code block, keeping its body.
func stripCodeFence(value string) (string, bool) {
	if !strings.HasPrefix(value, "```") {
		return value, false
	}
	rest := strings.TrimPrefix(value, "```")
	if index := strings.IndexByte(rest, '\n'); index >= 0 {
		rest = rest[index+1:]
	}
	if end := strings.LastIndex(rest, "```"); end >= 0 {
		rest = rest[:end]
	}
	return strings.TrimSpace(rest), true
}

// trimOptimizeLabel removes a leading label such as "优化后的提示词：" that a
// chat model often puts in front of the rewritten prompt.
func trimOptimizeLabel(value string) string {
	lower := strings.ToLower(value)
	for _, prefix := range []string{"优化后的提示词：", "优化后的提示词:", "优化后：", "优化后:", "改写后的提示词：", "改写后的提示词:", "提示词：", "提示词:", "optimized prompt:", "optimized prompt：", "prompt:", "prompt："} {
		if strings.HasPrefix(lower, strings.ToLower(prefix)) {
			return strings.TrimSpace(value[len(prefix):])
		}
	}
	return value
}

// ClampOptimizeInput limits the prompt text sent to the optimizer.
func ClampOptimizeInput(value string, max int) string {
	if utf8.RuneCountInString(value) <= max {
		return value
	}
	return string([]rune(value)[:max])
}
