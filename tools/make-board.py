# 戦場の背景(おもちゃの盤)を組み立てる。Gemini の盤の絵から、緑の板・道のふち・クリーム色の道を切り出して、道3本(道 0.3・すき間の緑 0.05)に並べなおす。
# 使い方: 元の絵のパスを下の src に書いて python3 tools/make-board.py → board.png
from PIL import Image
src = Image.open('/mnt/user-data/uploads/4a592d60-image.jpg').convert('RGB')
SW, SH = src.size
OW = 848
F = 0                        # no frame
RAIL = 30
G = round(0.05 * OW)
R = (OW - 2 * G) // 3         # road total (rail + cream + rail)
OW = 3 * R + 2 * G
CREAM = R - 2 * RAIL
inner = OW - 2 * F
centers = [R / 2 + l * (R + G) for l in range(3)]
# source pieces (x ranges)
FRAME_L = (0, 27); FRAME_R = (821, 848)
GREEN = (519, 582)          # a clean green strip
RAIL_L = (583, 616); RAIL_R = (735, 765)
CREAM_S = (616, 735)
cols = []                   # output column -> source column
def take(rng, n, mode):
    a, b = rng; w = b - a
    if mode == 'scale': return [a + min(w - 1, int((i + 0.5) * w / n)) for i in range(n)]
    st = a + max(0, (w - n) // 2)        # crop center (repeat if too short)
    return [a + ((st - a + i) % w) for i in range(n)]
x = F
for l, c in enumerate(centers):
    rs = round(c - R / 2)
    cols += take(GREEN, rs - x, 'crop')
    cols += take((RAIL_L[0], RAIL_L[0] + RAIL), RAIL, 'crop')
    cols += take(CREAM_S, CREAM, 'scale')
    cols += take((RAIL_R[1] - RAIL, RAIL_R[1]), RAIL, 'crop')
    x = rs + R
cols += take(CREAM_S, OW - x, 'scale') if OW - x > 0 else []
assert len(cols) == OW, len(cols)
out = Image.new('RGB', (OW, SH))
sp, op = src.load(), out.load()
for ox, sx in enumerate(cols):
    for y in range(SH): op[ox, y] = sp[sx, y]
# corners/edges of the frame: top & bottom rows come from source rows anyway
out = out.crop((0, 40, OW, SH - 40)); out.save('board.png')
print(OW, SH, 'road', R, 'cream', CREAM, 'centers', [round(c) for c in centers])
