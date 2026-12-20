package config

// Tests for Load(): every default matches the Python twin's constants, and every
// GA_* / CLAUDE_* / OLLAMA_* env override lands in the right struct field.

import (
	"os"
	"path/filepath"
	"testing"
)

// cleanEnv blanks every env var Load() reads so defaults are deterministic, and points
// os.UserHomeDir at a temp home (both spellings: $HOME on unix, $USERPROFILE on Windows).
func cleanEnv(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	for _, k := range []string{
		"GA_GAMES_DIR", "GA_ACCESS_FILE", "GA_TOKEN_FILE", "GA_E2EE_KEY", "GA_AA_DEFAULTS",
		"GA_API_VERSION_JS", "GA_STATIC_DIR", "GA_OWNER_EMAIL", "GA_GOOGLE_CLIENT_ID", "GA_PUBLIC_URL",
		"CLAUDE_BIN", "CLAUDE_MODEL", "CLAUDE_EFFORT", "OLLAMA_URL", "OLLAMA_CTX", "OLLAMA_MAX_OUT",
	} {
		t.Setenv(k, "")
	}
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	return home
}

// TestLoadDefaults: with a clean env every path hangs off ~/.config and the repo-relative
// files point at the current working directory (the test binary runs in the package dir).
func TestLoadDefaults(t *testing.T) {
	home := cleanEnv(t)
	cfgDir := filepath.Join(home, ".config")
	wd, err := os.Getwd() // Load()'s repo() fallback: same cwd the test binary has
	if err != nil {
		t.Fatal(err)
	}
	c := Load()
	checks := []struct {
		name, got, want string
	}{
		{"GamesDir", c.GamesDir, filepath.Join(cfgDir, "ga-games")},
		{"DBFile", c.DBFile, filepath.Join(cfgDir, "ga-games", "ga.sqlite3")},
		{"AccessFile", c.AccessFile, filepath.Join(cfgDir, "ga-access.json")},
		{"SettingsFile", c.SettingsFile, filepath.Join(cfgDir, "ga-player.json")},
		{"TokenFile", c.TokenFile, filepath.Join(cfgDir, "ga-player.env")},
		{"E2EEKey", c.E2EEKey, filepath.Join(cfgDir, "ga-e2ee-key.pem")},
		{"AIStateFile", c.AIStateFile, filepath.Join(cfgDir, "ga-ai-state.json")},
		{"AINowFile", c.AINowFile, filepath.Join(cfgDir, "ga-ai-now.json")},
		{"JobsDir", c.JobsDir, filepath.Join(cfgDir, "ga-ai-jobs")},
		{"Playbook", c.Playbook, filepath.Join(cfgDir, "ga-claude-playbook.md")},
		{"UsageLog", c.UsageLog, filepath.Join(cfgDir, "ga-claude-usage.log")},
		{"DecisionLog", c.DecisionLog, filepath.Join(cfgDir, "ga-claude-decisions.log")},
		{"AuditLog", c.AuditLog, filepath.Join(cfgDir, "ga-ai-audit.jsonl")},
		{"UsageLedger", c.UsageLedger, filepath.Join(cfgDir, "ga-usage.jsonl")},
		{"ModelsFile", c.ModelsFile, filepath.Join(cfgDir, "ga-models.json")},
		{"AAFile", c.AAFile, filepath.Join(cfgDir, "ga-aa.json")},
		{"AADefaults", c.AADefaults, filepath.Join(wd, "aa-defaults.json")},
		{"APIVersionJS", c.APIVersionJS, filepath.Join(wd, "api-version.js")},
		{"ClaudeBin", c.ClaudeBin, filepath.Join(home, ".local", "bin", "claude")},
		{"OllamaURL", c.OllamaURL, "http://10.0.4.7:11434"},
	}
	for _, ck := range checks {
		if ck.got != ck.want {
			t.Errorf("%s = %q, want %q", ck.name, ck.got, ck.want)
		}
	}
	if c.OllamaCtx != 40960 {
		t.Errorf("OllamaCtx = %d, want 40960", c.OllamaCtx)
	}
	if c.OllamaMaxOut != 16384 {
		t.Errorf("OllamaMaxOut = %d, want 16384", c.OllamaMaxOut)
	}
	for _, k := range []string{"OwnerEmail", "GoogleClientID", "PublicURL", "ClaudeModel", "ClaudeEffort"} {
		if v := map[string]string{
			"OwnerEmail": c.OwnerEmail, "GoogleClientID": c.GoogleClientID, "PublicURL": c.PublicURL,
			"ClaudeModel": c.ClaudeModel, "ClaudeEffort": c.ClaudeEffort,
		}[k]; v != "" {
			t.Errorf("%s = %q, want empty with a clean env", k, v)
		}
	}
}

// TestLoadEnvOverrides: one case per env var the Go port must honor (same names as Python).
func TestLoadEnvOverrides(t *testing.T) {
	cases := []struct {
		name  string
		env   map[string]string
		check func(t *testing.T, c *Config)
	}{
		{"GA_GAMES_DIR moves the sqlite file too", map[string]string{"GA_GAMES_DIR": "/data/games"}, func(t *testing.T, c *Config) {
			if c.GamesDir != "/data/games" {
				t.Fatalf("GamesDir = %q", c.GamesDir)
			}
			if c.DBFile != "/data/games/ga.sqlite3" {
				t.Fatalf("DBFile = %q, want derived from GamesDir", c.DBFile)
			}
		}},
		{"GA_ACCESS_FILE", map[string]string{"GA_ACCESS_FILE": "/data/a.json"}, func(t *testing.T, c *Config) {
			if c.AccessFile != "/data/a.json" {
				t.Fatalf("AccessFile = %q", c.AccessFile)
			}
		}},
		{"GA_TOKEN_FILE", map[string]string{"GA_TOKEN_FILE": "/data/keys.env"}, func(t *testing.T, c *Config) {
			if c.TokenFile != "/data/keys.env" {
				t.Fatalf("TokenFile = %q", c.TokenFile)
			}
		}},
		{"GA_E2EE_KEY", map[string]string{"GA_E2EE_KEY": "/data/key.pem"}, func(t *testing.T, c *Config) {
			if c.E2EEKey != "/data/key.pem" {
				t.Fatalf("E2EEKey = %q", c.E2EEKey)
			}
		}},
		{"GA_AA_DEFAULTS", map[string]string{"GA_AA_DEFAULTS": "/data/aa.json"}, func(t *testing.T, c *Config) {
			if c.AADefaults != "/data/aa.json" {
				t.Fatalf("AADefaults = %q", c.AADefaults)
			}
		}},
		{"GA_STATIC_DIR alone implies api-version.js beside it", map[string]string{"GA_STATIC_DIR": "/srv/web"}, func(t *testing.T, c *Config) {
			if c.APIVersionJS != "/srv/web/api-version.js" {
				t.Fatalf("APIVersionJS = %q, want /srv/web/api-version.js", c.APIVersionJS)
			}
			if c.StaticDir != "/srv/web" { // clientHash(cfg.StaticDir) walks this — an empty value hashed nothing
				t.Fatalf("StaticDir = %q, want /srv/web", c.StaticDir)
			}
		}},
		{"GA_API_VERSION_JS wins over StaticDir", map[string]string{"GA_API_VERSION_JS": "/repo/web/api-version.js"}, func(t *testing.T, c *Config) {
			if c.APIVersionJS != "/repo/web/api-version.js" {
				t.Fatalf("APIVersionJS = %q", c.APIVersionJS)
			}
		}},
		{"both set: GA_API_VERSION_JS wins", map[string]string{"GA_STATIC_DIR": "/srv/static", "GA_API_VERSION_JS": "/repo/web/api-version.js"}, func(t *testing.T, c *Config) {
			if c.APIVersionJS != "/repo/web/api-version.js" {
				t.Fatalf("APIVersionJS = %q", c.APIVersionJS)
			}
		}},
		{"GA_OWNER_EMAIL / GA_GOOGLE_CLIENT_ID / GA_PUBLIC_URL", map[string]string{
			"GA_OWNER_EMAIL": "owner@example.com", "GA_GOOGLE_CLIENT_ID": "cid-123", "GA_PUBLIC_URL": "https://ga.example.com",
		}, func(t *testing.T, c *Config) {
			if c.OwnerEmail != "owner@example.com" || c.GoogleClientID != "cid-123" || c.PublicURL != "https://ga.example.com" {
				t.Fatalf("env block = %q/%q/%q", c.OwnerEmail, c.GoogleClientID, c.PublicURL)
			}
		}},
		{"CLAUDE_BIN / CLAUDE_MODEL / CLAUDE_EFFORT", map[string]string{
			"CLAUDE_BIN": "/usr/local/bin/claude", "CLAUDE_MODEL": "claude-haiku-5-5", "CLAUDE_EFFORT": "high",
		}, func(t *testing.T, c *Config) {
			if c.ClaudeBin != "/usr/local/bin/claude" || c.ClaudeModel != "claude-haiku-5-5" || c.ClaudeEffort != "high" {
				t.Fatalf("claude block = %q/%q/%q", c.ClaudeBin, c.ClaudeModel, c.ClaudeEffort)
			}
		}},
		{"OLLAMA_URL", map[string]string{"OLLAMA_URL": "http://127.0.0.1:11434"}, func(t *testing.T, c *Config) {
			if c.OllamaURL != "http://127.0.0.1:11434" {
				t.Fatalf("OllamaURL = %q", c.OllamaURL)
			}
		}},
		{"OLLAMA_CTX", map[string]string{"OLLAMA_CTX": "8192"}, func(t *testing.T, c *Config) {
			if c.OllamaCtx != 8192 {
				t.Fatalf("OllamaCtx = %d, want 8192", c.OllamaCtx)
			}
		}},
		{"OLLAMA_MAX_OUT", map[string]string{"OLLAMA_MAX_OUT": "2048"}, func(t *testing.T, c *Config) {
			if c.OllamaMaxOut != 2048 {
				t.Fatalf("OllamaMaxOut = %d, want 2048", c.OllamaMaxOut)
			}
		}},
		{"non-numeric counts keep the defaults", map[string]string{"OLLAMA_CTX": "abc", "OLLAMA_MAX_OUT": "12x"}, func(t *testing.T, c *Config) {
			if c.OllamaCtx != 40960 || c.OllamaMaxOut != 16384 {
				t.Fatalf("bad ints = %d/%d, want defaults 40960/16384", c.OllamaCtx, c.OllamaMaxOut)
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cleanEnv(t)
			for k, v := range tc.env {
				t.Setenv(k, v)
			}
			tc.check(t, Load())
		})
	}
}

// TestRepoDir: the repo dir is derived from api-version.js, nothing else.
func TestRepoDir(t *testing.T) {
	cleanEnv(t)
	c := Load()
	if c.RepoDir() != filepath.Dir(c.APIVersionJS) {
		t.Fatalf("RepoDir = %q, want dir of APIVersionJS %q", c.RepoDir(), filepath.Dir(c.APIVersionJS))
	}
	t.Setenv("GA_API_VERSION_JS", "/repo/web/api-version.js")
	c = Load()
	if c.RepoDir() != "/repo/web" {
		t.Fatalf("RepoDir after override = %q, want /repo/web", c.RepoDir())
	}
}
