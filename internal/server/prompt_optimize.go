package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"olai/internal/ai"
	"olai/internal/httpx"
	"olai/internal/store"
)

const (
	optimizeTimeout     = 30 * time.Second
	optimizeInputRunes  = ai.OptimizeInputMaxRunes
	optimizeReplyRunes  = 2000
	optimizeMinuteLimit = 10
	optimizeDailyLimit  = 200
)

// handlePromptOptimize rewrites a user prompt into a richer prompt for the
// creation models. The rewrite is free but strictly rate limited: it reaches
// the model without charging points, so it must not become a free proxy for
// generation. The result is returned for the user to accept or discard —
// nothing is generated here.
func (s *Server) handlePromptOptimize(w http.ResponseWriter, r *http.Request) {
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	input, err := readJSONObject(r, 64*1024)
	if err != nil {
		writeError(w, http.StatusBadRequest, "请求内容无效。")
		return
	}
	kind, _ := input["kind"].(string)
	if !ai.ValidOptimizeKind(kind) {
		writeError(w, http.StatusBadRequest, "优化类型无效。")
		return
	}
	text, _ := input["text"].(string)
	text = strings.TrimSpace(text)
	if text == "" {
		writeError(w, http.StatusBadRequest, "缺少需要优化的提示词。")
		return
	}
	text = ai.ClampOptimizeInput(text, optimizeInputRunes)
	locale := requestLocale(r)
	if value, _ := input["locale"].(string); value == "en" || value == "zh-CN" {
		locale = value
	}
	style := ""
	if raw, exists := input["styleId"]; exists && raw != nil {
		styleID, ok := raw.(string)
		if !ok {
			writeError(w, http.StatusBadRequest, "优化风格无效。")
			return
		}
		styleID = strings.TrimSpace(styleID)
		if styleID != "" {
			scope, ok := optimizeStyleScope(kind)
			if !ok || !presetNameRE.MatchString(styleID) {
				writeError(w, http.StatusBadRequest, "优化风格无效。")
				return
			}
			preset, err := s.DB.PresetByPublicID(r.Context(), styleID)
			if err != nil || preset.Scope != scope || preset.OwnerID != "" || !preset.Enabled || strings.TrimSpace(preset.Prompt) == "" {
				writeError(w, http.StatusBadRequest, "优化风格无效。")
				return
			}
			style = strings.TrimSpace(preset.Prompt)
		}
	}
	if !s.AI.Ready() {
		writeError(w, http.StatusServiceUnavailable, "创作服务尚未就绪，请联系服务提供方。")
		return
	}
	if !s.optimizeAllowed(r) {
		writeError(w, http.StatusTooManyRequests, "提示词优化请求过于频繁，请稍后再试。")
		return
	}
	optimized, err := s.callOptimizeModel(r.Context(), kind, locale, text, style)
	if err != nil {
		log.Printf("提示词优化失败（%s）：%v", kind, err)
		writeError(w, http.StatusBadGateway, "提示词优化服务暂时无法完成请求，请稍后重试。")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"optimized": optimized})
}

func optimizeStyleScope(kind string) (string, bool) {
	switch kind {
	case "image":
		return store.PresetScopeImage, true
	case "video":
		return store.PresetScopeVideo, true
	case "music":
		return store.PresetScopeMusic, true
	default:
		return "", false
	}
}

// optimizeAllowed throttles prompt optimization per account (or guest IP). The
// endpoint costs nothing in points but still reaches the model, so it keeps
// both a per-minute and a per-day bucket. A limit of 0 disables that bucket.
func (s *Server) optimizeAllowed(r *http.Request) bool {
	if s.DB == nil {
		return false
	}
	owner := ""
	if user, err := s.currentUser(r); err == nil && user != nil {
		owner = "user:" + user.ID
	} else if ip, err := s.clientIP(r); err == nil {
		owner = "ip:" + httpx.Hash(ip)
	}
	if owner == "" {
		return false
	}
	ctx := r.Context()
	now := time.Now()
	minute := now.UnixMilli() / 60_000
	if limit := s.Settings.Int("OPTIMIZE_MINUTE_LIMIT", optimizeMinuteLimit); limit > 0 {
		ok, err := s.DB.Reserve(ctx, httpx.Hash("optimize:"+owner+":"+fmtInt(minute)), limit, now.UnixMilli()+120_000)
		if err != nil || !ok {
			return false
		}
	}
	dayStart := s.dayStart(now)
	if limit := s.Settings.Int("OPTIMIZE_DAILY_LIMIT", optimizeDailyLimit); limit > 0 {
		ok, err := s.DB.Reserve(ctx, httpx.Hash("optimize-day:"+owner+":"+fmtInt(dayStart)), limit, dayStart+48*3_600_000)
		if err != nil || !ok {
			return false
		}
	}
	return true
}

// callOptimizeModel asks the configured optimize model to rewrite one prompt.
// The reply is scrubbed of configured secrets but keeps ordinary words such as
// model names a user may legitimately mention in their prompt.
func (s *Server) callOptimizeModel(ctx context.Context, kind, locale, text, style string) (string, error) {
	upstream, err := s.AI.NewUpstream()
	if err != nil {
		return "", err
	}
	upstream.Timeout = optimizeTimeout
	content, err := upstream.Complete(ctx, s.AI.OptimizeModel(), ai.ChatOptions{
		System:      ai.OptimizeSystemPrompt(locale),
		User:        ai.BuildOptimizePrompt(kind, locale, text, style),
		Temperature: 0.6,
		MaxTokens:   optimizeReplyRunes,
	})
	if err != nil {
		return "", err
	}
	var private []string
	if style != "" {
		private = []string{style}
	}
	content = ai.RedactSecrets(content, s.AI.PrivateValues(private))
	optimized := ai.ParseOptimizedPrompt(content)
	if optimized == "" {
		return "", errors.New("上游没有返回有效提示词")
	}
	return optimized, nil
}
