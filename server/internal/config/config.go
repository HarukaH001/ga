// Package config: every path, env override and tunable in one struct (the Go twin of the
// constants at the top of remote_server.py).
package config

import (
	"os"
	"path/filepath"
	"strconv"
)

type Config struct {
	// dirs / files (same defaults as the Python server; same env overrides)
	GamesDir     string // ~/.config/ga-games        (match_history.GAMES_DIR)
	DBFile       string // ~/.config/ga-games/ga.sqlite3
	AccessFile   string // ~/.config/ga-access.json  (GA_ACCESS_FILE)
	SettingsFile string // ~/.config/ga-player.json
	TokenFile    string // ~/.config/ga-player.env   (GA_TOKEN_FILE) provider keys, mode 600
	E2EEKey      string // ~/.config/ga-e2ee-key.pem
	AIStateFile  string // ~/.config/ga-ai-state.json  plan/note/usage across restarts
	AINowFile    string // ~/.config/ga-ai-now.json    who is thinking now, shared by both pods
	JobsDir      string // ~/.config/ga-ai-jobs        async decision files, shared by both pods
	Playbook     string // ~/.config/ga-claude-playbook.md
	UsageLog     string // ~/.config/ga-claude-usage.log
	DecisionLog  string // ~/.config/ga-claude-decisions.log
	AuditLog     string // ~/.config/ga-ai-audit.jsonl
	UsageLedger  string // ~/.config/ga-usage.jsonl
	ModelsFile   string // ~/.config/ga-models.json
	AAFile       string // ~/.config/ga-aa.json
	AADefaults   string // repo aa-defaults.json
	APIVersionJS string // repo api-version.js
	StaticDir    string // where index.html lives (repo root)

	// env
	OwnerEmail     string // GA_OWNER_EMAIL
	GoogleClientID string // GA_GOOGLE_CLIENT_ID
	PublicURL      string // GA_PUBLIC_URL
	ClaudeBin      string // CLAUDE_BIN
	ClaudeModel    string // CLAUDE_MODEL
	ClaudeEffort   string // CLAUDE_EFFORT
	OllamaURL      string // OLLAMA_URL
	OllamaCtx      int    // OLLAMA_CTX
	OllamaMaxOut   int    // OLLAMA_MAX_OUT
}

func (c *Config) RepoDir() string { return filepath.Dir(c.APIVersionJS) }

func Load() *Config {
	home, _ := os.UserHomeDir()
	cfgDir := filepath.Join(home, ".config")
	repo := func() string {
		if wd, err := os.Getwd(); err == nil {
			return wd
		}
		return "."
	}
	apiJS := os.Getenv("GA_API_VERSION_JS")
	staticDir := os.Getenv("GA_STATIC_DIR")
	if staticDir == "" {
		if apiJS == "" {
			staticDir = repo()
		} else {
			staticDir = filepath.Dir(apiJS)
		}
	}
	if apiJS == "" {
		apiJS = filepath.Join(staticDir, "api-version.js")
	}
	aaDef := os.Getenv("GA_AA_DEFAULTS")
	if aaDef == "" {
		aaDef = filepath.Join(repo(), "aa-defaults.json")
	}
	atoi := func(k string, d int) int {
		if v, err := strconv.Atoi(os.Getenv(k)); err == nil {
			return v
		}
		return d
	}
	ollamaURL := os.Getenv("OLLAMA_URL")
	if ollamaURL == "" {
		ollamaURL = "http://10.0.4.7:11434"
	}
	gamesDir := envOr("GA_GAMES_DIR", filepath.Join(cfgDir, "ga-games"))
	return &Config{
		GamesDir:       gamesDir,
		DBFile:         filepath.Join(gamesDir, "ga.sqlite3"),
		AccessFile:     envOr("GA_ACCESS_FILE", filepath.Join(cfgDir, "ga-access.json")),
		SettingsFile:   filepath.Join(cfgDir, "ga-player.json"),
		TokenFile:      envOr("GA_TOKEN_FILE", filepath.Join(cfgDir, "ga-player.env")),
		E2EEKey:        envOr("GA_E2EE_KEY", filepath.Join(cfgDir, "ga-e2ee-key.pem")),
		AIStateFile:    filepath.Join(cfgDir, "ga-ai-state.json"),
		AINowFile:      filepath.Join(cfgDir, "ga-ai-now.json"),
		JobsDir:        filepath.Join(cfgDir, "ga-ai-jobs"),
		Playbook:       filepath.Join(cfgDir, "ga-claude-playbook.md"),
		UsageLog:       filepath.Join(cfgDir, "ga-claude-usage.log"),
		DecisionLog:    filepath.Join(cfgDir, "ga-claude-decisions.log"),
		AuditLog:       filepath.Join(cfgDir, "ga-ai-audit.jsonl"),
		UsageLedger:    filepath.Join(cfgDir, "ga-usage.jsonl"),
		ModelsFile:     filepath.Join(cfgDir, "ga-models.json"),
		AAFile:         filepath.Join(cfgDir, "ga-aa.json"),
		AADefaults:     aaDef,
		APIVersionJS:   apiJS,
		StaticDir:      staticDir,
		OwnerEmail:     os.Getenv("GA_OWNER_EMAIL"),
		GoogleClientID: os.Getenv("GA_GOOGLE_CLIENT_ID"),
		PublicURL:      os.Getenv("GA_PUBLIC_URL"),
		ClaudeBin:      envOr("CLAUDE_BIN", filepath.Join(home, ".local", "bin", "claude")),
		ClaudeModel:    os.Getenv("CLAUDE_MODEL"),
		ClaudeEffort:   os.Getenv("CLAUDE_EFFORT"),
		OllamaURL:      ollamaURL,
		OllamaCtx:      atoi("OLLAMA_CTX", 40960),
		OllamaMaxOut:   atoi("OLLAMA_MAX_OUT", 16384),
	}
}

func envOr(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
