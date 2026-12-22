// ga-server: the Gundam Assemble server in Go — static files, access, history/sync, and the
// VS AI chain. Wiring only: everything lives in internal/*.
package main

import (
	"fmt"
	"hash/fnv"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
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

	// Remix shown on the title screen ("v2.0-xxxxxx Fork ...", user 2026-12-20: 6-char commit, no
	// date): CodeVersion is bumped manually in this file per release. The hash of the served
	// client files travels separately (ClientHash) — a JS-only deploy still shifts it, so stale
	// tabs self-heal, but the label stays short and readable.
	remix := CodeVersion + "-" + gitShort(cfg.RepoDir())
	client := clientHash(cfg.StaticDir)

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
		"tokenme":         ai.TokenMe{},
		"openrouter-play": ai.OpenRouter{Play: true},
		"openrouter":      ai.OpenRouter{},
		"claude-code":     ai.ClaudeCode{Bin: cfg.ClaudeBin, Home: homeDir()},
	}
	chain := ai.NewChain(files, providers, ai.Ollama{URL: cfg.OllamaURL, Ctx: cfg.OllamaCtx, MaxOut: cfg.OllamaMaxOut, Model: "qwen3.5:9b"}, cfg.ClaudeBin, homeDir())
	chain.MarkOrphans(port)

	catalog := ai.NewCatalog(cfg.ModelsFile, cfg.AAFile)
	catalog.SetAADefaults(cfg.AADefaults)
	catalog.GameTokens = func() (float64, float64, bool) { return historyStore.TypicalGameTokens() }
	set := settings.New(cfg.SettingsFile, historyStore)
	chain.UseSettings(set)
	chain.RecentGamesFn = func(kind string) string {
		if kind != "squad" && kind != "pool" && kind != "pick" {
			return ""
		}
		return set.RecentGames(historyStore)
	}

	apiVer, apiDeprecated := readAPIVersions(cfg.APIVersionJS)
	srv := &httpapi.Server{
		Cfg: cfg, Access: accessStore, History: historyStore, E2EE: keys, Chain: chain,
		Catalog: catalog, Pod: port, APIVer: apiVer,
		APIOld: map[int]time.Time{}, APIDeprecated: apiDeprecated, Remix: remix, ClientHash: client, StaticDir: cfg.RepoDir(),
	}

	mux := http.NewServeMux()
	mux.Handle("/", srv)

	fmt.Println(time.Now().Format("15:04:05"), "ga-server (Go) listening on :"+port, "remix", remix, "client", client)
	if err := http.ListenAndServe("0.0.0.0:"+port, mux); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// CodeVersion: bump per release. Shows in the title screen next to the commit hash.
const CodeVersion = "v2.0"

// gitShort: the 6-char commit hash of the repo the server serves — the remix is "v2.0-<hash>",
// no date (user 2026-12-20).
func gitShort(repoDir string) string {
	out, err := exec.Command("git", "-C", repoDir, "log", "-1", "--format=%h").Output()
	if err != nil {
		return "unknown"
	}
	h := strings.TrimSpace(string(out))
	if len(h) > 6 {
		h = h[:6]
	}
	return h
}

// clientHash: FNV-1a over the relative path, size and mtime of every served .js/.html/.css file,
// so a JS-only deploy (no binary change, same commit) still shifts the remix and the stale-tab
// self-heal (probe → reload) kicks in like a full deploy does.
func clientHash(staticDir string) string {
	h := fnv.New64a()
	_ = filepath.Walk(staticDir, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return nil
		}
		ext := filepath.Ext(path)
		if ext != ".js" && ext != ".html" && ext != ".css" {
			return nil
		}
		fmt.Fprintf(h, "%s:%d:%d;", path, info.Size(), info.ModTime().UnixNano())
		return nil
	})
	return fmt.Sprintf("%08x", h.Sum64()&0xffffffff)
}

func homeDir() string {
	h, _ := os.UserHomeDir()
	return h
}

// readAPIVersions: (current, deprecated set) from api-version.js — one place shared with the page.
func readAPIVersions(path string) (int, map[int]bool) {
	b, err := os.ReadFile(path)
	if err != nil {
		return 1, nil
	}
	v := 1
	if m := regexpAPI.FindStringSubmatch(string(b)); len(m) >= 2 {
		if n, err := strconv.Atoi(m[1]); err == nil {
			v = n
		}
	}
	deprecated := map[int]bool{}
	if m := regexpAPIDeprecated.FindStringSubmatch(string(b)); len(m) >= 2 {
		for _, part := range strings.Split(m[1], ",") {
			if n, err := strconv.Atoi(strings.TrimSpace(part)); err == nil {
				deprecated[n] = true
			}
		}
	}
	return v, deprecated
}

// readAPIVersion: (current) from api-version.js — one place shared with the page.
func readAPIVersion(path string) int {
	v, _ := readAPIVersions(path)
	return v
}

var regexpAPI = regexp.MustCompile(`GA_API_VERSION = (\d+)`)
var regexpAPIDeprecated = regexp.MustCompile(`GA_API_DEPRECATED = \[([\d, ]*)\]`)
