package history

// Cache of each game's thinking times (ai.Turns): reading them out of a replay takes a moment on the Pi.
const turnsSchema = `
CREATE TABLE IF NOT EXISTS turns (game_id TEXT PRIMARY KEY, v INTEGER NOT NULL, data TEXT NOT NULL);
`

func (s *Store) TurnsGet(id string, v int) (string, bool) {
	var data string
	err := s.db.QueryRow("SELECT data FROM turns WHERE game_id=? AND v=?", id, v).Scan(&data)
	return data, err == nil
}

func (s *Store) TurnsPut(id string, v int, data string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec("INSERT OR REPLACE INTO turns VALUES(?,?,?)", id, v, data)
}
