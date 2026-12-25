package httpapi

import (
	"net/http"
	"testing"
	"time"
)

// TestAnalysisRequestFlow: a guest asks once, the owner sees it pending and rejects it, the guest's
// update poll reports it; a guest cannot approve; Opus games are spotted by mode + model.
func TestAnalysisRequestFlow(t *testing.T) {
	f := boot(t)
	guest, gpid := f.mintGuest("Hana")
	code, _, body := f.do(http.MethodPost, "/api/history", map[string]any{"record": map[string]any{"mode": "ai", "scenarioName": "S", "winner": "fed"}}, ck(guest))
	if code != 200 {
		t.Fatalf("save: %d %s", code, body)
	}
	id, _ := jsonMap(t, body)["id"].(string)

	// The guest's daily free ask starts at once; the next one waits for the owner.
	defer func(n int) { GuestAnalysesPerDay = n }(GuestAnalysesPerDay)
	GuestAnalysesPerDay = 1
	_, _, body = f.do(http.MethodPost, "/api/history", map[string]any{"record": map[string]any{"mode": "ai", "scenarioName": "S", "winner": "fed"}}, ck(guest))
	free, _ := jsonMap(t, body)["id"].(string)
	if code, _, body = f.do(http.MethodPost, "/api/analysis", map[string]any{"id": free, "action": "request"}, ck(guest)); code != 200 || jsonMap(t, body)["status"] == "requested" {
		t.Fatalf("free request: %d %s", code, body)
	}
	// No AI key here, so the free run fails and its grant comes back.
	for i := 0; i < 50 && f.srv.History.AnalysisGet(free).Status == "running"; i++ {
		time.Sleep(20 * time.Millisecond)
	}
	if !f.srv.History.AnalysisGrant(gpid, 1) { // refunded; this uses it up, so the next ask waits
		t.Fatal("failed free run was not refunded")
	}

	if code, _, _ = f.do(http.MethodPost, "/api/analysis", map[string]any{"id": id, "action": "approve"}, ck(guest)); code != 400 {
		t.Fatalf("guest approve: %d", code)
	}
	code, _, body = f.do(http.MethodPost, "/api/analysis", map[string]any{"id": id, "action": "request"}, ck(guest))
	if code != 200 || jsonMap(t, body)["status"] != "requested" || jsonMap(t, body)["byName"] != "Hana" {
		t.Fatalf("request: %d %s", code, body)
	}
	if code, _, _ = f.do(http.MethodPost, "/api/analysis", map[string]any{"id": "nope", "action": "request"}, ck(guest)); code != 404 {
		t.Fatalf("unknown game: %d", code)
	}
	if code, _, _ = f.do(http.MethodGet, "/api/analysis/pending", nil, ck(guest)); code != 403 {
		t.Fatalf("guest pending: %d", code)
	}
	code, _, body = f.do(http.MethodGet, "/api/analysis/pending", nil, ck(ownerToken))
	if list := jsonArr(t, body); code != 200 || len(list) != 1 || list[0].(map[string]any)["id"] != id {
		t.Fatalf("pending: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/history", nil, ck(guest))
	seen := false
	for _, r := range jsonArr(t, body) {
		if row := r.(map[string]any); row["id"] == id {
			seen = row["analysis"] == "requested"
		}
	}
	if !seen {
		t.Fatalf("listed status: %s", body)
	}
	if code, _, body = f.do(http.MethodPost, "/api/analysis", map[string]any{"id": id, "action": "reject"}, ck(ownerToken)); code != 200 || jsonMap(t, body)["status"] != "rejected" {
		t.Fatalf("reject: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/analysis/updates?since=0", nil, ck(guest))
	done, _ := jsonMap(t, body)["done"].([]any)
	if code != 200 || len(done) == 0 || done[len(done)-1].(map[string]any)["status"] != "rejected" {
		t.Fatalf("updates: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/history/"+id, nil, ck(guest))
	if a, _ := jsonMap(t, body)["analysis"].(map[string]any); a["status"] != "rejected" {
		t.Fatalf("record analysis: %s", body)
	}

	for rec, want := range map[[2]string]bool{{"claude", "opus"}: true, {"cc", "claude-opus-5-5 high"}: true, {"claude", "haiku"}: false, {"ai", "opus"}: false} {
		if got := isOpusGame(map[string]any{"mode": rec[0], "model": rec[1]}); got != want {
			t.Fatalf("isOpusGame(%v) = %v", rec, got)
		}
	}
}
