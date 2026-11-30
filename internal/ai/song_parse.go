package ai

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

type SongSection struct {
	ID        string `json:"id"`
	Type      string `json:"type"`
	Direction string `json:"direction"`
	Lyrics    string `json:"lyrics"`
}

type Song struct {
	Title        string        `json:"title"`
	Style        string        `json:"style"`
	Instrumental bool          `json:"instrumental"`
	Sections     []SongSection `json:"sections"`
}

var sectionTypes = map[string]bool{"intro": true, "verse": true, "chorus": true, "bridge": true, "outro": true}

var ErrSong = errors.New("歌曲整理结果格式不完整，请重试。")

func truncateRunes(value string, max int) string {
	if utf8.RuneCountInString(value) <= max {
		return value
	}
	runes := []rune(value)
	return string(runes[:max])
}

var codeFenceStart = regexp.MustCompile(`(?i)^` + "```" + `(?:json)?\s*`)
var codeFenceEnd = regexp.MustCompile("\\s*```$")

func ParseSong(text string) (*Song, error) {
	cleaned := codeFenceEnd.ReplaceAllString(codeFenceStart.ReplaceAllString(strings.TrimSpace(text), ""), "")
	var value map[string]any
	if err := json.Unmarshal([]byte(cleaned), &value); err != nil {
		return nil, ErrSong
	}
	title, titleOK := value["title"].(string)
	style, styleOK := value["style"].(string)
	instrumental, instOK := value["instrumental"].(bool)
	sectionsRaw, sectionsOK := value["sections"].([]any)
	if !titleOK || !styleOK || !instOK || !sectionsOK || len(sectionsRaw) == 0 || len(sectionsRaw) > 30 {
		return nil, errors.New("歌曲整理结果缺少有效段落，请重试。")
	}
	song := &Song{Title: truncateRunes(title, 100), Style: truncateRunes(style, 2000), Instrumental: instrumental}
	for index, raw := range sectionsRaw {
		section, ok := raw.(map[string]any)
		if !ok {
			return nil, errors.New("歌曲段落格式不正确，请重试。")
		}
		kind, _ := section["type"].(string)
		direction, directionOK := section["direction"].(string)
		lyrics, lyricsOK := section["lyrics"].(string)
		if !sectionTypes[kind] || !directionOK || !lyricsOK {
			return nil, errors.New("歌曲段落格式不正确，请重试。")
		}
		if instrumental {
			lyrics = ""
		}
		song.Sections = append(song.Sections, SongSection{
			ID:        "section-" + itoa(index),
			Type:      kind,
			Direction: truncateRunes(direction, 2000),
			Lyrics:    truncateRunes(lyrics, 6000),
		})
	}
	return song, nil
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	var buf [12]byte
	i := len(buf)
	for value > 0 {
		i--
		buf[i] = byte('0' + value%10)
		value /= 10
	}
	return string(buf[i:])
}

func SongPrompt(song *Song) string {
	title := song.Title
	if title == "" {
		title = "未命名歌曲"
	}
	style := song.Style
	if style == "" {
		style = "自由创作"
	}
	vocal := "Create a complete song. Sing the lyrics exactly as written."
	if song.Instrumental {
		vocal = "Instrumental only. No vocals."
	}
	parts := []string{
		"Title: " + title,
		"Style: " + style,
		vocal,
	}
	for _, section := range song.Sections {
		var body strings.Builder
		body.WriteString("[" + section.Type + "]\n")
		if section.Direction != "" {
			body.WriteString("Direction: " + section.Direction + "\n")
		}
		if song.Instrumental {
			body.WriteString("(instrumental)")
		} else {
			body.WriteString(section.Lyrics)
		}
		parts = append(parts, body.String())
	}
	return strings.Join(parts, "\n\n")
}

// ---- workflow prompts ----
