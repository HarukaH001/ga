package ai

// provider_test.go: the injectable providers under test. Ollama takes its URL through the
// key argument and ClaudeCode takes its binary — both run against local doubles only.
// The cloud providers (anthropic/openai/gemini/deepinfra/openrouter) have hardcoded
// endpoints, so only their pure request-shaping/response-parsing helpers are covered here.

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ollamaServer: an httptest double for the Mac's Ollama /api/chat stream. It records the
// request body of every call and streams the given NDJSON chunks.
func ollamaServer(t *testing.T, chunks ...string) (*httptest.Server, *[]map[string]any) {
	t.Helper()
	var bodies []map[string]any
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/chat" {
			t.Errorf("ollama double got path %q, want /api/chat", r.URL.Path)
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("ollama double: bad request body: %v", err)
		}
		bodies = append(bodies, body)
		w.Header().Set("content-type", "application/x-ndjson")
		w.WriteHeader(200)
		for _, c := range chunks {
			_, _ = io.WriteString(w, c+"\n")
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
		}
	}))
	t.Cleanup(ts.Close)
	return ts, &bodies
}

func ollamaChunk(t *testing.T, v map[string]any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestOllamaStreamedCall(t *testing.T) {
	ts, bodies := ollamaServer(t,
		ollamaChunk(t, map[string]any{"message": map[string]any{"content": `{"rev`, "thinking": "I read the board; "}, "done": false}),
		ollamaChunk(t, map[string]any{"message": map[string]any{"content": `iew": "ok"}`, "thinking": "then the gap."}, "done": false}),
		ollamaChunk(t, map[string]any{"message": map[string]any{}, "done": true, "done_reason": "stop", "prompt_eval_count": 101, "eval_count": 57}),
	)
	o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 4000, Model: "qwen3.5:9b"}
	res, err := o.Call(context.Background(), Attempt{Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}, "SYS", "PROMPT", ts.URL)
	if err != nil {
		t.Fatalf("streamed call failed: %v", err)
	}
	if res.Text != `{"review": "ok"}` {
		t.Fatalf("text not assembled from chunks: %q", res.Text)
	}
	if res.Thinking != "I read the board; then the gap." {
		t.Fatalf("thinking not assembled: %q", res.Thinking)
	}
	if res.Usage["input"] != 101 || res.Usage["output"] != 57 {
		t.Fatalf("usage wrong: %v", res.Usage)
	}
	if len(*bodies) != 1 {
		t.Fatalf("expected one request, got %d", len(*bodies))
	}
	body := (*bodies)[0]
	if body["model"] != "qwen3.5:9b" || body["format"] != "json" || body["keep_alive"] != "30m" {
		t.Fatalf("body fields wrong: %v", body)
	}
	opts, _ := body["options"].(map[string]any)
	if opts == nil || opts["num_predict"] != float64(4000) {
		t.Fatalf("options wrong: %v", body["options"])
	}
	msgs, _ := body["messages"].([]any)
	if len(msgs) != 2 {
		t.Fatalf("messages wrong: %v", msgs)
	}
	m0, _ := msgs[0].(map[string]any)
	m1, _ := msgs[1].(map[string]any)
	if m0["role"] != "system" || m0["content"] != "SYS" || m1["role"] != "user" || m1["content"] != "PROMPT" {
		t.Fatalf("messages content wrong: %v %v", m0, m1)
	}
	if think, ok := body["think"]; !ok || think != true {
		t.Fatalf("effort medium must stream with think=true, got %v", body["think"])
	}
}

func TestOllamaEffortThinkFlag(t *testing.T) {
	// effort "none" → think:false; empty effort → no think key at all.
	for _, tc := range []struct {
		effort string
		want   any // nil = key absent
	}{
		{"none", false},
		{"", nil},
	} {
		ts, bodies := ollamaServer(t, ollamaChunk(t, map[string]any{"message": map[string]any{"content": "{}"}, "done": true}))
		o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 100, Model: "m"}
		if _, err := o.Call(context.Background(), Attempt{Model: "m", Effort: tc.effort}, "S", "P", ts.URL); err != nil {
			t.Fatalf("effort %q: %v", tc.effort, err)
		}
		body := (*bodies)[0]
		if tc.want == nil {
			if _, ok := body["think"]; ok {
				t.Fatalf("effort %q must not send a think key: %v", tc.effort, body)
			}
		} else if body["think"] != tc.want {
			t.Fatalf("effort %q: think = %v, want %v", tc.effort, body["think"], tc.want)
		}
	}
}

func TestOllamaContextCancelMidStream(t *testing.T) {
	// The double sends headers then waits; the caller cancels while the client is blocked
	// reading the body: the call must end in an error, never a half answer.
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		<-r.Context().Done()
	}))
	defer ts.Close()
	o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 100, Model: "m"}
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(100 * time.Millisecond)
		cancel()
	}()
	res, err := o.Call(ctx, Attempt{Model: "m", Effort: "medium"}, "S", "P", ts.URL)
	if err == nil {
		t.Fatalf("cancelled stream must not answer, got %+v", res)
	}
	if !strings.Contains(strings.ToLower(err.Error()), "context canceled") {
		t.Fatalf("expected the context-cancellation error, got %v", err)
	}
}

func TestOllamaMalformedStream(t *testing.T) {
	ts, _ := ollamaServer(t, `{"message": {"content": "half"}, "done": fal`) // truncated JSON line
	o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 100, Model: "m"}
	res, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", "P", ts.URL)
	if err == nil {
		t.Fatalf("malformed stream must error, got %+v", res)
	}
}

func TestOllamaTruncatedStreamPartial(t *testing.T) {
	// Clean EOF without a done chunk: the partial text is returned with zero usage.
	// (Pins current behaviour; the chain's firstJSON gate still guards the answer.)
	ts, _ := ollamaServer(t, ollamaChunk(t, map[string]any{"message": map[string]any{"content": `{"review": "part`}, "done": false}))
	o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 100, Model: "m"}
	res, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", "P", ts.URL)
	if err != nil {
		t.Fatalf("clean EOF should not error: %v", err)
	}
	if res.Text != `{"review": "part` || res.Usage["output"] != 0 {
		t.Fatalf("partial stream handling wrong: %+v", res)
	}
}

func TestOllamaThinkingCut(t *testing.T) {
	// done_reason=length with no JSON in the text → the cut error the chain hands to Claude.
	ts, _ := ollamaServer(t,
		ollamaChunk(t, map[string]any{"message": map[string]any{"content": "half a thought, no json"}, "done": false}),
		ollamaChunk(t, map[string]any{"message": map[string]any{}, "done": true, "done_reason": "length", "prompt_eval_count": 500, "eval_count": 1600}),
	)
	o := Ollama{URL: ts.URL, Ctx: 4096, MaxOut: 16000, Model: "m"}
	_, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", "P", ts.URL)
	if err == nil || !strings.Contains(err.Error(), "thinking cut at 16000 tokens") {
		t.Fatalf("want the thinking-cut handover error, got %v", err)
	}
	// ...but a JSON answer cut at length still counts as an answer.
	ts2, _ := ollamaServer(t,
		ollamaChunk(t, map[string]any{"message": map[string]any{"content": `{"review": "ok"}`}, "done": false}),
		ollamaChunk(t, map[string]any{"message": map[string]any{}, "done": true, "done_reason": "length", "prompt_eval_count": 10, "eval_count": 10}),
	)
	o.URL = ts2.URL
	res, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", "P", ts2.URL)
	if err != nil || res.Text != `{"review": "ok"}` {
		t.Fatalf("cut-but-complete JSON must pass: %+v %v", res, err)
	}
}

func TestOllamaContextFull(t *testing.T) {
	// Ollama silently drops what does not fit; the provider must notice via token counts.
	ts, _ := ollamaServer(t, ollamaChunk(t, map[string]any{
		"message": map[string]any{"content": `{"review": "ok"}`}, "done": true,
		"done_reason": "stop", "prompt_eval_count": 101, "eval_count": 100,
	}))
	o := Ollama{URL: ts.URL, Ctx: 200, MaxOut: 100, Model: "m"}
	_, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", "P", ts.URL)
	if err == nil || !strings.Contains(err.Error(), "context full (101+100 of 200 tokens)") {
		t.Fatalf("want context-full error, got %v", err)
	}
}

func TestOllamaPromptTooLong(t *testing.T) {
	// Checked before any HTTP call: a garbage URL proves no request leaves the process.
	o := Ollama{URL: "http://127.0.0.1:1", Ctx: 100, MaxOut: 10, Model: "m"}
	_, err := o.Call(context.Background(), Attempt{Model: "m", Effort: "medium"}, "S", strings.Repeat("x", 400), "")
	if err == nil || !strings.Contains(err.Error(), "prompt too long for the 100-token context") {
		t.Fatalf("want prompt-too-long guard, got %v", err)
	}
}

// claudeCodeScript writes a fake `claude` CLI: records the oauth token, args and stdin,
// then prints the fixture. Paths are absolute, no network anywhere.
func claudeCodeScript(t *testing.T, dir, stdout string) string {
	t.Helper()
	s := "#!/bin/sh\n" +
		`printf '%s' "$CLAUDE_CODE_OAUTH_TOKEN" > ` + filepath.Join(dir, "token.txt") + "\n" +
		`printf '%s|' "$@" > ` + filepath.Join(dir, "args.txt") + "\n" +
		`cat > ` + filepath.Join(dir, "prompt.txt") + "\n" +
		"printf '%s' '" + stdout + "'\n"
	p := filepath.Join(dir, "fake-claude")
	if err := os.WriteFile(p, []byte(s), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func readRec(t *testing.T, dir, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		t.Fatalf("fake cli did not record %s: %v", name, err)
	}
	return string(b)
}

func TestClaudeCodeCallSuccess(t *testing.T) {
	dir := t.TempDir()
	res := `{"result": "CHOICE-1", "usage": {"input_tokens": 100, "cache_creation_input_tokens": 10, "cache_read_input_tokens": 20, "output_tokens": 30}, "total_cost_usd": 0.05, "modelUsage": {"claude-sonnet-5-5": {}, "claude-haiku-5-5": {}}}`
	bin := claudeCodeScript(t, dir, res)
	cc := ClaudeCode{Bin: bin}
	out, err := cc.Call(context.Background(), Attempt{Provider: "claude-code", Model: "sonnet", Effort: "xhigh"}, "SYS-PROMPT", "THE-PROMPT", "oauth-token-1")
	if err != nil {
		t.Fatalf("claude-code call failed: %v", err)
	}
	if out.Text != "CHOICE-1" {
		t.Fatalf("text = %q", out.Text)
	}
	// Anthropic cache reads count (the twin normalizes every provider to cached_tokens first,
	// remote_server.py:1005): input = input_tokens - cache_read
	want := map[string]int{"input": 80, "cacheWrite": 10, "cacheRead": 20, "output": 30, "cost": 50000, "models": 2}
	for k, v := range want {
		if out.Usage[k] != v {
			t.Fatalf("usage[%s] = %d, want %d (usage %v)", k, out.Usage[k], v, out.Usage)
		}
	}
	if tok := readRec(t, dir, "token.txt"); tok != "oauth-token-1" {
		t.Fatalf("oauth token not passed through env: %q", tok)
	}
	args := readRec(t, dir, "args.txt")
	for _, frag := range []string{"-p|", "--tools||", "--system-prompt|SYS-PROMPT|", "--output-format|json|", "--model|sonnet|", "--effort|xhigh|"} {
		if !strings.Contains(args, frag) {
			t.Fatalf("args missing %q: %q", frag, args)
		}
	}
	if prompt := readRec(t, dir, "prompt.txt"); prompt != "THE-PROMPT" {
		t.Fatalf("prompt not sent on stdin: %q", prompt)
	}
}

func TestClaudeCodeDefaultEffort(t *testing.T) {
	dir := t.TempDir()
	bin := claudeCodeScript(t, dir, `{"result": "x"}`)
	cc := ClaudeCode{Bin: bin}
	if _, err := cc.Call(context.Background(), Attempt{Model: "sonnet"}, "S", "P", "k"); err != nil {
		t.Fatal(err)
	}
	if args := readRec(t, dir, "args.txt"); !strings.Contains(args, "--effort|low|") {
		t.Fatalf("empty effort must default to low, args: %q", args)
	}
}

func TestClaudeCodeCallFailure(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "failing")
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho boom-cli-failed >&2\nexit 3\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	cc := ClaudeCode{Bin: p}
	_, err := cc.Call(context.Background(), Attempt{Model: "sonnet"}, "S", "P", "k")
	if err == nil || !strings.Contains(err.Error(), "boom-cli-failed") {
		t.Fatalf("want the CLI's stderr in the error, got %v", err)
	}
}

// 2026-12-22: the log only showed usage numbers, and the chain kept calling an account that was out of quota.
func TestClaudeCodeNamesTheLimit(t *testing.T) {
	p := filepath.Join(t.TempDir(), "limited")
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho '{\"usage\":{\"input_tokens\":0},\"is_error\":true,\"result\":\"You hit your session limit\"}'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	_, err := ClaudeCode{Bin: p}.Call(context.Background(), Attempt{Model: "haiku"}, "S", "P", "k")
	if err == nil || err.Error() != "You hit your session limit" || !quotaRE.MatchString(err.Error()) {
		t.Fatalf("want the limit message, read as a quota failure, got %v", err)
	}
}

func TestClaudeCodeBadJSON(t *testing.T) {
	dir := t.TempDir()
	bin := claudeCodeScript(t, dir, "NOT JSON AT ALL")
	cc := ClaudeCode{Bin: bin}
	out, err := cc.Call(context.Background(), Attempt{Model: "sonnet"}, "S", "P", "k")
	if err == nil {
		t.Fatal("unparseable stdout must error")
	}
	if out.Text != "NOT JSON AT ALL" {
		t.Fatalf("raw stdout kept in text: %q", out.Text)
	}
}

func TestClaudeCodeCancelIsSkip(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "sleepy")
	if err := os.WriteFile(p, []byte("#!/bin/sh\nsleep 5\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	cc := ClaudeCode{Bin: p}
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	_, err := cc.Call(ctx, Attempt{Model: "sonnet"}, "S", "P", "k")
	if !errors.Is(err, ErrSkip) {
		t.Fatalf("a cancelled CLI call is the player's skip, got %v", err)
	}
}

func TestUsageOf(t *testing.T) {
	u := map[string]any{
		"input_tokens":                110.0,
		"output_tokens":               40.0,
		"cache_creation_input_tokens": 10.0,
		"prompt_tokens_details":       map[string]any{"cached_tokens": 60.0},
	}
	got := usageOf(u, nil)
	want := map[string]int{"input": 50, "cacheWrite": 10, "cacheRead": 60, "output": 40}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("usage[%s] = %d, want %d (%v)", k, got[k], v, got)
		}
	}
	// cached > input: the non-cached part clamps at 0 instead of going negative.
	neg := usageOf(map[string]any{"input_tokens": 5.0, "prompt_tokens_details": map[string]any{"cached_tokens": 10.0}}, nil)
	if neg["input"] != 0 {
		t.Fatalf("input must clamp at 0, got %d", neg["input"])
	}
	if got := usageOf(nil, nil); got["input"] != 0 || got["output"] != 0 {
		t.Fatalf("empty usage: %v", got)
	}
}

func TestFirstJSON(t *testing.T) {
	for _, tc := range []struct {
		in   string
		want string // the JSON-decoded key we probe, "" = expect nil
		key  string
		val  string
	}{
		{"```json\n{\"a\": \"1\"}\n```", "a", "a", "1"},
		{"prose before {\"b\": \"2\"} tail", "b", "b", "2"},
		{"{\"x\": \"1\"} then {\"y\": \"2\"}", "x", "x", "1"},
		{"{\"o\": {\"k\": [1, 2]}}", "o", "o", ""},
	} {
		v := firstJSON(tc.in)
		if v == nil {
			t.Fatalf("firstJSON(%q) = nil", tc.in)
		}
		m, _ := v.(map[string]any)
		if m == nil {
			t.Fatalf("firstJSON(%q) not an object: %T", tc.in, v)
		}
		if _, ok := m[tc.key]; !ok {
			t.Fatalf("firstJSON(%q) missing key %s: %v", tc.in, tc.key, m)
		}
	}
	for _, bad := range []string{"no braces at all", "{ oops", "{", ""} {
		if v := firstJSON(bad); v != nil {
			t.Fatalf("firstJSON(%q) = %v, want nil", bad, v)
		}
	}
}

func TestHTTPTimeoutFor(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if d := httpTimeoutFor(ctx); d <= 4*time.Second || d > 5*time.Second {
		t.Fatalf("deadline ctx: %v, want just under the remaining budget", d)
	}
	if d := httpTimeoutFor(context.Background()); d != 120*time.Second {
		t.Fatalf("no deadline: %v, want 120s", d)
	}
}

func TestEnvKey(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "keys.env")
	body := "ANTHROPIC_API_KEY=sk-ant-1\nOPENAI_API_KEY=  spaced  \n#comment\nGEMINI_API_KEY=AIza-3\n"
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := envKey(p, "ANTHROPIC_API_KEY"); got != "sk-ant-1" {
		t.Fatalf("ANTHROPIC_API_KEY = %q", got)
	}
	if got := envKey(p, "OPENAI_API_KEY"); got != "spaced" {
		t.Fatalf("value must be trimmed: %q", got)
	}
	if got := envKey(p, "DEEPINFRA_API_KEY"); got != "" {
		t.Fatalf("missing env = %q", got)
	}
	if got := envKey(filepath.Join(dir, "nope.env"), "ANTHROPIC_API_KEY"); got != "" {
		t.Fatalf("missing file = %q", got)
	}
}

// The cloud providers keep their endpoints hardcoded; make sure a plain transport-level
// HTTP failure maps into the error string the chain matches on (the quota/timeout words).
func TestHTTPErrorShape(t *testing.T) {
	e := &HTTPError{Code: 429, Body: "rate limit exceeded"}
	if got := e.Error(); got != "HTTP 429: rate limit exceeded" {
		t.Fatalf("HTTPError text = %q", got)
	}
	if !quotaRE.MatchString(e.Error()) {
		t.Fatal("a 429 must read as a quota failure to the chain")
	}
	if quotaRE.MatchString((&HTTPError{Code: 500, Body: "internal"}).Error()) {
		t.Fatal("a 5xx must not read as a quota failure")
	}
}
