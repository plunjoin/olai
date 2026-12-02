package ai

import (
	"os"
	"testing"

	"olai/internal/pricing"
	"olai/internal/settings"
)

func imageRequest(t *testing.T, input map[string]any) *GenerationRequest {
	t.Helper()
	manager := &Manager{Settings: &settings.Manager{}}
	price := &pricing.Manager{Settings: &settings.Manager{}}
	request, err := manager.Build("generate/image", input, nil, price, ChatContext{})
	if err != nil {
		t.Fatalf("build image: %v", err)
	}
	return request
}

func imageRequestWithMode(t *testing.T, mode string, input map[string]any) *GenerationRequest {
	t.Helper()
	manager := &Manager{Settings: &settings.Manager{}}
	t.Setenv("AI_IMAGE_API_MODE", mode)
	t.Cleanup(func() { _ = os.Unsetenv("AI_IMAGE_API_MODE") })
	price := &pricing.Manager{Settings: &settings.Manager{}}
	request, err := manager.Build("generate/image", input, nil, price, ChatContext{})
	if err != nil {
		t.Fatalf("build image: %v", err)
	}
	return request
}

func TestBuildImageDefaultsToOneAndScalesCost(t *testing.T) {
	base := imageRequest(t, map[string]any{"prompt": "a quiet cat"})
	if base.Points == 0 {
		t.Fatal("a single image should still cost points")
	}
	// Omitting the count must keep the historical single-image behaviour.
	if got := base.Payload["n"]; got != nil && got != 1 {
		t.Fatalf("default payload n = %v, want 1 or unset", got)
	}

	four := imageRequest(t, map[string]any{"prompt": "a quiet cat", "n": float64(4)})
	if four.Points != base.Points*4 {
		t.Fatalf("four images cost %d, want %d", four.Points, base.Points*4)
	}
	// The images/generations payload carries n; the chat path also includes it.
	upstream := four.Payload
	if four.Path != "images/generations" && four.Fallback != nil {
		upstream = four.Fallback.Payload
	}
	if upstream["n"] != 4 {
		t.Fatalf("upstream n = %v, want 4", upstream["n"])
	}
}

func TestBuildImageCarriesCountAcrossModes(t *testing.T) {
	for _, mode := range []string{"interactions", "upstream"} {
		request := imageRequestWithMode(t, mode, map[string]any{"prompt": "a quiet cat", "n": float64(3)})
		expectedPath := mode
		if mode == "upstream" {
			expectedPath = "images/generations"
		}
		if request.Path != expectedPath {
			t.Fatalf("mode %s request path = %q, want %q", mode, request.Path, expectedPath)
		}
		if request.ExpectedImages != 3 {
			t.Fatalf("mode %s expected images = %d, want 3", mode, request.ExpectedImages)
		}
	}
	native := imageRequestWithMode(t, "native", map[string]any{"prompt": "a quiet cat", "n": float64(3)})
	if native.Path != "chat/completions" {
		t.Fatalf("native request path = %q, want chat/completions", native.Path)
	}
	if native.ExpectedImages != 3 {
		t.Fatalf("native expected images = %d, want 3", native.ExpectedImages)
	}
	if got := native.Payload["n"]; got != 3 {
		t.Fatalf("native payload n = %v, want 3", got)
	}
	auto := imageRequestWithMode(t, "auto", map[string]any{"prompt": "a quiet cat", "n": float64(3)})
	if auto.Fallback == nil || auto.Fallback.Path != "images/generations" {
		t.Fatalf("auto fallback = %#v, want images/generations", auto.Fallback)
	}
	if got := auto.Fallback.Payload["n"]; got != 3 {
		t.Fatalf("auto fallback payload n = %v, want 3", got)
	}
}

func TestBuildImageRejectsCountOutsideRange(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	price := &pricing.Manager{Settings: &settings.Manager{}}
	for _, count := range []float64{0, 5, -1} {
		if _, err := manager.Build("generate/image", map[string]any{"prompt": "a quiet cat", "n": count}, nil, price, ChatContext{}); err == nil {
			t.Fatalf("count %v was accepted", count)
		}
	}
}

func TestBuildImageCoverStaysSingle(t *testing.T) {
	request := imageRequest(t, map[string]any{
		"action": "cover",
		"n":      float64(4),
		"song":   map[string]any{"title": "夏天"},
	})
	if request.Points == 0 {
		t.Fatal("a cover should still cost points")
	}
	single := imageRequest(t, map[string]any{"action": "cover", "song": map[string]any{"title": "夏天"}})
	if request.Points != single.Points {
		t.Fatalf("cover with n=4 cost %d, want the single-image cost %d", request.Points, single.Points)
	}
}
