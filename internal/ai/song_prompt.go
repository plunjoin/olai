package ai

import (
	"encoding/json"
	"strings"

	"olai/internal/prompt"
)

type WorkflowElement struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type StyleBible struct {
	Appearance string `json:"appearance"`
	Wardrobe   string `json:"wardrobe"`
	ArtStyle   string `json:"artStyle"`
	Palette    string `json:"palette"`
}

type Shot struct {
	ID               string   `json:"id"`
	Number           int      `json:"number"`
	Duration         float64  `json:"duration"`
	SceneDescription string   `json:"sceneDescription"`
	Framing          string   `json:"framing"`
	CameraMovement   string   `json:"cameraMovement"`
	ElementIDs       []string `json:"elementIds"`
}

var elementLabels = map[string]string{"character": "角色", "scene": "场景", "prop": "道具"}

func buildElementPrompt(elements []WorkflowElement) string {
	if len(elements) == 0 {
		return ""
	}
	var lines strings.Builder
	for _, element := range elements {
		lines.WriteString("- " + elementLabels[element.Kind] + " [" + element.ID + "] " + element.Name + "：" + element.Description + "\n")
	}
	return prompt.Render("workflow.elements", map[string]string{"lines": lines.String()})
}

func BuildScriptPrompt(idea string, targetLength float64, elements []WorkflowElement) string {
	return prompt.Render("workflow.script", map[string]string{
		"duration": formatNumber(targetLength),
		"idea":     idea,
		"elements": buildElementPrompt(elements),
	})
}

func BuildShotListPrompt(script string, style StyleBible, targetLength float64, elements []WorkflowElement) string {
	return prompt.Render("workflow.shots", map[string]string{
		"script":     script,
		"elements":   buildElementPrompt(elements),
		"appearance": style.Appearance,
		"wardrobe":   style.Wardrobe,
		"artStyle":   style.ArtStyle,
		"palette":    style.Palette,
		"duration":   formatNumber(targetLength),
	})
}

func BuildKeyframePrompt(shot Shot, style StyleBible, elements []WorkflowElement) string {
	return prompt.Render("workflow.keyframe", map[string]string{
		"sceneDescription": shot.SceneDescription,
		"artStyle":         style.ArtStyle,
		"palette":          style.Palette,
		"appearance":       style.Appearance,
		"wardrobe":         style.Wardrobe,
		"framing":          shot.Framing,
		"elements":         buildElementPrompt(filterElements(elements, shot.ElementIDs)),
	})
}

func BuildVideoPrompt(shot Shot, style StyleBible, hasKeyframe bool, elements []WorkflowElement) string {
	movementDesc := ""
	if shot.CameraMovement != "固定" {
		movementDesc = "镜头" + shot.CameraMovement + "。"
	}
	if hasKeyframe {
		return prompt.Render("workflow.video", map[string]string{
			"sceneDescription": shot.SceneDescription,
			"movement":         movementDesc,
			"artStyle":         style.ArtStyle,
			"palette":          style.Palette,
			"framing":          shot.Framing,
			"elements":         buildElementPrompt(filterElements(elements, shot.ElementIDs)),
		})
	}
	out := BuildKeyframePrompt(shot, style, elements)
	if movementDesc != "" {
		out += "\n\n" + movementDesc
	}
	return out
}

func BuildMusicPrompt(script string, style StyleBible, duration float64) string {
	seconds := int(duration)
	if float64(seconds) < duration {
		seconds++
	}
	return prompt.Render("workflow.music", map[string]string{
		"script":   script,
		"artStyle": style.ArtStyle,
		"seconds":  itoa(seconds),
	})
}

func filterElements(elements []WorkflowElement, ids []string) []WorkflowElement {
	if len(ids) == 0 {
		return nil
	}
	selected := map[string]bool{}
	for _, id := range ids {
		selected[id] = true
	}
	var out []WorkflowElement
	for _, element := range elements {
		if selected[element.ID] {
			out = append(out, element)
		}
	}
	return out
}

func formatNumber(value float64) string {
	if value == float64(int64(value)) {
		return itoa(int(value))
	}
	return strings.TrimRight(strings.TrimRight(jsonNumber(value), "0"), ".")
}

func jsonNumber(value float64) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}
