// Lays Thai text + original badge crops over the cleaned card, lets Chromium wrap Thai, shrinks to fit.
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
const [,,jobsFile,outDir,fontDir]=process.argv;
const jobs=JSON.parse(fs.readFileSync(jobsFile,'utf8'));fs.mkdirSync(outDir,{recursive:true});
const url=p=>'file://'+path.resolve(p);
const font=w=>`@font-face{font-family:T;font-weight:${w};src:url(${url(fontDir+`/noto-sans-thai-looped-thai-${w}-normal.woff2`)})}@font-face{font-family:T;font-weight:${w};src:url(${url(fontDir+`/noto-sans-thai-looped-latin-${w}-normal.woff2`)});unicode-range:U+0000-00FF,U+2000-206F}`;
(async()=>{
  const b=await chromium.launch({executablePath:process.env.CHROME||undefined});const pg=await b.newPage();
  for(const j of jobs){
    await pg.setViewportSize({width:j.W,height:j.H});
    const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;');
    const boxes=j.boxes.map((x,bi)=>{
      const html=esc(x.text).replace(/\n/g,'<br>').replace(/«([^»]*)»/g,'<span style="white-space:nowrap">$1</span>').replace(/\{(\d+)\}/g,(_,i)=>{const r=x.badges[+i];return `<span class="b" style="width:${r[2]-r[0]}px;height:${r[3]-r[1]}px;background-position:-${r[0]}px -${r[1]}px"></span>`;});
      return `<div class="t" data-p="${x.pitch}" data-f="${x.fs}" style="left:${x.left}px;top:${x.top}px;width:${x.right-x.left}px;height:${x.bottom-x.top}px;color:${x.color}"><div class="in" style="font-weight:${x.wt}">${html}</div></div>`;}).join('');
    const hp=path.join(outDir,'_page.html');fs.writeFileSync(hp,`<html><head><style>${font(500)}${font(600)}${font(700)}
      body{margin:0}#c{position:relative;width:${j.W}px;height:${j.H}px;background:url(${url(j.clean)})}
      .t{position:absolute;overflow:visible}.in{font-family:T;font-weight:600;word-break:normal;line-break:normal}
      .b{display:inline-block;vertical-align:middle;background-image:url(${url(j.en)});margin:0 2px;position:relative;top:-2px}
      </style></head><body lang="th"><div id="c">${boxes}</div></body></html>`);await pg.goto(url(hp));
    await pg.evaluate(async(srcs)=>{await Promise.all(srcs.map(s=>new Promise(r=>{const i=new Image();i.onload=i.onerror=r;i.src=s;})));await document.fonts.ready;},[url(j.clean),url(j.en)]);await pg.waitForTimeout(50);
    const res=await pg.evaluate(()=>[...document.querySelectorAll('.t')].map(t=>{const inn=t.firstChild;let p=+t.dataset.p;
      for(let k=0;k<40;k++){inn.style.fontSize=(p*+t.dataset.f)+'px';inn.style.lineHeight=p+'px';
        // badge rows: first line top aligned with box top
        if(inn.scrollHeight<=t.clientHeight+2&&inn.scrollWidth<=t.clientWidth+1)break;p*=0.97;}
      return p;}));
    const out=path.join(outDir,j.id+'.png');await (await pg.$('#c')).screenshot({path:out});
    console.log(j.id,res.map(x=>x.toFixed(1)).join(','));
  }
  await b.close();
})();
