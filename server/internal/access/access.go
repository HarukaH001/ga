// Package access: friends-only sessions — single-use invite links, named session cookies,
// optional Google sign-in, owner/guest roles. A faithful port of access.py: same store file,
// same sha256-token keys, same cookie name, same JSON shapes.
package access

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	CookieName = "ga_session"
	CookieAge  = 400 * 86400 // browsers cap Max-Age at 400 days; re-sent on each page load
	inviteAge  = 7 * 86400
	deviceAge  = 600
)

// Guest is the default guest model/effort (access.GUEST).
var Guest = map[string]string{"model": "haiku", "effort": "medium"}

type User struct {
	Name    string `json:"name"`
	Role    string `json:"role"`
	PID     string `json:"pid,omitempty"`
	Google  string `json:"google,omitempty"`
	Email   string `json:"email,omitempty"`
	Created string `json:"created"`
	Out     bool   `json:"out,omitempty"` // logged-out last device of a Google-linked player
}

type Invite struct {
	Role    string  `json:"role"`
	PID     string  `json:"pid,omitempty"`
	Expires float64 `json:"expires"`
}

type store struct {
	Invites map[string]Invite `json:"invites"`
	Users   map[string]User   `json:"users"`
}

type Session struct {
	ID, Name, Role string
	Google         bool
	Token          string
}

type Access struct {
	mu      sync.Mutex
	path    string
	ownerMu sync.RWMutex
	current Session // the request being served (SetCurrent/Current)

	// TokenInfoURL overrides Google's tokeninfo endpoint (tests point it at an httptest server).
	TokenInfoURL string
}

func New(path string) *Access {
	return &Access{path: path}
}

func hashToken(tok string) string {
	h := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(h[:])
}

func (a *Access) load() store {
	b, err := os.ReadFile(a.path)
	d := store{Invites: map[string]Invite{}, Users: map[string]User{}}
	if err == nil && json.Unmarshal(b, &d) == nil {
		if d.Invites == nil {
			d.Invites = map[string]Invite{}
		}
		if d.Users == nil {
			d.Users = map[string]User{}
		}
	}
	return d
}

func (a *Access) save(d store) {
	_ = os.MkdirAll(filepath.Dir(a.path), 0o700)
	tmp := a.path + ".tmp"
	b, _ := json.MarshalIndent(d, "", " ")
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, a.path)
}

func (a *Access) OwnerEmail() string {
	return strings.ToLower(strings.TrimSpace(os.Getenv("GA_OWNER_EMAIL")))
}

// Role: with GA_OWNER_EMAIL set, owner means signed in with that Google account; stored roles don't count.
func (a *Access) role(u User) string {
	oe := a.OwnerEmail()
	if oe == "" {
		return u.Role
	}
	if strings.ToLower(u.Email) == oe && u.Google != "" {
		return "owner"
	}
	return "guest"
}

func pidOf(sha string, u User) string {
	if u.PID != "" {
		return u.PID
	}
	return sha[:12]
}

// person: the most recent record for pid, so older sessions don't mask updated name/role/google.
func person(d store, pid string) *User {
	type kv struct {
		k string
		u User
	}
	var ms []kv
	for k, u := range d.Users {
		if pidOf(k, u) == pid {
			ms = append(ms, kv{k, u})
		}
	}
	if len(ms) == 0 {
		return nil
	}
	sort.Slice(ms, func(i, j int) bool { return ms[i].u.Created < ms[j].u.Created })
	u := ms[len(ms)-1].u
	return &u
}

func randomToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

// InviteCode: a new single-use code. With pid it is a device link for that person (10 min),
// else a new-player invite (7 days).
func (a *Access) InviteCode(role string, pid string) (string, error) {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	code := base64.RawURLEncoding.EncodeToString(b)
	a.mu.Lock()
	defer a.mu.Unlock()
	d := a.load()
	now := time.Now().Unix()
	for k, v := range d.Invites {
		if int64(v.Expires) <= now {
			delete(d.Invites, k)
		}
	}
	if pid != "" {
		p := person(d, pid)
		if p == nil {
			return "", errors.New("no such player")
		}
		d.Invites[hashToken(code)] = Invite{Role: p.Role, PID: pid, Expires: float64(now + deviceAge)}
	} else {
		d.Invites[hashToken(code)] = Invite{Role: role, Expires: float64(now + inviteAge)}
	}
	a.save(d)
	return code, nil
}

// InviteInfo: nil-name result when the code is unknown/expired.
func (a *Access) InviteInfo(code string) (name string, ok bool) {
	d := a.load()
	inv, hit := d.Invites[hashToken(code)]
	if !hit || int64(inv.Expires) <= time.Now().Unix() {
		return "", false
	}
	if inv.PID != "" {
		p := person(d, inv.PID)
		if p == nil {
			return "", false
		}
		return p.Name, true
	}
	return "", true // new player: no name asked
}

// Accept uses up the invite and returns a session token; a device link ignores name.
func (a *Access) Accept(code, name string) (string, error) {
	name = strings.Join(strings.Fields(name), " ")
	if len(name) > 30 {
		name = name[:30]
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	d := a.load()
	inv, hit := d.Invites[hashToken(code)]
	now := time.Now().Unix()
	if !hit || int64(inv.Expires) <= now || (inv.Role == "owner" && a.OwnerEmail() != "") {
		return "", errors.New("bad invite")
	}
	sess := randomToken()
	var rec User
	if inv.PID != "" {
		p := person(d, inv.PID)
		if p == nil {
			return "", errors.New("no such player")
		}
		rec = User{Name: p.Name, Role: p.Role, PID: inv.PID, Google: p.Google, Email: p.Email}
	} else if name != "" {
		rec = User{Name: name, Role: inv.Role, PID: hashToken(sess)[:12]}
	} else {
		return "", errors.New("name required")
	}
	delete(d.Invites, hashToken(code))
	rec.Created = time.Now().Format("2006-01-02 15:04")
	d.Users[hashToken(sess)] = rec
	a.save(d)
	return sess, nil
}

func (a *Access) GoogleClientID() string { return os.Getenv("GA_GOOGLE_CLIENT_ID") }

// GoogleClaims verifies a Google ID token with the tokeninfo endpoint; returns the claims (sub/email/...).
func (a *Access) GoogleClaims(credential string) (map[string]any, error) {
	cid := a.GoogleClientID()
	if cid == "" || credential == "" {
		return nil, errors.New("no google client")
	}

	base := a.TokenInfoURL
	if base == "" {
		base = "https://oauth2.googleapis.com/tokeninfo"
	}
	resp, err := httpClient.Get(base + "?" + url.Values{"id_token": {credential}}.Encode())
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, errors.New("bad tokeninfo status")
	}
	var c map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&c); err != nil {
		return nil, err
	}
	aud, _ := c["aud"].(string)
	iss, _ := c["iss"].(string)
	sub, _ := c["sub"].(string)
	exp := toFloat(c["exp"])
	ev := strings.EqualFold(toString(c["email_verified"]), "true")
	if aud != cid || (iss != "accounts.google.com" && iss != "https://accounts.google.com") || !ev || int64(exp) <= time.Now().Unix() || sub == "" {
		return nil, errors.New("bad claims")
	}
	return c, nil
}

// toFloat accepts numeric claims from tokeninfo whether they arrive as JSON numbers or strings
// (Google's tokeninfo sends exp as a quoted decimal string, e.g. "1799999999").
func toFloat(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case json.Number:
		f, _ := x.Float64()
		return f
	case string:
		f, _ := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f
	}
	return 0
}

func toString(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if b, ok := v.(bool); ok {
		if b {
			return "true"
		}
		return "false"
	}
	return ""
}

// GoogleLogin: with pid, link the account to that player ("linked"); else a new session for the
// player linked to it, or for a new player from an invite code.
func (a *Access) GoogleLogin(claims map[string]any, code, pid string) (string, error) {
	sub, _ := claims["sub"].(string)
	email := strings.ToLower(strings.TrimSpace(toString(claims["email"])))
	a.mu.Lock()
	defer a.mu.Unlock()
	d := a.load()
	var ownerPID string
	for k, u := range d.Users {
		if u.Google == sub {
			ownerPID = pidOf(k, u)
			break
		}
	}
	if pid != "" {
		if ownerPID != "" && ownerPID != pid {
			return "", errors.New("already someone else's")
		}
		for k, u := range d.Users {
			if pidOf(k, u) == pid {
				u.Google = sub
				if email != "" {
					u.Email = email
				}
				d.Users[k] = u
			}
		}
		a.save(d)
		return "linked", nil
	}
	sess := randomToken()
	var rec User
	if ownerPID != "" {
		p := person(d, ownerPID)
		if p == nil {
			return "", errors.New("no such player")
		}
		rec = User{Name: p.Name, Role: p.Role, PID: ownerPID}
	} else if a.OwnerEmail() != "" && email == a.OwnerEmail() {
		given := toString(claims["given_name"])
		if given == "" {
			given = "Owner"
		}
		rec = User{Name: clamp30(strings.Join(strings.Fields(given), " ")), Role: "owner", PID: hashToken(sess)[:12]}
	} else {
		inv, hit := d.Invites[hashToken(code)] // invites are stored under sha256(code), like the Python twin
		now := time.Now().Unix()
		if code == "" || !hit || int64(inv.Expires) <= now || inv.PID != "" {
			return "", errors.New("not allowed")
		}
		delete(d.Invites, hashToken(code)) // stored under the hash (single-use)
		name := toString(claims["given_name"])
		if name == "" {
			name = toString(claims["name"])
		}
		if name == "" && email != "" {
			name = strings.SplitN(email, "@", 2)[0]
		}
		rec = User{Name: clamp30(strings.Join(strings.Fields(name), " ")), Role: inv.Role, PID: hashToken(sess)[:12]}
	}
	entry := rec
	entry.Google = sub
	entry.Created = time.Now().Format("2006-01-02 15:04")
	if email != "" {
		entry.Email = email
	}
	d.Users[hashToken(sess)] = entry
	a.save(d)
	return sess, nil
}

// CookieValue: one cookie's value from a Cookie header. Not net/http's parser: it must survive
// cookies it cannot parse, such as Google's g_state={"i_l":0} which logged everyone out for good.
func CookieValue(header, name string) string {
	for _, part := range strings.Split(header, ";") {
		k, v, _ := strings.Cut(strings.TrimSpace(part), "=")
		if k == name {
			return strings.Trim(strings.TrimSpace(v), `"`)
		}
	}
	return ""
}

// Lookup: the session for a Cookie header, or nil.
func (a *Access) Lookup(cookieHeader string) *Session {
	tok := CookieValue(cookieHeader, CookieName)
	if tok == "" {
		return nil
	}
	sha := hashToken(tok)
	d := a.load()
	u, hit := d.Users[sha]
	if !hit {
		return nil
	}
	return &Session{ID: pidOf(sha, u), Name: u.Name, Role: a.role(u), Google: u.Google != "", Token: tok}
}

type Person struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Role    string `json:"role"`
	Email   string `json:"email"`
	Created string `json:"created"`
	Devices int    `json:"devices"`
}

// Listing: {users, pendingInvites} — grouped per person, device count excludes logged-out sessions.
// Listing: {users, pendingInvites} — grouped per person, device count excludes logged-out sessions.
func (a *Access) Listing() ([]Person, int) {
	d := a.load()
	now := time.Now().Unix()
	people := map[string]*Person{}
	var pids []string
	for k, u := range d.Users {
		pid := pidOf(k, u)
		p, hit := people[pid]
		if !hit {
			p = &Person{ID: pid, Name: u.Name, Role: a.role(u), Email: u.Email, Created: u.Created}
			people[pid] = p
			pids = append(pids, pid)
		}
		if !u.Out {
			p.Devices++
		}
	}
	sort.Slice(pids, func(i, j int) bool { return pids[i] < pids[j] })
	out := make([]Person, 0, len(pids))
	for _, pid := range pids {
		out = append(out, *people[pid])
	}
	pending := 0
	for _, v := range d.Invites {
		if int64(v.Expires) > now {
			pending++
		}
	}
	return out, pending
}

// Revoke removes a guest (all their devices) by id; owners can't be removed from the app.
func (a *Access) Revoke(uid string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	d := a.load()
	n := 0
	for k, u := range d.Users {
		if uid != "" && pidOf(k, u) == uid && a.role(u) == "guest" {
			delete(d.Users, k)
			n++
		}
	}
	a.save(d)
	return n
}

// Logout forgets one device's session; the Google-linked player record survives under an unmatchable key.
func (a *Access) Logout(token string) bool {
	if token == "" {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	d := a.load()
	sha := hashToken(token)
	gone, hit := d.Users[sha]
	if !hit {
		return false
	}
	delete(d.Users, sha)
	if gone.Google != "" {
		last := true
		for k, u := range d.Users {
			if k != sha && pidOf(k, u) == pidOf(sha, gone) {
				last = false
			}
		}
		if last {
			gone.Out = true
			d.Users[hashToken(randomToken())] = gone
		}
	}
	a.save(d)
	return true
}

func (a *Access) SetCurrent(u Session) { a.ownerMu.Lock(); a.current = u; a.ownerMu.Unlock() }
func (a *Access) Current() Session     { a.ownerMu.RLock(); defer a.ownerMu.RUnlock(); return a.current }

func clamp30(s string) string {
	if len(s) > 30 {
		return s[:30]
	}
	return s
}

var httpClient = &http.Client{Timeout: 10 * time.Second}
