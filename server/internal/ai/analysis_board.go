package ai

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"
)

// The analysis coach once told a 3-HP unit to "step out of reach" and a just-redeployed unit to hold a
// flag it could not reach (user 2026-12-25). It only had the log text, so the board goes in too:
// where every unit stood frame by frame, the flags, bases, weapons and movement, from the record's replay.

// scenarioBases: records saved before 2026-12-25 carry no "bases".
// shortcut: copied from data.js featureCoordinates.bases; new scenarios save their own bases in the record.
var scenarioBases = map[string]string{
	"sleeping-leviathan":    "zeon 7,0 · fed 7,12",
	"azure-fang":            "zeon 14,0 · fed 0,13",
	"operation-lockdown":    "zeon 7,0 · fed 7,12",
	"operation-gravedigger": "zeon 7,0 · fed 7,12",
	"shattered-vortex":      "zeon 0,0 and 14,0 · fed 0,13 and 14,13",
}

var roundRE = regexp.MustCompile(`^P\d R\d+`)

type boardUnit struct {
	ID, Name, Team, Zone       string
	HP, MaxHP, VP, Q, R        int
	Upgrades                   map[string]int
	Command, Command2, Ongoing *struct{ Name, TextEn, Text string }
	Weapons                    []struct {
		Name                      string
		Timeline, Range, Strength any // some cards write range as text ("2-5"); an int here dropped the whole board
	}
}

type boardObj struct {
	Number, Q, R, VP int
	Owner            *string
	CarrierID        *string `json:"carrierId"`
}

func replayFrames(rec map[string]any) []map[string]json.RawMessage {
	z, _ := rec["replay"].(string)
	if !strings.HasPrefix(z, "z") {
		return nil
	}
	raw, err := base64.StdEncoding.DecodeString(z[1:])
	if err != nil {
		return nil
	}
	gz, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil
	}
	b, err := io.ReadAll(gz)
	if err != nil {
		return nil
	}
	var frames []map[string]json.RawMessage
	_ = json.Unmarshal(b, &frames)
	return frames
}

// BoardFacts: the board for the coach, or "" when the record has no replay.
func BoardFacts(rec map[string]any) string {
	frames := replayFrames(rec)
	if len(frames) == 0 {
		return ""
	}
	logLines, _ := rec["log"].([]any)
	var out strings.Builder
	scen, _ := rec["scenario"].(string)
	bases := scenarioBases[scen]
	if b, ok := rec["bases"].([]any); ok && len(b) > 0 {
		var parts []string
		for _, x := range b {
			m, _ := x.(map[string]any)
			parts = append(parts, fmt.Sprintf("%v %v,%v", m["team"], m["q"], m["r"]))
		}
		bases = strings.Join(parts, " · ")
	}
	if bases == "" {
		bases = "unknown (each side's base is on its own board edge)"
	}
	out.WriteString("Bases (where a defeated unit redeploys): " + bases + "\n")
	out.WriteString("Movement: Advance up to 3 hexes (+1 per Speed upgrade), Dash 2 hexes (Primary Action), terrain/elevation/enemies cost more, so a target 1 hex beyond that budget is NOT reachable. A redeploying unit starts on its base and must move off it. Weapon range is in hexes; hex distance on this offset grid is not plain coordinate difference, so treat reach within 1 hex of the limit as uncertain.\n")
	seen := map[string]bool{}
	lastN, lastHands := -1, ""
	for i, f := range frames {
		var n int
		_ = json.Unmarshal(f["n"], &n)
		var body struct {
			State struct {
				Units      []boardUnit
				Objectives []boardObj
				Hands      map[string][]string
			}
		}
		var bs string
		if json.Unmarshal(f["body"], &bs) != nil || json.Unmarshal([]byte(bs), &body) != nil {
			continue
		}
		st := body.State
		if i == 0 || len(seen) < len(st.Units) {
			for _, u := range st.Units {
				if seen[u.ID] {
					continue
				}
				seen[u.ID] = true
				var ws []string
				for _, w := range u.Weapons {
					ws = append(ws, fmt.Sprintf("%s range %v S%v TL%v", w.Name, w.Range, w.Strength, w.Timeline))
				}
				for _, ab := range []*struct{ Name, TextEn, Text string }{u.Command, u.Command2, u.Ongoing} {
					if ab != nil && ab.Name != "" {
						txt := ab.TextEn
						if txt == "" {
							txt = ab.Text
						}
						ws = append(ws, ab.Name+": "+clip(txt, 220))
					}
				}
				out.WriteString(fmt.Sprintf("Unit %s (%s): %d HP, worth %d VP; %s\n", u.Name, u.Team, u.MaxHP, u.VP, strings.Join(ws, "; ")))
			}
		}
		if i == 0 {
			var objs []string
			for _, o := range st.Objectives {
				objs = append(objs, fmt.Sprintf("flag %d at %d,%d (%d VP)", o.Number, o.Q, o.R, o.VP))
			}
			out.WriteString("Flags: " + strings.Join(objs, ", ") + "\n\nPositions, frame by frame (before the log line named; reserve = off the board; \"in hand\" = each side's Tactic cards from that frame until it changes):\n")
		}
		if n == lastN {
			continue
		}
		lastN = n
		label := ""
		if n > 0 && n-1 < len(logLines) {
			label = roundRE.FindString(fmt.Sprint(logLines[n-1]))
		}
		units := append([]boardUnit(nil), st.Units...)
		sort.SliceStable(units, func(a, b int) bool { return units[a].Team < units[b].Team })
		var us []string
		for _, u := range units {
			where := fmt.Sprintf("%d,%d", u.Q, u.R)
			if u.Zone != "board" {
				where = "reserve"
			}
			extra := ""
			if sp := u.Upgrades["speed"]; sp > 0 {
				extra = fmt.Sprintf(" spd+%d", sp)
			}
			us = append(us, fmt.Sprintf("%s %s %d/%d @%s%s", u.Team, short(u.Name), u.HP, u.MaxHP, where, extra))
		}
		var fl []string
		for _, o := range st.Objectives {
			own := "-"
			if o.Owner != nil {
				own = *o.Owner
			}
			if o.CarrierID != nil {
				own += " carried"
			}
			fl = append(fl, fmt.Sprintf("%d:%s", o.Number, own))
		}
		// Tactic cards in hand, only when they change: the coach once advised a card drawn on the last turn.
		hands := fmt.Sprintf(" | in hand fed: %s; zeon: %s", strings.Join(st.Hands["fed"], ","), strings.Join(st.Hands["zeon"], ","))
		if hands == lastHands {
			hands = ""
		} else {
			lastHands = hands
		}
		out.WriteString(fmt.Sprintf("#%d %s | %s | flags %s%s\n", n, label, strings.Join(us, ", "), strings.Join(fl, " "), hands))
	}
	return out.String()
}

// short: "Gundam [Hero of Side 7]" -> "Hero of Side 7", "Unicorn Gundam (Destroy Mode)" -> "Unicorn Gundam".
func short(name string) string {
	if i, j := strings.Index(name, "["), strings.Index(name, "]"); i >= 0 && j > i {
		return name[i+1 : j]
	}
	if i := strings.Index(name, " ("); i > 0 {
		return name[:i]
	}
	return name
}
