// Package ai 组装上游请求、清洗公开响应，并保存所有服务端提示词。
package ai

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strings"

	"olai/internal/prompt"
	"olai/internal/settings"
)

var ServerModels = map[string]string{
	"chat":  "gemini-3.5-flash",
	"image": "gemini-3.1-flash-image",
	"video": "gemini-omni-1.1-flash",
	"music": "flowmusic-lyria-3.5",
}

// 系统提示词来自 internal/prompt 注册表，这里保留同名变量，调用方不用改。
var (
	PlatformSystemPrompt  = prompt.Must("chat.platform")
	DefaultSystemPrompt   = prompt.Must("chat.default")
	SongSystemPrompt      = prompt.Must("chat.song")
	AlignmentSystemPrompt = prompt.Must("chat.alignment")
)

type Manager struct{ Settings *settings.Manager }

func (m *Manager) Env(name string) string { return m.Settings.Get(name) }

func (m *Manager) ServerModel(kind string) string {
	if value := m.Settings.Get("AI_" + strings.ToUpper(kind) + "_MODEL"); value != "" {
		return value
	}
	return ServerModels[kind]
}

// OptimizeModel returns the model used to rewrite user prompts. It falls back
// to the default chat model so a deployment without a dedicated setting still
// gets working prompt optimization.
func (m *Manager) OptimizeModel() string {
	if value := m.Settings.Get("AI_OPTIMIZE_MODEL"); value != "" {
		return value
	}
	return m.ServerModel("chat")
}

func (m *Manager) Ready() bool {
	return m.Settings.Get("AI_API_KEY") != "" && m.Settings.Get("AI_API_BASE_URL") != ""
}

// VideoMode picks the upstream route for a video model.
//
// web2api keeps the two video protocols apart. AI Studio's Omni models
// (gemini-omni-*) return the clip inline from /v1/chat/completions, with the
// resolution as a top-level field. Everything else — AI Studio Veo and every
// Flow model, including Flow's own omni-1.x-flash — is a long task on
// /v1/videos. A model name merely containing "omni" is not enough to choose:
// Flow's omni-1.1-flash is a task model, so only the gemini-omni- prefix stays
// on the chat route, and AI_VIDEO_OMNI_ASYNC moves those onto the task route.
func (m *Manager) VideoMode(model string) string {
	lower := strings.ToLower(strings.TrimSpace(model))
	if strings.HasPrefix(lower, "gemini-omni") && m.Settings.Get("AI_VIDEO_OMNI_ASYNC") != "true" {
		return "chat"
	}
	return "task"
}

func (m *Manager) taskKey() []byte {
	sum := sha256.Sum256([]byte(m.Settings.Get("AI_API_KEY")))
	return sum[:]
}

var ErrInvalidTask = errors.New("invalid task")

func (m *Manager) EncodeTaskID(id string) (string, error) {
	block, err := aes.NewCipher(m.taskKey())
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	iv := make([]byte, 12)
	if _, err := rand.Read(iv); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nil, iv, []byte(id), nil)
	// Go's GCM appends the 16-byte tag to the ciphertext, matching iv|tag|data.
	out := append(iv, sealed...)
	return "job_" + base64.RawURLEncoding.EncodeToString(out), nil
}

func (m *Manager) DecodeTaskID(id string) (string, error) {
	if !strings.HasPrefix(id, "job_") {
		return "", ErrInvalidTask
	}
	bytes, err := base64.RawURLEncoding.DecodeString(id[4:])
	if err != nil || len(bytes) < 28 {
		return "", ErrInvalidTask
	}
	block, err := aes.NewCipher(m.taskKey())
	if err != nil {
		return "", ErrInvalidTask
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", ErrInvalidTask
	}
	plain, err := gcm.Open(nil, bytes[:12], bytes[12:], nil)
	if err != nil {
		return "", ErrInvalidTask
	}
	return string(plain), nil
}
