src = open('game.js').read()

o1 = '''  async function replayOpen(text){
    let arr=null;
    try{arr=JSON.parse(await gzipText(text,"gunzip"));}catch(_){return;}
    if(!Array.isArray(arr)||!arr.length)return;
    replaySteps=arr;replayIdx=0;replayMode=true;'''
n1 = '''  // Two replay sources: snapshot games (full board states) and log-only fallback for records
  // recorded before snapshots existed - the log has every event line, so the timeline still replays.
  let replayLogMode=false,replayLines=[];
  async function replayOpen(text,logLines){
    let arr=null;
    if(text){try{arr=JSON.parse(await gzipText(text,"gunzip"));}catch(_){return;}}
    if(Array.isArray(arr)&&arr.length){replayLogMode=false;replayLines=[];}
    else if(Array.isArray(logLines)&&logLines.length){replayLogMode=true;replayLines=logLines.map(l=>String(l));arr=replayLines.map((l,i)=>({n:i+1}));}
    else return;
    replaySteps=arr;replayIdx=0;replayMode=true;'''
assert o1 in src
src = src.replace(o1, n1)

o2 = '''  function replayShow(i){
    if(i<0||i>=replaySteps.length)return;
    replayIdx=i;
    const s=replaySteps[i];
    restoreGame(s.body,{fromTitle:i===0,idle:true});
    const prev=i>0?replaySteps[i-1]:null,delta=(state.history||[]).slice(prev?prev.n:0);'''
n2 = '''  function replayShow(i){
    if(i<0||i>=replaySteps.length)return;
    replayIdx=i;
    const hud0=$("#replay-hud");
    if(replayLogMode){  // log-only replay: no snapshots exist, walk the recorded event lines
      replayIdx=i;
      if(hud0){const box=hud0.querySelector(".replay-delta");
        if(box){const from=Math.max(0,i-6);
          box.innerHTML=replayLines.slice(from,i+1).map((l,k)=>`<li${from+k===i?' class="replay-now"':""}>${String(l).replace(/</g,"&lt;")}</li>`).join("");
          box.scrollTop=box.scrollHeight;}
        const c=hud0.querySelector(".replay-count");if(c)c.textContent=`${i+1} / ${replayLines.length}`;}
      return;
    }
    const s=replaySteps[i];
    restoreGame(s.body,{fromTitle:i===0,idle:true});
    const prev=i>0?replaySteps[i-1]:null,delta=(state.history||[]).slice(prev?prev.n:0);'''
assert o2 in src
src = src.replace(o2, n2)

o3 = 'globalThis.GA_BRIDGE={replayLog:()=>replayBuf,gzipText:(t,w)=>gzipText(t,w),replayOpen:text=>replayOpen(text),volume:()=>'
n3 = 'globalThis.GA_BRIDGE={replayLog:()=>replayBuf,gzipText:(t,w)=>gzipText(t,w),replayOpen:(text,logLines)=>replayOpen(text,logLines),volume:()=>'
assert o3 in src
src = src.replace(o3, n3)
open('game.js','w').write(src)

h = open('index.html').read()
h = h.replace('game.js?v=beta15-7-90','game.js?v=beta15-7-91')
open('index.html','w').write(h)
print('ok')
