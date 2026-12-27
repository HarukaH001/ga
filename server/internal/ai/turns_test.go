package ai

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"reflect"
	"testing"
)

func TestTurns(t *testing.T) {
	frame := func(n, phase, serial, fed, zeon, hp int, zone, owner string) map[string]any {
		b, _ := json.Marshal(map[string]any{"state": map[string]any{"phase": phase, "round": 3, "activationSerial": serial, "clock": map[string]any{"fed": fed, "zeon": zeon},
			"units":      []any{map[string]any{"id": "a", "team": "fed", "zone": zone, "hp": hp}},
			"objectives": []any{map[string]any{"number": 1, "owner": owner}}}})
		return map[string]any{"n": n, "body": string(b)}
	}
	raw, _ := json.Marshal([]any{
		frame(0, 1, 0, 0, 0, 9, "board", "fed"),
		frame(2, 1, 1, 20000, 0, 9, "board", "fed"),
		frame(3, 1, 2, 20000, 5000, 4, "board", "zeon"), // zeon hits "a" and takes the flag
		frame(4, 2, 2, 20000, 5000, 4, "board", "zeon"), // a timeline step, nobody acted
		frame(6, 2, 3, 95000, 5000, 4, "board", "zeon"),
		frame(7, 2, 5, 99000, 5000, 4, "reserve", "zeon"),  // two activations, the enemy's first: not one turn
		frame(9, 2, 7, 109000, 9000, 4, "reserve", "zeon"), // this side's turn, then the enemy's
	})
	var gz bytes.Buffer
	w := gzip.NewWriter(&gz)
	_, _ = w.Write(raw)
	_ = w.Close()
	rec := map[string]any{"sides": map[string]any{"fed": map[string]any{"name": "F"}, "zeon": map[string]any{"name": "Z"}}, "replay": "z" + base64.StdEncoding.EncodeToString(gz.Bytes()), "log": []any{
		"P1 R3: F — Gundam [Hero] Deploy บน Base", "P1 R3: x", "P1 R3: Z — Zaku เริ่ม Activation", "P1 R4: Timeline", "P2 R3: F — Gundam [Hero] เริ่ม Activation", "P2 R3: y", "P2 R3: Z — Zaku เริ่ม Activation", "P2 R3: F — Gundam [Hero] Deploy บน Base", "P2 R3: Z — Zaku เริ่ม Activation"}}
	got := Turns(rec)
	want := &TurnSide{MS: 109000, P1: 20000, Turns: []Turn{
		{Frame: 0, Phase: 1, Round: 3, Unit: "Gundam [Hero]", MS: 20000, Changed: []string{}},
		{Frame: 3, Phase: 2, Round: 3, Unit: "Gundam [Hero]", MS: 75000, Changed: []string{"hit", "flag"}},
		{Frame: 5, Phase: 2, Round: 3, Unit: "Gundam [Hero]", MS: 10000, Changed: []string{"lost"}},
	}}
	if !reflect.DeepEqual(got["fed"], want) {
		t.Fatalf("got %+v", got["fed"])
	}
	if z := got["zeon"]; len(z.Turns) != 1 || z.Turns[0].Unit != "Zaku" || z.MS != 9000 {
		t.Fatalf("zeon %+v", z)
	}
	if body, log := TurnBoard(rec, 3); body == "" || !reflect.DeepEqual(log, []string{"P2 R3: F — Gundam [Hero] เริ่ม Activation", "P2 R3: y"}) {
		t.Fatalf("board %q %v", body, log)
	}
	if b, _ := TurnBoard(rec, 99); b != "" || Turns(map[string]any{}) != nil {
		t.Fatal("no replay, no turns")
	}
}
