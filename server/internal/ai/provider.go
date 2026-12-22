package ai

// providers.go: one interface, eight implementations — the exact request/response shapes the
// Python server used, including the error strings the UI and tests match on.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Attempt is one model call's identity.
type Attempt struct {
	Provider string
	Model    string
	Effort   string
}

// CallResult: the model's text plus usage in Anthropic field names.
type CallResult struct {
	Text     string
	Usage    map[string]int
	Cost     *float64
	Thinking string
}

// ErrSkip: the player pressed skip — abandon this provider's call, the next one answers.
var ErrSkip = errors.New("skipped by the player")

// SkipFunc: checked before/during a call; true abandons the current provider.
type SkipFunc func() bool

var httpClient = &http.Client{}

// tokenMeBase: TokenMe's OpenAI-compatible gateway ("change only base_url").
const tokenMeBase = "https://api.tokenme.limited/api/v1"

// Provider calls one model. Implementations must honour ctx cancellation and skip.
type Provider interface {
	Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error)
}

// ---------- shared HTTP helper ----------

func postJSON(ctx context.Context, url string, body any, headers map[string]string, timeout time.Duration) (map[string]any, error) {
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, &HTTPError{Code: resp.StatusCode, Body: string(raw)}
	}
	var out map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	return out, nil
}

type HTTPError struct {
	Code int
	Body string
}

func (e *HTTPError) Error() string { return fmt.Sprintf("HTTP %d: %s", e.Code, e.Body) }

func usageOf(u map[string]any, cost *float64) map[string]int {
	get := func(k string) int {
		if f, ok := u[k].(float64); ok {
			return int(f)
		}
		return 0
	}
	pd, _ := u["prompt_tokens_details"].(map[string]any)
	cached := 0
	if pd != nil {
		if f, ok := pd["cached_tokens"].(float64); ok {
			cached = int(f)
		}
	}
	if cached == 0 { // Anthropic reports cache reads at the top level; the twin normalizes every provider to cached_tokens
		cached = get("cache_read_input_tokens")
	}
	out := map[string]int{
		"input":      get("input_tokens") - cached,
		"cacheWrite": get("cache_creation_input_tokens"),
		"cacheRead":  cached,
		"output":     get("output_tokens"),
	}
	if out["input"] < 0 {
		out["input"] = 0
	}
	_ = cost
	return out
}

// ---------- openrouter (also openrouter-play) ----------

type OpenRouter struct{ Play bool }

func (o OpenRouter) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	body := map[string]any{
		"model": a.Model,
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": prompt},
		},
		"max_tokens": 32000, // GLM via OpenRouter hit 16000 on reasoning alone
	}
	if a.Effort != "" {
		body["reasoning"] = map[string]string{"effort": a.Effort}
	}
	res, err := postJSON(ctx, "https://openrouter.ai/api/v1/chat/completions", body, map[string]string{"Authorization": "Bearer " + key}, httpTimeoutFor(ctx))
	if err != nil {
		return CallResult{}, err
	}
	choice, _ := (res["choices"].([]any))[0].(map[string]any)
	msg, _ := choice["message"].(map[string]any)
	u, _ := res["usage"].(map[string]any)
	usage := usageOf(u, nil)
	if cost, ok := u["cost"].(float64); ok {
		usage["cost"] = int(cost * 1e6) // store micro-dollars as int; the chain divides back
	}
	text := toString(msg["content"])
	if text == "" { // thinking models (GLM) can spend max_tokens on reasoning: say why, not just "no JSON"
		reasoning := toString(msg["reasoning"])
		if firstJSON(reasoning) == nil {
			fr := toString(choice["finish_reason"])
			return CallResult{}, fmt.Errorf("empty answer (finish_reason=%s, reasoning %d chars)", fr, len(reasoning))
		}
		text = reasoning
	}
	return CallResult{Text: text, Usage: usage, Thinking: clip(toString(msg["reasoning"]), 100000)}, nil
}

// ---------- deepinfra ----------

type DeepInfra struct {
	PriceFor func(model string) ([]float64, bool)
}

func (d DeepInfra) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	body := map[string]any{
		"model":      a.Model,
		"messages":   []map[string]string{{"role": "system", "content": system}, {"role": "user", "content": prompt}},
		"max_tokens": 16000,
	}
	if a.Effort != "" {
		body["reasoning_effort"] = a.Effort
	}
	res, err := postJSON(ctx, "https://api.deepinfra.com/v1/openai/chat/completions", body, map[string]string{"Authorization": "Bearer " + key}, httpTimeoutFor(ctx))
	if err != nil {
		return CallResult{}, err
	}
	u, _ := res["usage"].(map[string]any)
	usage := usageOf(u, nil)
	var cost *float64
	if est, ok := u["estimated_cost"].(float64); ok {
		cost = &est
	} else if price, ok := d.PriceFor(a.Model); ok && len(price) == 3 {
		est := (float64(usage["input"])*price[0] + float64(usage["cacheRead"])*price[2] + float64(usage["output"])*price[1]) / 1e6
		cost = &est
	}
	text := ""
	if choices, ok := res["choices"].([]any); ok && len(choices) > 0 {
		if m, ok := choices[0].(map[string]any)["message"].(map[string]any); ok {
			text = toString(m["content"])
		}
	}
	return CallResult{Text: text, Usage: usage, Cost: cost}, nil
}

// ---------- tokenme (OpenAI-compatible gateway; flat monthly quota) ----------

type TokenMe struct{}

func (TokenMe) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	body := map[string]any{
		"model":      a.Model,
		"messages":   []map[string]string{{"role": "system", "content": system}, {"role": "user", "content": prompt}},
		"max_tokens": 16000,
	}
	if a.Effort != "" {
		body["reasoning_effort"] = a.Effort
	}
	res, err := postJSON(ctx, tokenMeBase+"/chat/completions", body, map[string]string{"Authorization": "Bearer " + key}, httpTimeoutFor(ctx))
	if err != nil && a.Effort != "" { // a gateway model that rejects reasoning_effort: ask again at its own default
		var he *HTTPError
		if errors.As(err, &he) && he.Code == 400 {
			delete(body, "reasoning_effort")
			res, err = postJSON(ctx, tokenMeBase+"/chat/completions", body, map[string]string{"Authorization": "Bearer " + key}, httpTimeoutFor(ctx))
		}
	}
	if err != nil {
		return CallResult{}, err
	}
	choice := map[string]any{}
	if choices, ok := res["choices"].([]any); ok && len(choices) > 0 {
		choice, _ = choices[0].(map[string]any)
	}
	msg, _ := choice["message"].(map[string]any)
	u, _ := res["usage"].(map[string]any)
	usage := usageOf(u, nil)
	reasoning := toString(msg["reasoning_content"])
	if reasoning == "" {
		reasoning = toString(msg["reasoning"])
	}
	text := toString(msg["content"])
	if text == "" { // thinking models can spend max_tokens on reasoning: answer there rather than "no JSON"
		if firstJSON(reasoning) == nil {
			return CallResult{}, fmt.Errorf("empty answer (finish_reason=%s, reasoning %d chars)", toString(choice["finish_reason"]), len(reasoning))
		}
		text = reasoning
	}
	// The package is a monthly quota, so a call costs nothing extra — show $0, not a guessed per-token price.
	zero := 0.0
	return CallResult{Text: text, Usage: usage, Cost: &zero, Thinking: clip(reasoning, 100000)}, nil
}

// ---------- ollama (the Mac; streamed so the player's skip aborts mid-think) ----------

type Ollama struct {
	URL    string
	Ctx    int
	MaxOut int
	Model  string
}

var askClaude = regexp.MustCompile(`\{[^{}]*"askClaude"[\s\S]*\}`)

func (o Ollama) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	if (len(system)+len(prompt))/4 > int(float64(o.Ctx)*0.9) {
		return CallResult{}, fmt.Errorf("prompt too long for the %d-token context", o.Ctx)
	}
	think := true
	if a.Effort == "none" {
		think = false
	}
	body := map[string]any{
		"model": a.Model, "format": "json", "keep_alive": "30m",
		"options": map[string]any{"num_predict": o.MaxOut},
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": prompt},
		},
	}
	if a.Effort != "" {
		body["think"] = think
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(key, "/")+"/api/chat", bytes.NewReader(b))
	if err != nil {
		return CallResult{}, err
	}
	req.Header.Set("content-type", "application/json")
	// streamed so the player's skip aborts mid-think: every chunk checks the flag
	client := &http.Client{Timeout: 0}
	resp, err := client.Do(req)
	if err != nil {
		return CallResult{}, err
	}
	defer resp.Body.Close()
	dec := json.NewDecoder(resp.Body)
	var text, thinking strings.Builder
	usage := map[string]int{"input": 0, "output": 0, "cost": 0}
	doneReason := ""
	for {
		if ctx.Err() != nil { // skip: the caller cancels the context
			return CallResult{}, ErrSkip
		}
		var chunk map[string]any
		if err := dec.Decode(&chunk); err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return CallResult{}, err
		}
		if ctx.Err() != nil {
			return CallResult{}, ErrSkip
		}
		m, _ := chunk["message"].(map[string]any)
		text.WriteString(toString(m["content"]))
		thinking.WriteString(toString(m["thinking"]))
		if done, _ := chunk["done"].(bool); done {
			if f, ok := chunk["prompt_eval_count"].(float64); ok {
				usage["input"] = int(f)
			}
			if f, ok := chunk["eval_count"].(float64); ok {
				usage["output"] = int(f)
			}
			doneReason = toString(chunk["done_reason"])
			break
		}
	}
	if usage["input"]+usage["output"] >= int(float64(o.Ctx)*0.98) { // Ollama drops what does not fit without an error
		return CallResult{}, fmt.Errorf("context full (%d+%d of %d tokens)", usage["input"], usage["output"], o.Ctx)
	}
	if doneReason == "length" && firstJSON(text.String()) == nil {
		return CallResult{}, fmt.Errorf("thinking cut at %d tokens", o.MaxOut) // the chain hands this decision to Claude Haiku
	}
	return CallResult{Text: text.String(), Usage: usage, Thinking: clip(thinking.String(), 100000)}, nil
}

// ---------- anthropic ----------

type Anthropic struct{}

func (Anthropic) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	body := map[string]any{
		"model":      a.Model,
		"max_tokens": 16000,
		"messages":   []map[string]string{{"role": "user", "content": prompt}},
		"system":     []map[string]any{{"type": "text", "text": system, "cache_control": map[string]string{"type": "ephemeral"}}},
	}
	headers := map[string]string{"x-api-key": key, "anthropic-version": "2023-06-01"}
	if a.Effort != "" {
		body["output_config"] = map[string]string{"effort": a.Effort}
	}
	if !strings.Contains(a.Model, "haiku") { // on a safety decline the API re-runs on a fallback model
		body["fallbacks"] = "default"
		headers["anthropic-beta"] = "server-side-fallback-2026-07-01"
	}
	res, err := postJSON(ctx, "https://api.anthropic.com/v1/messages", body, headers, httpTimeoutFor(ctx))
	if err != nil {
		return CallResult{}, err
	}
	if toString(res["stop_reason"]) == "refusal" {
		return CallResult{}, errors.New("Anthropic declined the request")
	}
	u, _ := res["usage"].(map[string]any)
	var text strings.Builder
	if blocks, ok := res["content"].([]any); ok {
		for _, b := range blocks {
			if m, ok := b.(map[string]any); ok && toString(m["type"]) == "text" {
				text.WriteString(toString(m["text"]))
			}
		}
	}
	return CallResult{Text: text.String(), Usage: usageOf(u, nil)}, nil
}

// ---------- openai ----------

type OpenAI struct{}

func (OpenAI) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	body := map[string]any{"model": a.Model, "instructions": system, "input": prompt, "max_output_tokens": 25000}
	if a.Effort != "" {
		body["reasoning"] = map[string]string{"effort": a.Effort}
	}
	res, err := postJSON(ctx, "https://api.openai.com/v1/responses", body, map[string]string{"authorization": "Bearer " + key}, httpTimeoutFor(ctx))
	if err != nil {
		return CallResult{}, err
	}
	var text strings.Builder
	var think strings.Builder
	if out, ok := res["output"].([]any); ok {
		for _, o := range out {
			m, _ := o.(map[string]any)
			switch toString(m["type"]) {
			case "message":
				if cs, ok := m["content"].([]any); ok {
					for _, c := range cs {
						if cm, ok := c.(map[string]any); ok && toString(cm["type"]) == "output_text" {
							text.WriteString(toString(cm["text"]))
						}
					}
				}
			case "reasoning":
				if ss, ok := m["summary"].([]any); ok {
					for _, s := range ss {
						if sm, ok := s.(map[string]any); ok {
							think.WriteString(toString(sm["text"]))
						}
					}
				}
			}
		}
	}
	u, _ := res["usage"].(map[string]any)
	return CallResult{Text: text.String(), Usage: usageOf(u, nil), Thinking: clip(think.String(), 100000)}, nil
}

// ---------- gemini ----------

type Gemini struct{}

func (Gemini) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	gen := map[string]any{}
	if a.Effort != "" && a.Effort != "medium" { // medium = the model's own default thinking level
		gen["thinkingConfig"] = map[string]string{"thinkingLevel": a.Effort}
	}
	body := map[string]any{
		"systemInstruction": map[string]any{"parts": []map[string]string{{"text": system}}},
		"contents":          []map[string]any{{"role": "user", "parts": []map[string]string{{"text": prompt}}}},
	}
	if len(gen) > 0 {
		body["generationConfig"] = gen
	}
	res, err := postJSON(ctx, "https://generativelanguage.googleapis.com/v1beta/models/"+a.Model+":generateContent", body, map[string]string{"x-goog-api-key": key}, httpTimeoutFor(ctx))
	if err != nil {
		return CallResult{}, err
	}
	var text, think strings.Builder
	if cands, ok := res["candidates"].([]any); ok && len(cands) > 0 {
		cm, _ := cands[0].(map[string]any)
		content, _ := cm["content"].(map[string]any)
		parts, _ := content["parts"].([]any)
		for _, p := range parts {
			pm, _ := p.(map[string]any)
			if thought, _ := pm["thought"].(bool); thought {
				think.WriteString(toString(pm["text"]))
			} else {
				text.WriteString(toString(pm["text"]))
			}
		}
	}
	u, _ := res["usageMetadata"].(map[string]any)
	get := func(k string) int {
		if f, ok := u[k].(float64); ok {
			return int(f)
		}
		return 0
	}
	cached := get("cachedContentTokenCount")
	usage := map[string]int{
		"input":      get("promptTokenCount") - cached,
		"cacheRead":  cached,
		"output":     get("candidatesTokenCount") + get("thoughtsTokenCount"),
		"cacheWrite": 0,
	}
	return CallResult{Text: text.String(), Usage: usage, Thinking: clip(think.String(), 100000)}, nil
}

// ---------- claude-code (the CLI; subscription billing) ----------

type ClaudeCode struct {
	Bin  string
	Home string
}

func (c ClaudeCode) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	eff := a.Effort
	if eff == "" {
		eff = "low"
	}
	cmd := exec.CommandContext(ctx, c.Bin, "-p", "--tools", "", "--system-prompt", system,
		"--strict-mcp-config", "--disable-slash-commands", "--output-format", "json",
		"--model", a.Model, "--effort", eff)
	cmd.Env = append(os.Environ(), "CLAUDE_CODE_OAUTH_TOKEN="+key)
	if c.Home != "" {
		cmd.Dir = c.Home
	}
	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Stdin = strings.NewReader(prompt)
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return CallResult{}, ErrSkip
		}
		var failed struct{ Result string }
		if json.Unmarshal([]byte(stdout.String()), &failed) == nil && failed.Result != "" { // the reason ("You've hit your limit") sits behind 1000 characters of usage numbers
			return CallResult{}, errors.New(failed.Result)
		}
		return CallResult{}, errors.New(strings.TrimSpace(stderr.String()) + " " + strings.TrimSpace(stdout.String()))
	}
	var res map[string]any
	if json.Unmarshal([]byte(stdout.String()), &res) != nil {
		return CallResult{Text: stdout.String()}, errors.New(stderr.String())
	}
	u, _ := res["usage"].(map[string]any)
	usage := usageOf(u, nil)
	if res["total_cost_usd"] != nil {
		if f, ok := res["total_cost_usd"].(float64); ok {
			usage["cost"] = int(f * 1e6)
		}
	}
	if mu, ok := res["modelUsage"].(map[string]any); ok {
		var names []string
		for k := range mu {
			names = append(names, k)
		}
		usage["models"] = len(names)
	}
	text := toString(res["result"])
	return CallResult{Text: text, Usage: usage}, nil
}

// ---------- shared helpers ----------

func toString(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func clip(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// tail: the LAST n chars — the reasoning handoff sends where the cut model left off, not its opening.
func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// firstJSON: the first JSON value in text (the models wrap answers in prose or ```json fences).
func firstJSON(text string) any {
	for i := 0; i < len(text); i++ {
		if text[i] != '{' {
			continue
		}
		if v, err := decodeJSONAt(text[i:]); err == nil {
			return v
		}
	}
	return nil
}

func decodeJSONAt(s string) (any, error) {
	dec := json.NewDecoder(strings.NewReader(s))
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, err
	}
	return v, nil
}

func httpTimeoutFor(ctx context.Context) time.Duration {
	if dl, ok := ctx.Deadline(); ok {
		return time.Until(dl)
	}
	return 120 * time.Second
}

// envKey reads a provider key from the 600 env file (KEY=value lines).
func envKey(file, env string) string {
	b, err := os.ReadFile(file)
	if err != nil {
		return ""
	}
	for _, line := range strings.Split(string(b), "\n") {
		if k, v, ok := strings.Cut(strings.TrimSpace(line), "="); ok && k == env {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

var tooWeak = regexp.MustCompile(`lite|nano`)
