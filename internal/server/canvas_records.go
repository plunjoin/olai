package server

import (
	"errors"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"olai/internal/media"
	"olai/internal/store"
)

const (
	maxCanvasRecordBytes = 2 << 20
	maxCanvasNodes       = 200
	maxCanvasEdges       = 500
)

// Match JSON keys exactly, including case. An optional field may be absent,
// but never null. The same rules apply to the original and redacted records.
type canvasFields map[string]func(any) bool

func canvasObject(required, optional canvasFields) func(any) bool {
	return func(raw any) bool {
		obj, ok := raw.(map[string]any)
		if !ok || len(obj) < len(required) || len(obj) > len(required)+len(optional) {
			return false
		}
		for name, check := range required {
			if !check(obj[name]) {
				return false
			}
		}
		for name, value := range obj {
			if required[name] != nil {
				continue
			}
			if check := optional[name]; check == nil || !check(value) {
				return false
			}
		}
		return true
	}
}

func canvasList(min, max int, check func(any) bool) func(any) bool {
	return func(raw any) bool {
		items, ok := raw.([]any)
		if !ok || len(items) < min || len(items) > max {
			return false
		}
		for _, item := range items {
			if !check(item) {
				return false
			}
		}
		return true
	}
}

func canvasText(max int) func(any) bool {
	return func(raw any) bool {
		s, ok := raw.(string)
		return ok && utf8.RuneCountInString(s) <= max
	}
}

func canvasChoice(options ...string) func(any) bool {
	return func(raw any) bool {
		s, ok := raw.(string)
		return ok && slices.Contains(options, s)
	}
}

func canvasBool(raw any) bool {
	_, ok := raw.(bool)
	return ok
}

func canvasID(raw any) bool {
	id, _ := raw.(string)
	return recordIDRE.MatchString(id)
}

var canvasMediaIDRE = regexp.MustCompile(`^(?:local_)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

func canvasMediaID(raw any) bool {
	id, _ := raw.(string)
	return canvasMediaIDRE.MatchString(id)
}

func canvasMillis(raw any) bool {
	ms, ok := raw.(float64)
	// Stay within the range of a JavaScript Date, in whole milliseconds.
	return ok && ms > 0 && ms <= 8.64e15 && ms == math.Trunc(ms)
}

func canvasCoordinate(raw any) bool {
	n, ok := raw.(float64)
	return ok && math.Abs(n) <= 1e7
}

func canvasWidth(raw any) bool {
	width, ok := raw.(float64)
	return ok && width > 0 && width <= 1e7
}

func canvasLabel(max int) func(any) bool {
	check := canvasText(max)
	return func(raw any) bool { return check(raw) && strings.TrimSpace(raw.(string)) != "" }
}

var (
	canvasPoint    = canvasObject(canvasFields{"x": canvasCoordinate, "y": canvasCoordinate}, nil)
	canvasViewport = canvasObject(canvasFields{
		"x": canvasCoordinate, "y": canvasCoordinate,
		"zoom": func(raw any) bool {
			z, ok := raw.(float64)
			return ok && z >= 0.2 && z <= 2
		},
	}, nil)
	canvasAlternate = canvasObject(canvasFields{
		"viewport": canvasViewport, "positions": canvasPositions,
	}, canvasFields{"canvasWidth": canvasWidth})

	canvasRecordBrief = canvasObject(canvasFields{
		"product": canvasText(120), "sellingPoints": canvasText(800),
		"audience": canvasText(240), "tone": canvasText(80),
		"platform": canvasChoice("generic", "instagram", "xiaohongshu"), "locale": canvasChoice("zh-CN", "en"),
	}, nil)
	canvasRecordCopy = canvasObject(canvasFields{
		"title": canvasLabel(100), "body": canvasLabel(2000), "cta": canvasLabel(200),
		"tags": canvasList(1, 10, canvasLabel(40)), "imagePrompt": canvasLabel(2000),
	}, nil)
	canvasRecordParams = canvasObject(canvasFields{
		"count": func(raw any) bool {
			n, ok := raw.(float64)
			return ok && n >= 1 && n <= 4 && math.Trunc(n) == n
		},
		"aspectRatio": canvasChoice("1:1", "3:4", "4:5"), "size": canvasChoice("1K", "2K", "4K"),
	}, nil)
	canvasTaskStatus = canvasChoice("idle", "queued", "running", "success", "failed")
	canvasDataByType = canvasFields{
		"product": canvasObject(nil, canvasFields{
			"title": canvasText(100), "mediaId": canvasMediaID, "favorite": canvasBool, "hidden": canvasBool,
		}),
		"prompt": canvasObject(canvasFields{
			"prompt": canvasText(4000), "brief": canvasRecordBrief,
		}, canvasFields{"title": canvasText(100), "copies": canvasList(3, 3, canvasRecordCopy)}),
		"generate": canvasObject(canvasFields{"params": canvasRecordParams}, canvasFields{
			"title": canvasText(100), "status": canvasTaskStatus, "error": canvasText(500), "taskId": canvasID,
			"sceneIds": canvasList(1, 5, func(raw any) bool {
				n, ok := raw.(float64)
				return ok && n >= 0 && n < 5 && n == math.Trunc(n)
			}),
		}),
		"result": canvasObject(nil, canvasFields{
			"title": canvasText(100), "status": canvasTaskStatus, "error": canvasText(500), "taskId": canvasID,
			"mediaId": canvasMediaID, "referenceId": canvasMediaID, "assetId": canvasID, "prompt": canvasText(4000), "params": canvasRecordParams,
			"favorite": canvasBool, "hidden": canvasBool,
		}),
		"export": canvasObject(nil, canvasFields{"title": canvasText(100)}),
	}
)

// A saved layout may still have coordinates for nodes removed on another screen.
func canvasPositions(raw any) bool {
	positions, ok := raw.(map[string]any)
	if !ok || len(positions) > maxCanvasNodes {
		return false
	}
	for id, point := range positions {
		if !recordIDRE.MatchString(id) || !canvasPoint(point) {
			return false
		}
	}
	return true
}

func canvasRecordError(project map[string]any) string {
	for key := range project {
		switch key {
		case "id", "title", "version", "createdAt", "updatedAt", "stacked", "nodes", "edges", "viewport", "canvasWidth", "alternate":
		default:
			return "画布包含不支持的字段。"
		}
	}
	title, _ := project["title"].(string)
	if strings.TrimSpace(title) == "" || utf8.RuneCountInString(title) > 100 {
		return "画布标题不能为空或超过 100 个字符。"
	}
	if project["version"] != float64(1) || !canvasMillis(project["createdAt"]) || !canvasMillis(project["updatedAt"]) ||
		project["updatedAt"].(float64) < project["createdAt"].(float64) {
		return "画布版本或时间无效。"
	}
	if !canvasBool(project["stacked"]) || !canvasViewport(project["viewport"]) {
		return "画布布局或视口无效。"
	}
	if width, exists := project["canvasWidth"]; exists && !canvasWidth(width) {
		return "画布宽度无效。"
	}
	if alternate, exists := project["alternate"]; exists && !canvasAlternate(alternate) {
		return "画布备用布局无效。"
	}
	nodes, ok := project["nodes"].([]any)
	if !ok || len(nodes) > maxCanvasNodes {
		return "画布节点无效或超过 200 个。"
	}
	kinds := make(map[string]string, len(nodes))
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		id, _ := node["id"].(string)
		kind, _ := node["type"].(string)
		check := canvasDataByType[kind]
		if len(node) != 4 || !recordIDRE.MatchString(id) || kinds[id] != "" || !canvasPoint(node["position"]) || check == nil || !check(node["data"]) {
			return "画布节点格式无效或编号重复。"
		}
		kinds[id] = kind
	}
	if !canvasEdgesValid(project["edges"], kinds) {
		return "画布连线无效、重复或超过 500 条。"
	}
	return ""
}

var canvasDestination = map[string]string{
	"product": "generate", "prompt": "generate", "generate": "result", "result": "export",
}

func canvasEdgesValid(raw any, kinds map[string]string) bool {
	edges, ok := raw.([]any)
	if !ok || len(edges) > maxCanvasEdges {
		return false
	}
	ids := make(map[string]bool, len(edges))
	inputs := make(map[[2]string]bool, len(edges))
	for _, item := range edges {
		edge, _ := item.(map[string]any)
		id, _ := edge["id"].(string)
		source, _ := edge["source"].(string)
		target, _ := edge["target"].(string)
		kind := kinds[source]
		if len(edge) != 4 || !recordIDRE.MatchString(id) || ids[id] || kinds[id] != "" || kinds[target] == "" ||
			canvasDestination[kind] != kinds[target] || edge["targetHandle"] != kind {
			return false
		}
		// Each input accepts one source. Export alone accepts many distinct results.
		input := [2]string{target, kind}
		if kind == "result" {
			input[1] = source
		}
		if inputs[input] {
			return false
		}
		ids[id], inputs[input] = true, true
	}
	return true
}

// Canvases reference existing images; autosave never imports bytes or consumes
// an upload reservation. A local_ handle stays opaque even after OSS is enabled.
func (s *Server) checkCanvasMedia(w http.ResponseWriter, r *http.Request, userID string, project map[string]any, importing bool) bool {
	var ids []string
	seen := make(map[string]bool)
	for _, raw := range project["nodes"].([]any) {
		data := raw.(map[string]any)["data"].(map[string]any)
		for _, field := range []string{"mediaId", "referenceId"} {
			id, _ := data[field].(string)
			if id != "" && !strings.HasPrefix(id, "local_") && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	if len(ids) == 0 {
		return true
	}
	if !s.ossEnabled() {
		writeError(w, http.StatusServiceUnavailable, "媒体云存储尚未启用。")
		return false
	}
	ctx := r.Context()
	owner, guest := "user:"+userID, ""
	if importing {
		identity, err := s.Media.Identify(ctx, w, r)
		if err != nil || identity.Owner != owner {
			writeError(w, http.StatusServiceUnavailable, "无法确认画布媒体身份。")
			return false
		}
		guest = identity.GuestOwner
	}
	rows, err := s.DB.MediaByIDs(ctx, ids)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "画布图片暂时无法读取。")
		return false
	}
	var claims []string
	for _, id := range ids {
		row := rows[id]
		if row == nil || !strings.HasPrefix(row.Mime, "image/") || (row.Owner != owner && (guest == "" || row.Owner != guest)) {
			writeError(w, http.StatusBadRequest, "画布图片无效或无权访问。")
			return false
		}
		if _, ok := media.MimeTypes[row.Mime]; !ok {
			writeError(w, http.StatusBadRequest, "画布图片无效或无权访问。")
			return false
		}
		if row.Owner != owner {
			claims = append(claims, id)
		}
	}
	if len(claims) != 0 {
		if err := s.DB.ClaimMediaIDs(ctx, claims, guest, owner); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				writeError(w, http.StatusBadRequest, "画布图片无效或无权访问。")
			} else {
				writeError(w, http.StatusServiceUnavailable, "画布图片暂时无法同步。")
			}
			return false
		}
	}
	return true
}
