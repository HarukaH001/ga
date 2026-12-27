// Package history: match history, UX telemetry and the per-account kv sync, in the same
// SQLite file the Python server used (same schema, same JSON shapes).
package history

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

type Store struct {
	path string
	mu   sync.Mutex
	db   *sql.DB
}

const schema = `
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, saved TEXT NOT NULL, mode TEXT, ai_mode TEXT, model TEXT,
  scenario TEXT, winner TEXT, fed_name TEXT, zeon_name TEXT, fed_player TEXT, zeon_player TEXT,
  fed_vp INTEGER, zeon_vp INTEGER, record TEXT NOT NULL, pid TEXT, player_name TEXT);
CREATE INDEX IF NOT EXISTS games_saved ON games(saved);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, game_id TEXT, at INTEGER NOT NULL,
  kind TEXT NOT NULL, label TEXT, ms INTEGER, data TEXT);
CREATE INDEX IF NOT EXISTS events_session ON events(session, at);
CREATE TABLE IF NOT EXISTS kv (
  pid TEXT NOT NULL, key TEXT NOT NULL, value TEXT, rev INTEGER NOT NULL, PRIMARY KEY(pid, key));
CREATE TABLE IF NOT EXISTS prefs (
  pid TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(pid, key));
`

func New(gamesDir string) (*Store, error) {
	if err := os.MkdirAll(gamesDir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(gamesDir, "ga.sqlite3")}
	// busy_timeout: a concurrent writer (the page's own sync POST, the other pod) must make the
	// reader WAIT, not return nil — the Python sqlite3 module shipped a 5 s timeout by default and
	// the port lost it, which nil'd listings at exactly the wrong moment. WAL lets reads proceed
	// alongside writes.
	db, err := sql.Open("sqlite", s.path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, err
	}
	s.db = db
	if _, err := db.Exec(schema + roomSchema + analysisSchema + turnsSchema); err != nil {
		return nil, err
	}
	s.importLegacy()
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

// importLegacy: older JSON files in the games dir (VS CLAUDE review archive), once.
func (s *Store) importLegacy() {
	entries, err := os.ReadDir(s.path[:len(s.path)-len(filepath.Base(s.path))])
	if err != nil {
		return
	}
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".json") {
			continue
		}
		gid := strings.TrimSuffix(name, ".json")
		b, err := os.ReadFile(filepath.Join(s.path[:len(s.path)-len(filepath.Base(s.path))], name))
		if err != nil {
			continue
		}
		var data map[string]any
		if json.Unmarshal(b, &data) != nil {
			continue
		}
		res, _ := data["result"].(map[string]any)
		// legacy game files may have any name — guard the slice before formatting the saved stamp
		saved := gid
		if len(gid) >= 15 && gid[8] == '-' {
			saved = fmt.Sprintf("%s-%s-%s %s:%s:%s", gid[:4], gid[4:6], gid[6:8], gid[9:11], gid[11:13], gid[13:15])
		}
		data["legacy"] = true
		data["id"] = gid
		data["saved"] = saved
		rec, _ := json.Marshal(data)
		humanVP, claudeVP := num(res["humanVP"]), num(res["claudeVP"])
		_, _ = s.db.Exec("INSERT OR IGNORE INTO games(id,saved,mode,scenario,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,record) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
			gid, saved, "claude", res["map"], res["humanSquad"], res["claudeSquad"], "human", "claude", humanVP, claudeVP, string(rec))
	}
}

func num(v any) any {
	if f, ok := v.(float64); ok {
		return int(f)
	}
	return v
}

type Side struct {
	Faction string `json:"faction"`
	Name    string `json:"name"`
	Player  string `json:"player"`
}

type RowSide struct {
	Name   string   `json:"name"`
	Player string   `json:"player"`
	Units  []string `json:"units,omitempty"`
	Deck   []string `json:"deck,omitempty"`
}

type RowVP struct {
	Fed  any `json:"fed"`
	Zeon any `json:"zeon"`
}

type Row struct {
	ID           string `json:"id"`
	Saved        string `json:"saved"`
	Mode         string `json:"mode"`
	AIMode       string `json:"aiMode"`
	Model        string `json:"model"`
	ScenarioName string `json:"scenarioName"`
	Winner       string `json:"winner"`
	PlayerName   string `json:"playerName"`
	Tokens       any    `json:"tokens"`
	Cost         any    `json:"cost"`
	Training     bool   `json:"training"`
	Mine         bool   `json:"mine"`
	Recovered    bool   `json:"recovered,omitempty"`
	Analysis     string `json:"analysis,omitempty"` // status of its match analysis (analysis.go)

	fedVP, zeonVP         any
	fedName, zeonName     string
	fedPlayer, zeonPlayer string

	VP    RowVP              `json:"vp"`
	Sides map[string]RowSide `json:"sides"`
}

// Listing: everyone's games, newest first; me = the viewer's player id for mine=true.
func (s *Store) Listing(limit int, me string) []Row {
	if limit <= 0 {
		limit = 200
	}
	rows, err := s.db.Query(`SELECT id,saved,coalesce(mode,''),coalesce(ai_mode,''),coalesce(model,''),coalesce(scenario,''),coalesce(winner,''),coalesce(fed_name,''),coalesce(zeon_name,''),coalesce(fed_player,''),coalesce(zeon_player,''),fed_vp,zeon_vp,pid,coalesce(player_name,''),
		json_extract(record,'$.usage.total'), json_extract(record,'$.usage.cost'), json_extract(record,'$.training'), json_extract(record,'$.recovered'),
		json_extract(record,'$.sides.fed.units'), json_extract(record,'$.sides.zeon.units'), json_extract(record,'$.sides.fed.deck'), json_extract(record,'$.sides.zeon.deck'),
		(SELECT status FROM analyses WHERE game_id=games.id), (SELECT updated FROM analyses WHERE game_id=games.id) FROM games ORDER BY saved DESC LIMIT ?`, limit)
	if err != nil {
		return nil
	}
	defer rows.Close()
	out := []Row{}
	for rows.Next() {
		var r Row
		var pid sql.NullString
		var training, recovered sql.NullBool
		var fedUnits, zeonUnits, fedDeck, zeonDeck, aStatus sql.NullString
		var aUpdated sql.NullInt64
		if err := rows.Scan(&r.ID, &r.Saved, &r.Mode, &r.AIMode, &r.Model, &r.ScenarioName, &r.Winner, &r.fedName, &r.zeonName, &r.fedPlayer, &r.zeonPlayer,
			&r.fedVP, &r.zeonVP, &pid, &r.PlayerName, &r.Tokens, &r.Cost, &training, &recovered, &fedUnits, &zeonUnits, &fedDeck, &zeonDeck, &aStatus, &aUpdated); err != nil {
			continue
		}
		r.Training = training.Valid && training.Bool
		r.Recovered = recovered.Valid && recovered.Bool
		r.Mine = me != "" && pid.Valid && pid.String == me
		a := Analysis{Status: aStatus.String, Updated: aUpdated.Int64}
		fixStale(&a)
		r.Analysis = a.Status
		r.VP = RowVP{Fed: r.fedVP, Zeon: r.zeonVP}
		r.Sides = map[string]RowSide{
			"fed":  {Name: r.fedName, Player: r.fedPlayer, Units: jsonList(fedUnits.String), Deck: jsonList(fedDeck.String)},
			"zeon": {Name: r.zeonName, Player: r.zeonPlayer, Units: jsonList(zeonUnits.String), Deck: jsonList(zeonDeck.String)},
		}
		out = append(out, r)
	}
	return out
}

func jsonList(raw string) []string {
	if raw == "" {
		return nil
	}
	var out []string
	if json.Unmarshal([]byte(raw), &out) != nil {
		return nil
	}
	return out
}

func (s *Store) Get(id string) (map[string]any, error) {
	var rec string
	var pid sql.NullString
	err := s.db.QueryRow("SELECT record,pid FROM games WHERE id=?", id).Scan(&rec, &pid)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(rec), &m); err != nil {
		return m, err
	}
	s.addPools(m, pid.String)
	return m, nil
}

// addPools: records saved before 2026-12-26 hold only the 3/9 that played. Give the player's own side the 4/12 pool
// from their saved slots that still contains exactly those units and cards (same name first).
func (s *Store) addPools(m map[string]any, pid string) {
	sides, _ := m["sides"].(map[string]any)
	for _, v := range sides {
		side, _ := v.(map[string]any)
		if pid == "" || side["player"] != "human" || side["pool"] != nil {
			continue
		}
		units, deck := strs(side["units"]), strs(side["deck"])
		rows, err := s.db.Query("SELECT value FROM kv WHERE pid=? AND key LIKE 'ga-custom-slot-v1:%' AND value IS NOT NULL ORDER BY key", pid)
		if err != nil {
			return
		}
		for rows.Next() {
			var raw string
			var t struct {
				Name        string
				Units, Deck []string
			}
			if rows.Scan(&raw) != nil || json.Unmarshal([]byte(raw), &t) != nil || len(t.Units) != 4 || !isSubset(units, set(t.Units)) || !isSubset(deck, set(t.Deck)) {
				continue
			}
			if side["pool"] == nil || t.Name == side["name"] {
				side["pool"] = map[string]any{"units": t.Units, "deck": t.Deck}
			}
			if t.Name == side["name"] {
				break
			}
		}
		rows.Close()
	}
}

func strs(v any) []string {
	list, _ := v.([]any)
	out := []string{}
	for _, x := range list {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func set(list []string) map[string]bool {
	out := map[string]bool{}
	for _, x := range list {
		out[x] = true
	}
	return out
}

// Save stores a finished game and returns its id. extra: server-side facts (decisions, model, usage, replay).
func (s *Store) Save(record, extra map[string]any, who map[string]string) string {
	gid := time.Now().Format("20060102-150405") + fmt.Sprintf("-%03d", time.Now().UnixMilli()%1000) + "-" + fmt.Sprintf("%03x", time.Now().UnixNano()%4096) // ms + nanos: two saves in one millisecond must not collide
	data := map[string]any{}
	for k, v := range record {
		data[k] = v
	}
	for k, v := range extra {
		data[k] = v
	}
	data["v"] = 2
	data["id"] = gid
	data["saved"] = time.Now().Format("2006-01-02 15:04:05")
	sides, _ := data["sides"].(map[string]any)
	vp, _ := data["vp"].(map[string]any)
	side := func(s, k string) any {
		m, _ := sides[s].(map[string]any)
		return m[k]
	}
	rec, _ := json.Marshal(data)
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err := s.db.Exec("INSERT INTO games(id,saved,mode,ai_mode,model,scenario,winner,fed_name,zeon_name,fed_player,zeon_player,fed_vp,zeon_vp,record,pid,player_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
		gid, data["saved"], data["mode"], data["aiMode"], data["model"], data["scenarioName"], data["winner"],
		side("fed", "name"), side("zeon", "name"), side("fed", "player"), side("zeon", "player"), vp["fed"], vp["zeon"],
		string(rec), who["id"], who["name"]); err != nil {
		fmt.Fprintln(os.Stderr, "history save:", err)
	}
	if sess, ok := data["session"].(string); ok && sess != "" {
		_, _ = s.db.Exec("UPDATE events SET game_id=? WHERE session=? AND game_id IS NULL", gid, sess)
	}
	return gid
}

// TypicalGameTokens: median (input, output) millions of the last n AI games with usage; nil under 3.
func (s *Store) TypicalGameTokens() (float64, float64, bool) {
	rows, err := s.db.Query(`SELECT coalesce(json_extract(record,'$.usage.input'),0)+coalesce(json_extract(record,'$.usage.cacheWrite'),0)+coalesce(json_extract(record,'$.usage.cacheRead'),0),
		json_extract(record,'$.usage.output') FROM games WHERE json_extract(record,'$.usage.output') > 0 ORDER BY saved DESC LIMIT 30`)
	if err != nil {
		return 0, 0, false
	}
	defer rows.Close()
	var ins, outs []float64
	for rows.Next() {
		var i, o float64
		if rows.Scan(&i, &o) == nil {
			ins = append(ins, i)
			outs = append(outs, o)
		}
	}
	if len(ins) < 3 {
		return 0, 0, false
	}
	sort.Float64s(ins)
	sort.Float64s(outs) // median of sorted values, like the twin (query order is newest-first)
	med := func(xs []float64) float64 { return xs[len(xs)/2] / 1e6 }
	return med(ins), med(outs), true
}

var kvKey = regexp.MustCompile(`^(ga-custom-(slot|draft)-v1:[0-4]|ga-custom-pick-v1:(cc-(p[12]-)?)?[0-4]|ga-cc-pool-v1|ga-volume-v1|ga-play-v1|ga-ai-style-v1|ga-language|ga-pick-presets-v1|ga-drill-v1|ga-save-v1|ga-train-v1|ga-replay-v1|ga-(save|train|replay)-v1:[12])$`)

type SyncResult struct {
	Rev   int            `json:"rev"`
	Items map[string]any `json:"items"`
}

// KVPut: items {key: str|null}; bad keys/values error before anything is written. Returns the new rev.
func (s *Store) KVPut(pid string, items map[string]any) (int, error) {
	if pid == "" || len(items) == 0 || len(items) > 25 {
		return 0, fmt.Errorf("bad items")
	}
	for k, v := range items {
		_, badKey := v.(bool)
		if !kvKey.MatchString(k) || badKey {
			return 0, fmt.Errorf("bad item %s", clip(k, 40))
		}
		if s, ok := v.(string); !ok || len(s) > 600000 {
			if v != nil {
				return 0, fmt.Errorf("bad item %s", clip(k, 40))
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var rev int
	_ = s.db.QueryRow("SELECT COALESCE(MAX(rev),0) FROM kv WHERE pid=?", pid).Scan(&rev)
	rev++
	for k, v := range items {
		if v == nil {
			if _, err := s.db.Exec("INSERT OR REPLACE INTO kv VALUES(?,?,NULL,?)", pid, k, rev); err != nil {
				return 0, err
			}
			continue
		}
		if _, err := s.db.Exec("INSERT OR REPLACE INTO kv VALUES(?,?,?,?)", pid, k, v, rev); err != nil {
			return 0, err
		}
	}
	return rev, nil
}

func clip(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// KVGet: {rev, items} changed after since for this account.
func (s *Store) KVGet(pid string, since int) SyncResult {
	rows, err := s.db.Query("SELECT key,value,rev FROM kv WHERE pid=? AND rev>? ORDER BY rev", pid, since)
	items := map[string]any{}
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var k string
			var v any
			var rev int
			if rows.Scan(&k, &v, &rev) == nil {
				if v == nil {
					items[k] = nil
				} else if str, ok := v.(string); ok {
					items[k] = str
				} else {
					items[k] = v
				}
			}
		}
	}
	var rev int
	_ = s.db.QueryRow("SELECT COALESCE(MAX(rev),0) FROM kv WHERE pid=?", pid).Scan(&rev)
	return SyncResult{Rev: rev, Items: items}
}

type Event struct {
	Session string `json:"session"`
	At      int64  `json:"at"`
	Kind    string `json:"kind"`
	Label   string `json:"label"`
	MS      any    `json:"ms"`
	Data    any    `json:"data"`
}

// AddEvents stores a telemetry batch; returns how many rows landed.
func (s *Store) AddEvents(events []Event) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for i, e := range events {
		if i >= 500 {
			break
		}
		if e.Kind == "" {
			continue
		}
		at := e.At
		if at == 0 {
			at = time.Now().UnixMilli()
		}
		var label, data any
		if e.Label != "" {
			label = clip(e.Label, 120)
		}
		if e.Data != nil {
			b, _ := json.Marshal(e.Data)
			data = clip(string(b), 2000)
		}
		var ms any
		if f, ok := e.MS.(float64); ok {
			ms = int64(f)
		}
		_, _ = s.db.Exec("INSERT INTO events(session,at,kind,label,ms,data) VALUES(?,?,?,?,?,?)", clip(e.Session, 40), at, clip(e.Kind, 40), label, ms, data)
		n++
	}
	return n
}

// GuessPlayers: games saved before who-played was stored. users: access.Listing()["users"].
func (s *Store) GuessPlayers(users []map[string]string) int {
	type person struct {
		id, name, role, created string
		teams                   []map[string]any
	}
	names := map[string]string{}
	owner := ""
	for _, u := range users {
		names[u["id"]] = u["name"]
		if u["role"] == "owner" && owner == "" {
			owner = u["id"]
		}
	}
	firstGuest := "9999"
	for _, u := range users {
		if u["role"] != "owner" && (u["created"] == "" || u["created"] < firstGuest) {
			firstGuest = u["created"]
		}
	}
	// per-pid saved teams from kv (slots, drafts, picks, presets)
	owned := map[string][]map[string]any{}
	rows, err := s.db.Query("SELECT pid,value FROM kv WHERE value IS NOT NULL AND key NOT IN ('ga-volume-v1','ga-play-v1','ga-ai-style-v1','ga-language','ga-drill-v1','ga-save-v1','ga-train-v1','ga-replay-v1','ga-save-v1:1','ga-train-v1:1','ga-replay-v1:1','ga-save-v1:2','ga-train-v1:2','ga-replay-v1:2')")
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var pid, val string
			if rows.Scan(&pid, &val) != nil {
				continue
			}
			owned[pid] = append(owned[pid], allTeams(json.RawMessage(val))...)
		}
	}
	type job struct {
		id, saved, record string
	}
	jrows, err := s.db.Query("SELECT id,saved,record FROM games WHERE pid IS NULL")
	if err != nil {
		return 0
	}
	defer jrows.Close()
	var jobs []job
	for jrows.Next() {
		var j job
		_ = jrows.Scan(&j.id, &j.saved, &j.record)
		jobs = append(jobs, j)
	}
	done := [][3]string{}
	for _, j := range jobs {
		var g map[string]any
		if json.Unmarshal([]byte(j.record), &g) != nil {
			continue
		}
		if owner != "" && j.saved < firstGuest {
			done = append(done, [3]string{owner, names[owner], j.id})
			continue
		}
		var squads [][]string
		if g["legacy"] == true {
			res, _ := g["result"].(map[string]any)
			name, _ := res["humanSquad"].(string)
			if name != "" {
				squads = append(squads, []string{name})
			}
		} else {
			sides, _ := g["sides"].(map[string]any)
			for _, sd := range sides {
				m, _ := sd.(map[string]any)
				if m["player"] == "human" {
					units, _ := m["units"].([]any)
					var us []string
					for _, u := range units {
						if s, ok := u.(string); ok {
							us = append(us, s)
						}
					}
					if len(us) > 0 {
						squads = append(squads, us)
					}
				}
			}
		}
		fits := func(tn string, tu map[string]any) bool {
			ids, _ := tu["units"].([]any)
			idset := map[string]bool{}
			for _, u := range ids {
				if s, ok := u.(string); ok {
					idset[s] = true
				}
			}
			for _, sq := range squads {
				if len(sq) > 0 && isSubset(sq, idset) {
					return true
				}
			}
			return false
		}
		who := map[string]bool{}
		for pid, teams := range owned {
			if _, known := names[pid]; !known {
				continue
			}
			for _, t := range teams {
				tn, _ := t["name"].(string)
				if fits(tn, t) {
					who[pid] = true
				}
			}
		}
		if len(who) == 1 {
			for pid := range who {
				done = append(done, [3]string{pid, names[pid], j.id})
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, d := range done {
		_, _ = s.db.Exec("UPDATE games SET pid=?, player_name=? WHERE id=? AND pid IS NULL", d[0], d[1], d[2])
	}
	return len(done)
}

func isSubset(sq []string, set map[string]bool) bool {
	for _, s := range sq {
		if !set[s] {
			return false
		}
	}
	return len(sq) > 0
}

// allTeams walks one synced kv value and yields every {name, units} inside it.
func allTeams(v json.RawMessage) []map[string]any {
	var x any
	if json.Unmarshal(v, &x) != nil {
		return nil
	}
	var out []map[string]any
	var walk func(node any)
	walk = func(node any) {
		switch t := node.(type) {
		case map[string]any:
			if units, ok := t["units"].([]any); ok {
				var us []any
				for _, u := range units {
					if s, ok := u.(string); ok {
						us = append(us, s)
					}
				}
				if len(us) > 0 {
					name, _ := t["name"].(string)
					out = append(out, map[string]any{"name": name, "units": us})
				}
			}
			for _, v := range t {
				walk(v)
			}
		case []any:
			for _, v := range t {
				walk(v)
			}
		}
	}
	walk(x)
	return out
}

// PrefGet / PrefSet: server-side per-player settings (guest picks), one store for both pods.
func (s *Store) PrefGet(pid, key string) (string, bool) {
	var val string
	err := s.db.QueryRow("SELECT value FROM prefs WHERE pid=? AND key=?", pid, key).Scan(&val)
	if err != nil {
		return "", false
	}
	return val, true
}

func (s *Store) PrefSet(pid, key string, value any) {
	b, _ := json.Marshal(value)
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec("INSERT OR REPLACE INTO prefs VALUES(?,?,?)", pid, key, string(b))
}

// PrefGetString: the row may hold a JSON-encoded string (the old double-encoded shape) or the
// raw string (PrefSetString stores raw, matching Python's single encode) — decode when it parses,
// else return the row as-is; both conventions yield the same string to the caller.
func (s *Store) PrefGetString(pid, key string) string {
	if v, ok := s.PrefGet(pid, key); ok {
		var out string
		if json.Unmarshal([]byte(v), &out) == nil {
			return out
		}
		return v // raw string (PrefSetString): not JSON, hand it back unchanged
	}
	return ""
}

// PrefSetString / PrefSetAny helpers used by the settings routes.
// PrefSetString stores the raw string (Python's pref_set wrote plain strings; PrefSet's json
// round-trip double-encodes them and the guest-pick reader decodes once — the pick never read back).
func (s *Store) PrefSetString(pid, key, value string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec("INSERT OR REPLACE INTO prefs VALUES(?,?,?)", pid, key, value)
}

// Events: telemetry rows for one game id and/or one page session, oldest first (agent API).
func (s *Store) Events(game, session string, limit int) ([]map[string]any, error) {
	rows, err := s.db.Query(`SELECT id,coalesce(session,''),coalesce(game_id,''),at,kind,coalesce(label,''),ms,coalesce(data,'') FROM events
		WHERE (?='' OR game_id=?) AND (?='' OR session=?) ORDER BY id DESC LIMIT ?`, game, game, session, session, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, at int64
		var sess, gid, kind, label, data string
		var ms sql.NullInt64
		if rows.Scan(&id, &sess, &gid, &at, &kind, &label, &ms, &data) != nil {
			continue
		}
		e := map[string]any{"id": id, "session": sess, "game": gid, "at": at, "kind": kind, "label": label}
		if ms.Valid {
			e["ms"] = ms.Int64
		}
		var d any
		if data != "" && json.Unmarshal([]byte(data), &d) == nil {
			e["data"] = d
		}
		out = append([]map[string]any{e}, out...)
	}
	return out, rows.Err()
}
