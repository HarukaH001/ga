// Package e2ee: the RSA-4096 keypair the browser seals provider keys with (RSA-OAEP SHA-256),
// so the Cloudflare tunnel only ever carries ciphertext. Native Go crypto instead of the openssl
// subprocess the Python server shelled out to.
package e2ee

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"os"
	"sync"
)

type Keys struct {
	mu      sync.Mutex
	path    string
	priv    *rsa.PrivateKey
	pubSPKI string // base64 DER SubjectPublicKeyInfo, as the page expects
}

func New(path string) (*Keys, error) {
	k := &Keys{path: path}
	if err := k.loadOrGenerate(); err != nil {
		return nil, err
	}
	return k, nil
}

func (k *Keys) loadOrGenerate() error {
	k.mu.Lock()
	defer k.mu.Unlock()
	if b, err := os.ReadFile(k.path); err == nil {
		if block, _ := pem.Decode(b); block != nil {
			if key, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
				k.priv = key
				k.pubSPKI = spkiB64(&key.PublicKey)
				return nil
			}
		}
	}
	if err := os.MkdirAll(dirOf(k.path), 0o700); err != nil {
		return err
	}
	key, err := rsa.GenerateKey(rand.Reader, 4096)
	if err != nil {
		return err
	}
	privPEM := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})
	if err := os.WriteFile(k.path, privPEM, 0o600); err != nil {
		return err
	}
	k.priv = key
	k.pubSPKI = spkiB64(&key.PublicKey)
	return nil
}

func (k *Keys) PublicSPKI() string { return k.pubSPKI }

// Decrypt: base64 RSA-OAEP-SHA256 ciphertext -> the provider key text.
func (k *Keys) Decrypt(b64 string) (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "", err
	}
	out, err := rsa.DecryptOAEP(sha256.New(), rand.Reader, k.priv, raw, nil)
	if err != nil {
		return "", errors.New("could not decrypt")
	}
	return string(out), nil
}

func spkiB64(pub *rsa.PublicKey) string {
	der, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		return ""
	}
	return base64.StdEncoding.EncodeToString(der)
}

func dirOf(p string) string {
	for i := len(p) - 1; i >= 0; i-- {
		if p[i] == '/' {
			return p[:i]
		}
	}
	return "."
}
