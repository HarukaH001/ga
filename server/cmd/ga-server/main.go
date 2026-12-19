// ga-server: the Gundam Assemble server in Go — static files, access, history/sync, and the
// VS AI chain. Wiring only: everything lives in internal/*.
package main

import (
	"fmt"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/config"
	"github.com/HarukaH001/ga-hangar/server/internal/e2ee"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
	"github.com/HarukaH001/ga-hangar/server/internal/httpapi"
	"github.com/HarukaH001/ga-hangar/server/internal/settings"
	"regexp"
)

func main() {
	cfg := config.Load()
	port := "8092"
	if len(os.Args) > 1 {
		port = os.Args[1]
	}

	remix := "go-" + time.Now().Format("060102")
	if b, err := os.ReadFile(cfg.RepoDir() + "/.go-remix"); err == nil {
		remix = string(b)
	}

	accessStore := access.New(cfg.AccessFile)
	historyStore, err := history.New(cfg.GamesDir)
	if err != nil {
		fmt.Fprintln(os.Stderr, "history:", err)
		os.Exit(1)
	}
	keys, err := e2ee.New(cfg.E2EEKey)
	if err != nil {
		fmt.Fprintln(os.Stderr, "e2ee:", err)
		os.Exit(1)
	}

	files := ai.Files{
		State: cfg.AIStateFile, Now: cfg.AINowFile, JobsDir: cfg.JobsDir,
		Playbook: cfg.Playbook, UsageLog: cfg.UsageLog, DecisionLog: cfg.DecisionLog,
		AuditLog: cfg.AuditLog, Ledger: cfg.UsageLedger, TokenFile: cfg.TokenFile,
	}
	providers := map[string]ai.Provider{
		"anthropic":       ai.Anthropic{},
		"openai":          ai.OpenAI{},
		"gemini":          ai.Gemini{},
		"deepinfra":       ai.DeepInfra{},
		"openrouter-play": ai.OpenRouter{Play: true},
		"openrouter":      ai.OpenRouter{},
		"claude-code":     ai.ClaudeCode{Bin: cfg.ClaudeBin, Home: homeDir()},
	}
	chain := ai.NewChain(files, providers, ai.Ollama{URL: cfg.OllamaURL, Ctx: cfg.OllamaCtx, MaxOut: cfg.OllamaMaxOut, Model: "qwen3.5:9b"}, cfg.ClaudeBin, homeDir())
	chain.MarkOrphans(port)

	catalog := ai.NewCatalog(cfg.ModelsFile, cfg.AAFile)
	catalog.GameTokens = func() (float64, float64, bool) { return historyStore.TypicalGameTokens() }
	set := settings.New(cfg.SettingsFile, historyStore)
	chain.UseSettings(set)
	chain.RecentGamesFn = func(kind string) string {
		if kind != "squad" && kind != "pool" {
			return ""
		}
		return set.RecentGames(historyStore)
	}

	srv := &httpapi.Server{
		Cfg: cfg, Access: accessStore, History: historyStore, E2EE: keys, Chain: chain,
		Catalog: catalog, Pod: port, APIVer: readAPIVersion(cfg.APIVersionJS),
		APIOld: map[int]time.Time{}, Remix: remix, StaticDir: cfg.RepoDir(),
	}

	mux := http.NewServeMux()
	mux.Handle("/", srv)

	fmt.Println(time.Now().Format("15:04:05"), "ga-server (Go) listening on :"+port, "remix", remix)
	if err := http.ListenAndServe("0.0.0.0:"+port, mux); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func homeDir() string {
	h, _ := os.UserHomeDir()
	return h
}

// readAPIVersion: (current) from api-version.js — one place shared with the page.
func readAPIVersion(path string) int {
	b, err := os.ReadFile(path)
	if err != nil {
		return 1
	}
	re := regexpAPI.FindStringSubmatch(string(b))
	if len(re) < 2 {
		return 1
	}
	v, _ := strconv.Atoi(re[1])
	return v
}

var regexpAPI = regexp.MustCompile(`GA_API_VERSION = (\d+)`)
