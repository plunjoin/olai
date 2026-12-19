package server

import (
	"strings"
	"testing"
)

func workflowRecord(extra map[string]any) map[string]any {
	value := map[string]any{
		"id":        "film-1",
		"title":     "短片",
		"createdAt": float64(1),
		"updatedAt": float64(2),
	}
	for key, item := range extra {
		value[key] = item
	}
	return value
}

func filmNode(id, kind string) map[string]any {
	return map[string]any{
		"id": id, "kind": kind, "title": kind,
		"x": float64(0), "y": float64(0), "width": float64(200), "height": float64(160),
		"prompt": "", "content": "",
	}
}

func TestWorkflowRecordKeepsLegacyStoryboard(t *testing.T) {
	if got := recordError(workflowRecord(map[string]any{"idea": "一句话", "stage": "init"}), "workflows"); got != "" {
		t.Fatalf("legacy record: %q", got)
	}
	if got := recordError(workflowRecord(map[string]any{"idea": "一句话"}), "workflows"); got != "短片阶段无效。" {
		t.Fatalf("missing stage: %q", got)
	}
}

func TestFilmCanvasRecord(t *testing.T) {
	node := filmNode("node-1", "video")
	node["params"] = map[string]any{"duration": float64(13)}
	handle := "/api/media/12345678-1234-1234-1234-123456789abc"
	cases := []struct {
		name  string
		value map[string]any
		want  string
	}{
		{"version 2", workflowRecord(map[string]any{"version": float64(2), "nodes": []any{}, "edges": []any{}}), "短片画布版本无效。"},
		{"empty canvas", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{}, "edges": []any{}}), ""},
		{"duration kept", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{node}, "edges": []any{}}), ""},
		{"handle", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withMedia(filmNode("node-1", "image"), handle)}, "edges": []any{}}), ""},
		{"plain remote", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withMedia(filmNode("node-1", "image"), "https://cdn.example/a.png")}, "edges": []any{}}), ""},
		{"signed", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withMedia(filmNode("node-1", "image"), "https://cdn.example/a.png?sig=1")}, "edges": []any{}}), "短片画布媒体地址无效。"},
		{"data url", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withMedia(filmNode("node-1", "image"), "data:image/png;base64,aaaa")}, "edges": []any{}}), "短片画布媒体地址无效。"},
		{"duplicate ids", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{filmNode("node-1", "text"), filmNode("node-1", "text")}, "edges": []any{}}), "短片画布格式无效。"},
		{"long prompt", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withPrompt(filmNode("node-1", "text"), strings.Repeat("字", 8001))}, "edges": []any{}}), "短片节点正文过长。"},
		{"missing endpoint", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{filmNode("node-1", "text")}, "edges": []any{map[string]any{"id": "edge-1", "from": "node-1", "to": "missing"}}}), "短片画布格式无效。"},
		{"film node", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{filmNode("node-1", "film")}, "edges": []any{}}), ""},
		{"starter graph", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{filmNode("shot-1", "video"), filmNode("shot-2", "video"), filmNode("film-1", "film")}, "edges": []any{map[string]any{"id": "edge-1", "from": "shot-1", "to": "film-1"}, map[string]any{"id": "edge-2", "from": "shot-2", "to": "film-1"}}}), ""},
		{"unknown kind", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{filmNode("node-1", "audio")}, "edges": []any{}}), "短片画布格式无效。"},
		{"shot craft fields", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withCraft(filmNode("shot-1", "video"), "中景", "推进", "建立情绪")}, "edges": []any{}}), ""},
		{"drama too long", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withCraft(filmNode("shot-1", "video"), "中景", "推进", strings.Repeat("情", 2001))}, "edges": []any{}}), "短片画布格式无效。"},
		{"shot attachments", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withAttachments(filmNode("shot-1", "video"), "/api/media/12345678-1234-1234-1234-123456789abc")}, "edges": []any{}}), ""},
		{"attachment bad kind", workflowRecord(map[string]any{"version": float64(1), "nodes": []any{withBadAttachment(filmNode("shot-1", "video"))}, "edges": []any{}}), "短片画布格式无效。"},
	}
	for _, item := range cases {
		t.Run(item.name, func(t *testing.T) {
			if got := recordError(item.value, "workflows"); got != item.want {
				t.Fatalf("got %q, want %q", got, item.want)
			}
		})
	}
}

func withMedia(node map[string]any, url string) map[string]any {
	node["mediaUrl"] = url
	return node
}

func withPrompt(node map[string]any, prompt string) map[string]any {
	node["prompt"] = prompt
	return node
}

func withCraft(node map[string]any, framing, camera, drama string) map[string]any {
	node["framing"] = framing
	node["cameraMovement"] = camera
	node["dramaAnalysis"] = drama
	return node
}


func withAttachments(node map[string]any, url string) map[string]any {
	node["attachments"] = []any{map[string]any{
		"id": "ref-1", "kind": "video", "mediaUrl": url, "analysis": "缓慢横移跟随主体",
	}}
	return node
}

func withBadAttachment(node map[string]any) map[string]any {
	node["attachments"] = []any{map[string]any{"id": "ref-1", "kind": "audio"}}
	return node
}
