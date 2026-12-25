package ai

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

// TestBoardFacts: a replay frame becomes unit facts, flags, bases and one position line per frame.
func TestBoardFacts(t *testing.T) {
	state := map[string]any{"state": map[string]any{
		"units": []any{
			map[string]any{"id": "a", "name": "Gundam Aerial", "team": "fed", "zone": "board", "hp": 3, "maxHp": 16, "vp": 10, "q": 7, "r": 5, "upgrades": map[string]any{"speed": 1},
				"weapons": []any{map[string]any{"name": "Beam Sabers", "timeline": 3, "range": 1, "strength": 3}, map[string]any{"name": "Bop", "timeline": 3, "range": "SP", "strength": 5}}},
			map[string]any{"id": "h", "name": "Gundam [Hero of Side 7]", "team": "zeon", "zone": "reserve", "hp": 15, "maxHp": 15, "vp": 8},
		},
		"objectives": []any{map[string]any{"number": 1, "q": 8, "r": 8, "vp": 5, "owner": "fed"}},
		"hands":      map[string]any{"fed": []any{"bit-shield"}, "zeon": []any{}},
	}}
	body, _ := json.Marshal(state)
	frames, _ := json.Marshal([]any{map[string]any{"n": 2, "body": string(body)}})
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	_, _ = w.Write(frames)
	_ = w.Close()
	rec := map[string]any{"scenario": "sleeping-leviathan", "log": []any{"P1 R1: start", "P2 R7: x"}, "replay": "z" + base64.StdEncoding.EncodeToString(gz.Bytes())}
	got := BoardFacts(rec)
	for _, want := range []string{"zeon 7,0 · fed 7,12", "Unit Gundam Aerial (fed): 16 HP, worth 10 VP; Beam Sabers range 1 S3 TL3; Bop range SP S5 TL3", "flag 1 at 8,8 (5 VP)",
		"#2 P2 R7 | fed Gundam Aerial 3/16 @7,5 spd+1, zeon Hero of Side 7 15/15 @reserve | flags 1:fed | in hand fed: bit-shield; zeon: "} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in:\n%s", want, got)
		}
	}
	if BoardFacts(map[string]any{}) != "" {
		t.Fatal("no replay must give no board")
	}
}
