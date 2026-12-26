package history

// Online match rooms (online.js): two seats, the ordered click log both browsers replay, and the
// host's latest snapshot. In SQLite, not pod memory, so a deploy never drops a running match.

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"time"
)

const roomSchema = `
CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY, created INTEGER NOT NULL, seed INTEGER NOT NULL, scenario TEXT NOT NULL,
  fed_pid TEXT NOT NULL, fed_setup TEXT NOT NULL, fed_seen INTEGER NOT NULL DEFAULT 0,
  zeon_pid TEXT, zeon_setup TEXT, zeon_seen INTEGER NOT NULL DEFAULT 0,
  snap_n INTEGER NOT NULL DEFAULT -1, snap TEXT);
CREATE TABLE IF NOT EXISTS room_inputs (
  code TEXT NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(code, n));
`

const roomTTL = 24 * time.Hour

var ErrRoom = errors.New("no such room")

type Room struct {
	Code, Scenario, FedPID, ZeonPID, FedSetup, ZeonSetup string
	Created, Seed, FedSeen, ZeonSeen                     int64
}

type RoomInput struct {
	N    int    `json:"n"`
	Data string `json:"d"`
}

// CreateRoom picks a free 4-digit code; rooms older than a day are dropped first.
func (s *Store) CreateRoom(pid, scenario, setup string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	old := time.Now().Add(-roomTTL).Unix()
	if _, err := s.db.Exec(`DELETE FROM room_inputs WHERE code IN (SELECT code FROM rooms WHERE created < ?)`, old); err != nil {
		return "", err
	}
	if _, err := s.db.Exec(`DELETE FROM rooms WHERE created < ?`, old); err != nil {
		return "", err
	}
	seed, err := rand.Int(rand.Reader, big.NewInt(1<<32))
	if err != nil {
		return "", err
	}
	for i := 0; i < 50; i++ {
		n, err := rand.Int(rand.Reader, big.NewInt(10000))
		if err != nil {
			return "", err
		}
		code := fmt.Sprintf("%04d", n.Int64())
		res, err := s.db.Exec(`INSERT OR IGNORE INTO rooms(code, created, seed, scenario, fed_pid, fed_setup) VALUES(?,?,?,?,?,?)`,
			code, time.Now().Unix(), seed.Int64(), scenario, pid, setup)
		if err != nil {
			return "", err
		}
		if got, _ := res.RowsAffected(); got == 1 {
			return code, nil
		}
	}
	return "", errors.New("no free room code")
}

func (s *Store) Room(code string) (*Room, error) {
	r := Room{Code: code}
	var zpid, zsetup sql.NullString
	err := s.db.QueryRow(`SELECT created, seed, scenario, fed_pid, fed_setup, fed_seen, zeon_pid, zeon_setup, zeon_seen FROM rooms WHERE code=? AND created>=?`,
		code, time.Now().Add(-roomTTL).Unix()).Scan(&r.Created, &r.Seed, &r.Scenario, &r.FedPID, &r.FedSetup, &r.FedSeen, &zpid, &zsetup, &r.ZeonSeen)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrRoom
	}
	r.ZeonPID, r.ZeonSetup = zpid.String, zsetup.String
	return &r, err
}

// SetRoomSetup changes a seat's team (and, when given, the scenario) before the first click.
func (s *Store) SetRoomSetup(code, seat, setup, scenario string) (bool, error) {
	col := "fed_setup"
	if seat == "zeon" {
		col = "zeon_setup"
	}
	res, err := s.db.Exec(`UPDATE rooms SET `+col+`=?, scenario=COALESCE(NULLIF(?,''), scenario) WHERE code=? AND NOT EXISTS (SELECT 1 FROM room_inputs WHERE code=?)`, setup, scenario, code, code)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}

// JoinRoom takes the second seat; false when someone else already has it.
func (s *Store) JoinRoom(code, pid, setup string) (bool, error) {
	res, err := s.db.Exec(`UPDATE rooms SET zeon_pid=?, zeon_setup=? WHERE code=? AND zeon_pid IS NULL`, pid, setup, code)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}

func (s *Store) RoomSeen(code, seat string) {
	col := "fed_seen"
	if seat == "zeon" {
		col = "zeon_seen"
	}
	_, _ = s.db.Exec(`UPDATE rooms SET `+col+`=? WHERE code=?`, time.Now().Unix(), code)
}

// AddRoomInput: false when input n already exists (the two browsers diverged).
func (s *Store) AddRoomInput(code string, n int, data string) (bool, error) {
	res, err := s.db.Exec(`INSERT OR IGNORE INTO room_inputs(code, n, data) VALUES(?,?,?)`, code, n, data)
	if err != nil {
		return false, err
	}
	if got, _ := res.RowsAffected(); got == 1 {
		return true, nil
	}
	var old string // a retry of the same request is fine
	err = s.db.QueryRow(`SELECT data FROM room_inputs WHERE code=? AND n=?`, code, n).Scan(&old)
	return old == data, err
}

func (s *Store) RoomInputs(code string, after int) ([]RoomInput, error) {
	rows, err := s.db.Query(`SELECT n, data FROM room_inputs WHERE code=? AND n>? ORDER BY n LIMIT 200`, code, after)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoomInput{}
	for rows.Next() {
		var in RoomInput
		if err := rows.Scan(&in.N, &in.Data); err != nil {
			return nil, err
		}
		out = append(out, in)
	}
	return out, rows.Err()
}

func (s *Store) SetRoomSnap(code string, n int, snap string) error {
	_, err := s.db.Exec(`UPDATE rooms SET snap_n=?, snap=? WHERE code=?`, n, snap, code)
	return err
}

// RoomSnap: the snapshot if it is newer than have.
func (s *Store) RoomSnap(code string, have int) (string, error) {
	var snap sql.NullString
	err := s.db.QueryRow(`SELECT snap FROM rooms WHERE code=? AND snap_n>?`, code, have).Scan(&snap)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return snap.String, err
}

// RoomCodes: the newest rooms first, for the agent API.
func (s *Store) RoomCodes() ([]string, error) {
	rows, err := s.db.Query(`SELECT code FROM rooms ORDER BY created DESC LIMIT 20`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			return nil, err
		}
		out = append(out, code)
	}
	return out, rows.Err()
}
