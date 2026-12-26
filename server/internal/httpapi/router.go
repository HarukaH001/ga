// Package httpapi: every route the Python server exposed — auth gate, static files with the
// same cache headers, the claude AI endpoints, history/sync/telemetry, settings/token/pubkey,
// the invite and login pages. Response JSON shapes match the Python server exactly.
package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/config"
	"github.com/HarukaH001/ga-hangar/server/internal/e2ee"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

type Server struct {
	Cfg        *config.Config
	Access     *access.Access
	History    *history.Store
	E2EE       *e2ee.Keys
	Chain      *ai.Chain
	Catalog    *ai.Catalog
	Pod        string
	APIVer     int
	APIOld     map[int]time.Time
	LastAPI    time.Time
	Remix      string
	ClientHash string // hash of the served js/html/css — self-heal compares it too (main.go clientHash)
	StaticDir  string

	// deprecated API versions (from api-version.js GA_API_DEPRECATED) and when a page last used one
	APIDeprecated map[int]bool
	seenMu        sync.Mutex
	apiSeen       map[int]time.Time
}

func (s *Server) markDeprecated(v int) {
	s.seenMu.Lock()
	if s.apiSeen == nil {
		s.apiSeen = map[int]time.Time{}
	}
	s.apiSeen[v] = time.Now()
	s.seenMu.Unlock()
}

// deprecatedSet: the deprecated versions from api-version.js; without a list, one version
// behind current is deprecated by definition.
func (s *Server) deprecatedSet() map[int]bool {
	if len(s.APIDeprecated) > 0 {
		return s.APIDeprecated
	}
	return map[int]bool{s.APIVer - 1: true}
}

// deprecatedLastUsed: {version: seconds since a page last used it} (the twin's healthz shape).
func (s *Server) deprecatedLastUsed() map[string]int {
	out := map[string]int{}
	s.seenMu.Lock()
	now := time.Now()
	for v, t := range s.apiSeen {
		out[strconv.Itoa(v)] = int(now.Sub(t).Seconds())
	}
	s.seenMu.Unlock()
	return out
}

func writeJSON(w http.ResponseWriter, obj any, code int) {
	b, _ := json.Marshal(obj)
	w.Header().Set("content-type", "application/json; charset=utf-8")
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("content-length", strconv.Itoa(len(b)))
	w.WriteHeader(code)
	_, _ = w.Write(b)
}

func readJSON(r *http.Request) (map[string]any, error) {
	if r.ContentLength > 4_000_000 {
		return nil, fmt.Errorf("body too large")
	}
	var m map[string]any
	if err := json.NewDecoder(io.LimitReader(r.Body, 4_000_000)).Decode(&m); err != nil {
		return nil, fmt.Errorf("bad json")
	}
	return m, nil
}

func errJSON(w http.ResponseWriter, msg string, code int) {
	writeJSON(w, map[string]any{"error": msg}, code)
}

func (s *Server) setSessionCookie(w http.ResponseWriter, r *http.Request, tok string, maxAge int) {
	secure := ""
	if r.Header.Get("x-forwarded-proto") == "https" {
		secure = "; Secure"
	}
	http.SetCookie(w, &http.Cookie{Name: access.CookieName, Value: tok, Path: "/", MaxAge: maxAge, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: secure != ""})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// global headers (same semantics as the Python end_headers)
	path := r.URL.Path
	if path == "/healthz" && isLocal(r) {
		idle := int(time.Since(s.LastAPI).Seconds())
		if s.LastAPI.IsZero() || idle > 1<<31 {
			idle = 0 // no signed-in request since start
		}
		writeJSON(w, map[string]any{"idle": idle, "remix": s.Remix, "client": s.ClientHash, "api": s.APIVer, "deprecatedLastUsed": s.deprecatedLastUsed()}, 200)
		return
	}
	if strings.HasPrefix(path, "/api/agent") && agentAuthorized(r) {
		w.Header().Set("x-robots-tag", "noindex, nofollow")
		s.agentAPI(w, r, path)
		return
	}
	user := s.Access.Lookup(r.Header.Get("cookie"))
	s.Access.SetCurrent(deref(user))
	w.Header().Set("x-robots-tag", "noindex, nofollow")
	w.Header().Set("referrer-policy", "strict-origin")

	// The invite page serves both signed-in and anonymous visitors (Python remote_server.py:1501):
	// a friend opens the link before having an account, a player re-opens it after accepting.
	if strings.HasPrefix(path, "/i/") && (r.Method == http.MethodGet || r.Method == http.MethodPost) {
		s.invitePage(w, r, strings.TrimPrefix(path, "/i/"))
		return
	}
	// /login and /auth/google are public (Python remote_server.py:1504-1508): the sign-in page
	// and the endpoint Google posts to before any session cookie exists.
	if path == "/login" && r.Method == http.MethodGet {
		w.Header().Set("cache-control", "no-store")
		w.Header().Set("content-type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(s.loginPage()))
		return
	}
	if path == "/auth/google" && r.Method == http.MethodPost {
		s.googleAuth(w, r, user)
		return
	}

	if user == nil {
		googleOn := s.Access.GoogleClientID() != ""
		if strings.HasPrefix(path, "/api/") {
			if googleOn {
				// Session gone/expired/revoked with Google sign-in configured: tell every caller
				// (and the page's fetch wrapper) to go to /login instead of a silent 404.
				w.Header().Set("x-ga-login", "/login")
				writeJSON(w, map[string]any{"error": "login required", "login": "/login"}, 401)
				return
			}
			writeJSON(w, map[string]any{"error": "not found"}, 404)
			return
		}
		if googleOn {
			// Python redirects every anonymous GET to /login when Google sign-in is on;
			// non-GET paths stay a bare stealth 404.
			if r.Method == http.MethodGet {
				w.Header().Set("location", "/login")
				w.WriteHeader(303)
				return
			}
			writeJSON(w, map[string]any{"error": "not found"}, 404)
			return
		}
		s.serveStatic(w, r, path)
		return
	}

	if strings.HasPrefix(path, "/api/") {
		// API version gate (Python end_headers / ROLLOUT.md): current passes; a version in the
		// deprecated list is still served but marked (the page reloads at a quiet moment) and its
		// last use is counted; anything newer gets 426 (the page says "new version" and reloads).
		v := s.APIVer
		if hv := r.Header.Get("x-ga-api"); hv != "" {
			if n, err := strconv.Atoi(hv); err == nil {
				v = n
			}
		}
		w.Header().Set("x-api-version", strconv.Itoa(s.APIVer))
		if v > s.APIVer {
			writeJSON(w, map[string]any{"error": fmt.Sprintf("game updated: page API %d, server API %d; reload", v, s.APIVer), "api": s.APIVer}, 426)
			return
		}
		if s.deprecatedSet()[v] && v != s.APIVer {
			w.Header().Set("x-ga-api-deprecated", strconv.Itoa(s.APIVer))
			s.markDeprecated(v)
		}
		s.LastAPI = time.Now()
		s.routeAPI(w, r, *user, path)
		return
	}
	if path == "/" || path == "/index.html" {
		s.setSessionCookie(w, r, user.Token, access.CookieAge)
	}
	s.serveStatic(w, r, path)
}

func deref(u *access.Session) access.Session {
	if u == nil {
		return access.Session{}
	}
	return *u
}

func isLocal(r *http.Request) bool {
	host := strings.Split(r.Host, ":")[0]
	return (host == "127.0.0.1" || host == "localhost") && r.Header.Get("cf-connecting-ip") == ""
}

// routeAPI: every /api endpoint (auth already checked).
func (s *Server) routeAPI(w http.ResponseWriter, r *http.Request, user access.Session, path string) {
	owner := user.Role == "owner"
	ownerOnly := func() bool {
		if !owner {
			errJSON(w, "owner only", 403)
			return false
		}
		return true
	}
	post := func() map[string]any {
		m, err := readJSON(r)
		if err != nil {
			errJSON(w, err.Error(), 400)
			return nil
		}
		return m
	}
	switch {
	case path == "/api/me":
		out := map[string]any{"name": user.Name, "role": user.Role, "remix": s.Remix, "client": s.ClientHash, "google": user.Google, "googleClientId": s.Access.GoogleClientID()}
		if !owner {
			out["locked"] = s.guestDefault()
		}
		writeJSON(w, out, 200)
	case path == "/api/logout" && r.Method == http.MethodPost:
		s.Access.Logout(user.Token)
		s.setSessionCookie(w, r, "-", -1) // -1 = delete: MaxAge 0 is omitted by Go and clears nothing
		writeJSON(w, map[string]any{"ok": true}, 200)
	case path == "/api/dice" && r.Method == http.MethodGet:
		diceAPI(w, r)
	case path == "/api/claude/pubkey":
		writeJSON(w, map[string]any{"spki": s.E2EE.PublicSPKI()}, 200)
	case path == "/api/claude/status":
		s.statusAPI(w, user)
	case path == "/api/claude/audit":
		if !ownerOnly() {
			return
		}
		n := 50
		if q := r.URL.Query().Get("n"); q != "" {
			if v, err := strconv.Atoi(q); err == nil {
				n = max(1, min(500, v))
			}
		}
		writeJSON(w, auditView(s.Cfg.AuditLog, n, r.URL.Query().Get("full")), 200)
	case path == "/api/claude/settings" && r.Method == http.MethodPost:
		s.settingsAPI(w, r, user, owner)
	case path == "/api/claude/guest" && r.Method == http.MethodPost:
		if !ownerOnly() {
			return
		}
		s.guestAPI(w, r)
	case path == "/api/claude/token" && r.Method == http.MethodPost:
		if !ownerOnly() {
			return
		}
		s.tokenAPI(w, r)
	case path == "/api/claude/ask" && r.Method == http.MethodPost:
		s.askAPI(w, r, user)
	case path == "/api/claude/job" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		job, _ := m["job"].(string)
		writeJSON(w, s.Chain.JobResult(job, user.ID), 200)
	case path == "/api/claude/skip" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		job, _ := m["job"].(string)
		writeJSON(w, s.Chain.Skip(job, user.ID), 200)
	case path == "/api/claude/memory" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		plan, _ := m["plan"].(string)
		note, _ := m["note"].(string)
		decisions := -1 // a save from before the count was kept leaves the list as it is
		if n, ok := m["decisions"].(float64); ok {
			decisions = int(n)
		}
		game, _ := m["game"].(string)
		s.Chain.RestoreMemory(clip(plan, 800), clip(note, 300), decisions, clip(game, 40))
		writeJSON(w, map[string]any{"ok": true}, 200)
	case path == "/api/claude/newgame" && r.Method == http.MethodPost:
		id := s.Chain.NewGame()
		writeJSON(w, map[string]any{"ok": true, "memory": map[string]any{"plan": "", "note": "", "decisions": 0, "game": id}}, 200)
	case path == "/api/claude/review" && r.Method == http.MethodPost:
		// Every game teaches the AI, including training and guest games: no role gate here.
		m := post()
		if m == nil {
			return
		}
		go s.Chain.Review(m)
		writeJSON(w, map[string]any{"ok": true}, 200)
	case path == "/api/room" || strings.HasPrefix(path, "/api/room/"):
		s.roomAPI(w, r, user, path)
	case path == "/api/history" && r.Method == http.MethodGet:
		writeJSON(w, s.History.Listing(200, user.ID), 200)
	case strings.HasPrefix(path, "/api/history/") && r.Method == http.MethodGet:
		g, err := s.History.Get(strings.TrimPrefix(path, "/api/history/"))
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		if g == nil {
			errJSON(w, "not found", 404)
			return
		}
		if a := s.History.AnalysisGet(strings.TrimPrefix(path, "/api/history/")); a != nil {
			if !owner {
				a.Err = "" // provider error text is for the owner
			}
			g["analysis"] = a
		}
		writeJSON(w, g, 200)
	case path == "/api/history" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		rec, _ := m["record"].(map[string]any)
		if rec == nil {
			errJSON(w, "no record", 400)
			return
		}
		extra := map[string]any{}
		if mode, _ := rec["mode"].(string); mode == "claude" || mode == "cc" {
			extra = s.Chain.Snapshot()
		}
		id := s.History.Save(rec, extra, map[string]string{"id": user.ID, "name": user.Name})
		if isOpusGame(map[string]any{"mode": rec["mode"], "model": extra["model"]}) {
			s.startAnalysis(id, "", "")
		}
		writeJSON(w, map[string]any{"id": id}, 200)
	case path == "/api/analysis" || strings.HasPrefix(path, "/api/analysis/"):
		s.analysisAPI(w, r, user, path)
	case path == "/api/sync" && r.Method == http.MethodGet:
		since, _ := strconv.Atoi(r.URL.Query().Get("since"))
		writeJSON(w, s.History.KVGet(user.ID, since), 200)
	case path == "/api/sync" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		items, _ := m["items"].(map[string]any)
		rev, err := s.History.KVPut(user.ID, items)
		if err != nil {
			errJSON(w, err.Error(), 400)
			return
		}
		writeJSON(w, map[string]any{"rev": rev}, 200)
	case path == "/api/telemetry" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		raw, _ := json.Marshal(m["events"])
		var evs []history.Event
		_ = json.Unmarshal(raw, &evs)
		writeJSON(w, map[string]any{"stored": s.History.AddEvents(evs)}, 200)
	case path == "/api/access" && r.Method == http.MethodGet:
		if !ownerOnly() {
			return
		}
		users, pending := s.Access.Listing()
		writeJSON(w, map[string]any{"users": users, "pendingInvites": pending}, 200)
	case path == "/api/access/invite" && r.Method == http.MethodPost:
		if !ownerOnly() {
			return
		}
		code, err := s.Access.InviteCode("guest", "")
		if err != nil {
			errJSON(w, err.Error(), 500)
			return
		}
		writeJSON(w, map[string]any{"url": strings.TrimRight(s.Cfg.PublicURL, "/") + "/i/" + code}, 200)
	case path == "/api/access/revoke" && r.Method == http.MethodPost:
		if !ownerOnly() {
			return
		}
		m := post()
		if m == nil {
			return
		}
		id, _ := m["id"].(string)
		writeJSON(w, map[string]any{"removed": s.Access.Revoke(id)}, 200)
	case path == "/api/access/device" && r.Method == http.MethodPost:
		m := post()
		if m == nil {
			return
		}
		id, _ := m["id"].(string)
		pid := user.ID
		if owner && id != "" {
			pid = id
		}
		code, err := s.Access.InviteCode("", pid)
		if err != nil || code == "" {
			errJSON(w, "no such player", 404)
			return
		}
		writeJSON(w, map[string]any{"url": strings.TrimRight(s.Cfg.PublicURL, "/") + "/i/" + code}, 200)
	default:
		writeJSON(w, map[string]any{"error": "not found"}, 404)
	}
}

func clip(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

var _ = os.Getenv
var _ = filepath.Join
var _ = time.Now
