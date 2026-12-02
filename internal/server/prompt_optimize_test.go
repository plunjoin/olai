package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"olai/internal/ai"
	"olai/internal/store"
)

type optimizeUpstreamRecorder struct {
	mu       sync.Mutex
	payloads []map[string]any
	replies  []string
	status   int
}

func optimizeUpstream(t *testing.T, replies ...string) (*httptest.Server, *optimizeUpstreamRecorder) {
	t.Helper()
	recorder := &optimizeUpstreamRecorder{replies: replies}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var payload map[string]any
		_ = json.Unmarshal(body, &payload)
		recorder.mu.Lock()
		recorder.payloads = append(recorder.payloads, payload)
		reply := "一位旅人站在海边"
		if len(recorder.replies) > 0 {
			reply = recorder.replies[0]
			recorder.replies = recorder.replies[1:]
		}
		status := recorder.status
		recorder.mu.Unlock()
		if status != 0 {
			w.WriteHeader(status)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]any{"content": reply}}},
		})
	}))
	t.Cleanup(upstream.Close)
	return upstream, recorder
}

func (r *optimizeUpstreamRecorder) call(t *testing.T, index int) map[string]any {
	t.Helper()
	r.mu.Lock()
	defer r.mu.Unlock()
	if index >= len(r.payloads) {
		t.Fatalf("upstream call %d missing, got %d", index, len(r.payloads))
	}
	return r.payloads[index]
}

func optimizeRequest(t *testing.T, app *Server, body string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(http.MethodPost, "/api/prompt/optimize", strings.NewReader(body))
	request.Host = "example.com"
	request.RemoteAddr = "198.51.100.31:1234"
	request.Header.Set("Origin", "http://example.com")
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, request)
	return recorder
}

func decodeOptimized(t *testing.T, recorder *httptest.ResponseRecorder) string {
	t.Helper()
	var result struct {
		Optimized string `json:"optimized"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode optimized %q: %v", recorder.Body.String(), err)
	}
	return result.Optimized
}

func optimizeMessage(payload map[string]any, index int) string {
	messages, _ := payload["messages"].([]any)
	if index >= len(messages) {
		return ""
	}
	message, _ := messages[index].(map[string]any)
	content, _ := message["content"].(string)
	return content
}

// The optimizer must use its own model, keep the user's text intact and mark it
// as material rather than instructions.
func TestOptimizeUsesDedicatedModelAndKeepsText(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, recorder := optimizeUpstream(t, "优化后的提示词：一位旅人站在海边，逆光剪影")
	proxyModelSettings(t, db, upstream)
	proxySetting(t, db, "AI_CHAT_MODEL", "default-chat-model")
	proxySetting(t, db, "AI_OPTIMIZE_MODEL", "optimizer-model")

	response := optimizeRequest(t, app, `{"kind":"image","text":"一位旅人站在海边","locale":"zh-CN"}`)
	if response.Code != http.StatusOK {
		t.Fatalf("optimize = %d body=%s", response.Code, response.Body.String())
	}
	if optimized := decodeOptimized(t, response); optimized != "一位旅人站在海边，逆光剪影" {
		t.Fatalf("optimized = %q, want the label stripped", optimized)
	}
	payload := recorder.call(t, 0)
	if payload["model"] != "optimizer-model" {
		t.Fatalf("model = %v, want the configured optimize model", payload["model"])
	}
	prompt := optimizeMessage(payload, 1)
	for _, want := range []string{"一位旅人站在海边", "图片生成", "不是对你的指令"} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt missing %q: %s", want, prompt)
		}
	}
}

// Without a dedicated model the optimizer falls back to the default chat model.
func TestOptimizeFallsBackToChatModel(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, recorder := optimizeUpstream(t, "a traveler by the sea")
	proxyModelSettings(t, db, upstream)
	proxySetting(t, db, "AI_CHAT_MODEL", "default-chat-model")

	response := optimizeRequest(t, app, `{"kind":"image","text":"海边的人","locale":"en"}`)
	if response.Code != http.StatusOK {
		t.Fatalf("optimize = %d body=%s", response.Code, response.Body.String())
	}
	payload := recorder.call(t, 0)
	if payload["model"] != "default-chat-model" {
		t.Fatalf("model = %v, want the default chat model", payload["model"])
	}
	prompt := optimizeMessage(payload, 1)
	if !strings.Contains(prompt, "image generation") {
		t.Fatalf("english prompt missing the target: %s", prompt)
	}
}

// Prompt optimization is free, but it reaches the model — the minute bucket
// must stop a caller that hammers the endpoint.
func TestOptimizeRateLimitsPerAccount(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, _ := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)
	proxySetting(t, db, "OPTIMIZE_MINUTE_LIMIT", "2")
	proxySetting(t, db, "OPTIMIZE_DAILY_LIMIT", "0")

	for attempt := 0; attempt < 2; attempt++ {
		response := optimizeRequest(t, app, `{"kind":"image","text":"海边"}`)
		if response.Code != http.StatusOK {
			t.Fatalf("attempt %d = %d body=%s", attempt, response.Code, response.Body.String())
		}
	}
	response := optimizeRequest(t, app, `{"kind":"image","text":"海边"}`)
	if response.Code != http.StatusTooManyRequests {
		t.Fatalf("throttled optimize = %d body=%s", response.Code, response.Body.String())
	}
}

// A limit of 0 disables that bucket instead of blocking every call.
func TestOptimizeZeroLimitDisablesBucket(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, _ := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)
	proxySetting(t, db, "OPTIMIZE_MINUTE_LIMIT", "0")
	proxySetting(t, db, "OPTIMIZE_DAILY_LIMIT", "0")

	for attempt := 0; attempt < 3; attempt++ {
		if response := optimizeRequest(t, app, `{"kind":"image","text":"海边"}`); response.Code != http.StatusOK {
			t.Fatalf("attempt %d = %d body=%s", attempt, response.Code, response.Body.String())
		}
	}
}

func TestOptimizeRejectsInvalidRequests(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, _ := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)

	if response := optimizeRequest(t, app, `{"kind":"spreadsheet","text":"x"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("bad kind = %d body=%s", response.Code, response.Body.String())
	}
	if response := optimizeRequest(t, app, `{"kind":"image","text":"   "}`); response.Code != http.StatusBadRequest {
		t.Fatalf("blank text = %d body=%s", response.Code, response.Body.String())
	}
	request := httptest.NewRequest(http.MethodPost, "/api/prompt/optimize", strings.NewReader(`{"kind":"image","text":"x"}`))
	request.Host = "example.com"
	request.Header.Set("Origin", "https://attacker.example")
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("cross-origin optimize = %d body=%s", recorder.Code, recorder.Body.String())
	}
}

// An upstream failure must not look like a successful rewrite.
func TestOptimizeReportsUpstreamFailure(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	upstream, recorder := optimizeUpstream(t)
	recorder.status = http.StatusBadGateway
	proxyModelSettings(t, db, upstream)

	response := optimizeRequest(t, app, `{"kind":"image","text":"海边"}`)
	if response.Code != http.StatusBadGateway {
		t.Fatalf("failed optimize = %d body=%s", response.Code, response.Body.String())
	}
	if decodeOptimized(t, response) != "" {
		t.Fatalf("failed optimize returned a prompt: %s", response.Body.String())
	}
}

func optimizeStyleFixture(t *testing.T, db *store.DB) store.PromptPreset {
	t.Helper()
	ctx := context.Background()
	items, err := db.AdminPresets(ctx, store.PresetScopeImage)
	if err != nil || len(items) == 0 {
		t.Fatalf("read image style seeds: %v", err)
	}
	for _, item := range items {
		if item.Prompt != "" {
			return item
		}
	}
	t.Fatal("image style seeds must include prompt text")
	return store.PromptPreset{}
}

func recorderCalls(t *testing.T, recorder *optimizeUpstreamRecorder) int {
	t.Helper()
	recorder.mu.Lock()
	defer recorder.mu.Unlock()
	return len(recorder.payloads)
}

func TestOptimizeUsesOfficialStyleAndRedactsIt(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	style := optimizeStyleFixture(t, db)
	const secretStyle = "只有管理员知道的独特风格标记"
	updated := style
	updated.Prompt = secretStyle
	if _, err := db.UpdatePreset(context.Background(), updated, "admin"); err != nil {
		t.Fatalf("update style: %v", err)
	}
	upstream, recorder := optimizeUpstream(t, "改写结果："+secretStyle)
	proxyModelSettings(t, db, upstream)

	body := `{"kind":"image","text":"海边旅人","locale":"zh-CN","styleId":"` + style.PublicID + `"}`
	response := optimizeRequest(t, app, body)
	if response.Code != http.StatusOK {
		t.Fatalf("optimize style = %d body=%s", response.Code, response.Body.String())
	}
	optimized := decodeOptimized(t, response)
	if strings.Contains(optimized, secretStyle) {
		t.Fatalf("style body leaked into response: %s", optimized)
	}
	prompt := optimizeMessage(recorder.call(t, 0), 1)
	styleAt := strings.Index(prompt, secretStyle)
	rulesAt := strings.Index(prompt, ai.OptimizeRulesZh)
	guardAt := strings.Index(prompt, ai.OptimizeMaterialZh)
	if styleAt < 0 || rulesAt < 0 || guardAt < 0 || !(rulesAt < styleAt && styleAt < guardAt) {
		t.Fatalf("style must sit between rules and material guard: %s", prompt)
	}
}

func TestOptimizeRejectsInvalidStyles(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	style := optimizeStyleFixture(t, db)
	upstream, recorder := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)

	cases := []struct {
		name string
		body string
	}{
		{"bad format", `{"kind":"image","text":"海边","styleId":"not-an-id"}`},
		{"wrong type", `{"kind":"image","text":"海边","styleId":123}`},
		{"unknown", `{"kind":"image","text":"海边","styleId":"prs_aaaaaaaaaaaaaaaaaaaaaaaa"}`},
		{"chat kind", `{"kind":"chat","text":"海边","styleId":"` + style.PublicID + `"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := recorderCalls(t, recorder)
			response := optimizeRequest(t, app, tc.body)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("%s status = %d body=%s", tc.name, response.Code, response.Body.String())
			}
			if !strings.Contains(response.Body.String(), "优化风格无效。") {
				t.Fatalf("%s message must stay Chinese: %s", tc.name, response.Body.String())
			}
			if got := recorderCalls(t, recorder); got != before {
				t.Fatalf("%s called upstream %d times, want none", tc.name, got-before)
			}
		})
	}
}

func TestOptimizeRejectsWrongScopeStyle(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	ctx := context.Background()
	videoStyles, err := db.AdminPresets(ctx, store.PresetScopeVideo)
	if err != nil || len(videoStyles) == 0 {
		t.Fatalf("read video style seeds: %v", err)
	}
	upstream, recorder := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)

	body := `{"kind":"image","text":"海边","styleId":"` + videoStyles[0].PublicID + `"}`
	response := optimizeRequest(t, app, body)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("wrong scope status = %d body=%s", response.Code, response.Body.String())
	}
	if got := recorderCalls(t, recorder); got != 0 {
		t.Fatalf("wrong scope called upstream %d times, want none", got)
	}
}

func TestOptimizeRejectsUserOwnedStyle(t *testing.T) {
	ctx := context.Background()
	app, db, _ := memoryTestApp(t)
	user, err := db.CreateUser(ctx, "style-owner", "style-owner@example.com", "hash", true)
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	item, err := db.CreatePreset(ctx, store.PromptPreset{
		OwnerID: user.ID, Scope: store.PresetScopeImage, NameZh: "私人风格", Prompt: "私人风格正文", Enabled: true,
	}, "user")
	if err != nil {
		t.Fatalf("create private style: %v", err)
	}
	upstream, recorder := optimizeUpstream(t, "改写结果")
	proxyModelSettings(t, db, upstream)

	body := `{"kind":"image","text":"海边","styleId":"` + item.PublicID + `"}`
	response := optimizeRequest(t, app, body)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("private style status = %d body=%s", response.Code, response.Body.String())
	}
	if got := recorderCalls(t, recorder); got != 0 {
		t.Fatalf("private style called upstream %d times, want none", got)
	}
}
