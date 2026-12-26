// Seeds the scratch server's state before the e2e run: an owner session whose token the specs
// set as their cookie (the token IS the session key: access stores users[sha256(token)]), fake
// provider keys so /api/claude/status lists models without network, a warm model-catalog cache
// (v:4 + fresh at => no refetch), and the fixture match-history DB copied from the live Pi.
import { mkdirSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scratch = process.argv[2] ?? "/tmp/ga-e2e";
const here = dirname(fileURLToPath(import.meta.url));
const cfg = join(scratch, ".config");

mkdirSync(join(cfg, "ga-games"), { recursive: true });

// owner session: specs set this exact cookie value
const TOKEN = "e2e-owner-token";
const users = {};
users[createHash("sha256").update(TOKEN).digest("hex")] = {
  name: "E2E Owner", role: "owner", pid: "e2eowner0001", created: "2026-12-20 09:00",
};
// a second device for the same owner (device-count / listing tests)
users[createHash("sha256").update("e2e-owner-token-2").digest("hex")] = {
  name: "E2E Owner", role: "owner", pid: "e2eowner0001", created: "2026-12-20 09:05",
};
// a friend, for online matches
users[createHash("sha256").update("e2e-friend-token").digest("hex")] = {
  name: "E2E Friend", role: "guest", pid: "e2efriend001", created: "2026-12-20 09:10",
};
writeFileSync(join(cfg, "ga-access.json"), JSON.stringify({ invites: {}, users }, null, 1), { mode: 0o600 });

// provider keys (fake — nothing calls out; the chain only reports hasToken/models)
writeFileSync(join(cfg, "ga-player.env"), "ANTHROPIC_API_KEY=sk-ant-e2e-fake\nOPENROUTER_PLAY_API_KEY=sk-or-play-e2e-fake\n", { mode: 0o600 });

// warm catalog cache so Models() never refetches: v:4 + at=now is "fresh", catalog non-empty for
// the openrouter-family providers (their staleness checks catalog, not models — see catalog.go).
const at = Math.floor(Date.now() / 1000);
const entry = id => ({ id, efforts: ["low", "medium", "high"], weightedCost: 0.000001, price: [0.0000005, 0.000001] });
writeFileSync(join(cfg, "ga-models.json"), JSON.stringify({
  anthropic: { at, v: 4, models: ["claude-sonnet-5-5", "claude-haiku-5"] },
  "openrouter-play": { at, v: 4, models: ["deepseek/deepseek-v4-pro", "z-ai/glm-5.3-flash"], catalog: [entry("deepseek/deepseek-v4-pro"), entry("z-ai/glm-5.3-flash")] },
}, null, 1), { mode: 0o600 });

// the fixture DB (copied from the Pi once via fetch-fixture-db.sh; gitignored — real play data)
const db = join(here, "fixtures", "ga.sqlite3");
if (existsSync(db)) copyFileSync(db, join(cfg, "ga-games", "ga.sqlite3"));

console.log("seeded", cfg);
