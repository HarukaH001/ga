package e2ee

// Tests for the RSA-4096 keypair: the file is written 0600, reused (not regenerated) on the
// next start, the public SPKI shape is what the page expects, and decrypt is RSA-OAEP-SHA256.

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// spkiKey decodes PublicSPKI() back into the RSA public key.
func spkiKey(t *testing.T, spki string) *rsa.PublicKey {
	t.Helper()
	der, err := base64.StdEncoding.DecodeString(spki)
	if err != nil {
		t.Fatalf("PublicSPKI is not base64: %v", err)
	}
	pub, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		t.Fatalf("PublicSPKI is not a SPKI DER key: %v", err)
	}
	rsaPub, ok := pub.(*rsa.PublicKey)
	if !ok {
		t.Fatalf("SPKI holds %T, want *rsa.PublicKey", pub)
	}
	return rsaPub
}

// TestNewKeyFileAndReuse: the first New generates an RSA-4096 key and writes the PEM 0600;
// a second New on the same path must load that file, not mint a different key.
func TestNewKeyFileAndReuse(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ga-e2ee-key.pem")
	k1, err := New(path)
	if err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("key file perms = %v, want 0600 (it is the private half)", fi.Mode().Perm())
	}
	pub := spkiKey(t, k1.PublicSPKI())
	if pub.N.BitLen() != 4096 {
		t.Fatalf("key is %d bits, want 4096", pub.N.BitLen())
	}
	if pub.E != 65537 {
		t.Fatalf("public exponent = %d, want 65537", pub.E)
	}

	k2, err := New(path)
	if err != nil {
		t.Fatal(err)
	}
	if k2.PublicSPKI() != k1.PublicSPKI() {
		t.Fatal("second New on the same path must reuse the stored key, not regenerate")
	}
}

// TestDecryptRoundTripAndGarbage: sealing with the public SPKI key (RSA-OAEP-SHA256, like
// the browser does) decrypts back to the plaintext; garbage never does.
func TestDecryptRoundTripAndGarbage(t *testing.T) {
	k, err := New(filepath.Join(t.TempDir(), "key.pem"))
	if err != nil {
		t.Fatal(err)
	}
	pub := spkiKey(t, k.PublicSPKI())

	plain := "sk-or-v1-" + strings.Repeat("x", 56) // a provider key, ~65 bytes
	ct, err := rsa.EncryptOAEP(sha256.New(), rand.Reader, pub, []byte(plain), nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := k.Decrypt(base64.StdEncoding.EncodeToString(ct))
	if err != nil {
		t.Fatalf("decrypt failed: %v", err)
	}
	if got != plain {
		t.Fatalf("round trip got %q, want %q", got, plain)
	}

	if _, err := k.Decrypt("!!! not base64 !!!"); err == nil {
		t.Fatal("invalid base64 must be refused")
	}
	junk := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 64))
	if _, err := k.Decrypt(junk); err == nil {
		t.Fatal("random ciphertext must be refused")
	}
}
