package server

import (
	"net/http"
	"time"

	"olai/internal/httpx"
)

// A batch may use several daily slots but costs points per image. This is a
// read-only estimate; the generation proxy still authorizes each actual call.
func (s *Server) handleCanvasQuota(w http.ResponseWriter, r *http.Request) {
	if !s.Settings.Bool("AI_ECOMMERCE_CANVAS") {
		writeError(w, http.StatusNotFound, "接口路径或方法不受支持。")
		return
	}
	ctx := r.Context()
	user, err := s.Auth.CurrentUser(ctx, r)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
		return
	}
	ip, err := s.clientIP(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	owner, identity := "ip:"+httpx.Hash(ip), "guest"
	var balance int64
	if user != nil {
		owner, identity = "user:"+user.ID, user.ID
		balance, err = s.DB.BalanceOf(ctx, user.ID, int64(s.Pricing.SignupBonus()))
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "积分服务暂不可用，请稍后重试。")
			return
		}
	}
	if r.Header.Get("X-Olai-User") != identity {
		writeError(w, http.StatusConflict, "账号已切换，请重新加载。")
		return
	}
	used, err := s.DB.Usage(ctx, generationReserveKey(owner, "image", s.dayStart(time.Now())))
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"remaining": max(0, s.dailyLimit(user != nil)-used),
		"points":    balance,
		"prices":    s.Pricing.Public().Image,
	})
}
