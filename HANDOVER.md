# HANDOVER — ga-hangar · อัปเดต 2026-12-21 (รอบสี่)

สถานะ: Go server live บน Pi · pipeline deploy เองทุก push · Go tests ~110 เขียว · Playwright e2e **42/42** เขียว · **dock มือถือยืนยันแล้วด้วย e2e จริง** (`56d132`)

## 0. สิ่งที่ทำเสร็จในรอบนี้ (เรียงตาม commit)

| commit | อะไร |
|---|---|
| `3198853` | **ROLLBACK ตามคำสั่งผู้เล่น**: client (game.js + styles.css) กลับไป `34306be` เป๊ะ ๆ — ก่อนเริ่มแก้เรื่องเมนูบังสามทั้งชุด (floating dock, modal กลางจอ, ไม่มี CONFIRM MOVE, deck-lists เด้งบล็อกแบบเดิม) · เหตุผล: ชุดแก้ modal/sheet คืนนี้สร้างบั๊กปิด modal ไม่ได้ + ผู้เล่นขอความนิ่ง · **คงไว้**: server ทั้งหมด, history v54 + เกมกู้คืน, แบนเนอร์ session (access-ui v45), claude-ai v79, recording/replay (อยู่ใน 34306be แล้ว) · e2e ปรับเป็น pin พฤติกรรม rollback 50/50 · game v95, styles v61 |
| `e989369` | **บั๊กปิด modal ไม่ได้ทุกจุด (ตัวร้ายที่แท้จริงของคืนนี้)**: deck sheet modeless ยืม overlay กลาง (#game-modal) แล้วทิ้ง class display:block!important ค้าง → modal ทุกใบหลัง activation แรกปิดไม่ได้ · แก้: sheet ใช้ element ตัวเอง + ensureModal รีเซ็ต class ทุกครั้ง + แบนเนอร์ session หมดอายุ + audit ใส่ actor + คะแนนเกมกู้คืน (90:20 / 34:24) |
| `56d132d` | **dock ยืนยันสด + cache-bust ที่หล่น**: e2e จริง 390px — dock `position:static`, พื้นทึบ `rgb(6,17,29)`, dockTop 570 > boardBottom 562, เมนู 9 คำสั่ง · **game.js→v93, claude-ai.js→v79** (cdafefa/5a97dd8 แก้ไฟล์แต่ไม่ bump → เครื่องที่ cache ไว้เห็นโค้ดเก่า = สาเหตุที่ผู้เล่นรายงาน "ยับเหมือนเดิม" ทั้งที่ deploy แล้ว) · dockcheck ขับ flow จริงผ่าน match-helper (stack order → initiative → รอ AI → **แตะ `.unit-node[data-unit-id]`** — เมนูไม่เปิดเองตอน activation ผู้เล่นต้องแตะยูนิต) · startMatch ย้ายไป match-helper.mjs (import *.spec.mjs ซ้อนกัน = เทสต์ถูกลงทะเบียนซ้ำ) |
| `25ebbbf` | **Audit กลับมาทำงาน**: Go port ไม่เคยเรียก `c.Audit()` (ไฟล์ audit หยุดตั้งแต่ยุค Python → 🐞 panel ว่าง, สร้าง full history ไม่ได้) — ask route set kind แล้วทุก attempt บันทึก prompt(ทั้งกระดาน)/thinking/out/tokens |
| `cdafefa` | **Modal ตัวเลือก dock ล่างจอบนมือถือ** (≤720px: `place-content: end center`, dim 0.34 ไม่มี blur — สนามอ่านได้และแตะต่อได้) + **deck-lists เลิก block ทั้งจอ** (modeless bottom sheet, เกมเริ่มใต้แผงทันที) + styles v59 |
| `d955b1a` | ลบสคริปต์ขุด scratch ออกจาก repo |
| `5a97dd8`/`333bd60`/`34306be`/`b05b567` | 🐞 lazy audit (brief/full) · HISTORY junk rows + กู้คืน 3 เกม (`20261221-recovered-g1/g2/g3`, g3 = Sleeping Leviathan ~90+:~20, aiLog 29 คำสั่ง AI) · usage table มือถือ + ⟳ · poolIssue รวมทุก fault ต่อ retry |
| `cf0d60e` | **deprecatedLastUsed counter** (นับการใช้ API เก่า, healthz = วินาทีที่ผ่านมา, 426 ใช้ถ้อยคำของ twin, GA_API_DEPRECATED parse จาก api-version.js) + **AA scores fetch กลับมา** (scrape หน้า leaderboard, cache 1 วันใน ga-aa.json + retry รายชั่วโมงตอนว่าง, merge aa-defaults.json, slug resolution: alias/claude-code newest snapshot/loose -0-next-preview; fetch เปิดเมื่อ main wire SetAADefaults — เทสต์ offline โดยโครงสร้าง) |
| `121c8e4` | **setScores harness**: claudeMoveOptions/claudeActionOptions ส่งคะแนนแผนอันดับต้น (botSuggest รวมด้วย) — server อ่าน gap ของ top1/top2 ได้ |
| `a4277a3` | **Command recording**: RND = แหล่งสุ่มเดียวของเกม (tape: live push / replay consume; Math.random โดนแทนหมดทั้ง game.js และ engine rng args ทุก call site) + hook บันทึกที่ exChoose/exPickHex/placeMove + record มี commands+rand (ผ่าน GA_BRIDGE.cmdDump) + เทสต์ vm: tape เล่นซ้ำผ่าน E.rollAttack ได้ผลลูกเต๋าเดิม + exChoose จับ pick ถูกต้อง (regressions harness ได้ in-context RND shim ตาม) |
| `1c912db` | clientHash ต่อท้าย remix (self-heal ตอน deploy JS-only) — ⚠️ ตอนนั้นยังไม่ทำงานจริง (ดู StaticDir ด้านล่าง) |
| `604557c` | pipeline เปลี่ยนไป deploy Go: build บน Pi เอง + ga-pod เลิกตีกัน + toolchain pin go1.27.5 ใน go.mod |
| `60a8f5a` | แก้ verify ของ deploy (7 vs 6 ตัว — rollback ทำงานถูกต้องตามดีไซน์ก่อนหน้านี้ 1 รอบ) |
| `82fd776` | **แก้ Play ของคน login** (renderPlay ยัง destructure เป็นคู่หลัง #121 เปลี่ยนเป็น object → "object is not iterable" → dialog ไม่เปิด) + remix ใหม่ `v2.0-<6hex>` + client hash แยก field |
| `37d6e1c` | **บั๊กพอร์ต 25 ตัว + เทสต์ครบทุกแพ็กเกจ** (รายละเอียดใน message เดิม) — เด่น: StaticDir ไม่เคยถูก assign (clientHash hash ความว่าง), หน้า invite 404, เกต API version หาย, playbook notes ไม่เคยเข้า prompt, skip ข้าม pod ไม่ทำงาน |
| `e31b863` | **AUTO effort**: ไม่มีตัวเลือก effort ใน UI แล้ว — chain เลือกต่อเทิร์น (endgame ≤2 ticks ของเฟส 2 → max, อื่น → high; GA_AUTO_ENDGAME_TICKS จูนได้) · เจ้าของ auto เสมอ · guest ตามสวิตช์ใน SETTING · effort ที่ส่งมาเองชนะเสมอ · capEffort = สูงสุดที่ไม่เกินระดับที่ route (ResolveEffort เดิมตกไป lowest ไม่เหมาะกับ auto) · facts ต่อเทิร์นลง decision (effort/autoEffort/roundsLeft/vpGap เห็นในหน้าประวัติ) · **openrouter family เพิ่ม xhigh ใน EffortsFor** |
| `dd0835f` | **Ollama "no key"**: Enabled()/order() ใช้ token file ล้วน แต่ Mac model ไม่มีความลับ (URL คือตัวตน — Keys/KeyMap รู้แล้ว Enabled ไม่รู้) + unit ของ Go ไม่มี env OLLAMA_URL → ตอนนี้ URL-only ผ่านทุกทาง |
| `e44c1bc` | **แก้ layout มือถือ** ด้วยไม้บรรทัดจริง (spec วัด overflow เชิงตัวเลข): topbar สองบรรทัด นาฬิกาเลิกลอยทับชื่อ, ชื่อทีม ellipsis, pill offline ตัด, modal eyebrow ตัดคำสวย + ปุ่ม wrap, styles.css v54 |

## 1. Playwright e2e (42/42 เขียว: desktop + mobile 390px)

- `tests/e2e/` — scratch Go server (HOME ใหม่หมด, seed owner session `e2e-owner-token`, fake keys, catalog cache อุ่น, fixture DB จาก Pi ผ่าน `fetch-fixture-db.sh` — gitignored)
- `layout.spec` — ทุกจอต้อง zero viewport-overflow + zero clipped text (title / PLAY visitor+owner / SETTING / HISTORY × 2 widths)
- `game.spec` — เริ่มเกม VS BOT จริงผ่าน UI + จอเกมไม่ล้น + replay จน N/N + re-run driver log prefix เดิมเป๊ะ
- `dockcheck.spec` — **dock ใต้กระดานบนมือถือ**: ขับ flow จริง (stack order → initiative → รอ AI → แตะยูนิต active) แล้ววัด computed style: static / พื้นทึบ / belowBoard / เมนูมีของ
- `choicesheet.spec` — modal ตัวเลือกในเกม dock ล่างจอ 390px (dim 0.34 ไม่มี blur)
- `old-games-replay.spec` — log replay จนจบทุกเกมเก่า (25 เกม, N/N + ไม่มี exception)
- รัน: `npx playwright test` (webServer บูตเอง) · `--project=mobile/desktop` · owner session ใส่ผ่าน addInitScript (ownerSession helper)

## 2. คิวที่เหลือ

1. **Capture ส่วนที่เหลือของ input** เพื่อ re-run เกม claude/cc ได้ด้วย: บันทึกคำตอบของ AI ฝั่ง remote ต่อเทิร์น (ตอนนี้ re-run รองรับ bot/hotseat เท่านั้น — claude/cc ปฏิเสธอย่างสุภาพและชี้ไปที่ snapshot replay) + hook ที่เหลือ: command dock / tactic hand / openResponse (pattern เดียวกับ exChoose/exPickHex/placeMove ที่ทำแล้ว)
2. (ทำแล้ว 2026-12-23: AUTO ใช้ stakes จาก ai-routes.js แทน setScores/GA_AUTO_*) จูน threshold ของ AUTO effort จาก log จริง หลังมีเกมเล่นด้วย routing สะสมพอ — ตอนนี้ audit บันทึก effort ต่อ call แล้ว มีข้อมูลวัดผล
3. Re-run ของเกมที่ใช้ **custom teams**: record อ้าง faction id ที่อยู่ใน localStorage ของเครื่องตอนเล่น — re-run ข้ามเครื่องต้องฝัง deck ลง record ด้วย (sides[].deck มีอยู่แล้ว รอ driver อ่าน)
4. ประกาศเลิกใช้ effort ของ guest default ที่เหลือใน SETTING (field ยังเก็บ — ตัดได้เมื่อยืนยันว่าไม่ rollback)

## 3. ข้อควรจำ

- deploy: push main = deploy เอง (ห้าม scp มืออีก) · verify ใน deploy.sh เทียบ remix `v2.0-<6hex>` + client 8-hex · rollback อัตโนมัติถ้าไม่ตรง
- **แก้ JS/CSS ทุกไฟล์ต้อง bump ?v= ของไฟล์นั้นใน commit เดียวกัน** — หลุดครั้งเดียว = ผู้เล่นเห็นโค้ดเก่าเป็นวัน (เกิดแล้ว 2 ครั้ง: game.js v92, claude-ai.js v78) · ตรวจง่าย ๆ: `for f in …; do git log -1 -- $f.js; grep -o "$f.js?v=…" index.html; done`
- **cascade CSS**: rule ที่อยู่ท้ายไฟล์ชนะ — mobile override ต้องอยู่ท้าย styles.css (Beta15.7.21 อยู่ท้ายแล้วถึงชนะ Beta15.7.9/.13) - อย่าฝัง override ใหม่กลางไฟล์
- **บทเรียน rollback**: แก้ UI ทับ flow เดิมของผู้เล่น (confirm-move, sheet, dock) = เสี่ยง "ทุกอย่างพัง" ในสายตาผู้เล่นแม้เทสต์เขียว — ความนิ่งชนะ · ถอยได้ต้องถอยทั้งชุดพร้อม bump ?v=
- แก้ template literal ยาว ๆ ในไฟล์ JS ใหญ่: ใช้ python splice + `node --check` ทุกครั้ง (Edit tool เพี้ยนกับ block ยาว)
- debug session บน Pi: mint ผ่าน sha256(token)→users, ลบทิ้งหลังใช้ (cookie ฝั่ง server เป็น HttpOnly ลบผ่าน JS ไม่ได้)
- e2e scratch server ติด `HOME=/tmp/ga-e2e` — ทุก state file ไปลง scratch ไม่แตะ ~/.config จริง · ถ้าผลเพี้ยนก่อนอื่นเช็คว่าเซิร์ฟเวอร์ที่รันอยู่ไม่ใช่ตัวเก่า (pkill -f ga-e2e/ga-server)
- Playwright: อย่า import *.spec.mjs จาก spec อื่น (เทสต์ถูกลงทะเบียนซ้ำ — helper ไส้กลางอยู่ที่ match-helper.mjs) · click ของ locator ค้างกับ hotspot ล่องหน (ใช้ evaluate-click) · เมนูคำสั่งไม่เปิดเองตอน activation — ผู้เล่นต้องแตะยูนิต (reachMenu แตะ `.unit-node[data-unit-id]` ให้)
