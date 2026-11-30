package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

// ErrNotConfigured 表示网关地址或密钥尚未配置。
var ErrNotConfigured = errors.New("AI 服务尚未配置")

// Upstream 是对 OpenAI 兼容网关的最小封装：负责拼接地址、鉴权头与 JSON 编解码。
// 它不解释响应内容，调用方自行决定如何处理上游返回的字节。
type Upstream struct {
	Base    string
	Key     string
	Timeout time.Duration
}

// NewUpstream 读取当前配置创建网关客户端。地址或密钥缺失时返回错误。
func (m *Manager) NewUpstream() (*Upstream, error) {
	base := strings.TrimRight(m.Env("AI_API_BASE_URL"), "/")
	key := m.Env("AI_API_KEY")
	if base == "" || key == "" {
		return nil, ErrNotConfigured
	}
	return &Upstream{Base: base, Key: key}, nil
}

// Do 向网关发起一次请求。payload 为 nil 时不发送请求体。accept 为空时使用
// application/json；调用方需要其它类型（例如下载二进制）时自行指定。
func (u *Upstream) Do(ctx context.Context, method, path string, payload map[string]any, accept string) (*http.Response, error) {
	var body io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, u.Base+"/"+strings.TrimPrefix(path, "/"), body)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Authorization", "Bearer "+u.Key)
	if accept == "" {
		accept = "application/json"
	}
	request.Header.Set("Accept", accept)
	request.Header.Set("User-Agent", "olai")
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	client := &http.Client{
		Timeout:       u.Timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse },
	}
	return client.Do(request)
}
