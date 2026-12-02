package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"olai/internal/store"
)

const (
	roleWriteWindow = 10 * time.Minute
	roleWriteLimit  = 40
)

type userRole struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Prompt    string `json:"prompt"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

func userRoleFromPreset(item store.PromptPreset) userRole {
	return userRole{
		ID: item.PublicID, Name: item.NameZh, Prompt: item.Prompt,
		CreatedAt: item.CreatedAt, UpdatedAt: item.UpdatedAt,
	}
}

func userRoleList(items []store.PromptPreset) []userRole {
	out := make([]userRole, 0, len(items))
	for _, item := range items {
		out = append(out, userRoleFromPreset(item))
	}
	return out
}

// parseRoleBody accepts only the two fields the account owns. Prompt text is
// user-authored and deliberately not redacted or logged.
func parseRoleBody(input map[string]any) (string, string, string) {
	name, _ := input["name"].(string)
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 20 {
		return "", "", "角色名称需要 1–20 个字符。"
	}
	prompt, _ := input["prompt"].(string)
	prompt = strings.TrimSpace(prompt)
	if prompt == "" || utf8.RuneCountInString(prompt) > store.PresetUserMaxRunes {
		return "", "", "角色正文需要 1–2000 个字符。"
	}
	return name, prompt, ""
}

func (s *Server) roleUser(w http.ResponseWriter, r *http.Request) (*store.SessionUser, bool) {
	user, err := s.currentUser(r)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号服务暂不可用，请稍后重试。")
		return nil, false
	}
	if user == nil {
		writeError(w, http.StatusUnauthorized, "请先登录后管理角色。")
		return nil, false
	}
	return user, true
}

func (s *Server) roleWriteAllowed(ctx context.Context, w http.ResponseWriter, userID string) bool {
	now := time.Now().UnixMilli()
	windowMs := roleWriteWindow.Milliseconds()
	key := hashKey("role:"+userID) + ":" + fmtInt(now/windowMs)
	ok, err := s.DB.Reserve(ctx, key, roleWriteLimit, now+2*windowMs)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号服务暂不可用，请稍后重试。")
		return false
	}
	if !ok {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "角色操作过于频繁，请稍后再试。")
		return false
	}
	return true
}

func (s *Server) handleRoleList(w http.ResponseWriter, r *http.Request) {
	user, ok := s.roleUser(w, r)
	if !ok {
		return
	}
	items, err := s.DB.UserPresets(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"roles": userRoleList(items), "limit": store.PresetUserLimit, "maxLength": store.PresetUserMaxRunes,
	})
}

func (s *Server) handleRoleCreate(w http.ResponseWriter, r *http.Request) {
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	user, ok := s.roleUser(w, r)
	if !ok {
		return
	}
	if !s.roleWriteAllowed(r.Context(), w, user.ID) {
		return
	}
	input, err := readJSONObject(r, 32*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "请求内容无效。")
		return
	}
	name, prompt, message := parseRoleBody(input)
	if message != "" {
		writeError(w, http.StatusBadRequest, message)
		return
	}
	ctx := r.Context()
	exists, err := s.DB.UserPresetNameExists(ctx, user.ID, name, "")
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	if exists {
		writeError(w, http.StatusConflict, "已经存在同名角色。")
		return
	}
	item, err := s.DB.CreateUserPreset(ctx, user.ID, store.PromptPreset{NameZh: name, Prompt: prompt})
	if errors.Is(err, store.ErrPresetLimit) {
		writeError(w, http.StatusConflict, "角色数量已达上限，请先删除不再需要的角色。")
		return
	}
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"role": userRoleFromPreset(item)})
}

func (s *Server) handleRoleUpdate(w http.ResponseWriter, r *http.Request) {
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	user, ok := s.roleUser(w, r)
	if !ok {
		return
	}
	if !s.roleWriteAllowed(r.Context(), w, user.ID) {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if !presetNameRE.MatchString(id) {
		writeError(w, http.StatusNotFound, "这个角色不存在或已被删除。")
		return
	}
	input, err := readJSONObject(r, 32*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "请求内容无效。")
		return
	}
	name, prompt, message := parseRoleBody(input)
	if message != "" {
		writeError(w, http.StatusBadRequest, message)
		return
	}
	ctx := r.Context()
	exists, err := s.DB.UserPresetNameExists(ctx, user.ID, name, id)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	if exists {
		writeError(w, http.StatusConflict, "已经存在同名角色。")
		return
	}
	item, updated, err := s.DB.UpdateUserPreset(ctx, user.ID, id, name, prompt)
	if errors.Is(err, store.ErrNotFound) || !updated {
		writeError(w, http.StatusNotFound, "这个角色不存在或已被删除。")
		return
	}
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"role": userRoleFromPreset(item)})
}

func (s *Server) handleRoleDelete(w http.ResponseWriter, r *http.Request) {
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	user, ok := s.roleUser(w, r)
	if !ok {
		return
	}
	if !s.roleWriteAllowed(r.Context(), w, user.ID) {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if !presetNameRE.MatchString(id) {
		writeError(w, http.StatusNotFound, "这个角色不存在或已被删除。")
		return
	}
	deleted, err := s.DB.DeleteUserPreset(r.Context(), user.ID, id)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "角色服务暂不可用，请稍后重试。")
		return
	}
	if !deleted {
		writeError(w, http.StatusNotFound, "这个角色不存在或已被删除。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
