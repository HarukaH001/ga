(function (root) {
  "use strict";

  const units = [
    {
      id: "gundam", team: "fed", name: "Gundam", model: "RX-78-2", role: "The Battle Begins",
      hp: 11, vp: 5, tl: 2, card: "assets/cards/units/classic/card-001.jpg", portrait: "right",
      icon: "assets/icons/gundam.png",
      weapons: [
        { id: "beam-saber", name: "Beam Saber", timeline: 2, range: 1, strength: 2, effect: "shieldBreak", critical: "gainStrength", criticalTiming: "afterCombatDamage" },
        { id: "beam-rifle", name: "Beam Rifle", timeline: 4, range: 4, strength: 5, critical: "damage2" }
      ],
      command: { id: "white-base-unity", name: "White Base Unity", energy: 1, text: "เลือก Unit ฝ่ายเดียวกันใน Range 3 ที่มี Upgrade ไม่เกิน 1 ชิ้น แล้วเลือกมอบ Upgrade 1 ชิ้น" },
      ongoing: { name: "Newtype Instincts", text: "หลัง Attack Roll เมื่อ Gundam เป็นฝ่ายโจมตี อาจเลือกทอยลูกเต๋าที่พลาดใหม่ได้ 1 ลูก" }
    },
    {
      id: "guncannon", team: "fed", name: "Guncannon", model: "RX-77-2", role: "Rookie Artillery",
      hp: 10, vp: 4, tl: 2, card: "assets/cards/units/classic/card-000.jpg", portrait: "right",
      icon: "assets/icons/guncannon.png",
      weapons: [
        { id: "gc-rifle", name: "Beam Rifle", timeline: 2, range: 3, strength: 2, critical: "slow" },
        { id: "low-recoil-240", name: "240mm Low-Recoil Cannon", timeline: 3, range: 3, strength: 4, critical: "dashRescueTimeline0", criticalTiming: "afterCombatDamage" }
      ],
      command: { id: "critical-shot", name: "Critical Shot", energy: 1, text: "ให้ศัตรูในระยะ 3 ติด Fracture" },
      ongoing: { name: "Federation Courage", text: "เมื่อมีอัปเกรด 2 ชิ้นขึ้นไป นับผลทอย 7 และ 8 เป็น Critical ด้วย" }
    },
    {
      id: "guntank", team: "fed", name: "Guntank", model: "RX-75", role: "Tanks Deploy",
      hp: 9, vp: 3, tl: 3, card: "assets/cards/units/classic/card-002.jpg", portrait: "right",
      icon: "assets/icons/guntank.png",
      weapons: [
        { id: "bop-missile", name: "Quadruple Bop Missile", timeline: 2, range: 3, strength: 2, effect: "objectiveBonus", critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "low-recoil-120", name: "120mm Low-Recoil Cannon", timeline: 4, range: 4, strength: 4, ignoreLos: true, critical: "slow" }
      ],
      command: { id: "saturated-fire", name: "Saturated Fire", energy: 1, text: "ทอย 5 ลูก; ทุก Critical สร้าง Damage 1 แก่ศัตรูทุกตัวในระยะ 4" },
      ongoing: { name: "Targeted Shot", text: "เมื่อมีอัปเกรด 2 ชิ้นขึ้นไป ได้ Accuracy +1" }
    },
    {
      id: "chars-zaku", team: "zeon", name: "Char’s Zaku II", model: "MS-06S", role: "The Red Rival",
      hp: 8, vp: 5, tl: 1, card: "assets/cards/units/classic/card-003.jpg", portrait: "right", weaponBadge: "AXE",
      icon: "assets/icons/chars-zaku.png",
      weapons: [
        { id: "char-heat-hawk", name: "Heat Hawk", timeline: 2, range: 1, strength: 3, critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "char-machine-gun", name: "Machine Gun", timeline: 3, range: 2, strength: 5, critical: "dashTimeline0", criticalTiming: "afterCombatDamage" }
      ],
      command: { id: "burst-attack", name: "Burst Attack", energy: 1, text: "โจมตีด้วย Heat Hawk เพิ่มอีก 1 ครั้ง โดยใช้ Timeline 0" },
      ongoing: { name: "Three Times Faster", text: "เมื่อ Dash สามารถเคลื่อนที่เพิ่มได้อีก 1 ช่อง" },
      response: { name: "Char Kick", text: "หลัง Dash สร้าง Damage 1 แก่ศัตรูที่อยู่ติดกัน 1 ตัว (Unit, Garrison หรือ RWS)" }
    },
    {
      id: "zaku-line", team: "zeon", name: "Zaku II", model: "MS-06", role: "Line Breaker",
      hp: 9, vp: 4, tl: 2, card: "assets/cards/units/classic/card-004.jpg", portrait: "right", weaponBadge: "BZK",
      icon: "assets/icons/zaku-bazooka.png",
      weapons: [
        { id: "cracker-grenade", name: "Cracker Grenade", timeline: 2, range: 3, strength: 2, effect: "splash", critical: "splashDamage1" },
        { id: "bazooka", name: "Bazooka", timeline: 3, range: 3, strength: 4, critical: "rescuedGarrisonDamage" }
      ],
      command: { id: "zeon-zealotry", name: "Zeon Zealotry", energy: 1, text: "เคลื่อนที่สูงสุด 5 ช่องเข้าหา Unit ศัตรูที่มี Damage โดยไม่สนใจผลของภูมิประเทศ" },
      response: { name: "Rescue the Mechanics", text: "หลัง Zaku II ช่วยเหลือ Garrison สำเร็จ อาจซ่อมแซม Damage 2 ให้ Unit ฝ่ายเรา 1 ตัว" }
    },
    {
      id: "zaku-enforcer", team: "zeon", name: "Zaku II", model: "MS-06", role: "Enforcer",
      hp: 11, vp: 4, tl: 2, card: "assets/cards/units/classic/card-005.jpg", portrait: "right", weaponBadge: "AXE",
      icon: "assets/icons/zaku-heat-hawk.png",
      weapons: [
        { id: "shoulder-bash", name: "Shoulder Bash", timeline: 2, range: 1, strength: 3, critical: "push2" },
        { id: "enforcer-heat-hawk", name: "Heat Hawk", timeline: 4, range: 1, strength: 5, effect: "destroyUpgrade", critical: "slow" }
      ],
      command: { id: "domination", name: "Domination", energy: 1, text: "ยึด Objective ที่อยู่บนช่องเดียวกันหรือช่องติดกันทันที" },
      ongoing: { name: "Suppressing Presence", text: "ได้ Strength +1 เมื่อโจมตี Unit ศัตรูที่มี Damage อยู่แล้ว" }
    },
    {
      id: "wing-zero-ew", team: "white-devil", name: "Wing Gundam Zero [EW]", model: "XXXG-00W0", role: "Wing of Destruction",
      hp: 12, vp: 9, tl: 3, card: "assets/cards/units/st01/unit-wing-gundam-zero.jpg", portrait: "right",
      icon: "assets/icons/icon-wing-gundam-zero.png",
      weapons: [
        { id: "wing-beam-saber", name: "Beam Saber", timeline: 2, range: 1, strength: 4, critical: "move2IgnoreEngagement", criticalTiming: "afterCombatDamage" },
        { id: "twin-buster-rifle", name: "Twin Buster Rifle", timeline: 4, range: "SP", strength: 6, aoe: "twinBuster", critical: "criticalDamageUpTo4" }
      ],
      command: { id: "full-power", name: "Full Power", energy: 1, text: "ได้รับ Strength +3 จนจบ Activation นี้" },
      ongoing: { name: "Zero System", text: "การโจมตีของยูนิตนี้นับผลทอย 7 และ 8 เป็น Critical ด้วย" },
      ongoing2: { name: "Hover", text: "ไม่สนใจผลของภูมิประเทศระหว่างการเคลื่อนที่" }
    },
    {
      id: "gundam-vidar", team: "rival", name: "Gundam Vidar", model: "ASW-G-XX", role: "Cold Justice",
      hp: 13, vp: 7, tl: 1, card: "assets/cards/units/st01/unit-gundam-vidar.jpg", portrait: "right",
      icon: "assets/icons/icon-gundam-vidar.png",
      weapons: [
        { id: "vidar-handgun", name: "Handguns", timeline: 3, range: 2, strength: 3, critical: "repeatAtTimeline0", criticalTiming: "afterCombatDamage" },
        { id: "buret-saber", name: "Burst Saber", timeline: 4, range: 1, strength: 8, critical: "damage2" }
      ],
      command: { id: "hunters-edge", name: "Hunter’s Edge", energy: 1, text: "ผลัก Unit ศัตรูที่อยู่ติดกันได้สูงสุด 2 ช่อง แล้วสร้าง Damage 1 ให้ Unit นั้น" },
      command2: { id: "alaya-type-e", name: "Alaya-Vijnana Type E System", energy: 0, text: "หากควบคุม Objective อย่างน้อย 2 จุด ได้ Move +2 และ Strength +1 ใน Activation นี้" }
    },
    {
      id: "barbatos-lupus-rex", team: "white-devil", name: "Gundam Barbatos Lupus Rex", model: "ASW-G-08", role: "Final Stand",
      hp: 17, vp: 10, tl: 2, card: "assets/cards/units/st01/unit-gundam-barbatos-lupus-rex.jpg", portrait: "right",
      icon: "assets/icons/icon-gundam-barbatos-lupus-rex.png",
      weapons: [
        { id: "rex-claws", name: "Rex Claws", timeline: 2, range: 1, strength: 3, critical: "slow" },
        { id: "tail-blade", name: "Tail Blade", timeline: 4, range: 2, strength: 7, preAttack: "pull1", critical: "damage1" }
      ],
      command: { id: "annihilate", name: "Annihilate", energy: 1, text: "หากยูนิตนี้โจมตีด้วย Tail Blade ใน Activation นี้ ให้โจมตีด้วย Rex Claws เพิ่มอีก 1 ครั้งที่ Timeline 0" },
      command2: { id: "alaya-exertion", name: "Alaya-Vijnana Exertion", energy: 0, text: "สร้าง Damage 3 ให้ยูนิตนี้เพื่อเคลื่อนที่ 2 ช่อง" },
      ongoing: { name: "Fight to the End", text: "เมื่อมี Damage 6 ขึ้นไป ได้ Strength +1 และเมื่อมี Damage 12 ขึ้นไป ได้ Strength เพิ่มอีก +1" }
    },
    {
      id: "hero-gundam", team: "white-devil", name: "Gundam [Hero of Side 7]", model: "RX-78-2", role: "Legendary Hero",
      hp: 15, vp: 8, tl: 2, card: "assets/cards/units/st01/unit-hero-gundam.jpg", portrait: "right",
      icon: "assets/icons/icon-hero-gundam.png",
      weapons: [
        { id: "hero-vulcan", name: "Vulcan Guns", timeline: 2, range: 2, strength: 3, critical: "extraDice2" },
        { id: "hero-beam-saber", name: "Beam Saber", timeline: 3, range: 1, strength: 6, effect: "disableAllShields", critical: "damage2" }
      ],
      command: { id: "frenzied-charge", name: "Frenzied Charge", energy: 1, text: "เคลื่อนที่ 2 ช่อง; Beam Saber ได้ Strength +1 ใน Activation นี้ ต่อ Garrison ทุก 1 อันที่ฝ่ายเราช่วยเหลือไว้" },
      response: { name: "Escape from Side 7", text: "หลังช่วยเหลือ Garrison สำเร็จ ได้รับ Energy 1" }
    },
    {
      id: "red-comet-zaku", team: "rival", name: "Char’s Zaku II [Red Comet]", model: "MS-06S", role: "Fast Encounter",
      hp: 12, vp: 7, tl: 2, card: "assets/cards/units/st01/unit-red-comet-zaku.jpg", portrait: "right", weaponBadge: "BZK",
      icon: "assets/icons/icon-red-comet-zaku.png",
      weapons: [
        { id: "red-comet-heat-hawk", name: "Heat Hawk", timeline: 2, range: 1, strength: 4, critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "red-comet-bazooka", name: "Zaku Bazooka", timeline: 4, range: 4, strength: 7, effect: "dashTimeline0", critical: "damage2" }
      ],
      command: { id: "checkmate", name: "Checkmate", energy: 1, text: "การโจมตีของยูนิตนี้ได้ Accuracy +2 และ \"[After Attack Roll] ทำลาย Upgrade 1 ชิ้นบนเป้าหมาย\" ใน Activation นี้" },
      ongoing: { name: "Three-Times Faster", text: "เมื่อ Dash สามารถเคลื่อนที่เพิ่มได้อีก 1 ช่อง" },
      response: { name: "Char Kick", text: "หลัง Dash สร้าง Damage 1 แก่ศัตรูที่อยู่ติดกัน 1 ตัว (Unit, Garrison หรือ RWS)" }
    },
    {
      id: "gundam-epyon", team: "rival", name: "Gundam Epyon", model: "OZ-13MS", role: "Crimson Cataclysm",
      hp: 15, vp: 9, tl: 3, card: "assets/cards/units/st01/unit-gundam-epyon.jpg", portrait: "right",
      icon: "assets/icons/icon-gundam-epyon.png",
      weapons: [
        { id: "epyon-heat-rod", name: "Heat Rod", timeline: 2, range: 2, strength: 3, preAttack: "pull1", critical: "disarm" },
        { id: "epyon-beam-sword", name: "Beam Sword", timeline: 3, range: 1, strength: 7, critical: "damage1" }
      ],
      command: { id: "no-escape", name: "No Escape", energy: 1, text: "เลือก Unit ศัตรูภายใน Range 2 ให้ติด Slow" },
      ongoing: { name: "Exploit Weakness", text: "ได้ Strength +2 เมื่อโจมตี Unit ศัตรูที่มีสถานะผิดปกติ" },
      ongoing2: { name: "Hover", text: "ไม่สนใจผลของภูมิประเทศระหว่างการเคลื่อนที่" }
    },
    {
      id: "eva-01", team: "secret", name: "EVA-01", model: "EVA-01", role: "Berserk Test Type",
      hp: 12, vp: 9, tl: 3, card: "assets/cards/units/secret/unit-eva-01.jpg", portrait: "right",
      icon: "assets/icons/icon-eva-01.png",
      weapons: [
        { id: "progressive-knife", name: "Progressive Knife", timeline: 3, range: 1, strength: 3, critical: "fractureRepeatTimeline0", criticalTiming: "afterCombatDamage" },
        { id: "positron-rifle", name: "Positron Rifle", timeline: 4, range: 5, strength: 8, critical: "slow" }
      ],
      command: { id: "at-field", name: "AT Field", energy: 1, text: "หากไม่มี Shield Upgrade ได้รับ Shield Upgrade 1" },
      ongoing: { name: "Don’t Run Away", text: "ยูนิตนี้จะไม่ถูก Engaged" }
    },
    {
      id: "mazinger-z", team: "secret", name: "Mazinger Z", model: "MAZINGER Z", role: "Invincible Super Robot",
      hp: 17, vp: 10, tl: 4, card: "assets/cards/units/secret/unit-mazinger-z.jpg", portrait: "right",
      icon: "assets/icons/icon-mazinger-z.png",
      weapons: [
        { id: "rocket-punch", name: "Rocket Punch", timeline: 2, range: 3, strength: 3, ignoreLos: true, critical: "damage2" },
        { id: "breast-fire", name: "Breast Fire", timeline: 4, range: "SP", strength: 6, aoe: "breastFire", effect: "adjacentDamage2", critical: "fracture" }
      ],
      command: { id: "mazin-power", name: "Mazin Power", energy: 1, text: "ผลทอย 6, 7 และ 8 นับเป็น Critical ด้วย ใน Activation นี้" },
      ongoing: { name: "Super Alloy Z", text: "เมื่อ Deploy จาก Base ได้รับ Shield Upgrade 1 ทุกครั้ง" }
    },
    {
      id: "mechazawa", team: "secret", name: "Mechazawa", model: "MECHAZAWA", role: "Steel Delinquent",
      hp: 10, vp: 4, tl: 1, card: "assets/cards/units/secret/unit-mechazawa-beta04.jpg", portrait: "right",
      icon: "assets/icons/icon-mechazawa.png",
      weapons: [
        { id: "mechazawa-drill", name: "Drill", timeline: 2, range: 1, strength: 3, critical: "push1Slow" },
        { id: "laser-eyes", name: "Laser Eyes", timeline: 3, range: 3, strength: 4, critical: "push1Slow" }
      ],
      command: { id: "motorcycle", name: "Motorcycle", energy: 1, text: "เคลื่อนที่ได้อีกสูงสุด 2 ช่อง แม้จะ Move หรือ Dash ไปแล้ว" },
      response: { name: "Hacking System", text: "เมื่อ Mechazawa ทำลาย Garrison ศัตรูหรือช่วยเหลือ Garrison ฝ่ายเรา ซ่อม Damage 1 ให้ Unit ฝ่ายเรา 1 ตัวต่อ Garrison" }
    },
    {
      id: "gquuuuuux", team: "gqx", name: "GQuuuuuuX", model: "gMS-Ω", role: "Machu's Kira-Kira",
      hp: 13, vp: 8, tl: 2, card: "assets/cards/units/gqx/unit-gquuuuuux.jpg", portrait: "right",
      icon: "assets/icons/icon-gquuuuuux.png",
      ignoreForcedCollisionDamage: true, omegaPsycommuMove: 2,
      weapons: [
        { id: "gqx-heat-hawk", name: "Tomenosuke Heat Hawk", timeline: 2, range: 1, strength: 5, critical: "damage1" },
        { id: "gqx-vulcan", name: "Vulcan Guns", timeline: 2, range: 2, strength: 3, critical: "slow" }
      ],
      command: { id: "machu-kira-kira", name: "Machu Kira Kira", energy: 1, text: "ได้รับ Strength +2 จนจบ Activation" },
      ongoing: { name: "High Mobility Frame", text: "ไม่รับ Collision Damage ที่เกิดจาก Push หรือ Pull แต่ยังถูก Push/Pull และเคลื่อนตำแหน่งตามปกติ" },
      ongoing2: { name: "Omega Psycommu Active", text: "หลัง Resolve การโจมตี หากมี Critical อย่างน้อย 1 ลูก Move ได้สูงสุด 2 ช่อง" }
    },
    {
      id: "gfred", team: "gqx", name: "GFreD", model: "gMS-κ", role: "Nyaan's Psycommu",
      hp: 12, vp: 8, tl: 3, card: "assets/cards/units/gqx/unit-gfred.jpg", portrait: "right",
      icon: "assets/icons/icon-gfred.png",
      ignoreForcedCollisionDamage: true, omegaPsycommuMove: 1,
      weapons: [
        { id: "gfred-luna", name: "ES Bits — Luna", timeline: 2, range: 4, strength: 4, ignoreLos: true, critical: "slow" },
        { id: "gfred-artemis", name: "ES Bits — Artemis", timeline: 3, range: 5, strength: 5, ignoreLos: true, critical: "damage2" }
      ],
      command: { id: "nyaan-focus", name: "Nyaan Focus", energy: 1, text: "ได้รับ Accuracy +1 และผล 8 ถือเป็น Critical จนจบ Activation" },
      ongoing: { name: "High Mobility Frame", text: "ไม่รับ Collision Damage ที่เกิดจาก Push หรือ Pull แต่ยังถูก Push/Pull ตามปกติ" },
      ongoing2: { name: "Omega Psycommu Active", text: "หลัง Resolve การโจมตี หากมี Critical อย่างน้อย 1 ลูก Move ได้สูงสุด 1 ช่อง" }
    },
    {
      id: "red-gundam", team: "gqx", name: "Red Gundam", model: "RX-78-02", role: "Shuji's Red Gundam",
      hp: 13, vp: 8, tl: 1, card: "assets/cards/units/gqx/unit-red-gundam.jpg", portrait: "right",
      icon: "assets/icons/icon-red-gundam.png", dashBonus: 1,
      weapons: [
        { id: "red-gundam-beam-saber", name: "Beam Saber", timeline: 2, range: 1, strength: 3, critical: "damage2" },
        { id: "red-gundam-bits", name: "Bits", timeline: 3, range: 4, strength: 5, critical: "disarm" }
      ],
      ongoing: { name: "Three Times Faster", text: "เมื่อใช้ Dash สามารถเคลื่อนที่เพิ่มได้อีก 1 ช่อง" },
      response: { name: "Shuji Kick", text: "หลัง Dash เลือก Unit ศัตรูที่อยู่ติดกัน 1 ตัว (ใช้กับ Garrison ไม่ได้) แล้ว Push up to 1" }
    }
  ];

  const tactics = [
    { id: "built-to-last", team: "fed", name: "Built to Last", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-built-to-last.jpg", text: "ซ่อมแซม Unit ที่กำลังใช้งาน Damage 1 ต่อ Upgrade Token ทุก 1 อันที่ติดอยู่บน Unit นั้น" },
    { id: "entrenched-position", team: "fed", name: "Entrenched Position", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-entrenched-position.jpg", text: "Guntank ได้รับ Shield Upgrade 1 จากนั้นยึด Objective ที่ตัวเองยืนอยู่หรือ Objective ที่อยู่ในช่องติดกันได้ทันที" },
    { id: "forward-artillery", team: "fed", name: "Forward Artillery Position", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-forward-artillery.jpg", text: "Guncannon ได้รับ Energy 1 จากนั้นได้รับ Strength 1 ต่อ Garrison ทุก 1 อันที่ช่วยเหลือไว้; Strength นี้หมดเมื่อจบ Activation ของ Guncannon" },
    { id: "last-shot-counts", team: "fed", name: "Last Shot Counts", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-last-shot-counts.jpg", text: "Gundam ได้รับ Strength Upgrade 1; การโจมตีครั้งถัดไปของ Gundam ใช้ Timeline -1 และถ้าทำลาย Unit ศัตรูได้ จะได้รับ Strength Upgrade เพิ่มอีก 1" },
    { id: "return-fire", team: "fed", name: "Return Fire", timing: "RESPONSE", trigger: "After Combat Damage", card: "assets/cards/tactics/classic/tactic-return-fire.jpg", text: "หลังคำนวณ Damage และ Unit ฝ่ายป้องกันรอดจากการโจมตี Unit นั้นโจมตีกลับทันที โดยการโจมตีครั้งนี้ใช้ Timeline -1" },
    { id: "rookies-momentum", team: "fed", name: "Rookie’s Momentum", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-rookies-momentum.jpg", text: "Unit ที่กำลังใช้งานได้รับ Strength 2 และการโจมตีของ Unit นั้นนับผลทอย 7 และ 8 เป็น Critical; เอฟเฟกต์ทั้งหมดหมดเมื่อจบ Activation ของ Unit นี้" },
    { id: "lock-down", team: "fed", name: "Lock Down the Perimeter", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-lock-down.jpg", text: "Unit ที่กำลังใช้งานอาจทำลาย Upgrade Token 1 อันบน Unit ศัตรูภายใน Range 3 จากนั้นทำให้ Unit นั้นติด Slow" },
    { id: "shield-recovery", team: "fed", name: "Shield the Recovery", timing: "RESPONSE", trigger: "After Rescue", card: "assets/cards/tactics/classic/tactic-shield-recovery.jpg", text: "หลัง Unit ฝ่ายเราช่วยเหลือ Garrison สำเร็จ Unit นั้นได้รับ Shield Upgrade 1" },
    { id: "federation-shield", team: "fed", name: "Earth Federation Shield", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/classic/tactic-federation-shield.jpg", text: "หลังฝ่ายตรงข้ามทอยลูกเต๋าโจมตีแล้ว ลด Damage ที่ Unit ฝ่ายเราจะได้รับจากการโจมตีครั้งนี้ลง 2" },
    { id: "rescued-extraction", team: "zeon", name: "Rescued Extraction", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-rescued-extraction.jpg", text: "Zaku II: Line Breaker ช่วยเหลือ Garrison ฝ่ายเดียวกันภายใน Range 3 โดยใช้ Timeline 0 จากนั้น Zaku II ได้รับ Energy 1" },
    { id: "logistics-relay", team: "zeon", name: "Logistics Relay", timing: "RESPONSE", trigger: "After Rescue", card: "assets/cards/tactics/classic/tactic-logistics-relay.jpg", text: "หลัง Unit ฝ่ายเราช่วยเหลือ Garrison สำเร็จ Unit นั้นได้รับ Speed Upgrade 1" },
    { id: "exploited-chaos", team: "zeon", name: "Exploited Chaos", timing: "RESPONSE", trigger: "After Combat Damage", card: "assets/cards/tactics/classic/tactic-exploited-chaos.jpg", text: "เมื่อการโจมตีของ Unit ฝ่ายเราจบลง Unit ฝ่ายเราที่เป็นฝ่ายโจมตีได้รับ Energy 1 และ Strength Upgrade 1" },
    { id: "shattered-formation", team: "zeon", name: "Shattered Formation", timing: "RESPONSE", trigger: "After Combat Damage", card: "assets/cards/tactics/classic/tactic-shattered-formation.jpg", text: "หลังรับ Combat Damage หาก Unit ฝ่ายเราที่เป็นฝ่ายป้องกันรอดจากการโจมตี จะสร้าง Damage 2 ให้กับผู้โจมตี" },
    { id: "drive-them-back", team: "zeon", name: "Drive Them Back", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-drive-them-back.jpg", text: "Unit ที่กำลังใช้งานเคลื่อนที่เพิ่ม 2 ช่อง จากนั้นผลัก Unit ศัตรูที่อยู่ติดกัน 1 ช่องและสร้าง Damage 1 ให้ Unit นั้น" },
    { id: "iron-grip", team: "zeon", name: "Iron Grip", timing: "RESPONSE", trigger: "After Enemy Movement", card: "assets/cards/tactics/classic/tactic-iron-grip.jpg", text: "เมื่อ Unit ศัตรูเคลื่อนที่มาหยุดอยู่ติดกับ Zaku II: Enforcer สร้าง Damage 3 แก่ศัตรูตัวนั้น" },
    { id: "sudden-pressure", team: "zeon", name: "Sudden Pressure", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-sudden-pressure.jpg", text: "Unit ที่กำลังใช้งานสร้าง Damage 2 แก่ Unit ศัตรูทุกตัวและ Garrison ศัตรูทุกอันภายใน Range 3" },
    { id: "breaking-line", team: "zeon", name: "Breaking the Line", timing: "COMMAND", card: "assets/cards/tactics/classic/tactic-breaking-line.jpg", text: "Unit ที่กำลังใช้งานอาจทำลาย Upgrade Token 1 อันบน Unit ศัตรูภายใน Range 3 จากนั้นทำให้ Unit นั้นติด Fracture" },
    { id: "crimson-execution", team: "zeon", sharedWith:["rival"], name: "Crimson Execution", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-crimson-execution-th.webp", text: "Char’s Zaku II ทำ Dash เพิ่ม 1 ครั้งโดยใช้ Timeline 0 จากนั้นโจมตีด้วย Heat Hawk เพิ่ม 1 ครั้งโดยใช้ Timeline 0" },

    // White Devil base cards and ST-01 common tactics
    { id: "iron-blooded-tenacity", team: "white-devil", name: "Iron-Blooded Tenacity", timing: "RESPONSE", trigger: "When Destroyed", unitOnly: "barbatos-lupus-rex", card: "assets/cards/tactics/st01/st01-tactic-iron-blooded-tenacity-th.webp", text: "เมื่อ Gundam Barbatos Lupus Rex ถูกทำลาย ให้ตั้ง HP เป็น 1 แทน จากนั้น Move 2 และโจมตีด้วย Rex Claws ที่ Timeline 0" },
    { id: "heros-might", team: "st01-common", sharedWith:["white-devil","rival"], name: "Hero’s Might", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-heros-might-th.webp", text: "ถ้าฝ่ายคุณ Rescue Garrison สำเร็จอย่างน้อย 3 แห่ง Unit ที่กำลังใช้งานได้รับ Energy 2" },
    { id: "breaking-blow", team: "st01-common", sharedWith:["white-devil","rival"], name: "Breaking Blow", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/st01/st01-tactic-breaking-blow-th.webp", text: "ก่อน Attack Roll ผู้โจมตีได้รับ Strength +2 สำหรับการโจมตีครั้งนี้ และทำลาย Upgrade 1 ใบบน Target Unit ทุกตัวที่ถูกโจมตี" },
    { id: "armor-upgrade", team: "st01-common", sharedWith:["white-devil","rival"], name: "Armor Upgrade", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-armor-upgrade-th.webp", text: "Unit ที่กำลังใช้งานได้รับ Shield Upgrade 1" },
    { id: "renewed-power", team: "st01-common", sharedWith:["white-devil","rival"], name: "Renewed Power", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-renewed-power-th.webp", text: "Unit ที่กำลังใช้งานได้รับ Strength Upgrade 1" },
    { id: "limiter-release", team: "st01-common", sharedWith:["white-devil","rival"], name: "Limiter Release", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/st01/st01-tactic-limiter-release-th.webp", text: "ก่อน Attack Roll ผู้โจมตีได้รับ Strength +3 สำหรับการโจมตีครั้งนี้" },
    { id: "strikethrough", team: "st01-common", sharedWith:["white-devil","rival"], name: "Strikethrough", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/st01/st01-tactic-strikethrough-th.webp", text: "หลัง Attack Roll การโจมตีครั้งนี้สร้าง Damage +1 แก่ Target ทุกตัว" },
    { id: "epic-shot", team: "white-devil", name: "Epic Shot", timing: "ATTACK", unitOnly: "hero-gundam", card: "assets/cards/tactics/st01/st01-tactic-epic-shot-th.webp", text: "Gundam [Hero of Side 7] โจมตีด้วย Beam Rifle; Strength +2 ต่อ Unit ฝ่ายเดียวกันตัวอื่นใน Range 3 และ Critical Damage +2", weapon:{id:"epic-shot-beam-rifle",name:"Epic Shot · Beam Rifle",timeline:3,range:5,strength:7,effect:"heroAlliesStrength",critical:"damage2",tacticAttack:true} },
    { id: "sacrificial-overload", team: "white-devil", name: "Sacrificial Overload", timing: "RESPONSE", trigger: "After Combat Damage", card: "assets/cards/tactics/st01/st01-tactic-sacrificial-overload-th.webp", text: "หลัง Wing Gundam Zero เป็นฝ่ายโจมตี สร้าง Damage 2 ให้ Wing Gundam Zero และ Target แต่ละตัว" },

    // The Rival base cards and remaining ST-01 common tactics
    { id: "armor-shatter", team: "st01-common", sharedWith:["white-devil","rival"], name: "Armor Shatter", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-armor-shatter-th.webp", text: "Unit ที่กำลังใช้งานทำให้ Unit ศัตรูที่อยู่ติดกัน 1 ตัวติด Fracture" },
    { id: "field-engineers", team: "st01-common", sharedWith:["white-devil","rival"], name: "Field Engineers", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-field-engineers-th.webp", text: "Unit ที่กำลังใช้งาน Repair Damage 4" },
    { id: "thrust-boosters", team: "st01-common", sharedWith:["white-devil","rival"], name: "Thrust Boosters", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-thrust-boosters-th.webp", text: "Unit ที่กำลังใช้งานได้รับ Speed Upgrade 1" },
    { id: "quick-block", team: "st01-common", sharedWith:["white-devil","rival"], name: "Quick Block", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/st01/st01-tactic-quick-block-th.webp", text: "หลัง Attack Roll Unit ฝ่ายป้องกันที่ใช้การ์ดนี้ได้รับ Damage -3 จากการโจมตีครั้งนี้" },
    { id: "claiming-vengeance", team: "rival", name: "Claiming Vengeance", timing: "ATTACK", unitOnly: "gundam-vidar", card: "assets/cards/tactics/st01/st01-tactic-claiming-vengeance-th.webp", text: "โจมตีด้วย 110mm Rifle; หลัง Attack Roll เลือก Objective 1 จุดที่ Target ยืนอยู่หรือติดกันและยึดเป็นของฝ่ายคุณทันที; Critical ทำให้ Target ติด Disarm", weapon:{id:"claiming-vengeance-rifle",name:"Claiming Vengeance · 110mm Rifle",timeline:2,range:3,strength:4,effect:"claimObjectiveAfterRoll",critical:"disarm",tacticAttack:true} },
    { id: "ghost-step", team: "st01-common", sharedWith:["white-devil","rival"], name: "Ghost Step", timing: "COMMAND", card: "assets/cards/tactics/st01/st01-tactic-ghost-step-th.webp", text: "Unit ที่กำลังใช้งาน Move 2 Hex" },
    { id: "neutralize", team: "st01-common", sharedWith:["white-devil","rival"], name: "Neutralize", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/st01/st01-tactic-neutralize-th.webp", text: "ก่อน Attack Roll Unit ฝ่ายป้องกันได้รับ Damage -2 จากการโจมตีครั้งนี้ และทำลาย Upgrade 1 ใบบนผู้โจมตี" },
    { id: "war-edge", team: "rival", name: "War Edge", timing: "ATTACK", unitOnly: "gundam-epyon", card: "assets/cards/tactics/st01/st01-tactic-war-edge-th.webp", text: "Gundam Epyon โจมตีด้วย Beam Sword แบบพื้นที่ SP; Critical Damage +1", weapon:{id:"war-edge-beam-sword",name:"War Edge · Beam Sword",timeline:3,range:"SP",strength:8,aoe:"warEdge",critical:"damage1",tacticAttack:true} },

    { id: "berserk", team: "secret", name: "Berserk", timing: "COMMAND", unitOnly: "eva-01", card: "assets/cards/tactics/secret/tactic-berserk.jpg", text: "EVA-01 ที่มี HP มากกว่า 1 ลด HP เหลือ 1 แล้วได้รับ Speed +3, Strength +3 และ Shield +3; เมื่อถูกทำลายให้นำ Upgrade ทั้งหมดออก" },
    { id: "god-drill", team: "secret", name: "God Drill", timing: "ATTACK", unitOnly: "mechazawa", card: "assets/cards/tactics/secret/tactic-god-drill.jpg", text: "Mechazawa โจมตีแบบพื้นที่ SP; Critical Damage +1 ต่อ Critical สูงสุด +4", weapon:{id:"god-drill-attack",name:"God Drill",timeline:4,range:"SP",strength:6,aoe:"godDrill",critical:"criticalDamageUpTo4",tacticAttack:true} },
    { id: "jet-scrander", team: "secret", name: "Jet Scrander", timing: "COMMAND", unitOnly: "mazinger-z", card: "assets/cards/tactics/secret/tactic-jet-scrander.jpg", text: "Mazinger Z เคลื่อนที่ได้สูงสุด 5 ช่องเข้าหา Unit ศัตรู โดยไม่สนใจผลของภูมิประเทศ" },
    { id: "gundam-go", team: "gqx", name: "GUNDAM GO!", timing: "COMMAND", card: "assets/cards/tactics/gqx/tactic-gundam-go.jpg", text: "ยูนิตฝ่ายเดียวกันทุกตัวสามารถ Move up to 1" },
    { id: "kira-kira", team: "gqx", name: "KIRA KIRA!", timing: "COMMAND", card: "assets/cards/tactics/gqx/tactic-kira-kira.jpg", text: "ใช้ก่อนประกาศการโจมตี; สำหรับการโจมตีครั้งนี้ Damage +1 ต่อ Critical ทุก 1 ลูกที่ทอยได้ โดยไม่มีเพดาน" },
    { id: "another-timeline", team: "gqx", name: "Another Timeline", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/gqx/tactic-another-timeline.jpg", text: "หลังทอย Attack Dice แต่ก่อน Resolve สามารถทอย Attack Dice ทั้งหมดใหม่ 1 ครั้ง และต้องใช้ผลจากการทอยครั้งใหม่ทั้งหมด" }
  ];

  // English reading aids only; these fields do not participate in game rules.
  const abilityEnglish = {
    "gundam": ["Choose an allied unit within Range 3 with no more than 1 Upgrade. Give it 1 Upgrade of your choice.", "After your Attack Roll, you may re-roll 1 die that missed."],
    "guncannon": ["Apply Fracture to an enemy within Range 3.", "While this unit has at least 2 Upgrades, rolls of 7 and 8 also count as Critical Hits."],
    "guntank": ["Roll 5 dice. For each Critical rolled, deal 1 damage to every enemy within Range 4.", "While this unit has at least 2 Upgrades, gain Accuracy +1."],
    "chars-zaku": ["Make an additional Heat Hawk attack at TL 0.", "When Dashing, you may move 1 additional hex.", "After Dashing, deal Damage 1 to one adjacent enemy (Unit, Garrison or RWS)."],
    "zaku-line": ["Move up to 5 hexes toward a damaged enemy unit, ignoring terrain penalties.", "After this unit Rescues a Garrison, you may repair 2 damage on 1 allied unit."],
    "zaku-enforcer": ["Immediately capture an Objective on or adjacent to this unit's hex.", "Gain Strength +1 when attacking a damaged enemy unit."],
    "wing-zero-ew": ["This unit gains [Strength +3] this activation.", "This unit's attacks count 7's and 8's as [Crit].", "This unit ignores terrain movement penalties."],
    "gundam-vidar": ["Push 2 an adjacent enemy and deal [Damage 1] to it.", "If you control 2 or more Objectives, Move 2 and this unit gains [Strength +1] this activation."],
    "barbatos-lupus-rex": ["If this unit made a Tail Blade attack this activation, it makes an additional Rex Claws attack at [Timeline 0].", "Deal [Damage 3] to this unit. Move 2.", "While this unit has: 6 or more [Damage]: Its attacks gain [Strength +1]. 12 or more [Damage]: Its attacks gain an additional [Strength +1]."],
    "hero-gundam": ["Move 2. Beam Saber gains [Strength +1] this activation for each Garrison you've Rescued.", "After this unit Rescues a Garrison: Gain [Energy 1]."],
    "red-comet-zaku": ["This unit's attacks gain [Accuracy +2] and \"[After Attack Roll] Destroy 1 Upgrade on the target.\" this activation.", "This unit Moves 1 additional hex when Dashing.", "After this unit Dashes: It deals [Damage 1] to one adjacent enemy."],
    "gundam-epyon": ["[Slow] an enemy unit within [Range 2].", "This unit's attacks gain [Strength +2] against enemies with status effects.", "This unit ignores terrain movement penalties."],
    "eva-01": ["If this unit has no Shield Upgrades, gain 1 Shield Upgrade.", "This unit ignores Engagement."],
    "mazinger-z": ["Rolls of 6, 7 and 8 also count as Critical Hits for this activation.", "Each time this unit deploys from a Base, gain 1 Shield Upgrade."],
    "mechazawa": ["Move up to 2 additional hexes, even if this unit has already moved or Dashed.", "Whenever this unit destroys an enemy Garrison or Rescues an allied Garrison, repair 1 damage on 1 allied unit per Garrison."],
    "gquuuuuux": ["Gain Strength +2 until the end of this activation.", "Take no collision damage from Push or Pull. This unit can still be Pushed or Pulled normally.", "After resolving an attack with at least 1 Critical rolled, you may Move up to 2 hexes."],
    "gfred": ["Gain Accuracy +1 for this activation. Rolls of 8 also count as Critical Hits.", "Take no collision damage from Push or Pull. This unit can still be Pushed or Pulled normally.", "After resolving an attack with at least 1 Critical rolled, you may Move up to 1 hex."],
    "red-gundam": ["When Dashing, you may move 1 additional hex.", "After Dashing, choose 1 adjacent enemy unit and Push it up to 1 hex. Cannot target Garrisons."]
  };
  for (const unit of units) {
    const abilities = [unit.command, unit.command2, unit.ongoing, unit.ongoing2, unit.response].filter(Boolean);
    abilities.forEach((ability, index) => { ability.textEn = abilityEnglish[unit.id][index]; });
  }
  const tacticEnglish = {
    "built-to-last": "Repair 1 damage on the active unit for each Upgrade token it has.",
    "entrenched-position": "Guntank gains 1 Shield Upgrade, then immediately captures an Objective on or adjacent to its hex.",
    "forward-artillery": "Guncannon gains 1 Energy, then gains Strength +1 for each Garrison your side has Rescued, until the end of its activation.",
    "last-shot-counts": "Gundam gains 1 Strength Upgrade. Its next attack costs TL -1. If that attack defeats an enemy unit, gain 1 additional Strength Upgrade.",
    "return-fire": "After Combat Damage, if the defending allied unit survives, it immediately makes a counterattack at TL -1.",
    "rookies-momentum": "The active unit gains Strength +2, and rolls of 7 and 8 also count as Critical Hits, until the end of its activation.",
    "lock-down": "You may destroy 1 Upgrade on an enemy unit within Range 3 of the active unit, then apply Slow to that enemy unit.",
    "shield-recovery": "After an allied unit Rescues a Garrison, that unit gains 1 Shield Upgrade.",
    "federation-shield": "After the opponent's Attack Roll, reduce the damage an allied unit would take from that attack by 2.",
    "rescued-extraction": "Zaku II: Line Breaker Rescues an allied Garrison within Range 3 at TL 0, then gains 1 Energy.",
    "logistics-relay": "After an allied unit Rescues a Garrison, that unit gains 1 Speed Upgrade.",
    "exploited-chaos": "After an allied unit's attack resolves, the attacking unit gains 1 Energy and 1 Strength Upgrade.",
    "shattered-formation": "After Combat Damage, if the defending allied unit survives, it deals 2 damage to the attacker.",
    "drive-them-back": "The active unit moves 2 additional hexes, then Pushes an adjacent enemy unit up to 1 hex and deals 1 damage to that unit.",
    "iron-grip": "When an enemy unit ends a movement adjacent to Zaku II: Enforcer, deal 3 damage to that enemy unit.",
    "sudden-pressure": "The active unit deals 2 damage to every enemy unit and enemy Garrison within Range 3.",
    "breaking-line": "You may destroy 1 Upgrade on an enemy unit within Range 3 of the active unit, then apply Fracture to that enemy unit.",
    "crimson-execution": "Char's Zaku II makes an additional Dash at Timeline 0. Then, it makes an additional Heat Hawk attack at Timeline 0.",
    "iron-blooded-tenacity": "When Gundam Barbatos Lupus Rex would be defeated: Set its HP to 1 instead. It Moves 2 and makes a Rex Claws attack at Timeline 0.",
    "heros-might": "If you've Rescued 3 or more Garrisons, your active unit gains Energy 2.",
    "breaking-blow": "Before Attack Roll: The attacker gains Strength +2 this attack. Destroy 1 Upgrade on each of the targets.",
    "armor-upgrade": "Your active unit gains 1 Shield Upgrade.",
    "limiter-release": "Before Attack Roll: The attacker gains Strength +3 this attack.",
    "strikethrough": "After Attack Roll: This attack deals Damage +1.",
    "renewed-power": "Your active unit gains 1 Strength Upgrade.",
    "sacrificial-overload": "After Combat Damage: If Wing Gundam Zero (EW) attacked, deal Damage 2 to it and to each target.",
    "epic-shot": "Beam Rifle — Timeline 3, Range 5, Strength 7. Strength +2 for each other allied unit within Range 3. Critical: Damage +2.",
    "war-edge": "Beam Sword — Timeline 3, Range SP, Strength 8. Critical: Damage +1.",
    "armor-shatter": "Your active unit Fractures an adjacent enemy unit.",
    "field-engineers": "Your active unit Repairs Damage 4.",
    "thrust-boosters": "Your active unit gains 1 Speed Upgrade.",
    "quick-block": "After Attack Roll: A defender is dealt Damage -3 this attack.",
    "claiming-vengeance": "110mm Rifle — Timeline 2, Range 3, Strength 4. After Attack Roll: Capture an Objective the target is on or adjacent to. Critical: Disarm the target.",
    "ghost-step": "Your active unit Moves 2.",
    "neutralize": "Before Attack Roll: A defender is dealt Damage -2 this attack and destroys 1 Upgrade on the attacker.",
    "berserk": "If EVA-01 has more than 1 HP, reduce it to 1 HP, then gain 3 Speed, 3 Strength and 3 Shield Upgrades. When EVA-01 is defeated, remove all its Upgrades.",
    "god-drill": "Mechazawa makes an area attack using the SP pattern: TL 4, Strength 6. Critical: Damage +1 per Critical rolled, up to +4.",
    "jet-scrander": "Mazinger Z moves up to 5 hexes toward an enemy unit, ignoring terrain penalties.",
    "gundam-go": "Each allied unit may Move up to 1 hex.",
    "kira-kira": "Play before declaring an attack. For this attack, Damage +1 for each Critical rolled, with no maximum.",
    "another-timeline": "After your Attack Roll, before resolving it, you may re-roll the entire attack dice pool once. You must keep all of the new results."
  };
  tactics.forEach(card => { card.textEn = tacticEnglish[card.id]; });


  // EX-02 — supplied Thai art; official English wording.
  const rwsTypes = {
  "bit-stave": {
    "id": "bit-stave",
    "name": "BIT Stave",
    "hp": 1,
    "vp": 2,
    "range": 3,
    "text": "Blocking BIT: พันธมิตรที่อยู่ติดกันได้รับ Damage -1 จากการโจมตีของศัตรู",
    "textEn": "Blocking BIT: Allies adjacent to this are dealt Damage -1 from enemy attacks.",
    "card": "assets/cards/rws/rws-bit-stave-th.webp",
    "icon": "assets/icons/rws-bit-stave.png"
  },
  "corax": {
    "id": "corax",
    "name": "Corax",
    "hp": 1,
    "vp": 2,
    "range": 4,
    "text": "Hold In Position: พันธมิตรได้ Accuracy +1 เมื่อโจมตีศัตรูที่อยู่ติด Corax",
    "textEn": "Hold In Position: Allies gain Accuracy +1 while attacking enemies adjacent to this.",
    "card": "assets/cards/rws/rws-corax-th.webp",
    "icon": "assets/icons/rws-corax.png"
  },
  "isvara": {
    "id": "isvara",
    "name": "Íśvara B Type",
    "hp": 1,
    "vp": 2,
    "range": 2,
    "text": "Beam Saber Drones: หลัง Deploy หรือ Reposition ทำ Damage 1 แก่ Enemy Unit ที่อยู่ติดกัน 1 ตัว",
    "textEn": "Beam Saber Drones: After this is deployed or repositioned: Deal Damage 1 to an adjacent enemy unit.",
    "card": "assets/cards/rws/rws-isvara-th.webp",
    "icon": "assets/icons/rws-isvara.png"
  }
};
  units.push(...[
  {
    "id": "aerial",
    "team": "witch",
    "name": "Gundam Aerial",
    "model": "XVX-016",
    "role": "Protective Heroine",
    "hp": 16,
    "vp": 10,
    "tl": 1,
    "rwsType": "bit-stave",
    "challenge": true,
    "card": "assets/cards/units/ex02/unit-aerial-th.webp",
    "icon": "assets/icons/icon-aerial.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "aerial-beam-sabers",
        "name": "Beam Sabers",
        "timeline": 2,
        "range": 1,
        "strength": 3,
        "critical": "aerialRepeat",
        "criticalTiming": "afterCombatDamage"
      },
      {
        "id": "aerial-beam-rifle",
        "name": "Beam Rifle",
        "timeline": 4,
        "range": 4,
        "strength": 6,
        "effect": "rwsAdjacentStrength",
        "critical": "damage2"
      }
    ],
    "command": {
      "id": "bit-stave-direct",
      "name": "BIT Stave Direct",
      "energy": 0,
      "text": "Deploy หรือ Reposition BIT Stave ของยูนิตนี้ในช่องว่างภายใน Range 3",
      "textEn": "Deploy or reposition this unit’s BIT Stave on an empty hex within Range 3."
    },
    "response": {
      "id": "permet-burst",
      "name": "Permet Burst",
      "energy": 1,
      "text": "หลัง Attack Roll: ถ้ายูนิตนี้หรือพันธมิตรตัวอื่นภายใน Range 3 เป็นฝ่ายโจมตี เปลี่ยนเต๋า 1 ลูกเป็น Critical",
      "textEn": "After Attack Roll: If this unit or another allied unit within Range 3 is attacking, set 1 die to a Critical."
    },
    "response2": {
      "id": "challenge",
      "name": "Challenge",
      "energy": 0,
      "text": "ก่อน Attack Roll ถ้ายูนิตนี้ไม่ได้ป้องกัน สลับตำแหน่งกับพันธมิตรที่กำลังป้องกันใน Range 2 แล้วเป็นผู้ป้องกันแทน",
      "textEn": "Before Attack Roll: If this unit is not defending, swap it with a defending ally within Range 2. This unit becomes the defender."
    }
  },
  {
    "id": "pharact",
    "team": "witch",
    "name": "Gundam Pharact",
    "model": "FP/A-77",
    "role": "Silent Hunter",
    "hp": 12,
    "vp": 7,
    "tl": 2,
    "rwsType": "corax",
    "card": "assets/cards/units/ex02/unit-pharact-th.webp",
    "icon": "assets/icons/icon-pharact.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "beak-foot",
        "name": "Beak Foot",
        "timeline": 2,
        "range": 3,
        "strength": 3,
        "critical": "extraDice2"
      },
      {
        "id": "beam-arquebus",
        "name": "Beam Arquebus",
        "timeline": 4,
        "range": 5,
        "strength": 6,
        "effect": "disableAllShields",
        "critical": "move2IgnoreEngagement",
        "criticalTiming": "afterCombatDamage"
      }
    ],
    "hover": true,
    "command": {
      "id": "corax-direct",
      "name": "Corax Direct",
      "energy": 0,
      "text": "Deploy หรือ Reposition Corax ของยูนิตนี้ในช่องว่างภายใน Range 4",
      "textEn": "Deploy or reposition this unit’s Corax on an empty hex within Range 4."
    },
    "ongoing": {
      "id": "hover",
      "name": "Hover",
      "energy": 0,
      "text": "ไม่สนใจผลของภูมิประเทศระหว่างเคลื่อนที่",
      "textEn": "This unit ignores terrain movement penalties."
    },
    "response": {
      "id": "lockdown",
      "name": "Lockdown",
      "energy": 1,
      "text": "หลัง Combat Damage ถ้าโจมตีศัตรูที่อยู่ติด Corax ของยูนิตนี้ ทำให้ Enemy Unit นั้นติด Slow",
      "textEn": "After Combat Damage: If this unit attacked an enemy adjacent to this unit’s Corax, it applies Slow to that enemy unit."
    }
  },
  {
    "id": "darilbalde",
    "team": "witch",
    "name": "Darilbalde",
    "model": "MD-0064",
    "role": "Frontline Duelist",
    "hp": 13,
    "vp": 8,
    "tl": 3,
    "rwsType": "isvara",
    "card": "assets/cards/units/ex02/unit-darilbalde-th.webp",
    "icon": "assets/icons/icon-darilbalde.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "shackle-claw",
        "name": "Shackle Claw",
        "timeline": 2,
        "range": 2,
        "strength": 4,
        "effect": "moveToward1",
        "critical": "disarm"
      },
      {
        "id": "darilbalde-beam-saber",
        "name": "Beam Saber",
        "timeline": 3,
        "range": 1,
        "strength": 7,
        "critical": "isvaraDamage2"
      }
    ],
    "command": {
      "id": "sundering-strike",
      "name": "Sundering Strike",
      "energy": 1,
      "text": "ทำให้ Enemy Unit ที่อยู่ติดกันติด Fracture",
      "textEn": "Fracture an adjacent enemy unit."
    },
    "command2": {
      "id": "isvara-direct",
      "name": "Íśvara B Type Direct",
      "energy": 0,
      "text": "Deploy หรือ Reposition Íśvara B Type ของยูนิตนี้ในช่องว่างภายใน Range 2",
      "textEn": "Deploy or reposition this unit’s Íśvara B Type on an empty hex within Range 2."
    }
  }
]);
  tactics.push(...[
  {
    "id": "bit-assault",
    "team": "witch",
    "name": "Bit Assault",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-bit-assault-th.webp",
    "text": "Aerial ย้าย RWS ทั้งฝ่ายเราและศัตรูไปช่องว่างใดก็ได้ แล้ว RWS แต่ละตัวทำ Damage 1 แก่ Enemy Unit ที่ติดกัน",
    "textEn": "Gundam Aerial repositions all ally and enemy Remote Weapon Systems onto any empty hexes on the battlefield. Each RWS deals Damage 1 to an enemy unit adjacent to it.",
    "unitOnly": "aerial"
  },
  {
    "id": "cold-silence",
    "team": "witch",
    "name": "Cold Silence",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-cold-silence-th.webp",
    "text": "Enemy Unit ทุกตัวที่ติด Corax ของ Pharact เลื่อน Timeline +1",
    "textEn": "All enemy units adjacent to Gundam Pharact’s Corax move up 1 Timeline.",
    "unitOnly": "pharact"
  },
  {
    "id": "isvara-assault",
    "team": "witch",
    "name": "Íśvara Assault",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-isvara-assault-th.webp",
    "text": "Reposition Darilbalde ไปติด Íśvara B Type ของตนเอง การโจมตีทำ Damage +2 ใน Activation นี้",
    "textEn": "Reposition Darilbalde to a hex adjacent to its Íśvara B Type. Darilbalde’s attacks deal Damage +2 this activation.",
    "unitOnly": "darilbalde"
  },
  {
    "id": "dismantle",
    "team": "witch",
    "name": "Dismantle",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-dismantle-th.webp",
    "text": "ทำลาย Upgrade ทั้งหมดบน Enemy Unit 1 ตัวที่ติด Allied RWS",
    "textEn": "Your active unit destroys all Upgrades on an enemy unit adjacent to an allied RWS."
  },
  {
    "id": "drone-assault",
    "team": "witch",
    "name": "Drone Assault",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-drone-assault-th.webp",
    "text": "Allied RWS แต่ละตัวทำ Damage 1 แก่ Enemy ที่อยู่ติดกัน",
    "textEn": "Each allied RWS deals Damage 1 to an adjacent enemy."
  },
  {
    "id": "interference-pattern",
    "team": "witch",
    "name": "Interference Pattern",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex02/tactic-interference-pattern-th.webp",
    "text": "Active Asticassia Unit ทำให้ Enemy Unit ทุกตัวใน Range 3 ติด Disarm",
    "textEn": "Your active Asticassia unit applies Disarm to each enemy unit within Range 3."
  },
  {
    "id": "bit-shield",
    "team": "witch",
    "name": "BIT Shield",
    "timing": "RESPONSE",
    "card": "assets/cards/tactics/ex02/tactic-bit-shield-th.webp",
    "text": "Defender ได้ Damage -3 และลดอีก 1 ต่อ Allied RWS ใน Range 2",
    "textEn": "After Attack Roll: A defender is dealt Damage -3 this attack and an additional Damage -1 for each allied RWS within Range 2.",
    "trigger": "After Attack Roll"
  },
  {
    "id": "linked-strike",
    "team": "witch",
    "name": "Linked Strike",
    "timing": "RESPONSE",
    "card": "assets/cards/tactics/ex02/tactic-linked-strike-th.webp",
    "text": "Attacker ได้ Strength +3 และเพิ่มอีก 1 ต่อ Allied RWS ที่ติดเป้าหมาย",
    "textEn": "Before Attack Roll: The attacker gains Strength +3 this attack and an additional Strength +1 for each allied RWS adjacent to the target.",
    "trigger": "Before Attack Roll"
  },
  {
    "id": "interception",
    "team": "witch",
    "name": "Interception",
    "timing": "RESPONSE",
    "card": "assets/cards/tactics/ex02/tactic-interception-th.webp",
    "text": "Allied Unit ได้ Challenge ในการโจมตีครั้งนี้",
    "textEn": "Before Attack Roll: An allied unit gains Challenge this attack. (If this unit is not defending, swap it with a defending ally within Range 2. This unit becomes the defender.)",
    "trigger": "Before Attack Roll"
  }
]);

  units.push(...[
  {
    "id": "unicorn-gundam",
    "team": "unicorn",
    "name": "Unicorn Gundam (Destroy Mode)",
    "model": "RX-0",
    "role": "Laplace’s Guardian",
    "hp": 14,
    "vp": 10,
    "tl": 3,
    "card": "assets/cards/units/ex01/unit-unicorn-gundam-th.webp",
    "icon": "assets/icons/icon-unicorn-gundam.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "unicorn-beam-saber",
        "name": "Beam Saber",
        "timeline": 2,
        "range": 1,
        "strength": 4,
        "critical": "gainStrength",
        "criticalTiming": "afterCombatDamage"
      },
      {
        "id": "beam-magnum",
        "name": "Beam Magnum",
        "timeline": 4,
        "range": 4,
        "strength": 8,
        "critical": "unicornUpgradeDamage"
      }
    ],
    "londoBell": true,
    "response": {
      "id": "psycho-frame-synchrony",
      "name": "Psycho-Frame Synchrony",
      "energy": 1,
      "text": "ก่อน Attack Roll: ผู้โจมตีฝ่ายเดียวกันตัวอื่นใน Range 3 ได้ Strength +1 ต่อ Strength Upgrade ของ Unicorn",
      "textEn": "Before Attack Roll: Another attacker within Range 3 gets Strength +1 this attack for each Strength Upgrade on this unit."
    },
    "ongoing": {
      "id": "newtype-destroyer",
      "name": "Newtype Destroyer",
      "energy": 0,
      "text": "ศัตรูไม่สามารถใช้ RESPONSE เมื่อยูนิตนี้โจมตีหรือถูกโจมตี",
      "textEn": "Enemies can’t use RESPONSE abilities while this unit is attacking or being attacked."
    }
  },
  {
    "id": "delta-plus",
    "team": "unicorn",
    "name": "Delta Plus",
    "model": "MSN-001A1",
    "role": "Rapid Response",
    "hp": 11,
    "vp": 7,
    "tl": 2,
    "card": "assets/cards/units/ex01/unit-delta-plus-th.webp",
    "icon": "assets/icons/icon-delta-plus.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "delta-grenade",
        "name": "Twin-Barreled Grenade Launcher",
        "timeline": 2,
        "range": 3,
        "strength": 3,
        "critical": "slow"
      },
      {
        "id": "delta-beam-rifle",
        "name": "Beam Rifle",
        "timeline": 4,
        "range": 5,
        "strength": 6,
        "effect": "speedStrength",
        "critical": "gainSpeed"
      }
    ],
    "londoBell": true,
    "response": {
      "id": "blitzing-slash",
      "name": "Blitzing Slash",
      "energy": 1,
      "text": "หลังจบการเคลื่อนที่: สร้าง Damage 1 แก่ศัตรูทุกตัวที่เคลื่อนที่ไปติด",
      "textEn": "After this unit ends its movement: It deals Damage 1 to each enemy it moved adjacent to."
    },
    "ongoing": {
      "id": "jet-through",
      "name": "Jet Through",
      "energy": 0,
      "text": "มี Speed Upgrade อย่างน้อย 1 ใบ จะมี Hover",
      "textEn": "While this unit has at least 1 Speed Upgrade, it has Hover."
    }
  },
  {
    "id": "torohachi",
    "team": "unicorn",
    "name": "Torohachi",
    "model": "TOLRO-800",
    "role": "Petite Mobile Suit",
    "hp": 8,
    "vp": 5,
    "tl": 1,
    "card": "assets/cards/units/ex01/unit-torohachi-th.webp",
    "icon": "assets/icons/icon-torohachi.png",
    "portrait": "right",
    "weapons": [
      {
        "id": "armored-frame",
        "name": "Armored Frame",
        "timeline": 2,
        "range": 1,
        "strength": 3,
        "critical": "shieldUpgradeDamage"
      }
    ],
    "command": {
      "id": "rescue-maneuver",
      "name": "Rescue Maneuver",
      "energy": 1,
      "text": "Rescue Garrison ฝ่ายเดียวกันใน Range 3",
      "textEn": "Rescue an allied Garrison within Range 3."
    },
    "command2": {
      "id": "material-transfer",
      "name": "Material Transfer",
      "energy": 0,
      "text": "จัดสรร Upgrade ใหม่ระหว่าง Torohachi กับ Allied Unit อื่นใน Range 3",
      "textEn": "Redistribute Upgrades among this unit and another allied unit within Range 3."
    },
    "response": {
      "id": "supply",
      "name": "Supply",
      "energy": 0,
      "text": "หลังยูนิตนี้ Rescue Garrison สำเร็จ: ได้รับ Shield Upgrade 1",
      "textEn": "After this unit Rescues a Garrison: Gain 1 Shield Upgrade."
    }
  }
]);
  tactics.push(...[
  {
    "id": "psycho-frame-overload",
    "team": "unicorn",
    "name": "Psycho-Frame Overload",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-psycho-frame-overload-th.webp",
    "text": "Unicorn ทำ Damage เท่าจำนวน Upgrade ของตนแก่ศัตรู 1 ตัวใน Range 2",
    "textEn": "Unicorn Gundam deals Damage equal to the number of Upgrades on it to an enemy within Range 2.",
    "unitOnly": "unicorn-gundam"
  },
  {
    "id": "critical-rescue",
    "team": "unicorn",
    "name": "Critical Rescue",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-critical-rescue-th.webp",
    "text": "Torohachi Move 5 แล้ว Rescue Garrison ฝ่ายเราทุกแห่งที่เคลื่อนที่ประชิดผ่าน",
    "textEn": "Torohachi Moves 5. After it ends its movement, it Rescues each allied Garrison it moved adjacent to.",
    "unitOnly": "torohachi"
  },
  {
    "id": "swift-appropriation",
    "team": "unicorn",
    "name": "Swift Appropriation",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-swift-appropriation-th.webp",
    "text": "Delta Plus นำ Energy 1 และ Upgrade 1 จาก Unit ใน Range 3",
    "textEn": "Delta Plus takes Energy 1 and 1 Upgrade from a unit within Range 3.",
    "unitOnly": "delta-plus"
  },
  {
    "id": "full-system-burn",
    "team": "unicorn",
    "name": "Full System Burn",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-full-system-burn-th.webp",
    "text": "Active Londo Bell Unit ได้ Speed +3 และ Hover ใน Activation นี้",
    "textEn": "Your active Londo Bell unit gains Speed +3 and Hover this activation."
  },
  {
    "id": "on-site-integration",
    "team": "unicorn",
    "name": "On-Site Integration",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-on-site-integration-th.webp",
    "text": "Active Unit ได้ Upgrade 1 ใบตามที่เลือก",
    "textEn": "Your active unit gains 1 Upgrade of your choice."
  },
  {
    "id": "salvage-systems",
    "team": "unicorn",
    "name": "Salvage Systems",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-salvage-systems-th.webp",
    "text": "Active Unit Repair Damage 3 ถ้า HP เต็ม ได้ Energy 1",
    "textEn": "Your active unit Repairs Damage 3. Then, if it has full HP, it gains Energy 1."
  },
  {
    "id": "special-ops",
    "team": "unicorn",
    "name": "Special OPs",
    "timing": "COMMAND",
    "card": "assets/cards/tactics/ex01/tactic-special-ops-th.webp",
    "text": "เลือก Londo Bell Unit บนสนามสูงสุด 3 ตัว ได้ Upgrade ตัวละ 1 ใบ คนละประเภท",
    "textEn": "Up to three of your Londo Bell units on the battlefield gain 1 different Upgrade of your choice."
  },
  {
    "id": "target-reacquisition",
    "team": "unicorn",
    "name": "Target Reacquisition",
    "timing": "RESPONSE",
    "card": "assets/cards/tactics/ex01/tactic-target-reacquisition-th.webp",
    "text": "ทอย Miss ใหม่กี่ลูกก็ได้ หากทอยใหม่อย่างน้อย 3 ลูก จั่ว 1 ใบ",
    "textEn": "Reroll any number of misses. If you reroll 3 or more misses, draw 1 card.",
    "trigger": "After Attack Roll"
  },
  {
    "id": "grunts-guard",
    "team": "unicorn",
    "name": "Grunt’s Guard",
    "timing": "RESPONSE",
    "card": "assets/cards/tactics/ex01/tactic-grunts-guard-th.webp",
    "text": "Defender 1 ตัวได้รับ Damage -4 หากมี VP ต่ำกว่า Attacker",
    "textEn": "A defender is dealt Damage -4 this attack if it is worth less VP than the attacker.",
    "trigger": "After Attack Roll"
  }
]);
  // PA01 (Promotional Pack 01). Text follows the printed English cards (card-data, checked against card images).
  const challengeAbility = { id: "challenge", name: "Challenge", energy: 0, text: "ก่อน Attack Roll: ถ้ายูนิตนี้ไม่ได้เป็นฝ่ายป้องกัน สลับตำแหน่งกับพันธมิตรที่ถูกโจมตีภายใน Range 2 แล้วยูนิตนี้เป็นฝ่ายป้องกันแทน", textEn: "[Before Attack Roll] If this unit is not defending, swap it with a defending ally within [Range 2]. This unit becomes the defender." };
  units.push(...[
    {
      id: "pa-gundam", team: "pa01", name: "Gundam [Elite Mobile Suit]", model: "RX-78-2", role: "Elite Mobile Suit",
      hp: 17, vp: 10, tl: 1, challenge: true, card: "assets/cards/units/pa01/pa01-u01.webp", icon: "assets/icons/gundam.png", portrait: "right",
      weapons: [
        { id: "pa-gundam-beam-saber", name: "Beam Saber", timeline: 2, range: 1, strength: 3, textEn: "Critical: [After Combat Damage] [Fracture] the target.", critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "pa-gundam-beam-rifle", name: "Beam Rifle", timeline: 3, range: 3, strength: 5, textEn: "Critical: [Disarm] the target.", critical: "disarm" }
      ],
      response: { id: "toss-away", name: "Toss Away", energy: 1, text: "หลัง Attack Roll: ถ้ายูนิตนี้เป็นผู้โจมตี ให้ Push 2 เป้าหมาย", textEn: "[After Attack Roll] If this unit is attacking, it Pushes 2 the target." },
      response2: { id: "inspiring-presence", name: "Inspiring Presence", energy: 0, text: "หลัง Attack Roll: ถ้าพันธมิตรตัวอื่นภายใน Range 2 เป็นผู้โจมตี ทอยใหม่ลูกที่ Miss ได้สูงสุด 3 ลูก", textEn: "[After Attack Roll] If an another allied unit within [Range 2] is attacking, reroll up to 3 misses." },
      response3: challengeAbility
    },
    {
      // Printed PA01-U02 has no Challenge (third box empty); the Bandai web list adds one. Card image wins (user 2026-12-25).
      id: "pa-guncannon", team: "pa01", name: "Guncannon [In Position]", model: "RX-77-2", role: "In Position",
      hp: 12, vp: 7, tl: 2, card: "assets/cards/units/pa01/pa01-u02.webp", icon: "assets/icons/guncannon.png", portrait: "right",
      weapons: [
        { id: "pa-240mm", name: "240mm Low-Recoil Cannon", timeline: 2, range: "SP", strength: 3, textEn: "AoE (4 hexes). Critical: [After Combat Damage] [Fracture] the targets.", aoe: "paCannon", critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "pa-guncannon-beam-rifle", name: "Beam Rifle", timeline: 4, range: 4, strength: 7, textEn: "This attack also targets each enemy adjacent to the target. Critical: [Damage +1].", effect: "alsoAdjacentEnemies", critical: "damage1" }
      ],
      ongoing: { id: "firing-line", name: "Firing Line", text: "ถ้ายูนิตนี้ยังไม่ได้เคลื่อนที่ใน Activation นี้ การโจมตีได้ Accuracy +1 และ Strength +1", textEn: "If this unit hasn't moved this activation, its attacks gain [Accuracy +1] and [Strength +1]." },
      response: { id: "stunning-shot", name: "Stunning Shot", energy: 1, text: "หลัง Combat Damage: ถ้ายูนิตนี้เป็นผู้โจมตี เป้าหมายทุกตัวเลื่อน Timeline ขึ้น 1", textEn: "[After Combat Damage] If this unit attacked, each target moves up 1 [Timeline]." }
    },
    {
      id: "pa-guntank", team: "pa01", name: "Guntank [Battlefield Bombarder]", model: "RX-75", role: "Battlefield Bombarder",
      hp: 13, vp: 7, tl: 2, card: "assets/cards/units/pa01/pa01-u03.webp", icon: "assets/icons/guntank.png", portrait: "right",
      weapons: [
        { id: "pa-120mm", name: "120mm Low-Recoil Cannons", timeline: 2, range: 4, strength: 2, textEn: "This attack ignores Line of Sight. Critical: [Disarm] the target.", ignoreLos: true, critical: "disarm" },
        { id: "pa-bop-missile", name: "Quadruple Bop Missile", timeline: 3, range: "SP", strength: 5, textEn: "AoE (7 hexes). Critical: [Damage +1].", aoe: "bopMissile", critical: "damage1" }
      ],
      response: { id: "coordinated-payload", name: "Coordinated Payload", energy: 1, text: "ก่อน Attack Roll: ถ้ายูนิตนี้เป็นผู้โจมตี ได้ Strength +2 ในการโจมตีนี้ ต่อพันธมิตรตัวอื่นภายใน Range 3", textEn: "[Before Attack Roll] If this unit is attacking, it gains [Strength +2] this attack for each other allied unit within [Range 3]." },
      response2: { id: "crowd-control", name: "Crowd Control", energy: 0, text: "หลัง Combat Damage: ถ้ายูนิตนี้ทำ Damage ใส่ศัตรู 2 ตัวขึ้นไปในการโจมตีนี้ จั่วการ์ด 1 ใบ", textEn: "[After Combat Damage] If this unit dealt [Damage] to 2 or more enemies this attack, draw 1 card." }
    }
  ]);
  tactics.push(...[
    { id: "protective-shot", team: "pa01", name: "Protective Shot", timing: "RESPONSE", trigger: "After Enemy Movement", unitOnly: "pa-gundam", card: "assets/cards/tactics/pa01/pa01-t01.webp", text: "หลังศัตรูจบการเคลื่อนที่ภายใน Range 3 ของ Gundam: Gundam โจมตีด้วย Beam Rifle ใส่ศัตรูนั้นทันทีที่ Timeline 1", textEn: "After an enemy ends its movement within [Range 3] of this unit: Gundam immediately makes a Beam Rifle attack at [Timeline 1] against it." },
    { id: "all-in", team: "pa01", name: "All In", timing: "COMMAND", unitOnly: "pa-guncannon", card: "assets/cards/tactics/pa01/pa01-t02.webp", text: "Guncannon โจมตีด้วย 240mm Low-Recoil Cannon เพิ่มอีก 1 ครั้งที่ Timeline 0", textEn: "Guncannon makes an additional 240mm Low-Recoil Cannon attack at [Timeline 0]." },
    { id: "bulwark-siege", team: "pa01", name: "Bulwark Siege", timing: "COMMAND", unitOnly: "pa-guntank", card: "assets/cards/tactics/pa01/pa01-t03.webp", text: "Guntank เคลื่อนที่ 2 แล้วทำให้ Unit ศัตรูทุกตัวภายใน Range 2 ติด Fracture", textEn: "Guntank Moves 2. Then, it applies [Fracture] to each enemy unit within [Range 2]." },
    { id: "formative-strength", team: "pa01", name: "Formative Strength", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/pa01/pa01-t04.webp", text: "ผู้โจมตีได้ Accuracy +2 และ Strength +2 ในการโจมตีนี้ ถ้าอยู่ภายใน Range 3 ของพันธมิตรตัวอื่น", textEn: "[Before Attack Roll] The attacker gains [Accuracy +2] and [Strength +2] this attack if it is within [Range 3] of another allied unit." },
    { id: "saylas-encouragement", team: "pa01", name: "Sayla’s Encouragement", timing: "RESPONSE", trigger: "After Damage", card: "assets/cards/tactics/pa01/pa01-t05.webp", text: "หลัง Unit ฝ่ายเราได้รับ Damage: Unit นั้นได้ Energy 2", textEn: "After an allied unit is dealt [Damage]: It gains [Energy 2]." },
    { id: "breaker-sweep", team: "pa01", name: "Breaker Sweep", timing: "COMMAND", card: "assets/cards/tactics/pa01/pa01-t06.webp", text: "ยูนิตที่กำลัง Activate ทำลาย Upgrade ได้สูงสุด 2 ชิ้นบน Unit ศัตรูภายใน Range 2", textEn: "Your active unit destroys up to 2 Upgrades on an enemy unit within [Range 2]." },
    { id: "systematic-elimination", team: "pa01", name: "Systematic Elimination", timing: "COMMAND", trigger: "Before Attack Roll", card: "assets/cards/tactics/pa01/pa01-t07.webp", text: "ก่อน Attack Roll: ถ้าฝ่ายคุณทำลาย Garrison ไปแล้ว 3 อันขึ้นไป ผู้โจมตีได้ Strength +4 ในการโจมตีนี้", textEn: "[Before Attack Roll] If you've defeated 3 or more Garrisons, the attacker gains [Strength +4] this attack." },
    { id: "counter-attack", team: "pa01", name: "Counter Attack", timing: "RESPONSE", trigger: "After Combat Damage", card: "assets/cards/tactics/pa01/pa01-t08.webp", text: "หลัง Combat Damage: ถ้าฝ่ายป้องกันของเรารอด ให้โจมตีกลับ Unit ศัตรูผู้โจมตีที่ Timeline -1", textEn: "[After Combat Damage] If the allied defender survives, it makes an attack against the attacking enemy unit at [Timeline -1]." },
    { id: "interference", team: "pa01", name: "Interference", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/pa01/pa01-t09.webp", text: "ผู้โจมตีได้ Accuracy -2 ในการโจมตีนี้", textEn: "[Before Attack Roll] The attacker gets [Accuracy -2] this attack." }
  ]);
  // DX01 Deluxe Set 01: units and tactics that name no scenario, excluding the Carriers (White Base, Musai).
  const basicModel = { id: "basic-model", name: "Basic Model", energy: 0, text: "เมื่อยูนิตนี้ถูกทำลาย: โทษ Timeline ลดลง 1", textEn: "When this unit is defeated: It takes 1 less [Timeline] penalty." };
  const hoverAbility = { id: "hover", name: "Hover", text: "ยูนิตนี้ไม่รับโทษจาก terrain ตอนเคลื่อนที่", textEn: "This unit ignores terrain movement penalties." };
  const judgementOfZeon = { id: "judgement-of-zeon", name: "Judgement of Zeon", text: "Damage ที่ไม่ใช่ combat ที่ยูนิตนี้และยูนิต Zeon ฝ่ายเราภายใน 4 ช่องทำกับศัตรู +1", textEn: "Increase the non-combat [Damage] dealt to enemies by this unit and other allied Zeon units within 4 hexes of it by 1." };
  units.push(...[
    {
      id: "dx-gundam", team: "dx01", name: "Gundam [Committed to the End]", model: "RX-78-2", role: "Committed to the End",
      hp: 12, vp: 8, tl: 4, card: "assets/cards/units/dx01/dx01-u01-th.webp", icon: "assets/icons/gundam.png", portrait: "right",
      weapons: [
        { id: "dx-gundam-beam-rifle", name: "Beam Rifle", timeline: 2, range: 3, strength: 4, textEn: "Critical: [After Combat Damage] [Fracture] the target.", critical: "fracture", criticalTiming: "afterCombatDamage" },
        { id: "dx-hyper-bazooka", name: "Hyper Bazooka", timeline: 4, range: 4, strength: 7, textEn: "[Strength +3] while targeting enemies worth 9 or more VP. Critical: [Damage +1] for each [Crit] rolled (max. +4).", effect: "strengthVsHighVp", critical: "criticalDamageUpTo4" }
      ],
      command: { id: "federation-icon", name: "Federation Icon", energy: 0, text: "ยูนิต Earth Federation ฝ่ายเราตัวอื่นภายใน 4 ช่อง Move 2", textEn: "Another allied Earth Federation unit within 4 hexes Moves 2." },
      response: { id: "newtype-reflexes", name: "Newtype Reflexes", energy: 1, text: "หลัง Attack Roll: ถ้ายูนิตนี้เป็นผู้โจมตี เปลี่ยนเต๋า 2 ลูกเป็น Crit", textEn: "[After Attack Roll] If this unit is attacking, it sets 2 of those dice to [Crit]." }
    },
    {
      id: "dx-guncannon", team: "dx01", name: "Guncannon [Bastion of Fire]", model: "RX-77-2", role: "Bastion of Fire",
      hp: 14, vp: 8, tl: 2, card: "assets/cards/units/dx01/dx01-u02-th.webp", icon: "assets/icons/guncannon.png", portrait: "right",
      weapons: [
        { id: "dx-240mm", name: "240mm Low-Recoil Cannon", timeline: 2, range: 3, strength: 3, textEn: "Critical: [Disarm] the target.", critical: "disarm" },
        { id: "dx-guncannon-beam-rifle", name: "Beam Rifle", timeline: 3, range: 3, strength: 4, textEn: "[After Attack Roll] Push 2 the target. Critical: Gain [Energy 1].", effect: "afterRollPush2", critical: "gainEnergy" }
      ],
      response: { id: "cowardly-shot", name: "Cowardly Shot", energy: 1, text: "หลัง Combat Damage: ถ้ายูนิตนี้เป็นผู้โจมตี ให้เป้าหมายติด Slow", textEn: "[After Combat Damage] If this unit attacked, [Slow] the target." },
      response2: { id: "reactive-fire", name: "Reactive Fire", energy: 0, text: "หลังศัตรูจบการเคลื่อนที่ติดกับยูนิตนี้: ทำ Damage 2 ใส่ศัตรูนั้น", textEn: "After an enemy ends its movement adjacent to this unit: Deal [Damage 2] to that enemy." }
    },
    {
      id: "dx-guntank", team: "dx01", name: "Guntank [Long-Range Support]", model: "RX-75", role: "Long-Range Support",
      hp: 11, vp: 7, tl: 3, card: "assets/cards/units/dx01/dx01-u03-th.webp", icon: "assets/icons/guntank.png", portrait: "right",
      weapons: [
        { id: "dx-bop-missile", name: "Quadruple Bop Missile", timeline: 2, range: "SP", strength: 3, textEn: "AoE (7 hexes). Critical: [Damage +1].", aoe: "bopMissile", critical: "damage1" },
        { id: "dx-120mm", name: "120mm Low-Recoil Cannons", timeline: 4, range: 4, strength: 7, textEn: "Critical: [Disarm] the target.", critical: "disarm" }
      ],
      command: { id: "long-range-assault", name: "Long Range Assault", energy: 1, text: "Low-Recoil Cannons ได้ Range +3 และไม่ต้องใช้ Line of Sight ใน Activation นี้", textEn: "Low-Recoil Cannons gains [Range +3] and ignores Line of Sight this activation." },
      ongoing: { id: "entrenched", name: "Entrenched", text: "ขณะยูนิตนี้อยู่บนหรือติดกับ Objective ได้ Strength +2 และศัตรูเคลื่อนย้ายยูนิตนี้ไม่ได้", textEn: "While this unit is on or adjacent to an Objective, it gains [Strength +2] and can't be moved by enemies." },
      response: { id: "fueled", name: "Fueled", energy: 0, text: "หลังยูนิตนี้ Deploy: ได้ Energy 1", textEn: "After this unit deploys: It gains [Energy 1]." }
    },
    {
      id: "dx-gm", team: "dx01", name: "GM", model: "RGM-79", role: "Federation Backbone",
      hp: 10, vp: 6, tl: 1, challenge: true, basicModel: true, card: "assets/cards/units/dx01/dx01-u04-th.webp", icon: "assets/icons/dx-gm.png", portrait: "right",
      weapons: [
        { id: "dx-beam-spray-gun", name: "Beam Spray Gun", timeline: 2, range: 3, strength: 2, textEn: "[Accuracy +1]. Critical: Push 1 the target.", accuracyBonus: 1, critical: "push1" },
        { id: "dx-gm-beam-saber", name: "Beam Saber", timeline: 3, range: 1, strength: 6, textEn: "Critical: Destroy 1 Upgrade on the target.", critical: "destroyUpgrade" }
      ],
      response: { id: "guard", name: "Guard", energy: 1, text: "หลัง Attack Roll: ถ้ายูนิตนี้ใช้ Challenge ในการโจมตีนี้ ได้ Shield Upgrade 1", textEn: "[After Attack Roll] If this unit used Challenge this attack, it gains 1 [Shield] Upgrade." },
      response2: basicModel,
      response3: challengeAbility
    },
    {
      id: "dx-ball", team: "dx01", name: "Ball", model: "RB-79", role: "Tactical Pod",
      hp: 10, vp: 5, tl: 2, hover: true, card: "assets/cards/units/dx01/dx01-u05-th.webp", icon: "assets/icons/dx-ball.png", portrait: "right",
      weapons: [
        { id: "dx-180mm", name: "180mm Cannon", timeline: 2, range: 3, strength: 3, textEn: "Critical: Gain [Energy 1].", critical: "gainEnergy" }
      ],
      command: { id: "emergency-repairs", name: "Emergency Repairs", energy: 1, text: "ยูนิตฝ่ายเราตัวอื่นภายใน Range 3 Repair Damage 1 ต่อ Garrison ที่ฝ่ายเรา Rescue แล้ว", textEn: "Another allied unit within [Range 3] Repairs [Damage 1] for each Garrison you've Rescued." },
      response: { id: "attitude-control-vernier", name: "Attitude Control Vernier", energy: 0, text: "หลังยูนิตนี้ Rescue Garrison: Move 2", textEn: "After this unit Rescues a Garrison: Move 2." },
      ongoing: hoverAbility
    },
    {
      id: "dx-zaku-i", team: "dx01", name: "Zaku I", model: "MS-05B", role: "Early Prototype",
      hp: 9, vp: 5, tl: 1, basicModel: true, card: "assets/cards/units/dx01/dx01-u07-th.webp", icon: "assets/icons/zaku-heat-hawk.png", portrait: "right",
      weapons: [
        { id: "dx-knuckle-shield", name: "Knuckle Shield", timeline: 2, range: 1, strength: 3, textEn: "Critical: Push 2 the target.", critical: "push2" },
        { id: "dx-zaku-i-bazooka", name: "Zaku Bazooka", timeline: 3, range: 3, strength: 5, textEn: "Critical: [Damage +1].", critical: "damage1" }
      ],
      command: { id: "push-through", name: "Push Through", energy: 1, text: "Move 1 แล้ว Push 2 Unit ศัตรูที่อยู่ติดกัน", textEn: "Move 1. Push 2 an adjacent enemy unit." },
      response: basicModel
    },
    {
      id: "dx-rick-dom", team: "dx01", name: "Rick Dom", model: "MS-09R", role: "Charging Bulwark",
      hp: 12, vp: 6, tl: 3, hover: true, card: "assets/cards/units/dx01/dx01-u08-th.webp", icon: "assets/icons/dx-rick-dom.png", portrait: "right",
      weapons: [
        { id: "dx-heat-saber", name: "Heat Saber", timeline: 2, range: 1, strength: 4, textEn: "Critical: [Slow] the target.", critical: "slow" },
        { id: "dx-giant-bazooka", name: "Giant Bazooka", timeline: 4, range: 4, strength: 7, textEn: "[After Attack Roll] Destroy 1 Upgrade on the target. Critical: [Damage +1].", effect: "destroyUpgrade", critical: "damage1" }
      ],
      response: { id: "tri-star-assault", name: "Tri-Star Assault", energy: 1, text: "หลัง Combat Damage: ถ้าศัตรูภายใน Range 4 โจมตีพันธมิตรตัวอื่น ทำ Damage 3 ใส่ศัตรูนั้น", textEn: "[After Combat Damage] If an enemy within [Range 4] attacked another ally, deal [Damage 3] to that enemy." },
      ongoing: hoverAbility
    },
    {
      id: "dx-zeong", team: "dx01", name: "Zeong", model: "MSN-02", role: "Zeon's Final Weapon",
      hp: 13, vp: 9, tl: 3, hover: true, card: "assets/cards/units/dx01/dx01-u09-th.webp", icon: "assets/icons/dx-zeong.png", portrait: "right",
      weapons: [
        { id: "dx-waist-mega", name: "Waist Mega Particle Cannon", timeline: 2, range: 2, strength: 4, textEn: "Critical: [Slow] the target.", critical: "slow" },
        { id: "dx-arm-mega", name: "Arm Mega Particle Cannon", timeline: 4, range: "SP", strength: 6, textEn: "AoE (7 hexes). [Before Attack Roll] Once per attack, this unit may spend up to [Energy 1] to gain [Strength +2] this attack. Critical: [Damage +1].", aoe: "bopMissile", effect: "energyStrength2", critical: "damage1" }
      ],
      response: { id: "emergency-escape", name: "Emergency Escape", energy: 1, text: "เมื่อยูนิตนี้จะถูกทำลาย: ลบ Damage ทั้งหมดแล้ว Transform เป็น Zeong Head แทน", textEn: "When this unit would be defeated: Remove all [Damage] from it and it Transforms into Zeong Head instead." },
      ongoing: judgementOfZeon,
      ongoing2: hoverAbility
    },
    {
      id: "dx-zaku-minelayer", team: "dx01", name: "Zaku Minelayer", model: "MS-06F", role: "Minefield Architect",
      hp: 12, vp: 7, tl: 2, card: "assets/cards/units/dx01/dx01-u10-th.webp", icon: "assets/icons/zaku-bazooka.png", portrait: "right",
      weapons: [
        { id: "dx-minelayer-heat-hawk", name: "Heat Hawk", timeline: 2, range: 1, strength: 3, textEn: "Critical: [Disarm] the target.", critical: "disarm" },
        { id: "dx-minelayer-machine-gun", name: "Machine Gun", timeline: 3, range: 3, strength: 5, textEn: "Critical: Push 2 the target.", critical: "push2" }
      ],
      command: { id: "mine-cluster", name: "Mine Cluster", energy: 1, text: "วาง Space Mines ได้สูงสุด 2 อันบนช่องว่างภายใน Range 3", textEn: "Deploy up to 2 Space Mines on empty hexes within [Range 3]." },
      command2: { id: "mine-pack-thrusters", name: "Mine Pack Thrusters", energy: 0, text: "Move 1 เข้าหาหรือออกจาก Space Mine ฝ่ายเราภายใน Range 3 แล้วเก็บ Space Mines ที่ยูนิตนี้อยู่บนหรือติดกันกลับเข้า supply", textEn: "Move 1 towards or away from an allied Space Mine within [Range 3]. Add any number of allied Space Mines this unit is on or adjacent to to its supply." },
      ongoing: { id: "space-mines", name: "Space Mines (6)", text: "หลังศัตรูจบการเคลื่อนที่บนหรือติดกับ Space Mine ฝ่ายเรา: Mine ระเบิด Zaku Minelayer ทำ Damage 2 ใส่ศัตรูทุกตัวที่อยู่บนหรือติดกับมัน แล้วกลับเข้า supply", textEn: "After an enemy unit ends a movement on or adjacent to an allied Space Mine: Detonate that Space Mine—Zaku Minelayer deals [Damage 2] to each enemy on or adjacent to it and return it to its supply." }
    },
    {
      id: "dx-oggo", team: "dx01", name: "Oggo", model: "MP-02A", role: "Last Reserves",
      hp: 8, vp: 5, tl: 2, hover: true, card: "assets/cards/units/dx01/dx01-u11-th.webp", icon: "assets/icons/dx-oggo.png", portrait: "right",
      weapons: [
        { id: "dx-oggo-120mm", name: "120mm Machine Gun", timeline: 2, range: 3, strength: 3, textEn: "Critical: [Disarm] the target.", critical: "disarm" }
      ],
      command: { id: "saturated-fire", name: "Saturated Fire", energy: 1, text: "120mm Machine Gun โจมตีศัตรูเพิ่มอีก 1 ตัวภายใน Range 3 ใน Activation นี้", textEn: "120mm Machine Gun targets an additional enemy within [Range 3] this activation." },
      response: { id: "artillery-support", name: "Artillery Support", energy: 0, text: "หลัง Combat Damage: ทำ Damage 1 ใส่ศัตรูทุกตัวภายใน Range 3 ที่ถูกพันธมิตรตัวอื่นโจมตี", textEn: "[After Combat Damage] Deal [Damage 1] to each enemy within [Range 3] that was attacked by another ally." },
      ongoing: hoverAbility
    }
  ]);
  // Zeong Head (DX01-U09A) is not in a squad: Zeong Transforms into it (FAQ Q.42).
  const zeongHead = {
    id: "dx-zeong-head", name: "Zeong Head", hp: 3, vp: 9, card: "assets/cards/units/dx01/dx01-u09a-th.webp",
    weapons: [{ id: "dx-head-mega", name: "Head Mega Particle Cannon", timeline: 2, range: 3, strength: 4, textEn: "[Accuracy +1]. Critical: [Damage +2].", accuracyBonus: 1, critical: "damage2" }],
    response: { id: "vengeful-echo", name: "Vengeful Echo", energy: 0, text: "หลังยูนิตนี้ถูกทำลาย: Transform กลับเป็น Zeong (Zeong กลับเข้า Reserve)", textEn: "After this unit is defeated: It Transforms into Zeong (return Zeong to your Reserve)." },
    ongoing: judgementOfZeon, ongoing2: hoverAbility
  };
  // Reinforcement versions (DX01-U05A, DX01-U11A): added by Ball / Oggo Reinforcements, removed from the game when defeated.
  const reinforcements = {
    "dx-ball": { hp: 5, card: "assets/cards/units/dx01/dx01-u05a-th.webp" },
    "dx-oggo": { hp: 4, card: "assets/cards/units/dx01/dx01-u11a-th.webp" }
  };
  tactics.push(...[
    { id: "last-shooting", team: "dx01", name: "Last Shooting", timing: "RESPONSE", trigger: "When Defeated", unitOnly: "dx-gundam", card: "assets/cards/tactics/dx01/dx01-t01-th.webp", text: "Beam Rifle (TL0 · R4 · S5): เมื่อ Gundam จะถูกผู้โจมตีทำลาย ก่อนกลับเข้า Reserve ให้โจมตีนี้ Critical: Damage +5", textEn: "Beam Rifle (Timeline 0 | Range 4 | Strength 5): When Gundam would be defeated by an attacker, before returning it to your Reserve, make this attack. Critical: [Damage +5]." },
    { id: "cowardly-reflex", team: "dx01", name: "Cowardly Reflex", timing: "RESPONSE", trigger: "After Enemy Movement", unitOnly: "dx-guncannon", card: "assets/cards/tactics/dx01/dx01-t02-th.webp", text: "หลังศัตรูจบการเคลื่อนที่ภายใน Range 3 ของ Guncannon: Guncannon Move 3", textEn: "After an enemy ends its movement within [Range 3] of Guncannon: Guncannon Moves 3." },
    { id: "dig-in", team: "dx01", name: "Dig In", timing: "COMMAND", unitOnly: "dx-guntank", card: "assets/cards/tactics/dx01/dx01-t03-th.webp", text: "Guntank ยึด Objective ที่อยู่บนหรือติดกัน แล้วโจมตีด้วย Quadruple Bop Missile เพิ่มที่ Timeline 1", textEn: "Guntank captures an Objective it is on or adjacent to. Then, it makes an additional Quadruple Bop Missile attack at [Timeline 1]." },
    { id: "bold-stand", team: "dx01", name: "Bold Stand", timing: "RESPONSE", trigger: "Before Attack Roll", unitOnly: "dx-gm", card: "assets/cards/tactics/dx01/dx01-t04-th.webp", text: "ก่อน Attack Roll: GM ใช้ Challenge กับยูนิตภายใน Range 4 ได้ในการโจมตีนี้ และ GM รับ Damage -2 ในการโจมตีนี้", textEn: "[Before Attack Roll] GM may use Challenge on units within [Range 4] this attack. GM is dealt [Damage -2] this attack." },
    { id: "ball-reinforcements", team: "dx01", name: "Ball Reinforcements", timing: "COMMAND", unitOnly: "dx-ball", card: "assets/cards/tactics/dx01/dx01-t05-th.webp", text: "เพิ่ม Ball Reinforcement เข้า Reserve แล้ววาง Timeline token ท้ายรอบถัดไป เมื่อถูกทำลายให้นำทั้งยูนิตและ Timeline token ออกจากเกม", textEn: "Add a Ball Reinforcement to your Reserve and place its [Timeline] token at the end of the next round. After it is defeated, remove both the unit and its [Timeline] token from the game." },
    { id: "federation-advance", team: "dx01", name: "Federation Advance", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t06-th.webp", text: "ยูนิต Earth Federation ฝ่ายเราทุกตัว Move 1 โดยไม่สนใจ Engagement และ terrain การโจมตีครั้งถัดไปของยูนิตที่ทำงานอยู่ใน Activation นี้ได้ Strength +2", textEn: "Each allied Earth Federation unit Moves 1, ignoring Engagement and terrain penalties. Your active unit's next attack this activation gains [Strength +2]." },
    { id: "pin-down", team: "dx01", name: "Pin Down", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t07-th.webp", text: "ยูนิตที่ทำงานอยู่ทำให้ Unit ศัตรูภายใน Range 2 ติด Slow แล้วยูนิตที่ทำงานอยู่และพันธมิตรตัวอื่นภายใน Range 2 ของยูนิตนั้นได้ Energy 1", textEn: "Your active unit applies [Slow] to an enemy unit within [Range 2]. Then, your active unit and each other allied unit within [Range 2] of that unit gains [Energy 1]." },
    { id: "three-man-team", team: "dx01", name: "Three Man Team", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t08-th.webp", text: "Gundam (RX-78-2), Guncannon (RX-77-2) และ Guntank (RX-75) ฝ่ายเรา แต่ละตัวโจมตีด้วยอาวุธ Timeline 2 เพิ่มได้ 1 ครั้งที่ Timeline 1", textEn: "Your allied (RX-78-2) Gundam, (RX-77-2) Guncannon, and (RX-75) Guntank may each make an additional [Timeline 2] attack at [Timeline 1]." },
    { id: "white-base-support", team: "dx01", name: "White Base Support", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t09-th.webp", text: "Garrison ฝ่ายเรา Move 2 แล้วถ้าติดกับยูนิตฝ่ายเรา ยูนิตนั้น Rescue มัน ถ้าฝ่ายเรา Rescue Garrison ครบ 3 แล้ว จั่วการ์ด 1 ใบ", textEn: "An allied Garrison Moves 2. Then, if it is adjacent to an allied unit, that unit Rescues it. If you've Rescued 3 or more Garrisons, draw 1 card." },
    { id: "federation-fire", team: "dx01", name: "Federation Fire", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/dx01/dx01-t10-th.webp", text: "ก่อน Attack Roll: ยูนิต Earth Federation ที่กำลังโจมตีได้ Strength +4 ในการโจมตีนี้", textEn: "[Before Attack Roll] The attacking Earth Federation unit gains [Strength +4] this attack." },
    { id: "dx-federation-shield", team: "dx01", name: "Federation Shield", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/dx01/dx01-t11-th.webp", text: "หลัง Attack Roll: ฝ่ายป้องกัน Earth Federation ของเรารับ Damage -2 ในการโจมตีนี้ และได้ Shield Upgrade 1", textEn: "[After Attack Roll] An allied Earth Federation defender is dealt [Damage -2] this attack and gains 1 [Shield] Upgrade." },
    { id: "formation-defense", team: "dx01", name: "Formation Defense", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/dx01/dx01-t12-th.webp", text: "หลัง Attack Roll: ฝ่ายป้องกันทุกตัวรับ Damage -3 ในการโจมตีนี้", textEn: "[After Attack Roll] Each defender is dealt [Damage -3] this attack." },
    { id: "contest-ground", team: "dx01", name: "Contest Ground", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t13-th.webp", text: "ยูนิตที่ทำงานอยู่ contest Objective ที่อยู่บนหรือติดกัน", textEn: "Your active unit contests an Objective it is on or adjacent to." },
    { id: "patch-system", team: "dx01", name: "Patch System", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t14-th.webp", text: "ยูนิตที่ทำงานอยู่ Repair Damage 2 และล้าง status ทั้งหมด", textEn: "Your active unit Repairs [Damage 2] and removes all status effects." },
    { id: "defensive-matrix", team: "dx01", name: "Defensive Matrix", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/dx01/dx01-t15-th.webp", text: "หลัง Attack Roll: ถ้าการโจมตีนี้ใช้ Timeline 3 หรือน้อยกว่า Damage -4", textEn: "[After Attack Roll] If this attack is [Timeline 3] or less, it deals [Damage -4]." },
    { id: "veteran-swing", team: "dx01", name: "Veteran Swing", timing: "RESPONSE", trigger: "After Attack Roll", unitOnly: "dx-zaku-i", card: "assets/cards/tactics/dx01/dx01-t16-th.webp", text: "หลัง Attack Roll: ถ้า Zaku I เป็นผู้โจมตี เปลี่ยนเต๋า 1 ลูกเป็น Crit และ collision Damage ที่มันทำใน Activation นี้ +1", textEn: "[After Attack Roll] If Zaku I is attacking, set 1 die to a [Crit]. Increase collision [Damage] dealt by it this activation by 1." },
    { id: "three-pronged-assault", team: "dx01", name: "Three-Pronged Assault", timing: "ATTACK", unitOnly: "dx-rick-dom", card: "assets/cards/tactics/dx01/dx01-t17-th.webp", weapon: { id: "three-pronged-bazooka", name: "Three-Pronged Assault · Bazooka", timeline: 2, range: 3, strength: 5, critical: "damage2", effect: "threePronged" }, text: "Bazooka (TL2 · R3 · S5): หลัง Combat Damage พันธมิตรตัวอื่นภายใน Range 3 ของยูนิตนี้ Move 2 เข้าหาเป้าหมาย แล้วโจมตีเป้าหมายได้ Critical: Damage +2", textEn: "Bazooka (Timeline 2 | Range 3 | Strength 5): [After Combat Damage] Each other allied unit within [Range 3] of this unit Moves 2 towards the target, then may make an attack against the target. Critical: [Damage +2]." },
    { id: "dominion-of-zeong", team: "dx01", name: "Dominion of Zeong", timing: "COMMAND", unitOnly: "dx-zeong", card: "assets/cards/tactics/dx01/dx01-t18-th.webp", text: "Zeong ทำ Damage 1 ใส่ศัตรูทุกตัวภายใน Range 3", textEn: "Zeong deals [Damage 1] to each enemy within [Range 3]." },
    { id: "minefield-cascade", team: "dx01", name: "Minefield Cascade", timing: "COMMAND", unitOnly: "dx-zaku-minelayer", card: "assets/cards/tactics/dx01/dx01-t19-th.webp", text: "Space Mines ฝ่ายเราสูงสุด 2 อัน Move 1 โดยไม่สนใจ terrain แล้วจุดระเบิด Space Mines ฝ่ายเรากี่อันก็ได้", textEn: "Up to two allied Space Mines Move 1 ignoring terrain penalties. Then, Detonate any number of allied Space Mines." },
    { id: "oggo-reinforcements", team: "dx01", name: "Oggo Reinforcements", timing: "COMMAND", unitOnly: "dx-oggo", card: "assets/cards/tactics/dx01/dx01-t20-th.webp", text: "เพิ่ม Oggo Reinforcement เข้า Reserve แล้ววาง Timeline token ท้ายรอบถัดไป เมื่อถูกทำลายให้นำทั้งยูนิตและ Timeline token ออกจากเกม", textEn: "Add an Oggo Reinforcement to your Reserve and place its [Timeline] token at the end of the next round. After it is defeated, remove both the unit and its [Timeline] token from the game." },
    { id: "clean-shot", team: "dx01", name: "Clean Shot", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t21-th.webp", text: "ยูนิตที่ทำงานอยู่ทำ Damage 1 ใส่ Unit ศัตรูภายใน Range 3 ถ้าทำลายได้ จั่วการ์ด 1 ใบ", textEn: "Your active unit deals [Damage 1] to an enemy unit within [Range 3]. If this defeats it, draw 1 card." },
    { id: "guerrilla-tactics", team: "dx01", name: "Guerrilla Tactics", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t22-th.webp", text: "Garrison ฝ่ายเรา Move 2 แล้วทำ Damage 2 ใส่ศัตรูที่อยู่ติดกัน", textEn: "An allied Garrison Moves 2. Then, it deals [Damage 2] to an adjacent enemy." },
    { id: "through-the-debris", team: "dx01", name: "Through the Debris", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t23-th.webp", text: "การโจมตีครั้งถัดไปของยูนิต Zeon ที่ทำงานอยู่ใน Activation นี้ได้ Strength +2 และไม่ต้องใช้ Line of Sight", textEn: "Your active Zeon unit's next attack this activation gains [Strength +2] and ignores Line of Sight." },
    { id: "zeonic-devotion", team: "dx01", name: "Zeonic Devotion", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t24-th.webp", text: "ยูนิต Zeon ฝ่ายเราแต่ละตัวทำ Damage 1 ใส่ศัตรูภายใน Range 2", textEn: "Each allied Zeon unit deals [Damage 1] to an enemy within [Range 2]." },
    { id: "colony-suppression", team: "dx01", name: "Colony Suppression", timing: "RESPONSE", trigger: "After Non-Combat Damage", card: "assets/cards/tactics/dx01/dx01-t25-th.webp", text: "หลัง Unit ศัตรูได้รับ Damage ที่ไม่ใช่ combat: ให้ติด Fracture และ Slow", textEn: "After an enemy unit is dealt non-combat [Damage]: [Fracture] and [Slow] it." },
    { id: "zaku-ambush-tactics", team: "dx01", name: "Zaku Ambush Tactics", timing: "RESPONSE", trigger: "After Enemy Movement", card: "assets/cards/tactics/dx01/dx01-t26-th.webp", text: "หลังศัตรูจบการเคลื่อนที่ภายใน Range 3 ของยูนิต Zeon ฝ่ายเรา: ยูนิตนั้นโจมตีศัตรูนั้น", textEn: "After an enemy ends its movement within [Range 3] of an allied Zeon unit: That allied unit makes an attack against that enemy." },
    { id: "zeon-fortification", team: "dx01", name: "Zeon Fortification", timing: "RESPONSE", trigger: "After Attack Roll", card: "assets/cards/tactics/dx01/dx01-t27-th.webp", text: "หลัง Attack Roll: ฝ่ายป้องกัน 1 ตัวรับ Damage -2 ในการโจมตีนี้ แล้วถ้ารอดจากการโจมตีนี้ ทำ Damage 2 ใส่ผู้โจมตี", textEn: "[After Attack Roll] A defender is dealt [Damage -2] this attack. Then, if it survives this attack, it deals [Damage 2] to the attacker." },
    { id: "focus", team: "dx01", name: "Focus", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t28-th.webp", text: "ยูนิตที่ทำงานอยู่ได้ Energy 1", textEn: "Your active unit gains [Energy 1]." },
    { id: "dx-shoulder-bash", team: "dx01", name: "Shoulder Bash", timing: "COMMAND", card: "assets/cards/tactics/dx01/dx01-t29-th.webp", text: "ยูนิตที่ทำงานอยู่ Push 2 ศัตรูที่อยู่ติดกัน", textEn: "Your active unit Pushes 2 an adjacent enemy." },
    { id: "underdog-strike", team: "dx01", name: "Underdog Strike", timing: "RESPONSE", trigger: "Before Attack Roll", card: "assets/cards/tactics/dx01/dx01-t30-th.webp", text: "ก่อน Attack Roll: ผู้โจมตีได้ Strength +4 ในการโจมตีนี้ ถ้ามี VP น้อยกว่าฝ่ายป้องกันตัวใดตัวหนึ่ง", textEn: "[Before Attack Roll] The attacker gains [Strength +4] this attack if it is worth fewer VP than any defenders." }
  ]);
  const featureCoordinates = {
    bases: [{ q: 7, r: 0, team: "zeon" }, { q: 7, r: 12, team: "fed" }],
    garrisons: {
      zeon: [[0,3],[13,3],[8,5],[3,6],[2,9],[11,9],[8,10]],
      fed: [[3,3],[6,3],[12,4],[11,6],[6,8],[1,10],[14,10]]
    },
    objectives: [[8,8],[6,5],[1,6],[13,6]],
    energy: [[12,5],[2,8]],
    upgrades: [[1,2],[11,2],[4,4],[7,6],[0,7],[14,6],[10,9],[3,10],[13,10]]
  };

  // Registered against the unobstructed Sleeping Leviathan terrain reference.
  // The terrain is rotationally symmetric around the center hex (7,6): dark crown = level 2, light mesas/ring = level 1.
  const elevation2 = [[7,5],[6,6],[7,6],[8,6],[6,7],[7,7],[8,7]];
  // Both Bases sit on elevation 1 in Sleeping Leviathan (user ruling 2026-12-15; Azure Fang Bases are ground level).
  const elevation1 = [
    [7,0],[7,12],
    [1,2],[11,2],
    [1,3],[3,3],[4,3],[6,3],[10,3],
    [7,4],[12,4],
    [5,5],[6,5],[8,5],[9,5],[12,5],
    [3,6],[4,6],[5,6],[9,6],[10,6],[11,6],
    [4,7],[5,7],[9,7],[10,7],
    [2,8],[6,8],[7,8],[8,8],
    [2,9],[11,9],[13,9],
    [3,10],[4,10],[8,10],[10,10],[13,10]
  ];

  // Scenario data is intentionally separated from the renderer so new maps can be
  // added without duplicating combat logic. Sleeping Leviathan remains the default.
  const sleepingLeviathan = {
    id: "sleeping-leviathan", name: "Sleeping Leviathan", cols: 15, rows: 13,
    featureCoordinates, objectiveValues: [5,5,8,8], elevation1, elevation2, water: []
  };

  // Azure Fang reconstructed against the official board reference supplied for Beta14.
  // The printed board has 14 cells in even columns and 13 in odd columns; the seven
  // bottom odd-column coordinates are outside the physical board. Water is level 0
  // terrain, while every pink-marked/dark-green hill hex in the reference is level 1.
  const azureFangFeatures = {
    bases: [{ q: 14, r: 0, team: "zeon" }, { q: 0, r: 13, team: "fed" }],
    garrisons: {
      zeon: [[7,0],[0,5],[2,6],[7,5],[12,5],[3,10],[12,10],[9,12]],
      fed: [[5,0],[2,3],[11,2],[2,8],[7,7],[12,7],[14,8],[7,12]]
    },
    objectives: [[4,4],[8,5],[6,8],[10,9]],
    energy: [[2,7],[12,6]],
    upgrades: [[2,1],[7,2],[14,4],[5,5],[7,6],[9,7],[0,9],[7,10],[12,12]]
  };
  const azureFangWater = [
    [3,5],[3,6],[3,7],[3,8],
    [4,6],[4,7],[4,8],[4,9],
    [5,6],[5,7],[5,8],[5,9],
    [6,3],[6,4],[6,5],[6,6],[6,7],[6,8],[6,9],[6,10],
    [7,3],[7,4],[7,8],[7,9],
    [8,3],[8,4],[8,5],[8,6],[8,7],[8,8],[8,9],[8,10],
    [9,3],[9,4],[9,5],[9,6],
    [10,4],[10,5],[10,6],[10,7],
    [11,4],[11,5],[11,6],[11,7]
  ];
  // Azure Fang Bases are ground level (user ruling 2026-12-15).
  // Elevation 2 (user ruling 2026-12-21): the garrisons at (2,6) and (12,7) sit on level-2 hills,
  // not level 1. Every other hill hex is level 1.
  const azureFangElevation1 = [
    [0,5],[0,6],[0,8],[0,9],
    [2,1],[2,7],[2,10],
    [3,4],[3,9],[3,10],
    [4,4],[4,10],
    [5,0],[5,3],
    [6,0],[6,1],
    [7,0],[7,2],[7,10],[7,12],
    [8,12],[8,13],
    [9,9],[9,12],
    [10,3],[10,9],
    [11,2],[11,3],[11,8],
    [12,3],[12,6],[12,12],
    [14,4],[14,5],[14,7],[14,8]
  ];
  const azureFangElevation2 = [[2,6],[12,7]];
  const azureFangInvalidCells = [[1,13],[3,13],[5,13],[7,13],[9,13],[11,13],[13,13]];
  const azureFang = {
    id: "azure-fang", name: "Azure Fang", cols: 15, rows: 14, invalidCells: azureFangInvalidCells,
    featureCoordinates: azureFangFeatures, elevation1: azureFangElevation1, elevation2: azureFangElevation2, water: azureFangWater
  };

  // DX01 / OP01 boards share Azure Fang's 15x14 grid (odd columns stop at row 12).
  // Read hex by hex from the official scenario PDFs (2026-12-18); bases sit at ground level.
  const lockdown = {
    id: "operation-lockdown", name: "Operation Lockdown", cols: 15, rows: 14, invalidCells: azureFangInvalidCells,
    featureCoordinates: {
      bases: [{ q: 7, r: 0, team: "zeon" }, { q: 7, r: 12, team: "fed" }],
      garrisons: {
        zeon: [[2,2],[12,2],[3,5],[12,6],[0,9],[8,9],[11,9]],
        fed: [[11,3],[0,4],[8,4],[3,7],[12,7],[2,11],[12,11]]
      },
      objectives: [[7,6],[1,2],[1,10],[11,6]],
      energy: [[1,6],[13,6]],
      upgrades: [[0,2],[11,2],[4,4],[9,5],[3,6],[9,7],[4,9],[11,10],[0,11]]
    },
    objectiveValues: [8,5,5,5],
    impassable: [[7,3],[5,4],[6,5],[5,6],[8,6],[8,7],[5,8],[6,8],[7,9]],
    elevation1: [[0,1],[0,2],[0,3],[0,10],[0,11],[0,12],[1,1],[1,2],[1,3],[1,6],[1,9],[1,10],[1,11],[2,2],[2,3],[2,4],[2,6],[2,7],[2,9],[2,10],[2,11],[3,1],[3,4],[3,8],[3,11],[9,5],[9,7],[11,2],[11,3],[11,6],[11,9],[11,10],[12,2],[12,3],[12,6],[12,7],[12,10],[12,11],[13,6]],
    elevation2: [[3,2],[3,3],[3,9],[3,10],[11,5],[11,7]],
    water: []
  };
  const gravedigger = {
    id: "operation-gravedigger", name: "Operation Gravedigger", cols: 15, rows: 14, invalidCells: azureFangInvalidCells,
    featureCoordinates: {
      bases: [{ q: 7, r: 0, team: "zeon" }, { q: 7, r: 12, team: "fed" }],
      garrisons: {
        zeon: [[12,0],[4,2],[5,5],[1,7],[11,7],[2,10],[11,12]],
        fed: [[3,0],[12,3],[3,5],[13,5],[9,7],[10,11],[2,13]]
      },
      objectives: [[7,6],[0,6],[14,7]],
      energy: [[2,6],[12,7]],
      upgrades: [[11,0],[0,4],[8,4],[14,5],[0,8],[6,9],[14,9],[3,12]],
      interactionPoints: [[3,2],[11,10]]
    },
    objectiveValues: [5,8,8],
    impassable: [[5,3],[7,3],[8,3],[7,9],[9,9],[6,10]],
    minovsky: [[3,1],[2,2],[3,2],[2,3],[3,3],[4,3],[9,3],[7,4],[8,4],[9,4],[5,5],[6,5],[7,5],[8,5],[9,5],[5,6],[6,6],[7,6],[8,6],[9,6],[5,7],[6,7],[7,7],[8,7],[9,7],[5,8],[6,8],[7,8],[8,8],[5,9],[6,9],[11,9],[10,10],[11,10],[12,10],[10,11],[11,11],[12,11]],
    // Light blue = elevation 1, dark blue = elevation 2 (darker is higher, as on the Lockdown city board).
    elevation1: [[11,0],[1,4],[0,4],[2,5],[0,6],[2,6],[2,7],[3,9],[11,3],[12,6],[12,7],[12,8],[13,8],[14,7],[14,9],[3,12]],
    elevation2: [[0,5],[1,5],[1,6],[0,7],[13,6],[13,7],[14,6],[14,8]], water: []
  };
  // Two Bases per side in the corners; Objective 1 is the Singularity, 2-5 the Stabilization Nodes.
  const shatteredVortex = {
    id: "shattered-vortex", name: "Shattered Vortex", cols: 15, rows: 14, invalidCells: azureFangInvalidCells,
    featureCoordinates: {
      bases: [{ q: 0, r: 0, team: "zeon" }, { q: 14, r: 0, team: "zeon" }, { q: 0, r: 13, team: "fed" }, { q: 14, r: 13, team: "fed" }],
      garrisons: {
        zeon: [[2,3],[9,3],[1,6],[9,6],[7,7],[5,9],[12,10]],
        fed: [[5,3],[12,3],[5,6],[13,6],[7,5],[9,9],[2,10]]
      },
      objectives: [[7,6],[2,4],[12,4],[2,9],[12,9]],
      energy: [[0,6],[14,7]],
      upgrades: [[4,2],[7,1],[10,2],[3,6],[11,6],[0,7],[14,6],[4,11],[7,11],[10,11]]
    },
    objectiveValues: [5,5,5,5,5],
    // Light blue = elevation 1, dark blue = elevation 2.
    elevation1: [[1,6],[2,3],[2,10],[3,2],[3,6],[3,10],[4,2],[4,11],[10,2],[10,11],[11,2],[11,6],[11,10],[12,3],[12,10],[13,6]],
    elevation2: [[0,6],[0,7],[14,6],[14,7],[4,4],[10,9],[4,9],[10,4],[5,3],[9,9],[9,3],[5,9],[7,0],[7,12],[7,1],[7,11],[7,5],[7,7]], water: []
  };

  const maps = {
    "sleeping-leviathan": sleepingLeviathan,
    "azure-fang": azureFang,
    "operation-lockdown": lockdown,
    "operation-gravedigger": gravedigger,
    "shattered-vortex": shatteredVortex
  };

  const data = {
    teams: {
      fed: { name: "Earth Federation", short: "E.F.S.F.", color: "#36b7ff", phaseTwoTacticDraw: 3 },
      zeon: { name: "Principality of Zeon", short: "ZEON", color: "#ff405a", phaseTwoTacticDraw: 3 },
      "white-devil": { name: "White Devil", short: "WHITE DEVIL", color: "#36b7ff", phaseTwoTacticDraw: 3 },
      rival: { name: "The Rival", short: "THE RIVAL", color: "#ff405a", phaseTwoTacticDraw: 3 },
      secret: { name: "Secret", short: "SECRET", color: "#36b7ff", phaseTwoTacticDraw: 0 },
      gqx: { name: "GQX", short: "GQX", color: "#bdf7ff", phaseTwoTacticDraw: 0 },
      witch: { name: "The Witch from Mercury", short: "WITCH", color: "#82dfcf", phaseTwoTacticDraw: 3 },
      unicorn: { name: "Unicorn Gundam", short: "UNICORN", color: "#e8bd75", phaseTwoTacticDraw: 3 },
      pa01: { name: "Earth Federation [PA-01]", short: "PA-01", color: "#7fb2ff", phaseTwoTacticDraw: 3 }
    },
    factionOrder: ["fed", "zeon", "white-devil", "rival", "secret", "gqx", "witch", "unicorn", "pa01"],
    // Each ST-01 side samples independently from this pool, then shuffles with its three base cards.
    st01CommonPool: ["armor-shatter","field-engineers","heros-might","thrust-boosters","breaking-blow","quick-block","armor-upgrade","ghost-step","renewed-power","limiter-release","neutralize","strikethrough"],
    st01CommonDraw: 6,
    tacticDecks: {
      fed: ["built-to-last","entrenched-position","forward-artillery","last-shot-counts","return-fire","rookies-momentum","lock-down","shield-recovery","federation-shield"],
      zeon: ["rescued-extraction","logistics-relay","exploited-chaos","shattered-formation","drive-them-back","iron-grip","sudden-pressure","breaking-line","crimson-execution"],
      "white-devil": ["epic-shot","sacrificial-overload","iron-blooded-tenacity"],
      rival: ["crimson-execution","war-edge","claiming-vengeance"],
      secret: ["berserk","god-drill","jet-scrander"],
      gqx: ["gundam-go","kira-kira","another-timeline"],
      witch: ["bit-assault", "cold-silence", "isvara-assault", "dismantle", "drone-assault", "interference-pattern", "bit-shield", "linked-strike", "interception"],
      pa01: ["protective-shot", "all-in", "bulwark-siege", "formative-strength", "saylas-encouragement", "breaker-sweep", "systematic-elimination", "counter-attack", "interference"],
      unicorn: ["psycho-frame-overload", "critical-rescue", "swift-appropriation", "full-system-burn", "on-site-integration", "salvage-systems", "special-ops", "target-reacquisition", "grunts-guard"]
    },
    rules: {
      advance: { distance: 3, timeline: 0 },
      dash: { distance: 2, timeline: 2 },
      rescue: { timeline: 2, vp: 2 },
      movement: { garrisonsBlock: true },
      garrison: { defeatVp: 2 },
      objective: { phaseVp: 5 }
    },
    units,
    tactics,
    zeongHead,
    reinforcements,
    rwsTypes,
    maps,
    map: sleepingLeviathan,
    mysteryPool: ["shield","shield","shield","shield","shield","speed","speed","speed","speed","speed","strength","strength","strength","strength","strength"]
  };

  // Other cards a unit plays with (RWS, Zeong Head, Reinforcement version, Space Mines), shown under its unit card.
  data.otherCards = unit => {
    const id = unit?.originalId || unit?.id, r = reinforcements[id];
    return [unit?.rwsType && rwsTypes[unit.rwsType], id === "dx-zeong" && zeongHead, r && { name: `${unit.name} Reinforcement`, card: r.card },
      id === "dx-zaku-minelayer" && { name: "Space Mines", card: "assets/cards/units/dx01/dx01-u10a-th.webp" }].filter(c => c && c.card !== unit.card);
  };

  root.GA_DATA = data;
  if (typeof module !== "undefined" && module.exports) module.exports = data;
})(typeof window !== "undefined" ? window : globalThis);
