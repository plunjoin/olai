package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"olai/internal/models"
	"olai/internal/store"
)

func TestStatusExposesVideoModePerModel(t *testing.T) {
	app, db := adminTestServer(t)
	ctx := context.Background()
	now := time.Now().UnixMilli()
	for _, row := range []struct {
		upstream string
		alias    string
	}{
		{"gemini-omni-1.1-flash", "Omni"},
		{"omni-1.2-flash", "Flow Omni"},
	} {
		if err := db.UpsertModel(ctx, store.ModelRow{
			PublicID:   models.PublicIDFor(row.upstream),
			UpstreamID: row.upstream,
			Alias:      row.alias,
			Kind:       "video",
			Enabled:    true,
			Prices:     "{}",
			CreatedAt:  now,
			UpdatedAt:  now,
		}); err != nil {
			t.Fatalf("upsert model: %v", err)
		}
	}
	if _, err := app.Settings.Save(ctx, map[string]any{
		"AI_VIDEO_MODEL": "gemini-omni-1.1-flash",
	}, nil, "test"); err != nil {
		t.Fatalf("save video model: %v", err)
	}

	recorder := httptest.NewRecorder()
	app.Handler().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/status", nil))
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d", recorder.Code)
	}
	var body struct {
		VideoMode         string            `json:"videoMode"`
		VideoModeForModel map[string]string `json:"videoModeForModel"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode status: %v", err)
	}
	if body.VideoMode != "chat" {
		t.Fatalf("default video mode = %q, want chat", body.VideoMode)
	}
	chatID := models.PublicIDFor("gemini-omni-1.1-flash")
	taskID := models.PublicIDFor("omni-1.2-flash")
	if body.VideoModeForModel[chatID] != "chat" || body.VideoModeForModel[taskID] != "task" {
		t.Fatalf("video modes by model = %#v", body.VideoModeForModel)
	}
}
