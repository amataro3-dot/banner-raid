"""BANNER RAID: (CUT & CLAIM の tests/fakefb.py に、電波切れ・書きこみのおくれ・update の親子チェックを足したものを使う)
接続が切れたら待つ・入り直しのテスト(にせ Firebase。60秒は 8秒にちぢめる)
使い方: python3 br_gone_test.py [banner-raid のフォルダ] [1v1|team|all]"""
import sys, random, time
from playwright.sync_api import sync_playwright
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import fakefb

root = sys.argv[1] if len(sys.argv) > 1 else "."
which = sys.argv[2] if len(sys.argv) > 2 else "all"
url = fakefb.serve(root)
ok = True
def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(("OK " if cond else "NG ") + name + (f"  {extra}" if extra else ""), flush=True)

ACT = """(() => { if (!B || NET.me < 0 || B.over) return; const P = B.pl[NET.me];
  const k = P.deck[Math.floor(Math.random() * 4)];
  if (Math.random() < 0.15) netSend('u', k, 0); else netSend('s', k, Math.floor(Math.random() * B.lanes)); })()"""

def enter(pg, name, code=None):
    pg.click("#online"); pg.fill("#nm", name)
    if code is None: pg.click("#mk")
    else: pg.fill("#cd", code); pg.click("#jn")
    pg.wait_for_selector(".code", timeout=8000)
    return pg.inner_text(".code")

def pick(pg):
    pg.wait_for_selector(".ucard", timeout=10000)
    pg.wait_for_timeout(200)
    if pg.locator(".ucard.on").count() < 4:
        for i in [0, 1, 3, 4]: pg.locator(".ucard").nth(i).click(); pg.click("#uiOk")   # v=50: タップで性能カード → 決定
    pg.click("#go")

def play_for(pages, sec):
    t0 = time.time()
    while time.time() - t0 < sec:
        for pg in pages:
            if random.random() < 0.5: pg.evaluate(ACT)
        pages[0].wait_for_timeout(200)

tick = lambda pg: pg.evaluate("B ? B.tick : -1")
stat = lambda pg: pg.evaluate("({d: NET.desync, c: NET.checked || 0, me: NET.me, scr: netScreen})")

def test_1v1(b):
    ph = fakefb.Phones(b, url)
    A, Bp = ph.open("A"), ph.open("B")
    code = enter(A, "PA"); enter(Bp, "PB", code)
    A.click('[data-seat="A0"]'); A.wait_for_timeout(300); Bp.click('[data-seat="A1"]'); A.wait_for_timeout(800)
    A.click("#st")
    pick(A); pick(Bp)
    for pg in (A, Bp): pg.wait_for_selector("#cv", timeout=10000); pg.click("#intro")
    play_for([A, Bp], 4)

    # 1) 3秒だけ切れる → 止まって待つ → 戻ったら続く
    ph.offline("B"); A.wait_for_timeout(1200)
    t1 = tick(A); A.wait_for_timeout(1500); t2 = tick(A)
    msg = A.inner_text("#netwait") if A.locator("#netwait").count() else ""
    check("切れたら止まって待つ", t2 == t1, f"{t1} -> {t2}")
    check("「接続が切れました(あと N秒)」が出る", "接続が切れました" in msg, msg)
    lob = A.evaluate("Object.keys(NET.players).length")
    check("60秒前は、部屋にいる人のまま", lob == 2)
    ph.online("B"); A.wait_for_timeout(1500)
    play_for([A, Bp], 3)
    t3 = tick(A)
    check("戻ったら続く", t3 > t2 + 60, f"{t2} -> {t3}")

    # 2) 試合中に読み直す → 自動で部屋に入り直して、早送りで追いつく
    before = tick(A)
    Bp = ph.reload("B")
    Bp.wait_for_selector("#cv", timeout=15000)
    Bp.wait_for_timeout(2500)
    s = stat(Bp)
    check("読み直したら、同じ試合に自分として戻る", s["me"] == 1 and s["scr"] == "play", str(s))
    play_for([A, Bp], 5)
    ta, tb = tick(A), tick(Bp)
    check("追いついて、いっしょに進む", ta > before + 60 and abs(ta - tb) < 40, f"A {ta} B {tb}")
    sa, sb = stat(A), stat(Bp)
    check("ずれがない(読み直しのあと)", not sa["d"] and not sb["d"] and sb["c"] > 0, f"{sa} {sb}")

    # 3) 8秒(本当は60秒)戻らない → 外されて A の勝ち
    ph.offline("B")
    A.wait_for_timeout(3000)
    msg = A.inner_text("#netwait") if A.locator("#netwait").count() else ""
    check("残り秒数が出る", "あと" in msg, msg)
    A.wait_for_selector("#over:not([hidden])", timeout=15000)
    why = A.inner_text("#over")
    check("60秒すぎたら、残ったほうの勝ち", "WIN" in why and "相手がいなくなった" in why, why.replace("\n", " / "))
    A.wait_for_timeout(1500)
    res = fakefb.get_at(f"br-rooms/{code}/games")
    r = [g.get("result") for g in res.values()][0]
    out = [g.get("out") for g in res.values()][0]
    check("結果は w0、out に B", r == "w0" and out is not None, f"{r} {out}")
    ph.online("B")
    Bp.wait_for_selector("#over:not([hidden]), h1.title", timeout=15000)
    txt = Bp.inner_text("#app")
    check("B は LOSE(接続が切れていた)", "接続が切れていた" in txt, txt[:80].replace("\n", " / "))
    check("ずれがない(外したあと)", not stat(A)["d"] and not stat(Bp)["d"])

    # 4) 待ちあいで切れる → (切断中) → 60秒で消える → ホストがかわる
    for pg in (A, Bp):
        pg.wait_for_selector("#next", timeout=10000); pg.click("#next")
    A.wait_for_selector("#lobby", timeout=8000); A.click("#lobby"); A.click("#lobby") if A.locator("#lobby").count() else None
    for pg in (A, Bp): pg.wait_for_selector(".code", timeout=8000)
    ph.offline("A"); Bp.wait_for_timeout(1500)
    check("待ちあいで (切断中) が出る", "(切断中)" in Bp.inner_text("#app"))
    check("切れて60秒前は、まだ A がホスト", Bp.locator("#st").count() == 0)
    Bp.wait_for_timeout(8000)
    check("60秒すぎたら消える", "PA" not in Bp.inner_text("#app"))
    check("ホストが B にかわる", Bp.locator("#st").count() == 1)
    ph.online("A"); A.wait_for_timeout(2000); Bp.wait_for_timeout(500)
    check("A が戻ると、また部屋にいる(ホストは B のまま)", "PA" in Bp.inner_text("#app") and Bp.locator("#st").count() == 1 and A.locator("#st").count() == 0)

    # 5) キャラ選びで戻らない → 不戦勝
    Bp.click('[data-seat="B0"]'); Bp.wait_for_timeout(300); A.click('[data-seat="B1"]'); Bp.wait_for_timeout(800)
    Bp.click("#st")
    A.wait_for_selector(".ucard", timeout=8000)
    ph.offline("A")
    pick(Bp)
    Bp.wait_for_timeout(10000)
    txt = Bp.inner_text("#app")
    check("キャラ選びで戻らない → 相手の不戦勝", "不戦勝" in txt, txt[:120].replace("\n", " / "))
    ph.online("A"); A.wait_for_timeout(2000)

    # 6) 自分で出る → 読み直しても戻らない。部屋コードは残る
    Bp.click("#lv"); Bp.wait_for_selector("#solo", timeout=8000)
    Bp = ph.reload("B"); Bp.wait_for_timeout(1500)
    check("自分で出たら、読み直しても戻らない", Bp.locator(".code").count() == 0)
    Bp.click("#online")
    check("部屋コードは入力欄に残る", Bp.input_value("#cd") == code)
    check("ページのエラーなし", not ph.errors, str(ph.errors[:3]))

def test_team(b):
    ph = fakefb.Phones(b, url)
    P = {n: ph.open(n) for n in "ABCD"}
    code = enter(P["A"], "PA")
    for n in "BCD": enter(P[n], "P" + n, code)
    P["A"].click('[data-md="team"]'); P["A"].wait_for_timeout(600)
    for n, t in zip("ABCD", [0, 0, 1, 1]):
        P[n].wait_for_selector(f'[data-team="{t}"]'); P[n].click(f'[data-team="{t}"]'); P[n].wait_for_timeout(300)
    P["A"].wait_for_timeout(800); P["A"].click("#st")
    for n in "ABCD": pick(P[n])
    for n in "ABCD": P[n].wait_for_selector("#cv", timeout=10000); P[n].click("#intro")
    play_for(list(P.values()), 4)
    # C が読み直す(60秒以内)
    P["C"] = ph.reload("C"); P["C"].wait_for_selector("#cv", timeout=15000); P["C"].wait_for_timeout(2000)
    check("チーム戦: 読み直した C が戻る", stat(P["C"])["me"] == 2)
    play_for(list(P.values()), 3)
    # D が 60秒(8秒)戻らない → D だけ外れて、3人で続く
    ph.offline("D")
    P["A"].wait_for_timeout(11000)
    live = [P[n] for n in "ABC"]
    t1 = [tick(p) for p in live]; play_for(live, 3); t2 = [tick(p) for p in live]
    check("チーム戦: D が外れたら3人で続く", all(b2 > a2 + 50 for a2, b2 in zip(t1, t2)), f"{t1} -> {t2}")
    outs = [p.evaluate("B.pl.map(P => !!P.out).join()") for p in live]
    check("チーム戦: みんなの画面で D が外れている", len(set(outs)) == 1 and outs[0] == "false,false,false,true", str(outs))
    ph.online("D"); P["D"].wait_for_timeout(4000)
    s = stat(P["D"])
    check("チーム戦: 戻った D は観戦になる", s["me"] == -1 and s["scr"] == "watch", str(s))
    play_for(live, 5)
    P["A"].wait_for_timeout(1000)
    st = {n: stat(P[n]) for n in "ABCD"}
    check("チーム戦: ずれがない(観戦の D もふくめて)", not any(v["d"] for v in st.values()) and st["D"]["c"] > 0, str(st))
    check("チーム戦: ページのエラーなし", not ph.errors, str(ph.errors[:3]))

with sync_playwright() as p:
    b = p.chromium.launch()
    if which in ("1v1", "all"): test_1v1(b)
    if which in ("team", "all"): test_team(b)
    b.close()
print("ALL OK" if ok else "SOME NG")
sys.exit(0 if ok else 1)
