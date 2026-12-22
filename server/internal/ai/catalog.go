package ai

// catalog.go: per-provider model lists with a day cache, the OpenRouter catalog for effort
// levels and prices, Artificial Analysis scores, and the per-game cost filter — the data
// behind SETTING > Agent setup. First-cut port: same endpoints, same cache files, same shapes.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type CatalogEntry struct {
	ID           string    `json:"id"`
	Efforts      []string  `json:"efforts"`
	WeightedCost *float64  `json:"weightedCost"`
	Price        []float64 `json:"price,omitempty"`
	AA           any       `json:"aa,omitempty"`
	GameCost     *float64  `json:"gameCost,omitempty"`
}

type Catalog struct {
	GameTokens func() (float64, float64, bool) // measured (input, output) millions per game; nil = constants
	mu         sync.Mutex
	path       string // ga-models.json
	aa         string // ga-aa.json
	aaDefaults string // aa-defaults.json (shipped slug aliases + default scores)
	aaFetch    bool   // SetAADefaults turns the daily leaderboard fetch on (main wires it; tests stay offline)
	http       *http.Client
	failed     map[string]time.Time // provider -> last failed model-list fetch (guarded by mu)
}

func NewCatalog(modelsPath, aaPath string) *Catalog {
	return &Catalog{path: modelsPath, aa: aaPath, http: &http.Client{Timeout: 30 * time.Second}}
}

// SetAADefaults: the shipped known-mappings file (slug aliases + default scores). Wiring it
// also turns the daily leaderboard fetch on — main calls this; tests never do.
func (c *Catalog) SetAADefaults(path string) {
	c.aaDefaults = path
	c.aaFetch = true
}

type cacheFile map[string]struct {
	At      int64          `json:"at"`
	Models  []string       `json:"models,omitempty"`
	Catalog []CatalogEntry `json:"catalog,omitempty"`
	V       int            `json:"v"`
}

func (c *Catalog) load() cacheFile {
	b, err := os.ReadFile(c.path)
	if err != nil {
		return cacheFile{}
	}
	var f cacheFile
	if json.Unmarshal(b, &f) == nil {
		return f
	}
	return cacheFile{}
}

func (c *Catalog) save(f cacheFile) {
	b, _ := json.Marshal(f)
	_ = os.WriteFile(c.path, b, 0o600)
}

// Models: {provider: [ids]} for every provider with a saved key; cached a day (Ollama: 5 min).
// Priced models above the $0.50/game budget are omitted here (normal PLAY/guest picks).
func (c *Catalog) Models(keys map[string]string) map[string][]string { return c.models(keys, true) }

// ModelsAll: the same provider/model lists without the per-game cost cap, for the owner's
// final-fallback picker (a last resort may be pricier; weak models are still rejected later).
func (c *Catalog) ModelsAll(keys map[string]string) map[string][]string { return c.models(keys, false) }

func (c *Catalog) models(keys map[string]string, costCap bool) map[string][]string {
	c.mu.Lock()
	defer c.mu.Unlock()
	cache := c.load()
	out := map[string][]string{}
	changed := false
	for _, p := range []string{"claude-code", "anthropic", "openai", "gemini", "deepinfra", "tokenme", "openrouter-play", "ollama", "openrouter"} {
		env := ""
		for _, ps := range providerOrder {
			if ps.Name == p {
				env = ps.Env
			}
		}
		key := keys[env]
		if key == "" {
			continue
		}
		hit := cache[p]
		fresh := false
		ttl := int64(86400)
		if p == "ollama" {
			ttl = 300
		}
		// staleness per provider, like the Python server: openrouter/deepinfra/openrouter-play
		// cache their catalog (not models) — checking models would refetch live on EVERY status
		// poll and hang the whole UI (user 2026-12-20).
		stale := hit.V != 4 || time.Now().Unix()-hit.At > ttl
		switch p {
		case "openrouter", "deepinfra", "openrouter-play":
			stale = stale || len(hit.Catalog) == 0
		default:
			stale = stale || len(hit.Models) == 0
		}
		// every status call comes through here: an unreachable provider (sleeping Ollama host, dead
		// key) must not be retried on each one, the AI switch popup waited out the 30 s timeout.
		if stale && time.Since(c.failed[p]) > 5*time.Minute {
			res, err := c.fetchModels(p, key)
			if err != nil {
				if c.failed == nil {
					c.failed = map[string]time.Time{}
				}
				c.failed[p] = time.Now()
			}
			if err == nil && res != nil {
				if p == "openrouter" {
					hit.Catalog = res.entries
				} else if p == "deepinfra" || p == "openrouter-play" {
					hit.Catalog = res.entries
					hit.Models = entryIDs(res.entries)
				} else {
					hit.Models = res.ids
				}
				hit.At = time.Now().Unix()
				hit.V = 4
				fresh = true
			}
			cache[p] = hit // persist the refetch (was missing: every restart refetched and the file could end up empty)
		}
		if fresh {
			changed = true
		}
		// never emit null: the page does ms.filter(...) on every value (Python gave [] too)
		if p == "deepinfra" || p == "openrouter-play" {
			out[p] = entryIDs(hit.Catalog)
		} else if p == "tokenme" { // aggregator: brands' versions are not comparable, so keep every chat id
			out[p] = append([]string{}, hit.Models...)
			sort.Strings(out[p])
		} else if p != "openrouter" {
			out[p] = latestOnly(hit.Models)
		} else {
			out[p] = []string{}
		}
	}
	if changed {
		c.save(cache)
	}
	// cost/aa enrichment per provider from its own catalog or the openrouter one
	orCatalog := cache["openrouter"].Catalog
	for p, ids := range out {
		if p == "openrouter" {
			out[p] = []string{}
			continue
		}
		entries := withCost(c, p, c.catalogFor(p, ids, cache[p].Catalog, orCatalog))
		out2 := []string{}
		for _, e := range entries {
			if costCap && e.GameCost != nil && *e.GameCost > 0.50 { // $5 must buy 10 games (user rule 2026-12-18)
				continue
			}
			out2 = append(out2, e.ID)
		}
		out[p] = out2
	}
	return out
}

func entryIDs(entries []CatalogEntry) []string {
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		out = append(out, e.ID)
	}
	return out
}

func (c *Catalog) catalogFor(provider string, ids []string, own []CatalogEntry, orCatalog []CatalogEntry) []CatalogEntry {
	if len(own) > 0 {
		return withCost(c, provider, own)
	}
	byID := map[string]CatalogEntry{}
	for _, e := range orCatalog {
		byID[normID(e.ID)] = e
	}
	out := []CatalogEntry{}
	for _, id := range ids {
		e, ok := byID[normID(id)]
		if !ok {
			efforts := []string{"low", "medium", "high"}
			if provider == "claude-code" {
				efforts = []string{"low", "medium", "high", "xhigh", "max"}
			}
			out = append(out, CatalogEntry{ID: id, Efforts: efforts})
			continue
		}
		e.ID = id
		out = append(out, e)
	}
	if provider == "tokenme" { // flat monthly quota: OpenRouter's per-token prices do not apply
		for i := range out {
			out[i].Price = nil
			out[i].GameCost = nil
		}
	}
	return withCost(c, "", out)
}

func withCost(c *Catalog, provider string, entries []CatalogEntry) []CatalogEntry {
	ti, to := 0.6, 0.4
	if c != nil && c.GameTokens != nil {
		if a, b, ok := c.GameTokens(); ok {
			ti, to = a, b
		}
	}
	var aa map[string]map[string]any
	if c != nil {
		aa = c.aaScores()
	}
	for i := range entries {
		if entries[i].Price != nil && len(entries[i].Price) >= 2 {
			gc := entries[i].Price[0]*ti + entries[i].Price[1]*to
			entries[i].GameCost = &gc
		}
		if aa != nil {
			if slug, ok := c.aaSlug(provider, entries[i].ID, aa); ok {
				entries[i].AA = aa[slug]
			}
		}
	}
	return entries
}

func normID(id string) string {
	s := strings.SplitN(id, "/", 2)
	base := id
	if len(s) == 2 {
		base = s[1]
	}
	return strings.ToLower(strings.ReplaceAll(base, ".", "-"))
}

type fetchResult struct {
	ids     []string
	entries []CatalogEntry
}

func (c *Catalog) fetchModels(provider, key string) (*fetchResult, error) {
	get := func(url2 string, headers map[string]string) (map[string]any, error) {
		ctx := context.Background()
		if provider == "ollama" { // on the LAN: answers at once or is asleep
			var cancel context.CancelFunc
			ctx, cancel = context.WithTimeout(ctx, 3*time.Second)
			defer cancel()
		}
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url2, nil)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		resp, err := c.http.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 400 {
			return nil, errors.New("HTTP " + resp.Status)
		}
		var m map[string]any
		return m, json.NewDecoder(resp.Body).Decode(&m)
	}
	switch provider {
	case "claude-code":
		return &fetchResult{ids: []string{"haiku", "sonnet", "opus"}}, nil
	case "openrouter":
		q := url.Values{"sort": {"pricing-low-to-high"}, "min_price": {"0.000001"}, "endpoints": {"/api/v1/chat/completions"}}
		m, err := get("https://openrouter.ai/api/v1/models?"+q.Encode(), map[string]string{"Authorization": "Bearer " + key})
		if err != nil {
			return nil, err
		}
		data, _ := m["data"].([]any)
		var out []CatalogEntry
		for _, d := range data {
			dm, _ := d.(map[string]any)
			id, _ := dm["id"].(string)
			if id == "" || strings.HasPrefix(id, "~") {
				continue
			}
			pr, _ := dm["pricing"].(map[string]any)
			pin, pout := priceF(pr["prompt"]), priceF(pr["completion"])
			if pin <= 0 || pout <= 0 {
				continue
			}
			eff := orEfforts(dm["reasoning"])
			if len(eff) == 0 {
				continue
			}
			out = append(out, CatalogEntry{ID: id, Efforts: eff, WeightedCost: ptr(pin + 3*pout), Price: []float64{pin * 1e6, pout * 1e6, pin * 1e6}})
		}
		sort.Slice(out, func(i, j int) bool { return costOf(out[i]) < costOf(out[j]) })
		return &fetchResult{entries: out}, nil
	case "openrouter-play":
		res, err := c.fetchModels("openrouter", key)
		if err != nil {
			return nil, err
		}
		brands := regexp.MustCompile(`^(anthropic|openai|google|deepseek|qwen|z-ai|moonshotai|x-ai|mistralai|minimax|xiaomi)/`)
		skip := regexp.MustCompile(`(?i)preview|image|search|research|omni|mini|flashx|legal|customtools|multi-agent|cyber|-\d{8}|-\d{2}-\d{2}$|:`)
		var out []CatalogEntry
		for _, e := range res.entries {
			var efforts []string
			for _, x := range e.Efforts {
				if x != "none" {
					efforts = append(efforts, x)
				}
			}
			if len(efforts) == 0 || !brands.MatchString(e.ID) || skip.MatchString(e.ID) {
				continue
			}
			out = append(out, CatalogEntry{ID: e.ID, Efforts: efforts, WeightedCost: e.WeightedCost, Price: e.Price})
		}
		out = newestPerFamily(out)
		return &fetchResult{entries: out}, nil
	case "deepinfra":
		m, err := get("https://api.deepinfra.com/v1/openai/models", map[string]string{"Authorization": "Bearer " + key})
		if err != nil {
			return nil, err
		}
		data, _ := m["data"].([]any)
		skip := regexp.MustCompile(`(?i)lite|nano|guard|code|coder|exp|vision|gemma|-\d{4}$`)
		var out []CatalogEntry
		for _, d := range data {
			dm, _ := d.(map[string]any)
			id, _ := dm["id"].(string)
			md, _ := dm["metadata"].(map[string]any)
			tags := toStrSlice(md["tags"])
			if !has(tags, "chat") || !has(tags, "reasoning") || skip.MatchString(id) {
				continue
			}
			pr, _ := md["pricing"].(map[string]any)
			pin, pout, pcache := priceF(pr["input_tokens"]), priceF(pr["output_tokens"]), priceF(pr["cache_read_tokens"])
			if pout == 0 {
				continue
			}
			efforts := []string{"low", "medium", "high"}
			if !has(tags, "reasoning_effort") {
				efforts = nil
			}
			wc := (pin + 3*pout) / 1e6
			out = append(out, CatalogEntry{ID: id, Efforts: efforts, WeightedCost: &wc, Price: []float64{pin, pout, pcache}})
		}
		out = newestPerFamily(out)
		return &fetchResult{entries: out}, nil
	case "tokenme":
		// OpenAI-compatible gateway: GET /models lists the ids this key may use (same shape as OpenAI's).
		m, err := get(tokenMeBase+"/models", map[string]string{"Authorization": "Bearer " + key})
		if err != nil {
			return nil, err
		}
		skip := regexp.MustCompile(`(?i)embed|audio|tts|image|imagen|whisper|transcribe|moderation|realtime`)
		seen := map[string]bool{}
		var ids []string
		for _, id := range modelNames(m["data"], "id") {
			if id != "" && !skip.MatchString(id) && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
		return &fetchResult{ids: ids}, nil
	case "anthropic":
		m, err := get("https://api.anthropic.com/v1/models?limit=1000", map[string]string{"x-api-key": key, "anthropic-version": "2023-06-01"})
		if err != nil {
			return nil, err
		}
		return &fetchResult{ids: modelNames(m["data"], "id")}, nil
	case "openai":
		m, err := get("https://api.openai.com/v1/models", map[string]string{"authorization": "Bearer " + key})
		if err != nil {
			return nil, err
		}
		var ids []string
		skip := regexp.MustCompile(`audio|realtime|tts|image|transcribe|search|embed|instruct`)
		for _, id := range modelNames(m["data"], "id") {
			if strings.HasPrefix(id, "gpt-") && !skip.MatchString(id) {
				ids = append(ids, id)
			}
		}
		return &fetchResult{ids: ids}, nil
	case "gemini":
		m, err := get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", map[string]string{"x-goog-api-key": key})
		if err != nil {
			return nil, err
		}
		var ids []string
		for _, id := range modelNames(m["models"], "name") {
			if strings.HasPrefix(id, "models/gemini-") {
				ids = append(ids, strings.SplitN(id, "/", 2)[1])
			}
		}
		return &fetchResult{ids: ids}, nil
	case "ollama":
		m, err := get(strings.TrimRight(key, "/")+"/api/tags", nil)
		if err != nil {
			return nil, err
		}
		models, _ := m["models"].([]any)
		var ids []string
		for _, mm := range models {
			mm2, _ := mm.(map[string]any)
			id := toString(mm2["model"])
			if id == "" {
				id = toString(mm2["name"])
			}
			ids = append(ids, id)
		}
		return &fetchResult{ids: ids}, nil
	}
	return nil, errors.New("unknown provider")
}

func orEfforts(r any) []string {
	m, ok := r.(map[string]any)
	if !ok {
		return nil
	}
	order := []string{"none", "minimal", "low", "medium", "high", "xhigh"}
	sup, has := m["supported_efforts"].([]any)
	levels := map[string]bool{}
	if !has {
		for _, e := range order[:6] { // the twin offers EFFORT_ORDER[:6] when the catalog says nothing (xhigh included)
			levels[e] = true
		}
	} else {
		for _, s := range sup {
			if s, ok := s.(string); ok {
				levels[s] = true
			}
		}
	}
	if mandatory, _ := m["mandatory"].(bool); mandatory {
		delete(levels, "none")
	}
	var out []string
	for _, e := range order {
		if levels[e] {
			out = append(out, e)
		}
	}
	return out
}

func newestPerFamily(entries []CatalogEntry) []CatalogEntry {
	fams := map[string]CatalogEntry{}
	famVer := map[string][2]int{}
	re := regexp.MustCompile(`(?i)preview|exp|latest|\d{8}|\d{4}-\d{2}-\d{2}`)
	for _, e := range entries {
		if re.MatchString(e.ID) {
			continue
		}
		parts := strings.FieldsFunc(e.ID, func(r rune) bool { return r == '-' || r == '.' })
		var ver [2]int
		var famParts []string
		for _, p := range parts {
			if n := digits(p); n >= 0 && len(p) <= 2 {
				if ver[0] == 0 {
					ver[0] = n
				} else if ver[1] == 0 {
					ver[1] = n
				}
			} else {
				famParts = append(famParts, p)
			}
		}
		fam := strings.Join(famParts, "-")
		if _, ok := fams[fam]; !ok || verGT(ver, famVer[fam]) {
			fams[fam] = e
			famVer[fam] = ver
		}
	}
	out := []CatalogEntry{}
	for _, e := range fams {
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool { return costOf(out[i]) < costOf(out[j]) })
	return out
}

func verGT(a, b [2]int) bool {
	if a[0] != b[0] {
		return a[0] > b[0]
	}
	return a[1] > b[1]
}

func digits(s string) int {
	n := 0
	ok := false
	for _, r := range s {
		if r < '0' || r > '9' {
			return -1
		}
		n = n*10 + int(r-'0')
		ok = true
	}
	if !ok {
		return -1
	}
	return n
}

func costOf(e CatalogEntry) float64 {
	if e.WeightedCost != nil {
		return *e.WeightedCost
	}
	return 1e9
}

func priceF(v any) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case string: // OpenRouter sends prices as strings ("0.000000042")
		if f, err := strconv.ParseFloat(x, 64); err == nil {
			return f
		}
	}
	return 0
}

func toStrSlice(v any) []string {
	a, _ := v.([]any)
	var out []string
	for _, x := range a {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func has(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func modelNames(data any, field string) []string {
	a, _ := data.([]any)
	var out []string
	for _, d := range a {
		m, _ := d.(map[string]any)
		if s, ok := m[field].(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func ptr(f float64) *float64 { return &f }

// latestOnly: the newest chat model of each family, specialised models dropped.
var specialRE = regexp.MustCompile(`(?i)(^|[-.])(tts|audio|native|realtime|transcribe|image|imagen|veo|lyria|embed\w*|search|instruct|robotics|computer|live|aqa|learnlm|gemma|codex|deep|research|moderation|dall|whisper|sora)([-.]|$)`)

// latestOnly: the newest chat model of each family, specialised models dropped — and dated
// snapshots, previews and -latest aliases (the twin drops them BEFORE grouping; if that empties
// everything, it falls back to every non-special id).
var datedRE = regexp.MustCompile(`preview|exp|latest|\d{8}|\d{4}-\d{2}-\d{2}`)

func latestOnly(ids []string) []string {
	type famEntry struct {
		ver [2]int
		id  string
	}
	fams := map[string]famEntry{}
	var order []string
	for _, id := range ids {
		if specialRE.MatchString(id) || datedRE.MatchString(id) {
			continue
		}
		parts := strings.FieldsFunc(id, func(r rune) bool { return r == '-' || r == '.' })
		var ver [2]int
		var famParts []string
		for _, p := range parts {
			if n := digits(p); n >= 0 && len(p) <= 2 {
				if ver[0] == 0 {
					ver[0] = n
				} else if ver[1] == 0 {
					ver[1] = n
				}
			} else {
				famParts = append(famParts, p)
			}
		}
		fam := strings.Join(famParts, "-")
		if _, ok := fams[fam]; !ok {
			order = append(order, fam)
		}
		if cur, ok := fams[fam]; !ok || verGT(ver, cur.ver) {
			fams[fam] = famEntry{ver, id}
		}
	}
	var topVer [2]int
	for _, f := range fams {
		if verGT(f.ver, topVer) {
			topVer = f.ver
		}
	}
	if len(fams) == 0 { // every id was dated/special: keep all non-special ids (the twin's fallback)
		out := []string{}
		for _, id := range ids {
			if !specialRE.MatchString(id) {
				out = append(out, id)
			}
		}
		sort.Strings(out)
		return out
	}
	// within one major version of the provider's newest (the twin's docstring: a whole major
	// version behind is dropped — num()'s .9 edge would keep a 4.9 beside a 5.5, but that
	// contradicts the docstring; the stricter major-gate is the intended rule)
	out := []string{}
	for _, fam := range order {
		f := fams[fam]
		if f.ver[0] >= topVer[0] {
			out = append(out, f.id)
		}
	}
	sort.Strings(out)
	return out
}

// Public: {provider: [{id, efforts, weightedCost, price, gameCost}]} for the SETTING screens.
func (c *Catalog) Public() map[string][]CatalogEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	f := c.load()
	out := map[string][]CatalogEntry{}
	for p, hit := range f {
		if len(hit.Catalog) > 0 {
			out[p] = withCost(c, p, hit.Catalog)
		}
	}
	return out
}

// Cheapest: the cheapest entry with an effort for a provider.
func (c *Catalog) Cheapest(provider string) *CatalogEntry {
	entries := c.Public()[provider]
	if len(entries) == 0 {
		return nil
	}
	best := entries[0]
	for _, e := range entries[1:] {
		if costOf(e) < costOf(best) {
			best = e
		}
	}
	return &best
}

// ProbeKey: fetch the provider's models with this key (proves it works); returns the ids.
func (c *Catalog) ProbeKey(provider, key string) ([]string, error) {
	res, err := c.fetchModels(provider, key)
	if err != nil {
		return nil, err
	}
	if res.ids != nil {
		return res.ids, nil
	}
	return entryIDs(res.entries), nil
}

// Refresh: drop the cached list for a provider and refetch with the new key.
func (c *Catalog) Refresh(provider, key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	f := c.load()
	delete(f, provider)
	delete(c.failed, provider)
	c.save(f)
	_ = key
}

// --- Artificial Analysis scores (the twin's fetch_aa / aa_scores, remote_server.py:645) ---

// fetchAA: the AA leaderboard page embeds its data (the API needs a sign-up key) — pull every
// model object out of the embedded JSON. If the page changes shape this returns {} and the
// PLAY note simply shows no score.
func (c *Catalog) fetchAA() map[string]map[string]any {
	req, _ := http.NewRequest(http.MethodGet, "https://artificialanalysis.ai/leaderboards/models?deprecation=all", nil)
	req.Header.Set("user-agent", "Mozilla/5.0")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	page, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil
	}
	src := strings.ReplaceAll(string(page), `\"`, `"`)
	re := regexp.MustCompile(`\{"id":"[0-9a-f-]{36}","release":\{"slug":"`)
	out := map[string]map[string]any{}
	for _, m := range re.FindAllStringIndex(src, -1) {
		var o map[string]any
		if json.NewDecoder(bytes.NewReader([]byte(src[m[0]:]))).Decode(&o) != nil {
			continue
		}
		ii, iiOK := o["intelligenceIndex"].(float64)
		tps, tpsOK := o["outputSpeed"].(float64)
		if !iiOK && !tpsOK {
			continue
		}
		rel, _ := o["release"].(map[string]any)
		slug, _ := rel["slug"].(string)
		if slug == "" {
			continue
		}
		effort := "default"
		if s, ok := o["suffix"].(string); ok && s != "" {
			effort = strings.ToLower(s)
		}
		if out[slug] == nil {
			out[slug] = map[string]any{}
		}
		v := []any{nil, nil}
		if iiOK {
			v[0] = math.Round(ii*10) / 10
		}
		if tpsOK {
			v[1] = math.Round(tps)
		}
		out[slug][effort] = v
	}
	return out
}

// aaScores: fetchAA() cached a day in the AA file; a failed fetch keeps the old data and waits a
// day too (nothing yet: retry hourly). A fresh fetch wins per model over the shipped defaults.
// AA labels some efforts "medium, default fallback": keep the effort word, or the PLAY note
// never matches the chosen effort.
func (c *Catalog) aaScores() map[string]map[string]any {
	cache := struct {
		At     int64                     `json:"at"`
		Models map[string]map[string]any `json:"models,omitempty"`
		Error  string                    `json:"error,omitempty"`
	}{}
	if b, err := os.ReadFile(c.aa); err == nil {
		_ = json.Unmarshal(b, &cache)
	}
	ttl := int64(86400)
	if len(cache.Models) == 0 {
		ttl = 3600 // nothing yet: retry hourly, not daily
	}
	if c.aaFetch && time.Now().Unix()-cache.At > ttl {
		if fetched := c.fetchAA(); len(fetched) > 0 {
			cache.Models = fetched
			cache.Error = ""
		} else if cache.Error == "" {
			cache.Error = "leaderboard page shape changed or unreachable"
		}
		cache.At = time.Now().Unix()
		if b, err := json.Marshal(cache); err == nil {
			_ = os.WriteFile(c.aa, b, 0o600)
		}
	}
	merged := map[string]map[string]any{}
	var defaults struct {
		Models map[string]map[string]any `json:"models"`
	}
	if c.aaDefaults != "" {
		if b, err := os.ReadFile(c.aaDefaults); err == nil {
			_ = json.Unmarshal(b, &defaults)
		}
	}
	for m, e := range defaults.Models {
		merged[m] = e
	}
	for m, e := range cache.Models {
		merged[m] = e
	}
	for m, e := range merged {
		if e == nil {
			continue
		}
		fixed := make(map[string]any, len(e))
		for k, v := range e {
			fixed[strings.Split(k, ",")[0]] = v
		}
		merged[m] = fixed
	}
	return merged
}

// aaSlug: our model id -> the AA slug — qwen/qwen4-35b-a3b -> qwen4-35b-a3b,
// claude-haiku-5.5 -> claude-haiku-5-5; claude-code aliases (haiku/sonnet/opus) resolve to the
// newest claude-<alias>-N-N it lists. Loose compare drops -0/-next/-preview segments
// (mistral-5-0-flash ~ mistral-5-flash, qwen3-8-flash-next ~ qwen3-8-flash).
func (c *Catalog) aaSlug(provider, mid string, aa map[string]map[string]any) (string, bool) {
	s := mid
	if i := strings.LastIndex(s, "/"); i >= 0 {
		s = s[i+1:]
	}
	s = strings.ToLower(strings.ReplaceAll(s, ".", "-"))
	var defaults struct {
		Alias map[string]string `json:"alias"`
	}
	if c.aaDefaults != "" {
		if b, err := os.ReadFile(c.aaDefaults); err == nil {
			_ = json.Unmarshal(b, &defaults)
		}
	}
	if a, ok := defaults.Alias[s]; ok {
		s = a
	}
	if provider == "claude-code" {
		re := regexp.MustCompile(`^claude-` + regexp.QuoteMeta(s) + `-\d+(-\d+)?$`)
		best := ""
		for k := range aa {
			if re.MatchString(k) && aaNewer(k, best) {
				best = k
			}
		}
		if best != "" {
			return best, true
		}
		return "", false
	}
	if _, ok := aa[s]; ok {
		return s, true
	}
	loose := func(k string) string {
		segs := strings.Split(k, "-")
		out := segs[:1]
		for _, seg := range segs[1:] {
			if seg == "0" || seg == "next" || seg == "preview" {
				continue
			}
			out = append(out, seg)
		}
		return strings.Join(out, "-")
	}
	for k := range aa {
		if loose(k) == loose(s) {
			return k, true
		}
	}
	return "", false
}

// aaDigits: every number in the slug, in order — the newest-snapshot comparison (the twin's
// max by [int(x) for x in re.findall(r"\d+", k)]).
func aaDigits(s string) []int {
	var out []int
	for _, m := range regexp.MustCompile(`\d+`).FindAllString(s, -1) {
		n, _ := strconv.Atoi(m)
		out = append(out, n)
	}
	return out
}

// aaNewer: k's number sequence compares greater than best's (best == "" means nothing yet).
func aaNewer(k, best string) bool {
	if best == "" {
		return true
	}
	dk, db := aaDigits(k), aaDigits(best)
	for i := 0; i < len(dk) || i < len(db); i++ {
		a, b := 0, 0
		if i < len(dk) {
			a = dk[i]
		}
		if i < len(db) {
			b = db[i]
		}
		if a != b {
			return a > b
		}
	}
	return false
}
