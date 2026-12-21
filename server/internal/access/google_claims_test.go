package access

// Google tokeninfo verification: the endpoint returns every claim as a string, including
// exp ("1799999999"). The first Go port decoded exp as float64, so every real Google token
// failed the expiry check — Google sign-in was dead after the port.

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestGoogleClaimsParsesStringExp(t *testing.T) {
	now := time.Now().Unix()
	tok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/json")
		switch r.URL.Query().Get("id_token") {
		case "good":
			fmt.Fprintf(w, `{"aud":"cid","iss":"https://accounts.google.com","sub":"sub-1","email":"a@x.com","email_verified":"true","exp":"%d","given_name":"Ann"}`, now+3600)
		case "expired":
			fmt.Fprintf(w, `{"aud":"cid","iss":"accounts.google.com","sub":"sub-2","email":"b@x.com","email_verified":"true","exp":"%d"}`, now-10)
		case "wrongaud":
			fmt.Fprintf(w, `{"aud":"other","iss":"accounts.google.com","sub":"sub-3","email":"c@x.com","email_verified":"true","exp":"%d"}`, now+3600)
		case "unverified":
			fmt.Fprintf(w, `{"aud":"cid","iss":"accounts.google.com","sub":"sub-4","email":"d@x.com","email_verified":false,"exp":"%d"}`, now+3600)
		default:
			w.WriteHeader(400)
			_, _ = io.WriteString(w, `{"error":"invalid_token"}`)
		}
	}))
	defer tok.Close()

	t.Setenv("GA_GOOGLE_CLIENT_ID", "cid")
	a := New(filepath.Join(t.TempDir(), "ga-access.json"))
	a.TokenInfoURL = tok.URL

	c, err := a.GoogleClaims("good")
	if err != nil {
		t.Fatalf("valid token with quoted exp rejected: %v", err)
	}
	if c["sub"] != "sub-1" || c["email"] != "a@x.com" {
		t.Fatalf("claims not returned: %v", c)
	}
	for _, bad := range []string{"expired", "wrongaud", "unverified", "unknown", ""} {
		if _, err := a.GoogleClaims(bad); err == nil {
			t.Fatalf("GoogleClaims(%q) must be rejected", bad)
		}
	}
}
