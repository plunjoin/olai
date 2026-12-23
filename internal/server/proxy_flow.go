package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"olai/internal/ai"
	"olai/internal/httpx"
	"olai/internal/media"
	"olai/internal/models"
	"olai/internal/secure"
	"olai/internal/store"
)

var presetPublicIDRE = regexp.MustCompile(`^prs_[a-f0-9]{24}$`)

// proxyContext carries one proxied request through parsing, quota, the upstream
// call and the response. The closures mutate reservedKey, charged and
// releaseSlot, which the handler's defers observe, so they stay fields.
type proxyContext struct {
	w            http.ResponseWriter
	r            *http.Request
	timeoutCtx   context.Context
	user         *store.SessionUser
	owner        string
	peerIP       string
	generation   *ai.GenerationRequest
	selection    *models.Choice
	usesPreset   []string
	upstreamPath string
	videoContent bool
	publicTaskID string
	reservedKey  string
	charged      *chargedPoints
	releaseSlot  func()
	refund       func()
	charge       func(userID string, cost int) (*int64, error)
}

func (s *Server) handleProxy(w http.ResponseWriter, r *http.Request) {
	// Flow Music holds the request until both song versions finish, which the
	// gateway documents as one to three minutes and asks clients to allow five.
	// The shared 180 second budget would refund a song that is still rendering.
	limit := 180 * time.Second
	if r.PathValue("kind") == "music" {
		limit = 360 * time.Second
	}
	timeoutCtx, cancel := context.WithTimeout(r.Context(), limit)
	defer cancel()
	pc := &proxyContext{w: w, r: r, timeoutCtx: timeoutCtx}
	defer func() {
		if pc.releaseSlot != nil {
			pc.releaseSlot()
		}
	}()
	pc.refund = func() {
		if pc.reservedKey != "" || pc.charged != nil {
			s.refundGeneration(context.Background(), pc.reservedKey, pc.charged)
			pc.reservedKey = ""
			pc.charged = nil
		}
	}
	pc.charge = func(userID string, cost int) (*int64, error) {
		if cost <= 0 {
			balance, err := s.DB.BalanceOf(pc.timeoutCtx, userID, int64(s.Pricing.SignupBonus()))
			return &balance, err
		}
		ref := secure.ID()
		balance, err := s.DB.ChargePoints(pc.timeoutCtx, userID, int64(cost), ref, int64(s.Pricing.SignupBonus()))
		if err != nil {
			return nil, err
		}
		if balance != nil {
			pc.charged = &chargedPoints{userID: userID, cost: cost, ref: ref}
		}
		return balance, nil
	}

	if !s.proxyRequest(pc) || !s.proxyQuota(pc) {
		return
	}

	// The portal records which model produced a work. Only the public alias is
	// exposed: a selected model carries it on the choice, and the server default
	// is matched to its catalog alias by upstream ID. The header is set on
	// successful generation responses only.
	modelLabel := ""
	if pc.generation != nil && pc.generation.Kind != "" {
		if pc.selection != nil {
			modelLabel = pc.selection.Alias
		} else {
			modelLabel = s.Models.AliasForUpstream(pc.timeoutCtx, models.Kind(pc.generation.Kind), s.AI.ServerModel(pc.generation.Kind))
		}
	}
	setModelHeader := func() {
		if label := strings.TrimSpace(modelLabel); label != "" {
			w.Header().Set("X-Olai-Model", url.PathEscape(label))
		}
	}

	upstream := s.proxyUpstream(pc)
	if upstream == nil {
		return
	}
	s.proxyRespond(pc, upstream, setModelHeader)
}

// proxyRequest resolves the route, checks origin and readiness, and builds the
// generation request. It reports whether the handler should continue.
func (s *Server) proxyRequest(pc *proxyContext) bool {
	w, r := pc.w, pc.r
	path := ""
	videoID := ""
	if r.URL.Path == "/api/chat/completions" {
		path = "chat/completions"
	} else if kind := r.PathValue("kind"); kind != "" {
		if kind != "image" && kind != "music" && kind != "video" {
			writeError(w, http.StatusNotFound, "接口路径或方法不受支持。")
			return false
		}
		path = "generate/" + kind
	} else if match := videoPathRE.FindStringSubmatch(r.URL.Path); match != nil {
		videoID = match[1]
		pc.videoContent = match[2] != ""
		if !taskIDPattern.MatchString(videoID) {
			writeError(w, http.StatusNotFound, "接口路径或方法不受支持。")
			return false
		}
		path = "videos/" + videoID
		if pc.videoContent {
			path += "/content"
		}
	} else {
		writeError(w, http.StatusNotFound, "接口路径或方法不受支持。")
		return false
	}
	if r.Method == http.MethodPost && videoID != "" || r.Method == http.MethodGet && videoID == "" {
		writeError(w, http.StatusMethodNotAllowed, "接口路径或方法不受支持。")
		return false
	}
	if (r.Method == http.MethodPost || r.Header.Get("Origin") != "") && !s.sameOrigin(r) {
		writeError(w, http.StatusForbidden, "不允许跨站调用。")
		return false
	}
	if !s.AI.Ready() {
		writeError(w, http.StatusServiceUnavailable, "创作服务尚未就绪，请联系服务提供方。")
		return false
	}

	user, err := s.Auth.CurrentUser(pc.timeoutCtx, r)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
		return false
	}
	peerIP, err := s.clientIP(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return false
	}
	// A multi-scene run can outlive a login change in another tab. Bind
	// each request to the same identity that confirmed the estimate.
	if expected := r.Header.Get("X-Olai-User"); expected != "" {
		if (user == nil && expected != "guest") || (user != nil && expected != user.ID) {
			writeError(w, http.StatusConflict, "账号已切换，请重新加载。")
			return false
		}
	}
	pc.user = user
	pc.peerIP = peerIP
	pc.owner = "ip:" + httpx.Hash(peerIP)
	if user != nil {
		pc.owner = "user:" + user.ID
	}
	ownsTask := func(id string) (string, error) {
		if !taskIDPattern.MatchString(id) {
			return "", &ai.InputError{Message: "视频任务不存在。"}
		}
		jobOwner, err := s.DB.VideoJobOwner(pc.timeoutCtx, id)
		if errors.Is(err, store.ErrNotFound) || (err == nil && jobOwner != pc.owner) {
			return "", &ai.InputError{Message: "视频任务不存在。"}
		}
		if err != nil {
			return "", err
		}
		internal, err := s.AI.DecodeTaskID(id)
		if err != nil {
			return "", &ai.InputError{Message: "视频任务不存在。"}
		}
		return internal, nil
	}

	pc.upstreamPath = path
	if videoID != "" {
		internal, err := ownsTask(videoID)
		if err != nil {
			s.proxyError(w, err, false, pc.timeoutCtx, r)
			return false
		}
		pc.upstreamPath = "videos/" + url.PathEscape(internal)
		if pc.videoContent {
			pc.upstreamPath += "/content"
		}
		pc.publicTaskID = videoID
		return true
	}

	input, err := readJSONObject(r, maxProxyBody)
	if err != nil {
		if errors.Is(err, errBodyTooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "请求内容过长。")
		} else {
			writeError(w, http.StatusBadRequest, "请求内容需要是有效的 JSON 对象。")
		}
		return false
	}
	// A browser-selected model only applies to ordinary chat and the three
	// generation kinds; internal workflow actions keep the server model.
	if modelID, ok := input["modelId"].(string); ok && modelID != "" {
		expected := models.Kind("")
		switch {
		case path == "chat/completions":
			if action, exists := input["action"]; !exists || action == "chat" {
				expected = models.KindChat
			}
		case path == "generate/image":
			expected = models.KindImage
		case path == "generate/music":
			expected = models.KindMusic
		case path == "generate/video":
			expected = models.KindVideo
		}
		if expected != "" {
			choice, err := s.Models.Resolve(pc.timeoutCtx, modelID, expected)
			if err != nil {
				writeError(w, http.StatusServiceUnavailable, "创作服务暂时无法完成请求，请稍后重试。")
				return false
			}
			if choice == nil {
				writeError(w, http.StatusBadRequest, "所选模型不可用，请刷新页面后重新选择。")
				return false
			}
			pc.selection = choice
		}
	}
	var chatCtx ai.ChatContext
	if path == "chat/completions" {
		action, _ := input["action"].(string)
		if action != "" && action != "chat" {
			if _, exists := input["presetId"]; exists {
				writeError(w, http.StatusBadRequest, "所选预设不可用，已改用默认角色。")
				return false
			}
		} else {
			presetID, _ := input["presetId"].(string)
			if presetID != "" && !presetPublicIDRE.MatchString(presetID) {
				writeError(w, http.StatusBadRequest, "所选预设不可用，已改用默认角色。")
				return false
			}
			if presetID != "" {
				var preset store.PromptPreset
				var err error
				if user != nil {
					preset, err = s.DB.UserPresetByPublicID(pc.timeoutCtx, user.ID, presetID)
				}
				if err != nil {
					preset, err = s.DB.PresetByPublicID(pc.timeoutCtx, presetID)
				}
				if err != nil || preset.Scope != store.PresetScopeChat || !preset.Enabled {
					writeError(w, http.StatusBadRequest, "所选预设不可用，已改用默认角色。")
					return false
				}
				if preset.OwnerID != "" && (user == nil || preset.OwnerID != user.ID) {
					writeError(w, http.StatusBadRequest, "所选预设不可用，已改用默认角色。")
					return false
				}
				chatCtx.Persona = preset.Prompt
				chatCtx.Redactable = preset.OwnerID == ""
			}
			if user != nil {
				chatCtx.Memories, _ = s.DB.ChatMemories(pc.timeoutCtx, user.ID)
			}
		}
	} else if _, exists := input["presetId"]; exists {
		writeError(w, http.StatusBadRequest, "所选预设不可用，已改用默认角色。")
		return false
	}
	generation, err := s.AI.Build(path, input, pc.selection, s.Pricing, chatCtx)
	if err != nil {
		s.proxyError(w, err, false, pc.timeoutCtx, r)
		return false
	}
	pc.generation = generation
	pc.usesPreset = generation.PrivatePrompts
	if extend, exists := input["extendFrom"]; exists {
		text, ok := extend.(string)
		if generation.Path != "videos" || !ok {
			writeError(w, http.StatusBadRequest, "视频延续参数无效。")
			return false
		}
		internal, err := ownsTask(text)
		if err != nil {
			s.proxyError(w, err, false, pc.timeoutCtx, r)
			return false
		}
		generation.Payload["extend_from"] = internal
	}
	pc.upstreamPath = generation.Path
	return true
}

// proxyQuota reserves the daily allowance and charges points. It reports
// whether the handler should continue.
func (s *Server) proxyQuota(pc *proxyContext) bool {
	w := pc.w
	generation := pc.generation
	if generation == nil {
		return true
	}
	if generation.Kind != "" {
		limit := s.dailyLimit(pc.user != nil)
		key := generationReserveKey(pc.owner, generation.Kind, s.dayStart(time.Now()))
		ok, err := s.DB.Reserve(pc.timeoutCtx, key, limit, s.dayStart(time.Now())+48*3_600_000)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
			return false
		}
		if !ok {
			label := map[string]string{"image": "图片", "music": "音乐", "video": "视频"}[generation.Kind]
			suffix := "登录后可使用账号额度。"
			if pc.user != nil {
				suffix = "请北京时间零点后再试。"
			}
			writeError(w, http.StatusTooManyRequests, "今日"+label+"生成额度已用完（每天 "+strconv.Itoa(limit)+" 次）。"+suffix)
			return false
		}
		pc.reservedKey = key
		if pc.user != nil && generation.Points > 0 {
			balance, err := pc.charge(pc.user.ID, generation.Points)
			if err != nil {
				pc.refund()
				writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
				return false
			}
			if balance == nil {
				pc.refund()
				writeError(w, http.StatusPaymentRequired, "积分不足：本次生成需要 "+strconv.Itoa(generation.Points)+" 积分。邀请好友注册可获得积分。")
				return false
			}
		}
		return true
	}

	limit := s.chatDailyLimit(pc.user != nil)
	if limit == 0 {
		writeError(w, http.StatusTooManyRequests, "对话功能已停用。")
		return false
	}
	now := time.Now().UnixMilli()
	rate := s.Settings.Int("CHAT_RATE_LIMIT", 30)
	if rate > 0 {
		ok, err := s.DB.Reserve(pc.timeoutCtx, httpx.Hash("chat-rate:"+pc.peerIP+":"+strconv.FormatInt(now/60_000, 10)), rate, now+120_000)
		if err != nil {
			writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
			return false
		}
		if !ok {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "对话请求过于频繁（每分钟最多 "+strconv.Itoa(rate)+" 条），请稍后再试。")
			return false
		}
	}
	concurrency := s.Settings.Int("CHAT_CONCURRENT_LIMIT", 20)
	slot, ok := s.acquireChatSlot(pc.peerIP, concurrency)
	if !ok {
		w.Header().Set("Retry-After", "10")
		writeError(w, http.StatusTooManyRequests, "同一 IP 同时进行的对话请求过多（最多 "+strconv.Itoa(concurrency)+" 个），请等待已有请求完成后再试。")
		return false
	}
	pc.releaseSlot = slot
	key := generationReserveKey(pc.owner, "chat", s.dayStart(time.Now()))
	ok, err := s.DB.Reserve(pc.timeoutCtx, key, limit, s.dayStart(time.Now())+48*3_600_000)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
		return false
	}
	if !ok {
		writeError(w, http.StatusTooManyRequests, "今日对话额度已用完（每天 "+strconv.Itoa(limit)+" 条），请北京时间零点后再试。")
		return false
	}
	pc.reservedKey = key
	if pc.user != nil && generation.ChatPointsHundredths > 0 {
		ref := secure.ID()
		balance, needed, err := s.DB.ChargeChatPoints(pc.timeoutCtx, pc.user.ID, int64(generation.ChatPointsHundredths), ref, int64(s.Pricing.SignupBonus()))
		if err != nil {
			pc.refund()
			writeError(w, http.StatusServiceUnavailable, "账号或额度服务暂不可用，请稍后重试。")
			return false
		}
		if balance == nil {
			pc.refund()
			writeError(w, http.StatusPaymentRequired, "积分不足：本次对话需要 "+strconv.FormatInt(needed, 10)+" 积分。")
			return false
		}
		pc.charged = &chargedPoints{userID: pc.user.ID, ref: ref, chatHundredths: int64(generation.ChatPointsHundredths)}
	}
	return true
}

// proxyUpstream calls the provider, retrying the fallback route for the two
// statuses that mean the primary route is unavailable. A nil response means the
// error was already written.
func (s *Server) proxyUpstream(pc *proxyContext) *http.Response {
	w, r := pc.w, pc.r
	gateway, err := s.AI.NewUpstream()
	if err != nil {
		pc.refund()
		s.proxyError(w, err, true, pc.timeoutCtx, r)
		return nil
	}
	send := func(target string, payload map[string]any) (*http.Response, error) {
		return gateway.Do(pc.timeoutCtx, r.Method, target, payload, "*/*")
	}
	var payload map[string]any
	if pc.generation != nil {
		payload = pc.generation.Payload
	}
	upstream, err := send(pc.upstreamPath, payload)
	if err != nil {
		pc.refund()
		s.proxyError(w, err, true, pc.timeoutCtx, r)
		return nil
	}
	if upstream.StatusCode >= 400 && pc.generation != nil && pc.generation.Fallback != nil &&
		(upstream.StatusCode == http.StatusNotFound || (pc.upstreamPath == "images/generations" && upstream.StatusCode == http.StatusBadGateway)) {
		_, _ = io.Copy(io.Discard, io.LimitReader(upstream.Body, 1<<20))
		upstream.Body.Close()
		upstream, err = send(pc.generation.Fallback.Path, pc.generation.Fallback.Payload)
		if err != nil {
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return nil
		}
	}
	if upstream.StatusCode < 200 || upstream.StatusCode > 299 {
		status := upstream.StatusCode
		_, _ = io.Copy(io.Discard, io.LimitReader(upstream.Body, 1<<20))
		upstream.Body.Close()
		pc.refund()
		if pc.releaseSlot != nil {
			pc.releaseSlot()
			pc.releaseSlot = nil
		}
		logProxyFailure(r, "upstream", fmt.Errorf("gateway %s returned HTTP %d", pc.upstreamPath, status))
		message := "创作服务暂时无法完成请求，请稍后重试。"
		if status == http.StatusTooManyRequests {
			message = "创作服务请求受限，请稍后重试。"
		}
		if status < 400 || status > 599 {
			status = http.StatusBadGateway
		}
		writeError(w, status, message)
		return nil
	}
	if pc.user != nil && pc.generation != nil {
		go s.maybeRewardInvite(pc.user.ID)
	}
	return upstream
}

// proxyRespond writes the provider response: a sanitized event stream, public
// JSON, or the media body persisted to storage.
func (s *Server) proxyRespond(pc *proxyContext, upstream *http.Response, setModelHeader func()) {
	w, r := pc.w, pc.r
	generation := pc.generation
	contentType := upstream.Header.Get("Content-Type")
	privatePrompts := append([]string{}, pc.usesPreset...)
	if generation != nil {
		for _, item := range []map[string]any{generation.Payload, fallbackPayload(generation.Fallback)} {
			if item == nil {
				continue
			}
			if promptText, ok := item["prompt"].(string); ok {
				privatePrompts = append(privatePrompts, promptText)
			}
			if input, ok := item["input"].(string); ok {
				privatePrompts = append(privatePrompts, input)
			}
		}
	}
	secrets := s.AI.PrivateValues(privatePrompts)
	lowerType := strings.ToLower(contentType)
	if strings.Contains(lowerType, "text/event-stream") {
		if generation == nil || generation.Kind != "" || !streamRequested(generation.Payload) || upstream.Body == nil {
			upstream.Body.Close()
			pc.refund()
			s.proxyError(w, errors.New("invalid stream response"), true, pc.timeoutCtx, r)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Accel-Buffering", "no")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(http.StatusOK)
		sanitized := ai.PublicSSE(upstream.Body, secrets)
		defer sanitized.Close()
		writer := &flushWriter{w: w}
		if flusher, ok := w.(http.Flusher); ok {
			writer.flusher = flusher
			flusher.Flush()
		}
		_, _ = io.Copy(writer, sanitized)
		return
	}
	if strings.Contains(lowerType, "json") {
		var value any
		err := json.NewDecoder(upstream.Body).Decode(&value)
		upstream.Body.Close()
		if err != nil {
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return
		}
		refundShortfall := func(result map[string]any) bool {
			if generation == nil || generation.Kind != "image" || generation.ExpectedImages <= 1 || result == nil {
				return false
			}
			delivered, ok := result["data"].([]any)
			if !ok || len(delivered) >= generation.ExpectedImages {
				return false
			}
			unit := generation.Points / generation.ExpectedImages
			if unit <= 0 || pc.charged == nil || pc.charged.cost != generation.Points {
				return false
			}
			s.DB.CreditPoints(context.Background(), pc.charged.userID, int64(unit*(generation.ExpectedImages-len(delivered))), "refund", pc.charged.ref, "", int64(s.Pricing.SignupBonus()))
			pc.charged.cost = unit * len(delivered)
			return true
		}
		if object, ok := value.(map[string]any); ok && object["error"] != nil {
			logProxyFailure(r, "upstream", errors.New("gateway returned an error object"))
			pc.refund()
			if pc.releaseSlot != nil {
				pc.releaseSlot()
				pc.releaseSlot = nil
			}
			writeError(w, http.StatusBadGateway, "创作服务暂时无法完成请求，请稍后重试。")
			return
		}
		if generation != nil && generation.Path == "videos" {
			object, _ := value.(map[string]any)
			internal, _ := object["id"].(string)
			if internal == "" || len(internal) > 2000 {
				pc.refund()
				s.proxyError(w, errors.New("invalid video response"), true, pc.timeoutCtx, r)
				return
			}
			encoded, err := s.AI.EncodeTaskID(internal)
			if err != nil {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
			pc.publicTaskID = encoded
			if err := s.DB.InsertVideoJob(pc.timeoutCtx, encoded, pc.owner); err != nil && !store.IsUniqueViolation(err) {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
		}
		var result map[string]any
		if generation != nil && generation.Kind != "" && pc.publicTaskID == "" && s.ossEnabled() {
			identity, err := s.Media.Identify(pc.timeoutCtx, w, r)
			if err != nil {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
			result, err = s.Media.PersistGeneratedJSON(pc.timeoutCtx, value, generation.Kind, identity)
			if err != nil {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
		} else if generation != nil && (generation.Kind == "music" || generation.Kind == "image") && pc.publicTaskID == "" && !s.ossEnabled() {
			// Without object storage the browser cannot fetch provider CDN URLs
			// (CSP connect-src 'self'). Inline the bytes so the client keeps working.
			result, err = s.Media.InlineGeneratedJSON(pc.timeoutCtx, value, generation.Kind)
			if err != nil {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
		} else {
			kind := ""
			if generation != nil {
				kind = generation.Kind
			}
			result, err = ai.PublicJSON(value, kind, secrets, pc.publicTaskID)
			if err != nil {
				pc.refund()
				s.proxyError(w, err, true, pc.timeoutCtx, r)
				return
			}
		}
		refundShortfall(result)
		if pc.releaseSlot != nil {
			pc.releaseSlot()
			pc.releaseSlot = nil
		}
		setModelHeader()
		writeJSON(w, upstream.StatusCode, result)
		return
	}

	expected := ""
	if generation != nil {
		switch generation.Kind {
		case "video":
			expected = "video/"
		case "image":
			expected = "image/"
		case "music":
			expected = "audio/"
		}
	}
	if pc.videoContent {
		expected = "video/"
	}
	lowerCT := strings.ToLower(strings.TrimSpace(strings.SplitN(contentType, ";", 2)[0]))
	if expected == "" || (!strings.HasPrefix(lowerCT, expected) && lowerCT != "application/octet-stream") {
		upstream.Body.Close()
		pc.refund()
		s.proxyError(w, errors.New("invalid media response"), true, pc.timeoutCtx, r)
		return
	}
	if ai.RedactText(contentType, secrets) != contentType {
		upstream.Body.Close()
		pc.refund()
		s.proxyError(w, errors.New("invalid media type"), true, pc.timeoutCtx, r)
		return
	}
	if s.ossEnabled() {
		identity, err := s.Media.Identify(pc.timeoutCtx, w, r)
		if err != nil {
			upstream.Body.Close()
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return
		}
		data, err := s.Media.ReadMediaBody(upstream.Body, upstream.ContentLength)
		upstream.Body.Close()
		if err != nil {
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return
		}
		mime := lowerCT
		if mime == "application/octet-stream" {
			switch expected {
			case "video/":
				mime = "video/mp4"
			case "image/":
				mime = "image/png"
			default:
				mime = "audio/mpeg"
			}
		}
		if expected == "audio/" {
			data, mime = media.NormalizeAudio(data, contentType)
		}
		if err := s.Media.ReserveBytes(pc.timeoutCtx, identity, int64(len(data))); err != nil {
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return
		}
		attachment := secure.ID()
		if pc.publicTaskID != "" {
			attachment = "video-" + httpx.Hash(pc.publicTaskID)
		}
		stored, err := s.Media.Store(pc.timeoutCtx, data, mime, attachment, identity)
		if err != nil {
			pc.refund()
			s.proxyError(w, err, true, pc.timeoutCtx, r)
			return
		}
		if pc.releaseSlot != nil {
			pc.releaseSlot()
			pc.releaseSlot = nil
		}
		if pc.videoContent {
			w.Header().Set("Content-Type", stored.Mime)
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Olai-Media-Url", "/api/media/"+stored.ID)
			w.WriteHeader(upstream.StatusCode)
			if r.Method != http.MethodHead {
				_, _ = w.Write(data)
			}
			return
		}
		setModelHeader()
		writeJSON(w, upstream.StatusCode, map[string]any{"data": []any{map[string]any{
			"url": "/api/media/" + stored.ID, "mime_type": stored.Mime,
		}}})
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	setModelHeader()
	w.WriteHeader(upstream.StatusCode)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, upstream.Body)
	}
	upstream.Body.Close()
}
