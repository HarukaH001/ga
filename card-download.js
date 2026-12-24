/* Generate a standards-compliant, uncompressed ZIP of the currently registered Thai cards. */
(function(root){
  "use strict";
  const encoder=new TextEncoder();
  const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=table[(crc^byte)&255]^(crc>>>8);return (crc^0xffffffff)>>>0;}
  function cardPaths(data){return [...new Set([...data.units,...data.tactics,...Object.values(data.rwsTypes)].map(x=>x.card).filter(x=>typeof x==="string"&&/^assets\/cards\/(?:rws\/|(?:units|tactics)\/(?:classic|st01|ex01|ex02|pa01|dx01)\/)/.test(x)))].sort();}
  function archiveName(path){const parts=path.split('/');const folders={units:'Unit Cards',tactics:'Tactic Cards',rws:'RWS Cards',classic:'Classic',st01:'ST-01',ex01:'EX-01',ex02:'EX-02',pa01:'PA-01'};return parts.slice(2).map(p=>folders[p]||p).join('/');}
  function buildZip(entries){
    let offset=0,centralLength=0;const chunks=[],central=[];
    const write=(view,p,n,size=2)=>size===2?view.setUint16(p,n,true):view.setUint32(p,n,true);
    for(const entry of entries){
      const name=encoder.encode(entry.name),bytes=entry.bytes instanceof Uint8Array?entry.bytes:new Uint8Array(entry.bytes),crc=crc32(bytes);
      const local=new Uint8Array(30+name.length),l=new DataView(local.buffer);
      write(l,0,0x04034b50,4);write(l,4,20);write(l,6,0x800);write(l,12,0x21);write(l,14,crc,4);write(l,18,bytes.length,4);write(l,22,bytes.length,4);write(l,26,name.length);local.set(name,30);
      const cd=new Uint8Array(46+name.length),c=new DataView(cd.buffer);
      write(c,0,0x02014b50,4);write(c,4,20);write(c,6,20);write(c,8,0x800);write(c,14,0x21);write(c,16,crc,4);write(c,20,bytes.length,4);write(c,24,bytes.length,4);write(c,28,name.length);write(c,42,offset,4);cd.set(name,46);
      chunks.push(local,bytes);central.push(cd);offset+=local.length+bytes.length;centralLength+=cd.length;
    }
    const end=new Uint8Array(22),e=new DataView(end.buffer);write(e,0,0x06054b50,4);write(e,8,entries.length);write(e,10,entries.length);write(e,12,centralLength,4);write(e,16,offset,4);
    return new Blob([...chunks,...central,end],{type:'application/zip'});
  }
  async function download(button,notice){
    if(button.disabled)return;button.disabled=true;
    const paths=cardPaths(root.GA_DATA),entries=[];
    function status(text,error=false){button.textContent=text; if(notice){notice.textContent=error?text:'';notice.classList.toggle('show',error);notice.classList.toggle('warning',error);}}
    try{
      if(!paths.length)throw new Error('No cards found');
      for(let i=0;i<paths.length;i++){
        const path=paths[i];status(`LOADING ${i+1}/${paths.length}`);
        const response=await fetch(root.GA_ASSETS?.[path]||path);if(!response.ok)throw new Error(`HTTP ${response.status}: ${path}`);
        const bytes=new Uint8Array(await response.arrayBuffer());if(!bytes.length)throw new Error(`Empty: ${path}`);
        const valid=path.endsWith('.webp')?String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP':path.endsWith('.jpg')?bytes[0]===255&&bytes[1]===216:path.endsWith('.png')?bytes[0]===137&&bytes[1]===80:true;if(!valid)throw new Error(`Invalid card data: ${path}`);
        entries.push({name:archiveName(path),bytes});
      }
      status('BUILDING ZIP');const blob=buildZip(entries),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Gundam-Assemble-Thai-Cards.zip';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
      status('DOWNLOAD THAI ASSETS');
    }catch(error){console.error(error);status(location.protocol==='file:'?'DOWNLOAD REQUIRES HOSTED GAME':'DOWNLOAD FAILED — TRY AGAIN',true);}
    finally{button.disabled=false;}
  }
  const api={cardPaths,archiveName,buildZip,crc32,download};root.GACardDownload=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
