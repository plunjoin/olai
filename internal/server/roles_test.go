package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"olai/internal/auth"
	"olai/internal/httpx"
	"olai/internal/store"
)

func roleTestApp(t *testing.T) (*Server, *store.DB, string, string) {
	t.Helper()
	app, db, token := memoryTestApp(t)
	ctx := context.Background()
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, email, password_hash, created_at, updated_at) VALUES ('u2', 'u2@example.com', 'hash', 0, 0)`); err != nil {
		t.Fatalf("insert second user: %v", err)
	}
	otherToken := strings.Repeat("b", 64)
	if err := db.CreateSession(ctx, httpx.Hash(otherToken), "u2", time.Now().Add(time.Hour).UnixMilli()); err != nil {
		t.Fatalf("create second session: %v", err)
	}
	return app, db, token, otherToken
}

func roleRequest(app *Server, method, target, body, token, origin string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, target, strings.NewReader(body))
	request.Host = "example.com"
	if origin != "" {
		request.Header.Set("Origin", origin)
	}
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		request.AddCookie(&http.Cookie{Name: auth.SessionCookie, Value: token})
	}
	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, request)
	return recorder
}

func createRole(t *testing.T, app *Server, token, name, prompt string) string {
	t.Helper()
	recorder := roleRequest(app, http.MethodPost, "/api/roles", fmt.Sprintf(`{"name":%q,"prompt":%q}`, name, prompt), token, "http://example.com")
	if recorder.Code != http.StatusCreated {
		t.Fatalf("create role %q status = %d: %s", name, recorder.Code, recorder.Body.String())
	}
	var body struct {
		Role struct {
			ID string `json:"id"`
		} `json:"role"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil || body.Role.ID == "" {
		t.Fatalf("decode created role: %v %s", err, recorder.Body.String())
	}
	return body.Role.ID
}

func TestRoleAPIRequiresLoginAndSameOrigin(t *testing.T) {
	app, _, token, _ := roleTestApp(t)
	if recorder := roleRequest(app, http.MethodGet, "/api/roles", "", "", ""); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous list status = %d: %s", recorder.Code, recorder.Body.String())
	}
	if recorder := roleRequest(app, http.MethodPost, "/api/roles", `{"name":"角色","prompt":"正文"}`, "", "http://example.com"); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous create status = %d: %s", recorder.Code, recorder.Body.String())
	}
	recorder := roleRequest(app, http.MethodPost, "/api/roles", `{"name":"角色","prompt":"正文"}`, token, "https://evil.example")
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("cross-site create status = %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestRoleAPIValidatesAndLimits(t *testing.T) {
	app, _, token, _ := roleTestApp(t)
	for _, body := range []string{
		`{"name":"","prompt":"正文"}`,
		`{"name":"角色","prompt":""}`,
		`{"name":"角色","prompt":"` + strings.Repeat("长", store.PresetUserMaxRunes+1) + `"}`,
	} {
		if recorder := roleRequest(app, http.MethodPost, "/api/roles", body, token, "http://example.com"); recorder.Code != http.StatusBadRequest {
			t.Fatalf("invalid role body status = %d: %s", recorder.Code, recorder.Body.String())
		}
	}
	for i := 0; i < store.PresetUserLimit; i++ {
		_ = createRole(t, app, token, fmt.Sprintf("角色%d", i), "角色正文")
	}
	recorder := roleRequest(app, http.MethodPost, "/api/roles", `{"name":"第十一条","prompt":"角色正文"}`, token, "http://example.com")
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), "角色数量已达上限") {
		t.Fatalf("over-limit status = %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestRoleAPIIsOwnerOnly(t *testing.T) {
	app, db, token, otherToken := roleTestApp(t)
	id := createRole(t, app, token, "私人角色", "只有我可以使用")

	recorder := roleRequest(app, http.MethodGet, "/api/roles", "", otherToken, "")
	if recorder.Code != http.StatusOK || strings.Contains(recorder.Body.String(), id) || strings.Contains(recorder.Body.String(), "只有我可以使用") {
		t.Fatalf("other account saw private role: %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = roleRequest(app, http.MethodPut, "/api/roles/"+id, `{"name":"改名","prompt":"改正文"}`, otherToken, "http://example.com")
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("cross-account update status = %d: %s", recorder.Code, recorder.Body.String())
	}
	recorder = roleRequest(app, http.MethodDelete, "/api/roles/"+id, "", otherToken, "http://example.com")
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("cross-account delete status = %d: %s", recorder.Code, recorder.Body.String())
	}

	// The chat proxy follows the same owner rule and returns the exact message
	// the portal uses to clear a stale selection.
	proxySetting(t, db, "AI_API_KEY", "test-key")
	proxySetting(t, db, "AI_API_BASE_URL", "http://example.invalid")
	app.Settings.Refresh(context.Background(), true)
	body := `{"messages":[{"role":"user","content":"你好"}],"presetId":"` + id + `"}`
	// A valid role would pass validation and reach the unreachable upstream;
	// a foreign role must still fail with the stale-selection message.
	foreign := presetChatRequest(app, body, otherToken)
	if foreign.Code != http.StatusBadRequest || !strings.Contains(foreign.Body.String(), "所选预设不可用，已改用默认角色。") {
		t.Fatalf("foreign chat role status = %d: %s", foreign.Code, foreign.Body.String())
	}
	if anonymous := presetChatRequest(app, body, ""); anonymous.Code != http.StatusBadRequest {
		t.Fatalf("anonymous chat role status = %d: %s", anonymous.Code, anonymous.Body.String())
	}
}

func TestRoleAPIThrottlesWrites(t *testing.T) {
	app, db, token, _ := roleTestApp(t)
	ctx := context.Background()
	now := time.Now().UnixMilli()
	key := hashKey("role:u1") + ":" + fmtInt(now/(roleWriteWindow.Milliseconds()))
	if _, err := db.Reserve(ctx, key, roleWriteLimit, now+2*roleWriteWindow.Milliseconds()); err != nil {
		t.Fatalf("seed limiter: %v", err)
	}
	for i := 0; i < roleWriteLimit-1; i++ {
		if _, err := db.Reserve(ctx, key, roleWriteLimit, now+2*roleWriteWindow.Milliseconds()); err != nil {
			t.Fatalf("fill limiter: %v", err)
		}
	}
	recorder := roleRequest(app, http.MethodPost, "/api/roles", `{"name":"角色","prompt":"正文"}`, token, "http://example.com")
	if recorder.Code != http.StatusTooManyRequests {
		t.Fatalf("throttled create status = %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestRoleRoundTripKeepsPromptOutOfPublicList(t *testing.T) {
	app, _, token, _ := roleTestApp(t)
	id := createRole(t, app, token, "写作搭档", "用户自己写的角色正文")
	recorder := roleRequest(app, http.MethodGet, "/api/roles", "", token, "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("list status = %d: %s", recorder.Code, recorder.Body.String())
	}
	state := decodeObject(t, recorder)
	if state["limit"] != float64(store.PresetUserLimit) || state["maxLength"] != float64(store.PresetUserMaxRunes) {
		t.Fatalf("missing limits in role list: %#v", state)
	}
	roles := state["roles"].([]any)
	if len(roles) != 1 || roles[0].(map[string]any)["prompt"] != "用户自己写的角色正文" {
		t.Fatalf("owner role list: %#v", roles)
	}
	recorder = roleRequest(app, http.MethodPut, "/api/roles/"+id, `{"name":"写作搭档","prompt":"改过的角色正文"}`, token, "http://example.com")
	if recorder.Code != http.StatusOK {
		t.Fatalf("update status = %d: %s", recorder.Code, recorder.Body.String())
	}
	recorder = roleRequest(app, http.MethodGet, "/api/roles", "", token, "")
	if !strings.Contains(recorder.Body.String(), "改过的角色正文") {
		t.Fatalf("update not persisted: %s", recorder.Body.String())
	}
	public := roleRequest(app, http.MethodGet, "/api/prompt-presets?scope=chat", "", "", "")
	if strings.Contains(public.Body.String(), "用户自己写的角色正文") || strings.Contains(public.Body.String(), "改过的角色正文") {
		t.Fatalf("public preset list leaked a private role: %s", public.Body.String())
	}
	recorder = roleRequest(app, http.MethodDelete, "/api/roles/"+id, "", token, "http://example.com")
	if recorder.Code != http.StatusOK {
		t.Fatalf("delete status = %d: %s", recorder.Code, recorder.Body.String())
	}
	recorder = roleRequest(app, http.MethodGet, "/api/roles", "", token, "")
	if roles := decodeObject(t, recorder)["roles"].([]any); len(roles) != 0 {
		t.Fatalf("deleted role still listed: %#v", roles)
	}
}

func TestUserRoleResolutionDoesNotRedact(t *testing.T) {
	ctx := context.Background()
	app, db, token, _ := roleTestApp(t)
	const body = "用户定义的角色：请原样引用这段话。"
	item, err := db.CreateUserPreset(ctx, "u1", store.PromptPreset{NameZh: "自定义", Prompt: body})
	if err != nil {
		t.Fatalf("create role: %v", err)
	}
	proxySetting(t, db, "AI_API_KEY", "test-key")
	proxySetting(t, db, "AI_API_BASE_URL", "http://example.invalid")
	app.Settings.Refresh(context.Background(), true)
	requestBody := fmt.Sprintf(`{"messages":[{"role":"user","content":"你好"}],"presetId":%q}`, item.PublicID)
	recorder := presetChatRequest(app, requestBody, token)
	// The upstream is unreachable, but a 502 proves the preset passed validation
	// and reached the proxy; an invalid/foreign role would be a 400 instead.
	if recorder.Code != http.StatusBadGateway && recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("valid role status = %d: %s", recorder.Code, recorder.Body.String())
	}
	for _, value := range app.AI.PrivateValues(nil) {
		if value == body {
			t.Fatal("user role text entered the redaction set")
		}
	}
}
