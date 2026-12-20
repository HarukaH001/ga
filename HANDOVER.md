# HANDOVER — ga-hangar · อัปเดต 2026-12-20 (รอบสาม)

สถานะ: Go server live บน Pi · pipeline deploy เองทุก push (self-test → build บน Pi → restart → verify → sync fork) · Go tests ~110 เขียวหมด · Playwright e2e 32/32 เขียว

## 0. สิ่งที่ทำเสร็จในรอบนี้ (เรียงตาม commit)

| commit | อะไร |
|---|---|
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

## 1. Playwright e2e (36/36 เขียว: desktop + mobile 390px)

- `tests/e2e/` — scratch Go server (HOME ใหม่หมด, seed owner session `e2e-owner-token`, fake keys, catalog cache อุ่น, fixture DB จาก Pi ผ่าน `fetch-fixture-db.sh` — gitignored)
- `layout.spec` — ทุกจอต้อง zero viewport-overflow + zero clipped text (title / PLAY visitor+owner / SETTING / HISTORY × 2 widths)
- `game.spec` — เริ่มเกม VS BOT จริงผ่าน UI (1 PLAYER = hotspot ล่องหน → คลิกผ่าน DOM) + จอเกมไม่ล้น + **replay จาก snapshot ที่เกมบันทึกเอง จน count = "N / N"** ✓ + **re-run: สตรีมที่บันทึก ย้อนเล่นใหม่ได้ log prefix เดิมเป๊ะ** ✓
- `old-games-replay.spec` — **log replay จนจบทุกเกมเก่า** (25 เกม, เดินทันทีด้วยการคลิก fwd ซ้ำ, N/N + ไม่มี exception)
- รัน: `npx playwright test` (webServer บูตเอง) · `--project=mobile/desktop` · owner session ใส่ผ่าน addInitScript (ownerSession helper)

## 2. คิวที่เหลือ

1. **Capture ส่วนที่เหลือของ input** เพื่อ re-run เกม claude/cc ได้ด้วย: บันทึกคำตอบของ AI ฝั่ง remote ต่อเทิร์น (ตอนนี้ re-run รองรับ bot/hotseat เท่านั้น — claude/cc ปฏิเสธอย่างสุภาพและชี้ไปที่ snapshot replay) + hook ที่เหลือ: command dock / tactic hand / openResponse (pattern เดียวกับ exChoose/exPickHex/placeMove ที่ทำแล้ว)
2. จูน threshold ของ AUTO effort จาก log จริง (GA_AUTO_CLEAR_RATIO/GA_AUTO_CLOSE_RATIO/GA_AUTO_ENDGAME_TICKS) หลังมีเกมเล่นด้วย routing สะสมพอ — ประกาศ source-of-truth ระหว่าง allowed actions กับ action sets ใน harness ด้วย (ค้างจาก Gemini spec)
3. Re-run ของเกมที่ใช้ **custom teams**: record อ้าง faction id ที่อยู่ใน localStorage ของเครื่องตอนเล่น — re-run ข้ามเครื่องต้องฝัง deck ลง record ด้วย (sides[].deck มีอยู่แล้ว รอ driver อ่าน)
3. ประกาศเลิกใช้ effort ของ guest default ที่เหลือใน SETTING (ตอนนี้ซ่อนเมื่อ AUTO เปิดแล้ว ✓ แต่ field ยังเก็บ — ตัดได้เมื่อยืนยันว่าไม่ rollback)

## 3. ข้อควรจำ

- deploy: push main = deploy เอง (ห้าม scp มืออีก) · verify ใน deploy.sh เทียบ remix `v2.0-<6hex>` + client 8-hex · rollback อัตโนมัติถ้าไม่ตรง
- แก้ JS/CSS ทุกครั้งต้อง bump ?v= ใน index.html (styles.css ตอนนี้ v54, home-menu v27, match-history v51, access-ui v44)
- แก้ template literal ยาว ๆ ในไฟล์ JS ใหญ่: ใช้ python splice + `node --check` ทุกครั้ง (Edit tool เพี้ยนกับ block ยาว)
- debug session บน Pi: mint ผ่าน sha256(token)→users, ลบทิ้งหลังใช้ (cookie ฝั่ง server เป็น HttpOnly ลบผ่าน JS ไม่ได้)
- e2e scratch server ติด `HOME=/tmp/ga-e2e` — ทุก state file ไปลง scratch ไม่แตะ ~/.config จริง
