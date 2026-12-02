package ai

import (
	"strings"
	"testing"

	"olai/internal/models"
	"olai/internal/pricing"
	"olai/internal/settings"
)

func videoManager(t *testing.T, env map[string]string) *Manager {
	t.Helper()
	for key, value := range env {
		t.Setenv(key, value)
	}
	return &Manager{Settings: &settings.Manager{}}
}

func buildVideo(t *testing.T, manager *Manager, input map[string]any, choice *models.Choice) *GenerationRequest {
	t.Helper()
	request, err := manager.Build("generate/video", input, choice, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{})
	if err != nil {
		t.Fatalf("build video: %v", err)
	}
	return request
}

func TestVideoModeFollowsTheWeb2APISplit(t *testing.T) {
	manager := videoManager(t, nil)
	chat := []string{"gemini-omni-1.1-flash", "gemini-omni-flash-preview"}
	for _, model := range chat {
		if got := manager.VideoMode(model); got != "chat" {
			t.Fatalf("VideoMode(%q) = %q, want chat", model, got)
		}
	}
	// Flow's omni models share the name but not the protocol: they are long
	// tasks, and so is every Veo model. The old "veo-" prefix check mis-routed
	// a model that merely started with those letters.
	tasks := []string{"omni-1.1-flash", "omni-1.2-flash", "veo-3.1-lite", "veo-3.1-fast-generate-preview", "veo-gemini-omni-1.1-flash"}
	for _, model := range tasks {
		if got := manager.VideoMode(model); got != "task" {
			t.Fatalf("VideoMode(%q) = %q, want task", model, got)
		}
	}
	async := videoManager(t, map[string]string{"AI_VIDEO_OMNI_ASYNC": "true"})
	if got := async.VideoMode("gemini-omni-1.1-flash"); got != "task" {
		t.Fatalf("async VideoMode = %q, want task", got)
	}
}

func TestBuildVideoUsesTheVideosEndpoint(t *testing.T) {
	manager := videoManager(t, map[string]string{"AI_VIDEO_MODEL": "omni-1.1-flash"})
	request := buildVideo(t, manager, map[string]any{
		"prompt": "a red apple on a table",
		"options": map[string]any{
			"seconds": float64(6), "aspect_ratio": "9:16", "resolution": "1080p", "reasoning_effort": "high",
		},
	}, nil)
	if request.Path != "videos" {
		t.Fatalf("path = %q, want videos", request.Path)
	}
	payload := request.Payload
	if payload["model"] != "omni-1.1-flash" {
		t.Fatalf("model = %v, want omni-1.1-flash", payload["model"])
	}
	// The gateway reads a tier name here. A pixel size is not a documented
	// value, so it is dropped and the clip comes back at the model default.
	if payload["size"] != "1080p" {
		t.Fatalf("size = %v, want 1080p", payload["size"])
	}
	if payload["aspect_ratio"] != "9:16" {
		t.Fatalf("aspect_ratio = %v, want 9:16", payload["aspect_ratio"])
	}
	if payload["seconds"] != 6 {
		t.Fatalf("seconds = %v, want 6", payload["seconds"])
	}
	promptText, _ := payload["prompt"].(string)
	if !strings.Contains(promptText, "a red apple on a table") || strings.Contains(promptText, "Extend this video") {
		t.Fatalf("prompt = %q", promptText)
	}
	if _, ok := payload["resolution"]; ok {
		t.Fatal("resolution is the chat-route field and must not be sent to /v1/videos")
	}
}

func TestBuildVideoKeepsGeminiOmniOnChat(t *testing.T) {
	manager := videoManager(t, map[string]string{"AI_VIDEO_MODEL": "gemini-omni-1.1-flash"})
	request := buildVideo(t, manager, map[string]any{
		"prompt":  "a red circle moving once",
		"options": map[string]any{"resolution": "4k"},
	}, nil)
	if request.Path != "chat/completions" {
		t.Fatalf("path = %q, want chat/completions", request.Path)
	}
	if request.Payload["resolution"] != "4k" {
		t.Fatalf("resolution = %v, want 4k", request.Payload["resolution"])
	}
}

func TestBuildVideoReferenceFrameUsesImageURLs(t *testing.T) {
	manager := videoManager(t, map[string]string{"AI_VIDEO_MODEL": "veo-3.1-lite-i2v"})
	frame := "data:image/png;base64,aGVsbG8="
	request := buildVideo(t, manager, map[string]any{
		"prompt": "push in", "inputReference": frame,
	}, nil)
	urls, _ := request.Payload["image_urls"].([]string)
	if len(urls) != 1 || urls[0] != frame {
		t.Fatalf("image_urls = %#v, want the reference frame", request.Payload["image_urls"])
	}
	if _, ok := request.Payload["input_reference"]; ok {
		t.Fatal("input_reference is not a /v1/videos field")
	}

	if _, err := manager.Build("generate/video", map[string]any{
		"prompt": "push in", "inputReference": "aGVsbG8=",
	}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{}); err == nil {
		t.Fatal("a bare base64 blob was accepted as a reference frame")
	}
}

func TestBuildVideoRaisesVeoFastFourKToEightSeconds(t *testing.T) {
	manager := videoManager(t, nil)
	choice := &models.Choice{Kind: models.KindVideo, UpstreamID: "veo-3.1-fast-generate-preview"}
	request := buildVideo(t, manager, map[string]any{
		"prompt":  "a red circle",
		"options": map[string]any{"seconds": float64(4), "resolution": "4k"},
	}, choice)
	if request.Payload["seconds"] != 8 {
		t.Fatalf("seconds = %v, want 8", request.Payload["seconds"])
	}
	// Flow models have no such constraint, so a requested 4 seconds stands.
	flow := buildVideo(t, videoManager(t, map[string]string{"AI_VIDEO_MODEL": "omni-1.1-flash"}), map[string]any{
		"prompt":  "a red circle",
		"options": map[string]any{"seconds": float64(4), "resolution": "4k"},
	}, nil)
	if flow.Payload["seconds"] != 4 {
		t.Fatalf("flow seconds = %v, want 4", flow.Payload["seconds"])
	}
}
