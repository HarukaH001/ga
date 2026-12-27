package ai

import (
	"encoding/json"
	"regexp"
	"strings"
)

// Thinking time per activation (user 2026-12-27: runs out of clock in real tournaments when the board changes).
// Nothing new is recorded: every replay frame, one per activation start, already carries both clocks.

// TurnsVersion: raise it when Turns changes, so cached rows are made again.
const TurnsVersion = 1

type Turn struct {
	Frame   int      `json:"i"` // index in the record's replay: the board this turn started from
	Phase   int      `json:"p"`
	Round   int      `json:"r"`
	Unit    string   `json:"unit"`
	MS      int      `json:"ms"`
	Changed []string `json:"changed"` // what the enemy did since this side's previous turn: lost, hit, flag
}

type TurnSide struct {
	MS    int    `json:"ms"`
	P1    int    `json:"p1"` // of MS, spent in Phase 1
	Turns []Turn `json:"turns"`
}

type turnFrame struct {
	n     int
	state struct {
		Phase, Round, ActivationSerial int
		Clock                          map[string]float64
		Units                          []struct {
			ID, Team, Zone string
			HP             int
		}
		Objectives []boardObj
	}
}

var activationRE = regexp.MustCompile(`^(?:P\d R\d+: )?(.+?) — (.+?) (?:Deploy บน Base|เริ่ม Activation)$`)

func turnLog(rec map[string]any, from, to int) []string {
	lines, _ := rec["log"].([]any)
	out := []string{}
	for i := max(from, 0); i < min(to, len(lines)); i++ {
		if s, ok := lines[i].(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// Turns: per side ("fed", "zeon") how long each activation took; nil when the record has no usable replay.
func Turns(rec map[string]any) map[string]*TurnSide {
	frames := []turnFrame{}
	for _, f := range replayFrames(rec) {
		var t turnFrame
		var bs string
		var body struct{ State json.RawMessage }
		// A frame that cannot be read still holds its place: Frame is an index into the replay.
		if json.Unmarshal(f["n"], &t.n) != nil || json.Unmarshal(f["body"], &bs) != nil || json.Unmarshal([]byte(bs), &body) != nil || json.Unmarshal(body.State, &t.state) != nil {
			t = turnFrame{}
		}
		frames = append(frames, t)
	}
	if len(frames) < 2 || len(frames[len(frames)-1].state.Clock) == 0 {
		return nil
	}
	sides, _ := rec["sides"].(map[string]any)
	name := func(side string) string {
		m, _ := sides[side].(map[string]any)
		n, _ := m["name"].(string)
		return n
	}
	out := map[string]*TurnSide{}
	for _, side := range []string{"fed", "zeon"} {
		s := &TurnSide{MS: int(frames[len(frames)-1].state.Clock[side]), Turns: []Turn{}}
		out[side] = s
		seen := -1 // the frame right after this side's previous turn
		for i := 0; i+1 < len(frames); i++ {
			a, b := &frames[i], &frames[i+1]
			if a.state.Clock == nil || b.state.Clock == nil {
				continue
			}
			ms := int(b.state.Clock[side] - a.state.Clock[side])
			if ms > 0 && a.state.Phase == 1 {
				s.P1 += ms
			}
			if ms <= 0 {
				continue
			}
			unit, mine, acts := "", 0, 0
			for _, l := range turnLog(rec, a.n, b.n) {
				if m := activationRE.FindStringSubmatch(l); m != nil {
					if acts++; acts == 1 {
						unit = m[2]
					}
					if m[1] == name(side) {
						mine++
					}
					if acts == 1 && mine == 0 {
						acts = 99 // the other side went first: not the board this side thought about
					}
				}
			}
			// One activation between the two frames, or (long games drop frames) this side's one turn and then the enemy's.
			if b.state.ActivationSerial != a.state.ActivationSerial+1 && (acts > 90 || mine != 1 || name("fed") == name("zeon")) {
				continue
			}
			t := Turn{Frame: i, Phase: a.state.Phase, Round: a.state.Round, Unit: unit, MS: ms, Changed: []string{}}
			if seen >= 0 {
				t.Changed = changedSince(&frames[seen], a, side)
			}
			s.Turns = append(s.Turns, t)
			seen = i + 1
		}
	}
	return out
}

func changedSince(was, now *turnFrame, side string) []string {
	out := []string{}
	add := func(k string) {
		if !strings.Contains(strings.Join(out, " "), k) {
			out = append(out, k)
		}
	}
	for _, u := range was.state.Units {
		if u.Team != side || u.Zone != "board" {
			continue
		}
		for _, v := range now.state.Units {
			if v.ID != u.ID {
				continue
			}
			if v.Zone != "board" {
				add("lost")
			} else if v.HP < u.HP {
				add("hit")
			}
		}
	}
	str := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	for i, o := range was.state.Objectives {
		if i < len(now.state.Objectives) {
			if v := now.state.Objectives[i]; str(v.Owner) != str(o.Owner) || str(v.CarrierID) != str(o.CarrierID) {
				add("flag")
			}
		}
	}
	return out
}

// TurnBoard: the saved board a turn started from and the log of what was really played on it.
func TurnBoard(rec map[string]any, frame int) (string, []string) {
	frames := replayFrames(rec)
	if frame < 0 || frame+1 >= len(frames) {
		return "", nil
	}
	var body string
	var from, to int
	_ = json.Unmarshal(frames[frame]["body"], &body)
	_ = json.Unmarshal(frames[frame]["n"], &from)
	_ = json.Unmarshal(frames[frame+1]["n"], &to)
	return body, turnLog(rec, from, to)
}
