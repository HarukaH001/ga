package httpapi

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

// GET /api/turns: the player's own games with the time of every turn (HISTORY time dashboard).
// GET /api/turns/<game id>/<frame>: the board of one turn and what was played on it (timed drills).
func (s *Server) turnsAPI(w http.ResponseWriter, r *http.Request, user access.Session, path string) {
	if r.Method != http.MethodGet {
		errJSON(w, "not found", 404)
		return
	}
	if rest := strings.TrimPrefix(path, "/api/turns/"); rest != path {
		id, at, _ := strings.Cut(rest, "/")
		frame, err := strconv.Atoi(at)
		rec, gerr := s.History.Get(id)
		if err != nil || gerr != nil || rec == nil {
			errJSON(w, "not found", 404)
			return
		}
		body, log := ai.TurnBoard(rec, frame)
		if body == "" {
			errJSON(w, "not found", 404)
			return
		}
		writeJSON(w, map[string]any{"body": body, "log": log}, 200)
		return
	}
	type game struct {
		history.Row
		Turns json.RawMessage `json:"turns"`
	}
	out := []game{}
	for _, row := range s.History.Listing(200, user.ID) {
		if !row.Mine || row.Training { // UNDO turns the clock back: training games have no true times
			continue
		}
		data, ok := s.History.TurnsGet(row.ID, ai.TurnsVersion)
		if !ok {
			rec, err := s.History.Get(row.ID)
			if err != nil {
				continue
			}
			b, _ := json.Marshal(ai.Turns(rec))
			data = string(b)
			s.History.TurnsPut(row.ID, ai.TurnsVersion, data)
		}
		if data != "null" {
			out = append(out, game{row, json.RawMessage(data)})
		}
	}
	writeJSON(w, out, 200)
}
