package httpapi

// endpoints.go: the claude AI endpoints, settings/guest/token, status, history-records extras,
// static file serving and the login/invite pages.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

func tailLines(path string, n int) []map[string]any {
	b, err := os.ReadFile(path)
	out := []map[string]any{}
	if err != nil {
		return out
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	for _, l := range lines {
		var m map[string]any
		if json.Unmarshal([]byte(l), &m) == nil {
			out = append(out, m)
		}
	}
	return out
}

// auditView: the 🐞 panel's feed. The phone froze rendering every audit entry with its FULL
// prompt/thinking/output (a 700 KB response, one <details> per call): brief mode keeps only a
// short head of each field, and full=<i> returns exactly one entry unabridged for lazy loading.
func auditView(path string, n int, full string) []map[string]any {
	if full != "" {
		if idx, err := strconv.Atoi(full); err == nil {
			all := tailLines(path, 500)
			if idx >= 0 && idx < len(all) {
				return []map[string]any{all[len(all)-1-idx]}
			}
			return nil
		}
	}
	all := tailLines(path, n)
	const head = 240
	for _, m := range all {
		for _, k := range []string{"prompt", "thinking", "out"} {
			if s, ok := m[k].(string); ok && len(s) > head {
				m[k] = s[:head] + " …[" + strconv.Itoa(len(s)-head) + " more chars — expand for the full text]"
			}
		}
		m["brief"] = true
	}
	return all
}

// statusAPI: everything the SETTING/PLAY screens and the in-game strip read.
func (s *Server) statusAPI(w http.ResponseWriter, user access.Session) {
	owner := user.Role == "owner"
	keys := s.Chain.Keys()
	enabled := map[string]bool{}
	for p, has := range keys {
		if p != "openrouter" {
			enabled[p] = has
		}
	}
	cur := s.Chain.CurrentPick()
	if !owner {
		cur = s.Chain.GuestPick(user.ID) // guests see their own pick, else the guest default
	}
	if cur.Provider == "" || cur.Model == "" {
		cur = s.Chain.DefaultPick() // first-boot status: never blank, like the twin
	}
	gd := s.guestDefault()
	if !owner { // a guest's effort is never their own pick: AUTO, or the owner's default
		cur.Effort = ""
		if e, ok := gd["effort"].(string); ok && !s.Chain.GuestAutoEffort() {
			cur.Effort = e
		}
	}
	out := map[string]any{
		"hasToken": keys[cur.Provider], "keys": keys, "owner": owner,
		"provider": cur.Provider, "model": cur.Model, "effort": cur.Effort,
		"last": s.Chain.LastLine(), "error": s.Chain.LastError(), "game": s.Chain.GameUsage(),
		"note": s.Chain.Note(), "plan": s.Chain.Plan(), "guestAutoEffort": s.Chain.GuestAutoEffort(),
	}
	if !owner { // the guest screens read the allow list + effort options too (twin remote_server.py:1655)
		out["guestAllow"] = s.Chain.GuestAllow()
		out["efforts"] = s.Chain.EffortsFor(cur.Provider, cur.Model)
	}
	if owner {
		models := s.Catalog.Models(s.Chain.KeyMap())
		out["models"] = models
		out["fallbackModels"] = s.Catalog.ModelsAll(s.Chain.KeyMap())
		out["modelCatalog"] = s.Catalog.Public()
		out["efforts"] = s.Chain.EffortsFor(cur.Provider, cur.Model)
		out["cheapest"] = s.Catalog.Cheapest(cur.Provider)
		out["hasOpenRouterKey"] = keys["OPENROUTER_API_KEY"] || s.Chain.Token("openrouter") != ""
		out["enabledProviders"] = enabled
		out["guestDefault"] = gd
		out["guestAllow"] = s.Chain.GuestAllow()
		out["lastFallback"] = s.Chain.LastFallback()
		out["usage"] = s.Chain.UsageSummary()
	}
	chain, thinking := s.Chain.ChainStatus()
	out["chain"] = chain
	if thinking != nil {
		out["thinking"] = thinking
	}
	writeJSON(w, out, 200)
}

func (s *Server) guestDefault() map[string]any { return s.Chain.GuestDefault() }

// settingsAPI: owner picks provider/model/effort (+ optional lastFallback); guest picks from the allow list.
func (s *Server) settingsAPI(w http.ResponseWriter, r *http.Request, user access.Session, owner bool) {
	m, err := readJSON(r)
	if err != nil {
		errJSON(w, err.Error(), 400)
		return
	}
	// the AUTO-effort switch for guests (user 2026-12-20): a standalone owner toggle — a POST
	// may carry just this key, or it rides along with a full settings save
	if _, has := m["guestAutoEffort"]; has {
		if !owner {
			errJSON(w, "owner only", 403)
			return
		}
		if on, ok := m["guestAutoEffort"].(bool); ok {
			s.Chain.SaveGuestAutoEffort(on)
		}
		if m["provider"] == nil {
			writeJSON(w, map[string]any{"ok": true, "guestAutoEffort": s.Chain.GuestAutoEffort()}, 200)
			return
		}
	}
	provider, _ := m["provider"].(string)
	model, _ := m["model"].(string)
	if provider == "openrouter" || !s.Chain.Enabled(provider) {
		errJSON(w, "no key saved for that provider", 400)
		return
	}
	if err := s.Chain.ValidateModel(provider, model); err != nil {
		errJSON(w, err.Error(), 400)
		return
	}
	eff := "" // AUTO
	if want := str(m["effort"]); want != "" {
		eff = s.Chain.ResolveEffort(provider, model, want)
	}
	if !owner {
		pref := s.Chain.GuestPick(user.ID)
		if !s.Chain.GuestAllowed(provider, model) && !(pref.Provider == provider && pref.Model == model) {
			errJSON(w, "that model is not on the owner's guest list", 403)
			return
		}
		s.Chain.SetGuestPick(user.ID, provider, model, eff)
		writeJSON(w, map[string]any{"ok": true, "provider": provider, "model": model, "effort": eff}, 200)
		return
	}
	s.Chain.SaveSettings(provider, model, eff)
	if lfRaw, has := m["lastFallback"]; has {
		if lf, ok := lfRaw.(map[string]any); ok {
			lfp, _ := lf["provider"].(string)
			lfm, _ := lf["model"].(string)
			if lfp != "" && (lfp == "openrouter" || !s.Chain.Enabled(lfp) || s.Chain.ValidateModel(lfp, lfm) != nil) {
				errJSON(w, "unknown provider or model", 400)
				return
			}
			s.Chain.SaveLastFallback(lfp, lfm, str(lf["effort"]))
		} else {
			s.Chain.SaveLastFallback("", "", "")
		}
	}
	writeJSON(w, map[string]any{"ok": true, "provider": provider, "model": model, "effort": eff, "efforts": s.Chain.EffortsFor(provider, model)}, 200)
}

// guestAPI: owner sets the guest default + allow list.
func (s *Server) guestAPI(w http.ResponseWriter, r *http.Request) {
	m, err := readJSON(r)
	if err != nil {
		errJSON(w, err.Error(), 400)
		return
	}
	d, _ := m["default"].(map[string]any)
	allow, _ := m["allow"].([]any)
	type pair struct{ p, mdl string }
	var pairs []pair
	dp, dm := str(d["provider"]), str(d["model"])
	pairs = append(pairs, pair{dp, dm})
	for _, a := range allow {
		if obj, ok := a.(map[string]any); ok { // standard {provider, model} objects
			pairs = append(pairs, pair{str(obj["provider"]), str(obj["model"])})
			continue
		}
		if arr, ok := a.([]any); ok && len(arr) == 2 { // legacy [provider, model] pairs
			pairs = append(pairs, pair{str(arr[0]), str(arr[1])})
		}
	}
	for _, p := range pairs {
		if p.p == "" || p.p == "openrouter" || !ai.ValidModelID(p.mdl) || ai.TooWeak(p.mdl) || !s.Chain.Enabled(p.p) {
			errJSON(w, "unknown provider or model", 400)
			return
		}
	}
	s.Chain.SaveGuestDefault(pairs[0].p, pairs[0].mdl, str(d["effort"]))
	var allowPairs [][2]string
	for _, p := range pairs[1:] {
		allowPairs = append(allowPairs, [2]string{p.p, p.mdl})
	}
	s.Chain.SaveGuestAllow(allowPairs)
	writeJSON(w, map[string]any{"ok": true}, 200)
}

// tokenAPI: check a provider key (one real call on the cheapest model), save it in the 600 env file.
func (s *Server) tokenAPI(w http.ResponseWriter, r *http.Request) {
	m, err := readJSON(r)
	if err != nil {
		errJSON(w, err.Error(), 400)
		return
	}
	provider, _ := m["provider"].(string)
	if remove, _ := m["remove"].(bool); remove {
		if provider == "" {
			errJSON(w, "unknown provider", 400)
			return
		}
		_ = s.Chain.SaveToken(provider, "")
		writeJSON(w, map[string]any{"ok": true}, 200)
		return
	}
	tok := str(m["token"])
	sealed, _ := m["sealed"].(string)
	if sealed != "" {
		plain, err := s.E2EE.Decrypt(sealed)
		if err != nil {
			errJSON(w, "Could not decrypt the key: reload the page and try again.", 400)
			return
		}
		tok = plain
	} else if r.Header.Get("cf-connecting-ip") != "" {
		errJSON(w, "Keys must be encrypted in the browser over the public URL: reload the page.", 400)
		return
	}
	tok = strings.TrimSpace(tok)
	if provider == "" || len(tok) < 20 || len(tok) > 400 || !ai.ValidKeyShape(tok) {
		errJSON(w, "That does not look like a token or API key.", 400)
		return
	}
	models, testErr := s.Catalog.ProbeKey(provider, tok)
	if testErr != nil {
		errJSON(w, provider+" rejected this key: "+testErr.Error(), 400)
		return
	}
	if len(models) == 0 {
		errJSON(w, provider+" lists no usable models for this key.", 400)
		return
	}
	_ = s.Chain.SaveToken(provider, tok)
	s.Catalog.Refresh(provider, tok)
	writeJSON(w, map[string]any{"ok": true, "tested": first(models)}, 200)
}

func first(xs []string) string {
	if len(xs) > 0 {
		return xs[0]
	}
	return ""
}

func str(v any) string { s, _ := v.(string); return s }

// askAPI: one decision, sync or async job.
func (s *Server) askAPI(w http.ResponseWriter, r *http.Request, user access.Session) {
	m, err := readJSON(r)
	if err != nil {
		errJSON(w, err.Error(), 400)
		return
	}
	kind, _ := m["kind"].(string)
	if !ai.IsDecisionKind(kind) {
		errJSON(w, "unknown kind", 400)
		return
	}
	s.Chain.SetKind(kind) // the audit line needs the kind per call
	s.Chain.SetActor(user.ID)
	payload, _ := m["payload"].(map[string]any)
	state, _ := m["state"].(map[string]any)
	dec := ai.Decision{Kind: kind, Payload: payload, State: state, IsGuest: user.Role == "guest"}
	if st, ok := m["stakes"].(map[string]any); ok {
		routes, _ := st["routes"].(float64)
		lead, _ := st["lead"].(float64)
		die, _ := st["die"].(float64)
		dec.Stakes = &ai.Stakes{Routes: int(routes), Lead: lead, Die: die}
	}
	if user.Role == "guest" {
		dec.GuestAllow = s.Chain.GuestAllowPairs()
		dec.CurrentPick = s.Chain.GuestPick(user.ID)
	} else {
		dec.CurrentPick = s.Chain.CurrentPick()
	}
	dec.LastFB = s.Chain.LastFallbackForRoutes()
	if async, _ := m["async"].(bool); async {
		job := s.Chain.StartJob(s.Pod, user.ID, dec)
		writeJSON(w, map[string]any{"job": job}, 200)
		return
	}
	res, err := s.Chain.Ask(r.Context(), dec)
	if err != nil {
		writeJSON(w, map[string]any{"error": clip(err.Error(), 900)}, 200)
		return
	}
	writeJSON(w, res, 200)
}

// googleAuth: Google sign-in POST (popup mode JSON or redirect mode form from Google itself).
// Reached before the auth gate: a signed-out visitor posts here from /login, and Google's
// cross-site form POST carries no session cookie (the invite code rides in ga_inv instead).
func (s *Server) googleAuth(w http.ResponseWriter, r *http.Request, user *access.Session) {
	isForm := strings.Contains(strings.ToLower(r.Header.Get("content-type")), "x-www-form-urlencoded")
	var credential, code string
	if isForm {
		_ = r.ParseForm()
		credential = r.PostFormValue("credential")
		code = access.CookieValue(r.Header.Get("cookie"), "ga_inv")
		user = nil // Google's cross-site POST never links, only signs in
	} else {
		credential = r.Header.Get("x-ga-credential")
		if m, err := readJSON(r); err == nil {
			if v := str(m["credential"]); v != "" {
				credential = v
			}
			if v := str(m["code"]); v != "" {
				code = v
			}
		}
	}
	var claims map[string]any
	var sess string
	var err error
	claims, err = s.Access.GoogleClaims(credential)
	if err == nil {
		pid := ""
		if user != nil {
			pid = user.ID
		}
		sess, err = s.Access.GoogleLogin(claims, code, pid)
	}
	if isForm {
		if err != nil || sess == "" {
			w.Header().Set("content-type", "text/html; charset=utf-8")
			w.WriteHeader(403)
			_, _ = w.Write([]byte(pageHTML("บัญชี Google นี้ยังไม่ได้รับเชิญ",
				`<p class="note">บัญชี Google นี้ยังไม่ได้รับเชิญ<br>This Google account isn't invited</p><p><a href="/login">ลองบัญชีอื่น · Try another account</a></p>`)))
			return
		}
		s.setSessionCookie(w, r, sess, access.CookieAge)
		w.Header().Set("location", "/")
		w.WriteHeader(303)
		return
	}
	if err != nil || sess == "" {
		writeJSON(w, map[string]any{"error": "บัญชี Google นี้ยังไม่ได้รับเชิญ / This Google account isn't invited"}, 403)
		return
	}
	if sess != "linked" {
		s.setSessionCookie(w, r, sess, access.CookieAge)
	}
	writeJSON(w, map[string]any{"ok": true}, 200)
}

// ---------- static + login/invite pages ----------

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request, path string) {
	if path == "/" || path == "/index.html" {
		w.Header().Set("cache-control", "no-store")
	} else if strings.HasPrefix(path, "/assets/dice3d/rapier-") || strings.HasPrefix(path, "/assets/dice3d/three-") {
		// 2.7 MB of libraries with the version in the name: download them once, not on every page load
		w.Header().Set("cache-control", "private, max-age=31536000, immutable")
	} else {
		w.Header().Set("cache-control", "no-cache")
	}
	name := path
	if path == "/" {
		name = "index.html"
	}
	full := filepath.Join(s.StaticDir, filepath.Clean("/"+name))
	b, err := os.ReadFile(full)
	if err != nil {
		writeJSON(w, map[string]any{"error": "not found"}, 404)
		return
	}
	ext := filepath.Ext(strings.ToLower(full))
	switch ext {
	case ".js":
		w.Header().Set("content-type", "text/javascript; charset=utf-8")
	case ".css":
		w.Header().Set("content-type", "text/css; charset=utf-8")
	case ".html":
		w.Header().Set("content-type", "text/html; charset=utf-8")
	case ".png":
		w.Header().Set("content-type", "image/png")
	case ".jpg", ".jpeg":
		w.Header().Set("content-type", "image/jpeg")
	case ".webp":
		w.Header().Set("content-type", "image/webp")
	case ".gif":
		w.Header().Set("content-type", "image/gif")
	case ".svg":
		// an <img> refuses to render an SVG served as octet-stream — the default team covers
		// were exactly that (\"ภาพปกทีมหาย\", user 2026-12-20)
		w.Header().Set("content-type", "image/svg+xml")
	case ".ico":
		w.Header().Set("content-type", "image/x-icon")
	case ".json":
		w.Header().Set("content-type", "application/json; charset=utf-8")
	case ".webmanifest":
		w.Header().Set("content-type", "application/manifest+json")
	case ".woff2":
		w.Header().Set("content-type", "font/woff2")
	case ".woff":
		w.Header().Set("content-type", "font/woff")
	case ".txt":
		w.Header().Set("content-type", "text/plain; charset=utf-8")
	default:
		w.Header().Set("content-type", "application/octet-stream")
	}
	_ = ext
	_, _ = w.Write(b)
}

func (s *Server) invitePage(w http.ResponseWriter, r *http.Request, code string) {
	// An online-match link is /i/<invite>?room=1234: someone already signed in goes to the room and the
	// invite stays unused; a new friend accepts it first and then lands in the room.
	home := "/"
	if room := r.URL.Query().Get("room"); roomCode.MatchString(room) {
		home = "/?room=" + room
		if r.Method == http.MethodGet && s.Access.Lookup(r.Header.Get("cookie")) != nil {
			w.Header().Set("location", home)
			w.WriteHeader(303)
			return
		}
	}
	if r.Method == http.MethodPost {
		_ = r.ParseForm()
		name := r.FormValue("name")
		sess, err := s.Access.Accept(code, name)
		if err != nil || sess == "" {
			writeJSON(w, map[string]any{"error": "not found"}, 404)
			return
		}
		s.setSessionCookie(w, r, sess, access.CookieAge)
		w.Header().Set("location", home)
		w.WriteHeader(303)
		return
	}
	name, ok := s.Access.InviteInfo(code)
	if !ok {
		// used or expired: signed in -> the game, signed out with Google on -> the sign-in page
		if r.Method == http.MethodGet {
			if user := s.Access.Lookup(r.Header.Get("cookie")); user != nil {
				w.Header().Set("location", "/")
				w.WriteHeader(303)
				return
			}
			if s.Access.GoogleClientID() != "" {
				w.Header().Set("location", "/login")
				w.WriteHeader(303)
				return
			}
		}
		writeJSON(w, map[string]any{"error": "not found"}, 404)
		return
	}
	w.Header().Set("content-type", "text/html; charset=utf-8")
	field := `<form method="post"><label for="n">ใส่ชื่อที่จะใช้เล่น / Your name</label><input id="n" name="name" maxlength="30" required autofocus autocomplete="nickname">`
	if name != "" {
		field = `<p class="note">เพิ่มเครื่องนี้ให้ <b>` + escHTML(name) + `</b><br>Add this device</p><form method="post">`
	}
	google := ""
	if name == "" && s.Access.GoogleClientID() != "" {
		google = `<div class="or">หรือ · or</div>` + s.googleButton(code)
	}
	_, _ = w.Write([]byte(pageHTML("คุณได้รับเชิญ · You're invited", field+`<button>เข้าเล่น · Enter</button></form>`+google)))
}

func escHTML(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&#34;", "'", "&#39;")
	return r.Replace(s)
}

func pageHTML(lead, body string) string {
	return `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow"><title>Hangar</title>
<style>*{box-sizing:border-box}html,body{margin:0;min-height:100%}body{min-height:100dvh;display:grid;place-items:center;padding:24px 16px;max(24px,env(safe-area-inset-bottom));color:#e6f2ff;font:16px/1.45 system-ui;background:#050b14}
.card{width:min(380px,100%);padding:32px 26px 26px;border:1px solid rgba(90,170,230,.35);border-radius:18px;text-align:center;background:linear-gradient(180deg,rgba(18,38,62,.92),rgba(8,18,32,.94))}
h1{margin:0;font-size:1.7rem;letter-spacing:.32em}p{margin:6px 0 12px;color:#8fb3cf;font-size:.9rem}
form{display:grid;gap:12px;text-align:left}label,.note{font-size:.9rem;color:#c7dbec}.note{text-align:center;margin:0 0 18px}
input{width:100%;font:inherit;padding:13px 14px;border-radius:10px;border:1px solid #2f5f86;background:#071423;color:#e6f2ff}
button{font:inherit;font-weight:700;width:100%;padding:13px;border-radius:10px;border:0;cursor:pointer;color:#04121f;background:linear-gradient(180deg,#6fd8ff,#2f93cf)}
a{color:#6fd8ff}.or{display:flex;align-items:center;gap:10px;margin:20px 0 14px;color:#6f8fa8;font-size:.8rem}.or::before,.or::after{content:"";flex:1;height:1px;background:#21405c}
.g{display:flex;justify-content:center;min-height:44px}#gmsg{color:#ff9a9a;font-size:.85rem;min-height:1.2em;margin:8px 0 0}#gmsg.busy{color:#8fd8ff}</style>
<main class="card"><h1>HANGAR</h1><p>` + escHTML(lead) + `</p>` + body + `</main></html>`
}

// publicBaseURL: GA_PUBLIC_URL (the env is what the Python twin reads) with Cfg.PublicURL as
// the fallback from config.Load.
func (s *Server) publicBaseURL() string {
	base := strings.TrimSpace(os.Getenv("GA_PUBLIC_URL"))
	if base == "" && s.Cfg != nil {
		base = strings.TrimSpace(s.Cfg.PublicURL)
	}
	return strings.TrimRight(base, "/")
}

// googleRedirectURI: full-page Google sign-in on the public https URL. LAN http keeps popup mode.
func (s *Server) googleRedirectURI() string {
	base := s.publicBaseURL()
	if strings.HasPrefix(base, "https://") {
		return base + "/auth/google"
	}
	return ""
}

func jsString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// googleButton: Google Identity Services. Public https -> redirect mode (one tap, no popup);
// otherwise popup mode with a JSON callback. Invite codes ride in the ga_inv cookie for the
// redirect POST or in the JSON body for popup.
func (s *Server) googleButton(code string) string {
	cid := escHTML(s.Access.GoogleClientID())
	if cid == "" {
		return ""
	}
	uri := s.googleRedirectURI()
	if uri != "" {
		inv := ""
		if code != "" {
			q := jsString(code)
			inv = `<script>document.cookie='ga_inv=` + strings.Trim(q, `"`) + `; Path=/auth/google; Max-Age=900; SameSite=None; Secure'</script>`
		}
		return `<script src="https://accounts.google.com/gsi/client" async></script>` + inv + `
<div id="g_id_onload" data-client_id="` + cid + `" data-ux_mode="redirect" data-login_uri="` + escHTML(uri) + `" data-auto_prompt="true"
 data-use_fedcm_for_prompt="true" data-cancel_on_tap_outside="false" data-context="signin"></div>
<div class="g"><div id="g_id_signin" data-type="standard" data-theme="filled_black" data-shape="pill" data-size="large" data-text="continue_with" data-width="300"></div></div>`
	}
	return `<script src="https://accounts.google.com/gsi/client" async></script>
<div id="g_id_onload" data-client_id="` + cid + `" data-callback="gaGoogle" data-auto_prompt="true"
 data-use_fedcm_for_prompt="true" data-itp_support="true" data-cancel_on_tap_outside="false" data-context="signin"></div>
<div class="g"><div id="g_id_signin" data-type="standard" data-theme="filled_black" data-shape="pill" data-size="large" data-text="continue_with" data-width="300"></div></div><p id="gmsg" aria-live="polite"></p>
<script>let gaBusy=false;function gaGoogle(r){if(gaBusy)return;gaBusy=true;const m=document.getElementById('gmsg');m.className='busy';m.textContent='กำลังเข้าสู่ระบบ… · Signing in…';document.querySelector('.g').style.opacity='.35';
fetch('/auth/google',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({credential:r.credential,code:` + jsString(code) + `})})
.then(x=>x.json()).then(j=>{if(j.ok)return location.replace('/');throw new Error(j.error||'Sign-in failed')})
.catch(e=>{gaBusy=false;m.className='';m.textContent=e.message;document.querySelector('.g').style.opacity=''})}</script>`
}

func (s *Server) loginPage() string {
	btn := s.googleButton("")
	body := ""
	if btn != "" {
		body = `<p class="note">เข้าด้วย Google ที่ผูกไว้<br>Sign in with your linked Google account</p>` + btn
	} else {
		// no Google client configured: the only way in is an invite / device link — say so
		// instead of a dead end (user 2026-12-21: session loss looked like "everything broke").
		body = `<p class="note" style="margin-top:14px">เซสชันของเครื่องนี้หมดอายุ — เปิดลิงก์เชิญ (ลิงก์ /i/…) ที่ได้รับอีกครั้งเพื่อล็อกอินเครื่องนี้ใหม่<br><small>This server has no Google sign-in: open your invite / device link (the /i/… link) again to log this device back in.</small></p>`
	}
	return pageHTML("Members only · เฉพาะเพื่อนที่ได้รับเชิญ", body)
}

var _ = time.Now
var _ = history.Event{}
