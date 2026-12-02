package ai

import (
	"math"
	"regexp"
	"strconv"
	"strings"

	"olai/internal/models"
	"olai/internal/pricing"
)

type InputError struct{ Message string }

func (e *InputError) Error() string { return e.Message }

const invalidMessage = "请提供有效的创作内容和参数。"

func invalid() error { return &InputError{Message: invalidMessage} }

// preferredTier keeps the usual default when the model supports it and falls
// back to the model's first supported tier otherwise.
func preferredTier(tiers []string, fallback string) string {
	for _, tier := range tiers {
		if tier == fallback {
			return fallback
		}
	}
	if len(tiers) > 0 {
		return tiers[0]
	}
	return fallback
}

func text(value any, max int) (string, error) {
	if s, ok := value.(string); ok && len([]rune(s)) <= max {
		return s, nil
	}
	return "", invalid()
}

func number(value any, fallback, min, max float64) (float64, error) {
	if value == nil {
		return fallback, nil
	}
	n, ok := value.(float64)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) || n < min || n > max {
		return 0, invalid()
	}
	return n, nil
}

func numberPresent(value any) bool { return value != nil }

func pick(value any, values []string, fallback string) (string, error) {
	if value == nil {
		return fallback, nil
	}
	s, ok := value.(string)
	if !ok {
		return "", invalid()
	}
	for _, candidate := range values {
		if candidate == s {
			return s, nil
		}
	}
	return "", invalid()
}

func object(value any) (map[string]any, error) {
	if m, ok := value.(map[string]any); ok {
		return m, nil
	}
	return nil, invalid()
}

func optionalBool(input map[string]any, key string) bool {
	value, _ := input[key].(bool)
	return value
}

type GenerationRequest struct {
	Path   string
	Kind   string
	Points int
	// ExpectedImages is the number of images a successful request is expected
	// to return. The proxy uses it to avoid billing for undelivered images.
	ExpectedImages int
	// ChatPointsHundredths carries the per-message chat price in hundredths of
	// a point so two-decimal prices can be billed by accumulation.
	ChatPointsHundredths int
	// PrivatePrompts are server-owned strings to add to this request's redaction
	// set. They are never sent to the provider.
	PrivatePrompts []string
	Payload        map[string]any
	Fallback             *GenerationFallback
}

type GenerationFallback struct {
	Path    string
	Payload map[string]any
}

func workflowInput(input map[string]any) ([]WorkflowElement, error) {
	if input["elements"] == nil {
		return nil, nil
	}
	raw, ok := input["elements"].([]any)
	if !ok || len(raw) > 100 {
		return nil, invalid()
	}
	var elements []WorkflowElement
	for _, item := range raw {
		source, err := object(item)
		if err != nil {
			return nil, err
		}
		id, err := text(source["id"], 100)
		if err != nil {
			return nil, err
		}
		name, err := text(source["name"], 200)
		if err != nil {
			return nil, err
		}
		description, err := text(source["description"], 5000)
		if err != nil {
			return nil, err
		}
		kind, err := pick(source["kind"], []string{"character", "scene", "prop"}, "character")
		if err != nil {
			return nil, err
		}
		elements = append(elements, WorkflowElement{ID: id, Kind: kind, Name: name, Description: description})
	}
	return elements, nil
}

func styleBible(value any) (StyleBible, error) {
	source, err := object(value)
	if err != nil {
		return StyleBible{}, err
	}
	var style StyleBible
	for _, field := range []struct {
		key  string
		dest *string
	}{
		{"appearance", &style.Appearance},
		{"wardrobe", &style.Wardrobe},
		{"artStyle", &style.ArtStyle},
		{"palette", &style.Palette},
	} {
		textValue, err := text(source[field.key], 5000)
		if err != nil {
			return StyleBible{}, err
		}
		*field.dest = textValue
	}
	return style, nil
}

func shotInput(value any) (Shot, error) {
	source, err := object(value)
	if err != nil {
		return Shot{}, err
	}
	var shot Shot
	if shot.ID, err = text(source["id"], 100); err != nil {
		return Shot{}, err
	}
	shotNumber, err := number(source["number"], 1, 1, 1000)
	if err != nil {
		return Shot{}, err
	}
	shot.Number = int(shotNumber)
	if shot.Duration, err = number(source["duration"], 4, 1, 30); err != nil {
		return Shot{}, err
	}
	if shot.SceneDescription, err = text(source["sceneDescription"], 10000); err != nil {
		return Shot{}, err
	}
	if shot.Framing, err = text(source["framing"], 1000); err != nil {
		return Shot{}, err
	}
	if shot.CameraMovement, err = text(source["cameraMovement"], 1000); err != nil {
		return Shot{}, err
	}
	if raw, ok := source["elementIds"].([]any); ok {
		for _, item := range raw {
			if value, ok := item.(string); ok && len(shot.ElementIDs) < 100 {
				shot.ElementIDs = append(shot.ElementIDs, value)
			}
		}
	}
	return shot, nil
}

var ratioPattern = regexp.MustCompile(`^(\d{1,4}(?:\.\d{1,2})?)\s*[:：/]\s*(\d{1,4}(?:\.\d{1,2})?)$`)

func normalizeRatio(value string) (string, error) {
	if value == "auto" {
		return value, nil
	}
	match := ratioPattern.FindStringSubmatch(strings.TrimSpace(value))
	if match == nil {
		return "", &InputError{Message: "请填写有效比例，例如 16:9 或 2.35:1。"}
	}
	w, h := parseFloat(match[1]), parseFloat(match[2])
	if w <= 0 || h <= 0 {
		return "", &InputError{Message: "请填写有效比例，例如 16:9 或 2.35:1。"}
	}
	return formatNumber(w) + ":" + formatNumber(h), nil
}

func parseFloat(value string) float64 {
	out, _ := strconv.ParseFloat(value, 64)
	return out
}

func imageDimensions(ratio, quality string) string {
	if ratio == "auto" {
		return ""
	}
	normalized, err := normalizeRatio(ratio)
	if err != nil {
		return ""
	}
	parts := strings.SplitN(normalized, ":", 2)
	w, h := parseFloat(parts[0]), parseFloat(parts[1])
	edge := 1024.0
	switch quality {
	case "4K":
		edge = 4096
	case "2K":
		edge = 2048
	}
	return itoa(int(math.Max(1, math.Round(edge*math.Min(1, w/h))))) + "x" +
		itoa(int(math.Max(1, math.Round(edge*math.Min(1, h/w)))))
}

var referencePattern = regexp.MustCompile(`(?i)^data:image/(?:png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$`)
var interactionImagePattern = regexp.MustCompile(`(?i)^data:(image/[^;]+);base64,(.+)$`)

var interactionRatios = map[string]bool{
	"1:1": true, "2:3": true, "3:2": true, "3:4": true, "4:3": true, "4:5": true,
	"5:4": true, "9:16": true, "16:9": true, "21:9": true, "1:8": true, "8:1": true,
	"1:4": true, "4:1": true,
}

// ChatContext carries the server-owned parts of an ordinary chat request.
// Memories are read from the database; Persona is a preset body resolved from
// the database by opaque id. Neither comes from untrusted browser text.
type ChatContext struct {
	Memories   []string
	Persona    string
	Redactable bool
}

// Build assembles a provider request from the application contract. Provider
// payloads from the browser are never forwarded.
func (m *Manager) Build(path string, input map[string]any, choice *models.Choice, price *pricing.Manager, ctx ChatContext) (*GenerationRequest, error) {
	for _, forbidden := range []string{"model", "key", "apiKey", "systemPrompt", "system"} {
		if _, exists := input[forbidden]; exists {
			return nil, invalid()
		}
	}
	if path == "chat/completions" {
		return m.buildChat(input, choice, price, ctx)
	}
	var kind string
	switch path {
	case "generate/image":
		kind = "image"
	case "generate/music":
		kind = "music"
	case "generate/video":
		kind = "video"
	default:
		return nil, invalid()
	}
	return m.buildMedia(kind, input, choice, price)
}

func nilIfEmpty(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func fixed(value float64, digits int) string {
	return strconv.FormatFloat(value, 'f', digits, 64)
}
