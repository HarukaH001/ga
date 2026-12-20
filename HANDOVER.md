# HANDOVER — ga-hangar Go migration + this session's state

日期 2026-12-20 (อัปเดตรอบสอง) · สถานะ: Go server **live บน Pi แล้ว** (Python pods disabled) · main = ทุกอย่างที่ commit แล้ว

## 0. สิ่งที่ค้างจริง ๆ (ทำต่อจากตรงนี้)

### 0.1 ✅ เสร็จแล้ว — client-hash remix (deploy บน Pi แล้ว 20 Dec)
`cmd/ga-server/main.go` ต่อท้าย remix ด้วย `clientHash(cfg.StaticDir)` — FNV-1a ของ path+size+mtime ของไฟล์ .js/.html/.css ทั้งที่เสิร์ฟ → **deploy ที่แก้เฉพาะ JS เปลี่ยน remix → แท็บเก่า self-heal** ✓
- ⚠️ handover เดิมเขียน import เป็น `crypto/fnv` — ที่ถูกคือ `hash/fnv` (build ไม่ผ่านไม่งั้น)
- ตรวจแล้วบน Pi: healthz = `v2.0-261220-1c912db84222325`, hash นิ่งตลอด 3 restarts (ไม่มี flapping)
- สองบันทึก deploy: `cp` ทับ binary ที่กำลังรัน = **Text file busy** — ต้อง `mv` เก่าออกก่อนแล้ววางใหม่ (deploy.sh ใหม่ทำให้แล้ว)
- อยู่ใน commit `1c912db`

### 0.2 ⏳ ยังต้องให้ผู้ใช้ยืนยัน
ผู้ใช้รายงาน "play/setting/replay ไม่ได้" ก่อนหน้า — ต้นตอที่แก้ไปแล้ว: renderAgent splice หลุดนอกฟังก์ชัน (#119), guestAllow รูปทรง objects (#119/#121), catalog staleness + string prices (#121 ชุดเดียวกัน) — **ให้ผู้ใช้รีโหลด (hard reload) แล้วทดสอบซ้ำ** ถ้ายังพังให้ดู pill แดง (error surfacer จาก #118) แล้วแก้ตามข้อความ

### 0.3 ✅ เสร็จแล้ว + validate แล้ว — pipeline เลิกตีกันกับ Go (commit `604557c`, run แรกเขียว 20 Dec)
สาเหตุที่เจอเมื่อเช้า: GitHub Actions ผ่าน self-hosted runner บน Pi (`~/actions-runner`) ยังรัน `.github/deploy.sh` แบบ **Python blue-green เดิม** — มัน `enable ga-pod@<slot>` ทุก deploy แล้ว start ลง port ที่ ga-go จับอยู่ → "Start request repeated too quickly" (07:56) → run แดงทุก push, fork sync ไม่เคยรัน
- `.github/deploy.sh` ใหม่: build binary บน Pi เอง (`git archive` → `go build` CGO_ENABLED=0) → `reset --hard` ~/ga ที่ sha ที่ deploy → สลับ binary ด้วย mv (มี rollback เป็น `.prev` ถ้า remix ไม่ขึ้น commit+hash) → restart `ga-go@8091` รอ healthz → restart `ga-go@8092` (sequential, มี pod หนึ่งตัวขึ้นเสมอ) → setup() บังคับ disable+reset-failed `ga-pod@*`, enable `ga-go@*` (อยู่รอด reboot), ล้าง worktree `~/ga-slots` เก่า
- gate ใหม่ใน `deploy.yml`: `go vet ./... && go test ./...` + เก็บ python selftest (remote_server.py = rollback server) ไว้
- **Toolchain pin: `toolchain go1.27.5` ใน `server/go.mod`** — Pi (apt golang 1.24.4 เป็น bootstrap) กับ Mac (1.27.5) build ด้วย compiler ตัวเดียวกัน; Pi โหลด toolchain เข้า cache แล้ว
- ตรวจสอบที่ทำแล้วบน Pi ก่อน push: ga-go enabled+active, ga-pod disabled (ยัง rollback ได้ด้วย enable+start), nginx active=8091
- ✅ run แรกของ flow ใหม่ (trigger โดย push นี้เอง): **Succeeded ~4 นาที**, healthz ทั้งสอง pod = `v2.0-261220-604557c84222325`, ~/ga = 604557c, ga-pod ยัง disabled — pipeline ตอนนี้ deploy Go ได้เองครบวงจร (push main → test → build บน Pi → swap → restart → verify → sync fork)

## 1. สถานะ deployment บน Pi (hub@10.0.4.11, key ~/.ssh/pi_hub_ed25519)

| อะไร | ค่า |
|---|---|
| Go binary | `/home/hub/ga-bin/ga-server` (linux/arm64 static) — ตอนนี้ **pipeline build บน Pi เอง** (ไม่ต้อง scp จาก Mac แล้ว) |
| systemd units | `ga-go@8091` + `ga-go@8092` **active + enabled** (อยู่รอด reboot) — WorkingDirectory `%h/ga`, env `GA_STATIC_DIR/GA_API_VERSION_JS/GA_AA_DEFAULTS` |
| Python pods | `ga-pod@8091/8092` **disabled** (เคยถูก pipeline enable คืนเอง — deploy.sh ใหม่กันไว้แล้ว; rollback ยังได้: enable+start ไฟล์ state ใช้ร่วมกัน) |
| Go บน Pi | apt `golang-go` 1.24.4 (bootstrap) + toolchain 1.27.5 ตาม go.mod (cache แล้วที่ ~/go) |
| repo บน Pi | `/home/hub/ga` — deploy.sh ใหม่จะ `reset --hard` ไปที่ commit ที่ deploy เสมอ |
| nginx/cloudflared | 8090 → 8091/8092 (แตะไม่ต้องแก้, `~/ga-lb/active` = 8091) |
| **CICD ของเจ้าของ** | ✅ แก้แล้ว — deploy.sh เดินกับ ga-go@ หมด ไม่มี ga-pod ตีกันอีก |

State files ใช้ร่วมกันทั้ง Python/Go (path เดิมหมด): `~/.config/ga-access.json`, `ga-player.json`, `ga-player.env` (keys, 600), `ga-games/ga.sqlite3`, `ga-ai-state.json`, `ga-ai-now.json`, `ga-ai-jobs/`, `ga-claude-playbook.md`, `ga-usage.jsonl`, `ga-ai-audit.jsonl`, `ga-models.json`, `ga-aa.json`

## 2. Go module structure (`server/`)

```
server/
  go.mod                     module github.com/HarukaH001/ga-hangar/server; modernc.org/sqlite (no CGO)
  cmd/ga-server/main.go      wiring + remix (CodeVersion + gitShort + [pending] clientHash)
  internal/config/config.go  paths + env (GA_* overrides เดิมหมด)
  internal/access/           sessions/invites/Google/roles — store file เดิม, cookie "ga_session", sha256 keys
  internal/history/          SQLite games/kv/events/prefs — schema เดิม; ⚠️ listing ต้อง COALESCE คอลัมน์ nullable
  internal/e2ee/             RSA-4096 OAEP-SHA256 native (แทน openssl subprocess)
  internal/ai/
    provider.go   Provider interface + 8 impl: ClaudeCode(exec), Anthropic, OpenAI, Gemini,
                  DeepInfra, OpenRouter(+play), Ollama(streamed + ctx-cancel = skip)
    chain.go      fallbacks (pick→Ollama→Haiku stage→lastFallback GLM), DOWN(quota 30m)/SLOW(timeout+cut 15m),
                  SkipState consume-once, jobs (16-hex ids, cross-pod via job file), orphan marking ตอน start,
                  reasoning handoff (cut → ส่ง tail 1200 ให้ตัวถัดไป), audit JSONL (field names ตรง Python),
                  usage ledger + estimate_cost
    catalog.go    model lists + day cache (ga-models.json), OpenRouter catalog, ⚠️ priceF ต้อง parse string,
                  staleness: openrouter/deepinfra/openrouter-play เช็ค `catalog` ไม่ใช่ `models`,
                  gameCost จาก GameTokens (median จริงจาก history) filter ≤ $0.50
    prompts.go    RULES + embed ai-rules.md/ai-gameplan.md + StepPrompts (move/action/reposition/
                  response/challenge/review/pool/pick/squad)
    state.go      settings store interface, guest policy, usage summary, ChainStatus, review
  internal/httpapi/          routes ทุกเส้น + static (cache headers เดิม) + login/invite pages
  internal/settings/         ga-player.json + guest prefs (prefs table)
```

## 3. สิ่งที่พอร์ตแล้ว + ตรวจสอบแล้ว (บน Pi ด้วย session จริง)

- ✅ AI chain end-to-end: sync ask ตอบ JSON จริง, async job + poll, **skip** (tap → ทิ้งโมเดลปัจจุบัน → ตัวถัดไปตอบ — ทดสอบแล้ว ตัวถัดไปโดนเรียกจริง)
- ✅ status: models ทุก provider (openrouter-play 24, ollama 1), keys, hasToken, guestAllow objects, lastFallback
- ✅ history listing 25 เกม (nested vp/sides ตรง Python), get, save
- ✅ sync (rev 741 ของจริง), telemetry, me, logout, pubkey, access listing/invite/revoke/device
- ✅ orphan jobs mark ตอน restart (ไม่ค้าง pending 16 นาที)
- ✅ E2EE pubkey + decrypt, token save (env file 600)
- ✅ Go tests: fallback shape (slim chain — crowd ออก), token file, orphan, audit fields, skip handover

## 4. ช่องว่างของ Go port ที่ยังไม่เท่า Python (โปร่งใสไว้)

- Google sign-in page: redirect flow เท่านั้น (popup/FedCM script ยังไม่พอร์ต)
- API deprecation counter (deprecatedLastUsed) stub เป็น {} — 426 version check ยังอยู่
- AA scores (Artificial Analysis) ยังไม่ fetch — field `aa` หายจาก catalog (PLAY note โชว์ "ยังไม่มีคะแนน AA")
- healthz idle clamp ต่างเล็กน้อย, review thread = synchronous goroutine (Python ใช้ thread เดิม)
- error shape ยังเป็น `{error: "string"}` (ใช้กันแพร่หลาย — standardize เป็น {code,message} ค่อยทำเป็นชุดใหญ่พร้อม JS consumers)

## 5. บั๊กชุดวันนี้ (แก้แล้ว — สั้น ๆ เพื่อไม่ซ้ำ)

| PR | แก้อะไร |
|---|---|
| #103 | VS AI overhaul (dossier/dice/variability) + training history + sync pill |
| #104-#105 | audit JSONL trail + fixIds typos |
| #106 | DOWN quota marks + cheapest-first fallbacks + mid-game model switch |
| #107 | chain: pick→Ollama→Haiku→GLM(1 ตัวสุดท้าย) configurable ใน SETTING |
| #108 | deploy self-heal (stale tab reload) |
| #109 | 🐞 Server audit view |
| #110 | Mac think 16k + cut→demotion |
| #111 | skip button (จากนี้แก้ SkipState ใน Go อีกที) |
| #112 | reasoning handoff + anti-spiral + Unicorn lesson |
| #113 | battle report phase-end hands |
| #114 | forecast replay log สั้น |
| #115 | pool/pick mechanics clarify |
| #116 | replay history viewer (snapshots) |
| #117 | log replay สำหรับเกมเก่า |
| #118 | error surfacer + orphan jobs |
| #119 | ปุ่ม title ตาย (splice หลุดนอก renderAgent) |
| #120 | **Go server ทั้งก้อน** |
| #121 ชุดเดียวกัน | history COALESCE + json tags + guestAllow objects + catalog string prices + staleness + agent objects + x-api-version |

## 6. Rollback ด่วน

```bash
systemctl --user disable --now ga-go@8091 ga-go@8092
systemctl --user enable --now ga-pod@8091 ga-pod@8092
```

## 7. ตรวจสอบสุขภาพเร็ว ๆ

```bash
curl -s http://127.0.0.1:8092/healthz            # remix ต้องโชว์ v2.0-<date>-<hash>
TOK=<session>; curl -s -H "cookie: ga_session=$TOK" http://127.0.0.1:8092/api/claude/status | python3 -m json.tool | head
tail -f ~/.config/ga-ai-audit.jsonl              # per-call prompt/thinking/tokens
```

## 8. ข้อควรจำจาก session นี้

- **auto mode classifier แพงมากเมื่อ session ยาว** (~$1/eval เพราะ re-send context ทั้งก้อน) — งานต่อไปใช้ acceptEdits
- Edit tool เพี้ยนกับ template literals ยาว ๆ ของไฟล์นี้ — block ใหญ่ใช้ python splice + `node --check` ทุกครั้ง
- deploy ที่แก้เฉพาะ JS ต้อง bump `?v=` ใน index.html (และหลัง 0.1 แก้แล้ว remix จะเปลี่ยนตามด้วย)
- เกม 52 นาที (GLM) ไม่มี replay data — เกมตั้งแต่ #116 เป็นต้นไปจะเก็บ snapshots เอง
