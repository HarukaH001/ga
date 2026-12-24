package httpapi

import (
	"encoding/json"
	"net/http"
	"testing"
)

// TestDice: signed-in only, n is capped, values are in [0,1) and spread over all ten die faces.
func TestDice(t *testing.T) {
	f := boot(t)
	if code, _, _ := f.do(http.MethodGet, "/api/dice", nil, nil); code != 404 {
		t.Fatalf("anonymous dice: %d", code)
	}
	code, _, body := f.do(http.MethodGet, "/api/dice?n=5000", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("dice: %d %s", code, body)
	}
	var out struct{ R []float64 }
	if err := json.Unmarshal(body, &out); err != nil || len(out.R) != 1024 {
		t.Fatalf("dice body: %v len=%d", err, len(out.R))
	}
	var faces [10]int
	for _, v := range out.R {
		if v < 0 || v >= 1 {
			t.Fatalf("out of range: %v", v)
		}
		faces[int(v*10)]++
	}
	for i, c := range faces {
		if c < 50 || c > 160 { // expected ~102 each (sd ~10): outside 50-160 means a broken source, not bad luck
			t.Fatalf("face %d came up %d of 1024: %v", i+1, c, faces)
		}
	}
}
