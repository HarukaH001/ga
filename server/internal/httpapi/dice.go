package httpapi

import (
	"crypto/rand"
	"encoding/binary"
	"net/http"
	"strconv"
)

// diceAPI: GET /api/dice?n= gives n random numbers in [0,1) from the OS random source (crypto/rand).
// The page keeps a pool of them for its dice (game.js RND) and falls back to Math.random only when
// the pool is empty (server unreachable). User 2026-12-25: rolls come from the server, the browser RNG
// is only a fallback.
func diceAPI(w http.ResponseWriter, r *http.Request) {
	n := 256
	if q := r.URL.Query().Get("n"); q != "" {
		if v, err := strconv.Atoi(q); err == nil {
			n = max(1, min(1024, v))
		}
	}
	buf := make([]byte, 8*n)
	if _, err := rand.Read(buf); err != nil {
		errJSON(w, "no randomness", 500)
		return
	}
	out := make([]float64, n)
	for i := range out {
		// top 53 bits: every float64 in [0,1) a double can hold at that spacing, uniform
		out[i] = float64(binary.BigEndian.Uint64(buf[8*i:])>>11) / (1 << 53)
	}
	w.Header().Set("cache-control", "no-store")
	writeJSON(w, map[string]any{"r": out}, 200)
}
