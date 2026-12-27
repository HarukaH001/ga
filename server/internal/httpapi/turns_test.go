package httpapi

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"testing"
)

// TestTurnsAPI: a player sees the times of their own real games only, and one turn's board.
func TestTurnsAPI(t *testing.T) {
	f := boot(t)
	guest, _ := f.mintGuest("Hana")
	frame := func(n, serial, ms int) map[string]any {
		b, _ := json.Marshal(map[string]any{"state": map[string]any{"phase": 1, "round": 2, "activationSerial": serial, "clock": map[string]any{"fed": ms, "zeon": 0}}})
		return map[string]any{"n": n, "body": string(b)}
	}
	raw, _ := json.Marshal([]any{frame(0, 0, 0), frame(1, 1, 30000)})
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	_, _ = w.Write(raw)
	_ = w.Close()
	rec := map[string]any{"mode": "ai", "winner": "fed", "log": []any{"P1 R2: A — Zaku เริ่ม Activation"}, "replay": "z" + base64.StdEncoding.EncodeToString(gz.Bytes())}
	_, _, body := f.do(http.MethodPost, "/api/history", map[string]any{"record": rec}, ck(ownerToken))
	id, _ := jsonMap(t, body)["id"].(string)
	rec["training"] = true
	f.do(http.MethodPost, "/api/history", map[string]any{"record": rec}, ck(ownerToken))
	delete(rec, "training")
	delete(rec, "replay")
	f.do(http.MethodPost, "/api/history", map[string]any{"record": rec}, ck(ownerToken))

	for range 2 { // the second read comes from the cache
		code, _, body := f.do(http.MethodGet, "/api/turns", nil, ck(ownerToken))
		list := jsonArr(t, body)
		if code != 200 || len(list) != 1 || !bytes.Contains(body, []byte(`"unit":"Zaku","ms":30000`)) {
			t.Fatalf("turns: %d %s", code, body)
		}
	}
	if code, _, body := f.do(http.MethodGet, "/api/turns", nil, ck(guest)); code != 200 || len(jsonArr(t, body)) != 0 {
		t.Fatalf("someone else's games: %d %s", code, body)
	}
	if code, _, body := f.do(http.MethodGet, "/api/turns/"+id+"/0", nil, ck(ownerToken)); code != 200 || jsonMap(t, body)["body"] == "" {
		t.Fatalf("board: %d %s", code, body)
	}
	for _, p := range []string{"/api/turns/" + id + "/7", "/api/turns/" + id + "/x", "/api/turns/nope/0"} {
		if code, _, _ := f.do(http.MethodGet, p, nil, ck(ownerToken)); code != 404 {
			t.Fatalf("%s: %d", p, code)
		}
	}
}
