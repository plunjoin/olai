package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"olai/internal/media"
	"olai/internal/store"
)

const canvasRecordFixture = `{
	"id":"project-1","title":"夏季新品","version":1,"createdAt":1700000000000,"updatedAt":1700000000001,
	"stacked":false,"canvasWidth":960.5,"viewport":{"x":-10000000,"y":10,"zoom":0.2},
	"alternate":{"viewport":{"x":0,"y":0,"zoom":2},"canvasWidth":320,"positions":{"old-node":{"x":0,"y":10000000},"key":{"x":2,"y":3}}},
	"nodes":[
		{"id":"p","type":"product","position":{"x":1,"y":-2.5},"data":{"title":"手镯","favorite":true,"hidden":false}},
		{"id":"q","type":"prompt","position":{"x":0,"y":1},"data":{"prompt":"","brief":{
			"product":"","sellingPoints":"","audience":"","tone":"","platform":"generic","locale":"zh-CN"},
			"copies":[{"title":"一","body":"清凉","cta":"查看","tags":["夏天"],"imagePrompt":"林间"},
			{"title":"二","body":"清爽","cta":"查看","tags":["自然"],"imagePrompt":"流水"},
			{"title":"三","body":"晴天","cta":"查看","tags":["晴朗"],"imagePrompt":"蓝天"}]}},
		{"id":"g","type":"generate","position":{"x":2,"y":0},"data":{"params":{"count":4,"aspectRatio":"1:1","size":"1K"},"taskId":"task-1","status":"queued","sceneIds":[0,2,4]}},
		{"id":"r","type":"result","position":{"x":3,"y":0},"data":{"params":{"count":1,"aspectRatio":"4:5","size":"4K"},"status":"failed","error":"失败","assetId":"asset_1","prompt":"手镯","hidden":true}},
		{"id":"out","type":"export","position":{"x":4,"y":0},"data":{"title":"输出"}},
		{"id":"g2","type":"generate","position":{"x":1,"y":2},"data":{"params":{"count":2,"aspectRatio":"3:4","size":"2K"}}},
		{"id":"r2","type":"result","position":{"x":3,"y":2},"data":{}},
		{"id":"p2","type":"product","position":{"x":0,"y":0},"data":{}},
		{"id":"q2","type":"prompt","position":{"x":0,"y":0},"data":{"prompt":"","brief":{
			"product":"","sellingPoints":"","audience":"","tone":"","platform":"instagram","locale":"en"}}}
	],
	"edges":[
		{"id":"e1","source":"p","target":"g","targetHandle":"product"},
		{"id":"e2","source":"q","target":"g","targetHandle":"prompt"},
		{"id":"e3","source":"g","target":"r","targetHandle":"generate"},
		{"id":"e4","source":"r","target":"out","targetHandle":"result"},
		{"id":"e5","source":"p","target":"g2","targetHandle":"product"},
		{"id":"e6","source":"q","target":"g2","targetHandle":"prompt"},
		{"id":"e7","source":"g","target":"r2","targetHandle":"generate"},
		{"id":"e8","source":"r2","target":"out","targetHandle":"result"}
	]
}`

const canvasEmptyFixture = `{"id":"project-1","title":"草稿","version":1,"createdAt":1,"updatedAt":2,"stacked":true,"viewport":{"x":0,"y":0,"zoom":1},"nodes":[],"edges":[]}`

func canvasRecordsRequest(method, query, token, userID, body string) *http.Request {
	r := authed(method, "/api/records/canvases"+query, token, body)
	r.Header.Set("X-Olai-User", userID)
	return r
}

func canvasResponse(t *testing.T, app *Server, req *http.Request, want int) string {
	t.Helper()
	rec := serve(app, req)
	if rec.Code != want {
		t.Fatalf("%s %s = %d, want %d: %.300s", req.Method, req.URL, rec.Code, want, rec.Body.String())
	}
	return rec.Body.String()
}

func TestCanvasRecordsGateAndAccount(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "false")
	t.Setenv("AI_SHORT_FILM", "true")
	t.Setenv("OSS_ENABLED", "false")
	app, user, token := profileTestServer(t)
	checkFlags := func(canvas, film bool) {
		t.Helper()
		body := canvasResponse(t, app, authed("GET", "/api/auth/me", token, ""), 200)
		var flags map[string]any
		if err := json.Unmarshal([]byte(body), &flags); err != nil || flags["ecommerceCanvas"] != canvas || flags["shortFilm"] != film {
			t.Fatalf("account flags: %s", body)
		}
		if storeAllowed(app.allowedStores(), "canvases") != canvas || storeAllowed(app.allowedStores(), "workflows") != film {
			t.Fatalf("stores = %v", app.allowedStores())
		}
	}
	checkFlags(false, true)
	for _, method := range []string{"GET", "PUT", "DELETE", "POST"} {
		canvasResponse(t, app, canvasRecordsRequest(method, "", token, user.ID, ""), 404)
	}
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	checkFlags(true, true)
	t.Setenv("AI_SHORT_FILM", "false")
	checkFlags(true, false)
	canvasResponse(t, app, canvasRecordsRequest("GET", "", "", "guest", ""), 401)
	canvasResponse(t, app, canvasRecordsRequest("PUT", "", token, "user-2", canvasEmptyFixture), 409)
	crossSite := canvasRecordsRequest("PUT", "", token, user.ID, canvasEmptyFixture)
	crossSite.Header.Set("Origin", "https://other.example")
	canvasResponse(t, app, crossSite, 403)
	t.Setenv("OSS_ENABLED", "true")
	canvasResponse(t, app, canvasRecordsRequest("POST", "", token, user.ID, ""), 405)
}

func TestCanvasRecordsCRUDAndPrivacy(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	t.Setenv("OSS_ENABLED", "false")
	t.Setenv("AI_SYSTEM_PROMPT", "private-fixture-text")
	app, user, token := profileTestServer(t)
	other := signIn(t, app.DB, "user-2", "user2@example.com")
	request := func(method, query, body string) string {
		t.Helper()
		return canvasResponse(t, app, canvasRecordsRequest(method, query, token, user.ID, body), 200)
	}
	request("PUT", "", canvasEmptyFixture)
	// Edge endpoints, like node IDs and layout keys, aren't free text.
	fixture := strings.ReplaceAll(canvasRecordFixture, `"out"`, `"gemma-1"`)
	request("PUT", "", strings.Replace(fixture, "清凉", "private-fixture-text", 1))
	request("PUT", "?import=guest", canvasEmptyFixture)
	rows, err := app.DB.RecordsFor(t.Context(), user.ID, "canvases")
	if err != nil || len(rows) != 1 || rows[0].Visibility != "private" || strings.Contains(rows[0].Body, `"body":"private-fixture-text"`) {
		t.Fatalf("private record not saved or scrubbed: %+v, %v", rows, err)
	}
	var got, want struct{ Records []map[string]any }
	wantJSON := `{"records":[` + strings.Replace(fixture, "清凉", "[已隐藏]", 1) + `]}`
	if json.Unmarshal([]byte(wantJSON), &want) != nil || json.Unmarshal([]byte(request("GET", "", "")), &got) != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected graph after edit and guest reimport: %+v", got)
	}
	if body := canvasResponse(t, app, canvasRecordsRequest("GET", "", other, "user-2", ""), 200); !strings.Contains(body, `"records":[]`) {
		t.Fatalf("other account saw records: %s", body)
	}
	canvasResponse(t, app, canvasRecordsRequest("PUT", "", other, "user-2", canvasEmptyFixture), 200)
	request("DELETE", "?id=project-1", "")
	if body := request("GET", "", ""); !strings.Contains(body, `"records":[]`) {
		t.Fatalf("deleted record still visible: %s", body)
	}
	if body := canvasResponse(t, app, canvasRecordsRequest("GET", "", other, "user-2", ""), 200); !strings.Contains(body, "草稿") {
		t.Fatalf("deleted other account's record: %s", body)
	}
}

func TestCanvasRecordsRejectInvalidData(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	t.Setenv("OSS_ENABLED", "false")
	app, user, token := profileTestServer(t)
	for _, tc := range []struct{ name, from, to string }{
		{"id", `"project-1"`, `"a/b"`},
		{"blank title", `"夏季新品"`, `"  "`},
		{"long title", "夏季新品", strings.Repeat("夏", 101)},
		{"version", `"version":1`, `"version":2`},
		{"time", `1700000000000`, `1.5`},
		{"invalid scene", `[0,2,4]`, `[0,2,5]`},
		{"zero time", `1700000000000`, `0`},
		{"excessive width", `960.5`, `10000001`},
		{"blank copy", `"清凉"`, `" "`},
		{"negative time", `1700000000001`, `-1`},
		{"stacked", `"stacked":false`, `"stacked":0`},
		{"unknown", `"version":1`, `"version":1,"points":200`},
		{"private extra key", `"version":1`, `"version":1,"model":"x"`},
		{"width", `960.5`, `null`},
		{"zero width", `960.5`, `0`},
		{"date order", `1700000000001`, `1`},
		{"empty tag", `["夏天"]`, `[" "]`},
		{"node edge collision", `"e1"`, `"p"`},
		{"viewport", `"zoom":0.2`, `"zoom":0.1`},
		{"alternate zoom", `"zoom":2`, `"zoom":3`},
		{"invalid old node", `"old-node"`, `"!"`},
		{"alternate coordinates", `"y":10000000`, `"y":10000001`},
		{"node coordinates", `"y":-2.5`, `"y":-10000001`},
		{"node field", `"type":"product"`, `"type":"product","selected":false`},
		{"node type", `"type":"product"`, `"type":"video"`},
		{"duplicate node", `"id":"q"`, `"id":"p"`},
		{"product URL", `"favorite":true`, `"url":"https://example.com"`},
		{"media path", `"favorite":true`, `"mediaId":"/api/media/11111111-1111-4111-8111-111111111111"`},
		{"inline data", `"favorite":true`, `"mediaId":"data:image/png;base64,AAAA"`},
		{"optional bool", `"favorite":true`, `"favorite":null`},
		{"prompt missing", `"prompt":"",`, ``},
		{"prompt too long", `"prompt":""`, `"prompt":"` + strings.Repeat("雨", 4001) + `"`},
		{"brief missing tone", `"tone":"",`, ``},
		{"platform", `"generic"`, `"other"`},
		{"locale", `"zh-CN"`, `"fr"`},
		{"brief extra key", `"audience":""`, `"audience":"","url":"x"`},
		{"copies length", `{"title":"一","body":"清凉","cta":"查看","tags":["夏天"],"imagePrompt":"林间"},`, ``},
		{"copy extra key", `"body":"清凉"`, `"body":"清凉","credits":1`},
		{"copy tags", `["夏天"]`, `[]`},
		{"long tag", "夏天", strings.Repeat("夏", 41)},
		{"copy missing image prompt", `,"imagePrompt":"林间"`, ``},
		{"count range", `"count":4`, `"count":5`},
		{"count integer", `"count":4`, `"count":1.5`},
		{"ratio", `"1:1"`, `"2:3"`},
		{"result size", `"4K"`, `"8K"`},
		{"task id", `"task-1"`, `"/job"`},
		{"status", `"queued"`, `"completed"`},
		{"asset id", `"asset_1"`, `""`},
		{"error length", "失败", strings.Repeat("错", 501)},
		{"export field", `"title":"输出"`, `"title":"输出","hidden":false`},
		{"edge id", `"e1"`, `"e2"`},
		{"edge extra key", `"id":"e1"`, `"id":"e1","sourceHandle":null`},
		{"wrong handle", `"targetHandle":"product"`, `"targetHandle":"prompt"`},
		{"dangling", `"source":"g"`, `"source":"missing"`},
		{"illegal direction", `"target":"g"`, `"target":"out"`},
		{"duplicate edge", `"source":"r2"`, `"source":"r"`},
		{"two generators", `"edges":[`, `"edges":[{"id":"e9","source":"g2","target":"r","targetHandle":"generate"},`},
		{"two products", `"edges":[`, `"edges":[{"id":"e9","source":"p2","target":"g","targetHandle":"product"},`},
		{"two prompts", `"edges":[`, `"edges":[{"id":"e9","source":"q2","target":"g","targetHandle":"prompt"},`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := strings.Replace(canvasRecordFixture, tc.from, tc.to, 1)
			if body == canvasRecordFixture || !json.Valid([]byte(body)) {
				t.Fatal("bad test fixture")
			}
			canvasResponse(t, app, canvasRecordsRequest("PUT", "", token, user.ID, body), 400)
		})
	}
	if n, err := app.DB.CountRecords(t.Context(), "canvases"); err != nil || n != 0 {
		t.Fatalf("invalid records saved: %d, %v", n, err)
	}
}

func TestCanvasRecordsLimits(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	t.Setenv("OSS_ENABLED", "false")
	app, user, token := profileTestServer(t)
	put := func(body string, want int) {
		t.Helper()
		canvasResponse(t, app, canvasRecordsRequest("PUT", "", token, user.ID, body), want)
	}
	padded := canvasEmptyFixture + strings.Repeat(" ", (2<<20)-len(canvasEmptyFixture))
	put(padded, 200)
	put(padded+" ", 413)
	var nodes, edges, positions []string
	for i := 0; i <= 200; i++ {
		kind := "result"
		if i >= 20 {
			kind = "export"
		}
		nodes = append(nodes, fmt.Sprintf(`{"id":"n%d","type":"%s","position":{"x":0,"y":0},"data":{}}`, i, kind))
		positions = append(positions, fmt.Sprintf(`"old%d":{"x":2,"y":3}`, i))
	}
	for i := 0; i <= 500; i++ {
		edges = append(edges, fmt.Sprintf(`{"id":"e%d","source":"n%d","target":"n%d","targetHandle":"result"}`, i, i%20, 20+i/20))
	}
	graph := func(n, e, p int) string {
		return strings.Replace(canvasEmptyFixture, `"nodes":[],"edges":[]`, fmt.Sprintf(`"nodes":[%s],"edges":[%s],"alternate":{"viewport":{"x":1,"y":2,"zoom":1},"positions":{%s}}`, strings.Join(nodes[:n], ","), strings.Join(edges[:e], ","), strings.Join(positions[:p], ",")), 1)
	}
	put(graph(200, 500, 200), 200)
	put(graph(201, 500, 200), 400)
	put(graph(200, 501, 200), 400)
	put(graph(200, 500, 201), 400)

	// Large canvases go through the same UTF-8 chunk storage as other stores.
	withPrompts := func(char string) string {
		results := strings.ReplaceAll(graph(100, 0, 0), `"type":"export"`, `"type":"result"`)
		return strings.ReplaceAll(results, `"data":{}`, `"data":{"prompt":"`+strings.Repeat(char, 4000)+`"}`)
	}
	put(withPrompts("雨"), 200)
	// JSON escaping expands this request beyond 2 MiB before persistence.
	put(withPrompts("<"), 413)
	body := canvasResponse(t, app, canvasRecordsRequest("GET", "", token, user.ID, ""), 200)
	if strings.Count(body, strings.Repeat("雨", 4000)) != 100 {
		t.Fatal("chunked record was not preserved")
	}
}

func canvasWithImages(ids ...string) string {
	var nodes []string
	for i, id := range ids {
		kind := "product"
		if i != 0 {
			kind = "result"
		}
		nodes = append(nodes, fmt.Sprintf(`{"id":"n%d","type":"%s","position":{"x":0,"y":0},"data":{"mediaId":%q}}`, i, kind, id))
	}
	return strings.Replace(canvasEmptyFixture, `"nodes":[]`, `"nodes":[`+strings.Join(nodes, ",")+`]`, 1)
}

func TestCanvasRecordsLocalMedia(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	t.Setenv("OSS_ENABLED", "false")
	app, user, token := profileTestServer(t)
	const id = "abcdef01-0000-4000-8000-000000000000"
	put := func(ref string, want int) {
		t.Helper()
		canvasResponse(t, app, canvasRecordsRequest("PUT", "", token, user.ID, canvasWithImages(ref)), want)
	}
	put(id, 503)
	put("local_"+id, 200)
	put("local_"+strings.ToUpper(id), 400)
	put("local_other", 400)
	t.Setenv("OSS_ENABLED", "true")
	put("local_"+id, 200)
	put(id, 400)
	if body := canvasResponse(t, app, canvasRecordsRequest("GET", "", token, user.ID, ""), 200); !strings.Contains(body, `"mediaId":"local_`+id+`"`) {
		t.Fatalf("local handle changed: %s", body)
	}
}

func TestCanvasRecordsMediaOwnershipAndImport(t *testing.T) {
	t.Setenv("AI_ECOMMERCE_CANVAS", "true")
	t.Setenv("OSS_ENABLED", "true")
	t.Setenv("OSS_MEDIA_RATE_LIMIT", "0") // Saving handles must not reserve uploads.
	app, user, token := profileTestServer(t)
	ctx := t.Context()
	device := &http.Cookie{Name: media.DeviceCookie, Value: strings.Repeat("b", 64)}
	r := canvasRecordsRequest("GET", "", "", "guest", "")
	r.AddCookie(device)
	guest, err := app.Media.Identify(ctx, httptest.NewRecorder(), r)
	if err != nil {
		t.Fatal(err)
	}
	owner := "user:" + user.ID
	insert := func(n int, owner, mime string) string {
		t.Helper()
		id := fmt.Sprintf("abcdef01-0000-4000-8000-%012d", n)
		_, inserted, err := app.DB.InsertMediaIfAbsent(ctx, store.MediaObject{
			ID: id, ObjectKey: id, Owner: owner, Mime: mime, SHA256: id, AttachmentID: id, Size: 100,
		})
		if err != nil || !inserted {
			t.Fatalf("insert media: %v, %v", inserted, err)
		}
		return id
	}
	checkOwner := func(id, want string) {
		t.Helper()
		row, err := app.DB.MediaByID(ctx, id)
		if err != nil || row.Owner != want {
			t.Fatalf("want %s owned by %s: %+v, %v", id, want, row, err)
		}
	}
	mine := insert(1, owner, "image/png")
	foreign := insert(2, "user:user-2", "image/jpeg")
	video := insert(3, owner, "video/mp4")
	first := insert(4, guest.Owner, "image/webp")
	second := insert(5, guest.Owner, "image/jpeg")
	unused := insert(6, guest.Owner, "image/png")
	put := func(query string, want int, ids ...string) string {
		t.Helper()
		req := canvasRecordsRequest("PUT", query, token, user.ID, canvasWithImages(ids...))
		req.AddCookie(device)
		return canvasResponse(t, app, req, want)
	}
	const importing = "?import=guest"
	ref := insert(7, guest.Owner, "image/png")
	putReference := func(id string, want int) {
		t.Helper()
		body := strings.Replace(canvasWithImages(mine, id), `"project-1"`, `"ref-test"`, 1)
		body = strings.Replace(body, `"mediaId":"`+id+`"}}]`, `"referenceId":"`+id+`"}}]`, 1)
		req := canvasRecordsRequest("PUT", importing, token, user.ID, body)
		req.AddCookie(device)
		canvasResponse(t, app, req, want)
	}
	putReference(foreign, 400)
	putReference(video, 400)
	putReference("bad", 400)
	putReference(ref, 200)
	checkOwner(ref, owner)
	productRef := strings.Replace(canvasWithImages(mine), `"mediaId"`, `"referenceId"`, 1)
	canvasResponse(t, app, canvasRecordsRequest("PUT", "", token, user.ID, productRef), 400)
	put("", 400, first)
	put("", 400, foreign)
	put("", 400, mine, video)
	put(importing, 400, first, second, foreign)
	put(importing, 400, first, video)
	canvasResponse(t, app, canvasRecordsRequest("PUT", importing, token, user.ID, canvasWithImages(first)), 400)
	checkOwner(first, guest.Owner)
	checkOwner(second, guest.Owner)
	put(importing, 200, first, second, first, mine, "local_"+foreign)
	checkOwner(first, owner)
	checkOwner(second, owner)
	checkOwner(foreign, "user:user-2")
	if body := put(importing, 200, unused); !strings.Contains(body, `"existing":true`) {
		t.Fatalf("guest reimport: %s", body)
	}
	checkOwner(unused, guest.Owner)
	if body := canvasResponse(t, app, canvasRecordsRequest("GET", "", token, user.ID, ""), 200); !strings.Contains(body, first) || strings.Contains(body, unused) || strings.Contains(body, "/api/media/") {
		t.Fatalf("unexpected imported media: %s", body)
	}
	put("", 200, mine, first, second)
	put("", 400, mine, foreign)
}
