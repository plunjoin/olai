package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strconv"

	"olai/internal/ai"
	"olai/internal/httpx"
	"olai/internal/media"
)

const maxProxyBody = 64 * 1024 * 1024

var (
	taskIDPattern = regexp.MustCompile(`^job_[a-zA-Z0-9_-]+$`)
	videoPathRE   = regexp.MustCompile(`^/api/videos/([^/]+)(/content)?$`)
)

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	// Public, non-secret capability flags let the SPA render the same entry
	// gates the previous server-rendered pages applied.
	videoModes := map[string]string{}
	if catalog, err := s.Models.PublicCatalog(r.Context()); err == nil {
		for _, model := range catalog.Models {
			if model.Kind != "video" {
				continue
			}
			videoModes[model.ID] = s.AI.VideoMode(s.AI.ServerModel("video"))
			if choice, resolveErr := s.Models.Resolve(r.Context(), model.ID, "video"); resolveErr == nil && choice != nil {
				videoModes[model.ID] = s.AI.VideoMode(choice.UpstreamID)
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ready":             s.AI.Ready(),
		"imageMode":         s.Settings.Get("AI_IMAGE_API_MODE"),
		"audioMode":         s.Settings.Get("AI_AUDIO_API_MODE"),
		"videoMode":         s.AI.VideoMode(s.AI.ServerModel("video")),
		"videoModeForModel": videoModes,
		"shortFilm":         s.Settings.Get("AI_SHORT_FILM") == "true",
		"ecommerceCanvas":   s.Settings.Get("AI_ECOMMERCE_CANVAS") == "true",
		"githubLogin":       s.githubLoginEnabled(),
		"googleLogin":       s.googleLoginEnabled(),
		"mediaStorage":      s.mediaStorage(),
	})
}

type chargedPoints struct {
	userID string
	cost   int
	ref    string
	// chatHundredths marks a chat charge billed through the fractional
	// accumulator instead of ChargePoints.
	chatHundredths int64
}

func (s *Server) refundGeneration(ctx context.Context, reserveKey string, charged *chargedPoints) {
	if reserveKey != "" {
		_ = s.DB.Refund(ctx, reserveKey)
	}
	if charged != nil {
		if charged.chatHundredths > 0 {
			_ = s.DB.RefundChatPoints(ctx, charged.userID, charged.ref)
			return
		}
		_ = s.DB.CreditPoints(ctx, charged.userID, int64(charged.cost), "refund", charged.ref, "", int64(s.Pricing.SignupBonus()))
	}
}

func fallbackPayload(fallback *ai.GenerationFallback) map[string]any {
	if fallback == nil {
		return nil
	}
	return fallback.Payload
}

func streamRequested(payload map[string]any) bool {
	value, ok := payload["stream"].(bool)
	return ok && value
}

func generationReserveKey(owner, kind string, dayStart int64) string {
	return httpx.Hash("gen:" + owner + ":" + kind + ":" + strconv.FormatInt(dayStart, 10))
}

func (s *Server) proxyError(w http.ResponseWriter, err error, upstreamStarted bool, ctx context.Context, r *http.Request) {
	var input *ai.InputError
	if errors.As(err, &input) {
		status := http.StatusBadRequest
		if input.Message == "视频任务不存在。" {
			status = http.StatusNotFound
		}
		writeError(w, status, input.Message)
		return
	}
	var clientErr *httpx.ClientIPError
	if errors.As(err, &clientErr) {
		writeError(w, http.StatusBadRequest, clientErr.Message)
		return
	}
	var mediaErr *media.Error
	if errors.As(err, &mediaErr) {
		media.WriteFailure(w, mediaErr, r.Method == http.MethodHead)
		return
	}
	if !upstreamStarted {
		writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
		return
	}
	switch {
	case ctx.Err() == context.DeadlineExceeded:
		logProxyFailure(r, "timeout", err)
		writeError(w, http.StatusBadGateway, "创作请求超时，请稍后重试。")
	case r.Context().Err() != nil:
		writeError(w, http.StatusBadGateway, "请求已停止。")
	default:
		logProxyFailure(r, "response", err)
		writeError(w, http.StatusBadGateway, "创作服务暂时无法完成请求，请稍后重试。")
	}
}

var logURLRE = regexp.MustCompile(`(?i)\b(https?://[^/\s"'?#]+)[^\s"']*`)

// logProxyFailure records why a creation request ended in the generic 502, so
// the cause is visible in the container log. URLs are cut to their host because
// generated media links may be signed; the browser still sees only the generic
// message.
func logProxyFailure(r *http.Request, stage string, err error) {
	message := "<nil>"
	if err != nil {
		message = err.Error()
	}
	message = logURLRE.ReplaceAllString(message, "$1/…")
	if len(message) > 500 {
		message = message[:500] + "…"
	}
	log.Printf("proxy %s %s failed (%s): %s", r.Method, r.URL.Path, stage, message)
}

type flushWriter struct {
	w       http.ResponseWriter
	flusher http.Flusher
}

func (f *flushWriter) Write(p []byte) (int, error) {
	n, err := f.w.Write(p)
	if f.flusher != nil {
		f.flusher.Flush()
	}
	return n, err
}
