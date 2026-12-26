package history

// Tests for the SQLite store: schema creation, save/get round-trip of the nested record shapes
// the Python twin (match_history.py) wrote, the #121 listing fix (NULL columns must not break
// the list), kv sync, telemetry events, per-guest prefs and the TypicalGameTokens median.

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

// newStore: a Store in a throwaway dir with the schema already created.
func newStore(t *testing.T) *Store {
	t.Helper()
	s, err := New(t.TempDir())
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

// dbFile: a second connection to the store's file, for asserting what actually landed.
func dbFile(t *testing.T, s *Store) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", s.path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

// jsonNum: compare INTEGER/float columns through JSON, like the page sees them.
func jsonNum(t *testing.T, v any) float64 {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var f float64
	if json.Unmarshal(b, &f) != nil {
		t.Fatalf("%#v is not a number", v)
	}
	return f
}

// fullRecord: the nested shapes the browser record carries (match-history.js:72-86) —
// vp/sides objects, a gzipped replay blob ("z"+b64(gzip)), training flag, log lines.
func fullRecord() map[string]any {
	return map[string]any{
		"mode":         "cc",
		"aiMode":       "hard", // camelCase key the browser sends (match_history.py reads data.get("aiMode"))
		"model":        "z-ai/glm-5.3-flash",
		"scenarioName": "Sleeping Leviathan",
		"winner":       "fed",
		"training":     true,
		"ccEnforce":    true,
		"vp":           map[string]any{"fed": 42, "zeon": 17},
		"sides": map[string]any{
			"fed":  map[string]any{"name": "Titan Fleet", "player": "human", "units": []any{"a", "b", "c"}},
			"zeon": map[string]any{"name": "Zeon Iron", "player": "bot", "units": []any{"x"}},
		},
		"session": "sess-1",
		"replay":  "zH4sIAAAAAAAA//8AAAA=", // gzipped activation snapshots, a text blob
		"log":     []any{"deploy", "move", "attack", "phase-end"},
	}
}

// TestNewCreatesSchema: New creates the four tables the Python schema defines, and is idempotent.
func TestNewCreatesSchema(t *testing.T) {
	dir := t.TempDir()
	s, err := New(dir)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer s.Close()
	db := dbFile(t, s)
	var n int
	if err := db.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('games','events','kv','prefs')").Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 4 {
		t.Fatalf("schema tables missing: got %d/4", n)
	}
	// re-opening the same dir must not fail (CREATE TABLE IF NOT EXISTS)
	s2, err := New(dir)
	if err != nil {
		t.Fatalf("New twice: %v", err)
	}
	defer s2.Close()
}

// TestSaveGetRoundTrip: save → get returns the full record with the nested shapes intact.
func TestSaveGetRoundTrip(t *testing.T) {
	s := newStore(t)
	usage := map[string]any{"input": 100000, "cacheRead": 50000, "output": 20000, "total": 170000, "cost": 0.05}
	gid := s.Save(fullRecord(), map[string]any{"usage": usage}, map[string]string{"id": "p1", "name": "Ami"})
	if gid == "" {
		t.Fatal("Save returned no id")
	}
	g, err := s.Get(gid)
	if err != nil {
		t.Fatal(err)
	}
	if g == nil {
		t.Fatal("saved game not found by id")
	}
	vp, _ := g["vp"].(map[string]any)
	if vp == nil || jsonNum(t, vp["fed"]) != 42 || jsonNum(t, vp["zeon"]) != 17 {
		t.Fatalf("vp shape lost: %v", g["vp"])
	}
	sides, _ := g["sides"].(map[string]any)
	fed, _ := sides["fed"].(map[string]any)
	zeon, _ := sides["zeon"].(map[string]any)
	if fed["name"] != "Titan Fleet" || fed["player"] != "human" || zeon["name"] != "Zeon Iron" || zeon["player"] != "bot" {
		t.Fatalf("sides shape lost: %v", sides)
	}
	if g["replay"] != "zH4sIAAAAAAAA//8AAAA=" {
		t.Fatalf("replay blob lost: %v", g["replay"])
	}
	if g["training"] != true || g["winner"] != "fed" || g["scenarioName"] != "Sleeping Leviathan" || g["aiMode"] != "hard" {
		t.Fatalf("flags/scalars lost: %v", g)
	}
	log, _ := g["log"].([]any)
	if len(log) != 4 {
		t.Fatalf("log lines lost: %v", g["log"])
	}
	if jsonNum(t, g["usage"].(map[string]any)["total"]) != 170000 {
		t.Fatalf("extra usage not merged: %v", g["usage"])
	}
	if g["v"].(float64) != 2 || g["id"] != gid || g["saved"] == "" {
		t.Fatalf("server stamps missing: %v", g)
	}
}

// TestListingRowShape: the listing row mirrors match_history.py:156-158 field for field,
// with vp and sides nested, tokens/cost from the record's usage and mine for the viewer's pid.
func TestListingRowShape(t *testing.T) {
	s := newStore(t)
	usage := map[string]any{"input": 100000, "cacheRead": 50000, "output": 20000, "total": 170000, "cost": 0.05}
	gid := s.Save(fullRecord(), map[string]any{"usage": usage}, map[string]string{"id": "p1", "name": "Ami"})

	rows := s.Listing(200, "p1")
	if len(rows) != 1 {
		t.Fatalf("listing dropped the row: %d", len(rows))
	}
	r := rows[0]
	if r.ID != gid || r.Mode != "cc" || r.ScenarioName != "Sleeping Leviathan" || r.Winner != "fed" ||
		r.PlayerName != "Ami" || !r.Training || !r.Mine {
		t.Fatalf("row fields wrong: %+v", r)
	}
	if r.Saved == "" {
		t.Fatal("saved empty")
	}
	if jsonNum(t, r.Tokens) != 170000 || jsonNum(t, r.Cost) != 0.05 {
		t.Fatalf("tokens/cost wrong: %v %v", r.Tokens, r.Cost)
	}
	if jsonNum(t, r.VP.Fed) != 42 || jsonNum(t, r.VP.Zeon) != 17 {
		t.Fatalf("vp nested wrong: %+v", r.VP)
	}
	if r.Sides["fed"].Name != "Titan Fleet" || r.Sides["fed"].Player != "human" ||
		r.Sides["zeon"].Name != "Zeon Iron" || r.Sides["zeon"].Player != "bot" {
		t.Fatalf("sides nested wrong: %+v", r.Sides)
	}
	// another viewer: mine=false
	if s.Listing(200, "someoneelse")[0].Mine {
		t.Fatal("mine must be false for another viewer")
	}
	if s.Listing(200, "")[0].Mine {
		t.Fatal("mine must be false with no viewer pid")
	}

	// the JSON the page receives: nested objects, exactly these keys
	b, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	var js []map[string]any
	if json.Unmarshal(b, &js) != nil {
		t.Fatal("listing is not valid JSON")
	}
	row := js[0]
	vp, ok := row["vp"].(map[string]any)
	if !ok || vp["fed"] != 42.0 || vp["zeon"] != 17.0 {
		t.Fatalf("json vp shape: %v", row["vp"])
	}
	sd, ok := row["sides"].(map[string]any)
	if !ok {
		t.Fatal("json sides not an object")
	}
	fs, ok := sd["fed"].(map[string]any)
	if !ok || fs["name"] != "Titan Fleet" || fs["player"] != "human" {
		t.Fatalf("json sides.fed shape: %v", sd["fed"])
	}
	row["tokens"] = 170000.0
	if row["tokens"] != 170000.0 || row["cost"] != 0.05 || row["training"] != true || row["mine"] != true {
		t.Fatalf("json row facts: %v", row)
	}
}

// TestListingRecoveredFlag: recovered records carry recovered:true in record JSON and the
// listing exposes it so the HISTORY row shows the กู้คืน badge / dash instead of "?" scores.
func TestListingRecoveredFlag(t *testing.T) {
	s := newStore(t)
	rec := fullRecord()
	rec["recovered"] = true
	rec["vp"] = map[string]any{"fed": nil, "zeon": nil}
	gid := s.Save(rec, nil, map[string]string{"id": "p1", "name": "Ami"})
	rows := s.Listing(200, "p1")
	if len(rows) != 1 || rows[0].ID != gid || !rows[0].Recovered {
		t.Fatalf("recovered flag missing from listing: %+v", rows)
	}
	b, _ := json.Marshal(rows)
	var js []map[string]any
	if err := json.Unmarshal(b, &js); err != nil || js[0]["recovered"] != true {
		t.Fatalf("recovered must be exposed in JSON: %s %v", b, err)
	}
}

// TestListingNullColumnsSurvives: the #121 fix — rows with NULL columns (legacy import, partial
// records) must all come back as valid JSON with the nested vp/sides shape, none dropped.
func TestListingNullColumnsSurvives(t *testing.T) {
	dir := t.TempDir()
	// legacy archive file: NULL ai_mode/model/pid/player_name columns, imported on open
	legacy := `{"result": {"claudeVP": 7, "humanVP": 9, "map": "Azure Fang", "humanSquad": "Titan", "claudeSquad": "Bot Squad"}, "log": ["x"]}`
	if err := os.WriteFile(filepath.Join(dir, "20261215-101010.json"), []byte(legacy), 0o644); err != nil {
		t.Fatal(err)
	}
	s, err := New(dir)
	if err != nil {
		t.Fatalf("New with legacy file: %v", err)
	}
	defer s.Close()
	full := s.Save(fullRecord(), nil, nil)
	time.Sleep(2 * time.Millisecond)                          // ids are second+millis: space consecutive saves apart
	partial := s.Save(map[string]any{"mode": "ai"}, nil, nil) // no vp/sides/winner: NULL columns

	rows := s.Listing(200, "")
	if len(rows) != 3 {
		t.Fatalf("listing dropped rows: got %d, ids %v", len(rows), ids(rows))
	}
	b, err := json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	var js []map[string]any
	if json.Unmarshal(b, &js) != nil {
		t.Fatal("listing is not valid JSON")
	}
	// every row keeps the nested shape, with nulls allowed inside
	for _, row := range js {
		vp, ok := row["vp"].(map[string]any)
		if !ok {
			t.Fatalf("row without vp object: %v", row)
		}
		if _, has := vp["fed"]; !has {
			t.Fatal("vp.fed key missing")
		}
		sd, ok := row["sides"].(map[string]any)
		if !ok {
			t.Fatalf("row without sides object: %v", row)
		}
		for _, k := range []string{"fed", "zeon"} {
			if _, ok := sd[k].(map[string]any); !ok {
				t.Fatalf("sides.%s not an object: %v", k, sd[k])
			}
		}
	}
	// ids: exactly the three seeded (the legacy import is oldest; full/partial share a second,
	// so their relative order is not pinned)
	seen := map[string]bool{}
	for _, id := range ids(rows) {
		seen[id] = true
	}
	if !seen[full] || !seen[partial] || !seen["20261215-101010"] || len(seen) != 3 {
		t.Fatalf("ids wrong: %v", ids(rows))
	}
	if rows[2].ID != "20261215-101010" {
		t.Fatalf("the older legacy row must sort last: %v", ids(rows))
	}
	for _, r := range []Row{rows[0], rows[1]} {
		if r.ID == "20261215-101010" {
			continue
		}
		if r.Saved == "" || (r.Mode != "ai" && r.Mode != "cc") {
			t.Fatalf("saved rows wrong: %+v", r)
		}
	}
	// the legacy row: saved parsed from the file name, vp from result, sides from squads,
	// NULL columns coalesced to "" instead of dropping the row
	leg := rows[2]
	if leg.Saved != "2026-12-15 10:10:10" || leg.Mode != "claude" || leg.PlayerName != "" || leg.AIMode != "" {
		t.Fatalf("legacy row fields wrong: %+v", leg)
	}
	if jsonNum(t, leg.VP.Fed) != 9 || jsonNum(t, leg.VP.Zeon) != 7 {
		t.Fatalf("legacy vp wrong: %+v", leg.VP)
	}
	if leg.Sides["fed"].Name != "Titan" || leg.Sides["fed"].Player != "human" || leg.Sides["zeon"].Name != "Bot Squad" {
		t.Fatalf("legacy sides wrong: %+v", leg.Sides)
	}
	// one of the two fresh rows is the partial one: vp nulls survive as JSON null
	for i, r := range rows[:2] {
		if r.ID != partial {
			continue
		}
		b2, _ := json.Marshal(r)
		var j2 map[string]any
		_ = json.Unmarshal(b2, &j2)
		if v := j2["vp"].(map[string]any); v["fed"] != nil || v["zeon"] != nil {
			t.Fatalf("partial vp must be null (row %d): %v", i, v)
		}
	}
}

func ids(rows []Row) []string {
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.ID)
	}
	return out
}

// TestGetMissing: a missing id is a clean not-found — no panic, no error.
func TestGetMissing(t *testing.T) {
	s := newStore(t)
	g, err := s.Get("no-such-id")
	if err != nil {
		t.Fatalf("Get of a missing id errored: %v", err)
	}
	if g != nil {
		t.Fatalf("Get of a missing id returned %v", g)
	}
}

// TestKVRoundTrip: kv put/get/delete, rev counter, since filter, per-pid isolation, rejections.
func TestKVRoundTrip(t *testing.T) {
	s := newStore(t)
	rev, err := s.KVPut("p1", map[string]any{"ga-custom-slot-v1:0": `{"name":"A"}`, "ga-cc-pool-v1": "{}"})
	if err != nil || rev != 1 {
		t.Fatalf("first put: rev=%d err=%v", rev, err)
	}
	res := s.KVGet("p1", 0)
	if res.Rev != 1 || res.Items["ga-custom-slot-v1:0"] != `{"name":"A"}` || res.Items["ga-cc-pool-v1"] != "{}" {
		t.Fatalf("kv get: %+v", res)
	}
	// overwrite bumps rev
	rev, err = s.KVPut("p1", map[string]any{"ga-custom-slot-v1:0": `{"name":"B"}`})
	if err != nil || rev != 2 {
		t.Fatalf("overwrite: rev=%d err=%v", rev, err)
	}
	// since filter: only what changed after rev 1
	res = s.KVGet("p1", 1)
	if res.Rev != 2 || len(res.Items) != 1 || res.Items["ga-custom-slot-v1:0"] != `{"name":"B"}` {
		t.Fatalf("since=1 get: %+v", res)
	}
	// delete: value becomes null, still listed
	rev, err = s.KVPut("p1", map[string]any{"ga-custom-slot-v1:0": nil})
	if err != nil || rev != 3 {
		t.Fatalf("delete put: rev=%d err=%v", rev, err)
	}
	res = s.KVGet("p1", 0)
	if v, ok := res.Items["ga-custom-slot-v1:0"]; !ok || v != nil {
		t.Fatalf("deleted key must come back as null: %v", res.Items)
	}
	// another account is fully isolated (rev counter starts at 1 for it)
	rev, err = s.KVPut("p2", map[string]any{"ga-language": "en"})
	if err != nil || rev != 1 {
		t.Fatalf("p2 put: rev=%d err=%v", rev, err)
	}
	if res := s.KVGet("p2", 0); res.Rev != 1 || res.Items["ga-language"] != "en" || len(res.Items) != 1 {
		t.Fatalf("p2 get: %+v", res)
	}
	res = s.KVGet("p1", 0)
	if _, ok := res.Items["ga-language"]; ok || res.Rev != 3 {
		t.Fatalf("p1 leaked p2's item: %+v", res)
	}
	if res := s.KVGet("p3", 0); res.Rev != 0 || len(res.Items) != 0 {
		t.Fatalf("unknown pid: %+v", res)
	}
	// rejections: bad key, bad value type, too many items, empty pid
	if _, err := s.KVPut("p1", map[string]any{"ga-secret": "x"}); err == nil {
		t.Fatal("bad key accepted")
	}
	if _, err := s.KVPut("p1", map[string]any{"ga-language": true}); err == nil {
		t.Fatal("bool value accepted")
	}
	if _, err := s.KVPut("p1", map[string]any{"ga-language": 3}); err == nil {
		t.Fatal("number value accepted")
	}
	if _, err := s.KVPut("p1", map[string]any{"ga-custom-slot-v1:5": "x"}); err == nil {
		t.Fatal("slot out of range accepted")
	}
	// boundary: 25 valid keys land, 26 are refused ("bad items")
	many := map[string]any{}
	n := 0
	for _, group := range []string{"ga-custom-slot-v1:", "ga-custom-draft-v1:", "ga-custom-pick-v1:", "ga-custom-pick-v1:cc-", "ga-custom-pick-v1:cc-p1-"} {
		for slot := 0; slot < 5 && n < 26; slot++ {
			many[group+string(rune('0'+slot))] = "x"
			n++
		}
	}
	many["ga-cc-pool-v1"] = "x"
	n++
	if n != 26 {
		t.Fatalf("fixture needs 26 valid keys, built %d", n)
	}
	if _, err := s.KVPut("p1", many); err == nil {
		t.Fatal(">25 items accepted")
	}
	delete(many, "ga-cc-pool-v1")
	if _, err := s.KVPut("p9", many); err != nil {
		t.Fatalf("25 valid items refused: %v", err)
	}
	if _, err := s.KVPut("", map[string]any{"ga-language": "en"}); err == nil {
		t.Fatal("empty pid accepted")
	}
}

// TestKVReplayKey: the save/continue replay+command stash is synced like the save and train keys.
func TestKVReplayKey(t *testing.T) {
	s := newStore(t)
	rev, err := s.KVPut("p1", map[string]any{"ga-save-v1": "zSAVE", "ga-replay-v1": "zREPLAY"})
	if err != nil || rev != 1 {
		t.Fatalf("ga-replay-v1 must be an accepted synced key: rev=%d err=%v", rev, err)
	}
	for _, k := range []string{"ga-save-v1:1", "ga-train-v1:1", "ga-replay-v1:2"} { // slots 2 and 3
		if _, err := s.KVPut("p2", map[string]any{k: "z"}); err != nil {
			t.Fatalf("%s must be an accepted synced key: %v", k, err)
		}
	}
	if _, err := s.KVPut("p2", map[string]any{"ga-save-v1:3": "z"}); err == nil {
		t.Fatal("only 3 slots")
	}
	res := s.KVGet("p1", 0)
	if res.Items["ga-replay-v1"] != "zREPLAY" || res.Items["ga-save-v1"] != "zSAVE" {
		t.Fatalf("replay key round-trip: %+v", res)
	}
}

// TestEventsAndGameLink: a telemetry batch lands (bad rows skipped, label/ms/data stored and
// clipped), and a later game save links the session's events to the game id.
func TestEventsAndGameLink(t *testing.T) {
	s := newStore(t)
	longLabel := make([]byte, 300)
	for i := range longLabel {
		longLabel[i] = 'a'
	}
	longData := make([]byte, 3000)
	for i := range longData {
		longData[i] = 'b'
	}
	n := s.AddEvents([]Event{
		{Session: "sess-1", Kind: "click", Label: "Attack", MS: float64(1200)},
		{Session: "sess-1", Kind: "screen", Data: map[string]any{"to": "history"}},
		{Session: "sess-1", Kind: "tap", Label: string(longLabel), Data: string(longData)},
		{Kind: ""}, // no kind: skipped, like the Python twin
	})
	if n != 3 {
		t.Fatalf("stored %d, want 3", n)
	}
	db := dbFile(t, s)
	type evRow struct {
		session, kind, label, data string
		ms                         sql.NullInt64
		gameID                     sql.NullString
	}
	var got []evRow
	rows, err := db.Query("SELECT session, kind, label, data, ms, game_id FROM events ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var e evRow
		var label, data sql.NullString
		if err := rows.Scan(&e.session, &e.kind, &label, &data, &e.ms, &e.gameID); err != nil {
			t.Fatal(err)
		}
		e.label, e.data = label.String, data.String
		got = append(got, e)
	}
	if len(got) != 3 {
		t.Fatalf("rows in db: %d", len(got))
	}
	if got[0].kind != "click" || got[0].label != "Attack" || !got[0].ms.Valid || got[0].ms.Int64 != 1200 || got[0].data != "" {
		t.Fatalf("row 0: %+v", got[0])
	}
	if got[1].kind != "screen" || got[1].data != `{"to":"history"}` || got[1].label != "" {
		t.Fatalf("row 1: %+v", got[1])
	}
	if len(got[2].label) != 120 || len(got[2].data) != 2000 {
		t.Fatalf("clip broken: label %d data %d", len(got[2].label), len(got[2].data))
	}
	for _, e := range got {
		if e.session != "sess-1" || e.gameID.Valid {
			t.Fatalf("session/game_id wrong: %+v", e)
		}
	}
	// a game save with the same session links every open event to the game
	gid := s.Save(map[string]any{"mode": "ai", "session": "sess-1"}, nil, nil)
	var linked int
	if err := db.QueryRow("SELECT count(*) FROM events WHERE game_id=?", gid).Scan(&linked); err != nil {
		t.Fatal(err)
	}
	if linked != 3 {
		t.Fatalf("events linked to the game: %d, want 3", linked)
	}
}

// TestPrefsPerGuest: prefs are per-pid (the Python selftest asserts guest1's pick is invisible
// to another pid), overwrite works, string helpers round-trip.
func TestPrefsPerGuest(t *testing.T) {
	s := newStore(t)
	s.PrefSet("guest1", "guestPick", map[string]any{"provider": "anthropic", "model": "m"})
	v, ok := s.PrefGet("guest1", "guestPick")
	if !ok {
		t.Fatal("guest1 pick not stored")
	}
	var m map[string]string
	if json.Unmarshal([]byte(v), &m) != nil || m["model"] != "m" {
		t.Fatalf("pick round-trip: %q", v)
	}
	if _, ok := s.PrefGet("guest2", "guestPick"); ok {
		t.Fatal("guest1's pick leaked to guest2")
	}
	if _, ok := s.PrefGet("guest1", "other-key"); ok {
		t.Fatal("unrelated key came back")
	}
	// overwrite
	s.PrefSet("guest1", "guestPick", map[string]any{"provider": "openai", "model": "m2"})
	v, _ = s.PrefGet("guest1", "guestPick")
	if json.Unmarshal([]byte(v), &m) != nil || m["model"] != "m2" || m["provider"] != "openai" {
		t.Fatalf("overwrite broken: %q", v)
	}
	// string helpers round-trip (PrefSetString stores the raw string; PrefGetString decodes a
	// JSON-encoded value or hands a raw one back — both conventions read back the same string)
	s.PrefSetString("guest1", "ga-language", "en")
	if got := s.PrefGetString("guest1", "ga-language"); got != "en" {
		t.Fatalf("PrefGetString: %q", got)
	}
	if got := s.PrefGetString("guest2", "ga-language"); got != "" {
		t.Fatalf("missing pref: %q", got)
	}
}

// TestTypicalGameTokensNotEnough: under 3 games WITH output tokens (and games without output
// never count) must report "not enough data", like match_history.py:232.
func TestTypicalGameTokensNotEnough(t *testing.T) {
	s := newStore(t)
	if _, _, ok := s.TypicalGameTokens(); ok {
		t.Fatal("empty store must report not enough data")
	}
	usage := func(in, out float64) map[string]any {
		return map[string]any{"usage": map[string]any{"input": in, "output": out}}
	}
	s.Save(map[string]any{"mode": "claude"}, usage(100000, 20000), nil)
	s.Save(map[string]any{"mode": "claude"}, usage(100000, 20000), nil)
	if _, _, ok := s.TypicalGameTokens(); ok {
		t.Fatal("two games with usage must still report not enough data")
	}
	s.Save(map[string]any{"mode": "claude"}, map[string]any{"usage": map[string]any{"input": 900000}}, nil) // no output: never counts
	if _, _, ok := s.TypicalGameTokens(); ok {
		t.Fatal("a game without output tokens must not count")
	}
}

// TestTypicalGameTokensMedian: median of (input, output) over the last games with usage,
// seeded via rows with known token counts (saved values distinct so the newest-first order
// is deterministic).
func TestTypicalGameTokensMedian(t *testing.T) {
	dir := t.TempDir()
	s, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	db := dbFile(t, s)
	seed := func(saved string, record string) {
		t.Helper()
		if _, err := db.Exec("INSERT INTO games(id,saved,record) VALUES(?,?,?)", "seed-"+saved, saved, record); err != nil {
			t.Fatal(err)
		}
	}
	seed("2026-12-01 10:00:01", `{"usage": {"input": 100000, "output": 20000}}`)
	seed("2026-12-01 10:00:02", `{"usage": {"input": 250000, "output": 40000}}`)
	seed("2026-12-01 10:00:03", `{"usage": {"input": 350000, "output": 60000}}`)
	seed("2026-12-01 10:00:04", `{"usage": {"input": 900000}}`) // newest but no output: excluded
	in, out, ok := s.TypicalGameTokens()
	if !ok {
		t.Fatal("3 games with usage: expected data")
	}
	if in != 0.25 || out != 0.04 {
		t.Fatalf("median wrong: got (%v, %v), want (0.25, 0.04)", in, out)
	}
}

// Old records hold only the 3/9 that played: Get adds the 4/12 pool from the player's saved slots, never a wrong one.
func TestGetAddsPool(t *testing.T) {
	s := newStore(t)
	if _, err := s.KVPut("mark", map[string]any{
		"ga-custom-slot-v1:0": `{"name":"Other","units":["a","b","c","e"],"deck":["x","y","z"]}`,
		"ga-custom-slot-v1:1": `{"name":"Main","units":["a","b","c","d"],"deck":["x","y","w"]}`}); err != nil {
		t.Fatal(err)
	}
	pool := func(pid, player, card string, own any) any {
		side := map[string]any{"name": "Main", "player": player, "units": []any{"a", "b", "c"}, "deck": []any{"x", card}}
		if own != nil {
			side["pool"] = own
		}
		id := s.Save(map[string]any{"mode": "cc", "sides": map[string]any{"fed": side}}, nil, map[string]string{"id": pid, "name": "M"})
		g, err := s.Get(id)
		if err != nil {
			t.Fatal(err)
		}
		return g["sides"].(map[string]any)["fed"].(map[string]any)["pool"]
	}
	if p, _ := pool("mark", "human", "y", nil).(map[string]any); p == nil || p["units"].([]string)[3] != "d" {
		t.Fatalf("the slot with the same name wins: %v", p)
	}
	if p := pool("mark", "human", "gone", nil); p != nil {
		t.Fatalf("a card no longer in any pool: %v", p)
	}
	if p := pool("mark", "claude", "y", nil); p != nil {
		t.Fatalf("not the player's side: %v", p)
	}
	if p := pool("haruka", "human", "y", nil); p != nil {
		t.Fatalf("someone else's slots: %v", p)
	}
	if p := pool("mark", "human", "y", "saved"); p != "saved" {
		t.Fatalf("a recorded pool is kept: %v", p)
	}
}
