// 自分側(side 0)のボット。いくつかの遊び方(三つ城: 道は3本。左右の道のまん中に中継所)
// human 人っぽい / flag 中継所をねらう(前の「旗をねらう」) / focus 1本集中 / plan パラディン先 / stack マーチャントを重ねて、ためて一気に出す / owner 持ち主の作戦(OWNER=1 で4体と雷を固定)
function mkBots(A) {
  const { UNITS } = A;
  const fighting = k => !!UNITS[k] && !(UNITS[k].stats[0].coin || UNITS[k].stats[0].repair);
  const ups = B => [0, 1, 2].slice(0, B.lanes).filter(l => A.castleUp(0, l));   // 出せる道(自分の城が残っている道。v=49)
  const mLane = B => (A.castleUp(0, 1) ? 1 : ups(B)[0]);   // マーチャントを置く道(真ん中。落ちていたら残っている道)
  const tgtOK = (B, l) => A.castleUp(0, l) && (A.castleUp(1, l) || (A.isSideLane(l) ? A.castleUp(1, 1) : A.castleUp(1, 0) || A.castleUp(1, 2)));   // 出せる道で、その先に、たたく城がある
  // 城の一撃: 自分の城の近くの敵が多い道(城が残っている道だけ)
  function strike(B, n, hp) {
    if (B.gauge[0] < A.STRIKE.charge) return;
    for (let l = 0; l < B.lanes; l++) {
      if (!A.castleUp(0, l)) continue;
      const c = B.units.filter(u => u.side === 1 && u.lane === l && u.dg === null && A.fromHome(0, u.p) <= A.STRIKE.reach);
      if (c.length >= n || hp && c.reduce((a, u) => a + u.hp, 0) > hp) { A.strike(0, l); break; }
    }
  }
  // 呪文(v=27): 雷・氷は自分の城に近い敵が多い道へ、追い風は味方が4体以上いるとき
  function spell(B) {
    const P = B.pl[0]; if (!A.canCast(0)) return false;
    if (P.spell === 'wind') return B.wind[0] <= 0 && B.units.filter(u => u.side === 0 && !u.wall && fighting(u.k)).length >= 4 && B.units.filter(u => u.side === 0 && !u.wall && fighting(u.k) && A.fromHome(0, u.p) >= 40).length >= 2 ? A.cast(0, 0) : false;
    let best = -1, bv = 0;
    const touch = (u, l) => A.fromHome(0, u.p) <= 25 || B.units.some(w => w.side === 0 && w.lane === l && !w.wall && fighting(w.k) && Math.abs(w.p - u.p) <= 10);
    for (let l = 0; l < B.lanes; l++) { const v = B.units.filter(u => u.side === 1 && u.lane === l && u.dg === null && !u.wall && !(u.iceT > 0) && !(u.iceG > 0) && (P.spell === 'ice' ? touch(u, l) : A.fromHome(0, u.p) <= 45)).length; if (v > bv) { bv = v; best = l; } }
    return bv >= 3 ? A.cast(0, best) : false;
  }
  // 人っぽい: 1.5秒ごと、買えるキャラからランダム・道もランダム。15%でレベル上げ。城の一撃は敵が2体近いとき
  function human(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 1.5;
    if (spell(B)) return;
    const P = B.pl[0];
    strike(B, 2);
    if (B.rng2() < 0.15) { const k = P.deck[Math.floor(B.rng2() * 4)]; A.levelUp(0, k); return; }
    const ks = P.deck.filter(k => A.canSpawn(0, k) && !(!fighting(k) && B.units.some(u => u.owner === 0 && u.k === k)));
    const ls = ups(B);
    if (ks.length && ls.length) A.spawn(0, ks[Math.floor(B.rng2() * ks.length)], ls[Math.floor(B.rng2() * ls.length)]);
  }
  // 中継所をねらう: 0.5秒ごと。取れていない中継所の道か、敵が多い道へ。コインが余ればレベル上げ
  function flag(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.5;
    if (spell(B)) return;
    const P = B.pl[0];
    strike(B, 2, 700);
    const lane = () => { let best = 1, bs = -1e9; for (let l = 0; l < B.lanes; l++) { if (!tgtOK(B, l)) continue; let th = 0, mi = 0; for (const u of B.units) if (u.lane === l && u.dg === null) { if (u.side === 1) th += u.hp * (2 - A.fromHome(0, u.p) / A.LANE); else mi += u.hp; } const R = B.relay[l]; const sc = th - mi + (R && R.own !== 0 ? 400 : 0) + B.rng2() * 200; if (sc > bs) { bs = sc; best = l; } } return best; };
    const ks = P.deck.filter(k => A.canSpawn(0, k) && (fighting(k) ? !(UNITS[k].role === 'heal' || UNITS[k].role === 'sup') || B.units.some(u => u.side === 0 && fighting(u.k) && !u.wall) : !B.units.some(u => u.owner === 0 && u.k === k)));
    if (ks.length) { const k = ks[Math.floor(B.rng2() * ks.length)]; A.spawn(0, k, lane()); return; }
    if (B.t > 20) { const up = P.deck.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 80); if (up.length) A.levelUp(0, up[Math.floor(B.rng2() * up.length)]); }
  }
  // 1本集中: いちばん左の道にだけ出す(その道の先に城がなくなったら真ん中)
  function focus(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.5;
    if (spell(B)) return;
    const P = B.pl[0];
    strike(B, 2);
    const ln = tgtOK(B, 0) ? 0 : tgtOK(B, 1) ? 1 : 2;
    const ks = P.deck.filter(k => A.canSpawn(0, k) && (fighting(k) || !B.units.some(u => u.owner === 0 && u.k === k)));
    if (ks.length) { A.spawn(0, ks[Math.floor(B.rng2() * ks.length)], ln); return; }
    if (B.t > 20) { const up = P.deck.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 80); if (up.length) A.levelUp(0, up[0]); }
  }
  // パラディン先: ナイトがいればまずLv3にしてから、flag と同じ動き
  function plan(B, dt, st) {
    const P = B.pl[0];
    if (P.deck.includes('knight') && A.lvOf(0, 'knight') < 3) { A.levelUp(0, 'knight'); if (B.t < 25) return; }
    return flag(B, dt, st);
  }
  // マーチャントを重ねる(持ち主の遊び方): 4体の1つをマーチャントにする。マーチャントを Lv2 → 何体も出す(5体まで)。
  // 敵が城に近づいたら、いちばん強いタンク(なければアタッカー)で守る。コインが 1200 たまったら、いちばん弱い城の道へ一気に出す
  function stack(B, dt, st) {
    const P = B.pl[0];
    if (!st.init) { st.init = true; if (!P.deck.includes('merchant')) P.deck[3] = 'merchant'; }
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.4;
    if (spell(B)) return;
    strike(B, 2, 600);
    const mine = B.units.filter(u => u.owner === 0 && u.k === 'merchant').length;
    // 守る
    let dl = -1, dv = 0;
    for (let l = 0; l < B.lanes; l++) { if (!A.castleUp(0, l)) continue; let th = 0, my = 0; for (const u of B.units) if (u.lane === l && u.dg === null) { if (u.side === 1 && !u.wall && A.fromHome(0, u.p) <= 45) th += u.hp; if (u.side === 0 && fighting(u.k)) my += u.hp; } if (th > my * 0.8 && th - my > dv) { dv = th - my; dl = l; } }
    const fight = P.deck.filter(fighting);
    const best = ks => ks.filter(k => A.canSpawn(0, k)).sort((a, b) => UNITS[b].cost - UNITS[a].cost)[0];
    if (dl >= 0) { const k = best(fight.filter(k => UNITS[k].role === 'tank')) || best(fight); if (k) { A.spawn(0, k, dl); return; } }
    if (A.lvOf(0, 'merchant') < 2 && A.levelUp(0, 'merchant')) return;
    if (mine < 5 && A.canSpawn(0, 'merchant')) { A.spawn(0, 'merchant', mLane(B)); return; }
    if (mine >= 2 && A.lvOf(0, 'merchant') < 3 && A.levelUp(0, 'merchant')) return;
    // ためて一気に
    if (P.coin >= 1200) st.rush = true;
    if (st.rush) {
      let tl = 1, tv = 1e9; for (let l = 0; l < B.lanes; l++) { if (!tgtOK(B, l)) continue; const v = (A.castleUp(1, l) ? B.castle[1][l] : A.isSideLane(l) ? B.castle[1][1] : Math.min(...[0, 2].filter(x => A.castleUp(1, x)).map(x => B.castle[1][x]))) + (B.relay[l] && B.relay[l].own !== 0 ? 300 : 0); if (v < tv) { tv = v; tl = l; } }
      const up = fight.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 300); if (up.length) { A.levelUp(0, up[0]); return; }
      const k = best(fight); if (k) { A.spawn(0, k, tl); return; }
      if (P.coin < 250) st.rush = false;
    }
  }
  // 持ち主の作戦(2026-12-08): マーチャント・シノビ・ゴーレム・ヴァイキング + 雷(4体と呪文は呼ぶ側で決める。ほかの4体でも動く)。
  // 敵が来た道にヴァイキング(なければゴーレム・シノビ)で耐える → 敵がかたまったら雷 → 安全ならマーチャントを Lv2 にして5体まで重ねる → ためて一気に出す
  function owner(B, dt, st) {
    const P = B.pl[0];
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.3;
    // 雷: 自分の側に来た敵が多い道
    if (P.spell === 'bolt' && A.canCast(0)) {
      let bl = -1, bv = 0;
      for (let l = 0; l < B.lanes; l++) { let v = 0; for (const u of B.units) if (u.side === 1 && u.lane === l && u.dg === null && !u.wall && fighting(u.k) && A.fromHome(0, u.p) <= 55) v += Math.min(u.hp, 250); if (v > bv) { bv = v; bl = l; } }
      if (bv >= 550) { A.cast(0, bl); return; }
    } else if (spell(B)) return;
    strike(B, 2, 600);
    const fight = P.deck.filter(fighting);
    const tanksBy = ['viking', 'golem'].filter(k => fight.includes(k)).concat(fight.filter(k => UNITS[k].role === 'tank' && k !== 'viking' && k !== 'golem'));
    // 守る
    let dl = -1, dv = 0, near = false;
    for (let l = 0; l < B.lanes; l++) {
      if (!A.castleUp(0, l)) continue;
      let th = 0, my = 0, tank = false;
      for (const u of B.units) if (u.lane === l && u.dg === null) {
        if (u.side === 1 && !u.wall && fighting(u.k) && A.fromHome(0, u.p) <= 60) th += u.hp;
        if (u.side === 0 && fighting(u.k)) { my += u.hp; if (UNITS[u.k].role === 'tank') tank = true; }
      }
      if (th > 0) near = true;
      if (th > my * 0.7 && th - my > dv) { dv = th - my; dl = l; st.tank = tank; }
    }
    if (dl >= 0) {
      let k = st.tank ? null : tanksBy.find(k => A.canSpawn(0, k));
      if (!k) k = fight.filter(k => A.canSpawn(0, k) && UNITS[k].role !== 'tank')[0] || tanksBy.find(k => A.canSpawn(0, k));
      if (k) { A.spawn(0, k, dl); return; }
      if (!st.tank) return;   // タンクが出せるまでコインをとっておく
    }
    const mine = B.units.filter(u => u.owner === 0 && u.k === 'merchant').length;
    if (P.deck.includes('merchant') && !near) {
      if (A.lvOf(0, 'merchant') < 2 && A.levelUp(0, 'merchant')) return;
      if (mine < 5 && A.canSpawn(0, 'merchant')) { A.spawn(0, 'merchant', mLane(B)); return; }
      if (mine >= 2 && A.lvOf(0, 'merchant') < 3 && A.levelUp(0, 'merchant')) return;
    }
    if (P.coin >= 1200) st.rush = true;
    if (st.rush) {
      let tl = 1, tv = 1e9; for (let l = 0; l < B.lanes; l++) { if (!tgtOK(B, l)) continue; const v = (A.castleUp(1, l) ? B.castle[1][l] : A.isSideLane(l) ? B.castle[1][1] : Math.min(...[0, 2].filter(x => A.castleUp(1, x)).map(x => B.castle[1][x]))) + (B.relay[l] && B.relay[l].own !== 0 ? 300 : 0); if (v < tv) { tv = v; tl = l; } }
      const up = fight.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 300); if (up.length) { A.levelUp(0, up[0]); return; }
      const k = tanksBy.find(k => A.canSpawn(0, k) && !B.units.some(u => u.owner === 0 && u.k === k && u.lane === tl)) || fight.filter(k => A.canSpawn(0, k)).sort((a, b) => UNITS[b].cost - UNITS[a].cost)[0];
      if (k) { A.spawn(0, k, tl); return; }
      if (P.coin < 250) st.rush = false;
    }
  }
  return { human, flag, focus, plan, stack, owner };
}
module.exports = { mkBots };
