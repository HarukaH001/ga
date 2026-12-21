package httpapi

// Google sign-in over the real server: public /login and /auth/google routes (the first Go
// port gated /auth/google behind a session, so signing in from /login could never work),
// popup JSON + redirect form modes, invite-with-Google, link-to-existing-player, and the
// 401 + x-ga-login answer that sends a dead session straight back to /login.

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
)

// googleStub points the access tokeninfo lookup at a local fake. Credentials are the fake
// tokens the tests post: the token encodes sub/email/given_name.
func googleStub(t *testing.T, f *fx) {
	t.Helper()
	people := map[string][3]string{
		"u1":       {"sub-u1", "u1@gmail.com", "Gu1"},
		"r1":       {"sub-r1", "r1@gmail.com", "Gr1"},
		"own":      {"sub-own", "own@gmail.com", "Owner"},
		"stranger": {"sub-stranger", "stranger@gmail.com", "Stranger"},
		"boss":     {"sub-boss", "boss@gmail.com", "Boss"},
	}
	tok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cred := r.URL.Query().Get("id_token")
		p, ok := people[cred]
		if !ok {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":"invalid_token"}`))
			return
		}
		w.Header().Set("content-type", "application/json")
		fmt.Fprintf(w, `{"aud":"cid","iss":"https://accounts.google.com","sub":%q,"email":%q,"email_verified":"true","exp":"%d","given_name":%q}`,
			p[0], p[1], time.Now().Add(time.Hour).Unix(), p[2])
	}))
	t.Cleanup(tok.Close)
	f.acc.TokenInfoURL = tok.URL
	f.srv.Cfg.PublicURL = "https://ga.example.com"
	t.Setenv("GA_GOOGLE_CLIENT_ID", "cid")
	t.Setenv("GA_PUBLIC_URL", "")
	t.Setenv("GA_OWNER_EMAIL", "")
}

func sessionFromSetCookie(t *testing.T, sc string) string {
	t.Helper()
	if !strings.Contains(sc, access.CookieName+"=") {
		t.Fatalf("no session cookie: %q", sc)
	}
	v := strings.SplitN(strings.Split(sc, ";")[0], "=", 2)[1]
	if v == "" || v == "-" {
		t.Fatalf("bad session cookie: %q", sc)
	}
	return v
}

func TestGoogleLoginFlow(t *testing.T) {
	f := boot(t)
	googleStub(t, f)

	// Anonymous page loads bounce to /login (every GET, not just "/").
	for _, p := range []string{"/", "/index.html", "/app.js"} {
		code, hdr, _ := f.doNoFollow(http.MethodGet, p, nil, nil)
		if code != 303 || hdr.Get("location") != "/login" {
			t.Fatalf("anonymous GET %s: code=%d location=%q, want 303 /login", p, code, hdr.Get("location"))
		}
	}
	// Anonymous API calls say login-required (401 + header), so the page can redirect at once.
	code, hdr, body := f.doNoFollow(http.MethodGet, "/api/me", nil, nil)
	if code != 401 || hdr.Get("x-ga-login") != "/login" || jsonMap(t, body)["login"] != "/login" {
		t.Fatalf("anonymous /api/me: code=%d hdr=%q body=%s", code, hdr.Get("x-ga-login"), body)
	}
	code, hdr, _ = f.doNoFollow(http.MethodPost, "/api/claude/ask", map[string]any{}, nil)
	if code != 401 || hdr.Get("x-ga-login") != "/login" {
		t.Fatalf("anonymous POST api: code=%d hdr=%q", code, hdr.Get("x-ga-login"))
	}
	// Anonymous non-GET non-API stays a stealth 404.
	code, _, _ = f.doNoFollow(http.MethodPost, "/whatever", "x", nil)
	if code != 404 {
		t.Fatalf("anonymous POST /whatever: %d, want 404", code)
	}

	// /login is public and shows the redirect-mode Google button on the public https URL.
	code, _, body = f.do(http.MethodGet, "/login", nil, nil)
	if code != 200 {
		t.Fatalf("GET /login: %d", code)
	}
	s := string(body)
	for _, want := range []string{"accounts.google.com/gsi/client", `data-client_id="cid"`, `data-ux_mode="redirect"`, `data-login_uri="https://ga.example.com/auth/google"`, "g_id_signin"} {
		if !strings.Contains(s, want) {
			t.Fatalf("/login missing %q:\n%s", want, s)
		}
	}
	// LAN/http (no public https URL): popup mode with the JSON callback.
	f.srv.Cfg.PublicURL = ""
	code, _, body = f.do(http.MethodGet, "/login", nil, nil)
	if code != 200 || !strings.Contains(string(body), `data-callback="gaGoogle"`) || !strings.Contains(string(body), "fetch('/auth/google'") {
		t.Fatalf("popup-mode /login: code=%d\n%s", code, body)
	}
	f.srv.Cfg.PublicURL = "https://ga.example.com"

	// Invite page (new player) offers Google sign-in and carries the code in the ga_inv cookie.
	code, _, body = f.do(http.MethodPost, "/api/access/invite", map[string]any{}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("invite: %d %s", code, body)
	}
	url, _ := jsonMap(t, body)["url"].(string)
	invCode := strings.TrimPrefix(url, "https://ga.example.com/i/")
	code, _, body = f.do(http.MethodGet, "/i/"+invCode, nil, nil)
	s = string(body)
	if code != 200 || !strings.Contains(s, "accounts.google.com/gsi/client") || !strings.Contains(s, "ga_inv="+invCode) {
		t.Fatalf("invite page Google button: code=%d\n%s", code, s)
	}

	// Popup JSON sign-in with an invite: 200 {ok} + session cookie; /api/me shows the player.
	code, hdr, body = f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "u1", "code": invCode}, nil)
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("google invite sign-in: %d %s", code, body)
	}
	tok1 := sessionFromSetCookie(t, hdr.Get("set-cookie"))
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(tok1))
	if code != 200 {
		t.Fatalf("me after google sign-in: %d %s", code, body)
	}
	me := jsonMap(t, body)
	if me["name"] != "Gu1" || me["role"] != "guest" || me["google"] != true || me["googleClientId"] != "cid" {
		t.Fatalf("me after google sign-in: %v", me)
	}
	if _, has := me["locked"]; !has {
		t.Fatal("guest me must carry locked")
	}

	// Same Google account again, no invite: new device session for the same player.
	code, hdr, body = f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "u1"}, nil)
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("google repeat sign-in: %d %s", code, body)
	}
	tok2 := sessionFromSetCookie(t, hdr.Get("set-cookie"))
	if tok2 == tok1 {
		t.Fatal("second sign-in must mint a new session token")
	}
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(tok2))
	if code != 200 || jsonMap(t, body)["name"] != "Gu1" || jsonMap(t, body)["google"] != true {
		t.Fatalf("me on second device: %d %s", code, body)
	}

	// Strangers and used invites are refused (JSON 403).
	for _, payload := range []map[string]any{
		{"credential": "stranger"},
		{"credential": "stranger", "code": invCode},
		{"credential": "nobody"},
	} {
		code, hdr, _ = f.do(http.MethodPost, "/auth/google", payload, nil)
		if code != 403 || strings.Contains(hdr.Get("set-cookie"), access.CookieName) {
			t.Fatalf("bad google sign-in %v: code=%d cookie=%q", payload, code, hdr.Get("set-cookie"))
		}
	}

	// Used invite link: signed out + Google on -> /login; signed in -> /.
	code, hdr, _ = f.doNoFollow(http.MethodGet, "/i/"+invCode, nil, nil)
	if code != 303 || hdr.Get("location") != "/login" {
		t.Fatalf("used invite anonymous: %d %q", code, hdr.Get("location"))
	}
	code, hdr, _ = f.doNoFollow(http.MethodGet, "/i/"+invCode, nil, ck(tok1))
	if code != 303 || hdr.Get("location") != "/" {
		t.Fatalf("used invite signed-in: %d %q", code, hdr.Get("location"))
	}

	// Signed-in player links Google (JSON body, the access-ui.js call), then signs in with it anywhere.
	code, hdr, body = f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "own"}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("link google: %d %s", code, body)
	}
	if strings.Contains(hdr.Get("set-cookie"), access.CookieName+"=") {
		t.Fatalf("linking must not issue a new session cookie: %q", hdr.Get("set-cookie"))
	}
	code, hdr, _ = f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "own"}, nil)
	if code != 200 {
		t.Fatalf("sign-in via linked google: %d %s", code, body)
	}
	ownTok := sessionFromSetCookie(t, hdr.Get("set-cookie"))
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(ownTok))
	if code != 200 || jsonMap(t, body)["role"] != "owner" || jsonMap(t, body)["google"] != true {
		t.Fatalf("me after linked google sign-in: %d %s", code, body)
	}
	// A Google account already linked to one player can't be linked to another.
	code, _, _ = f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "own"}, ck(tok1))
	if code != 403 {
		t.Fatalf("conflicting link: %d, want 403", code)
	}

	// Redirect mode: Google posts a form; invite code comes from ga_inv cookie; 303 to the game.
	code, _, body = f.do(http.MethodPost, "/api/access/invite", map[string]any{}, ck(ownerToken))
	url, _ = jsonMap(t, body)["url"].(string)
	inv2 := strings.TrimPrefix(url, "https://ga.example.com/i/")
	code, hdr, body = f.doNoFollow(http.MethodPost, "/auth/google", "credential=r1&g_csrf_token=x",
		map[string]string{"Cookie": "ga_inv=" + inv2, "content-type": "application/x-www-form-urlencoded"})
	if code != 303 || hdr.Get("location") != "/" {
		t.Fatalf("form google sign-in: %d location=%q body=%s", code, hdr.Get("location"), body)
	}
	r1Tok := sessionFromSetCookie(t, hdr.Get("set-cookie"))
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(r1Tok))
	if code != 200 || jsonMap(t, body)["name"] != "Gr1" || jsonMap(t, body)["google"] != true {
		t.Fatalf("me after form sign-in: %d %s", code, body)
	}
	// Form mode failure is an HTML page pointing back to /login, never a session.
	code, hdr, body = f.doNoFollow(http.MethodPost, "/auth/google", "credential=nobody", map[string]string{"content-type": "application/x-www-form-urlencoded"})
	if code != 403 || !strings.Contains(string(body), "Try another account") || strings.Contains(hdr.Get("set-cookie"), access.CookieName+"=") {
		t.Fatalf("form failure: %d cookie=%q body=%s", code, hdr.Get("set-cookie"), body)
	}

	// Auth loss after logout: API answers 401 + x-ga-login (the page redirects to /login).
	code, _, _ = f.do(http.MethodPost, "/api/logout", map[string]any{}, ck(tok1))
	if code != 200 {
		t.Fatalf("logout: %d", code)
	}
	code, hdr, body = f.doNoFollow(http.MethodGet, "/api/me", nil, ck(tok1))
	if code != 401 || hdr.Get("x-ga-login") != "/login" || jsonMap(t, body)["login"] != "/login" {
		t.Fatalf("me after logout: %d hdr=%q body=%s", code, hdr.Get("x-ga-login"), body)
	}
}

func TestGoogleOwnerEmail(t *testing.T) {
	f := boot(t)
	googleStub(t, f)
	t.Setenv("GA_OWNER_EMAIL", "boss@gmail.com")

	// A stored owner without the boss Google account is only a guest now.
	code, _, body := f.do(http.MethodGet, "/api/me", nil, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["role"] != "guest" {
		t.Fatalf("stored owner role with GA_OWNER_EMAIL: %d %s", code, body)
	}
	// Owner invite links are refused while GA_OWNER_EMAIL is set.
	ownerCode, _ := f.acc.InviteCode("owner", "")
	code, _, _ = f.doNoFollow(http.MethodPost, "/i/"+ownerCode, "name=X", map[string]string{"content-type": "application/x-www-form-urlencoded"})
	if code != 404 {
		t.Fatalf("owner invite accept under GA_OWNER_EMAIL: %d, want 404", code)
	}
	// The boss Google account signs in without an invite and is the owner.
	code, hdr, body := f.do(http.MethodPost, "/auth/google", map[string]any{"credential": "boss"}, nil)
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("boss sign-in: %d %s", code, body)
	}
	bossTok := sessionFromSetCookie(t, hdr.Get("set-cookie"))
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(bossTok))
	if code != 200 || jsonMap(t, body)["role"] != "owner" {
		t.Fatalf("boss me: %d %s", code, body)
	}
	// Old stored owner is refused owner-only routes.
	code, _, _ = f.do(http.MethodPost, "/api/access/invite", map[string]any{}, ck(ownerToken))
	if code != 403 {
		t.Fatalf("non-boss owner invite: %d, want 403", code)
	}
}
