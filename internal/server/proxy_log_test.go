package server

import (
	"bytes"
	"errors"
	"log"
	"os"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLogProxyFailureKeepsOnlyMediaHost(t *testing.T) {
	var buf bytes.Buffer
	log.SetOutput(&buf)
	defer log.SetOutput(os.Stderr)
	r := httptest.NewRequest("POST", "/api/generate/music", nil)
	logProxyFailure(r, "response", errors.New(`get "https://media.flowmusic.app/clips/abc.m4a?sig=SECRET": refused`))
	out := buf.String()
	if !strings.Contains(out, "https://media.flowmusic.app/…") || strings.Contains(out, "SECRET") || strings.Contains(out, "abc.m4a") {
		t.Fatalf("log line = %q", out)
	}
	if !strings.Contains(out, "/api/generate/music") {
		t.Fatalf("log line misses the path: %q", out)
	}
}
