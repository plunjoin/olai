// Package prompt 保存所有服务端提示词模板。每个模板有稳定的 ID 和版本号，
// 文本放在 templates/ 下，按 <id>.v<version>.tmpl 命名，启动时一次性加载校验。
package prompt

import (
	"embed"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

//go:embed templates/*.tmpl
var templateFiles embed.FS

// Template 是一份带稳定 ID 与版本号的提示词文本。
type Template struct {
	ID      string
	Version int
	Text    string
}

var (
	templateNameRE = regexp.MustCompile(`^(.+)\.v(\d+)\.tmpl$`)
	placeholderRE  = regexp.MustCompile(`\{\{[a-zA-Z][a-zA-Z0-9]*\}\}`)

	registry  map[string]Template
	loadError error
)

func init() {
	registry = map[string]Template{}
	entries, err := fs.ReadDir(templateFiles, "templates")
	if err != nil {
		loadError = fmt.Errorf("prompt: 读取模板目录失败：%w", err)
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		match := templateNameRE.FindStringSubmatch(entry.Name())
		if match == nil {
			loadError = fmt.Errorf("prompt: 模板文件名不符合 <id>.v<version>.tmpl：%s", entry.Name())
			return
		}
		id := match[1]
		if _, exists := registry[id]; exists {
			loadError = fmt.Errorf("prompt: 模板 ID 重复：%s", id)
			return
		}
		version, err := strconv.Atoi(match[2])
		if err != nil || version < 1 {
			loadError = fmt.Errorf("prompt: 模板版本号无效：%s", entry.Name())
			return
		}
		body, err := fs.ReadFile(templateFiles, path.Join("templates", entry.Name()))
		if err != nil {
			loadError = fmt.Errorf("prompt: 读取模板 %s 失败：%w", entry.Name(), err)
			return
		}
		text := strings.TrimRight(string(body), "\r\n")
		if strings.TrimSpace(text) == "" {
			loadError = fmt.Errorf("prompt: 模板内容为空：%s", entry.Name())
			return
		}
		registry[id] = Template{ID: id, Version: version, Text: text}
	}
	if len(registry) == 0 {
		loadError = fmt.Errorf("prompt: 没有加载到任何模板")
	}
}

// Err 返回启动时的模板加载错误：文件名不合规范、ID 重复、版本缺失或内容为空。
// 没有错误时返回 nil。调用方应在启动时检查它，避免带着损坏的模板集合运行。
func Err() error { return loadError }

// Get 按 ID 取模板。未知 ID 返回零值与 false。
func Get(id string) (Template, bool) {
	template, ok := registry[id]
	return template, ok
}

// Must 按 ID 取模板文本。未知 ID 说明模板文件丢失，直接 panic，
// 与启动校验一起保证问题在启动时而不是请求路径上暴露。
func Must(id string) string {
	template, ok := registry[id]
	if !ok {
		panic("prompt: 未知模板 " + id)
	}
	return template.Text
}

// Render 用 vars 填充模板里的 {{name}} 占位符。占位符缺少对应变量时保留原样，
// 以便调用方在测试中发现漏填的字段。
func Render(id string, vars map[string]string) string {
	text := Must(id)
	return placeholderRE.ReplaceAllStringFunc(text, func(token string) string {
		name := token[2 : len(token)-2]
		if value, ok := vars[name]; ok {
			return value
		}
		return token
	})
}

// Texts 返回所有模板文本。脱敏依赖它枚举全部模板，这样换掉或新增模板都不会漏掉脱敏。
func Texts() []string {
	out := make([]string, 0, len(registry))
	for _, template := range registry {
		out = append(out, template.Text)
	}
	return out
}

// IDs 返回按字典序排列的模板 ID，供测试与诊断使用。
func IDs() []string {
	out := make([]string, 0, len(registry))
	for id := range registry {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}
