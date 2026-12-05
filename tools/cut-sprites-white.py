"""白い・銀色の多いキャラ用の切り分け(cut-sprites.py のかわり)。背景はほぼ真っ白(247 より明るい)だけ、とじた白は大きいもの(BIG 個以上。弓と弦のあいだなど)だけ消す。ERO=2 でふちの白いちりを消す。
使い方: ERO=2 python3 tools/cut-sprites-white.py 元の絵 11.3 前.png 後ろ.png(色は 40)"""
"""Gemini の絵(横に何体か並んだもの)を切り分ける: python3 cut3.py 元の絵 ドットの大きさ(px) 出す名前1 [出す名前2 ...]"""
import sys, os, numpy as np
BIG=int(os.environ.get('BIG','10')); ERO=int(os.environ.get('ERO','0'))
from PIL import Image
KEEP_WHITE = '--keep-white' in sys.argv   # 白い服のキャラ: 線にかこまれた白は消さない
args = [a for a in sys.argv[1:] if a != '--keep-white']
src, bs, names = args[0], float(args[1]), args[2:]
a = np.array(Image.open(src).convert('RGB')).astype(int)
g = a.sum(2).astype(float)
def grid(axis):
    # ドットのさかいめ(色が変わる線)がいちばんそろう 大きさ・ずれ をさがす(大きさ 0 なら bs のまわりで)
    d = np.abs(np.diff(g, axis=axis)).mean(1 - axis); best = (0, bs, 0)
    for b_ in np.arange(bs * 0.9, bs * 1.1, 0.02):
        for o in np.arange(0, b_, 0.5):
            idx = np.arange(o, len(d), b_).astype(int)
            sc = d[idx].mean() / d.mean()
            if sc > best[0]: best = (sc, b_, o)
    return best
_, bx, ox = grid(1); _, by, oy = grid(0)
print('grid', round(bx, 2), round(ox, 1), round(by, 2), round(oy, 1))
H, W = a.shape[:2]; nh, nw = int((H - oy) / by), int((W - ox) / bx)
small = np.zeros((nh, nw, 3), int)
for j in range(nh):
    for i in range(nw):
        y, x = int(oy + (j + .5) * by), int(ox + (i + .5) * bx)
        small[j, i] = np.median(a[max(0,y-2):y+3, max(0,x-2):x+3].reshape(-1, 3), axis=0)
white = (small.min(2) > 247)
bg = np.zeros_like(white); st = [(0, 0), (nh-1, nw-1), (0, nw-1), (nh-1, 0)]
while st:
    y, x = st.pop()
    if 0 <= y < nh and 0 <= x < nw and white[y, x] and not bg[y, x]:
        bg[y, x] = True; st += [(y+1, x), (y-1, x), (y, x+1), (y, x-1)]
seen = bg.copy()
for y0 in range(nh):
    for x0 in range(nw):
        if seen[y0, x0] or not white[y0, x0]: continue
        comp, st = [], [(y0, x0)]
        while st:
            y, x = st.pop()
            if 0 <= y < nh and 0 <= x < nw and not seen[y, x] and white[y, x]:
                seen[y, x] = True; comp.append((y, x)); st += [(y+1, x), (y-1, x), (y, x+1), (y, x-1)]
        if len(comp) >= BIG:
            for y, x in comp: bg[y, x] = True
# 横に並んだキャラを、何もない列で分ける
cols = (~bg).any(0); parts = []; x = 0
while x < nw:
    if cols[x]:
        x0 = x
        while x < nw and cols[x]: x += 1
        parts.append((x0, x))
    x += 1
parts = [p for p in parts if p[1] - p[0] > 3]
# 近すぎるかたまり(剣の先など)は、となりとつなぐ
merged = []
for p in parts:
    if merged and p[0] - merged[-1][1] < 4: merged[-1] = (merged[-1][0], p[1])
    else: merged.append(p)
print('parts', merged)
# ふちに残った白っぽいちり(背景にとなりあう、明るくて色の薄いドット)を消す
for _ in range(ERO):
    nb = np.zeros_like(bg); nb[1:] |= bg[:-1]; nb[:-1] |= bg[1:]; nb[:, 1:] |= bg[:, :-1]; nb[:, :-1] |= bg[:, 1:]
    pale = (small.min(2) > 228) & (small.max(2) - small.min(2) < 30)
    bg = bg | (nb & pale & ~bg)
rgba = np.dstack([small, np.where(bg, 0, 255)]).astype(np.uint8)
for (x0, x1), name in zip(merged, names):
    sub = rgba[:, x0:x1]; ys = np.nonzero(sub[:, :, 3])[0]
    im = Image.fromarray(sub[ys.min():ys.max()+1], 'RGBA')
    rgb = im.convert('RGB').quantize(40, method=Image.Quantize.MEDIANCUT).convert('RGB')
    out = Image.merge('RGBA', (*rgb.split(), im.split()[3])); out.save(name); print(name, out.size)
