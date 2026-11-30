package ai

import (
	"olai/internal/prompt"
)

// buildImagePrompt 组装图片请求里给上游模型的描述文本。native 与 upstream
// 两条路径共用同一份措辞，避免改提示词时只改到一处；上游的 images/generations
// 接口不认识画幅与联想等级参数，因此这两项只写进 native 文本。
func buildImagePrompt(promptText, referenceNote, ratio, quality, effort string, count int, native bool) string {
	id := "media.image.upstream"
	if native {
		id = "media.image.native"
	}
	return prompt.Render(id, map[string]string{
		"prompt": promptText, "referenceNote": referenceNote, "ratio": ratio,
		"quality": quality, "effort": effort, "count": itoa(count),
	})
}
