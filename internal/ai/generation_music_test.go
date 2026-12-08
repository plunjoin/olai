package ai

import (
	"strings"
	"testing"

	"olai/internal/models"
	"olai/internal/pricing"
	"olai/internal/settings"
)

func musicManager(t *testing.T, env map[string]string) *Manager {
	t.Helper()
	for key, value := range env {
		t.Setenv(key, value)
	}
	return &Manager{Settings: &settings.Manager{}}
}

func buildMusic(t *testing.T, manager *Manager, input map[string]any, choice *models.Choice) *GenerationRequest {
	t.Helper()
	request, err := manager.Build("generate/music", input, choice, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{})
	if err != nil {
		t.Fatalf("build music: %v", err)
	}
	return request
}

func vocalSong() map[string]any {
	return map[string]any{
		"title": "Rain", "style": "warm lofi piano", "instrumental": false,
		"sections": []any{
			map[string]any{"type": "verse", "direction": "soft drums enter", "lyrics": "rain on the window"},
			map[string]any{"type": "chorus", "direction": "lift the vocal", "lyrics": "stay a little longer"},
		},
	}
}

func TestBuildMusicUsesTheFlowEndpoint(t *testing.T) {
	request := buildMusic(t, musicManager(t, nil), map[string]any{
		"prompt": "ignored when a song is present", "song": vocalSong(),
	}, nil)
	if request.Path != "music/generations" || request.Kind != "music" {
		t.Fatalf("route = %s/%s, want music/generations", request.Kind, request.Path)
	}
	payload := request.Payload
	if payload["model"] != "flowmusic-lyria-3.5" {
		t.Fatalf("model = %v, want flowmusic-lyria-3.5", payload["model"])
	}
	if payload["prompt"] != "warm lofi piano" {
		t.Fatalf("prompt = %v, want the song style", payload["prompt"])
	}
	if payload["title"] != "Rain" || payload["instrumental"] != false || payload["duration"] != 60 {
		t.Fatalf("payload fields = %#v", payload)
	}
	lyrics, _ := payload["lyrics"].(string)
	if !strings.Contains(lyrics, "[verse]\nrain on the window") || !strings.Contains(lyrics, "[chorus]\nstay a little longer") {
		t.Fatalf("lyrics = %q", lyrics)
	}
	if strings.Contains(lyrics, "soft drums enter") {
		t.Fatalf("arrangement notes leaked into lyrics: %q", lyrics)
	}
	for _, dropped := range []string{"voice", "speed", "response_format", "input", "messages"} {
		if _, exists := payload[dropped]; exists {
			t.Fatalf("payload still carries %s", dropped)
		}
	}
	// One minute at the default two points per minute.
	if request.Points != 2 {
		t.Fatalf("points = %d, want 2", request.Points)
	}
}

func TestBuildMusicInstrumentalDropsLyrics(t *testing.T) {
	song := vocalSong()
	song["instrumental"] = true
	request := buildMusic(t, musicManager(t, nil), map[string]any{"prompt": "unused", "song": song}, nil)
	if request.Payload["instrumental"] != true {
		t.Fatalf("instrumental = %v, want true", request.Payload["instrumental"])
	}
	if _, exists := request.Payload["lyrics"]; exists {
		t.Fatalf("instrumental song sent lyrics: %v", request.Payload["lyrics"])
	}
}

func TestBuildMusicPlainPromptStaysInstrumentalByOmission(t *testing.T) {
	request := buildMusic(t, musicManager(t, nil), map[string]any{"prompt": "short lofi piano loop"}, nil)
	if request.Payload["prompt"] != "short lofi piano loop" {
		t.Fatalf("prompt = %v", request.Payload["prompt"])
	}
	if _, exists := request.Payload["instrumental"]; exists {
		t.Fatalf("plain prompt should leave instrumental to the gateway, got %v", request.Payload["instrumental"])
	}
	if _, exists := request.Payload["lyrics"]; exists {
		t.Fatalf("plain prompt sent lyrics: %v", request.Payload["lyrics"])
	}
}

func TestBuildMusicHonorsDurationAndCatalogModel(t *testing.T) {
	manager := musicManager(t, map[string]string{"AI_MUSIC_MODEL": "flowmusic-lyria-3-pro"})
	choice := &models.Choice{Kind: models.KindMusic, UpstreamID: "flowmusic-lyria-4"}
	request := buildMusic(t, manager, map[string]any{"prompt": "a brass fanfare", "duration": float64(90)}, choice)
	if request.Payload["model"] != "flowmusic-lyria-4" {
		t.Fatalf("model = %v, want the catalog upstream id", request.Payload["model"])
	}
	if request.Payload["duration"] != 90 {
		t.Fatalf("duration = %v, want 90", request.Payload["duration"])
	}
	if request.Points != 4 {
		t.Fatalf("points = %d, want 4 for two billed minutes", request.Points)
	}
}

func TestBuildMusicConfiguredModelIsTheFallback(t *testing.T) {
	manager := musicManager(t, map[string]string{"AI_MUSIC_MODEL": "flowmusic-lyria-3-pro"})
	request := buildMusic(t, manager, map[string]any{"prompt": "a brass fanfare"}, nil)
	if request.Payload["model"] != "flowmusic-lyria-3-pro" {
		t.Fatalf("model = %v, want the configured model", request.Payload["model"])
	}
}

func TestBuildMusicRejectsAnEmptyPrompt(t *testing.T) {
	_, err := musicManager(t, nil).Build("generate/music", map[string]any{}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{})
	if err == nil {
		t.Fatal("empty prompt was accepted")
	}
}

func TestMediaOutputsKeepsBothFlowClips(t *testing.T) {
	value := map[string]any{"data": []any{
		map[string]any{
			"url": "https://storage.example.com/clips/a.m4a", "mime_type": "audio/mp4",
			"audio_url": "https://storage.example.com/clips/a.m4a",
			"wav_url":   "https://storage.example.com/clips/a.wav", "image_url": "https://storage.example.com/assets/a.jpg",
		},
		map[string]any{"audio_url": "https://storage.example.com/clips/b.m4a"},
	}}
	got := MediaOutputs(value, "music")
	if len(got) != 2 {
		t.Fatalf("outputs = %d, want both versions", len(got))
	}
	if got[0].URL != "https://storage.example.com/clips/a.m4a" || got[0].Mime != "audio/mp4" {
		t.Fatalf("clip A = %+v", got[0])
	}
	if got[0].CoverURL != "https://storage.example.com/assets/a.jpg" || got[0].CoverMime != "image/jpeg" {
		t.Fatalf("clip A cover = %+v, want the Flow companion image_url", got[0])
	}
	if got[1].URL != "https://storage.example.com/clips/b.m4a" || got[1].Mime != "audio/mp4" {
		t.Fatalf("clip B = %+v, want the m4a url with a mime recovered from the extension", got[1])
	}
	if got[1].CoverURL != "" {
		t.Fatalf("clip B cover = %q, want empty when image_url is absent", got[1].CoverURL)
	}
}

func TestMediaOutputsMusicMarkdownCover(t *testing.T) {
	value := map[string]any{"choices": []any{map[string]any{
		"message": map[string]any{
			"content": "![cover](https://storage.example.com/assets/cover.png)\n![audio](https://storage.example.com/clips/song.m4a)",
		},
	}}}
	got := MediaOutputs(value, "music")
	if len(got) != 1 {
		t.Fatalf("outputs = %d, want one audio clip", len(got))
	}
	if got[0].URL != "https://storage.example.com/clips/song.m4a" {
		t.Fatalf("audio = %+v", got[0])
	}
	if got[0].CoverURL != "https://storage.example.com/assets/cover.png" || got[0].CoverMime != "image/png" {
		t.Fatalf("cover = %+v, want markdown image before audio", got[0])
	}
}

func TestPublicJSONKeepsMusicCoverURL(t *testing.T) {
	value := map[string]any{"data": []any{
		map[string]any{
			"url": "https://storage.example.com/clips/a.m4a", "mime_type": "audio/mp4",
			"image_url": "https://storage.example.com/assets/a.jpg",
		},
	}}
	got, err := PublicJSON(value, "music", nil, "")
	if err != nil {
		t.Fatalf("PublicJSON: %v", err)
	}
	rows, _ := got["data"].([]any)
	if len(rows) != 1 {
		t.Fatalf("data = %#v", got["data"])
	}
	row, _ := rows[0].(map[string]any)
	if row["url"] != "https://storage.example.com/clips/a.m4a" {
		t.Fatalf("url = %#v", row["url"])
	}
	if row["image_url"] != "https://storage.example.com/assets/a.jpg" {
		t.Fatalf("image_url = %#v, want companion cover preserved", row["image_url"])
	}
}
