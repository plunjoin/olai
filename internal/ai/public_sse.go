package ai

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"strings"
	"sync"
)

// ---- SSE ----

type sseSanitizer struct {
	reader  io.Reader
	secrets []string
	pipeR   *io.PipeReader
	pipeW   *io.PipeWriter
	once    sync.Once
}

// PublicSSE parses upstream SSE events and re-emits only public assistant text.
// The returned reader closes when the upstream ends, the client cancels, or an
// upstream error is replaced with a generic message.
func PublicSSE(body io.ReadCloser, secrets []string) io.ReadCloser {
	r, w := io.Pipe()
	s := &sseSanitizer{reader: body, secrets: secrets, pipeR: r, pipeW: w}
	go s.run()
	return &sseReadCloser{Reader: r, cancel: func() {
		s.once.Do(func() { _ = body.Close(); _ = r.Close() })
	}}
}

type sseReadCloser struct {
	io.Reader
	cancel func()
}

func (r *sseReadCloser) Close() error {
	r.cancel()
	return nil
}

const sseMaxEvent = 1024 * 1024

func (s *sseSanitizer) run() {
	defer s.pipeW.Close()
	buffered := bufio.NewReaderSize(s.reader, 64*1024)
	var event strings.Builder
	pending := ""
	emitted := 0
	finished := false

	emit := func(text string) error {
		if text == "" {
			return nil
		}
		payload, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]any{"content": text}}}})
		_, err := s.pipeW.Write([]byte("data: " + string(payload) + "\n\n"))
		if err == nil {
			emitted++
		}
		return err
	}
	flush := func(final bool) error {
		if strings.Contains(pending, "[Error]") {
			return errors.New("upstream stream error")
		}
		pending = redactLiterals(pending, s.secrets)
		keep := 0
		if !final {
			protected := append([]string{}, s.secrets...)
			protected = append(protected, "[Error]", "sk-", "gemini", "gemma", "lyria", "veo", "claude", "gpt", "nano-banana", "nano banana", "nanobanana")
			lowerPending := strings.ToLower(pending)
			for _, value := range protected {
				lower := strings.ToLower(value)
				maxLength := len(lower) - 1
				if len(pending) < maxLength {
					maxLength = len(pending)
				}
				for length := maxLength; length > keep; length-- {
					if strings.HasSuffix(lowerPending, lower[:length]) {
						keep = length
						break
					}
				}
			}
			if match := regexp.MustCompile(`(?i)\b(?:gemini|gemma|lyria|veo|claude|gpt|nano[-\s]?banana|sk-)[\w.-]*$`).FindString(pending); match != "" && len(match) > keep {
				keep = len(match)
			}
		}
		cut := len(pending) - keep
		if cut < 0 {
			cut = 0
		}
		if err := emit(RedactText(pending[:cut], s.secrets)); err != nil {
			return err
		}
		if keep > 0 {
			pending = pending[len(pending)-keep:]
		} else {
			pending = ""
		}
		return nil
	}
	finish := func() error {
		if err := flush(true); err != nil {
			return err
		}
		_, err := s.pipeW.Write([]byte("data: [DONE]\n\n"))
		finished = true
		return err
	}
	handleEvent := func(raw string) error {
		var dataLines []string
		for _, line := range strings.Split(raw, "\n") {
			if strings.HasPrefix(line, "data:") {
				dataLines = append(dataLines, strings.TrimLeft(line[5:], " \t"))
			}
		}
		data := strings.Join(dataLines, "\n")
		if strings.TrimSpace(data) == "" || finished {
			return nil
		}
		if strings.TrimSpace(data) == "[DONE]" {
			return finish()
		}
		var payload any
		if err := json.Unmarshal([]byte(data), &payload); err != nil {
			return err
		}
		if mapValue(payload, "error") != nil {
			return errors.New("upstream stream error")
		}
		choices := arrayValue(mapValue(payload, "choices"))
		if len(choices) == 0 {
			return nil
		}
		delta := mapValue(choices[0], "delta")
		if delta == nil {
			delta = mapValue(choices[0], "message")
		}
		content := mapValue(delta, "content")
		switch value := content.(type) {
		case string:
			pending += value
		case []any:
			for _, part := range value {
				if text := stringValue(mapValue(part, "text")); text != "" {
					pending += text
				}
			}
		}
		return flush(false)
	}
	fail := func() {
		if finished {
			return
		}
		finished = true
		payload, _ := json.Marshal(map[string]any{"error": map[string]any{"message": ServiceError}})
		_, _ = s.pipeW.Write([]byte("data: " + string(payload) + "\n\ndata: [DONE]\n\n"))
	}

	for !finished {
		line, err := buffered.ReadString('\n')
		if len(line) > 0 {
			line = strings.ReplaceAll(line, "\r\n", "\n")
			if line == "\n" || line == "\r\n" {
				raw := event.String()
				event.Reset()
				if strings.TrimSpace(raw) != "" {
					if handleErr := handleEvent(raw); handleErr != nil {
						fail()
						return
					}
				}
			} else {
				if event.Len()+len(line) > sseMaxEvent {
					fail()
					return
				}
				event.WriteString(line)
			}
		}
		if err != nil {
			if err != io.EOF {
				fail()
				return
			}
			if tail := strings.TrimSpace(event.String()); tail != "" && !finished {
				if handleErr := handleEvent(tail); handleErr != nil {
					fail()
					return
				}
			}
			if !finished {
				if handleErr := finish(); handleErr != nil {
					return
				}
			}
			break
		}
		// Keep reading metadata/partial events until there is public output;
		// returning here is fine because we are in a goroutine and the pipe
		// buffers writes.
	}
}
