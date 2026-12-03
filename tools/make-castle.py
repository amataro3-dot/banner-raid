# 積み木の城の絵を作る(2026-12-03)。Gemini の絵(塔・城壁・ゆか)から、背景を消して切り出す。赤は青の色を変えて作る。
# 使い方: 下の元の絵のパスを書きかえて python3 tools/make-castle.py
# できるもの: wall-b/r(城壁。横にくり返す)・brick-b/r(ゆか = 城壁の積み木2列)・flag-b/r(旗)。塔(tower)はもう使わない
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
def redden(im):
    im = im.convert('RGBA'); px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a == 0: continue
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            if 0.5 < h < 0.75 and s > 0.15:          # blue -> soft red
                h = 0.0; s = min(1, s * 1.15); v = v * 0.95
                r, g, b = [round(c * 255) for c in colorsys.hsv_to_rgb(h, s, v)]
                px[x, y] = (r, g, b, a)
    return im
# 1) tower
t = unwhite(Image.open('/mnt/user-data/uploads/b1af7a6f-image.jpg'))
t = t.crop(t.getbbox()); t.save('tower-b.png'); redden(t).save('tower-r.png'); print('tower', t.size)
# 2) wall: body from x 390..780, merlons re-placed evenly
w = unwhite(Image.open('/mnt/user-data/uploads/edfc04ba-image.jpg'))
TOP = 252
body = w.crop((390, TOP, 780, 585))
merlon = w.crop((630, 186, 752, 300))
mb = merlon.getbbox(); merlon = merlon.crop(mb)
tile = Image.new('RGBA', (390, 585 - 186), (0, 0, 0, 0))
tile.alpha_composite(body, (0, TOP - 186))
for mx in (40, 235):
    tile.alpha_composite(merlon, (mx, mb[1]))
tile = tile.crop(tile.getbbox()); tile.save('wall-b.png'); redden(tile).save('wall-r.png'); print('wall', tile.size)
# 3) floor
f = Image.open('/mnt/user-data/uploads/21620b1c-image.jpg').convert('RGBA').crop((75, 85, 845, 765))
f.save('brick-b.png'); redden(f).save('brick-r.png'); print('floor', f.size)
# 4) floor colors -> same as the wall (match average saturation / brightness of the blue parts)
def stats(im):
    S = V = n = 0
    for r, g, b, a in im.getdata():
        if a == 0: continue
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if 0.5 < h < 0.75 and s > 0.15 and v > 0.3: S += s; V += v; n += 1
    return S / n, V / n
ws, wv = stats(Image.open('wall-b.png')); fs, fv = stats(f)
px = f.load()
for y in range(f.height):
    for x in range(f.width):
        r, g, b, a = px[x, y]
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if 0.5 < h < 0.75 and s > 0.15 and v > 0.3:
            s = min(1, s * ws / fs); v = min(1, v * wv / fv)
            px[x, y] = tuple(round(c * 255) for c in colorsys.hsv_to_rgb(h, s, v)) + (a,)
f.save('brick-b.png'); redden(f).save('brick-r.png'); print('floor matched', round(ws, 2), round(wv, 2), round(fs, 2), round(fv, 2))
# 5) floor = the wall's own bricks (2 rows, repeats up/down and left/right), so floor and wall match
for c in 'br':
    Image.open(f'wall-{c}.png').crop((0, 190, 390, 288 + 98)).save(f'brick-{c}.png')
print('floor from wall')

# 6) flag (from the tower picture)
from PIL import ImageDraw
src = Image.open('/mnt/user-data/uploads/b1af7a6f-image.jpg').convert('RGB')
fl = unwhite(src.crop((495, 85, 665, 250)))
px = fl.load()
for y in range(fl.height):
    for x in range(fl.width):
        r, g, b, a = px[x, y]
        h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
        if a and s < 0.45 and v > 0.45 and not (r > g and r > b): px[x, y] = (0, 0, 0, 0)   # light blue blocks
fl = fl.crop(fl.getbbox())
px = fl.load()
for y in range(int(fl.height * 0.62), fl.height):
    for x in range(30, fl.width): px[x, y] = (0, 0, 0, 0)          # 旗の下のごみ
fl = fl.crop(fl.getbbox())
fl.save('flag-b.png'); redden(fl).save('flag-r.png')
