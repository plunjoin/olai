package ai

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"olai/internal/models"
	"olai/internal/pricing"
	"olai/internal/prompt"
)

const maxChatSystemRunes = 12000

// trimChatSection leaves room for the platform baseline and memory. Persona
// bodies are already capped when saved, but the admin setting can be longer.
func trimChatSection(platform, persona string, budget int) string {
	budget -= 2 // the blank line between sections
	if budget <= 0 {
		return ""
	}
	if utf8.RuneCountInString(persona) > budget {
		return string([]rune(persona)[:budget])
	}
	return persona
}

// trimMemoryBlock cuts whole memory lines from the end when the three sections
// exceed the shared budget. MemoryBlock starts with a blank line and intro.
func trimMemoryBlock(block string, budget int) string {
	if block == "" {
		return ""
	}
	budget -= 2 // the blank line before the memory section
	if budget <= 0 {
		return ""
	}
	if utf8.RuneCountInString(block) <= budget {
		return block
	}
	parts := strings.Split(block, "\n")
	prefix := parts[0] + "\n" + parts[1] + "\n"
	runes := utf8.RuneCountInString(prefix)
	if runes >= budget {
		return ""
	}
	var kept []string
	for _, line := range parts[2:] {
		length := utf8.RuneCountInString(line) + 1
		if runes+length > budget {
			break
		}
		runes += length
		kept = append(kept, line)
	}
	if len(kept) == 0 {
		return ""
	}
	return prefix + strings.Join(kept, "\n")
}

func (m *Manager) buildChat(input map[string]any, choice *models.Choice, price *pricing.Manager, ctx ChatContext) (*GenerationRequest, error) {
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
		persona := ctx.Persona
		if persona == "" {
			persona = strings.TrimSpace(m.Settings.Get("AI_SYSTEM_PROMPT"))
		}
		if persona == "" {
			persona = DefaultSystemPrompt
		}
		platform := strings.TrimSpace(PlatformSystemPrompt)
		persona = trimChatSection(platform, persona, maxChatSystemRunes-len([]rune(platform)))
		memory := MemoryBlock(ctx.Memories)
		budget := maxChatSystemRunes - len([]rune(platform)) - len([]rune(persona))
		memory = trimMemoryBlock(memory, budget)
		system = platform + "\n\n" + persona + memory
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
	case "film-board":
		idea, boardErr := text(input["idea"], 8000)
		if boardErr != nil {
			return nil, boardErr
		}
		boardDuration, boardErr := number(input["targetLength"], 30, 6, 180)
		if boardErr != nil {
			return nil, boardErr
		}
		minSeconds, boardErr := number(input["minSeconds"], 3, 1, 30)
		if boardErr != nil {
			return nil, boardErr
		}
		maxSeconds, boardErr := number(input["maxSeconds"], 10, minSeconds, 30)
		if boardErr != nil {
			return nil, boardErr
		}
		system = prompt.Must("film.board.system")
		messages = []any{map[string]any{"role": "user", "content": prompt.Render("film.board", map[string]string{
			"idea":       idea,
			"duration":   itoa(int(boardDuration)),
			"minSeconds": itoa(int(minSeconds)),
			"maxSeconds": itoa(int(maxSeconds)),
		})}}
	case "analyze-frames":
		rawFrames, ok := input["frames"].([]any)
		if !ok || len(rawFrames) == 0 || len(rawFrames) > 6 {
			return nil, invalid()
		}
		var parts []any
		note := ""
		if input["note"] != nil {
			var err error
			if note, err = text(input["note"], 2000); err != nil {
				return nil, err
			}
		}
		intro := "下面是参考视频按时间顺序抽的若干帧。请根据画面写出可直接用于视频生成提示词的运镜与动作说明：主体、运动方向、镜头推进/拉远/横移/跟随等、景别变化、节奏。只写观察结论，不要开场白，不要编号列表标题。"
		if note != "" {
			intro += "\n用户备注：" + note
		}
		parts = append(parts, map[string]any{"type": "text", "text": intro})
		for _, item := range rawFrames {
			frame, err := text(item, 6*1024*1024)
			if err != nil {
				return nil, err
			}
			if !strings.HasPrefix(frame, "data:image/") {
				return nil, invalid()
			}
			parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]any{"url": frame}})
		}
		system = "你是短片分镜参考分析助手。根据抽帧描述运镜与动作，供后续视频生成使用。"
		messages = []any{map[string]any{"role": "user", "content": parts}}
	case "workflow-script", "workflow-shots":
		elements, err := workflowInput(input)
		if err != nil {
			return nil, err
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
	var private []string
	all := []any{map[string]any{"role": "system", "content": system}}
	if action == "chat" {
		separator := "\n\n"
		index := strings.Index(system, separator)
		platform := system
		persona := ""
		if index >= 0 {
			platform = system[:index]
			persona = system[index+len(separator):]
		}
		all = []any{
			map[string]any{"role": "system", "content": platform},
			map[string]any{"role": "system", "content": persona},
		}
		// Only an official preset is server text. AI_SYSTEM_PROMPT is already
		// in PrivateValues; user roles and memories are user text.
		if ctx.Redactable && ctx.Persona != "" {
			private = append(private, ctx.Persona)
		}
	}
	all = append(all, messages...)
	return &GenerationRequest{
		Path: "chat/completions", Kind: "", ChatPointsHundredths: chatHundredths, PrivatePrompts: private,
		Payload: map[string]any{
			"model": model, "stream": action == "chat" && optionalBool(input, "stream"),
			"temperature": temperature, "messages": all,
		},
	}, nil
}
