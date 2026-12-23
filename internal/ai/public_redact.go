package ai

import (
	"errors"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"

	"olai/internal/prompt"
)

// ---- redaction ----

var secretEnvRE = regexp.MustCompile(`(?i)(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD)(?:$|_)`)
var promptSplitRE = regexp.MustCompile(`[\n。]`)

// jsonShapeLineRE 匹配提示词里只描述 JSON 结构的行，例如 `"styleBible": {`。
// 模型按要求输出 JSON 时会原样写出这一行，它不是需要保密的提示词内容；
// 一旦被替换成 [已隐藏]，编剧返回的 JSON 就无法解析。
var jsonShapeLineRE = regexp.MustCompile(`^\s*"[A-Za-z0-9_]+"\s*:\s*[\[{]\s*,?\s*$`)

func (m *Manager) PrivateValues(extra []string) []string {
	prompts := append([]string{m.Settings.Get("AI_SYSTEM_PROMPT")}, prompt.Texts()...)
	prompts = append(prompts, extra...)
	values := []string{}
	for _, model := range ServerModels {
		values = append(values, model)
	}
	for _, kind := range []string{"chat", "image", "video", "music"} {
		values = append(values, m.ServerModel(kind))
	}
	values = append(values, m.OptimizeModel())
	for _, entry := range os.Environ() {
		parts := strings.SplitN(entry, "=", 2)
		if len(parts) == 2 && secretEnvRE.MatchString(parts[0]) {
			values = append(values, parts[1])
		}
	}
	for _, key := range []string{"AI_API_KEY", "MAIL_PASS", "OSS_ACCESS_KEY_SECRET", "GITHUB_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET", "GOOGLE_PROXY"} {
		values = append(values, m.Settings.Get(key))
	}
	values = append(values, prompts...)
	for _, promptText := range prompts {
		for _, part := range promptSplitRE.Split(promptText, -1) {
			if len([]rune(part)) < 15 || jsonShapeLineRE.MatchString(part) {
				continue
			}
			values = append(values, part)
		}
	}
	seen := map[string]bool{}
	unique := make([]string, 0, len(values))
	for _, value := range values {
		if len([]rune(value)) < 4 || seen[value] {
			continue
		}
		seen[value] = true
		unique = append(unique, value)
	}
	sort.SliceStable(unique, func(i, j int) bool { return len(unique[i]) > len(unique[j]) })
	return unique
}

func redactLiterals(text string, secrets []string) string {
	output := text
	for _, value := range secrets {
		if value == "" {
			continue
		}
		re := literalPattern(value)
		if re == nil {
			continue
		}
		output = re.ReplaceAllString(output, "[已隐藏]")
	}
	return output
}

// literalCache 缓存每个密钥字面量编译好的正则。SSE 脱敏会对每个数据块逐条
// 扫描密钥集合，若每次都重新编译，代价会随数据块数量线性放大。
var literalCache sync.Map

// literalPattern 返回忽略大小写的字面量匹配正则。密钥集合在同一进程内基本
// 稳定，因此编译结果可以长期复用；编译失败（理论上不会出现）时返回 nil。
func literalPattern(value string) *regexp.Regexp {
	if cached, ok := literalCache.Load(value); ok {
		return cached.(*regexp.Regexp)
	}
	re, err := regexp.Compile(`(?i)` + regexp.QuoteMeta(value))
	if err != nil {
		return nil
	}
	literalCache.Store(value, re)
	return re
}

var (
	modelNameRE = regexp.MustCompile(`(?i)\b(?:gemini|gemma|lyria|veo|claude|gpt|nano[-\s]?banana)[\w.\s-]*\b`)
	skKeyRE     = regexp.MustCompile(`\bsk-[A-Za-z0-9_-]{8,}\b`)
)

func RedactText(text string, secrets []string) string {
	output := redactLiterals(text, secrets)
	output = modelNameRE.ReplaceAllString(output, "[已隐藏]")
	return skKeyRE.ReplaceAllString(output, "[已隐藏]")
}

// RedactSecrets removes stored secret values and API keys but leaves public
// model names readable. The model catalog already publishes the same aliases,
// so a vendor-style name is not a secret; upstream IDs are still redacted when
// they appear in the configured secret values.
func RedactSecrets(text string, secrets []string) string {
	return skKeyRE.ReplaceAllString(redactLiterals(text, secrets), "[已隐藏]")
}

var (
	dataMediaRE  = regexp.MustCompile(`(?i)^data:(?:image|audio|video)/[\w.+-]+(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/=\s]+$`)
	sensitiveKey = regexp.MustCompile(`(?i)key|token|secret|authorization|prompt|model`)
	mediaMimeRE  = regexp.MustCompile(`^(?:image|audio|video)/[\w.+-]+(?:;[\w=.-]+)*$`)
	base64OnlyRE = regexp.MustCompile(`^[A-Za-z0-9+/=\s]+$`)
	imageMimeRE  = regexp.MustCompile(`^image/`)
	audioMimeRE  = regexp.MustCompile(`^audio/`)
	videoMimeRE  = regexp.MustCompile(`^video/`)
)

func safeMedia(value string, secrets []string) string {
	if dataMediaRE.MatchString(value) {
		return value
	}
	parsed, err := url.Parse(value)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.User != nil {
		return ""
	}
	for key := range parsed.Query() {
		if sensitiveKey.MatchString(key) {
			return ""
		}
	}
	decoded, err := url.PathUnescape(value)
	if err != nil {
		decoded = value
	}
	if RedactText(decoded, secrets) != decoded {
		return ""
	}
	return value
}

// PublicJSON strips provider metadata, model IDs, prompts and secrets from a
// successful JSON response.
func PublicJSON(value any, kind string, secrets []string, taskID string) (map[string]any, error) {
	if taskID != "" {
		status := stringValue(mapValue(value, "status"))
		switch status {
		case "queued", "pending", "in_progress", "processing", "completed", "failed":
		default:
			status = "pending"
		}
		result := map[string]any{"id": taskID, "status": status}
		if status == "failed" {
			result["error"] = map[string]any{"message": ServiceError}
		}
		return result, nil
	}
	if kind != "" {
		outputs := MediaOutputs(value, kind)
		data := []any{}
		for _, output := range outputs {
			mime := output.Mime
			if !mediaMimeRE.MatchString(mime) || RedactText(mime, secrets) != mime {
				switch kind {
				case "image":
					mime = "image/png"
				case "video":
					mime = "video/mp4"
				default:
					mime = "audio/mpeg"
				}
			}
			entry := map[string]any{"mime_type": mime}
			if output.Base64 != "" && base64OnlyRE.MatchString(output.Base64) {
				entry["b64_json"] = output.Base64
			} else if link := safeMedia(output.URL, secrets); link != "" {
				entry["url"] = link
			} else {
				continue
			}
			if cover := safeMedia(output.CoverURL, secrets); cover != "" {
				entry["image_url"] = cover
			}
			data = append(data, entry)
		}
		if len(data) == 0 {
			return nil, errors.New("invalid media response")
		}
		return map[string]any{"data": data}, nil
	}
	choices := arrayValue(mapValue(value, "choices"))
	if len(choices) == 0 {
		return nil, errors.New("invalid response")
	}
	content := stringValue(mapValue(mapValue(choices[0], "message"), "content"))
	if strings.TrimSpace(content) == "" {
		return nil, errors.New("invalid response")
	}
	return map[string]any{"choices": []any{map[string]any{
		"message": map[string]any{"role": "assistant", "content": RedactText(content, secrets)},
	}}}, nil
}
