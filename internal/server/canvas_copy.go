package server

import (
	"context"
	"encoding/json/v2"
	"errors"
	"log"
	"net/http"
	"strings"
	"unicode/utf8"

	"olai/internal/ai"
)

// 可留空的三项也必须是字符串，用指针区分空串和缺失/null。
type canvasCopyBrief struct {
	Product       string  `json:"product"`
	SellingPoints *string `json:"sellingPoints"`
	Audience      *string `json:"audience"`
	Platform      string  `json:"platform"`
	Tone          *string `json:"tone"`
	Locale        string  `json:"locale"`
}

func (b canvasCopyBrief) valid() bool {
	return strings.TrimSpace(b.Product) != "" && utf8.RuneCountInString(b.Product) <= 120 &&
		b.SellingPoints != nil && utf8.RuneCountInString(*b.SellingPoints) <= 800 &&
		b.Audience != nil && utf8.RuneCountInString(*b.Audience) <= 240 &&
		b.Tone != nil && utf8.RuneCountInString(*b.Tone) <= 80 &&
		(b.Platform == "instagram" || b.Platform == "xiaohongshu" || b.Platform == "generic") &&
		(b.Locale == "zh-CN" || b.Locale == "en")
}

func (s *Server) handleCanvasCopy(w http.ResponseWriter, r *http.Request) {
	if !s.Settings.Bool("AI_ECOMMERCE_CANVAS") {
		writeError(w, http.StatusNotFound, "接口路径或方法不受支持。")
		return
	}
	if !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return
	}
	data, ok := readBody(r, 64*1024)
	var brief canvasCopyBrief
	if !ok || json.Unmarshal(data, &brief, json.RejectUnknownMembers(true)) != nil || !brief.valid() {
		writeError(w, http.StatusBadRequest, "营销简报内容无效。")
		return
	}
	if !s.AI.Ready() {
		writeError(w, http.StatusServiceUnavailable, "创作服务尚未就绪，请联系服务提供方。")
		return
	}
	// 不扣积分，与提示词优化共用账户或访客 IP 的分钟和每日额度。
	if !s.optimizeAllowed(r) {
		writeError(w, http.StatusTooManyRequests, "营销文案请求过于频繁，请稍后再试。")
		return
	}
	result, err := s.callCanvasCopyModel(r.Context(), brief)
	if err != nil {
		log.Printf("营销文案生成失败：%v", err)
		writeError(w, http.StatusBadGateway, "营销文案服务暂时无法完成请求，请稍后重试。")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) callCanvasCopyModel(ctx context.Context, brief canvasCopyBrief) (*ai.CanvasCopyResult, error) {
	upstream, err := s.AI.NewUpstream()
	if err != nil {
		return nil, err
	}
	upstream.Timeout = optimizeTimeout
	material, err := json.Marshal(brief)
	if err != nil {
		return nil, err
	}
	system := ai.CanvasCopySystemPrompt(brief.Platform, brief.Locale)
	content, err := upstream.Complete(ctx, s.AI.OptimizeModel(), ai.ChatOptions{
		System:      system,
		User:        string(material),
		Temperature: 0.6,
		MaxTokens:   4096,
	})
	if err != nil {
		return nil, err
	}
	result := ai.ParseCanvasCopies(content, brief.Platform, s.AI.PrivateValues([]string{system}))
	if result == nil {
		return nil, errors.New("上游返回的营销文案格式无效")
	}
	return result, nil
}
