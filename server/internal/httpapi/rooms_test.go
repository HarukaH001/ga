package httpapi

import (
	"testing"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

func TestRoomGuessLimit(t *testing.T) {
	for i := 0; i < 9; i++ {
		if tooManyMisses("guess-test", true) {
			t.Fatalf("blocked after %d misses", i+1)
		}
	}
	if !tooManyMisses("guess-test", true) || !tooManyMisses("guess-test", false) {
		t.Fatal("tenth miss must block")
	}
}

func TestRoomFlow(t *testing.T) {
	f := boot(t)
	call := func(method, path string, body any, want int) []byte {
		t.Helper()
		h := ck(ownerToken)
		h["x-ga-api"] = "7"
		code, _, b := f.do(method, path, body, h)
		if code != want {
			t.Fatalf("%s %s: %d want %d %s", method, path, code, want, b)
		}
		return b
	}
	code := jsonMap(t, call("POST", "/api/room/create", map[string]any{"scenario": "s", "setup": map[string]any{"faction": "fed"}}, 200))["code"].(string)
	if !roomCode.MatchString(code) {
		t.Fatal("bad code", code)
	}
	call("POST", "/api/room/join", map[string]any{"code": code, "setup": map[string]any{"faction": "fed"}}, 409)
	call("POST", "/api/room/join", map[string]any{"code": code, "setup": map[string]any{"faction": "zeon"}}, 200)
	info := jsonMap(t, call("GET", "/api/room/info?code="+code, nil, 200))
	if info["faction"] != "fed" || info["scenario"] != "" {
		t.Fatal(info) // a scenario is only shown early when the host chose "map first"
	}
	if info["seat"] == "" || info["full"] != false {
		t.Fatal("a seated player must get the seat back", info)
	}
	call("POST", "/api/room/setup", map[string]any{"code": code, "seat": "fed", "scenario": "s2", "setup": map[string]any{"faction": "fed"}}, 200)
	in := func(data string, want int) {
		call("POST", "/api/room/input", map[string]any{"code": code, "seat": "fed", "n": 1, "data": data}, want)
	}
	in("a", 200)
	in("a", 200)                                                                                                                 // retry
	in("b", 409)                                                                                                                 // two different clicks claim the same place: out of sync
	call("POST", "/api/room/setup", map[string]any{"code": code, "seat": "fed", "setup": map[string]any{"faction": "fed"}}, 409) // the match has started
	out := jsonMap(t, call("GET", "/api/room?code="+code+"&seat=zeon&after=0&snap=-1", nil, 200))
	if len(out["inputs"].([]any)) != 1 || out["zeon"] == nil {
		t.Fatal(out)
	}
	if st, _, _ := f.do("GET", "/api/room?code="+code+"&seat=fed", nil, nil); st == 200 {
		t.Fatal("a visitor without a session read the room")
	}
}

func TestMySeat(t *testing.T) {
	now := time.Now().Unix()
	full := &history.Room{FedPID: "a", ZeonPID: "b", FedSeen: now, ZeonSeen: now}
	alone := &history.Room{FedPID: "a", FedSeen: now}
	left := &history.Room{FedPID: "a", FedSeen: now - 60}
	both := &history.Room{FedPID: "a", ZeonPID: "a", FedSeen: now, ZeonSeen: now - 60}
	for i, c := range []struct {
		room      *history.Room
		pid, want string
	}{{full, "a", "fed"}, {full, "b", "zeon"}, {full, "c", ""}, {alone, "a", ""}, {left, "a", "fed"}, {both, "a", "zeon"}} {
		if got := mySeat(c.room, c.pid); got != c.want {
			t.Errorf("case %d: %q want %q", i, got, c.want)
		}
	}
}
