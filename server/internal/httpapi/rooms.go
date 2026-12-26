package httpapi

// rooms.go: online matches. Only signed-in (invited) players reach any of this, so a 4-digit code
// never lets a stranger in; wrong guesses are limited per player on top.

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"sync"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

var roomCode = regexp.MustCompile(`^\d{4}$`)

// shortcut: per pod, reset by a deploy; move to SQLite if guessing ever matters between friends.
var (
	missMu sync.Mutex
	misses = map[string][]time.Time{}
)

func tooManyMisses(pid string, miss bool) bool {
	missMu.Lock()
	defer missMu.Unlock()
	keep := []time.Time{}
	for _, t := range misses[pid] {
		if time.Since(t) < 10*time.Minute {
			keep = append(keep, t)
		}
	}
	if miss {
		keep = append(keep, time.Now())
	}
	misses[pid] = keep
	return len(keep) >= 10
}

// sharedFactions can be picked by both sides (same rule as the hot-seat team screen).
var sharedFactions = map[string]bool{"witch": true, "unicorn": true, "pa01": true}

func seatOf(room *history.Room, pid, seat string) bool {
	return (seat == "fed" && room.FedPID == pid) || (seat == "zeon" && room.ZeonPID == pid)
}

// mySeat: the seat to give back to a player who left and typed the code again ("" = not seated here).
// The host of a still empty room who is connected right now is joining it from a second device.
func mySeat(room *history.Room, pid string) string {
	fed, zeon := room.FedPID == pid, room.ZeonPID == pid
	switch {
	case fed && zeon: // one account on both sides: the seat that went quiet
		if room.ZeonSeen < room.FedSeen {
			return "zeon"
		}
		return "fed"
	case zeon:
		return "zeon"
	case fed && (room.ZeonPID != "" || time.Now().Unix()-room.FedSeen > 12):
		return "fed"
	}
	return ""
}

func (s *Server) roomAPI(w http.ResponseWriter, r *http.Request, user access.Session, path string) {
	q := r.URL.Query()
	var m struct {
		Code, Seat, Scenario, Data, Hash, Body string
		N                                      int
		Rng                                    int64
		Setup                                  map[string]any
	}
	if r.Method == http.MethodPost {
		if r.ContentLength > 3_000_000 || json.NewDecoder(http.MaxBytesReader(w, r.Body, 3_000_000)).Decode(&m) != nil {
			errJSON(w, "bad request", 400)
			return
		}
	} else {
		m.Code, m.Seat = q.Get("code"), q.Get("seat")
	}
	fail := func(err error) { errJSON(w, err.Error(), 500) }
	setup, _ := json.Marshal(m.Setup)
	faction, _ := m.Setup["faction"].(string)
	// Challenger Cup rooms start with each side's open 4/12 pool; the secret 3/9 follows through /api/room/setup.
	complete := func(mode any) bool {
		if mode == "cc" {
			return m.Setup["pool"] != nil
		}
		return faction != ""
	}
	if len(setup) > 600_000 || len(m.Scenario) > 60 {
		errJSON(w, "bad setup", 400)
		return
	}

	if path == "/api/room/create" {
		if !complete(m.Setup["mode"]) {
			errJSON(w, "bad setup", 400)
			return
		}
		code, err := s.History.CreateRoom(user.ID, m.Scenario, string(setup))
		if err != nil {
			fail(err)
			return
		}
		writeJSON(w, map[string]any{"code": code}, 200)
		return
	}

	if tooManyMisses(user.ID, false) {
		errJSON(w, "ลองรหัสผิดหลายครั้ง รอ 10 นาที", 429)
		return
	}
	room, err := s.History.Room(m.Code)
	if errors.Is(err, history.ErrRoom) || !roomCode.MatchString(m.Code) {
		tooManyMisses(user.ID, true)
		errJSON(w, "ไม่พบห้องนี้", 404)
		return
	}
	if err != nil {
		fail(err)
		return
	}

	var host map[string]any
	_ = json.Unmarshal([]byte(room.FedSetup), &host)
	if path == "/api/room/info" { // what a friend needs to know before picking a team
		out := map[string]any{"mode": host["mode"], "faction": host["faction"], "scenario": "", "seat": mySeat(room, user.ID), "full": room.ZeonPID != "" && !seatOf(room, user.ID, "zeon") && !seatOf(room, user.ID, "fed")}
		if host["timing"] == "before" {
			out["scenario"] = room.Scenario
		}
		writeJSON(w, out, 200)
		return
	}

	if path == "/api/room/join" {
		if !complete(host["mode"]) {
			errJSON(w, "bad setup", 400)
			return
		}
		if host["faction"] == faction && !sharedFactions[faction] && m.Setup["custom"] == nil {
			errJSON(w, "เจ้าของห้องใช้ทีมนี้แล้ว เลือกทีมอื่น", 409)
			return
		}
		ok, err := s.History.JoinRoom(m.Code, user.ID, string(setup))
		if err != nil {
			fail(err)
			return
		}
		if !ok {
			errJSON(w, "ห้องเต็มแล้ว", 409)
			return
		}
		writeJSON(w, map[string]any{"code": m.Code}, 200)
		return
	}

	if !seatOf(room, user.ID, m.Seat) {
		tooManyMisses(user.ID, true)
		errJSON(w, "ไม่พบห้องนี้", 404)
		return
	}
	switch {
	case path == "/api/room/setup" && r.Method == http.MethodPost && m.Setup != nil:
		scenario := ""
		if m.Seat == "fed" {
			m.Setup["mode"], m.Setup["timing"] = host["mode"], host["timing"]
			setup, _ = json.Marshal(m.Setup)
			scenario = m.Scenario
		}
		ok, err := s.History.SetRoomSetup(m.Code, m.Seat, string(setup), scenario)
		if err != nil {
			fail(err)
			return
		}
		if !ok {
			errJSON(w, "เกมเริ่มแล้ว", 409)
			return
		}
		writeJSON(w, map[string]any{"ok": true}, 200)
	case path == "/api/room" && r.Method == http.MethodGet:
		after, _ := strconv.Atoi(q.Get("after"))
		have, _ := strconv.Atoi(q.Get("snap"))
		s.History.RoomSeen(m.Code, m.Seat)
		inputs, err := s.History.RoomInputs(m.Code, after)
		if err != nil {
			fail(err)
			return
		}
		snap, err := s.History.RoomSnap(m.Code, have)
		if err != nil {
			fail(err)
			return
		}
		peer := room.ZeonSeen
		if m.Seat == "zeon" {
			peer = room.FedSeen
		}
		out := map[string]any{"seed": room.Seed, "created": room.Created, "scenario": room.Scenario, "inputs": inputs,
			"fed": json.RawMessage(room.FedSetup), "peerAge": time.Now().Unix() - peer}
		if room.ZeonPID != "" {
			out["zeon"] = json.RawMessage(room.ZeonSetup)
		}
		if snap != "" {
			out["snap"] = json.RawMessage(snap)
		}
		writeJSON(w, out, 200)
	case path == "/api/room/input" && r.Method == http.MethodPost:
		if m.N < 1 || m.N > 100_000 || m.Data == "" || len(m.Data) > 600 {
			errJSON(w, "bad input", 400)
			return
		}
		ok, err := s.History.AddRoomInput(m.Code, m.N, m.Data)
		if err != nil {
			fail(err)
			return
		}
		if !ok {
			errJSON(w, "out of sync", 409)
			return
		}
		writeJSON(w, map[string]any{"ok": true}, 200)
	case path == "/api/room/snap" && r.Method == http.MethodPost && m.Seat == "fed":
		snap, _ := json.Marshal(map[string]any{"n": m.N, "hash": m.Hash, "rng": m.Rng, "body": m.Body})
		if err := s.History.SetRoomSnap(m.Code, m.N, string(snap)); err != nil {
			fail(err)
			return
		}
		writeJSON(w, map[string]any{"ok": true}, 200)
	default:
		errJSON(w, "not found", 404)
	}
}
