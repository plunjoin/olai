package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"olai/internal/ai"
	"olai/internal/httpx"
	"olai/internal/store"
)

var (
	presetNameRE    = regexp.MustCompile(`^prs_[a-f0-9]{24}$`)
	presetScopeRE   = regexp.MustCompile(`^(?:chat|optimize-image|optimize-video|optimize-music)$`)
	presetScopeKeys = map[string]bool{
		"chat": true, "optimize-image": true, "optimize-video": true, "optimize-music": true,
	}
)

const presetTestTimeout = 30 * time.Second

type publicPreset struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Summary  string   `json:"summary"`
	Starters []string `json:"starters"`
}

func decodeStarters(raw string) []string {
	items := []string{}
	if raw == "" {
		return items
	}
	if json.Unmarshal([]byte(raw), &items) != nil {
		return []string{}
	}
	return items
}

// handlePublicPresets exposes only the opaque id and display text. Prompt
// bodies never leave the server through this route.
func (s *Server) handlePublicPresets(w http.ResponseWriter, r *http.Request) {
	scope := r.URL.Query().Get("scope")
	if !presetScopeKeys[scope] {
		writeError(w, http.StatusBadRequest, "预设范围无效。")
		return
	}
	items, err := s.DB.PublicPresets(r.Context(), scope)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "预设服务暂不可用，请稍后重试。")
		return
	}
	locale := requestLocale(r)
	out := make([]publicPreset, 0, len(items))
	for _, item := range items {
		out = append(out, publicPreset{
			ID: item.PublicID, Name: item.Name(locale), Summary: item.Summary(locale), Starters: decodeStarters(item.Starters),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"presets": out})
}

// parsePresetBody validates every admin-editable field. Starters are limited to
// four strings of at most 40 runes; an empty prompt means "use default rules"
// and is only valid for the three optimizer scopes.
func parsePresetBody(input map[string]any, scope string, maxPrompt int) (store.PromptPreset, string) {
	var item store.PromptPreset
	item.Scope = scope
	fields := []struct {
		key   string
		max   int
		value *string
	}{
		{"nameZh", 20, &item.NameZh}, {"nameEn", 20, &item.NameEn},
		{"summaryZh", 80, &item.SummaryZh}, {"summaryEn", 80, &item.SummaryEn},
		{"prompt", maxPrompt, &item.Prompt},
	}
	for _, field := range fields {
		value, _ := input[field.key].(string)
		value = strings.TrimSpace(value)
		if utf8.RuneCountInString(value) > field.max {
			return item, "内容超过长度限制。"
		}
		*field.value = value
	}
	if item.NameZh == "" {
		return item, "请填写中文名称。"
	}
	if item.Prompt == "" && scope == store.PresetScopeChat {
		return item, "请填写预设正文。"
	}
	starters := []string{}
	if raw, exists := input["starters"]; exists {
		list, ok := raw.([]any)
		if !ok || len(list) > 4 {
			return item, "开场白最多四条。"
		}
		for _, value := range list {
			text, ok := value.(string)
			text = strings.TrimSpace(text)
			if !ok || text == "" || utf8.RuneCountInString(text) > 40 {
				return item, "开场白需要是 1–40 个字符。"
			}
			starters = append(starters, text)
		}
	}
	data, _ := json.Marshal(starters)
	item.Starters = string(data)
	item.Enabled = true
	if enabled, exists := input["enabled"]; exists {
		item.Enabled, _ = enabled.(bool)
	}
	item.SortOrder = 0
	if order, ok := input["sortOrder"].(float64); ok && order >= 0 && order <= 10000 {
		item.SortOrder = int(order)
	}
	return item, ""
}

func presetLogDetail(item store.PromptPreset) map[string]any {
	return map[string]any{
		"id": item.PublicID, "name": item.NameZh, "version": item.Version, "scope": item.Scope,
	}
}

func (s *Server) handleAdminPresets(w http.ResponseWriter, r *http.Request) {
	admin, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}
	if r.Method == http.MethodPost {
		if !s.sameOrigin(r) {
			writeError(w, http.StatusForbidden, "不允许跨站调用。")
			return
		}
		input, err := readJSONObject(r, 256*1024)
		if err != nil {
			writeError(w, http.StatusBadRequest, "请求内容无效。")
			return
		}
		scope, _ := input["scope"].(string)
		if !presetScopeKeys[scope] {
			writeError(w, http.StatusBadRequest, "预设范围无效。")
			return
		}
		item, message := parsePresetBody(input, scope, store.PresetOfficialMaxRunes)
		if message != "" {
			writeError(w, http.StatusBadRequest, message)
			return
		}
		created, err := s.DB.CreatePreset(r.Context(), item, admin.ID)
		if errors.Is(err, store.ErrPresetLimit) {
			writeError(w, http.StatusBadRequest, "每个范围最多三十条预设。")
			return
		}
		if err != nil {
			s.adminFailure(w)
			return
		}
		_ = s.logAdmin(r, admin, "presets.create", created.PublicID, presetLogDetail(created))
		writeJSON(w, http.StatusOK, created)
		return
	}
	scope := r.URL.Query().Get("scope")
	if !presetScopeKeys[scope] {
		writeError(w, http.StatusBadRequest, "预设范围无效。")
		return
	}
	items, err := s.DB.AdminPresets(r.Context(), scope)
	if err != nil {
		s.adminFailure(w)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"presets": items})
}

func (s *Server) handleAdminPresetItem(w http.ResponseWriter, r *http.Request) {
	admin, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if !presetNameRE.MatchString(id) {
		writeError(w, http.StatusBadRequest, "预设编号无效。")
		return
	}
	if r.Method == http.MethodDelete {
		item, err := s.DB.PresetByPublicID(r.Context(), id)
		if err != nil {
			s.adminFailure(w)
			return
		}
		if err := s.DB.DeletePreset(r.Context(), id); err != nil {
			s.adminFailure(w)
			return
		}
		_ = s.logAdmin(r, admin, "presets.delete", id, presetLogDetail(item))
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	input, err := readJSONObject(r, 256*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "请求内容无效。")
		return
	}
	if action, _ := input["action"].(string); action == "restore" {
		item, err := s.DB.RestorePreset(r.Context(), id, admin.ID)
		if err != nil {
			s.adminFailure(w)
			return
		}
		_ = s.logAdmin(r, admin, "presets.restore", id, presetLogDetail(item))
		writeJSON(w, http.StatusOK, item)
		return
	}
	previous, err := s.DB.PresetByPublicID(r.Context(), id)
	if err != nil {
		s.adminFailure(w)
		return
	}
	item, message := parsePresetBody(input, previous.Scope, store.PresetOfficialMaxRunes)
	if message != "" {
		writeError(w, http.StatusBadRequest, message)
		return
	}
	item.PublicID = id
	updated, err := s.DB.UpdatePreset(r.Context(), item, admin.ID)
	if err != nil {
		s.adminFailure(w)
		return
	}
	_ = s.logAdmin(r, admin, "presets.update", id, presetLogDetail(updated))
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleAdminPresetHistory(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if !presetNameRE.MatchString(id) {
		writeError(w, http.StatusBadRequest, "预设编号无效。")
		return
	}
	preset, err := s.DB.PresetByPublicID(r.Context(), id)
	if err != nil {
		s.adminFailure(w)
		return
	}
	versions, err := s.DB.PresetVersions(r.Context(), preset.ID, 20)
	if err != nil {
		s.adminFailure(w)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"versions": versions})
}

// handleAdminPresetTest runs an unsaved persona draft through the ordinary
// chat assembly with the default chat model. It shares the per-minute chat
// limit but never reserves a daily quota, charges points, or saves a record.
func (s *Server) handleAdminPresetTest(w http.ResponseWriter, r *http.Request) {
	if _, ok := s.requireAdmin(w, r); !ok {
		return
	}
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	input, err := readJSONObject(r, 64*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "请求内容无效。")
		return
	}
	prompt, _ := input["prompt"].(string)
	prompt = strings.TrimSpace(prompt)
	if utf8.RuneCountInString(prompt) > store.PresetOfficialMaxRunes {
		writeError(w, http.StatusBadRequest, "预设正文超过长度限制。")
		return
	}
	message, _ := input["message"].(string)
	message = strings.TrimSpace(message)
	if message == "" || utf8.RuneCountInString(message) > 10000 {
		writeError(w, http.StatusBadRequest, "请输入 1–10000 个字符的测试消息。")
		return
	}
	if !s.AI.Ready() {
		writeError(w, http.StatusServiceUnavailable, "创作服务尚未就绪，请联系服务提供方。")
		return
	}
	peerIP, err := s.clientIP(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	now := time.Now().UnixMilli()
	limit := s.Settings.Int("CHAT_RATE_LIMIT", 30)
	if limit > 0 {
		key := httpx.Hash("chat-rate:" + peerIP + ":" + strconv.FormatInt(now/60_000, 10))
		ok, err := s.DB.Reserve(r.Context(), key, limit, now+120_000)
		if err != nil {
			s.adminFailure(w)
			return
		}
		if !ok {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "对话请求过于频繁（每分钟最多 "+strconv.Itoa(limit)+" 条），请稍后再试。")
			return
		}
	}
	requestInput := map[string]any{
		"action": "chat", "stream": false,
		"messages": []any{map[string]any{"role": "user", "content": message}},
	}
	if temperature, exists := input["temperature"]; exists {
		requestInput["temperature"] = temperature
	}
	generation, err := s.AI.Build("chat/completions", requestInput, nil, s.Pricing, ai.ChatContext{
		Persona: prompt, Redactable: prompt != "",
	})
	if err != nil {
		s.proxyError(w, err, false, r.Context(), r)
		return
	}
	upstream, err := s.AI.NewUpstream()
	if err != nil {
		s.proxyError(w, err, true, r.Context(), r)
		return
	}
	upstream.Timeout = presetTestTimeout
	response, err := upstream.Do(r.Context(), http.MethodPost, generation.Path, generation.Payload, "application/json")
	if err != nil {
		s.proxyError(w, err, true, r.Context(), r)
		return
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1<<20))
		writeError(w, http.StatusBadGateway, "试运行服务暂时无法完成请求，请稍后重试。")
		return
	}
	var reply struct {
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&reply); err != nil || len(reply.Choices) == 0 {
		writeError(w, http.StatusBadGateway, "试运行服务未返回有效回复。")
		return
	}
	content := ai.RedactSecrets(ai.ContentText(reply.Choices[0].Message.Content), s.AI.PrivateValues(generation.PrivatePrompts))
	writeJSON(w, http.StatusOK, map[string]any{"reply": content})
}
