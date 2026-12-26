package httpapi

// agent.go: read-only data API for Claude threads (no SSH to the Pi). A request with
// "Authorization: Bearer <token>" whose sha256 is in agent_tokens.txt (or env
// GA_AGENT_TOKEN_SHA256, comma-separated) may GET /api/agent/*. It never writes, never sees
// cookies/keys/settings, and (the Pi has no journal) reads no server logs; and a wrong token falls through to the normal login gate.

import (
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
)

//go:embed agent_tokens.txt
var agentTokensFile string

func agentHashes() []string {
	var out []string
	for _, l := range append(strings.Split(agentTokensFile, "\n"), strings.Split(os.Getenv("GA_AGENT_TOKEN_SHA256"), ",")...) {
		l = strings.TrimSpace(l)
		if len(l) == 64 && !strings.HasPrefix(l, "#") {
			out = append(out, strings.ToLower(l))
		}
	}
	return out
}

func agentAuthorized(r *http.Request) bool {
	tok, ok := strings.CutPrefix(r.Header.Get("authorization"), "Bearer ")
	if !ok || len(tok) < 32 {
		return false
	}
	sum := sha256.Sum256([]byte(strings.TrimSpace(tok)))
	got := []byte(hex.EncodeToString(sum[:]))
	for _, h := range agentHashes() {
		if subtle.ConstantTimeCompare(got, []byte(h)) == 1 {
			return true
		}
	}
	return false
}

func qInt(r *http.Request, k string, def, lo, hi int) int {
	if v, err := strconv.Atoi(r.URL.Query().Get(k)); err == nil {
		return max(lo, min(hi, v))
	}
	return def
}

func (s *Server) agentAPI(w http.ResponseWriter, r *http.Request, path string) {
	if r.Method != http.MethodGet {
		errJSON(w, "read only", 405)
		return
	}
	q := r.URL.Query()
	switch {
	case path == "/api/agent" || path == "/api/agent/status":
		writeJSON(w, map[string]any{"pod": s.Pod, "remix": s.Remix, "client": s.ClientHash, "api": s.APIVer, "deprecatedLastUsed": s.deprecatedLastUsed(),
			"routes": []string{"/api/agent/history?n=", "/api/agent/history/<id>", "/api/agent/events?game=<id>&n=", "/api/agent/audit?n=&full=<idx>", "/api/agent/decisions?n=", "/api/agent/room (codes, newest first)", "/api/agent/room?code=&after="}}, 200)
	case path == "/api/agent/history":
		writeJSON(w, s.History.Listing(qInt(r, "n", 50, 1, 1000), ""), 200)
	case strings.HasPrefix(path, "/api/agent/history/"):
		g, err := s.History.Get(strings.TrimPrefix(path, "/api/agent/history/"))
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		if g == nil {
			errJSON(w, "not found", 404)
			return
		}
		if a := s.History.AnalysisGet(strings.TrimPrefix(path, "/api/agent/history/")); a != nil {
			g["analysis"] = a
		}
		writeJSON(w, g, 200)
	case path == "/api/agent/events":
		evs, err := s.History.Events(q.Get("game"), q.Get("session"), qInt(r, "n", 500, 1, 5000))
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		writeJSON(w, evs, 200)
	case path == "/api/agent/room": // a live online match, to debug it: clicks after n (200 at a time) and the host's snapshot
		if q.Get("code") == "" {
			codes, err := s.History.RoomCodes()
			if err != nil {
				errJSON(w, err.Error(), 500)
				return
			}
			writeJSON(w, codes, 200)
			return
		}
		room, err := s.History.Room(q.Get("code"))
		if err != nil {
			errJSON(w, err.Error(), 404)
			return
		}
		inputs, err := s.History.RoomInputs(room.Code, qInt(r, "after", 0, 0, 100_000))
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		snap, err := s.History.RoomSnap(room.Code, -1)
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		out := map[string]any{"created": room.Created, "seed": room.Seed, "scenario": room.Scenario, "fedSeen": room.FedSeen, "zeonSeen": room.ZeonSeen,
			"fed": json.RawMessage(room.FedSetup), "inputs": inputs}
		if room.ZeonSetup != "" {
			out["zeon"] = json.RawMessage(room.ZeonSetup)
		}
		if snap != "" {
			out["snap"] = json.RawMessage(snap)
		}
		writeJSON(w, out, 200)
	case path == "/api/agent/audit":
		writeJSON(w, auditView(s.Cfg.AuditLog, qInt(r, "n", 50, 1, 500), q.Get("full")), 200)
	case path == "/api/agent/decisions":
		writeJSON(w, map[string]any{"lines": tailText(s.Cfg.DecisionLog, qInt(r, "n", 200, 1, 5000))}, 200)
	default:
		errJSON(w, "not found", 404)
	}
}

// tailText: the last n lines of a plain-text log.
func tailText(path string, n int) []string {
	b, err := os.ReadFile(path)
	if err != nil {
		return []string{}
	}
	lines := strings.Split(strings.TrimRight(string(b), "\n"), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return lines
}
