package ai

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

// ChatOptions 是一次非流式补全的参数。Temperature 为 0 时不发送该字段，
// MaxTokens 为 0 时不限制输出长度。
type ChatOptions struct {
	System      string
	User        string
	Temperature float64
	MaxTokens   int
}

// Complete 发起一次非流式补全，返回上游返回的文本内容。上游未给出内容时返回错误。
// 调用方需要自己决定如何解析与脱敏返回值。
func (u *Upstream) Complete(ctx context.Context, model string, options ChatOptions) (string, error) {
	payload := map[string]any{
		"model":  model,
		"stream": false,
		"messages": []any{
			map[string]any{"role": "system", "content": options.System},
			map[string]any{"role": "user", "content": options.User},
		},
	}
	if options.Temperature > 0 {
		payload["temperature"] = options.Temperature
	}
	if options.MaxTokens > 0 {
		payload["max_tokens"] = options.MaxTokens
	}
	response, err := u.Do(ctx, http.MethodPost, "chat/completions", payload, "application/json")
	if err != nil {
		return "", err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1<<20))
		return "", errors.New("上游返回 " + itoa(response.StatusCode))
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var reply struct {
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(body, &reply); err != nil {
		return "", err
	}
	if len(reply.Choices) == 0 {
		return "", errors.New("上游没有返回内容")
	}
	return ContentText(reply.Choices[0].Message.Content), nil
}

// ContentText 从上游的 content 字段取出纯文本，兼容字符串与分段数组两种形态。
func ContentText(value any) string {
	switch typed := value.(type) {
	case string:
		return typed
	case []any:
		var out strings.Builder
		for _, part := range typed {
			if object, ok := part.(map[string]any); ok {
				if text, ok := object["text"].(string); ok {
					out.WriteString(text)
				}
			}
		}
		return out.String()
	default:
		return ""
	}
}

// ChatTimeout 是一次普通对话补全的默认超时。
const ChatTimeout = 30 * time.Second
