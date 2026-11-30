package ai

import (
	"regexp"
	"strings"

	"olai/internal/models"
	"olai/internal/pricing"
	"olai/internal/prompt"
)

func (m *Manager) buildChat(input map[string]any, choice *models.Choice, price *pricing.Manager, memories []string) (*GenerationRequest, error) {
	action := "chat"
	if value, ok := input["action"].(string); ok && value != "" {
		action = value
	}
	var selected *models.Choice
	if choice != nil && choice.Kind == models.KindChat && action == "chat" {
		selected = choice
	}
	var messages []any
	system := ""
	switch action {
	case "chat":
		raw, ok := input["messages"].([]any)
		if !ok || len(raw) == 0 || len(raw) > 500 {
			return nil, invalid()
		}
		for _, item := range raw {
			source, err := object(item)
			if err != nil {
				return nil, err
			}
			role, err := pick(source["role"], []string{"user", "assistant"}, "user")
			if err != nil {
				return nil, err
			}
			content, err := text(source["content"], 100000)
			if err != nil {
				return nil, err
			}
			messages = append(messages, map[string]any{"role": role, "content": content})
		}
		system = m.Settings.Get("AI_SYSTEM_PROMPT")
		if system == "" {
			system = DefaultSystemPrompt
		}
		system += MemoryBlock(memories)
	case "compose-song":
		system = SongSystemPrompt
		inspiration, err := text(input["inspiration"], 10000)
		if err != nil {
			return nil, err
		}
		style := ""
		if input["style"] != nil {
			if style, err = text(input["style"], 2000); err != nil {
				return nil, err
			}
		}
		if style == "" {
			style = "根据灵感选择"
		}
		vocal := "遵循灵感中的人声偏好。"
		if optionalBool(input, "instrumental") {
			vocal = "必须为纯音乐，不要歌词。"
		}
		messages = []any{map[string]any{"role": "user", "content": inspiration + "\n风格偏好：" + style + "\n" + vocal}}
	case "align-lyrics":
		raw, ok := input["lines"].([]any)
		if !ok || len(raw) == 0 || len(raw) > 1000 {
			return nil, invalid()
		}
		var lines []string
		for _, item := range raw {
			line, err := text(item, 6000)
			if err != nil {
				return nil, err
			}
			lines = append(lines, line)
		}
		audio, err := text(input["audio"], 48*1024*1024)
		if err != nil || !regexp.MustCompile(`^[A-Za-z0-9+/]+={0,2}$`).MatchString(audio) {
			return nil, invalid()
		}
		duration, err := number(input["duration"], 0, 0.01, 3600)
		if err != nil {
			return nil, err
		}
		system = AlignmentSystemPrompt
		var list strings.Builder
		for index, line := range lines {
			if index > 0 {
				list.WriteString("\n")
			}
			list.WriteString(itoa(index) + ": " + line)
		}
		messages = []any{map[string]any{"role": "user", "content": []any{
			map[string]any{"type": "text", "text": "音频实际时长：" + fixed(duration, 3) + " 秒。逐句校准以下歌词：\n" + list.String()},
			map[string]any{"type": "input_audio", "input_audio": map[string]any{"data": audio, "format": "wav"}},
		}}}
	case "workflow-script", "workflow-shots":
		elements, err := workflowInput(input)
		if err != nil {
			return nil, err
		}
		if m.Settings.Get("AI_SHORT_FILM") != "true" {
			return nil, &InputError{Message: "此创作功能尚未开放。"}
		}
		duration, err := number(input["targetLength"], 30, 5, 180)
		if err != nil {
			return nil, err
		}
		if action == "workflow-script" {
			system = prompt.Must("workflow.system.script")
			idea, err := text(input["idea"], 10000)
			if err != nil {
				return nil, err
			}
			messages = []any{map[string]any{"role": "user", "content": BuildScriptPrompt(idea, duration, elements)}}
		} else {
			system = prompt.Must("workflow.system.shots")
			script, err := text(input["script"], 50000)
			if err != nil {
				return nil, err
			}
			style, err := styleBible(input["styleBible"])
			if err != nil {
				return nil, err
			}
			messages = []any{map[string]any{"role": "user", "content": BuildShotListPrompt(script, style, duration, elements)}}
		}
	default:
		return nil, invalid()
	}
	model := m.ServerModel("chat")
	chatHundredths := price.ChatCost() * 100
	if selected != nil {
		model = selected.UpstreamID
		chatHundredths = models.ChatHundredths(*selected, price)
	}
	temperature := 0.7
	if action == "align-lyrics" {
		temperature = 0
	} else {
		value, err := number(input["temperature"], 0.7, 0, 2)
		if err != nil {
			return nil, err
		}
		temperature = value
	}
	all := []any{map[string]any{"role": "system", "content": system}}
	all = append(all, messages...)
	return &GenerationRequest{
		Path: "chat/completions", Kind: "", ChatPointsHundredths: chatHundredths,
		Payload: map[string]any{
			"model": model, "stream": action == "chat" && optionalBool(input, "stream"),
			"temperature": temperature, "messages": all,
		},
	}, nil
}
