package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"olai/internal/auth"
	"olai/internal/store"
)

func presetChatRequest(app *Server, body, token string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, "/api/chat/completions", strings.NewReader(body))
	request.Host = "example.com"
	request.RemoteAddr = "198.51.100.7:1234"
	request.Header.Set("Origin", "http://example.com")
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.AddCookie(&http.Cookie{Name: "olai_session", Value: token})
	}
	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, request)
	return recorder
}

func TestPresetParsingRejectsInvalidIDsBeforeQuota(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	proxySetting(t, db, "AI_API_KEY", "test-key")
	proxySetting(t, db, "AI_API_BASE_URL", "http://example.invalid")
	for _, id := range []string{"not-a-preset", "prs_1234", "prs_aaaaaaaaaaaaaaaaaaaaaaaa"} {
		body := `{"messages":[{"role":"user","content":"你好"}],"presetId":"` + id + `"}`
		recorder := presetChatRequest(app, body, "")
		if recorder.Code != http.StatusBadRequest {
			t.Fatalf("preset %s status = %d: %s", id, recorder.Code, recorder.Body.String())
		}
		if !strings.Contains(recorder.Body.String(), "所选预设不可用，已改用默认角色。") {
			t.Fatalf("invalid preset message must be pure Chinese: %s", recorder.Body.String())
		}
	}
}

func TestPresetParsingRejectsPresetOnInternalActions(t *testing.T) {
	app, db, _ := memoryTestApp(t)
	proxySetting(t, db, "AI_API_KEY", "test-key")
	proxySetting(t, db, "AI_API_BASE_URL", "http://example.invalid")
	body := `{"action":"compose-song","inspiration":"夏天","presetId":"prs_aaaaaaaaaaaaaaaaaaaaaaaa"}`
	if recorder := presetChatRequest(app, body, ""); recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestPublicPresetListDoesNotExposePrompt(t *testing.T) {
	app, _, _ := memoryTestApp(t)
	request := httptest.NewRequest(http.MethodGet, "/api/prompt-presets?scope=chat", nil)
	request.Host = "example.com"
	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
	if strings.Contains(recorder.Body.String(), "prompt") || strings.Contains(recorder.Body.String(), "小o，Olai") {
		t.Fatalf("public preset list leaked prompt text: %s", recorder.Body.String())
	}
	if !strings.Contains(recorder.Body.String(), "prs_") {
		t.Fatalf("public preset list missed opaque ids: %s", recorder.Body.String())
	}
}

func TestRecordValidationAcceptsOnlyValidPresetID(t *testing.T) {
	valid := map[string]any{
		"id": "c1", "createdAt": float64(1), "updatedAt": float64(1), "title": "会话",
		"messages": []any{}, "presetId": "prs_aaaaaaaaaaaaaaaaaaaaaaaa",
	}
	if message := recordError(valid, "conversations"); message != "" {
		t.Fatalf("valid preset id rejected: %s", message)
	}
	invalid := map[string]any{
		"id": "c1", "createdAt": float64(1), "updatedAt": float64(1), "title": "会话",
		"messages": []any{}, "presetId": "你是分镜导演，请详细分解以下镜头。",
	}
	if message := recordError(invalid, "conversations"); message == "" {
		t.Fatal("arbitrary text accepted as presetId")
	}
}

func TestAdminPresetTestValidatesInputBeforeCallingUpstream(t *testing.T) {
	ctx := context.Background()
	app, db := adminTestServer(t)
	adminHash, err := auth.PasswordHash("admin-password", "")
	if err != nil {
		t.Fatalf("hash admin password: %v", err)
	}
	if _, err := db.CreateAdminAccount(ctx, "admin1", "admin@example.com", adminHash, nil); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	server := httptest.NewServer(app.Handler())
	defer server.Close()
	response := adminPost(t, server.URL+"/api/admin/auth/login", map[string]any{
		"email": "admin@example.com", "password": "admin-password",
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("admin login = %d, want 200", response.StatusCode)
	}
	adminCookie := sessionCookie(t, response, auth.AdminSessionCookie)
	response.Body.Close()

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/admin/prompt-presets/test", strings.NewReader(`{"prompt":"你是助手。","message":"你好"}`))
	request.Host = "example.com"
	request.Header.Set("Origin", "http://example.com")
	request.Header.Set("Content-Type", "application/json")
	request.AddCookie(adminCookie)
	app.Handler().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503: %s", recorder.Code, recorder.Body.String())
	}
	var body struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body.Error.Message != "创作服务尚未就绪，请联系服务提供方。" {
		t.Fatalf("unexpected message: %q", body.Error.Message)
	}
}


func TestAdminPresetRestoreRouteIsRegistered(t *testing.T) {
	ctx := context.Background()
	app, db := adminTestServer(t)
	items, err := db.AdminPresets(ctx, store.PresetScopeChat)
	if err != nil || len(items) == 0 {
		t.Fatalf("read seed presets: %v", err)
	}
	target := items[0]
	adminHash, err := auth.PasswordHash("admin-password", "")
	if err != nil {
		t.Fatalf("hash admin password: %v", err)
	}
	if _, err := db.CreateAdminAccount(ctx, "admin1", "admin@example.com", adminHash, nil); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	server := httptest.NewServer(app.Handler())
	defer server.Close()
	response := adminPost(t, server.URL+"/api/admin/auth/login", map[string]any{
		"email": "admin@example.com", "password": "admin-password",
	})
	if response.StatusCode != http.StatusOK {
		t.Fatalf("admin login = %d, want 200", response.StatusCode)
	}
	adminCookie := sessionCookie(t, response, auth.AdminSessionCookie)
	response.Body.Close()

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(
		http.MethodPost,
		"/api/admin/prompt-presets/"+target.PublicID,
		strings.NewReader(`{"action":"restore"}`),
	)
	request.Host = "example.com"
	request.Header.Set("Origin", "http://example.com")
	request.Header.Set("Content-Type", "application/json")
	request.AddCookie(adminCookie)
	app.Handler().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("restore status = %d: %s", recorder.Code, recorder.Body.String())
	}
	restored, err := db.PresetByPublicID(ctx, target.PublicID)
	if err != nil {
		t.Fatalf("read restored preset: %v", err)
	}
	if restored.Version != target.Version+1 {
		t.Fatalf("version = %d, want %d", restored.Version, target.Version+1)
	}
}

func TestOfficialPresetIsRedactedButUserRoleIsNot(t *testing.T) {
	ctx := context.Background()
	app, db, _ := memoryTestApp(t)
	items, err := db.AdminPresets(ctx, store.PresetScopeChat)
	if err != nil || len(items) == 0 {
		t.Fatalf("read seeds: %v", err)
	}
	official := items[0]
	if official.Prompt == "" {
		t.Fatal("seed official preset must have body text")
	}
	values := app.AI.PrivateValues([]string{official.Prompt})
	found := false
	for _, value := range values {
		if value == official.Prompt {
			found = true
		}
	}
	if !found {
		t.Fatal("selected official preset must be added to the redaction set")
	}
	roleText := "用户自己写的角色正文，应该可以原样引用。"
	values = app.AI.PrivateValues(nil)
	for _, value := range values {
		if value == roleText {
			t.Fatal("user role text must never enter the redaction set")
		}
	}
}
