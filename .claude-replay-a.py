src = open('game.js').read()

# 1. replay state + push + viewer, inserted before checkpoint()
o1 = '''  function checkpoint(idle=false) {
    if(!state||state.status!=="playing")return;
    try{localStorage.setItem(SAVE_KEY,JSON.stringify({at:Date.now(),body:packGame(),idle}));}catch(_){/* full or private mode */}
    persistTraining();
  }'''
n1 = '''  // --- Replay history (user 2026-12-20): one snapshot per activation start, shipped in the match
  // record and replayable from the battle report with play/pause/step/speed. Thinking waits disappear
  // naturally: every step is a full board state, shown as the game looked at that moment.
  let replayBuf=[],replayMode=false,replaySteps=[],replayIdx=0,replayTimer=null;
  const REPLAY_MAX=240;
  function replayPush(body){
    replayBuf.push({n:(state.history||[]).length,body});
    if(replayBuf.length>REPLAY_MAX)replayBuf=replayBuf.filter((_,i)=>i%2===0);  // keep every other: halve resolution, keep order
  }
  function replayShow(i){
    if(i<0||i>=replaySteps.length)return;
    replayIdx=i;
    const s=replaySteps[i];
    restoreGame(s.body,{fromTitle:i===0,idle:true});
    const prev=i>0?replaySteps[i-1]:null,delta=(state.history||[]).slice(prev?prev.n:0);
    const hud=$("#replay-hud");
    if(hud){const box=hud.querySelector(".replay-delta");
      if(box)box.innerHTML=delta.length?delta.map(l=>`<li>${String(l).replace(/</g,"&lt;")}</li>`).join(""):"<li>—</li>";
      const c=hud.querySelector(".replay-count");if(c)c.textContent=`${i+1} / ${replaySteps.length}`;}
  }
  function replayStep(d){replayShow(Math.max(0,Math.min(replaySteps.length-1,replayIdx+d)));}
  function replayPlayPause(btn){
    if(replayTimer){clearInterval(replayTimer);replayTimer=null;btn.textContent="▶";return;}
    const ms=Number($("#replay-hud select")?.value||1200);
    btn.textContent="⏸";
    replayTimer=setInterval(()=>{if(replayIdx>=replaySteps.length-1){clearInterval(replayTimer);replayTimer=null;btn.textContent="▶";return;}replayStep(1);},ms);
  }
  function replayExit(){
    if(replayTimer){clearInterval(replayTimer);replayTimer=null;}
    replayMode=false;$("#replay-hud")?.remove();
    returnToTitle();
  }
  async function replayOpen(text){
    let arr=null;
    try{arr=JSON.parse(await gzipText(text,"gunzip"));}catch(_){return;}
    if(!Array.isArray(arr)||!arr.length)return;
    replaySteps=arr;replayIdx=0;replayMode=true;
    $("#replay-hud")?.remove();
    const hud=document.createElement("div");
    hud.id="replay-hud";
    hud.innerHTML=`<span class="replay-cap">REPLAY</span><span class="replay-count"></span>
      <button type="button" data-rp="start" title="ไปต้นเกม">⏮</button>
      <button type="button" data-rp="back" title="ย้อน 1 activation">◀</button>
      <button type="button" data-rp="play" title="เล่น / พัก">▶</button>
      <button type="button" data-rp="fwd" title="ไป 1 activation">▶|</button>
      <select aria-label="ความเร็ว"><option value="2500">ช้า</option><option value="1200" selected>ปกติ</option><option value="600">เร็ว</option><option value="250">เร็วมาก</option></select>
      <button type="button" data-rp="exit" title="ออกจาก replay">✕</button>
      <ol class="replay-delta"></ol>`;
    hud.addEventListener("click",e=>{const b=e.target.closest("[data-rp]");if(!b)return;
      const a=b.dataset.rp;
      if(a==="exit")replayExit();
      else if(a==="start")replayShow(0);
      else if(a==="back")replayStep(-1);
      else if(a==="fwd")replayStep(1);
      else if(a==="play")replayPlayPause(b);
    });
    document.body.appendChild(hud);
    replayShow(0);
  }
  function checkpoint(idle=false) {
    if(!state||state.status!=="playing"||replayMode)return;  // replay viewing must never write the real save
    const body=packGame();
    replayPush(body);
    try{localStorage.setItem(SAVE_KEY,JSON.stringify({at:Date.now(),body,idle}));}catch(_){/* full or private mode */}
    persistTraining();
  }'''
assert o1 in src
src = src.replace(o1, n1)
open('game.js', 'w').write(src)
print('part A ok')
