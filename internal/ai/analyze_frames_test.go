package ai

import (
	"strings"
	"testing"

	"olai/internal/pricing"
	"olai/internal/settings"
)

func TestAnalyzeFramesBuildsMultimodalChat(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	frame := "data:image/jpeg;base64,aaaa"
	request, err := manager.Build("chat/completions", map[string]any{
		"action": "analyze-frames",
		"frames": []any{frame, frame},
		"note":   "跟拍参考",
	}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{})
	if err != nil {
		t.Fatal(err)
	}
	messages, _ := request.Payload["messages"].([]any)
	if len(messages) < 2 {
		t.Fatalf("messages = %#v", messages)
	}
	user, _ := messages[len(messages)-1].(map[string]any)
	parts, _ := user["content"].([]any)
	if len(parts) != 3 {
		t.Fatalf("parts = %#v", parts)
	}
	textPart, _ := parts[0].(map[string]any)
	if text, _ := textPart["text"].(string); !strings.Contains(text, "跟拍参考") {
		t.Fatalf("text = %q", text)
	}
	img, _ := parts[1].(map[string]any)
	if img["type"] != "image_url" {
		t.Fatalf("image part = %#v", img)
	}
}

func TestAnalyzeFramesRejectsBareBase64(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	if _, err := manager.Build("chat/completions", map[string]any{
		"action": "analyze-frames",
		"frames": []any{"aaaa"},
	}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{}); err == nil {
		t.Fatal("expected invalid frame")
	}
}
