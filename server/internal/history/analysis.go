package history

// Match analyses (user 2026-12-24): Opus writes one after each VS-Opus game; any other game gets one
// when a player asks and the owner approves. Status: requested → running → done | failed, or rejected.

import (
	"database/sql"
	"errors"
	"time"
)

const analysisSchema = `
CREATE TABLE IF NOT EXISTS analyses (
  game_id TEXT PRIMARY KEY, status TEXT NOT NULL, text TEXT, model TEXT, err TEXT,
  by_pid TEXT, by_name TEXT, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS analysis_grants (pid TEXT NOT NULL, at INTEGER NOT NULL);
`

// StaleRunning: a pod stopped by a deploy leaves "running" behind; past this it reads as failed.
const StaleRunning = 20 * time.Minute

type Analysis struct {
	GameID  string `json:"id"`
	Status  string `json:"status"`
	Text    string `json:"text,omitempty"`
	Model   string `json:"model,omitempty"`
	Err     string `json:"err,omitempty"`
	ByPID   string `json:"-"`
	ByName  string `json:"byName,omitempty"`
	Updated int64  `json:"updated"`
	// from games, for lists and notifications
	Saved    string `json:"saved,omitempty"`
	Scenario string `json:"scenarioName,omitempty"`
	Player   string `json:"playerName,omitempty"`
}

func fixStale(a *Analysis) {
	if a.Status == "running" && time.Since(time.Unix(a.Updated, 0)) > StaleRunning {
		a.Status, a.Err = "failed", "stopped by a server restart"
	}
}

const analysisCols = `a.game_id,a.status,coalesce(a.text,''),coalesce(a.model,''),coalesce(a.err,''),coalesce(a.by_pid,''),coalesce(a.by_name,''),a.updated,coalesce(g.saved,''),coalesce(g.scenario,''),coalesce(g.player_name,'')`

func scanAnalyses(rows *sql.Rows, err error) []Analysis {
	out := []Analysis{}
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var a Analysis
		if rows.Scan(&a.GameID, &a.Status, &a.Text, &a.Model, &a.Err, &a.ByPID, &a.ByName, &a.Updated, &a.Saved, &a.Scenario, &a.Player) == nil {
			fixStale(&a)
			out = append(out, a)
		}
	}
	return out
}

// AnalysisGet: nil when the game has none.
func (s *Store) AnalysisGet(id string) *Analysis {
	list := scanAnalyses(s.db.Query(`SELECT `+analysisCols+` FROM analyses a LEFT JOIN games g ON g.id=a.game_id WHERE a.game_id=?`, id))
	if len(list) == 0 {
		return nil
	}
	return &list[0]
}

// AnalysisSet writes the row; by is kept from the first writer when empty.
func (s *Store) AnalysisSet(id, status, text, model, errText, byPID, byName string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`INSERT INTO analyses(game_id,status,text,model,err,by_pid,by_name,updated) VALUES(?,?,?,?,?,?,?,?)
		ON CONFLICT(game_id) DO UPDATE SET status=excluded.status,text=excluded.text,model=excluded.model,err=excluded.err,
		by_pid=CASE WHEN excluded.by_pid='' THEN analyses.by_pid ELSE excluded.by_pid END,
		by_name=CASE WHEN excluded.by_pid='' THEN analyses.by_name ELSE excluded.by_name END,updated=excluded.updated`,
		id, status, text, model, errText, byPID, byName, time.Now().Unix())
	return err
}

// AnalysisClaim moves a game to running unless it is already running (two taps, two pods): false = someone else has it.
func (s *Store) AnalysisClaim(id, byPID, byName string) (bool, error) {
	if a := s.AnalysisGet(id); a != nil && a.Status == "running" {
		return false, nil
	}
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM games WHERE id=?`, id).Scan(&n); err != nil || n == 0 {
		return false, errors.New("no such game")
	}
	return true, s.AnalysisSet(id, "running", "", "", "", byPID, byName)
}

// AnalysisPending: requests waiting for the owner, oldest first.
func (s *Store) AnalysisPending() []Analysis {
	return scanAnalyses(s.db.Query(`SELECT ` + analysisCols + ` FROM analyses a LEFT JOIN games g ON g.id=a.game_id WHERE a.status='requested' ORDER BY a.updated`))
}

// AnalysisUpdates: this player's analyses (their game or their request) that finished after since.
func (s *Store) AnalysisUpdates(pid string, since int64) []Analysis {
	list := scanAnalyses(s.db.Query(`SELECT `+analysisCols+` FROM analyses a LEFT JOIN games g ON g.id=a.game_id
		WHERE a.status IN ('done','failed','rejected') AND a.updated>? AND (g.pid=? OR a.by_pid=?) ORDER BY a.updated`, since, pid, pid))
	for i := range list {
		list[i].Text = "" // the toast needs the id only
	}
	return list
}

// bangkok: the friends' day for the daily guest quota (fixed zone: the Pi may have no tzdata).
var bangkok = time.FixedZone("ICT", 7*3600)

// AnalysisGrant uses one of a player's perDay automatic analyses for today (Bangkok); false = none left.
func (s *Store) AnalysisGrant(pid string, perDay int) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().In(bangkok)
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, bangkok).Unix()
	var n int
	if s.db.QueryRow(`SELECT count(*) FROM analysis_grants WHERE pid=? AND at>=?`, pid, day).Scan(&n) != nil || n >= perDay {
		return false
	}
	_, err := s.db.Exec(`INSERT INTO analysis_grants(pid,at) VALUES(?,?)`, pid, now.Unix())
	return err == nil
}

// AnalysisRefund gives back the player's latest grant (their free run failed).
func (s *Store) AnalysisRefund(pid string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(`DELETE FROM analysis_grants WHERE rowid=(SELECT max(rowid) FROM analysis_grants WHERE pid=?)`, pid)
}
