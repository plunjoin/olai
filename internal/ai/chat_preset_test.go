package ai

import (
	"strings"
	"testing"

	"olai/internal/pricing"
	"olai/internal/settings"
)

func buildTestChat(t *testing.T, ctx ChatContext) *GenerationRequest {
	t.Helper()
	manager := &Manager{Settings: &settings.Manager{}}
	request, err := manager.Build("chat/completions", map[string]any{
		"messages": []any{map[string]any{"role": "user", "content": "你好"}},
	}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ctx)
	if err != nil {
		t.Fatalf("build chat: %v", err)
	}
	return request
}

func systemTexts(request *GenerationRequest) []string {
	var out []string
	for _, raw := range request.Payload["messages"].([]any) {
		message := raw.(map[string]any)
		if message["role"] == "system" {
			out = append(out, message["content"].(string))
		}
	}
	return out
}

func TestChatContextAssembly(t *testing.T) {
	request := buildTestChat(t, ChatContext{
		Persona: "你是分镜导演。", Redactable: true,
		Memories: []string{"用户叫约翰。"},
	})
	texts := systemTexts(request)
	if len(texts) != 2 || texts[0] != PlatformSystemPrompt {
		t.Fatalf("platform baseline must be its own first message: %#v", texts)
	}
	if !strings.Contains(texts[1], "你是分镜导演。") || !strings.Contains(texts[1], "- 用户叫约翰。") {
		t.Fatalf("persona and memory must share the second message: %q", texts[1])
	}
	if len(request.PrivatePrompts) != 1 || request.PrivatePrompts[0] != "你是分镜导演。" {
		t.Fatalf("official preset must be redacted, got %#v", request.PrivatePrompts)
	}
	for _, raw := range request.Payload["messages"].([]any) {
		message := raw.(map[string]any)
		for key := range message {
			if strings.HasPrefix(key, "olai") {
				t.Fatalf("internal marker leaked upstream: %s", key)
			}
		}
	}
}

func TestChatDefaultChainAndUserRoleAreNotRedacted(t *testing.T) {
	plain := buildTestChat(t, ChatContext{})
	if text := systemTexts(plain)[1]; text != DefaultSystemPrompt {
		t.Fatalf("empty context must use the built-in persona: %q", text)
	}
	if len(plain.PrivatePrompts) != 0 {
		t.Fatalf("default persona must not enter the extra redaction set: %#v", plain.PrivatePrompts)
	}
	role := buildTestChat(t, ChatContext{Persona: "用户自己写的角色。"})
	if len(role.PrivatePrompts) != 0 {
		t.Fatalf("user roles are user text and must not be redacted: %#v", role.PrivatePrompts)
	}
}

func TestChatSystemCapTrimsMemoryFromTheEnd(t *testing.T) {
	ctx := ChatContext{
		Persona: strings.Repeat("角", 4000),
		Memories: []string{
			strings.Repeat("记", 3900),
			strings.Repeat("新", 3900),
		},
	}
	request := buildTestChat(t, ctx)
	joined := strings.Join(systemTexts(request), "")
	if got := len([]rune(joined)); got > maxChatSystemRunes-4 {
		t.Fatalf("system messages exceeded the cap: %d", got)
	}
	if strings.Contains(joined, strings.Repeat("新", 100)) {
		t.Fatal("last memory should be trimmed first")
	}
	if !strings.Contains(joined, strings.Repeat("记", 100)) {
		t.Fatal("earlier memory should be kept")
	}
}

func TestNonChatActionIgnoresPreset(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	request, err := manager.Build("chat/completions", map[string]any{
		"action": "compose-song", "inspiration": "夏天的海", "style": "民谣",
	}, nil, &pricing.Manager{Settings: &settings.Manager{}}, ChatContext{
		Persona: "你是分镜导演。", Redactable: true,
	})
	if err != nil {
		t.Fatalf("build song: %v", err)
	}
	texts := systemTexts(request)
	if len(texts) != 1 || strings.Contains(texts[0], "分镜导演") {
		t.Fatalf("internal action must keep its own system prompt: %#v", texts)
	}
}
