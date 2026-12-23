package ai

import (
	"strings"
	"testing"

	"olai/internal/settings"
)

func TestPrivateValuesSkipJSONShapeLines(t *testing.T) {
	shape := `  "styleBible": {`
	if !jsonShapeLineRE.MatchString(shape) {
		t.Fatalf("expected json shape line to match: %q", shape)
	}
	bare := `"styleBible": {`
	if !jsonShapeLineRE.MatchString(bare) {
		t.Fatalf("expected bare styleBible shape to match: %q", bare)
	}
	if jsonShapeLineRE.MatchString(`  "title": "短片标题",`) {
		t.Fatal("title value line should not match shape regex")
	}
}

func TestRedactKeepsStyleBibleKeyInModelJSON(t *testing.T) {
	manager := &Manager{Settings: &settings.Manager{}}
	promptPart := "请输出以下内容的 JSON：\n{\n  \"title\": \"短片标题\",\n  \"styleBible\": {\n    \"appearance\": \"主要角色的外观特征（发型、五官、体型等）\"\n  }\n}"
	values := manager.PrivateValues([]string{promptPart})
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed == `"styleBible": {` {
			t.Fatalf("shape line should not be a private value: %q", value)
		}
	}
	model := "{\n  \"title\": \"雨停以后\",\n  \"styleBible\": {\n    \"appearance\": \"橘猫\"\n  }\n}"
	out := RedactSecrets(model, values)
	if !strings.Contains(out, `"styleBible"`) {
		t.Fatalf("expected styleBible key preserved, got: %s", out)
	}
}
