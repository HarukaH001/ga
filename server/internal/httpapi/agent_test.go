package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

// TestAgentAPI: a listed bearer token reads history/events read-only; a wrong token or a POST
// gets nothing, and the token opens no other /api route.
func TestAgentAPI(t *testing.T) {
	tok := "agent-test-token-0123456789abcdefghijkl"
	t.Setenv("GA_AGENT_TOKEN_SHA256", sha256hex(tok))
	f := boot(t)
	bearer := map[string]string{"authorization": "Bearer " + tok}

	rec := map[string]any{"mode": "ai", "winner": "fed", "vp": map[string]any{"fed": 3, "zeon": 1},
		"sides": map[string]any{"fed": map[string]any{"name": "A"}, "zeon": map[string]any{"name": "B"}}}
	code, _, body := f.do(http.MethodPost, "/api/history", map[string]any{"record": rec}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("save: %d %s", code, body)
	}
	id, _ := jsonMap(t, body)["id"].(string)

	if code, _, body = f.do(http.MethodGet, "/api/agent/history", nil, bearer); code != 200 || len(jsonArr(t, body)) != 1 {
		t.Fatalf("list: %d %s", code, body)
	}
	if code, _, body = f.do(http.MethodGet, "/api/agent/history/"+id, nil, bearer); code != 200 || jsonMap(t, body)["winner"] != "fed" {
		t.Fatalf("get: %d %s", code, body)
	}
	if code, _, body = f.do(http.MethodGet, "/api/agent/events?n=5", nil, bearer); code != 200 || !strings.HasPrefix(string(body), "[") {
		t.Fatalf("events: %d %s", code, body)
	}
	if code, _, _ = f.do(http.MethodGet, "/api/agent/log?unit=sshd", nil, bearer); code != 400 {
		t.Fatalf("unit allowlist: %d", code)
	}
	if code, _, _ = f.do(http.MethodPost, "/api/agent/history", map[string]any{}, bearer); code != 405 {
		t.Fatalf("post: %d", code)
	}
	if code, _, _ = f.do(http.MethodGet, "/api/agent/history", nil, map[string]string{"authorization": "Bearer " + tok + "x"}); code == 200 {
		t.Fatal("wrong token got in")
	}
	if code, _, _ = f.do(http.MethodGet, "/api/access", nil, bearer); code == 200 {
		t.Fatal("token opened a non-agent route")
	}
}
