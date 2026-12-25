package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
)

// isOpusGame: VS AI / Challenger Cup games against an Opus model get their analysis without asking.
func isOpusGame(rec map[string]any) bool {
	mode, _ := rec["mode"].(string)
	model, _ := rec["model"].(string)
	return (mode == "claude" || mode == "cc") && strings.Contains(strings.ToLower(model), "opus")
}

// GuestAnalysesPerDay: a guest's requests that start at once without the owner (user 2026-12-25); later ones wait for approval.
var GuestAnalysesPerDay = 3

// startAnalysis runs one match analysis in the background (Opus can think for minutes).
// shortcut: lives in this pod's memory; a deploy that stops the pod mid-run leaves it to StaleRunning, then a retry button.
// byPID is set only for a guest's free run: a failure gives the day's grant back (user 2026-12-25).
// shortcut: a run lost to a pod restart is not refunded; refund in fixStale if guests hit it.
func (s *Server) startAnalysis(id, byPID, byName string) bool {
	if ok, err := s.History.AnalysisClaim(id, byPID, byName); !ok || err != nil {
		return false
	}
	go func() {
		rec, err := s.History.Get(id)
		if err != nil || rec == nil {
			_ = s.History.AnalysisSet(id, "failed", "", "", "game not found", "", "")
			if byPID != "" {
				s.History.AnalysisRefund(byPID)
			}
			return
		}
		text, model, err := s.Chain.Analyze(rec)
		if err != nil {
			_ = s.History.AnalysisSet(id, "failed", "", "", clip(err.Error(), 400), "", "")
			if byPID != "" {
				s.History.AnalysisRefund(byPID)
			}
			return
		}
		_ = s.History.AnalysisSet(id, "done", text, model, "", "", "")
	}()
	return true
}

// analysisAPI: POST {id, action}: request (anyone; the owner's request starts it at once), approve / reject (owner).
// GET /api/analysis/pending (owner) and /api/analysis/updates?since=<unix> (the page's finished-analysis toast).
func (s *Server) analysisAPI(w http.ResponseWriter, r *http.Request, user access.Session, path string) {
	owner := user.Role == "owner"
	switch {
	case path == "/api/analysis/pending" && r.Method == http.MethodGet:
		if !owner {
			errJSON(w, "owner only", 403)
			return
		}
		writeJSON(w, s.History.AnalysisPending(), 200)
	case path == "/api/analysis/updates" && r.Method == http.MethodGet:
		since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
		out := map[string]any{"now": time.Now().Unix() - 2, "done": s.History.AnalysisUpdates(user.ID, since)}
		if owner {
			out["pending"] = len(s.History.AnalysisPending())
		}
		writeJSON(w, out, 200)
	case path == "/api/analysis" && r.Method == http.MethodPost:
		m, err := readJSON(r)
		if err != nil {
			errJSON(w, err.Error(), 400)
			return
		}
		id, _ := m["id"].(string)
		action, _ := m["action"].(string)
		cur := s.History.AnalysisGet(id)
		switch {
		case action == "request" && owner, action == "approve" && owner:
			if !s.startAnalysis(id, "", "") {
				errJSON(w, "already running or no such game", 409)
				return
			}
		case action == "reject" && owner:
			if cur == nil || cur.Status != "requested" {
				errJSON(w, "no request", 409)
				return
			}
			_ = s.History.AnalysisSet(id, "rejected", "", "", "", "", "")
		case action == "request":
			if cur != nil && cur.Status != "failed" { // one ask per game; a failed run may be asked again
				writeJSON(w, cur, 200)
				return
			}
			if g, err := s.History.Get(id); err != nil || g == nil {
				errJSON(w, "no such game", 404)
				return
			}
			if !(s.History.AnalysisGrant(user.ID, GuestAnalysesPerDay) && s.startAnalysis(id, user.ID, user.Name)) {
				_ = s.History.AnalysisSet(id, "requested", "", "", "", user.ID, user.Name)
			}
		default:
			errJSON(w, "bad action", 400)
			return
		}
		writeJSON(w, s.History.AnalysisGet(id), 200)
	default:
		writeJSON(w, map[string]any{"error": "not found"}, 404)
	}
}
