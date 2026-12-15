package server

import (
	"encoding/json"
	"testing"
	"time"
)

func TestCanvasQuota(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "false")
	t.Setenv("USER_DAILY_GENERATION_LIMIT", "3")
	t.Setenv("GUEST_DAILY_GENERATION_LIMIT", "1")
	app, user, token := profileTestServer(t)
	quota := func(session, owner string, want int) int {
		t.Helper()
		r := authed("GET", "/api/canvas/quota", session, "")
		r.Header.Set("X-Olai-User", owner)
		body := canvasResponse(t, app, r, want)
		var response struct{ Remaining int }
		if err := json.Unmarshal([]byte(body), &response); err != nil {
			t.Fatal(err)
		}
		return response.Remaining
	}
	quota(token, user.ID, 404)
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	quota(token, "guest", 409)
	if quota(token, user.ID, 200) != 3 || quota("", "guest", 200) != 1 {
		t.Fatal("unexpected initial image allowance")
	}
	day := app.dayStart(time.Now())
	ok, err := app.DB.Reserve(t.Context(), generationReserveKey("user:"+user.ID, "image", day), 3, day+48*3_600_000)
	if err != nil || !ok || quota(token, user.ID, 200) != 2 || quota(token, user.ID, 200) != 2 {
		t.Fatalf("quota must read the proxy counter without consuming it: %v", err)
	}
}
