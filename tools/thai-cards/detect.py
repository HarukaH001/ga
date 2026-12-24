import numpy as np
from PIL import Image
from scipy import ndimage as nd

def bgcolor(a):
    # most common coarse colour in region = panel background
    q=(a//16).reshape(-1,3); k=q[:,0]*256+q[:,1]*16+q[:,2]
    v=np.bincount(k).argmax(); sel=(k==v)
    return a.reshape(-1,3)[sel].mean(0)

def analyse(img, rect, thr=70, s=1.0):
    minrun=max(8,int(26*s))
    x0,y0,x1,y1=rect
    a=np.asarray(img.convert('RGB'),dtype=np.int16)[y0:y1,x0:x1]
    bg=bgcolor(a)
    d=np.abs(a-bg).sum(2)
    mask=d>thr
    # long horizontal runs = badge top/bottom edges or fills
    runs=np.zeros_like(mask)
    for y in range(mask.shape[0]):
        row=mask[y]; lab,n=nd.label(row)
        if n:
            sizes=nd.sum(row,lab,range(1,n+1))
            for i,sz in enumerate(sizes):
                if sz>=minrun: runs[y]|=(lab==i+1)
    obj=lambda r:[(sl[0].start,sl[0].stop,sl[1].start,sl[1].stop) for sl in nd.find_objects(nd.label(r)[0])]
    rc=nd.binary_closing(np.pad(runs,8),structure=np.ones((7 if s>=0.9 else 9,1)))[8:-8,8:-8]|runs
    boxes=[o for o in obj(rc) if o[1]-o[0]>=14*s and mask[o[0]:o[1],o[2]:o[3]].mean()>=0.6]
    edges=[o for o in obj(runs) if o[1]-o[0]<=max(3,5*s)]
    mc=(nd.binary_closing(np.pad(mask,4),structure=np.ones((3,3)))[4:-4,4:-4]|mask) if s>=0.9 else mask
    mc=nd.binary_fill_holes(mc)
    for o in obj(mc):
        h=o[1]-o[0];w=o[3]-o[2]
        if 24*s<=h<=50*s and 55*s<=w<=380*s and mc[o[0]:o[1],o[2]:o[3]].mean()>=0.8 and (bg.mean()>150 or (a[o[0]:o[1],o[2]:o[3]].min(2)>200).mean()<0.4): boxes.append(o)
    edges.sort();used=set()
    for i,e in enumerate(edges):
        if i in used: continue
        best=None
        for j,f in enumerate(edges):
            if j<=i or j in used: continue
            gap=f[0]-e[1]
            ov=min(e[3],f[3])-max(e[2],f[2])
            side=lambda x: mask[e[1]:f[0],max(0,x-3):x+3].any(1).mean()
            if 12*s<=gap<=42*s and abs(e[2]-f[2])<=8*s+1 and abs(e[3]-f[3])<=8*s+1 and side(min(e[2],f[2]))>0.6 and side(max(e[3],f[3])-1)>0.6:
                if best is None or f[0]<edges[best][0]: best=j
        if best is not None:
            f=edges[best];used|={i,best}
            xa,xb=min(e[2],f[2]),max(e[3],f[3])
            colcov=mask[e[1]:f[0],xa:xb].mean(0)
            good=np.where(colcov>0.75)[0]
            if len(good): xa,xb=xa+good[0],xa+good[-1]+1
            boxes.append((e[0],f[1],xa,xb))
    badges=[]
    for ya,yb,xa,xb in boxes:
        h=yb-ya;w=xb-xa
        if 24*s<=h<=50*s and 55*s<=w<=380*s:
            ys=slice(ya,yb);bx0,bx1=xa,xb
            mid=(ya+yb)//2;md=max(1,int(3*s))
            def ext(x,step,lim):
                prev=h
                for _ in range(lim):
                    c=x+step if step>0 else x-1
                    if c<0 or c>=mask.shape[1]: break
                    col=mask[ys,c];n=col.sum()
                    if n<2 or n>prev+1 or not mask[mid-md:mid+md+1,c].any(): break
                    prev=n;x+=step
                return x
            bx0=ext(bx0,-1,int(14*s)+1);bx1=ext(bx1,1,int(14*s)+1)
            badges.append([x0+bx0-1,y0+ya-1,x0+bx1+1,y0+yb+1])
    # drop duplicates (keep the larger)
    badges.sort(key=lambda b:-(b[2]-b[0])*(b[3]-b[1]))
    keep=[]
    for b in badges:
        if not any(min(b[2],k[2])-max(b[0],k[0])>0 and min(b[3],k[3])-max(b[1],k[1])>0 for k in keep): keep.append(b)
    badges=keep
    # reading order: by line (centre y bucket) then x
    badges.sort(key=lambda b:(b[1]+b[3])/2)
    lines=[]
    for b in badges:
        if lines and abs((b[1]+b[3])/2-lines[-1][0])<14*s: lines[-1][1].append(b)
        else: lines.append([(b[1]+b[3])/2,[b]])
    badges=[b for _,l in lines for b in sorted(l,key=lambda b:b[0])]
    return bg,mask,badges
