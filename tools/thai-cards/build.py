# Thai card builder: English card image -> erase English text -> Thai text + original keyword badges.
# Usage (from the repo root):
#   python3 tools/thai-cards/build.py . /tmp/thai [card ids...]
#   (cd /tmp && npm pack @fontsource/noto-sans-thai-looped && tar xzf fontsource-noto-sans-thai-looped-*.tgz)
#   node tools/thai-cards/render.js /tmp/thai/jobs.json /tmp/thai/png /tmp/package/files
#   python3 tools/thai-cards/build.py . /tmp/thai --write   (converts the PNGs onto the Thai card paths)
# Thai wording lives in spec.py; the English card image is the authority for what a card says.
import sys, json, re, os, subprocess
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as nd
sys.path.insert(0, os.path.dirname(__file__))
from detect import analyse
from spec import SPEC

REPO, OUT = sys.argv[1], sys.argv[2]
write = '--write' in sys.argv
only = [a for a in sys.argv[3:] if a != '--write']

def fill(img, hole):
    a = np.asarray(img, dtype=np.float32); w = (~hole).astype(np.float32)
    out = a.copy(); rem = hole.copy()
    for sig in (4, 10, 25, 60):
        num = np.stack([nd.gaussian_filter(a[..., c] * w, sig) for c in range(3)], -1)
        den = nd.gaussian_filter(w, sig)[..., None]
        ok = (den[..., 0] > 1e-3) & rem
        out[ok] = (num / np.maximum(den, 1e-6))[ok]; rem &= ~ok
        if not rem.any(): break
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))

src = open(os.path.join(REPO, 'i18n-dictionary.js'), encoding='utf8').read()
src = src[src.index('const cards='):]; src = src[:src.index('}')]
pairs = dict(re.findall(r'"(assets/cards/[^"]+)"\s*:\s*"(assets/cards/en/[^"]+)"', src))  # Thai path -> English path
if write:
    for th in pairs:
        cid = re.search(r'/([a-z0-9]+-[a-z0-9]+)\.webp', pairs[th]).group(1)
        png = os.path.join(OUT, 'png', cid + '.png')
        if (only and cid not in only) or not os.path.exists(png): continue
        im = Image.open(png).convert('RGB'); dst = os.path.join(REPO, th)
        im.save(dst, 'WEBP', quality=90, method=6) if dst.endswith('.webp') else im.save(dst, 'JPEG', quality=92)
    sys.exit(0)
jobs = []
for th, en in pairs.items():
    cid = re.search(r'/([a-z0-9]+-[a-z0-9]+)\.webp', en).group(1)
    if only and cid not in only: continue
    sp = SPEC.get(cid)
    if sp is None: print('no spec', cid); continue
    im = Image.open(os.path.join(REPO, en)).convert('RGB'); W, H = im.size
    clean = im.copy(); boxes = []
    for bx in sp['boxes']:
        rect = bx['rect']
        bg, mask, badges = analyse(im, rect, s=bx.get('s', 1.0))
        for i in sorted(bx.get('drop', []), reverse=True): del badges[i]
        for i, r in bx.get('fix', {}).items(): badges[int(i)] = r
        badges += bx.get('add', [])
        if 'badges' in bx: badges = bx['badges']
        if 'hints' in bx:
            a = np.asarray(im, dtype=np.int16); lum = a.mean(2); fitted = []
            for hx0, hy0, hx1, hy1 in bx['hints']:
                hx0, hy0, hx1, hy1 = hx0 - 3, hy0 - 2, hx1 + 3, hy1 + 2
                sub = a[hy0:hy1, hx0:hx1]; l = lum[hy0:hy1, hx0:hx1]
                m = (np.abs(sub - bg).sum(2) > 70) & (l > 80)  # badge fill/outline, not dark body text
                rows = np.where(m.mean(1) > 0.3)[0]; cols = np.where(m[rows].mean(0) > 0.3)[0]
                r = [int(hx0 + cols[0] - 1), int(hy0 + rows[0] - 1), int(hx0 + cols[-1] + 2), int(hy0 + rows[-1] + 2)]
                fitted.append(r)
            badges = [b for b in badges if not any(min(b[2], r[2]) - max(b[0], r[0]) > 3 and min(b[3], r[3]) - max(b[1], r[1]) > 3 for r in fitted)] + fitted
            badges.sort(key=lambda b: (round((b[1] + b[3]) / 2 / 10), b[0]))
        full = np.zeros((H, W), bool); full[rect[1]:rect[3], rect[0]:rect[2]] = mask
        for k in bx.get('keep', []): full[k[1]:k[3], k[0]:k[2]] = False
        ys, xs = np.where(full)
        if not ys.size: print('EMPTY ZONE', cid, rect); continue
        left, top = int(np.percentile(xs, 0.3)), int(np.percentile(ys, 0.3))
        # a full stop right after a badge can sit inside its box: trim columns that only have ink near the bottom
        trimmed = []
        for b in badges:
            b = list(b); h = b[3] - b[1]
            while b[2] - b[0] > 10:
                col = full[b[1]:b[3], b[2] - 1]
                if col.any() and np.where(col)[0].min() < h * 0.6: break
                b[2] -= 1
            trimmed.append(b)
        badges = trimmed
        near = nd.binary_dilation(full, iterations=6)
        d = np.abs(np.asarray(im, dtype=np.int16) - bg).sum(2)
        hole = nd.binary_dilation(full, iterations=3) | (near & (d > 35))  # antialias fringe would tint the fill
        hole[:rect[1]] = hole[rect[3]:] = False; hole[:, :rect[0]] = hole[:, rect[2]:] = False
        for k in bx.get('keep', []): hole[k[1]:k[3], k[0]:k[2]] = False
        clean = fill(clean, hole)
        lum = 0.3*bg[0] + 0.59*bg[1] + 0.11*bg[2]
        text = re.sub(r'(\d) (อัน|ช่อง|ตัว|ลูก|ใบ|แห่ง|ครั้ง)', '\\1\u00a0\\2', bx['th'])
        for w in ('จากนั้น', 'ติดกัน', 'ทั้งหมด', 'ขึ้นไป', 'เป้าหมาย'): text = text.replace(w, '«' + w + '»')
        n = len(re.findall(r'\{(\d+)\}', text))
        boxes.append(dict(left=bx.get('left', left), top=bx.get('top', top), right=bx.get('right', rect[2] - 4), bottom=rect[3],
                          pitch=bx.get('pitch', 46 * H / 1044), fs=bx.get('fs', 0.56), wt=bx.get('wt', 600), color=bx.get('color', '#fff' if lum < 150 else '#222'),
                          badges=badges, text=text, nbad=len(badges)))
        if max([int(x) for x in re.findall(r'\{(\d+)\}', text)] + [-1]) >= len(badges):
            print('BADGE COUNT MISMATCH', cid, len(badges), text)
    cp = os.path.join(OUT, 'clean', cid + '.png'); os.makedirs(os.path.dirname(cp), exist_ok=True); clean.save(cp)
    jobs.append(dict(id=cid, th=th, en=os.path.join(REPO, en), clean=cp, W=W, H=H, boxes=boxes))
json.dump(jobs, open(os.path.join(OUT, 'jobs.json'), 'w'), ensure_ascii=False)
print(len(jobs), 'jobs')
