// Package webassets 由 wf release 在构建期注入 embed.FS。
//
// 源文件里没有 //go:embed，因此普通 go build / go run 不需要 dist 也能编译。
// wf release 通过 -overlay 临时补齐 embed 声明，并在 init 里把 FS 注册给
// webfront，生产二进制因此仍然自包含。
package webassets

import (
	"io/fs"

	webfrontassets "github.com/plunjoin/webfront/webassets"
)

// SetFS 由 wf release 注入的 overlay 文件调用。
func SetFS(name string, f fs.FS) {
	webfrontassets.SetFS(name, f)
}
