// 自分側(side 0)のボット。いくつかの遊び方
function mkBots(A) {
  const { UNITS } = A;
  const fighting = k => !!UNITS[k] && !(UNITS[k].stats[0].coin || UNITS[k].stats[0].repair);
  const S = { t: 0 };
  // 呪文(v=27): 雷・氷は自分の城に近い敵が多い道へ、追い風は味方が4体以上いるとき
  function spell(B) {
    const P = B.pl[0]; if (!A.canCast(0)) return false;
    if (P.spell === 'wind') return B.wind[0] <= 0 && B.units.filter(u => u.side === 0 && !u.wall && fighting(u.k)).length >= 4 && B.units.filter(u => u.side === 0 && !u.wall && fighting(u.k) && A.fromHome(0, u.p, u.lane) >= 40).length >= 2 ? A.cast(0, 0) : false;
    let best = -1, bv = 0;
    // 氷は、味方とぶつかっている敵か城のすぐ前の敵だけ数える(固めたすきに攻撃できるとき)
    const touch = (u, l) => A.fromHome(0, u.p, l) <= 25 || B.units.some(w => w.side === 0 && w.lane === l && !w.wall && fighting(w.k) && Math.abs(w.p - u.p) <= 10);
    for (let l = 0; l < B.lanes; l++) { const v = B.units.filter(u => u.side === 1 && u.lane === l && !u.wall && !(u.iceT > 0) && !(u.iceG > 0) && (P.spell === 'ice' ? touch(u, l) : A.fromHome(0, u.p, l) <= 45)).length; if (v > bv) { bv = v; best = l; } }
    return bv >= 3 ? A.cast(0, best) : false;
  }
  // 人っぽい: 1.5秒ごと、買えるキャラからランダム・道もランダム。15%でレベル上げ。城の一撃は敵が3体近いとき
  function human(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 1.5;
    if (spell(B)) return;
    const P = B.pl[0];
    if (B.gauge[0] >= A.STRIKE.charge) for (let l = 0; l < B.lanes; l++) if (B.units.filter(u => u.side === 1 && u.lane === l && A.fromHome(0, u.p, l) <= A.STRIKE.reach).length >= 2) { A.strike(0, l); break; }
    if (B.rng2() < 0.15) { const k = P.deck[Math.floor(B.rng2() * 4)]; A.levelUp(0, k); return; }
    const ks = P.deck.filter(k => A.canSpawn(0, k) && !(!fighting(k) && B.units.some(u => u.owner === 0 && u.k === k)));
    if (ks.length) A.spawn(0, ks[Math.floor(B.rng2() * ks.length)], Math.floor(B.rng2() * B.lanes));
  }
  // 旗をねらう: 0.5秒ごと。旗を取れていない道か、敵が多い道へ。コインが余ればレベル上げ
  function flag(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.5;
    if (spell(B)) return;
    const P = B.pl[0];
    if (B.gauge[0] >= A.STRIKE.charge) for (let l = 0; l < B.lanes; l++) { const c = B.units.filter(u => u.side === 1 && u.lane === l && A.fromHome(0, u.p, l) <= A.STRIKE.reach); if (c.length >= 2 || c.reduce((a, u) => a + u.hp, 0) > 700) { A.strike(0, l); break; } }
    const lane = () => { let best = 0, bs = -1e9; for (let l = 0; l < B.lanes; l++) { let th = 0, mi = 0; for (const u of B.units) if (u.lane === l) { if (u.side === 1) th += u.hp * (2 - A.fromHome(0, u.p, l) / A.LANE); else mi += u.hp; } const sc = th - mi + (B.flags[l].own !== 0 ? 400 : 0) + B.rng2() * 200; if (sc > bs) { bs = sc; best = l; } } return best; };
    const ks = P.deck.filter(k => A.canSpawn(0, k) && (fighting(k) ? !(UNITS[k].role === 'heal' || UNITS[k].role === 'sup') || B.units.some(u => u.side === 0 && fighting(u.k) && !u.wall) : !B.units.some(u => u.owner === 0 && u.k === k)));
    if (ks.length) { const k = ks[Math.floor(B.rng2() * ks.length)]; A.spawn(0, k, lane()); return; }
    if (B.t > 20) { const up = P.deck.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 80); if (up.length) A.levelUp(0, up[Math.floor(B.rng2() * up.length)]); }
  }
  // 1本集中: いちばん左(短い道)にだけ出す
  function focus(B, dt, st) {
    st.t = (st.t || 0) - dt; if (st.t > 0) return; st.t = 0.5;
    if (spell(B)) return;
    const P = B.pl[0];
    if (B.gauge[0] >= A.STRIKE.charge) for (let l = 0; l < B.lanes; l++) if (B.units.filter(u => u.side === 1 && u.lane === l && A.fromHome(0, u.p, l) <= A.STRIKE.reach).length >= 2) { A.strike(0, l); break; }
    const ks = P.deck.filter(k => A.canSpawn(0, k) && (fighting(k) || !B.units.some(u => u.owner === 0 && u.k === k)));
    if (ks.length) { A.spawn(0, ks[Math.floor(B.rng2() * ks.length)], 0); return; }
    if (B.t > 20) { const up = P.deck.filter(k => A.lvOf(0, k) < 3 && P.coin >= A.upCost(0, k) + 80); if (up.length) A.levelUp(0, up[0]); }
  }
  // パラディン先: ナイトがいればまずLv3にしてから、flag と同じ動き
  function plan(B, dt, st) {
    const P = B.pl[0];
    if (P.deck.includes('knight') && A.lvOf(0, 'knight') < 3) { A.levelUp(0, 'knight'); if (B.t < 25) return; }
    return flag(B, dt, st);
  }
  return { human, flag, focus, plan };
}
module.exports = { mkBots };
