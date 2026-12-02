package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"olai/internal/auth"
)

// TestAdminUserDetailEmptyListsAreArrays covers the payload shape the admin
// detail view relies on: it calls .length on oauth/ledger/invites, so a nil
// slice from the store must never be encoded as JSON null.
func TestAdminUserDetailEmptyListsAreArrays(t *testing.T) {
	ctx := context.Background()
	app, db := adminTestServer(t)
	_ = app
	const userID = "detail-user"
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id, email, password_hash, created_at, updated_at)
		VALUES (?, ?, 'hash', 0, 0)`, userID, userID+"@example.com"); err != nil {
		t.Fatalf("insert user: %v", err)
	}
	admin, err := db.CreateAdminAccount(ctx, "admin", "admin@example.com", "hash", nil)
	if err != nil {
		t.Fatalf("create admin: %v", err)
	}
	const token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	if err := db.CreateAdminSession(ctx, auth.Hash(token), admin.ID, time.Now().Add(time.Hour).UnixMilli()); err != nil {
		t.Fatalf("create admin session: %v", err)
	}

	server := httptest.NewServer(app.Handler())
	defer server.Close()
	request, _ := http.NewRequest(http.MethodGet, server.URL+"/api/admin/users/"+userID, nil)
	request.AddCookie(&http.Cookie{Name: auth.HostAdminSessionCookie, Value: token})
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("get user detail: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("user detail status = %d, want 200", response.StatusCode)
	}
	var detail struct {
		OAuth   []json.RawMessage `json:"oauth"`
		Ledger  []json.RawMessage `json:"ledger"`
		Invites []json.RawMessage `json:"invites"`
	}
	if err := json.NewDecoder(response.Body).Decode(&detail); err != nil {
		t.Fatalf("decode user detail: %v", err)
	}
	if detail.OAuth == nil || detail.Ledger == nil || detail.Invites == nil {
		t.Fatalf("empty lists must decode as []: oauth=%v ledger=%v invites=%v", detail.OAuth, detail.Ledger, detail.Invites)
	}
	if len(detail.OAuth) != 0 || len(detail.Ledger) != 0 || len(detail.Invites) != 0 {
		t.Fatalf("empty lists must be empty: oauth=%d ledger=%d invites=%d", len(detail.OAuth), len(detail.Ledger), len(detail.Invites))
	}
}
