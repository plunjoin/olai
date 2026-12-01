package ai

import (
	"encoding/json"
	"math"
	"regexp"
	"strings"

	"olai/internal/models"
	"olai/internal/pricing"
	"olai/internal/prompt"
)

// videoReferencePattern matches what /v1/videos accepts in image_urls: a data
// URI or an http(s) URL. A bare base64 blob is not a documented value.
var videoReferencePattern = regexp.MustCompile(`(?i)^(?:data:image/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}|https?://\S+)$`)

func (m *Manager) buildMedia(kind string, input map[string]any, choice *models.Choice, price *pricing.Manager) (*GenerationRequest, error) {
	promptText, err := text(input["prompt"], 100000)
	if err != nil {
		if input["prompt"] == nil {
			promptText = ""
		} else {
			return nil, err
		}
	}
	action := ""
	if value, ok := input["action"].(string); ok {
		action = value
	}
	if strings.HasPrefix(action, "workflow-") {
		elements, err := workflowInput(input)
		if err != nil {
			return nil, err
		}
		style, err := styleBible(input["styleBible"])
		if err != nil {
			return nil, err
		}
		if m.Settings.Get("AI_SHORT_FILM") != "true" {
			return nil, &InputError{Message: "此创作功能尚未开放。"}
		}
		switch {
		case action == "workflow-keyframe" && kind == "image":
			shot, err := shotInput(input["shot"])
			if err != nil {
				return nil, err
			}
			promptText = BuildKeyframePrompt(shot, style, elements)
		case action == "workflow-video" && kind == "video":
			shot, err := shotInput(input["shot"])
			if err != nil {
				return nil, err
			}
			promptText = BuildVideoPrompt(shot, style, optionalBool(input, "hasKeyframe"), elements)
		case action == "workflow-music" && kind == "music":
			script, err := text(input["script"], 50000)
			if err != nil {
				return nil, err
			}
			duration, err := number(input["duration"], 30, 1, 600)
			if err != nil {
				return nil, err
			}
			promptText = BuildMusicPrompt(script, style, duration)
		default:
			return nil, invalid()
		}
	} else if action == "cover" && kind == "image" {
		var song *Song
		if input["song"] != nil {
			encoded, err := json.Marshal(input["song"])
			if err == nil {
				song, _ = ParseSong(string(encoded))
			}
		}
		title := promptText
		musicStyle := "根据主题设计"
		lyrics := ""
		if song != nil {
			title = song.Title
			musicStyle = song.Style
			var parts []string
			for _, section := range song.Sections {
				parts = append(parts, section.Lyrics)
			}
			lyrics = strings.Join(parts, "\n")
		}
		inspiration := promptText
		if raw, ok := input["inspiration"].(string); ok {
			inspiration = raw
		}
		if raw, ok := input["lyrics"].(string); ok && lyrics == "" {
			lyrics = raw
		}
		if len(title) > 100 {
			title = truncateRunes(title, 100)
		}
		promptText = prompt.Render("workflow.cover", map[string]string{
			"title": title, "musicStyle": musicStyle,
			"inspiration": truncateRunes(inspiration, 3000), "lyrics": truncateRunes(lyrics, 3000),
		})
	} else if action != "" {
		return nil, invalid()
	}
	if strings.TrimSpace(promptText) == "" && input["song"] == nil {
		return nil, invalid()
	}
	switch kind {
	case "image":
		return m.buildImage(input, promptText, action, choice, price)
	case "music":
		return m.buildMusic(input, promptText, choice, price)
	default:
		return m.buildVideo(input, promptText, choice, price)
	}
}

func (m *Manager) buildImage(input map[string]any, promptText, action string, choice *models.Choice, price *pricing.Manager) (*GenerationRequest, error) {
	ratio := "auto"
	var err error
	if action == "cover" {
		ratio = "1:1"
	} else {
		raw := "auto"
		if input["aspectRatio"] != nil {
			if raw, err = text(input["aspectRatio"], 40); err != nil {
				return nil, err
			}
		}
		if ratio, err = normalizeRatio(raw); err != nil {
			return nil, err
		}
	}
	var selected *models.Choice
	if choice != nil && choice.Kind == models.KindImage {
		selected = choice
	}
	tiers := models.TiersForKind(models.KindImage)
	if selected != nil && len(selected.Tiers) > 0 {
		tiers = selected.Tiers
	}
	if selected != nil {
		if value, ok := input["imageSize"].(string); ok && !selected.SupportsTier(value) {
			return nil, &InputError{Message: "所选模型不支持该分辨率，请重新选择。"}
		}
	}
	quality, err := pick(input["imageSize"], tiers, preferredTier(tiers, "1K"))
	if err != nil {
		return nil, err
	}
	effort, err := pick(input["reasoningEffort"], []string{"minimal", "medium", "high"}, "medium")
	if err != nil {
		return nil, err
	}
	// Album covers are always a single image; a regular request may ask for up to four.
	count := 1
	if action != "cover" {
		requested, err := number(input["n"], 1, 1, 4)
		if err != nil {
			return nil, &InputError{Message: "一次最多生成 4 张图片。"}
		}
		count = int(requested)
	}
	var referenceImages []string
	if input["referenceImages"] != nil {
		raw, ok := input["referenceImages"].([]any)
		if !ok || len(raw) > 4 {
			return nil, invalid()
		}
		for _, item := range raw {
			url, err := text(item, 12*1024*1024)
			if err != nil || !referencePattern.MatchString(url) {
				return nil, invalid()
			}
			referenceImages = append(referenceImages, url)
		}
	}
	model := m.ServerModel("image")
	if selected != nil {
		model = selected.UpstreamID
	}
	referenceNote := ""
	if len(referenceImages) > 0 {
		referenceNote = prompt.Must("media.image.reference")
	}
	ratioNote := "自动，根据描述构图"
	if ratio != "auto" {
		ratioNote = ratio
	}
	nativeText := buildImagePrompt(promptText, referenceNote, ratioNote, "", effort, count, true)
	var nativeContent any = nativeText
	if len(referenceImages) > 0 {
		parts := []any{map[string]any{"type": "text", "text": nativeText}}
		for _, url := range referenceImages {
			parts = append(parts, map[string]any{"type": "image_url", "image_url": map[string]any{"url": url}})
		}
		nativeContent = parts
	}
	maxTokens := 2048
	if quality == "4K" {
		maxTokens = 8192
	} else if quality == "2K" {
		maxTokens = 4096
	}
	native := map[string]any{
		"model":    model,
		"messages": []any{map[string]any{"role": "user", "content": nativeContent}},
		"stream":   false, "image_size": quality, "max_tokens": maxTokens, "n": count,
	}
	size := imageDimensions(ratio, quality)
	upstreamPayload := map[string]any{
		"model": model, "prompt": buildImagePrompt(promptText, referenceNote, ratio, quality, effort, count, false),
		"n": count, "response_format": "b64_json",
	}
	if size != "" {
		upstreamPayload["size"] = size
	}
	if len(referenceImages) > 0 {
		upstreamPayload["image"] = referenceImages
	}
	points := price.ImageCost(quality) * count
	if selected != nil {
		points = models.Points(*selected, models.PointOptions{Quality: quality}, price) * count
	}
	mode := m.Settings.Get("AI_IMAGE_API_MODE")
	if mode == "" {
		mode = "auto"
	}
	if mode == "interactions" {
		var interactionInput any = nativeText
		if len(referenceImages) > 0 {
			parts := []any{map[string]any{"type": "text", "text": nativeText}}
			for _, url := range referenceImages {
				match := interactionImagePattern.FindStringSubmatch(url)
				if match == nil {
					return nil, invalid()
				}
				parts = append(parts, map[string]any{"type": "image", "mime_type": match[1], "data": match[2]})
			}
			interactionInput = parts
		}
		responseFormat := map[string]any{"type": "image", "image_size": quality, "delivery": "inline"}
		if interactionRatios[ratio] {
			responseFormat["aspect_ratio"] = ratio
		}
		return &GenerationRequest{Kind: "image", Points: points, ExpectedImages: count, Path: "interactions", Payload: map[string]any{
			"model": model, "input": interactionInput, "n": count, "response_format": responseFormat, "stream": false, "store": false,
		}}, nil
	}
	upstream := &GenerationFallback{Path: "images/generations", Payload: upstreamPayload}
	nativeRequest := &GenerationFallback{Path: "chat/completions", Payload: native}
	lowerModel := strings.ToLower(model)
	upstreamModel := regexp.MustCompile(`^(dall-e|flux|sd|stable-diffusion)`).MatchString(lowerModel)
	if mode == "upstream" || (mode == "auto" && upstreamModel) {
		req := &GenerationRequest{Kind: "image", Points: points, ExpectedImages: count, Path: upstream.Path, Payload: upstream.Payload}
		if mode == "auto" {
			req.Fallback = nativeRequest
		}
		return req, nil
	}
	req := &GenerationRequest{Kind: "image", Points: points, ExpectedImages: count, Path: nativeRequest.Path, Payload: nativeRequest.Payload}
	if mode == "auto" {
		req.Fallback = upstream
	}
	return req, nil
}
func (m *Manager) buildMusic(input map[string]any, promptText string, choice *models.Choice, price *pricing.Manager) (*GenerationRequest, error) {
	if input["song"] != nil {
		encoded, err := json.Marshal(input["song"])
		if err != nil {
			return nil, invalid()
		}
		song, err := ParseSong(string(encoded))
		if err != nil {
			return nil, &InputError{Message: err.Error()}
		}
		promptText = SongPrompt(song)
	}
	seconds, err := number(input["duration"], 120, 1, 600)
	if err != nil {
		return nil, err
	}
	duration := ""
	if input["duration"] != nil {
		duration = "\nTarget duration: " + itoa(int(seconds)) + " seconds."
	}
	var selected *models.Choice
	if choice != nil && choice.Kind == models.KindMusic {
		selected = choice
	}
	model := m.ServerModel("music")
	if selected != nil {
		model = selected.UpstreamID
	}
	points := price.MusicCost(seconds)
	if selected != nil {
		points = models.Points(*selected, models.PointOptions{Seconds: seconds}, price)
	}
	if m.Settings.Get("AI_AUDIO_API_MODE") == "upstream" {
		voice := "alloy"
		if input["voice"] != nil {
			if voice, err = text(input["voice"], 100); err != nil {
				return nil, err
			}
		}
		speed, err := number(input["speed"], 1, 0.25, 4)
		if err != nil {
			return nil, err
		}
		format, err := pick(input["responseFormat"], []string{"mp3", "wav", "opus", "aac", "flac", "pcm"}, "mp3")
		if err != nil {
			return nil, err
		}
		return &GenerationRequest{Kind: "music", Points: points, Path: "audio/speech", Payload: map[string]any{
			"model": model, "input": promptText, "voice": voice, "speed": speed, "response_format": format,
		}}, nil
	}
	return &GenerationRequest{Kind: "music", Points: points, Path: "chat/completions", Payload: map[string]any{
		"model": model, "messages": []any{map[string]any{"role": "user", "content": prompt.Render("media.music.chat", map[string]string{"prompt": promptText, "duration": duration})}}, "stream": false,
	}}, nil
}

func (m *Manager) buildVideo(input map[string]any, promptText string, choice *models.Choice, price *pricing.Manager) (*GenerationRequest, error) {
	options := map[string]any{}
	if input["options"] != nil {
		var err error
		if options, err = object(input["options"]); err != nil {
			return nil, err
		}
	}
	var selected *models.Choice
	if choice != nil && choice.Kind == models.KindVideo {
		selected = choice
	}
	resolutionRaw := ""
	if value, ok := options["resolution"].(string); ok {
		resolutionRaw = strings.ToLower(value)
	}
	if selected != nil && resolutionRaw != "" && !selected.SupportsTier(resolutionRaw) {
		return nil, &InputError{Message: "所选模型不支持该画质，请重新选择。"}
	}
	tiers := models.TiersForKind(models.KindVideo)
	if selected != nil && len(selected.Tiers) > 0 {
		tiers = selected.Tiers
	}
	resolution, err := pick(nilIfEmpty(resolutionRaw), tiers, preferredTier(tiers, "720p"))
	if err != nil {
		return nil, err
	}
	ratio, err := pick(options["aspect_ratio"], []string{"16:9", "9:16"}, "16:9")
	if err != nil {
		return nil, err
	}
	effort, err := pick(options["reasoning_effort"], []string{"minimal", "medium", "high"}, "medium")
	if err != nil {
		return nil, err
	}
	model := m.ServerModel("video")
	if selected != nil {
		model = selected.UpstreamID
	}
	pointsFor := func(seconds float64) int {
		if selected != nil {
			return models.Points(*selected, models.PointOptions{Resolution: resolution, Seconds: seconds}, price)
		}
		return price.VideoCost(resolution, seconds)
	}
	if m.VideoMode(model) == "chat" {
		seconds, err := number(options["seconds"], 4, 3, 10)
		if err != nil {
			return nil, err
		}
		if seconds != math.Trunc(seconds) || input["extendFrom"] != nil || input["inputReference"] != nil {
			return nil, invalid()
		}
		return &GenerationRequest{Kind: "video", Points: pointsFor(seconds), Path: "chat/completions", Payload: map[string]any{
			"model": model,
			"messages": []any{map[string]any{"role": "user", "content": prompt.Render("media.video.chat", map[string]string{
				"prompt": promptText, "seconds": itoa(int(seconds)), "ratio": ratio,
				"resolution": strings.ToUpper(resolution), "effort": effort,
			})}},
			"stream": false, "resolution": resolution,
		}}, nil
	}
	// /v1/videos takes the resolution tier itself ("720p", "4k"). Pixel sizes
	// such as "1280x720" are not a documented value and get ignored, so the
	// clip would come back at the model's default resolution. Orientation
	// travels separately as aspect_ratio.
	seconds, err := number(options["seconds"], 4, 3, 15)
	if err != nil {
		return nil, err
	}
	if seconds != math.Trunc(seconds) {
		return nil, invalid()
	}
	// AI Studio's veo-3.1-fast-generate-preview rejects 4k at 4 seconds
	// ("4k is not supported for a duration of 4 seconds") and accepts it at 8.
	// Only that model has the constraint documented.
	if resolution == "4k" && strings.Contains(strings.ToLower(model), "veo-3.1-fast-generate") && seconds < 8 {
		seconds = 8
	}
	payload := map[string]any{
		"model":        model,
		"prompt":       prompt.Render("media.video.task", map[string]string{"prompt": promptText, "effort": effort}),
		"seconds":      int(seconds),
		"aspect_ratio": ratio,
		"size":         resolution,
	}
	// Reference frames belong to Flow's image-to-video models and travel as
	// image_urls (a data URI or an http URL). The old input_reference field is
	// not part of the video schema, so the frame was silently dropped.
	if input["inputReference"] != nil {
		image, err := text(input["inputReference"], 20*1024*1024)
		if err != nil || !videoReferencePattern.MatchString(image) {
			return nil, invalid()
		}
		payload["image_urls"] = []string{image}
	}
	return &GenerationRequest{Kind: "video", Points: pointsFor(seconds), Path: "videos", Payload: payload}, nil
}
