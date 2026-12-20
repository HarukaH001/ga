package access

// Tests for the access store: the same JSON file the Python twin wrote, keyed by
// sha256(session token) — the session token IS the user key, there is no separate
// sessions dict. Every test reads the store file back to verify what actually landed.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// tokSHA mirrors hashToken: users[sha256(token)] is where a session token lives.
func tokSHA(tok string) string {
	h := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(h[:])
}

// storeFile is the on-disk shape (same JSON keys as the Python store file).
type storeFile struct {
	Invites map[string]Invite `json:"invites"`
	Users   map[string]User   `json:"users"`
}

func writeStore(t *testing.T, path string, f storeFile) {
	t.Helper()
	b, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func readStore(t *testing.T, path string) storeFile {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var f storeFile
	if json.Unmarshal(b, &f) != nil {
		t.Fatalf("store file is not the expected JSON shape: %s", b)
	}
	if f.Invites == nil {
		f.Invites = map[string]Invite{}
	}
	if f.Users == nil {
		f.Users = map[string]User{}
	}
	return f
}

// pidOfKey mirrors pidOf: the record's pid field wins, else the first 12 hex of the key hash.
func pidOfKey(k string, u User) string {
	if u.PID != "" {
		return u.PID
	}
	if len(k) >= 12 {
		return k[:12]
	}
	return k
}

func userEntries(f storeFile, pid string) map[string]User {
	out := map[string]User{}
	for k, u := range f.Users {
		if pidOfKey(k, u) == pid {
			out[k] = u
		}
	}
	return out
}

func acceptNewPlayer(t *testing.T, a *Access, name string) (token, pid string) {
	t.Helper()
	code, err := a.InviteCode("guest", "")
	if err != nil {
		t.Fatal(err)
	}
	tok, err := a.Accept(code, name)
	if err != nil {
		t.Fatal(err)
	}
	return tok, tokSHA(tok)[:12]
}

// TestCookieValue: a hand-rolled parser that must survive cookies net/http chokes on —
// Google's g_state={"i_l":0} once dropped every session for good.
func TestCookieValue(t *testing.T) {
	cases := []struct {
		name, header, want string
	}{
		{"plain", "ga_session=abc", "abc"},
		{"first of several", "ga_session=abc; theme=dark", "abc"},
		{"after others", "theme=dark; ga_session=abc", "abc"},
		{"hostile g_state first (the regression)", `g_state={"i_l":0}; ga_session=tok`, "tok"},
		{"hostile g_state plus junk", `g_state={"i_l":0}; junk; ga_session=tok`, "tok"},
		{"quoted value is unquoted", `ga_session="quoted"`, "quoted"},
		{"value may contain '='", "ga_session=a=b", "a=b"},
		{"spaces around the value", "ga_session=  sp  ", "sp"},
		{"empty value", "ga_session=", ""},
		{"name missing", "other=x", ""},
		{"empty header", "", ""},
		// faithful to the Python twin (access.py cookie()): a space before '=' misses;
		// browsers never emit one, so this is intentional, not a bug.
		{"space before '='", "ga_session = sp", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := CookieValue(tc.header, CookieName); got != tc.want {
				t.Fatalf("CookieValue(%q) = %q, want %q", tc.header, got, tc.want)
			}
		})
	}
}

// TestLookupMapsTokenToSHAKey: the store is keyed by sha256(token); Lookup finds the
// record under exactly that key, and the record's PID field wins over the key hash.
func TestLookupMapsTokenToSHAKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	writeStore(t, path, storeFile{Users: map[string]User{
		tokSHA("tok-1"): {Name: "Ann", Role: "guest"},
		tokSHA("tok-2"): {Name: "Ben", Role: "owner", PID: "pid-ben-0001", Google: "sub-ben"},
	}})
	a := New(path)
	s := a.Lookup("ga_session=tok-1")
	if s == nil {
		t.Fatal("known token not found")
	}
	if s.ID != tokSHA("tok-1")[:12] || s.Name != "Ann" || s.Role != "guest" || s.Google || s.Token != "tok-1" {
		t.Fatalf("session wrong: %+v", s)
	}
	s = a.Lookup("ga_session=tok-2")
	if s == nil || s.ID != "pid-ben-0001" || s.Name != "Ben" || s.Role != "owner" || !s.Google {
		t.Fatalf("PID field must win over the key hash: %+v", s)
	}
	if a.Lookup("ga_session=unknown-token") != nil {
		t.Fatal("unknown token must give nil")
	}
	if a.Lookup("other=1") != nil || a.Lookup("ga_session=") != nil {
		t.Fatal("no ga_session cookie must give nil")
	}
}

// TestSaveUsesTightPerms: the store holds live tokens, so 0600 on the file is part of the contract.
func TestSaveUsesTightPerms(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "ga-access.json") // parent dir must be created too
	a := New(path)
	if _, err := a.InviteCode("guest", ""); err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("store file perms = %v, want 0600", fi.Mode().Perm())
	}
}

// TestSaveLoadRoundTrip: a second Access on the same path (a restart) sees the same people.
func TestSaveLoadRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a1 := New(path)
	tok, pid := acceptNewPlayer(t, a1, "Ada")

	a2 := New(path) // simulate the restart
	s := a2.Lookup("ga_session=" + tok)
	if s == nil || s.Name != "Ada" || s.Role != "guest" || s.ID != pid {
		t.Fatalf("reload lost the person: %+v", s)
	}
	link, err := a2.InviteCode("ignored-role", pid)
	if err != nil {
		t.Fatal(err)
	}
	if name, ok := a2.InviteInfo(link); !ok || name != "Ada" {
		t.Fatalf("reload lost the invite/person: %q %v", name, ok)
	}
}

// TestInviteAcceptNewPlayer: a new-player invite is a 7-day, single-use code that asks for a name.
func TestInviteAcceptNewPlayer(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	code, err := a.InviteCode("guest", "")
	if err != nil {
		t.Fatal(err)
	}
	if name, ok := a.InviteInfo(code); !ok || name != "" {
		t.Fatalf("new-player invite must have no name yet: %q %v", name, ok)
	}
	tok, err := a.Accept(code, "  Ada   Lovelace ")
	if err != nil {
		t.Fatal(err)
	}
	f := readStore(t, path)
	u, hit := f.Users[tokSHA(tok)]
	if !hit {
		t.Fatal("accepted session not stored under sha256(token)")
	}
	if u.Name != "Ada Lovelace" || u.Role != "guest" || u.PID != tokSHA(tok)[:12] || u.Created == "" {
		t.Fatalf("new player record wrong: %+v", u)
	}
	if len(f.Invites) != 0 {
		t.Fatalf("invite not consumed: %v", f.Invites)
	}
	if _, err := a.Accept(code, "Again"); err == nil {
		t.Fatal("second accept of a single-use invite must fail")
	}
}

// TestAcceptNameRules: blank names are refused, long names are clamped to 30 chars.
func TestAcceptNameRules(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	code, _ := a.InviteCode("guest", "")
	if _, err := a.Accept(code, "   "); err == nil {
		t.Fatal("blank name must be refused for a new-player invite")
	}
	long := strings.Repeat("x", 40)
	code2, _ := a.InviteCode("guest", "")
	tok, err := a.Accept(code2, long)
	if err != nil {
		t.Fatal(err)
	}
	f := readStore(t, path)
	if got := f.Users[tokSHA(tok)].Name; got != strings.Repeat("x", 30) {
		t.Fatalf("name not clamped to 30: %d chars", len(got))
	}
}

// TestDeviceLinkInvite: with a pid the code is a 10-minute link that copies the person's
// identity (name/role/google/email) and ignores the name argument.
func TestDeviceLinkInvite(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	_, pid := acceptNewPlayer(t, a, "Cara")
	claims := map[string]any{"sub": "sub-cara", "email": "cara@x.com"}
	if res, err := a.GoogleLogin(claims, "", pid); err != nil || res != "linked" {
		t.Fatalf("link setup failed: %q %v", res, err)
	}

	link, err := a.InviteCode("role-arg-ignored", pid)
	if err != nil {
		t.Fatal(err)
	}
	if name, ok := a.InviteInfo(link); !ok || name != "Cara" {
		t.Fatalf("InviteInfo for a device link = %q %v, want the person's name", name, ok)
	}
	// the stored invite is a 10-minute device link carrying the person's role, not the arg
	inv, hit := readStore(t, path).Invites[tokSHA(link)]
	now := time.Now().Unix()
	if !hit || inv.PID != pid || inv.Role != "guest" {
		t.Fatalf("device invite record wrong: %+v (hit=%v)", inv, hit)
	}
	if inv.Expires < float64(now+570) || inv.Expires > float64(now+630) {
		t.Fatalf("device link expiry %v, want ~now+600 (10 min)", inv.Expires)
	}
	tok2, err := a.Accept(link, "") // device link: no name asked
	if err != nil {
		t.Fatal(err)
	}
	f := readStore(t, path)
	u, hit := f.Users[tokSHA(tok2)]
	if !hit {
		t.Fatal("linked device not stored under sha256(new token)")
	}
	if u.PID != pid || u.Name != "Cara" || u.Role != "guest" || u.Google != "sub-cara" || u.Email != "cara@x.com" {
		t.Fatalf("device link did not copy the person's identity: %+v", u)
	}
	if _, err := a.Accept(link, "Again"); err == nil {
		t.Fatal("device link must be single-use too")
	}
	if _, err := a.InviteCode("guest", "no-such-pid"); err == nil {
		t.Fatal("device link for an unknown pid must fail")
	}
}

// TestExpiredInviteRejected: expiry is checked on both InviteInfo and Accept.
func TestExpiredInviteRejected(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	writeStore(t, path, storeFile{Invites: map[string]Invite{
		tokSHA("dead-code"): {Role: "guest", Expires: float64(time.Now().Unix() - 10)},
	}})
	a := New(path)
	if _, ok := a.InviteInfo("dead-code"); ok {
		t.Fatal("expired invite must not be usable")
	}
	if _, err := a.Accept("dead-code", "X"); err == nil {
		t.Fatal("expired invite must not accept")
	}
}

// TestOwnerInviteBlocked: while GA_OWNER_EMAIL is set an "owner" invite can't be accepted —
// ownership only comes from signing in with that Google account.
func TestOwnerInviteBlocked(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	code, _ := a.InviteCode("owner", "")
	t.Setenv("GA_OWNER_EMAIL", "owner@x.com")
	if _, err := a.Accept(code, "O"); err == nil {
		t.Fatal("owner invite must be refused while GA_OWNER_EMAIL is set")
	}
	t.Setenv("GA_OWNER_EMAIL", "")
	code2, _ := a.InviteCode("owner", "")
	tok, err := a.Accept(code2, "Stray Owner")
	if err != nil {
		t.Fatal(err)
	}
	if got := readStore(t, path).Users[tokSHA(tok)].Role; got != "owner" {
		t.Fatalf("stored role = %q, want owner (no owner email gate)", got)
	}
}

// TestRoleFromOwnerEmail: with GA_OWNER_EMAIL set, owner = that email AND a Google link;
// without it, the stored role wins.
func TestRoleFromOwnerEmail(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	writeStore(t, path, storeFile{Users: map[string]User{
		tokSHA("t-owner"):  {Name: "Real Owner", Email: "owner@x.com", Google: "sub-1"},
		tokSHA("t-noauth"): {Name: "Email Only", Email: "owner@x.com"},
		tokSHA("t-other"):  {Name: "Other Google", Email: "other@x.com", Google: "sub-2"},
		tokSHA("t-stored"): {Name: "Stray Owner", Role: "owner"},
	}})
	a := New(path)

	t.Setenv("GA_OWNER_EMAIL", " Owner@X.COM ") // OwnerEmail() lowercases and trims
	want := map[string]string{"t-owner": "owner", "t-noauth": "guest", "t-other": "guest", "t-stored": "guest"}
	for tok, role := range want {
		s := a.Lookup("ga_session=" + tok)
		if s == nil || s.Role != role {
			t.Fatalf("Lookup(%s) = %+v, want role %q", tok, s, role)
		}
	}
	if got := a.OwnerEmail(); got != "owner@x.com" {
		t.Fatalf("OwnerEmail() = %q, want trimmed+lowercased", got)
	}

	t.Setenv("GA_OWNER_EMAIL", "")
	s := a.Lookup("ga_session=t-stored")
	if s == nil || s.Role != "owner" {
		t.Fatalf("without GA_OWNER_EMAIL the stored role must win: %+v", s)
	}
}

// TestGoogleLoginLinkByPID: linking stamps google+email on EVERY entry of that pid and
// leaves other people alone.
func TestGoogleLoginLinkByPID(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	_, pidCara := acceptNewPlayer(t, a, "Cara")
	_, pidDana := acceptNewPlayer(t, a, "Dana")

	claims := map[string]any{"sub": "sub-cara", "email": " Cara@X.com "}
	res, err := a.GoogleLogin(claims, "", pidCara)
	if err != nil || res != "linked" {
		t.Fatalf("GoogleLogin(link) = %q %v, want linked", res, err)
	}
	f := readStore(t, path)
	for k, u := range userEntries(f, pidCara) {
		if u.Google != "sub-cara" || u.Email != "cara@x.com" { // email lowercased+trimmed
			t.Fatalf("entry %s not linked: %+v", k, u)
		}
	}
	if len(userEntries(f, pidCara)) == 0 {
		t.Fatal("no entries found for pid")
	}
	for k, u := range f.Users {
		if pidOfKey(k, u) == pidDana && (u.Google != "" || u.Email != "") {
			t.Fatalf("Dana's entry was touched: %s %+v", k, u)
		}
	}
}

// TestGoogleLoginConflict: a Google account already owned by another pid can't link to it.
func TestGoogleLoginConflict(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	_, pidAda := acceptNewPlayer(t, a, "Ada")
	_, pidBen := acceptNewPlayer(t, a, "Ben")
	if res, err := a.GoogleLogin(map[string]any{"sub": "sub-ada"}, "", pidAda); err != nil || res != "linked" {
		t.Fatalf("setup link failed: %q %v", res, err)
	}
	if _, err := a.GoogleLogin(map[string]any{"sub": "sub-ada"}, "", pidBen); err == nil {
		t.Fatal("linking an account that belongs to someone else must fail")
	}
	f := readStore(t, path)
	for k, u := range userEntries(f, pidBen) {
		if u.Google != "" {
			t.Fatalf("Ben's entry gained a google link: %s %+v", k, u)
		}
	}
}

// TestGoogleLoginReusesPerson: signing in again (no pid) opens a new device for the same
// person, reusing name/role/pid instead of creating a duplicate.
func TestGoogleLoginReusesPerson(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	_, pid := acceptNewPlayer(t, a, "Cara")
	if res, err := a.GoogleLogin(map[string]any{"sub": "sub-cara", "email": "cara@x.com"}, "", pid); err != nil || res != "linked" {
		t.Fatalf("setup link failed: %q %v", res, err)
	}
	tok2, err := a.GoogleLogin(map[string]any{"sub": "sub-cara", "email": "cara@x.com"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	f := readStore(t, path)
	u, hit := f.Users[tokSHA(tok2)]
	if !hit {
		t.Fatal("new session not stored")
	}
	if u.PID != pid || u.Name != "Cara" || u.Role != "guest" || u.Google != "sub-cara" || u.Email != "cara@x.com" {
		t.Fatalf("new device did not reuse the person: %+v", u)
	}
	s := a.Lookup("ga_session=" + tok2)
	if s == nil || s.ID != pid || !s.Google {
		t.Fatalf("Lookup after re-login wrong: %+v", s)
	}
}

// TestGoogleLoginOwnerPath: the owner's own Google needs no invite; name falls back to
// "Owner" when Google gives no given_name.
func TestGoogleLoginOwnerPath(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	t.Setenv("GA_OWNER_EMAIL", "owner@x.com")

	tok, err := a.GoogleLogin(map[string]any{"sub": "sub-owner", "email": "OWNER@x.com", "given_name": "Haruka"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	f := readStore(t, path)
	u := f.Users[tokSHA(tok)]
	if u.Role != "owner" || u.Name != "Haruka" || u.PID != tokSHA(tok)[:12] || u.Google != "sub-owner" || u.Email != "owner@x.com" {
		t.Fatalf("owner record wrong: %+v", u)
	}

	tok2, err := a.GoogleLogin(map[string]any{"sub": "sub-owner2", "email": "owner@x.com"}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if got := readStore(t, path).Users[tokSHA(tok2)].Name; got != "Owner" {
		t.Fatalf("fallback name = %q, want Owner", got)
	}
}

// TestGoogleLoginInviteGate: without GA_OWNER_EMAIL, a Google sign-in with no existing
// account is gated on an invite code. Invites are stored under hashToken(code) — the port
// must look the code up hashed, like access.py:174 (a raw lookup made every valid code fail).
func TestGoogleLoginInviteGate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	claims := map[string]any{"sub": "sub-z", "email": "z@x.com", "given_name": "Zed"}

	if _, err := a.GoogleLogin(claims, "", ""); err == nil {
		t.Fatal("google sign-in with no code and no invite must be refused")
	}
	code, _ := a.InviteCode("guest", "")
	tok, err := a.GoogleLogin(claims, code, "")
	if err != nil {
		t.Fatalf("a valid invite code must open the gate: %v", err)
	}
	if readStore(t, path).Users[tokSHA(tok)].Name != "Zed" {
		t.Fatalf("invite-gated google login must create the player from the claims")
	}
	if _, err := a.GoogleLogin(map[string]any{"sub": "sub-w", "email": "w@x.com", "given_name": "W"}, code, ""); err == nil {
		t.Fatal("the invite code is single-use")
	}
}

// TestLogoutTombstone: the LAST Google-linked device leaves an out:true tombstone under a
// random key, so person() still finds the player (device links keep working).
func TestLogoutTombstone(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	tok1, pid := acceptNewPlayer(t, a, "Eve")
	if res, err := a.GoogleLogin(map[string]any{"sub": "sub-eve"}, "", pid); err != nil || res != "linked" {
		t.Fatalf("setup link failed: %q %v", res, err)
	}
	if ok := a.Logout(tok1); !ok {
		t.Fatal("logout must report success")
	}
	f := readStore(t, path)
	if _, hit := f.Users[tokSHA(tok1)]; hit {
		t.Fatal("logged-out device key must be gone")
	}
	entries := userEntries(f, pid)
	if len(entries) != 1 {
		t.Fatalf("want exactly one tombstone for the pid, got %d", len(entries))
	}
	for k, u := range entries {
		if k == tokSHA(tok1) || !u.Out || u.Name != "Eve" || u.Google != "sub-eve" || u.PID != pid {
			t.Fatalf("tombstone wrong: key=%s %+v", k, u)
		}
	}
	// person() still finds her: a device link invite can be minted and names her.
	link, err := a.InviteCode("guest", pid)
	if err != nil {
		t.Fatalf("tombstone lost the person: %v", err)
	}
	if name, ok := a.InviteInfo(link); !ok || name != "Eve" {
		t.Fatalf("person under tombstone = %q %v, want Eve", name, ok)
	}
	if a.Logout(tok1) {
		t.Fatal("second logout of a gone token must fail")
	}
}

// TestLogoutLastOfTwoNoTombstone: with another device still active there is no tombstone —
// the other device keeps working.
func TestLogoutLastOfTwoNoTombstone(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	tok1, pid := acceptNewPlayer(t, a, "Fay")
	if res, err := a.GoogleLogin(map[string]any{"sub": "sub-fay"}, "", pid); err != nil || res != "linked" {
		t.Fatalf("setup link failed: %q %v", res, err)
	}
	link, _ := a.InviteCode("guest", pid)
	tok2, err := a.Accept(link, "")
	if err != nil {
		t.Fatal(err)
	}
	if ok := a.Logout(tok1); !ok {
		t.Fatal("logout must report success")
	}
	f := readStore(t, path)
	if _, hit := f.Users[tokSHA(tok1)]; hit {
		t.Fatal("logged-out key must be gone")
	}
	if len(userEntries(f, pid)) != 1 {
		t.Fatalf("want only the surviving device, got %+v", userEntries(f, pid))
	}
	if a.Lookup("ga_session="+tok2) == nil {
		t.Fatal("the other device must keep working")
	}
	for _, u := range f.Users {
		if u.Out {
			t.Fatalf("no tombstone expected while another device is live: %+v", u)
		}
	}
}

// TestLogoutNonGoogleLeavesNothing: without a Google link the record is deleted outright.
func TestLogoutNonGoogleLeavesNothing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	tok, pid := acceptNewPlayer(t, a, "Gus")
	if ok := a.Logout(tok); !ok {
		t.Fatal("logout must report success")
	}
	if f := readStore(t, path); len(f.Users) != 0 {
		t.Fatalf("non-google logout must leave nothing, got %+v", f.Users)
	}
	if _, err := a.InviteCode("guest", pid); err == nil {
		t.Fatal("the person is gone; a device link must fail")
	}
}

// TestLogoutUnknownOrEmpty: unknown/empty tokens are a clean no-op.
func TestLogoutUnknownOrEmpty(t *testing.T) {
	a := New(filepath.Join(t.TempDir(), "ga-access.json"))
	if a.Logout("no-such-token") || a.Logout("") {
		t.Fatal("logout of an unknown/empty token must be false")
	}
}

// TestRevokeGuestRemovesAllDevices: revoking a guest pid wipes every device at once.
func TestRevokeGuestRemovesAllDevices(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	tok1, pid := acceptNewPlayer(t, a, "Gus")
	link, _ := a.InviteCode("guest", pid)
	tok2, err := a.Accept(link, "")
	if err != nil {
		t.Fatal(err)
	}
	if n := a.Revoke(pid); n != 2 {
		t.Fatalf("Revoke removed %d devices, want 2", n)
	}
	if f := readStore(t, path); len(userEntries(f, pid)) != 0 {
		t.Fatalf("guest devices survived revocation: %+v", f.Users)
	}
	for _, tok := range []string{tok1, tok2} {
		if a.Lookup("ga_session="+tok) != nil {
			t.Fatal("revoked session must not resolve")
		}
	}
	if n := a.Revoke("no-such-pid"); n != 0 {
		t.Fatalf("unknown pid removed %d, want 0", n)
	}
}

// TestRevokeSparesOwners: stored-role owners are safe with GA_OWNER_EMAIL unset; with it
// set, only the real owner (email+google) is safe — a stray "owner" role goes with the rest.
func TestRevokeSparesOwners(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	a := New(path)
	writeStore(t, path, storeFile{Users: map[string]User{
		tokSHA("t-owner"): {Name: "Owner", Role: "owner", PID: "pid-owner-0001"},
	}})
	if n := a.Revoke("pid-owner-0001"); n != 0 {
		t.Fatalf("owner revoked (%d), must be spared", n)
	}
	if f := readStore(t, path); len(f.Users) != 1 {
		t.Fatalf("owner entry deleted: %+v", f.Users)
	}

	// with GA_OWNER_EMAIL set, owner status comes from email+google, not the stored role
	t.Setenv("GA_OWNER_EMAIL", "owner@x.com")
	writeStore(t, path, storeFile{Users: map[string]User{
		tokSHA("t-real"):  {Name: "Real", Role: "guest", PID: "pid-real-00001", Email: "owner@x.com", Google: "sub-real"},
		tokSHA("t-stray"): {Name: "Stray", Role: "owner", PID: "pid-stray-0001"},
		tokSHA("t-plain"): {Name: "Plain", Role: "guest", PID: "pid-plain-0001"},
	}})
	if n := a.Revoke("pid-real-00001"); n != 0 {
		t.Fatalf("real owner revoked (%d), must be spared", n)
	}
	if n := a.Revoke("pid-stray-0001"); n != 1 {
		t.Fatalf("stray owner-role guest: removed %d, want 1", n)
	}
	if n := a.Revoke("pid-plain-0001"); n != 1 {
		t.Fatalf("plain guest: removed %d, want 1", n)
	}
	if f := readStore(t, path); len(f.Users) != 1 {
		t.Fatalf("only the real owner must remain: %+v", f.Users)
	}
}

// TestPersonPrefersLatestRecord: person() sorts by the Created string and the most recent
// record wins, so an older session can't mask updated name/role/google.
func TestPersonPrefersLatestRecord(t *testing.T) {
	pid := "pid-late-00001"
	path := filepath.Join(t.TempDir(), "ga-access.json")
	writeStore(t, path, storeFile{Users: map[string]User{
		tokSHA("old-tok"): {Name: "Old Name", Role: "guest", PID: pid, Created: "2025-01-01 10:00"},
		tokSHA("new-tok"): {Name: "New Name", Role: "guest", PID: pid, Created: "2026-01-01 10:00"},
	}})
	a := New(path)
	link, err := a.InviteCode("guest", pid) // built from the latest record for the pid
	if err != nil {
		t.Fatal(err)
	}
	if name, ok := a.InviteInfo(link); !ok || name != "New Name" {
		t.Fatalf("latest record must win, got %q %v", name, ok)
	}
}

// TestListingGroupsDevicesAndPending: one row per person, device count excludes
// out:true entries, and only unexpired invites count as pending.
func TestListingGroupsDevicesAndPending(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	now := time.Now().Unix()
	writeStore(t, path, storeFile{
		Invites: map[string]Invite{
			tokSHA("live"):    {Role: "guest", Expires: float64(now + 600)},
			tokSHA("expired"): {Role: "guest", Expires: float64(now - 10)},
		},
		Users: map[string]User{
			tokSHA("a1"): {Name: "Ann", Role: "guest", PID: "aaa000000001", Email: "a@x.com", Created: "2025-01-01 10:00"},
			tokSHA("a2"): {Name: "Ann", Role: "guest", PID: "aaa000000001", Email: "a@x.com", Created: "2025-01-01 10:00", Out: true},
			tokSHA("b1"): {Name: "Bob", Role: "guest", PID: "bbb000000002", Created: "2025-01-02 10:00"},
		},
	})
	a := New(path)
	people, pending := a.Listing()
	if pending != 1 {
		t.Fatalf("pending invites = %d, want 1 (the expired one must not count)", pending)
	}
	if len(people) != 2 {
		t.Fatalf("people grouped = %d, want 2 (one row per pid)", len(people))
	}
	if people[0].ID != "aaa000000001" || people[1].ID != "bbb000000002" {
		t.Fatalf("people not sorted by id: %+v", people)
	}
	ann := people[0]
	if ann.Devices != 1 {
		t.Fatalf("Ann devices = %d, want 1 (out:true excluded)", ann.Devices)
	}
	if ann.Name != "Ann" || ann.Role != "guest" || ann.Email != "a@x.com" || ann.Created != "2025-01-01 10:00" {
		t.Fatalf("Ann row wrong: %+v", ann)
	}
	if people[1].Devices != 1 {
		t.Fatalf("Bob devices = %d, want 1", people[1].Devices)
	}
}

// TestCorruptStoreLoadsEmpty: a broken store file behaves like an empty one, no crash.
func TestCorruptStoreLoadsEmpty(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-access.json")
	if err := os.WriteFile(path, []byte("not json{"), 0o600); err != nil {
		t.Fatal(err)
	}
	a := New(path)
	if a.Lookup("ga_session=whatever") != nil {
		t.Fatal("corrupt store must look empty")
	}
	if _, err := a.InviteCode("guest", ""); err != nil {
		t.Fatalf("a fresh invite must still work: %v", err)
	}
	if f := readStore(t, path); len(f.Invites) != 1 || len(f.Users) != 0 {
		t.Fatalf("store not rebuilt: %+v", f)
	}
}
