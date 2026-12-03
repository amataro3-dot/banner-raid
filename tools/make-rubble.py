# くずれた城の絵を作る(2026-12-03)。Gemini の青いくずれた城壁の絵から、背景を消して灰色にする
# 使い方: python3 tools/make-rubble.py 元の絵 img   → img/f-rubble.png(城1つぶんより広いので、使うところで真ん中を切る)
import sys
from PIL import Image
from collections import deque
import colorsys
def unwhite(im, th=232):
    im = im.convert('RGBA'); W, H = im.size; px = im.load()
    seen = bytearray(W * H); q = deque()
    for x in range(W): q.extend([(x, 0), (x, H - 1)])
    for y in range(H): q.extend([(0, y), (W - 1, y)])
    while q:
        x, y = q.popleft()
        if x < 0 or y < 0 or x >= W or y >= H or seen[y * W + x]: continue
        seen[y * W + x] = 1
        r, g, b, a = px[x, y]
        if min(r, g, b) < th: continue
        px[x, y] = (0, 0, 0, 0)
        q.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])
    return im
def grey(im, k=1.12):
    im = im.copy(); px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a: v = min(255, int((r * .3 + g * .59 + b * .11) * k)); px[x, y] = (v, v, min(255, int(v * 1.02)), a)
    return im
im = unwhite(Image.open(sys.argv[1]))
im = im.crop(im.getbbox())
# 白いちりを消す(うすい点)
px = im.load()
for y in range(im.height):
    for x in range(im.width):
        r, g, b, a = px[x, y]
        if a and min(r, g, b) > 215: px[x, y] = (0, 0, 0, 0)
im = im.crop(im.getbbox())
# ドット絵の大きさ(城壁 390 幅と同じ細かさ)に縮める: 元の絵の積み木1つ ≒ 城壁の積み木1つ
s = 390 / 690   # 城壁の絵は積み木2つで 390、こちらは約 690
im = im.resize((round(im.width * s), round(im.height * s)), Image.NEAREST)
grey(im).save(sys.argv[2] + '/f-rubble.png'); print(im.size)
