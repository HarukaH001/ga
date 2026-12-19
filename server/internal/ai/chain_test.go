package ai

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func testFiles(t *testing.T) Files {
	dir := t.TempDir()
	return Files{
		State: filepath.Join(dir, "state.json"), Now: filepath.Join(dir, "now.json"),
		JobsDir: filepath.Join(dir, "jobs"), Playbook: filepath.Join(dir, "playbook.md"),
		UsageLog: filepath.Join(dir, "usage.log"), DecisionLog: filepath.Join(dir, "dec.log"),
		AuditLog: filepath.Join(dir, "audit.jsonl"), Ledger: filepath.Join(dir, "ledger.jsonl"),
		TokenFile: filepath.Join(dir, "keys.env"),
	}
}

// TestFallbackShape: the slim chain — pick -> Ollama -> Claude Haiku stage -> the one last fallback.
func TestFallbackShape(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true } // deterministic: the Mac is "up"
	// keys: write anthropic + openrouter-play so those stages exist
	_ = c.SaveToken("anthropic", "sk-ant-api03-"+repeat("a", 30))
	_ = c.SaveToken("openrouter-play", "sk-or-"+repeat("b", 30))
	lf := &Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "medium"}
	uses := c.Fallbacks(Use{Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}, false, nil, lf)
	if len(uses) == 0 || uses[0].Provider != "ollama" {
		t.Fatalf("pick first, got %v", uses)
	}
	foundClaude, foundGLM := false, false
	for _, u := range uses {
		if u.Provider == "anthropic" && u.Model == "claude-haiku-5-5" {
			foundClaude = true
		}
		if u.Provider == "openrouter-play" && u.Model == "z-ai/glm-5.3-flash" {
			foundGLM = true
		}
	}
	if !foundClaude || !foundGLM {
		t.Fatalf("missing stages: %+v", uses)
	}
	// the crowd (openai/gemini/deepinfra) must stay out even with keys
	_ = c.SaveToken("openai", "sk-"+repeat("c", 30))
	_ = c.SaveToken("gemini", "AIza"+repeat("d", 30))
	uses = c.Fallbacks(Use{Provider: "ollama", Model: "qwen3.5:9b"}, false, nil, lf)
	for _, u := range uses {
		if u.Provider == "openai" || u.Provider == "gemini" {
			t.Fatalf("crowd provider leaked into the chain: %+v", uses)
		}
	}
}

// TestTokenFile: keys saved in the 600 env file, removed cleanly.
func TestTokenFile(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	c.OllamaUpFn = func() bool { return false }
	_ = c.SaveToken("anthropic", "keyA")
	_ = c.SaveToken("openai", "keyB")
	if c.Token("anthropic") != "keyA" || c.Token("openai") != "keyB" {
		t.Fatalf("keys not read back: %q %q", c.Token("anthropic"), c.Token("openai"))
	}
	_ = c.SaveToken("anthropic", "")
	if c.Token("anthropic") != "" || c.Token("openai") != "keyB" {
		t.Fatalf("remove broken")
	}
}

// TestMarkOrphans: a restart marks only this pod's pending jobs errored.
func TestMarkOrphans(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	c := NewChain(files, nil, Ollama{}, "", "")
	own := filepath.Join(files.JobsDir, "abababababababab.json")
	other := filepath.Join(files.JobsDir, "cdcdcdcdcdcdcdcd.json")
	writeJSON(t, own, map[string]any{"pending": true, "user": "u1", "pod": "8092"})
	writeJSON(t, other, map[string]any{"pending": true, "user": "u1", "pod": "8091"})
	c.MarkOrphans("8092")
	ownD := readJSON(t, own)
	if res, _ := ownD["result"].(map[string]any); res == nil || !contains(res["error"], "restarted") {
		t.Fatalf("own job not marked: %v", ownD)
	}
	otherD := readJSON(t, other)
	if otherD["result"] != nil {
		t.Fatalf("another pod's job was touched: %v", otherD)
	}
}

// TestAuditLine: one JSONL line with the fields the debug panel reads.
func TestAuditLine(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	c.OllamaUpFn = func() bool { return false }
	c.Audit(Use{Provider: "openai", Model: "gpt-6.2-sol", Effort: "high"}, "sys", "prompt", "out", "", 1234, 0,
		map[string]int{"input": 40, "cacheRead": 60, "output": 9}, "")
	b, err := os.ReadFile(files.AuditLog)
	if err != nil {
		t.Fatal(err)
	}
	var e map[string]any
	if json.Unmarshal(b, &e) != nil {
		t.Fatal("audit line not JSON")
	}
	if e["provider"] != "openai" || e["promptChars"] == float64(0) {
		t.Fatalf("audit fields wrong: %v", e)
	}
}

// TestSkipJob: skip marks the shared job file for cross-pod handover.
func TestSkipJob(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, nil, Ollama{}, "", "")
	_ = os.MkdirAll(files.JobsDir, 0o755)
	job := "abababababababab"
	path := filepath.Join(files.JobsDir, job+".json")
	writeJSON(t, path, map[string]any{"pending": true, "started": 1, "user": "u1"})
	res := c.Skip(job, "u1")
	if res["ok"] != true {
		t.Fatalf("skip failed: %v", res)
	}
	if c.Skip(job, "other")["error"] == nil {
		t.Fatal("another viewer's skip must be refused")
	}
}

func writeJSON(t *testing.T, path string, v any) {
	b, _ := json.Marshal(v)
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func readJSON(t *testing.T, path string) map[string]any {
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if json.Unmarshal(b, &m) != nil {
		t.Fatal("bad json")
	}
	return m
}

func contains(v any, sub string) bool {
	s, _ := v.(string)
	return s != "" && len(sub) > 0 && indexOf(s, sub) >= 0
}

func indexOf(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func repeat(s string, n int) string {
	out := ""
	for i := 0; i < n; i++ {
		out += s
	}
	return out
}
