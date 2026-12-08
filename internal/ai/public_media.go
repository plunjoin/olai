package ai

import (
	"regexp"
	"strings"
)

const ServiceError = "创作服务暂时无法完成请求，请稍后重试。"

type MediaOutput struct {
	URL       string `json:"url,omitempty"`
	Base64    string `json:"base64,omitempty"`
	Mime      string `json:"mime"`
	CoverURL  string `json:"cover_url,omitempty"`
	CoverMime string `json:"cover_mime,omitempty"`
}

func mapValue(value any, key string) any {
	if m, ok := value.(map[string]any); ok {
		return m[key]
	}
	return nil
}

func stringValue(value any) string {
	s, _ := value.(string)
	return s
}

func arrayValue(value any) []any {
	list, _ := value.([]any)
	return list
}

var (
	markdownImageRE = regexp.MustCompile(`!\[([^\]]*)\]\(([^)]+)\)`)
	dataImageRE     = regexp.MustCompile(`data:(image/[a-zA-Z0-9.+_-]+);base64,([A-Za-z0-9+/=]+)`)
	plainImageRE    = regexp.MustCompile(`(?i)https?://[^\s<>"')]+?\.(?:png|jpe?g|webp|gif|svg)(?:\?[^\s<>"')]*)?`)
	dataAudioRE     = regexp.MustCompile(`data:(audio/[a-zA-Z0-9.+;=_-]+);base64,([A-Za-z0-9+/=]+)`)
	audioLinkRE     = regexp.MustCompile(`(?i)^https?://[^\s<>"')]+?\.(?:mp3|wav|ogg|aac|m4a|flac)(?:\?[^\s<>"')]*)?`)
	plainAudioRE    = regexp.MustCompile(`(?i)https?://[^\s<>"')]+?\.(?:mp3|wav|ogg|aac|m4a|flac)(?:\?[^\s<>"')]*)?`)
	videoContentRE  = regexp.MustCompile(`(?i)!\[[^\]]*\]\(([^)]+)\)|(?:https?://[^\s<>"')]+\.(?:mp4|webm|mov)(?:\?[^\s<>"')]*)?)|(?:data:video/[\w.+-]+;base64,[A-Za-z0-9+/=]+)`)
	videoDataRE     = regexp.MustCompile(`(?i)^data:(video/[\w.+-]+);base64,(.+)$`)
	httpPrefixRE    = regexp.MustCompile(`(?i)^https?://`)
)

func ExtractImagesFromContent(content string) []MediaOutput {
	var results []MediaOutput
	matched := map[string]bool{}
	for _, match := range markdownImageRE.FindAllStringSubmatch(content, -1) {
		link := strings.TrimSpace(match[2])
		matched[link] = true
		if strings.HasPrefix(link, "data:") {
			comma := strings.Index(link, ",")
			if comma < 0 {
				continue
			}
			meta := link[5:comma]
			base64 := strings.Join(strings.Fields(link[comma+1:]), "")
			mime := "image/png"
			if m := regexp.MustCompile(`^(image/[a-zA-Z0-9.+_-]+)`).FindStringSubmatch(meta); m != nil {
				mime = m[1]
			}
			results = append(results, MediaOutput{Base64: base64, Mime: mime})
		} else if httpPrefixRE.MatchString(link) {
			results = append(results, MediaOutput{URL: link, Mime: "image/png"})
		}
	}
	if len(results) == 0 {
		for _, match := range dataImageRE.FindAllStringSubmatch(content, -1) {
			results = append(results, MediaOutput{Base64: strings.Join(strings.Fields(match[2]), ""), Mime: match[1]})
		}
	}
	if len(results) == 0 {
		for _, match := range plainImageRE.FindAllString(content, -1) {
			if !matched[match] {
				results = append(results, MediaOutput{URL: match, Mime: "image/png"})
			}
		}
	}
	return results
}

func ExtractAudiosFromContent(content string) []MediaOutput {
	var results []MediaOutput
	matched := map[string]bool{}
	for _, match := range markdownImageRE.FindAllStringSubmatch(content, -1) {
		link := strings.TrimSpace(match[2])
		matched[link] = true
		if strings.HasPrefix(link, "data:audio/") {
			comma := strings.Index(link, ",")
			if comma < 0 {
				continue
			}
			base64 := strings.Join(strings.Fields(link[comma+1:]), "")
			mime := strings.TrimSuffix(link[5:comma], ";base64")
			results = append(results, MediaOutput{Base64: base64, Mime: mime})
		} else if audioLinkRE.MatchString(link) {
			results = append(results, MediaOutput{URL: link, Mime: "audio/mpeg"})
		}
	}
	if len(results) == 0 {
		for _, match := range dataAudioRE.FindAllStringSubmatch(content, -1) {
			results = append(results, MediaOutput{Base64: strings.Join(strings.Fields(match[2]), ""), Mime: match[1]})
		}
	}
	if len(results) == 0 {
		for _, match := range plainAudioRE.FindAllString(content, -1) {
			if !matched[match] {
				results = append(results, MediaOutput{URL: match, Mime: "audio/mpeg"})
			}
		}
	}
	return results
}

func ExtractVideosFromContent(content string) []MediaOutput {
	var results []MediaOutput
	for _, match := range videoContentRE.FindAllStringSubmatch(content, -1) {
		link := match[1]
		if link == "" {
			link = match[0]
		}
		if !httpPrefixRE.MatchString(link) && !strings.HasPrefix(link, "data:video/") {
			continue
		}
		if data := videoDataRE.FindStringSubmatch(link); data != nil {
			results = append(results, MediaOutput{Base64: data[2], Mime: data[1]})
			continue
		}
		mime := "video/mp4"
		if regexp.MustCompile(`(?i)\.webm(?:\?|$)`).MatchString(link) {
			mime = "video/webm"
		}
		results = append(results, MediaOutput{URL: link, Mime: mime})
	}
	return results
}

// attachMusicCover copies the first extracted image onto the first audio clip.
// Flow Music chat/markdown replies often put the cover before the audio link.
func attachMusicCover(audios, images []MediaOutput) []MediaOutput {
	if len(audios) == 0 || len(images) == 0 {
		return audios
	}
	var cover MediaOutput
	found := false
	for _, image := range images {
		// Markdown extractors may also see the audio clip as ![audio](….m4a).
		if image.URL != "" && audioLinkRE.MatchString(image.URL) {
			continue
		}
		if image.URL == "" && image.Base64 == "" {
			continue
		}
		if image.Mime != "" && !strings.HasPrefix(strings.ToLower(image.Mime), "image/") {
			continue
		}
		cover = image
		found = true
		break
	}
	if !found {
		return audios
	}
	if cover.URL != "" {
		audios[0].CoverURL = cover.URL
	} else {
		audios[0].CoverURL = "data:" + cover.Mime + ";base64," + cover.Base64
	}
	audios[0].CoverMime = cover.Mime
	if audios[0].CoverMime == "" {
		audios[0].CoverMime = mimeFromImageURL(audios[0].CoverURL)
	}
	return audios
}

func MediaOutputs(value any, kind string) []MediaOutput {
	if value == nil {
		return nil
	}
	if (kind == "image" || kind == "video") && arrayValue(mapValue(value, "steps")) != nil {
		var out []MediaOutput
		for _, rawStep := range arrayValue(mapValue(value, "steps")) {
			if stringValue(mapValue(rawStep, "type")) != "model_output" {
				continue
			}
			for _, part := range arrayValue(mapValue(rawStep, "content")) {
				if stringValue(mapValue(part, "type")) != kind {
					continue
				}
				data := stringValue(mapValue(part, "data"))
				uri := stringValue(mapValue(part, "uri"))
				if data == "" && uri == "" {
					continue
				}
				mime := stringValue(mapValue(part, "mime_type"))
				if mime == "" {
					if kind == "video" {
						mime = "video/mp4"
					} else {
						mime = "image/jpeg"
					}
				}
				out = append(out, MediaOutput{Base64: data, URL: uri, Mime: mime})
			}
		}
		return out
	}
	if choices := arrayValue(mapValue(value, "choices")); choices != nil {
		var out []MediaOutput
		for _, rawChoice := range choices {
			message := mapValue(rawChoice, "message")
			if message == nil {
				message = mapValue(rawChoice, "delta")
			}
			if kind == "image" {
				for _, image := range arrayValue(mapValue(message, "images")) {
					link := stringValue(mapValue(mapValue(image, "image_url"), "url"))
					if link == "" {
						link = stringValue(mapValue(image, "url"))
					}
					if link != "" {
						mime := stringValue(mapValue(image, "mime_type"))
						if mime == "" {
							mime = "image/png"
						}
						out = append(out, MediaOutput{URL: link, Mime: mime})
					}
				}
			}
			if kind == "music" {
				audio := mapValue(message, "audio")
				if data := stringValue(mapValue(audio, "data")); data != "" {
					format := stringValue(mapValue(audio, "format"))
					if format == "" {
						format = "wav"
					}
					mime := stringValue(mapValue(audio, "mime_type"))
					if mime == "" {
						if format == "mp3" {
							mime = "audio/mpeg"
						} else {
							mime = "audio/" + format
						}
					}
					out = append(out, MediaOutput{Base64: data, Mime: mime})
				}
			}
			if kind == "video" {
				for _, video := range arrayValue(mapValue(message, "videos")) {
					link := stringValue(mapValue(mapValue(video, "video_url"), "url"))
					if link == "" {
						link = stringValue(mapValue(video, "url"))
					}
					if link != "" {
						mime := stringValue(mapValue(video, "mime_type"))
						if mime == "" {
							mime = "video/mp4"
						}
						out = append(out, MediaOutput{URL: link, Mime: mime})
					}
				}
			}
			content := mapValue(message, "content")
			if content == nil {
				content = mapValue(rawChoice, "delta")
				content = mapValue(content, "content")
			}
			if text, ok := content.(string); ok {
				switch kind {
				case "image":
					out = append(out, ExtractImagesFromContent(text)...)
				case "video":
					out = append(out, ExtractVideosFromContent(text)...)
				default:
					out = append(out, attachMusicCover(ExtractAudiosFromContent(text), ExtractImagesFromContent(text))...)
				}
			} else if parts := arrayValue(content); parts != nil {
				var partAudios []MediaOutput
				var partImages []MediaOutput
				for _, part := range parts {
					if partText := stringValue(mapValue(part, "text")); partText != "" {
						switch kind {
						case "image":
							out = append(out, ExtractImagesFromContent(partText)...)
						case "video":
							out = append(out, ExtractVideosFromContent(partText)...)
						default:
							partAudios = append(partAudios, ExtractAudiosFromContent(partText)...)
							partImages = append(partImages, ExtractImagesFromContent(partText)...)
						}
					} else if kind == "image" {
						if link := stringValue(mapValue(mapValue(part, "image_url"), "url")); link != "" {
							out = append(out, MediaOutput{URL: link, Mime: "image/png"})
						}
					} else if kind == "video" {
						if link := stringValue(mapValue(mapValue(part, "video_url"), "url")); link != "" {
							out = append(out, MediaOutput{URL: link, Mime: "video/mp4"})
						}
					} else if kind == "music" {
						if link := stringValue(mapValue(mapValue(part, "image_url"), "url")); link != "" {
							partImages = append(partImages, MediaOutput{URL: link, Mime: "image/png"})
						}
					}
				}
				if kind == "music" || kind == "" {
					out = append(out, attachMusicCover(partAudios, partImages)...)
				}
			}
			if kind == "music" {
				var covers []MediaOutput
				for _, image := range arrayValue(mapValue(message, "images")) {
					link := stringValue(mapValue(mapValue(image, "image_url"), "url"))
					if link == "" {
						link = stringValue(mapValue(image, "url"))
					}
					if link == "" {
						continue
					}
					mime := stringValue(mapValue(image, "mime_type"))
					if mime == "" {
						mime = mimeFromImageURL(link)
					}
					covers = append(covers, MediaOutput{URL: link, Mime: mime})
				}
				if len(covers) > 0 {
					for i := range out {
						if out[i].CoverURL == "" {
							out[i].CoverURL = covers[0].URL
							out[i].CoverMime = covers[0].Mime
							break
						}
					}
				}
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	rows := arrayValue(mapValue(value, "data"))
	if rows == nil {
		rows = arrayValue(mapValue(value, "output"))
	}
	if rows == nil {
		output := mapValue(value, "output")
		if output == nil {
			output = value
		}
		rows = []any{output}
	}
	var out []MediaOutput
	for _, row := range rows {
		var item MediaOutput
		if text, ok := row.(string); ok {
			item.URL = text
		} else {
			item.URL = firstString(mapValue(row, "url"), mapValue(row, "video_url"), mapValue(row, "audio_url"), mapValue(row, "wav_url"), mapValue(row, "image_url"), mapValue(mapValue(row, "audio"), "url"))
			item.Base64 = firstString(mapValue(row, "b64_json"), mapValue(row, "video_base64"), mapValue(row, "audio_base64"), mapValue(mapValue(row, "audio"), "data"))
			item.Mime = stringValue(mapValue(row, "mime_type"))
			// Flow Music clips carry a companion cover in image_url alongside the audio.
			if kind == "music" {
				if cover := stringValue(mapValue(row, "image_url")); cover != "" && cover != item.URL {
					item.CoverURL = cover
					item.CoverMime = mimeFromImageURL(cover)
				}
			}
		}
		if item.Mime == "" {
			switch kind {
			case "image":
				item.Mime = "image/png"
			case "video":
				item.Mime = "video/mp4"
			default:
				item.Mime = mimeFromMediaURL(item.URL)
			}
		}
		if item.URL != "" || item.Base64 != "" {
			out = append(out, item)
		}
	}
	return out
}

// mimeFromMediaURL recovers the container from a Flow Music clip address. The
// gateway's audio_url is m4a (audio/mp4) and its wav_url is lossless WAV;
// guessing audio/mpeg would make the browser reject the file.
func mimeFromMediaURL(link string) string {
	path := strings.ToLower(strings.SplitN(link, "?", 2)[0])
	switch {
	case strings.HasSuffix(path, ".m4a") || strings.HasSuffix(path, ".mp4"):
		return "audio/mp4"
	case strings.HasSuffix(path, ".wav"):
		return "audio/wav"
	case strings.HasSuffix(path, ".aac"):
		return "audio/aac"
	case strings.HasSuffix(path, ".flac"):
		return "audio/flac"
	case strings.HasSuffix(path, ".ogg"):
		return "audio/ogg"
	default:
		return "audio/mpeg"
	}
}

func mimeFromImageURL(link string) string {
	path := strings.ToLower(strings.SplitN(link, "?", 2)[0])
	switch {
	case strings.HasSuffix(path, ".jpg"), strings.HasSuffix(path, ".jpeg"):
		return "image/jpeg"
	case strings.HasSuffix(path, ".webp"):
		return "image/webp"
	case strings.HasSuffix(path, ".gif"):
		return "image/gif"
	case strings.HasSuffix(path, ".svg"):
		return "image/svg+xml"
	default:
		return "image/png"
	}
}

func firstString(values ...any) string {
	for _, value := range values {
		if s, ok := value.(string); ok && s != "" {
			return s
		}
	}
	return ""
}
