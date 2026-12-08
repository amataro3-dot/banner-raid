"""BANNER RAID: 呪文(v=27)をオンラインで使っても、みんなの画面がずれないかのテスト(にせ Firebase)
1対1(氷 と 雷)と、チーム戦 2対2(追い風・雷・氷・追い風)。ランダムに出撃・強化・呪文を送り、試合の終わりまで(か 50秒)動かす
使い方: python3 tests/br_spell_test.py [banner-raid のフォルダ]"""
import sys, random, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import fakefb

root = sys.argv[1] if len(sys.argv) > 1 else "."
url = fakefb.serve(root)
ok = True
def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(("OK " if cond else "NG ") + name + (f"  {extra}" if extra else ""), flush=True)

# 呪文が何回実行されたか数える(cast を包む。netApply からも呼ばれる)
COUNT = "(() => { if (window.__nc !== undefined) return; window.__nc = 0; const c0 = cast; cast = function (p, l) { const r = c0(p, l); if (r) window.__nc++; return r; }; })()"
ACT = """(() => { if (!B || NET.me < 0 || B.over) return; const P = B.pl[NET.me], r = Math.random();
  const k = P.deck[Math.floor(Math.random() * 4)];
  if (r < 0.3) netSend('m', null, Math.floor(Math.random() * B.lanes));
  else if (r < 0.4) netSend('u', k, 0); else netSend('s', k, Math.floor(Math.random() * B.lanes)); })()"""

def enter(pg, name, code=None):
    pg.click("#online"); pg.fill("#nm", name)
    if code is None: pg.click("#mk")
    else: pg.fill("#cd", code); pg.click("#jn")
    pg.wait_for_selector(".code", timeout=8000)
    return pg.inner_text(".code")

def pick(pg, sp):
    pg.wait_for_selector(".ucard", timeout=10000)
    pg.wait_for_timeout(200)
    if pg.locator(".ucard.on").count() < 4:
        for i in [0, 5, 10, 11]: pg.locator(".ucard").nth(i).click(); pg.click("#uiOk")   # v=50: タップで性能カード → 決定   # ソード・ゴーレム・シノビ・ヴァイキング
    pg.click(f'[data-sp="{sp}"]'); pg.wait_for_timeout(150)
    pg.click("#go")

def run(pages, sec):
    for pg in pages: pg.evaluate(COUNT)
    t0 = time.time()
    while time.time() - t0 < sec:
        if all(pg.evaluate("!!(B && B.over)") for pg in pages): break
        for pg in pages:
            if random.random() < 0.6: pg.evaluate(ACT)
        pages[0].wait_for_timeout(200)
    pages[0].wait_for_timeout(1500)

stat = lambda pg: pg.evaluate("({d: NET.desync, c: NET.checked || 0, n: window.__nc || 0, sp: B.pl.map(P => P.spell).join(), over: B.over, sig: netSig(), t: B.tick})")

def test_1v1(b):
    ph = fakefb.Phones(b, url)
    A, Bp = ph.open("A"), ph.open("B")
    code = enter(A, "PA"); enter(Bp, "PB", code)
    A.click('[data-seat="A0"]'); A.wait_for_timeout(300); Bp.click('[data-seat="A1"]'); A.wait_for_timeout(800)
    A.click("#st")
    pick(A, "ice"); pick(Bp, "bolt")
    for pg in (A, Bp): pg.wait_for_selector("#cv", timeout=10000); pg.click("#intro")
    check("1対1: 呪文のボタンが出る", A.locator("#spb").count() == 1 and Bp.locator("#spb").count() == 1)
    run([A, Bp], 50)
    sa, sb = stat(A), stat(Bp)
    check("1対1: 2人とも同じ呪文の組", sa["sp"] == sb["sp"] == "ice,bolt", f'{sa["sp"]} / {sb["sp"]}')
    check("1対1: 呪文が何回も使われた", sa["n"] > 3 and sa["n"] == sb["n"], f'{sa["n"]} / {sb["n"]}')
    check("1対1: ずれがない", not sa["d"] and not sb["d"] and sa["c"] > 0, f"{sa} / {sb}")
    if sa["over"] and sb["over"]: check("1対1: 同じ結果", sa["over"] == sb["over"] and sa["t"] == sb["t"], f'{sa["over"]}@{sa["t"]} / {sb["over"]}@{sb["t"]}')
    check("1対1: ページのエラーなし", not ph.errors, str(ph.errors[:3]))

def test_team(b):
    ph = fakefb.Phones(b, url)
    P = {n: ph.open(n) for n in "ABCD"}
    code = enter(P["A"], "PA")
    for n in "BCD": enter(P[n], "P" + n, code)
    P["A"].click('[data-md="team"]'); P["A"].wait_for_timeout(600)
    for n, t in zip("ABCD", [0, 0, 1, 1]):
        P[n].wait_for_selector(f'[data-team="{t}"]'); P[n].click(f'[data-team="{t}"]'); P[n].wait_for_timeout(300)
    P["A"].wait_for_timeout(800); P["A"].click("#st")
    for n, sp in zip("ABCD", ["wind", "bolt", "ice", "wind"]): pick(P[n], sp)
    for n in "ABCD": P[n].wait_for_selector("#cv", timeout=10000); P[n].click("#intro")
    run(list(P.values()), 50)
    st = {n: stat(P[n]) for n in "ABCD"}
    check("チーム戦: 呪文が使われた(みんな同じ回数)", len({v["n"] for v in st.values()}) == 1 and st["A"]["n"] > 3, str({n: v["n"] for n, v in st.items()}))
    check("チーム戦: ずれがない", not any(v["d"] for v in st.values()) and all(v["c"] > 0 for v in st.values()), str(st))
    check("チーム戦: ページのエラーなし", not ph.errors, str(ph.errors[:3]))

with sync_playwright() as p:
    b = p.chromium.launch()
    test_1v1(b)
    test_team(b)
    b.close()
print("ALL OK" if ok else "SOME NG")
sys.exit(0 if ok else 1)
