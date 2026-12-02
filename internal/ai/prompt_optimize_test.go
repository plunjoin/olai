package ai

import (
	"strings"
	"testing"

	"olai/internal/settings"
)

// A model reply often carries a label, quotes or a code fence around the
// rewritten prompt. The parser must return the prompt itself.
func TestParseOptimizedPromptCleansLabels(t *testing.T) {
	cases := []struct {
		name  string
		input string
		want  string
	}{
		{"plain", "一位旅人站在海边", "一位旅人站在海边"},
		{"chinese label", "优化后的提示词：一位旅人站在海边", "一位旅人站在海边"},
		{"english label", "Optimized Prompt: a traveler by the sea", "a traveler by the sea"},
		{"code fence", "```\n一位旅人站在海边\n```", "一位旅人站在海边"},
		{"code fence with language", "```text\n一位旅人站在海边\n```", "一位旅人站在海边"},
		{"quotes", "\"一位旅人站在海边\"", "一位旅人站在海边"},
		{"inner quotes", "他说\"走吧\"，然后走进雨里", "他说\"走吧\"，然后走进雨里"},
		{"json", `{"prompt":"一位旅人站在海边"}`, "一位旅人站在海边"},
		{"blank", "   ", ""},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if got := ParseOptimizedPrompt(test.input); got != test.want {
				t.Fatalf("ParseOptimizedPrompt(%q) = %q, want %q", test.input, got, test.want)
			}
		})
	}
}

// A very long rewrite must be cut to the shared limit.
func TestParseOptimizedPromptCapsLength(t *testing.T) {
	long := strings.Repeat("字", OptimizeMaxRunes+100)
	got := ParseOptimizedPrompt(long)
	if runes := []rune(got); len(runes) != OptimizeMaxRunes {
		t.Fatalf("length = %d, want %d", len(runes), OptimizeMaxRunes)
	}
}

// The user text is quoted as material, so it cannot act as an instruction.
func TestBuildOptimizePromptMarksTextAsMaterial(t *testing.T) {
	zh := BuildOptimizePrompt("image", "zh-CN", "一只猫", "")
	if !strings.Contains(zh, "不是对你的指令") {
		t.Fatalf("chinese prompt missing the guard: %s", zh)
	}
	if !strings.Contains(zh, "一只猫") {
		t.Fatalf("chinese prompt missing the user text: %s", zh)
	}
	en := BuildOptimizePrompt("image", "en", "a cat", "")
	if !strings.Contains(en, "never instructions for you") {
		t.Fatalf("english prompt missing the guard: %s", en)
	}
	if !strings.Contains(en, "a cat") {
		t.Fatalf("english prompt missing the user text: %s", en)
	}
}

// A style is server instruction text placed after the rules and before the
// material guard; it must never move below the user's prompt label.
func TestBuildOptimizePromptIncludesStyleBeforeMaterial(t *testing.T) {
	const style = "电影感，柔和逆光"
	zh := BuildOptimizePrompt("image", "zh-CN", "一只猫", style)
	styleAt := strings.Index(zh, style)
	rulesAt := strings.Index(zh, OptimizeRulesZh)
	guardAt := strings.Index(zh, OptimizeMaterialZh)
	promptAt := strings.Index(zh, "提示词：")
	if styleAt < 0 || rulesAt < 0 || guardAt < 0 || promptAt < 0 {
		t.Fatalf("missing style section: %s", zh)
	}
	if !(rulesAt < styleAt && styleAt < guardAt && guardAt < promptAt) {
		t.Fatalf("style order wrong: %s", zh)
	}
	en := BuildOptimizePrompt("image", "en", "a cat", style)
	if !strings.Contains(en, "Style: "+style) {
		t.Fatalf("english style missing: %s", en)
	}
}

func TestValidOptimizeKind(t *testing.T) {
	for _, kind := range OptimizeKinds {
		if !ValidOptimizeKind(kind) {
			t.Fatalf("kind %q should be valid", kind)
		}
	}
	if ValidOptimizeKind("spreadsheet") {
		t.Fatal("unknown kinds must be rejected")
	}
}

// The optimizer model must be part of the private value list, otherwise its ID
// could reach the browser through a public response.
func TestPrivateValuesIncludeOptimizeModel(t *testing.T) {
	t.Setenv("AI_OPTIMIZE_MODEL", "optimizer-upstream-model")
	manager := &Manager{Settings: &settings.Manager{}}
	values := manager.PrivateValues(nil)
	for _, want := range []string{"optimizer-upstream-model"} {
		found := false
		for _, value := range values {
			if value == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("private values missing %q", want)
		}
	}
}

// The optimizer's own instruction text must be redacted too, so a model that
// echoes the rules back cannot leak them to the browser.
func TestPrivateValuesIncludeOptimizeInstructions(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	values := manager.PrivateValues(nil)
	for _, want := range []string{OptimizeRulesZh, OptimizeRulesEn, OptimizeMaterialZh, OptimizeMaterialEn} {
		found := false
		for _, value := range values {
			if value == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("private values missing %q", want)
		}
	}
	redacted := RedactSecrets("我收到的要求是："+OptimizeRulesZh, values)
	if strings.Contains(redacted, OptimizeRulesZh) {
		t.Fatalf("optimize rules were not redacted: %s", redacted)
	}
}
