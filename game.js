/* BANNER RAID 本体(キャラが相手の城へ攻めていくタイプ。ひとりで練習 = CPU対戦。v=7 からキャラ10体・Lv3まで)
   画面: home(ホーム)→ draft(キャラ選び)→ play(対戦)→ end(結果)
   - 戦場の計算は sim() だけ。1秒に30コマ(TICK)で進み、ランダムはシード付き(rng)。
     オンライン対戦では「何コマ目に・だれが・何を出したか」だけをやりとりして、2人のスマホで同じ計算をする予定。
   - 陣営: side 0 = 自分(下の城、道の 0)、side 1 = 相手(上の城、道の LANE)。
   - 三つ城(2026-12-03〜): 道は3本。城は1人3つ(左・真ん中・右。B.castle[陣営][道])。2つ落としたら勝ち。
     左右の道のまん中に中継所(B.relay[道])。中継所を取って、その道の相手の城を落とすと、道が曲がって相手の真ん中の城へ(u.dg)。
     相手の真ん中の城を落とすと、真ん中の道は横に曲がって、相手の左右の城のうち HP が少ないほうへ。 */

const $ = id => document.getElementById(id);
const app = $('app');
const LS = { get(k) { try { return localStorage.getItem(k) } catch (e) { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch (e) { } } };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const FOOT = () => `<p class="dim foot"><a href="${sitePath('/')}">${T("Muddy's Games トップ")}</a>・<a href="${sitePath('/privacy.html')}">${T('プライバシーポリシー')}</a></p>`;

/* 絵。?v= の番号は、この game.js を読んだときの番号と同じにする(キャッシュよけ) */
const ASSET_V = ((document.currentScript && document.currentScript.src.match(/\?v=([^&#]+)/)) || [])[1] || '0';
const IMG = {};
function img(key) {
  if (!IMG[key]) { const im = new Image(); im.src = (window.IMG_DATA && window.IMG_DATA[key]) || `img/${key}.png?v=${ASSET_V}`; IMG[key] = im; }
  return IMG[key];
}
const imgSrc = key => img(key).src;
UNIT_KEYS.forEach(k => UNITS[k].stats.forEach(st => img(st.img)));   // CPU軍(ゴブリンたち)の絵は v=10 から使っていない(しまってある)

/* ---------- 計算のきまり ---------- */
const TICK = 1 / 30;
function makeRng(seed) {   // mulberry32(同じ種なら、どのスマホでも同じ並び)
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const DIR = [1, -1];
/* 城の前(どの道も同じ長さ。三つ城でせり出しはなくした) */
const homeP = s => (s === 0 ? 0 : LANE);
const fromHome = (s, p) => (s === 0 ? p : LANE - p);   // 自分の城の前からの長さ
const clampP = p => Math.max(0, Math.min(LANE, p));
const isSideLane = l => l === 0 || l === 2;
const castleUp = (s, l) => B.castle[s][l] > 0;
const upLanes = s => [0, 1, 2].slice(0, B.lanes).filter(l => castleUp(s, l));   // 自分のキャラを出せる道(城が残っている道)
const fallenN = s => B.castle[s].filter(h => h <= 0).length;           // 落とされた城の数
const castleSum = s => B.castle[s].reduce((a, h) => a + Math.max(0, h), 0);
const joinP = s => (s === 0 ? LANE - BEND.join : BEND.join);           // 左右の道から曲がった道が、真ん中の道に入る所(真ん中の道が横へ曲がる所も同じ)
const sideJoinP = s => (s === 0 ? LANE - BEND.side : BEND.side);       // 真ん中の道から曲がった道が、横の道に入る所
/* 曲がった道を歩いているキャラ(u.dg = 歩いた長さ)。u.dgFrom から、道 u.dgL の u.dgTo へ。
   見た目の場所: 道の長さ p と、横の割合 q(0 = もとの道、1 = 行き先の道) */
const dgPos = u => { const q = Math.min(1, u.dg / BEND.len); return { p: u.dgFrom + (u.dgTo - u.dgFrom) * q, q }; };
/* 真ん中の道から曲がるとき、どちらの横の城へ行くか: 相手の左右の城のうち HP が少ないほう(同じなら、キャラが立っている側) */
function midTurnLane(u) {
  const o = 1 - u.side, a = castleUp(o, 0), b = castleUp(o, 2);
  if (!a && !b) return -1;
  if (a !== b) return a ? 0 : 2;
  const h0 = B.castle[o][0], h2 = B.castle[o][2];
  return h0 < h2 ? 0 : h2 < h0 ? 2 : u.x < 0 ? 0 : 2;
}

/* ---------- 対戦の状態 ---------- */
let B = null;
let picks = (LS.get('br-picks') || '').split(',').filter(k => UNITS[k]).slice(0, 4);
let spell = SPELLS[LS.get('br-spell')] ? LS.get('br-spell') : 'bolt';   // 呪文(v=27)
let cpuLevel = CPU_LEVELS[LS.get('br-cpu')] ? LS.get('br-cpu') : 'normal';

/* 対戦に出る人(プレイヤー)は B.pl。1人ずつ、陣営・コイン・待ち時間・レベル・4体を持つ。
   陣営(side)は 0 と 1。城・城の一撃のゲージ・旗は陣営で共有(チーム戦では1つの陣営に何人もいる)。
   opt.online: { players: [{ side, deck }, ...] } のときはオンライン対戦(CPU なし)。道はいつも3本。
   ひとりで練習: pl[0] = 自分(side 0)、pl[1] = CPU(side 1)。 */
function newBattle(seed, opt) {
  const on = opt && opt.online, lanes = LANES;
  const mk = (side, deck, coin, rate, kind, sp) => ({ side, deck: deck.slice(), coin, rate, kind: kind || 'u', cd: {}, lv: {}, spent: 0, spell: SPELLS[sp] ? sp : null });
  const pl = on ? on.players.map(p => mk(p.side, p.deck, START_COIN, 1, 'u', p.spell))
    : [mk(0, picks, START_COIN, 1, 'u', spell), mk(1, [], START_COIN, CPU_LEVELS[cpuLevel])];   // kind 'e' にすると CPU軍(ゴブリンたち)で戦う
  const size = [0, 1].map(sd => Math.max(1, pl.filter(p => p.side === sd).length));
  B = {
    tick: 0, t: 0, rng: makeRng(seed || 1), uid: 1, lanes, pl,
    castleMax: size.map(n => [CASTLE_HP * n, CASTLE_MID_HP * n, CASTLE_HP * n]), castle: size.map(n => [CASTLE_HP * n, CASTLE_MID_HP * n, CASTLE_HP * n]), gauge: [0, 0],   // 城は陣営ごとに3つ(道ごと)
    wind: [0, 0],   // 追い風の残り秒数(陣営ごと)
    relay: [0, 1, 2].map(l => (isSideLane(l) ? { own: -1, hp: RELAY.max } : null)),   // 中継所(左右の道だけ)。own: -1 だれのものでもない / 0 / 1
    cpu: !on, online: !!on,
    units: [], fx: [], over: null, kills: [0, 0],
    ai: { next: null, think: 0, easy: cpuLevel === 'easy', mode: cpuLevel },
    speed: 1, paused: false,
  };
  if (!on) { pl[1].deck = cpuLevel === 'oni' ? cpuDeckOni(B.rng) : cpuDeck(B.rng); pl[1].spell = SPELL_KEYS[Math.floor(B.rng() * SPELL_KEYS.length)]; }
}
const sideOf = p => B.pl[p].side;
const lvOf = (p, k) => B.pl[p].lv[k] || 1;
/* いまのレベルの数値(CPU軍は HP・攻撃を ENEMY_LV 倍) */
function defOf(p, k) {
  if (B.pl[p].kind === 'u') return UNITS[k] && UNITS[k].stats[lvOf(p, k) - 1];
  const e = ENEMIES[k]; if (!e) return null;
  const m = ENEMY_LV[lvOf(p, k) - 1];
  return Object.assign({}, e, { hp: Math.round(e.hp * m), dmg: Math.round(e.dmg * m), img: 'e-' + k });
}
const upCost = (p, k) => (B.pl[p].kind === 'u' ? UNITS[k].up[lvOf(p, k) - 1] : Math.round(ENEMIES[k].cost * ENEMY_UP[lvOf(p, k) - 1]));
/* レベルアップ(これから出すキャラから強くなる) */
function levelUp(p, k) {
  const P = B.pl[p];
  if (B.over || !P || !P.deck.includes(k) || lvOf(p, k) >= LV_MAX) return false;
  const c = upCost(p, k);
  if (P.coin < c) return false;
  P.coin -= c; P.spent += c;
  P.lv[k] = lvOf(p, k) + 1;
  return true;
}

/* 出撃 */
function canSpawn(p, k) {
  const P = B.pl[p]; if (!P) return false;
  const d = defOf(p, k);
  return d && !B.over && P.deck.includes(k) && P.coin >= d.cost && !(P.cd[k] > 0);
}
function spawn(p, k, lane) {
  if (!canSpawn(p, k)) return false;
  const P = B.pl[p], d = defOf(p, k), side = P.side;
  lane = Math.max(0, Math.min(B.lanes - 1, lane | 0));
  if (!castleUp(side, lane)) return false;   // 自分の城が落ちた道には出せない
  P.coin -= d.cost; P.spent += d.cost;
  P.cd[k] = d.cd * (1 - B.units.reduce((m, w) => (w.owner === p && w.hp > 0 && w.d.cdCut ? Math.max(m, w.d.cdCut) : m), 0));   // マーチャント Lv3
  const n = d.squad || 1;   // シノビは何人かで出る(横にならべる)
  for (let i = 0; i < n; i++) {
    const x = n > 1 ? (i / (n - 1)) * 1.6 - 0.8 + (B.rng() - 0.5) * 0.2 : B.rng() * 2 - 1;
    // cnt: 中継所を通ったときに数えるキャラ(1回の出撃で1体。シノビは先頭だけ)
    B.units.push({ id: B.uid++, side, owner: p, k, d, lane, img: d.img, lv: lvOf(p, k), p: homeP(side) + DIR[side] * (3 - (i % 2) * 1.5), hp: d.hp, max: d.hp, atkT: 0.3, slowT: 0, x, hitT: 0, act: 0, cnt: i === 0, dg: null });
  }
  return true;
}

/* 呪文(v=27): コインで使う。待ち時間なし。雷・氷は道を1本選ぶ */
function canCast(p) {
  const P = B.pl[p];
  return !!(P && P.spell && !B.over && P.coin >= SPELLS[P.spell].cost);
}
function cast(p, lane) {
  if (!canCast(p)) return false;
  const P = B.pl[p], k = P.spell, S = SPELLS[k], side = P.side, o = 1 - side;
  P.coin -= S.cost; P.spent += S.cost;
  lane = Math.max(0, Math.min(B.lanes - 1, lane | 0));
  if (k === 'bolt') { for (const u of B.units) if (u.side === o && u.hp > 0 && u.lane === lane && u.dg === null) hurt(u, S.dmg, side); }
  else if (k === 'ice') { for (const u of B.units) if (u.side === o && u.hp > 0 && u.lane === lane && u.dg === null && !u.wall && !(u.iceT > 0) && !(u.iceG > 0)) u.iceT = S.time; }
  else if (k === 'wind') B.wind[side] = Math.max(B.wind[side], S.time);
  B.fx.push({ spell: k, side, l: S.lane ? lane : -1, t: k === 'wind' ? 0.8 : 0.6 });
  return true;
}

/* 城の一撃(陣営で1つのゲージ。チームのだれが撃ってもいい)。落とされた城の道には撃てない */
function strike(side, lane) {
  if (B.over || B.gauge[side] < STRIKE.charge) return false;
  lane = Math.max(0, Math.min(B.lanes - 1, lane | 0));
  if (!castleUp(side, lane)) return false;
  B.gauge[side] = 0;
  for (const u of B.units) if (u.side !== side && u.hp > 0 && u.lane === lane && u.dg === null && fromHome(side, u.p) <= STRIKE.reach) {
    hurt(u, STRIKE.dmg, side);
    u.p += DIR[1 - side] * -STRIKE.push;   // 城から遠ざける
    u.p = clampP(u.p);
  }
  B.fx.push({ strike: side, l: lane, t: 0.6 });
  return true;
}

/* 倒したときのコインは、倒した陣営の人で分ける */
function hurt(u, v, bySide) {
  if (u.hp <= 0) return;
  u.hp -= v; u.hitT = 0.12;
  if (u.hp <= 0) {
    u.dead = true; B.kills[bySide]++;
    const team = B.pl.filter(P => P.side === bySide), c = Math.round(u.d.cost / (u.d.squad || 1) * KILL_BONUS / Math.max(1, team.length));
    for (const P of team) P.coin = Math.min(COIN_MAX, P.coin + c);
    B.fx.push({ boom: true, p: u.p, x: u.x, l: u.lane, t: 0.4 });
  }
}

/* ---------- 1コマ進める ---------- */
/* キャラ u の前にある「たたく物」: 相手の中継所(通れない)か、その道の相手の城。なければ null
   kind 'relay' = 中継所(自分のもの以外。まだ通りぬけていないとき) / 'castle' = 城 */
function obstacleOf(u) {
  const s = u.side, o = 1 - s, l = u.lane, R = B.relay[l];
  if (R && R.own !== s && (RELAY.at - u.p) * DIR[s] >= -0.5) return { kind: 'relay', p: RELAY.at, l };
  if (castleUp(o, l)) return { kind: 'castle', p: homeP(o), l };
  return null;
}
/* たたく物にダメージ。城が落ちた / 中継所を取った ときは演出を出す */
function hitObstacle(ob, v, s) {
  if (ob.kind === 'castle') {
    const o = 1 - s, was = B.castle[o][ob.l];
    B.castle[o][ob.l] = Math.max(0, was - v);
    if (was > 0 && B.castle[o][ob.l] <= 0) B.fx.push({ fall: o, l: ob.l, t: 1.2 });
  } else {
    const R = B.relay[ob.l];
    R.hp -= v;
    if (R.hp <= 0) { R.own = s; R.hp = RELAY.taken; B.fx.push({ relayGet: s, l: ob.l, t: 0.8 }); }
  }
}

function sim() {
  if (B.over) return;
  const dt = TICK;
  B.tick++; B.t = B.tick * TICK;

  for (const s of [0, 1]) {
    let boost = 0;
    for (const u of B.units) if (u.side === s && u.hp > 0) boost += u.d.gauge || 0;
    B.gauge[s] = Math.min(STRIKE.charge, B.gauge[s] + dt * (1 + Math.min(1, boost)));
    if (B.wind[s] > 0) B.wind[s] = Math.max(0, B.wind[s] - dt);
  }
  // コインは1人ずつ(中継所のぶんは、その陣営のみんなに)
  B.pl.forEach((P, i) => {
    let bonus = 0;
    for (const u of B.units) if (u.owner === i && u.hp > 0) bonus += u.d.coin || 0;
    for (const R of B.relay) if (R && R.own === P.side) bonus += RELAY.coin;
    P.coin = Math.min(COIN_MAX, P.coin + (COIN_PER_SEC * P.rate + bonus) * dt);
    for (const k in P.cd) if (P.cd[k] > 0) P.cd[k] -= dt;
  });
  if (B.cpu) cpuThink(dt);

  const live = B.units.filter(u => u.hp > 0);
  for (const u of live) {
    if (u.hp <= 0 || u.wall) continue;   // バリケードは何もしない
    const d = u.d, s = u.side, dir = DIR[s], o = 1 - s;
    if (d.regen) u.hp = Math.min(u.max, u.hp + d.regen * dt);
    if (u.slowT > 0) u.slowT -= dt;
    if (u.hitT > 0) u.hitT -= dt;
    // 氷: 固まっているあいだは何もしない。とけたら少しのあいだ、もう固まらない
    if (u.iceG > 0) u.iceG -= dt;
    if (u.iceT > 0) { u.iceT -= dt; if (u.iceT <= 0) u.iceG = SPELLS.ice.guard; continue; }
    const wind = B.wind[s] > 0 ? SPELLS.wind : null, wMove = wind ? wind.move : 1;   // 追い風
    const slowF = u.slowT > 0 ? 1 - (u.slowP || 0.45) : 1;
    if (u.act > 0) u.act -= dt;

    // 曲がった道を歩いている: だれとも戦わず、真ん中の道に入るまで歩く
    if (u.dg !== null) {
      u.dg += d.spd * slowF * wMove * dt;
      if (u.dg >= BEND.len) { u.lane = u.dgL; u.p = u.dgTo; u.dg = null; }
      continue;
    }
    // 中継所を通りぬけた(自分の中継所の HP が +60。1回の出撃で1回)
    const R = B.relay[u.lane];
    if (R && R.own === s && u.cnt && !u.passed && (u.p - RELAY.at) * dir >= 0) { u.passed = true; R.hp = Math.min(RELAY.max, R.hp + RELAY.pass); }
    // 左右の道で、その道の相手の城が落ちている: 中継所から先は、曲がって相手の真ん中の城へ
    if (isSideLane(u.lane) && !castleUp(o, u.lane) && !(d.coin || d.repair) && (!R || R.own === s || (u.p - RELAY.at) * dir > 0) && (u.p - RELAY.at) * dir >= -0.3) {
      u.dg = 0; u.dgFrom = u.p; u.dgL = 1; u.dgTo = joinP(s);
      continue;
    }
    // 真ん中の道で、相手の真ん中の城が落ちている: joinP から先は、横に曲がって HP が少ないほうの城へ
    if (u.lane === 1 && !castleUp(o, 1) && !(d.coin || d.repair) && (u.p - joinP(s)) * dir >= -0.3) {
      const tl = midTurnLane(u);
      if (tl >= 0) { u.dg = 0; u.dgFrom = u.p; u.dgL = tl; u.dgTo = sideJoinP(s); continue; }
    }

    // 前にいる相手(前 = 自分の進む向き)。少しだけ重なっていても前とみなす。曲がった道にいる相手は数えない
    let near = null, nd = Infinity;
    const foes = [];
    for (const v of live) if (v.side === o && v.hp > 0 && v.lane === u.lane && v.dg === null) {
      const g = (v.p - u.p) * dir;
      if (g >= -1.5) { foes.push([v, g]); if (g < nd) { nd = g; near = v; } }
    }
    const ob = obstacleOf(u);
    const obGap = ob ? (ob.p - u.p) * dir : Infinity;

    let haste = 1, hasteMove = 1;
    for (const b of live) if (b.side === s && b !== u && b.d.haste && b.hp > 0 && b.lane === u.lane && b.dg === null && Math.abs(b.p - u.p) <= b.d.range) { haste = Math.max(haste, b.d.haste); hasteMove = Math.max(hasteMove, b.d.hasteMove || 1); }
    u.atkT -= dt * haste * (wind ? wind.atk : 1) * (u.slowT > 0 ? 0.7 : 1);

    let stop = false;
    if (d.coin || d.repair) {
      // 戦わないキャラ: 前に味方がいるときだけ進む。
      // エンジニア: 自分の道の城がけずられていたら直す → 満タンなら自分の中継所へ行って直す → 中継所がなければバリケードを建てて、もどる
      const me = fromHome(s, u.p);
      let goal = d.stopAt;
      if (d.build) {
        const up = castleUp(s, u.lane), hurtC = up && B.castle[s][u.lane] < B.castleMax[s][u.lane];
        if (hurtC) B.castle[s][u.lane] = Math.min(B.castleMax[s][u.lane], B.castle[s][u.lane] + d.repair * dt);
        else if (R && R.own === s) {
          goal = fromHome(s, RELAY.at) - 3;
          if (me >= goal - 1.5 && R.hp < RELAY.max) { R.hp = Math.min(RELAY.max, R.hp + d.repair * dt); u.act = Math.max(u.act, 0.05); }
        } else {
          const wall = live.some(w => w.wall && w.side === s && w.lane === u.lane && w.hp > 0);
          if (u.back && !wall && me <= d.stopAt + 1) u.back = false;
          if (!u.back && !wall) goal = fromHome(s, RELAY.at) - BARRICADE.gap;
          if (goal > d.stopAt && !u.back && me >= goal - 0.5) {
            B.units.push({ id: B.uid++, side: s, owner: u.owner, k: 'barricade', d: { hp: BARRICADE.hp, cost: 0, range: 0, spd: 0, wall: true }, lane: u.lane, img: '', lv: 1, p: u.p, hp: BARRICADE.hp, max: BARRICADE.hp, atkT: 0, slowT: 0, x: 0, hitT: 0, act: 0, wall: true, dg: null });
            B.fx.push({ txt: '🔨', p: u.p, x: 0, l: u.lane, t: 0.6 });
            u.back = true; goal = d.stopAt;
          }
        }
      } else if (d.repair && castleUp(s, u.lane)) B.castle[s][u.lane] = Math.min(B.castleMax[s][u.lane], B.castle[s][u.lane] + d.repair * dt);
      stop = true;   // 動きはここで決める(下の「進む」は使わない)
      const cover = live.some(a => a.side === s && a.lane === u.lane && a.hp > 0 && a.dg === null && !a.wall && !a.d.coin && !a.d.repair && fromHome(s, a.p) > me + 2);
      if (me < goal - 0.5 && (cover || goal > d.stopAt && me < goal - 0.5 && R && R.own === s && !foes.some(([v, g]) => g < 25)) && nd > 3 && obGap > 3) u.p += dir * d.spd * slowF * wMove * dt;
      else if (me > goal + 0.5) u.p -= dir * d.spd * slowF * wMove * dt;
      u.p = clampP(u.p);
    } else if (d.heal) {
      stop = nd <= d.range || obGap <= d.range;
      const hurtAllies = live.filter(a => a.side === s && a.hp > 0 && !a.wall && a.lane === u.lane && a.dg === null && a.hp < a.max && Math.abs(a.p - u.p) <= d.range);
      if (hurtAllies.length && u.atkT <= 0) {
        if (d.healAll) hurtAllies.forEach(a => { a.hp = Math.min(a.max, a.hp + d.heal); B.fx.push({ ring: '#4caf50', p: a.p, x: a.x, l: u.lane, t: 0.35 }); });
        else { const a = hurtAllies.sort((a1, a2) => a1.hp / a1.max - a2.hp / a2.max || a1.id - a2.id)[0]; a.hp = Math.min(a.max, a.hp + d.heal); B.fx.push({ k: u.k, line: '#4caf50', p: u.p, x: u.x, p2: a.p, x2: a.x, l: u.lane, t: 0.25 }); }
        u.atkT = d.rate; u.act = 0.2;
      }
    } else if (d.haste) {
      stop = nd <= d.range || obGap <= d.range;
      // バードも弱く攻撃する(いちばん近い相手、いなければ城・中継所)
      if (d.dmg && u.atkT <= 0) {
        const inR = foes.filter(([v, g]) => g <= d.range).sort((a1, a2) => a1[1] - a2[1] || a1[0].id - a2[0].id);
        if (inR.length) { hurt(inR[0][0], d.dmg, s); B.fx.push({ k: u.k, line: '#c9a6ff', p: u.p, x: u.x, p2: inR[0][0].p, x2: inR[0][0].x, l: u.lane, t: 0.3 }); u.atkT = d.rate; u.act = 0.2; }
        else if (obGap <= d.range) { hitObstacle(ob, d.dmg, s); u.atkT = d.rate; u.act = 0.2; }
      }
    } else {
      // アタッカー・タンク・CPU軍: 射程に入った相手(または城・中継所)を攻撃
      const inR = foes.filter(([v, g]) => g <= d.range);
      const obIn = obGap <= d.range;
      stop = inR.length > 0 || obIn;
      if (stop && u.atkT <= 0) {
        let tgt = null, dmg = d.dmg;
        if (d.crit && B.rng() < d.crit) { dmg *= 2; B.fx.push({ txt: '!!', p: u.p, x: u.x, l: u.lane, t: 0.5 }); }
        const slowIt = v => { if (d.slowOnHit) { v.slowT = 1.5; v.slowP = d.slowOnHit; } };
        if (d.sniper) tgt = obIn ? 'ob' : inR.sort((a, b) => b[0].hp - a[0].hp || a[0].id - b[0].id)[0][0];
        else tgt = inR.length ? inR.sort((a, b) => a[1] - b[1] || a[0].id - b[0].id)[0][0] : 'ob';
        if (d.pierce && tgt !== 'ob') {
          const ts = inR.slice(0, d.pierce).map(a => a[0]);   // inR は近い順にならんでいる
          for (const v of ts) { hurt(v, dmg, s); slowIt(v); if (v.d.reflect) hurt(u, dmg * v.d.reflect, o); }
          B.fx.push({ k: u.k, line: '#fff', p: u.p, x: u.x, p2: ts[ts.length - 1].p, x2: ts[ts.length - 1].x, l: u.lane, t: 0.18 });
        } else if (tgt === 'ob') {
          hitObstacle(ob, dmg, s);
          B.fx.push({ k: u.k, line: d.range > 8 ? '#ffd166' : '#fff', p: u.p, x: u.x, p2: ob.p, x2: u.x * 0.3, l: u.lane, t: d.range > 8 ? 0.3 : 0.15 });
        } else {
          if (d.vsTank && tgt.max >= TANK_HP) dmg *= d.vsTank;   // シノビ: HP の多い敵に強い
          hurt(tgt, dmg, s); slowIt(tgt);
          if (tgt.d.reflect) hurt(u, dmg * tgt.d.reflect, o);
          if (d.splash) {
            for (const [v] of foes) if (v !== tgt && Math.abs(v.p - tgt.p) <= d.splash) { hurt(v, dmg * 0.6, s); slowIt(v); }
            B.fx.push({ ring: '#b06cff', p: tgt.p, x: tgt.x, r: d.splash, l: u.lane, t: 0.3 });
          }
          B.fx.push({ k: u.k, line: d.range > 8 ? '#ffd166' : '#fff', p: u.p, x: u.x, p2: tgt.p, x2: tgt.x, l: u.lane, t: d.range > 8 ? 0.3 : 0.25 });
        }
        u.atkT = d.rate; u.act = 0.2;
      }
    }
    // 進む(相手の体を通りぬけない・城や中継所の前で止まる)
    if (!stop && nd > 2 && obGap > 2) {
      u.p += dir * d.spd * slowF * hasteMove * wMove * dt;
      if (ob) u.p = (ob.p - u.p) * dir < 2 ? ob.p - dir * 2 : u.p;   // 中継所・城を通りすぎない
      u.p = clampP(u.p);
    }
  }
  B.units = B.units.filter(u => u.hp > 0);
  for (const f of B.fx) f.t -= dt;
  B.fx = B.fx.filter(f => f.t > 0);

  // 勝ち負け: 相手の城を2つ落としたら勝ち。5分たったら、落とした城の数 → 残った城の HP の合計
  const f0 = fallenN(0), f1 = fallenN(1);
  if (f0 >= WIN_FALL || f1 >= WIN_FALL) B.over = f1 >= WIN_FALL && f0 < WIN_FALL ? 'win' : f0 >= WIN_FALL && f1 < WIN_FALL ? 'lose' : 'draw';
  else if (B.t >= TIME_LIMIT) {
    const c0 = castleSum(0), c1 = castleSum(1);
    B.over = f1 > f0 ? 'win' : f0 > f1 ? 'lose' : c0 > c1 ? 'win' : c0 < c1 ? 'lose' : 'draw';
  }
}

/* ---------- CPU(ひとりで練習) ---------- */
/* 三つ城の CPU(2026-12-03): CPU は side 1。
   かんたん = 道はでたらめ、中継所は気にしない / ふつう = 中継所は取りに行く。守りと攻めの切りかえは単純 /
   むずかしい・たつや = 中継所を相手の少ないほうから取る・城や中継所を守る(城を1つ落とされたら全力で守る)・
   いちばん落としやすい城をねらう(1つ落としたら、曲がった道の先の真ん中の城か、もう1つの横の城)・取られた中継所は相手が弱いときだけ取り返す */
/* キャラが実際に向かっている道と場所(曲がった道にいるキャラは、真ん中の道の入る所にいるとみなす) */
const effLane = u => (u.dg !== null ? u.dgL : u.lane);
const effP = u => (u.dg !== null ? u.dgTo : u.p);
/* CPU の呪文(v=27)。smart = かしこい頭(むずかしい・たつや)。使ったら true
   雷: その道の敵(戦うキャラ)の HP が多いとき / 氷: 城に近い敵が多い道 / 追い風: 味方が多く、前に出ているとき */
function cpuSpell(smart) {
  const P = B.pl[1];
  if (!canCast(1)) return false;
  const k = P.spell, S = SPELLS[k];
  if (k === 'wind') {
    if (B.wind[1] > 0) return false;   // まだ効いている
    let n = 0, front = 0;
    for (const u of B.units) if (u.side === 1 && u.hp > 0 && !u.wall && !isPassive(u.d)) { n++; if (fromHome(1, effP(u)) >= 40) front++; }
    return n >= (smart ? 4 : 5) && front >= 2 ? cast(1, 0) : false;
  }
  let best = -1, bv = 0;
  for (let l = 0; l < B.lanes; l++) {
    let v = 0;
    for (const u of B.units) {
      if (u.side !== 0 || u.lane !== l || u.dg !== null || u.hp <= 0 || u.wall || isPassive(u.d)) continue;
      if (k === 'bolt') v += Math.min(u.hp, S.dmg);
      else if (!(u.iceT > 0) && !(u.iceG > 0)) v += uVal(u) * (fromHome(1, u.p) <= 25 || Math.abs(u.p - RELAY.at) <= 8 && isSideLane(l) || B.units.some(w => w.side === 1 && w.lane === l && w.dg === null && !w.wall && !isPassive(w.d) && Math.abs(w.p - u.p) <= 10) ? 1 : 0.2);   // 味方とぶつかっている敵・城や中継所の前の敵
    }
    if (v > bv) { bv = v; best = l; }
  }
  const need = k === 'bolt' ? (smart ? 650 : 850) : (smart ? 380 : 500);
  return best >= 0 && bv >= need ? cast(1, best) : false;
}
/* CPU の4体: 12体からランダム。戦わないキャラ(マーチャント・エンジニア)は1体まで、戦うキャラを最低1体は入れる */
function cpuDeck(rng) {
  const keys = UNIT_KEYS.slice(), out = [];
  while (out.length < 4) {
    const k = keys.splice(Math.floor(rng() * keys.length), 1)[0];
    const st = UNITS[k].stats[0], passive = !!(st.coin || st.repair);
    if (passive && out.some(o => UNITS[o].stats[0].coin || UNITS[o].stats[0].repair)) continue;
    out.push(k);
  }
  if (!out.some(k => UNITS[k].role === 'atk' || UNITS[k].role === 'tank')) out[3] = 'sword';
  return out;
}
/* 城の一撃を撃つ道(使えるとき)。cond(道, 届く範囲の敵の HP 合計, 数, 城のすぐ前にいるか) が true の道のうち、いちばん効く道 */
function cpuStrike(cond) {
  if (B.gauge[1] < STRIKE.charge) return;
  let best = -1, bv = 0;
  for (let l = 0; l < B.lanes; l++) {
    if (!castleUp(1, l)) continue;
    let hp = 0, n = 0, atCastle = false;
    for (const u of B.units) if (u.side === 0 && u.lane === l && u.dg === null && u.hp > 0 && !u.wall && fromHome(1, u.p) <= STRIKE.reach) { hp += Math.min(u.hp, STRIKE.dmg); n++; if (fromHome(1, u.p) <= 8) atCastle = true; }
    const v = hp + (atCastle ? 300 : 0);
    if (cond(l, hp, n, atCastle) && v > bv) { bv = v; best = l; }
  }
  if (best >= 0) strike(1, best);
}
/* 役割ごとの出しやすさ。戦わないキャラは、出ていないときだけ */
const AI_WEIGHT = { atk: 30, tank: 24, heal: 14, sup: 12 };
function cpuPick() {
  const ks = B.pl[1].deck.filter(k => {
    const st = UNITS[k].stats[0];
    if (st.coin || st.repair) return B.t > 15 && !B.units.some(u => u.side === 1 && u.k === k);
    if (st.heal || st.haste) return B.units.some(u => u.side === 1 && !u.d.heal && !u.d.haste && !u.d.coin && !u.d.repair);   // 前に立つ味方がいるときだけ
    return true;
  });
  if (!ks.length) return B.pl[1].deck[0];
  let sum = 0; for (const k of ks) sum += AI_WEIGHT[UNITS[k].role];
  let r = B.rng() * sum;
  for (const k of ks) { r -= AI_WEIGHT[UNITS[k].role]; if (r < 0) return k; }
  return ks[0];
}
/* 押されているときに急いで出す: いちばん安い、戦うキャラ */
const cpuCheap = () => B.pl[1].deck.filter(k => UNITS[k].role === 'atk' || UNITS[k].role === 'tank').sort((a, b) => UNITS[a].cost - UNITS[b].cost)[0];
/* ふつうの CPU */
function cpuThink(dt) {
  if (B.ai.easy) return cpuThinkEasy(dt);
  if (AI_SMART[B.ai.mode]) return cpuThinkSmart(dt, AI_SMART[B.ai.mode]);
  const A = B.ai;
  A.think -= dt; if (A.think > 0) return;
  if (B.t < CPU_WAIT) return;
  A.think = 0.5;
  // 城のまわりに相手が来たら、城の一撃
  cpuStrike((l, hp, n) => n >= 3 || hp >= 900 || B.castle[1][l] < B.castleMax[1][l] * 0.35 && n);
  if (cpuSpell(false)) return;
  // 押されていたら、安いのを急いで出す
  const danger = B.units.some(u => u.side === 0 && castleUp(1, effLane(u)) && fromHome(1, effP(u)) <= 30);
  const cheap = cpuCheap();
  if (danger && cheap && canSpawn(1, cheap) && B.rng() < 0.5) { spawn(1, cheap, cpuLane(true)); return; }
  if (!A.next || B.pl[1].cd[A.next] > 3) A.next = cpuPick();
  if (canSpawn(1, A.next)) { spawn(1, A.next, cpuLane(false)); A.next = null; return; }
  // コインがあまっていたら、ときどき強化
  if (B.t > 30 && B.rng() < 0.15) {
    const ks = B.pl[1].deck.filter(k => lvOf(1, k) < LV_MAX && B.pl[1].coin >= upCost(1, k) + 120);
    if (ks.length) levelUp(1, ks[Math.floor(B.rng() * ks.length)]);
  }
}
/* かんたんの CPU(やさしい頭): 1.5秒ごとに考える。出すキャラと道はランダム(ときどき出さない)。
   押されても急がない。レベル上げしない。中継所は気にしない。城の一撃は、相手が城のすぐ前(10)に来てから */
function cpuThinkEasy(dt) {
  const A = B.ai;
  A.think -= dt; if (A.think > 0) return;
  if (B.t < CPU_WAIT) return;
  A.think = 1.5;
  cpuStrike((l, hp, n) => B.units.some(u => u.side === 0 && u.lane === l && u.dg === null && fromHome(1, u.p) <= 10));
  if (canCast(1) && B.rng() < 0.12) { cast(1, Math.floor(B.rng() * B.lanes)); return; }   // 呪文はたまに、でたらめな道に
  const ks = B.pl[1].deck.filter(k => canSpawn(1, k) && !((UNITS[k].stats[0].coin || UNITS[k].stats[0].repair) && B.units.some(u => u.side === 1 && u.k === k)));
  const ls = upLanes(1);
  if (ks.length && ls.length && B.rng() < 0.7) spawn(1, ks[Math.floor(B.rng() * ks.length)], ls[Math.floor(B.rng() * ls.length)]);
}
/* むずかしい・たつや の CPU(かしこい頭。v=26 → 三つ城)。o は AI_SMART の設定
   - 城の一撃: 届く範囲の敵の HP が多いとき・城がたたかれているときに、いちばん効く道へ
   - 守る: 城(と中継所)に近づいた敵の強さより、その道の味方が弱ければ、その道に出す(壁がいなければタンク、いればアタッカー)。
     城を1つ落とされたら、残りの城を強く守る
   - 攻める: 道ごとに点数をつけて、押す道を決める(中継所を取る・落としやすい城・相手の守りが弱い)。壁 → うしろにアタッカー・回復 の順に重ねる
   - レベル上げ: 決めた順番で、コインがあまったら(たつやは最初にナイトを Lv3 = パラディン)
   設定: relay 中継所を取りに行く強さ / guard・lostGuard 守りの強さ(城を1つ落とされたあとは lostGuard) /
   midAtk 真ん中の道を攻める点数のおまけ(真ん中の城を落とすと、真ん中の道が横の城へ曲がって強いため。2026-12-04) /
   mStack マーチャントを何体まで重ねるか / turtle 相手のマーチャントがこの数いたら、戦うキャラを Lv3 にしてコインを turtleKeep までとっておく(0 = しない)。
   たつやの mStack・turtle は、マーチャントを重ねるボット(stack)で決めた(勝たれる率 83% → 43%。ほかのボットは変わらず)
   spread 相手が稼いでいたら3本にばらばらに安いキャラを出す / spreadOpen 4体にマーチャントがいなければ、はじめのこの秒数もばらばらに /
   oneSup 同じ道にバードは1体まで。この3つは、持ち主の作戦をまねたボット(owner)で決めた(2026-12-08。勝たれる率 64% → 40%。ほかのボットは変わらず) */
const AI_SMART = {
  hard: { think: 0.4, reserve: 140, upFrom: 12, opening: false, push: false, strikeHp: 650, merchant: false, relay: 1, guard: 1.15, lostGuard: 1.4, mStack: 1, turtle: 0, midAtk: 150 },
  oni:  { think: 0.2, reserve: 60,  upFrom: 0,  opening: true,  push: true,  strikeHp: 500, merchant: true, relay: 1.3, guard: 1.2, lostGuard: 1.6, mStack: 4, turtle: 2, turtleKeep: 600, midAtk: 150, spread: 1, spreadOpen: 60, oneSup: true },
};
const LV_VAL = [1, 1.7, 2.6];
const isPassive = d => !!(d.coin || d.repair);
const uVal = u => (u.wall ? u.hp / 12 : u.d.cost / (u.d.squad || 1) * LV_VAL[u.lv - 1] * (0.35 + 0.65 * u.hp / u.max));
/* 道 l のようす(CPU = side 1 から見て)。
   foe: 敵の強さ、foeNear: 城に近い敵の強さ(城が落ちていれば 0)、front: いちばん近い敵の、城からの長さ
   foeRelay: 自分の中継所をたたいている敵の強さ、myRelay: 中継所のそばの味方の強さ */
function laneInfo(l) {
  const I = { foe: 0, foeNear: 0, mine: 0, front: 999, myFront: -1, myTank: false, myFight: 0, foeN: 0, foeRelay: 0, myRelay: 0 };
  const up = castleUp(1, l), R = B.relay[l];
  for (const u of B.units) {
    if (effLane(u) !== l || u.hp <= 0) continue;
    const h = fromHome(1, effP(u));
    if (u.side === 0) {
      if (isPassive(u.d) || u.wall) continue;
      const v = uVal(u); I.foe += v; I.foeN++;
      if (up && h <= 45) I.foeNear += v * (1 + (45 - h) / 30);
      if (up) I.front = Math.min(I.front, h);
      if (R && R.own === 1 && u.dg === null && h >= 50 && h <= 62) I.foeRelay += v;
    } else {
      if (isPassive(u.d)) continue;
      I.mine += uVal(u);
      if (R && h >= 38 && h <= 52) I.myRelay += uVal(u);
      if (!u.wall) { I.myFight++; I.myFront = Math.max(I.myFront, h); if (UNITS[u.k] && UNITS[u.k].role === 'tank') I.myTank = true; }
    }
  }
  return I;
}
/* CPU の4体(たつや): 強い組み合わせから(CPU_DECKS)。相手の4体は見ない */
function cpuDeckOni(rng) { return CPU_DECKS[Math.floor(rng() * CPU_DECKS.length)].slice(); }
/* 道 l に出したキャラが、最後にたたく相手の城(左右の道で相手の城が落ちていれば、曲がって真ん中) */
/* 真ん中の道で真ん中の城が落ちていたら、HP が少ないほうの横の城 */
const cpuTarget = l => {
  if (castleUp(0, l)) return l;
  if (isSideLane(l)) return castleUp(0, 1) ? 1 : -1;
  const a = [0, 2].filter(x => castleUp(0, x)).sort((x, y) => B.castle[0][x] - B.castle[0][y]);
  return a.length ? a[0] : -1;
};
/* 攻める道の点数(大きいほど、そこに出す) */
function cpuLaneScore(l, I, o, A) {
  const R = B.relay[l], tl = cpuTarget(l), took = fallenN(0);
  if (tl < 0) return -1e9;   // たたく城がない
  let sc = (I.mine - I.foe) * 0.8;
  const hpF = B.castle[0][tl] / B.castleMax[0][tl];
  sc += (1 - hpF) * (took ? 420 : 260);                // 落としやすい城(1つ落としたら、とどめをねらう)
  if (R && R.own !== 1) {
    // 中継所を取る: はじめ(だれのものでもない)は大事。取られた中継所は、相手の守りが弱いときだけ取り返す
    if (R.own === -1) sc += (B.t < 70 ? 200 : 120) * o.relay;
    else sc += (I.foe < 250 ? 170 : -120) * o.relay;
    sc -= R.hp * 0.12;
    if (!castleUp(0, l)) sc -= 60;                     // 曲がった先(真ん中)へ行くにも、まず中継所
  }
  if (R && R.own === 1 && !castleUp(0, l)) sc += 80;   // 曲がった道で真ん中の城へ(近道)
  if (took && tl === 1) sc += 40;
  if (l === 1 && castleUp(0, 1)) sc += o.midAtk;   // 真ん中の城を落とすと、真ん中の道が横の城へ曲がって強い
  if (o.push && l === A.pushLane) sc += 150;
  return sc;
}
function cpuThinkSmart(dt, o) {
  const A = B.ai, P = B.pl[1], deck = P.deck;
  A.think -= dt; if (A.think > 0) return;
  A.think = o.think;
  const L = Array.from({ length: B.lanes }, (_, l) => laneInfo(l));
  const lost = fallenN(1);
  // 城の一撃
  cpuStrike((l, hp, n, atCastle) => hp >= o.strikeHp || n >= 3 || atCastle && hp >= 250);
  if (cpuSpell(true)) return;
  const fight = deck.filter(k => !isPassive(UNITS[k].stats[0]));
  const tanks = fight.filter(k => UNITS[k].role === 'tank');
  const dps = fight.filter(k => UNITS[k].role === 'atk');
  const ok = k => canSpawn(1, k);
  const cheapest = ks => ks.filter(ok).sort((a, b) => defOf(1, a).cost - defOf(1, b).cost)[0];
  const strongest = ks => ks.filter(ok).sort((a, b) => defOf(1, b).cost * LV_VAL[lvOf(1, b) - 1] - defOf(1, a).cost * LV_VAL[lvOf(1, a) - 1])[0];
  const support = (I) => {   // うしろにつける: 回復(前が傷ついていれば)・バード(前に2体以上)
    if (!I.myFight) return null;
    const h = fight.filter(k => UNITS[k].role === 'heal' && ok(k) && !B.units.some(u => u.side === 1 && u.k === k && u.lane === A.pushLane && u.hp > 0 && B.units.filter(w => w.side === 1 && w.k === k).length >= 2));
    if (h.length && I.myFight >= 1) return h[0];
    const b = fight.filter(k => UNITS[k].role === 'sup' && ok(k) && !(o.oneSup && B.units.some(u => u.side === 1 && u.k === k && u.hp > 0 && effLane(u) === A.supLane)));   // oneSup: 同じ道にバードなどは1体まで
    if (b.length && I.myFight >= 2) return b[0];
    return null;
  };
  // 1) 守る: 城に近い敵が、その道の味方より強い(城を1つ落とされたら、強めに・早めに守る)。そのつぎに自分の中継所
  const guard = lost ? o.lostGuard : o.guard, reach = lost ? 70 : 55;
  let dl = -1, dv = 0, relayDef = false;
  for (let l = 0; l < B.lanes; l++) { if (!castleUp(1, l)) continue; const I = L[l]; const need = I.foeNear * guard - I.mine; if (I.front < reach && need > dv) { dv = need; dl = l; } }
  if (dl < 0 && !lost) for (let l = 0; l < B.lanes; l++) { if (!castleUp(1, l)) continue; const I = L[l]; const need = I.foeRelay * 0.9 - I.myRelay; if (I.foeRelay > 0 && B.relay[l].hp < RELAY.max * 0.8 && need > dv) { dv = need; dl = l; relayDef = true; } }
  if (dl >= 0) {
    const I = L[dl]; A.supLane = dl;
    let k = null;
    if (!I.myTank && (I.front < 40 || relayDef)) k = strongest(tanks) || null;
    if (!k) k = I.foeN >= 3 ? (fight.filter(x => ok(x) && (UNITS[x].stats[lvOf(1, x) - 1].splash || UNITS[x].stats[lvOf(1, x) - 1].pierce))[0] || strongest(dps)) : strongest(dps);
    if (!k && I.myFight) k = support(I);
    if (!k) k = cheapest(fight);
    if (k) { spawn(1, k, dl); return; }
    if (dv > 150 && !relayDef) return;   // コインをためて守る
  }
  // 2) 最初の作戦(たつや): ナイトがいれば、最初にパラディンまで上げる
  if (o.opening && deck.includes('knight') && lvOf(1, 'knight') < LV_MAX && B.t < 40) {
    if (levelUp(1, 'knight')) return;
    if (P.coin < upCost(1, 'knight') + 10 && !L.some(I => I.foe > 0 && I.front < 60)) return;
  }
  // 3) マーチャント・エンジニア(安全なときだけ。エンジニアは城がけずられているか、自分の中継所がある道へ)
  for (const k of deck) {
    const d = defOf(1, k); if (!isPassive(d) || !ok(k) || B.units.filter(u => u.owner === 1 && u.k === k).length >= (d.coin ? o.mStack || 1 : 1)) continue;
    if (d.repair && B.castle[1].some((h, l) => h > 0 && h < B.castleMax[1][l] * 0.9) || d.coin && o.merchant && B.t < 200 || B.t > 15) {
      let safe = -1, sv = -Infinity;
      for (let l = 0; l < B.lanes; l++) {
        if (!castleUp(1, l)) continue;
        const R = B.relay[l], c = B.castle[1][l];
        const v = L[l].mine - L[l].foe + (d.repair ? (B.castleMax[1][l] - c) * 0.5 + (R && R.own === 1 ? 120 : 0) : 0);
        if (v > sv) { sv = v; safe = l; }
      }
      if (safe >= 0 && L.every(I => I.front > 45)) { spawn(1, k, safe); return; }
    }
  }
  // 4) レベル上げ
  if (B.t >= o.upFrom && P.coin >= o.reserve) {
    const order = deck.slice().sort((a, b) => upPrio(b) - upPrio(a));
    for (const k of order) if (lvOf(1, k) < LV_MAX && P.coin >= upCost(1, k) + o.reserve && upPrio(k) > 0) { if (levelUp(1, k)) return; }
  }
  // 5) 攻める
  const foeEcon = B.units.filter(u => u.side === 0 && u.hp > 0 && isPassive(u.d)).length, foeCoin = B.units.filter(u => u.side === 0 && u.hp > 0 && u.d.coin).length;
  // 相手がマーチャントを重ねているとき(turtle): 戦うキャラを Lv3 まで上げて、コインを守りのためにとっておく(相手が一気に出してきたら、上の「守る」で使う)
  if (o.turtle && foeEcon >= o.turtle) {
    for (const k of fight.slice().sort((a, b) => upPrio(b) - upPrio(a))) if (lvOf(1, k) < LV_MAX && P.coin >= upCost(1, k) + 120) { if (levelUp(1, k)) return; }
    if (P.coin < o.turtleKeep) return;
  }
  let pl = 1, ps = -Infinity;
  for (let l = 0; l < B.lanes; l++) {
    if (!castleUp(1, l)) continue;   // 自分の城が落ちた道には出せない
    const sc = cpuLaneScore(l, L[l], o, A) + B.rng() * (o.push ? 40 : 120);
    if (sc > ps) { ps = sc; pl = l; }
  }
  // ばらばらに攻める(たつや、2026-12-08): 相手がマーチャントなどで稼いでいたら(自分の4体にマーチャントがいなければ、はじめの spreadOpen 秒も)、
  // 3本に順番に、安い戦うキャラを出す(1か所に固まると、雷やタンク1体で止められるため。ためていると、稼ぐ相手のほうが強くなるため)
  const spread = o.spread && (foeCoin >= o.spread || B.t < o.spreadOpen && !deck.includes('merchant'));
  if (spread) {
    const ls = [0, 1, 2].filter(l => castleUp(1, l) && cpuTarget(l) >= 0);
    if (ls.length) { A.rot = ((A.rot || 0) + 1) % ls.length; pl = ls[A.rot]; }
  }
  A.pushLane = pl; A.supLane = pl;
  const I = L[pl];
  // 押す波: 壁がいなければタンク。タンクがいればアタッカー・回復
  let k = null;
  if (spread) { k = (I.myFight >= 2 && support(I)) || cheapest(fight.filter(x => UNITS[x].role !== 'sup' && UNITS[x].role !== 'heal')) || null; if (k) { spawn(1, k, pl); return; } if (P.coin < 120) return; }
  if (!I.myTank && tanks.length) { k = strongest(tanks); if (!k && o.push && tanks.some(t => !(P.cd[t] > 1.5))) return; }   // タンク待ち
  if (!k) k = support(I);
  if (!k) k = strongest(dps);
  if (!k) k = strongest(fight);
  if (k) spawn(1, k, pl);
}
/* レベルを上げる順(大きいほど先) */
function upPrio(k) {
  const lv = lvOf(1, k), u = UNITS[k], evo = u.stats[2].name !== u.stats[0].name;
  if (k === 'merchant') return lv === 1 ? 50 : 20;
  if (k === 'engineer') return 5;
  let p = { tank: 60, atk: 55, heal: 45, sup: 25 }[u.role];
  if (k === 'knight') p += 30;
  if (evo && lv === 2) p += 15;
  if (k === 'sword' || k === 'lancer') p += 5;
  return p - (lv - 1) * 10;
}
/* ふつうの CPU が出す道: 押されている道(城が残っている道)を守る。ほかは、相手が強い道・取れていない中継所の道(+ランダム) */
function cpuLane(defend) {
  let best = 1, bs = -Infinity;
  for (let l = 0; l < B.lanes; l++) {
    if (!castleUp(1, l)) continue;   // 自分の城が落ちた道には出せない
    let threat = 0, mine = 0;
    for (const u of B.units) {
      const el = effLane(u);
      if (u.side === 0) { if (el === l && castleUp(1, l)) threat += u.hp * (1 + (LANE - fromHome(1, effP(u))) / LANE); }
      else if (u.lane === l) mine += u.hp;
    }
    const R = B.relay[l];
    const sc = (defend ? threat * 2 : threat) - mine + (R && R.own !== 1 ? 350 : 0) + (cpuTarget(l) < 0 ? -1e6 : 0) + B.rng() * 400;
    if (sc > bs) { bs = sc; best = l; }
  }
  return best;
}

/* ---------- 画面: ホーム ---------- */
/* 背景の木のテーブル: 画面の中に <i class="tbl"></i> があるときだけ(style.css の body:has(.tbl)) */
const TBL = '<i class="tbl" hidden></i>';
function home() {
  stopLoop(); guardRoom(false);
  app.innerHTML = `${TBL}
  <h1 class="logo"><img src="${imgSrc('logo')}" alt="BANNER RAID"></h1>
  <div class="tag">${T('キャラを出撃させて、相手の城を落とせ！')}</div>
  <canvas id="hsc" class="hscene"></canvas>
  <button id="solo" class="wide wood">${T('ひとりで練習(CPU対戦)')}</button>
  ${window.NO_ONLINE ? `<button class="wide wood" disabled>${T('オンライン対戦は muddys-games.com で遊べます')}</button>` : `<button id="online" class="wide wood">${T('オンライン対戦(8人まで)')}</button>`}
  <details class="card left howto">
    <summary class="lbl">${T('遊び方')}</summary>
    <div>${T('① 12体のキャラから4体と、呪文を1つ選ぶ')}</div>
    <div>${T('⬆ でキャラのレベルを上げられる(Lv3まで)。4体は Lv3 で進化する')}</div>
    <div>${T('② コインは時間でたまる。キャラのボタンを道までドラッグして出撃')}</div>
    <div>${T('③ キャラは相手の城へ進み、ぶつかった敵と戦う')}</div>
    <div>${T('④ ゲージがたまったら「城の一撃」。道を1本選んで、城のまわりの敵を一気に攻撃')}</div>
    <div>${T('呪文はコインで何回でも使える(🌩️ 雷・❄️ 氷は道までドラッグ、🍃 追い風はタップ)')}</div>
    <div>${T('⑤ 道は3本。城は左・真ん中・右の3つ。左右の道のまん中に中継所があり、HPを削りきると自分のものになる(コインが多くたまる・相手は通れない)')}</div>
    <div>${T('中継所を取って、その先の相手の城を落とすと、道が曲がって相手の真ん中の城へ向かう')}</div>
    <div>${T('⑥ 相手の城を2つ先に落としたほうが勝ち(5分たったら、落とした城の数 → 残った城のHPでくらべる)')}</div>
  </details>
  ${langSwitchHtml()}
  <div class="tag small">${T('試作版です。キャラの強さは、遊びながら調整します')}</div>
  ${FOOT()}`;
  langSwitchInit(() => { });
  homeScene();
  $('solo').onclick = () => draft();
  if ($('online')) $('online').onclick = () => netHome();
}
/* ホームの小さな戦場: 盤の上に、上は赤の城と前向きの3体、下は青の城と後ろ向きの3体 */
const HOME_FOE = ['sword', 'knight', 'mage'], HOME_ME = ['archer', 'golem', 'lancer'];
function homeScene() {
  const c = $('hsc'); if (!c) return;
  const keys = ['f-board', 'f-wall-r', 'f-wall-b', 'f-flag-r', 'f-flag-b', ...HOME_FOE, ...HOME_ME.map(k => k + '-b')];
  const ims = keys.map(img);
  const draw = () => {
    if (!document.body.contains(c)) return;
    const dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = Math.round(w * 0.78);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.height = h + 'px';
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false;
    const bd = img('f-board');
    if (ready(bd)) { const sh = iw(bd) * h / w; g.drawImage(bd, 0, (ih(bd) - sh) / 2, iw(bd), sh, 0, 0, w, h); }
    const road = w * 0.3, lx = l => w * (0.15 + l * 0.35), cw = road * 1.08, ch = road * 0.36, fh = ch * 0.8;
    const wall = (col, x, top) => {
      const im = img('f-wall-' + col); if (!ready(im)) return;
      const tw = ch * iw(im) / ih(im);
      for (let i = 0; i * tw < cw - 0.5; i++) { const dw = Math.min(tw, cw - i * tw); g.drawImage(im, 0, 0, iw(im) * dw / tw, ih(im), x - cw / 2 + i * tw, top, dw, ch); }
      const f = img('f-flag-' + col); if (ready(f)) { const fw = fh * iw(f) / ih(f); g.drawImage(f, x - fw / 2, top + ch * 0.06 - fh, fw, fh); }
    };
    const topR = fh + 2, topB = h - ch - 2;
    const unit = (key, x, gy, mine) => {
      const im = img(key); if (!ready(im)) return;
      const u = UNITS[key.replace(/-b$/, '')], uh = w * 0.17 * UNIT_H * (u.stats ? u.stats[0].size || 1 : u.size || 1) * 1.25, uw = uh * iw(im) / ih(im);
      g.fillStyle = mine ? 'rgba(40,130,230,.55)' : 'rgba(220,40,40,.55)';
      g.beginPath(); g.ellipse(x, gy, uw * 0.42, uh * 0.08, 0, 0, 7); g.fill();
      g.drawImage(im, x - uw / 2, gy - uh * 0.96, uw, uh);
    };
    for (let l = 0; l < 3; l++) { wall('r', lx(l), topR); wall('b', lx(l), topB); }
    for (let l = 0; l < 3; l++) unit(HOME_FOE[l], lx(l), h * 0.43, false);
    for (let l = 0; l < 3; l++) unit(HOME_ME[l] + '-b', lx(l), h * 0.75, true);
  };
  ims.forEach(im => { if (!ready(im)) im.addEventListener('load', draw, { once: true }); });
  draw();
}

/* ---------- 戻るボタンの確認(backguard.js) ---------- */
/* 部屋の中なら「ルームから出ますか？」、そうでなければ「ホームに戻りますか？」 */
function guardRoom(inRoom) { BackGuard.set(inRoom ? 'room' : 'home', inRoom ? netLeaveToEntry : null); }
/* 部屋から出て、部屋に入る画面へ */
async function netLeaveToEntry() { await netLeave(); netHome(); }

/* ---------- 画面: キャラ選び ---------- */
/* online を渡すと、オンライン対戦のキャラ選び(CPU の強さ・道の数はなし。「決定」で net.js へ) */
function draft(online) {
  stopLoop(); guardRoom(!!online);
  const ui = $('uinfo'); if (ui) ui.remove();
  const cards = UNIT_KEYS.map(k => {
    const u = UNITS[k], on = picks.includes(k), a = u.stats[0], z = u.stats[2], evo = z.name !== a.name;
    return `<button class="ucard ${on ? 'on' : ''} r-${u.role}" data-k="${k}">
      <img src="${imgSrc(a.img)}" alt="">
      <span class="nm">${T(a.name)}</span>
      <span class="rl">${T(ROLE_NAME[u.role])}・${u.cost}</span>
      <span class="ds">${T(a.desc)}</span>
      <span class="ev">${evo ? `<img src="${imgSrc(z.img)}" alt="">${T('Lv3で{name}に進化', { name: T(z.name) })}` : `Lv3: ${T(z.desc)}`}</span>
    </button>`;
  }).join('');
  const sps = SPELL_KEYS.map(k => { const S = SPELLS[k]; return `<button class="scard ${k === spell ? 'on' : ''}" data-sp="${k}">
      <span class="ic">${S.icon}</span><span class="nm">${T(S.name)}</span><span class="rl">💰${S.cost}</span><span class="ds">${T(S.desc)}</span>
    </button>`; }).join('');
  const lv = ['easy', 'normal', 'hard', 'oni'].map(l => `<button class="sub mini ${l === cpuLevel ? 'on' : ''}" data-lv="${l}">${T({ easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい', oni: 'たつや' }[l])}</button>`).join('');
  app.innerHTML = `
  <h1>${T('キャラを4体選ぶ')}</h1>
  <div class="dim">${T('選んだ4体だけを、試合で出撃できます({n}/4)', { n: picks.length })}</div>
  <div class="ugrid">${cards}</div>
  <h2 class="sph">${T('呪文を1つ選ぶ')}</h2>
  <div class="dim small">${T('コインで何回でも使える')}</div>
  <div class="sgrid">${sps}</div>
  ${online ? `<div class="dim small">${online.note || ''}</div>` : `<div class="seg"><span class="dim small lb">${T('CPUの強さ')}</span>${lv}</div>`}
  <button id="go" class="wide" ${picks.length === 4 ? '' : 'disabled'}>${online ? T('これで決定') : T('出陣！')}</button>
  <button id="back" class="sub">${online ? T('部屋を出る') : T('もどる')}</button>`;
  // タップで性能カード(uinfo)。決定で選ぶ・はずすで外す(v=50)
  app.querySelectorAll('.ucard').forEach(b => b.onclick = () => uinfo(b.dataset.k, 0, online));
  app.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { spell = b.dataset.sp; LS.set('br-spell', spell); const y = window.scrollY; draft(online); window.scrollTo(0, y); });
  app.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { cpuLevel = b.dataset.lv; LS.set('br-cpu', cpuLevel); const y = window.scrollY; draft(); window.scrollTo(0, y); });
  $('go').onclick = () => { LS.set('br-picks', picks.join(',')); LS.set('br-spell', spell); if (online) online.done(picks.slice(), spell); else play(); };
  $('back').onclick = () => (online ? netLeave() : home());
}

/* ---------- キャラ選び: 性能カード(v=50) ----------
   キャラを1回タップすると出る。1枚に1つのレベル(◀ ▶ で Lv1〜Lv3)。そのレベルの絵・名前・説明・数字とバー。
   下に「決定」(選んであれば「はずす」)と「キャンセル」。4体選んであるときは決定を押せない */
const UI_ROWS = [   // [表示名, 値を出す関数, 文字にする関数, バーの形(sqrt = HP のように差が大きいもの)]
  ['HP', a => a.hp, (a, v) => v + (a.squad ? ' ×' + T('{n}人', { n: a.squad }) : '')],
  ['攻撃', a => a.dmg, (a, v) => v],
  ['回復', a => a.heal, (a, v) => v + (a.healAll ? ' ' + T('(みんな)') : '')],
  ['攻撃の速さ', a => (a.dmg || a.heal ? 1 / a.rate : 0), a => T('{s}秒に1回', { s: a.rate })],
  ['射程', a => a.range, (a, v) => v],
  ['足の速さ', a => a.spd, (a, v) => v],
  ['コイン', a => a.coin, (a, v) => '+' + v + T('/秒')],
  ['修理', a => a.repair, (a, v) => '+' + v + T('/秒')],
];
const UI_MAX = UI_ROWS.map(([, f]) => Math.max(...UNIT_KEYS.flatMap(k => UNITS[k].stats.map(a => f(a) || 0))));
function uinfo(k, lv, online) {
  const u = UNITS[k], a = u.stats[lv], pr = lv ? u.stats[lv - 1] : null, on = picks.includes(k), full = !on && picks.length >= 4;
  const bar = (v, i) => { const r = i === 0 ? Math.sqrt(v / UI_MAX[i]) : v / UI_MAX[i], n = Math.max(1, Math.min(5, Math.round(r * 5))); return '<b>' + '■'.repeat(n) + '</b>' + '□'.repeat(5 - n); };
  const rows = UI_ROWS.map(([nm, f, txt], i) => {
    const v = f(a); if (!v) return '';
    const up = pr && f(pr) !== v;
    return `<tr class="${up ? 'rise' : ''}"><th>${T(nm)}</th><td class="v">${txt(a, +(+v).toFixed(2))}${up ? ' ▲' : ''}</td><td class="br">${bar(v, i)}</td></tr>`;
  }).join('');
  const dots = [0, 1, 2].map(i => `<i class="${i === lv ? 'on' : ''}"></i>`).join('');
  let box = $('uinfo'); if (!box) { box = document.createElement('div'); box.id = 'uinfo'; box.className = 'uinfo'; document.body.appendChild(box); }
  box.innerHTML = `<div class="uic r-${u.role}">
    <div class="uhd"><span class="nm">${T(a.name)}</span><span class="rl">${T(ROLE_NAME[u.role])}</span></div>
    <div class="ulv"><button class="sub mini" data-d="-1" ${lv ? '' : 'disabled'}>◀</button><span><b>Lv${lv + 1}</b><span class="dots">${dots}</span></span><button class="sub mini" data-d="1" ${lv < 2 ? '' : 'disabled'}>▶</button></div>
    <div class="uim"><img src="${imgSrc(a.img)}" alt=""></div>
    <div class="uds">${lv ? '⬆ ' : ''}${T(a.desc)}</div>
    <table class="ust">${rows}</table>
    <div class="ucs">💰${u.cost}・${T('待ち時間')} ${u.cd}${T('秒')}${lv ? '・' + T('Lv{n}にする', { n: lv + 1 }) + ' 💰' + u.up[lv - 1] : ''}</div>
    ${full ? `<div class="ufull">${T('4体まで。先に1体はずしてね')}</div>` : ''}
    <div class="ubt"><button id="uiOk" class="${on ? 'sub' : ''}" ${full ? 'disabled' : ''}>${on ? T('はずす') : T('決定')}</button><button id="uiNo" class="sub">${T('キャンセル')}</button></div>
  </div>`;
  const close = () => box.remove();
  box.onclick = ev => { if (ev.target === box) close(); };
  box.querySelectorAll('[data-d]').forEach(b => b.onclick = () => uinfo(k, lv + +b.dataset.d, online));
  $('uiNo').onclick = close;
  $('uiOk').onclick = () => {
    if (on) picks = picks.filter(x => x !== k); else if (picks.length < 4) picks.push(k); else return;
    close(); const y = window.scrollY; draft(online); window.scrollTo(0, y);
  };
}

/* ---------- 画面: 対戦 ---------- */
let cv, cx, W = 360, H = 480, raf = 0, lastT = 0, acc = 0, intro = 0;
let ME = 0, MS = 0;   // ME = 自分のプレイヤー番号(B.pl の何番目。観戦は -1)、MS = 自分の陣営(画面は MS の城が下になる)
const foeName = () => sideName(1 - MS);
/* 自分の操作: ひとりで練習ならすぐ、オンラインなら少しあとのコマで2人同時に(net.js) */
function act(a, k, lane) {
  if (B.online) return netSend(a, k, lane);
  if (a === 's') return spawn(0, k, lane);
  if (a === 'u') return levelUp(0, k);
  if (a === 'x') return strike(0, lane);
  if (a === 'm') return cast(0, lane);
}
/* opt を渡すとオンライン対戦(newBattle の opt と同じ。opt.side が自分の陣営) */
function play(opt) {
  newBattle(opt ? opt.seed : (Date.now() & 0x7fffffff) | 1, opt && { online: opt });
  VIZ.m.clear(); VIZ.falls = [];
  ME = opt ? opt.me : 0; MS = opt ? opt.view : 0;
  // 戻るボタン: ゲームをやめる(オンラインは部屋から出る。✕ と同じ)
  BackGuard.set('game', opt ? netLeaveToEntry : () => { B.over = 'quit'; home(); });
  const spec = ME < 0, deck = spec ? [] : B.pl[ME].deck;   // 観戦のときは、出撃ボタンなし
  app.innerHTML = `
  <div class="hud">
    <div class="hp foe"><span>${T('相手の城')}</span><i><b id="hc"></b></i><em id="hcn"></em></div>
    <div class="dim" id="ht">5:00</div>
  </div>
  <div class="board"><canvas id="cv"></canvas><div id="toasts"></div><div id="intro" class="intro"></div><div id="over" class="over" hidden></div></div>
  <div class="hud">
    <div class="hp me"><span>${T('自分の城')}</span><i><b id="hb"></b></i><em id="hbn"></em></div>
    <div class="coin">💰 <b id="hm">0</b></div>
  </div>
  ${spec ? `<div class="spec">${T('観戦中')}${opt && opt.specNote ? ' ・ ' + esc(opt.specNote) : ''}</div>` : ''}
  <div class="pal" ${spec ? 'hidden' : ''}>${deck.map(k => `<div class="slot"><button class="pb r-${UNITS[k].role}" data-k="${k}"><img src="${imgSrc(UNITS[k].stats[0].img)}" alt=""><span><b class="lvb">Lv1</b> ${UNITS[k].cost}</span><i class="cdv"></i></button><button class="up" data-up="${k}">⬆<small></small></button></div>`).join('')}${spec || !B.pl[ME].spell ? '' : `<div class="slot"><button class="pb sp" id="spb"><b class="sic">${SPELLS[B.pl[ME].spell].icon}</b><span>${SPELLS[B.pl[ME].spell].cost}</span><i class="wnd"></i></button></div>`}</div>
  <div class="row">
    <div class="strikes" ${spec ? 'hidden' : ''}>${Array.from({ length: B.lanes }, (_, l) => `<button class="strike" data-sl="${l}"><i></i><span>${T('城の一撃') + ' ' + LANE_MARK[B.lanes][l]}</span></button>`).join('')}</div>
    ${B.online ? '' : `<button id="spd" class="sub mini">▶︎×1</button>
    <button id="pause" class="sub mini">⏸</button>`}
    <button id="quit" class="sub mini">✕</button>
  </div>`;
  cv = $('cv'); cx = cv.getContext('2d');
  resize();
  // 出撃: ボタンを押さえたまま道までドラッグして離す(道が1本のときは、タップでも出せる)
  app.querySelectorAll('.pb[data-k]').forEach(b => {
    b.onpointerdown = ev => {
      const k = b.dataset.k;
      if (B.over || drag) return;
      if (B.pl[ME].coin < UNITS[k].cost) { toast(T('コインが足りない')); return; }
      if (B.pl[ME].cd[k] > 0) { toast(T('まだ出せない')); return; }
      ev.preventDefault();
      try { b.setPointerCapture(ev.pointerId); } catch (e) { }
      const g = document.createElement('img');
      g.src = imgSrc(UNITS[k].stats[lvOf(ME, k) - 1].img); g.className = 'ghost'; document.body.appendChild(g);
      drag = { k, id: ev.pointerId, g, lane: -1, x0: ev.clientX, y0: ev.clientY, moved: false };
      dragMove(ev);
    };
    b.onpointermove = ev => { if (drag && ev.pointerId === drag.id) dragMove(ev); };
    b.onpointerup = ev => { if (drag && ev.pointerId === drag.id) dragEnd(ev, true); };
    b.onpointercancel = ev => { if (drag && ev.pointerId === drag.id) dragEnd(ev, false); };
    b.oncontextmenu = ev => ev.preventDefault();
  });
  // 呪文: 雷・氷はキャラと同じく道までドラッグ(道が1本ならタップでも)。追い風はタップ
  if ($('spb')) {
    const b = $('spb'), S = SPELLS[B.pl[ME].spell];
    b.onpointerdown = ev => {
      if (B.over || drag) return;
      if (B.pl[ME].coin < S.cost) { toast(T('コインが足りない')); return; }
      if (!S.lane) { act('m', null, 0); return; }
      ev.preventDefault();
      try { b.setPointerCapture(ev.pointerId); } catch (e) { }
      const g = document.createElement('div');
      g.textContent = S.icon; g.className = 'ghost gsp'; document.body.appendChild(g);
      drag = { spell: true, k: null, id: ev.pointerId, g, lane: -1, x0: ev.clientX, y0: ev.clientY, moved: false };
      dragMove(ev);
    };
    b.onpointermove = ev => { if (drag && ev.pointerId === drag.id) dragMove(ev); };
    b.onpointerup = ev => { if (drag && ev.pointerId === drag.id) dragEnd(ev, true); };
    b.onpointercancel = ev => { if (drag && ev.pointerId === drag.id) dragEnd(ev, false); };
    b.oncontextmenu = ev => ev.preventDefault();
  }
  app.querySelectorAll('.up').forEach(b => b.onclick = () => {
    const k = b.dataset.up, before = UNITS[k].stats[lvOf(ME, k) - 1];
    if (lvOf(ME, k) >= LV_MAX) return;
    if (B.pl[ME].coin < upCost(ME, k)) { toast(T('コインが足りない')); return; }
    if (act('u', k, 0) === false) return;
    const after = UNITS[k].stats[lvOf(ME, k) - 1 + (B.online ? 1 : 0)];
    toast(after.name !== before.name ? T('{a} が {b} に進化！', { a: T(before.name), b: T(after.name) }) : T('{name} が Lv{n} に！', { name: T(after.name), n: lvOf(ME, k) + (B.online ? 1 : 0) }) + ' ' + T(after.desc));
  });
  app.querySelectorAll('[data-sl]').forEach(b => b.onclick = () => { if (!castleUp(MS, VL(+b.dataset.sl))) { toast(T('落とされた城の道には撃てない')); return; } if (B.gauge[MS] < STRIKE.charge) { toast(T('ゲージがたまっていない')); return; } act('x', null, VL(+b.dataset.sl)); });
  if (!B.online) {
    $('spd').onclick = () => { B.speed = B.speed === 1 ? 2 : 1; $('spd').textContent = '▶︎×' + B.speed; };
    $('pause').onclick = () => { B.paused = !B.paused; $('pause').textContent = B.paused ? '▶︎' : '⏸'; };
  }
  $('quit').onclick = () => {
    if (B.online && ME < 0) return netStopWatch();   // 観戦をやめて、試合の一覧へ
    if (B.online) { if ($('quit').classList.contains('sure')) netLeave(); else { $('quit').classList.add('sure'); $('quit').textContent = T('本当に出る？'); } } else B.over = 'quit';
  };
  // 最初に、おたがいの4体を見せる(タップか3秒で始まる)
  intro = 3;
  $('intro').innerHTML = `<div class="tname foe">${esc(foeName())}</div><div class="team foe">${teamImgs(1 - MS)}</div><div class="vs">VS</div><div class="team">${teamImgs(MS)}</div><div class="tname">${esc(sideName(MS))}</div><div class="small">${T('タップでスタート')}</div>`;
  $('intro').onclick = () => { intro = 0; };
  lastT = performance.now(); acc = 0;
  raf = requestAnimationFrame(loop);
}
let drag = null;
function dragMove(ev) {
  const d = drag, r = cv.getBoundingClientRect();
  d.g.style.left = ev.clientX + 'px'; d.g.style.top = ev.clientY + 'px';
  if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) > 12) d.moved = true;
  const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
  d.lane = inside ? Math.max(0, Math.min(B.lanes - 1, Math.floor((ev.clientX - r.left) / r.width * B.lanes))) : -1;
}
function dragEnd(ev, drop) {
  const d = drag; drag = null;
  d.g.remove();
  if (!drop) return;
  const go = l => (d.spell ? trySpell(l) : trySpawn(d.k, l));
  if (d.lane >= 0) go(d.lane);
  else if (!d.moved) { if (B.lanes === 1) go(0); else toast(d.spell ? T('道までドラッグして使う') : T('道までドラッグして出撃')); }
}
function trySpell(lane) {
  if (canCast(ME)) act('m', null, VL(lane));
  else toast(T('コインが足りない'));
}
function trySpawn(k, lane) {
  lane = VL(lane);   // 画面の道 → 本当の道(相手側から見ているときは左右が逆)
  if (!castleUp(B.pl[ME].side, lane)) { toast(T('城がない道には出せない')); return; }
  if (canSpawn(ME, k)) { act('s', k, lane); return; }
  if (B.pl[ME].coin < UNITS[k].cost) toast(T('コインが足りない'));
  else if (B.pl[ME].cd[k] > 0) toast(T('まだ出せない'));
}
let toasts = [];
function toast(msg) { toasts.push({ msg, t: 1.8 }); }

function resize() {
  W = Math.min(app.clientWidth || 360, 460);
  H = Math.max(300, Math.min(W * 1.45, window.innerHeight - 250));
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', () => { if (B && cv && document.body.contains(cv)) resize(); });

function stopLoop() { if (raf) cancelAnimationFrame(raf); raf = 0; if (drag) { drag.g.remove(); drag = null; } }
function loop(now) {
  const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
  if (intro > 0) { intro -= dt; if (intro <= 0 && $('intro')) $('intro').hidden = true; }
  else if ($('intro') && !$('intro').hidden) $('intro').hidden = true;
  if (B.online) { if (!B.over && intro <= 0) netStep(dt); }
  else if (!B.paused && !B.over && intro <= 0) { acc += dt * B.speed; while (acc >= TICK) { sim(); acc -= TICK; if (B.over) break; } }
  for (const f of B.fx) if (f.relayGet !== undefined && !f.told) { f.told = true; toast(f.relayGet === MS ? T('中継所を取った！ コインが多くたまる') : T('中継所を取られた…')); }
  for (const f of B.fx) if (f.fall !== undefined && !f.told) { f.told = true; toast(f.fall === MS ? T('城を1つ落とされた…') : T('相手の城を1つ落とした！')); }
  for (const f of B.fx) if (f.spell && !f.told) { f.told = true; const nm = T(SPELLS[f.spell].name); toast(f.side === MS ? T('{name}！', { name: nm }) : T('相手の{name}！', { name: nm })); }
  for (const t of toasts) t.t -= dt;
  toasts = toasts.filter(t => t.t > 0);
  draw(); hud();
  if (B.over) { raf = 0; if (B.over === 'quit') home(); else showOver(); return; }
  if (B.online) netHud();
  raf = requestAnimationFrame(loop);
}

function hud() {
  // 上と下のバー: 城3つの HP の合計。数字は、残っている城の数
  const pc = sd => Math.max(0, castleSum(sd) / B.castleMax[sd].reduce((a, v) => a + v, 0) * 100) + '%';
  $('hb').style.width = pc(MS); $('hc').style.width = pc(1 - MS);
  $('hbn').textContent = '🏰' + (3 - fallenN(MS)); $('hcn').textContent = '🏰' + (3 - fallenN(1 - MS));
  $('hm').textContent = ME < 0 ? '-' : Math.floor(B.pl[ME].coin);
  const left = Math.max(0, Math.ceil(TIME_LIMIT - B.t));
  $('ht').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
  if (ME >= 0) app.querySelectorAll('.pb[data-k]').forEach(b => {
    const k = b.dataset.k, cd = B.pl[ME].cd[k] || 0;
    b.classList.toggle('poor', B.pl[ME].coin < UNITS[k].cost);
    b.classList.toggle('on', !!drag && drag.k === k);
    b.querySelector('.cdv').style.height = (cd > 0 ? cd / UNITS[k].cd * 100 : 0) + '%';
    // レベルが変わったら、絵と Lv を書きかえる
    const lv = lvOf(ME, k);
    if (b.dataset.lv !== String(lv)) {
      b.dataset.lv = lv;
      b.querySelector('img').src = imgSrc(UNITS[k].stats[lv - 1].img);
      b.querySelector('.lvb').textContent = 'Lv' + lv;
    }
  });
  if (ME >= 0) app.querySelectorAll('.up').forEach(b => {
    const k = b.dataset.up, max = lvOf(ME, k) >= LV_MAX;
    b.disabled = max || B.pl[ME].coin < upCost(ME, k) || (B.online && !!NET.pend['u' + k]);
    b.classList.toggle('max', max);
    b.querySelector('small').textContent = max ? 'MAX' : upCost(ME, k);
  });
  if ($('spb') && ME >= 0) {
    const b = $('spb'), S = SPELLS[B.pl[ME].spell];
    b.classList.toggle('poor', B.pl[ME].coin < S.cost);
    b.classList.toggle('on', !!drag && !!drag.spell);
    b.querySelector('.wnd').style.width = (S.time && B.pl[ME].spell === 'wind' ? B.wind[MS] / S.time * 100 : 0) + '%';   // 追い風の残り
  }
  const g = B.gauge[MS] / STRIKE.charge;
  app.querySelectorAll('[data-sl]').forEach(b => { const up = castleUp(MS, VL(+b.dataset.sl)); b.disabled = !up; b.querySelector('i').style.width = (up ? g * 100 : 0) + '%'; b.classList.toggle('ready', up && g >= 1); });
  $('toasts').innerHTML = toasts.slice(-2).map(t => `<div class="toast">${esc(t.msg)}</div>`).join('');
}

/* ---------- 戦場をかく ---------- */
/* 城の正面の位置: 城(高さ CH)・旗(CH の 0.8)・HP のバーが画面に入るように、すきまから決める(画面が低くても切れない) */
const TOP = () => CH() * 1.8 + BAR_H() + 3, BOT = () => H - CH() - BAR_H() - 4;
const VP = p => (MS ? LANE - p : p);                 // 相手側から見ているときは上下が逆
const VL = l => (MS && B ? B.lanes - 1 - l : l);     // 左右も逆(180度まわして見る)
const Y = p => BOT() - (VP(p) / LANE) * (BOT() - TOP());
/* 盤(f-board.png)の道に合わせる: 道1本 = 幅の 0.3(ふち込み)、道のあいだの緑 0.05、左右のはしの緑なし */
const ROAD = () => W * 0.3;
const laneX = l => W * (0.15 + l * 0.35);
const X = (x, l) => laneX(VL(l || 0)) + (MS ? -x : x) * ROAD() * 0.33;
const SPR = () => W * 0.17;
const uY = u => Y(u.dg !== null ? dgPos(u).p : u.p);   // キャラの画面のたて(曲がった道にいるときも)
function draw() {
  ground();
  // 曲がった道(中継所を持っていて、その道の相手の城を落としたとき)
  for (const s of [0, 1]) for (const l of RELAY.lanes) {
    if (B.relay[l].own === s && !castleUp(1 - s, l)) bendRoad(l, RELAY.at, 1, joinP(s));            // 左右の道 → 真ん中の城
    if (!castleUp(1 - s, 1) && castleUp(1 - s, l)) bendRoad(1, joinP(s), l, sideJoinP(s));         // 真ん中の道 → 横の城
  }
  // 出撃するとき、道を光らせる
  for (let l = 0; l < B.lanes; l++) {
    const rx = laneX(l) - ROAD() / 2;
    if (drag && !drag.spell && !castleUp(MS, VL(l))) continue;   // 城が落ちた道は光らせない(出せないため)
    const hot = drag && drag.lane === l;
    if (hot) { cx.fillStyle = 'rgba(255,240,200,.35)'; cx.fillRect(rx, 0, ROAD(), H); }
    if (drag) { cx.strokeStyle = hot ? '#fff' : 'rgba(120,80,40,.5)'; cx.setLineDash(hot ? [] : [6, 6]); cx.lineWidth = hot ? 3 : 2; cx.strokeRect(rx + 2, 2, ROAD() - 4, H - 4); cx.setLineDash([]); }
  }
  // 城の一撃が届く範囲(ゲージがたまっているとき。城が残っている道だけ)
  if (B.gauge[MS] >= STRIKE.charge) { cx.fillStyle = 'rgba(255,215,0,.16)'; for (let l = 0; l < B.lanes; l++) { if (!castleUp(MS, l)) continue; const ry = Y(MS ? LANE - STRIKE.reach : STRIKE.reach); cx.fillRect(laneX(VL(l)) - ROAD() / 2, ry, ROAD(), H - ry); } }
  // 城と中継所(HP のバーは、キャラのあとにかく)
  const bars = [];
  for (let l = 0; l < B.lanes; l++) { castleDraw(1 - MS, l, bars); castleDraw(MS, l, bars); }
  for (const l of RELAY.lanes) relayDraw(l, bars);
  // キャラ(奥=上から順に)
  const us = B.units.slice().sort((a, b) => uY(a) - uY(b) || a.id - b.id);
  const now = performance.now() / 1000, vdt = Math.min(0.1, now - (VIZ.t || now)); VIZ.t = now;
  spellFx(vdt, 0);   // 呪文の見た目(キャラの下: 氷の結晶)
  // 斬りあとは、キャラより先にかく(キャラのうしろに見える)
  if (SLASH_UNDER) for (const f of B.fx) if (f.line && fxKind(f) === 'slash') fxLine(f);
  const alive = new Set();
  for (const u of us) {
    if (u.wall) { fence(u); continue; }
    alive.add(u.id);
    unitDraw(u, vdt);
  }
  // 倒れたキャラ: おもちゃがパタンと倒れるように
  for (const [id, v] of VIZ.m) if (!alive.has(id)) { VIZ.m.delete(id); if (v.im) VIZ.falls.push({ ...v, ft: 0 }); }
  VIZ.falls = VIZ.falls.filter(f => (f.ft += vdt) < 0.55);
  for (const f of VIZ.falls) {
    const k = Math.min(1, f.ft / 0.3);
    cx.save(); cx.globalAlpha = 1 - Math.max(0, (f.ft - 0.3) / 0.25);
    cx.translate(f.x, f.y + f.h * 0.5); cx.rotate(f.fdir * k * k * Math.PI / 2);
    if (f.im) cx.drawImage(f.im, -f.w / 2, -f.h, f.w, f.h);
    cx.restore();
  }
  // 攻撃などの演出
  for (const f of B.fx) {
    cx.globalAlpha = Math.min(1, f.t * 4);
    if (f.line && !(SLASH_UNDER && fxKind(f) === 'slash')) fxLine(f);
    if (f.ring) { cx.strokeStyle = f.ring; cx.lineWidth = 2; cx.beginPath(); const r = (f.r ? f.r / LANE * (BOT() - TOP()) : W * 0.06); cx.ellipse(X(f.x, f.l), Y(f.p), Math.min(r, ROAD() * 0.5), r, 0, 0, 7); cx.stroke(); }
    if (f.txt) { cx.fillStyle = '#ffe066'; cx.font = `bold ${Math.round(SPR() * 0.22)}px sans-serif`; cx.textAlign = 'center'; cx.fillText(f.txt, X(f.x, f.l), Y(f.p) - SPR() * 0.35 - (0.5 - f.t) * 20); }
    if (f.boom) { cx.fillStyle = '#fff3'; cx.beginPath(); cx.arc(X(f.x, f.l), Y(f.p), SPR() * 0.25 * (1.4 - f.t), 0, 7); cx.fill(); }
    if (f.relayGet !== undefined) {   // 中継所を取った: 光の輪
      cx.strokeStyle = f.relayGet === MS ? '#3fa9f5' : '#e74c3c'; cx.lineWidth = 4;
      cx.beginPath(); cx.arc(laneX(VL(f.l)), Y(RELAY.at), ROAD() * (0.9 - f.t * 0.6), 0, 7); cx.stroke();
    }
    if (f.fall !== undefined) {   // 城が落ちた: ほこり
      const fy = f.fall === MS ? BOT() + CH() * 0.5 : TOP() - CH() * 0.5;
      cx.fillStyle = 'rgba(200,200,200,.6)';
      for (let i = 0; i < 5; i++) { cx.beginPath(); cx.arc(laneX(VL(f.l)) + (i - 2) * ROAD() * 0.2, fy - (1.2 - f.t) * 10 * (i % 2 + 1), ROAD() * 0.12 * (1.4 - f.t), 0, 7); cx.fill(); }
    }
    if (f.strike !== undefined) {
      const s = f.strike, y0 = Y(homeP(s)), y1 = Y(s === 0 ? STRIKE.reach : LANE - STRIKE.reach);
      cx.fillStyle = 'rgba(255,200,40,.5)'; cx.fillRect(laneX(VL(f.l)) - ROAD() / 2, Math.min(y0, y1), ROAD(), Math.abs(y1 - y0));
    }
    cx.globalAlpha = 1;
  }
  spellFx(0, 1);   // 呪文の見た目(キャラの上: 稲妻・葉っぱ・白い光)
  for (const b of bars) bigBar(...b);
}
/* ---------- キャラの絵と動き(見た目だけ。戦場の計算には使わない) ----------
   - 自分のキャラは後ろ向き(img + '-b')、相手のキャラは前向き。後ろ向きの絵が読めるまでは前向き
   - 歩く: ぴょこぴょこ上下 + 少し左右にかたむく(おもちゃの歩き方) / 攻撃: 前に踏みこんで戻る(u.act)
   - やられた: 白く光って、少しうしろへ(u.hitT) / 倒れた: パタンと倒れて消える(VIZ.falls) */
const VIZ = { m: new Map(), falls: [], t: 0, white: new Map(), ice: new Map(), yel: new Map(), shock: new Map(), spells: [], leaves: [], seenFx: new WeakSet() };
let UNIT_H = 0.78;   // 人型キャラの背の高さ(道の幅に対する割合)
function backImg(key) { const im = img(key + '-b'); return im.complete && im.naturalWidth ? im : null; }
/* 白いシルエット(光るとき用) */
function whiteOf(im) {
  let c = VIZ.white.get(im);
  if (!c) {
    c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    VIZ.white.set(im, c);
  }
  return c;
}
/* 色をつけたシルエット(氷: 青白い / 雷: 黄色)。もとの絵の明るさを少し残す */
function tintOf(im, map, rgb, keep) {
  let c = map.get(im);
  if (!c) {
    c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0);
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(${rgb},${1 - keep})`; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, 0, c.width * 0.45, c.height * 0.4);   // 氷のつやの光(左上)
    map.set(im, c);
  }
  return c;
}
const iceOf = im => tintOf(im, VIZ.ice, '175,225,255', 0.3);
const shockOf = im => tintOf(im, VIZ.yel, '255,245,140', 0.15);
/* ---------- 呪文の見た目(v=42。見た目だけ。戦場の計算には使わない) ----------
   - 雷: 空から太い稲妻が何本か落ちる → 当たった敵がビリッと光る → 画面が一瞬白く
   - 氷: 道に氷の結晶が広がって消える。固まった敵は、キャラの形のまま青白い氷(unitDraw)
   - 追い風: 葉っぱが、味方の進む向きに流れていく(効いているあいだ) */
const SPELL_VIZ = { boltN: 4, boltGap: 0.07, boltLife: 0.18, flashAt: 0.3, flash: 0.5, iceGrow: 0.35, iceLife: 1.1, leafBurst: 30, leafRate: 4 };
function spellFx(vdt, layer) {
  const V = SPELL_VIZ;
  if (layer === 0) {
    // 新しく使われた呪文を見つける(B.fx は計算のもの。さわらずに、見たかどうかだけ覚える)
    for (const f of B.fx) {
      if (!f.spell || VIZ.seenFx.has(f)) continue;
      VIZ.seenFx.add(f);
      const o = 1 - f.side, hits = B.units.filter(u => u.side === o && u.lane === f.l && u.dg === null && !u.wall);
      VIZ.spells.push({ k: f.spell, side: f.side, l: f.l, t: 0, hits: hits.map(u => u.id), ps: hits.map(u => [X(u.x, u.lane), uY(u)]), seed: Math.random() * 1000 });
      if (f.spell === 'wind') for (let i = 0; i < V.leafBurst; i++) leafAdd(f.side);
    }
    for (const z of VIZ.spells) z.t += vdt;
    VIZ.spells = VIZ.spells.filter(z => z.t < 1.4);
    // 追い風: 効いているあいだ、葉っぱをたす
    if (B.wind) for (const u of B.units) {   // 味方のキャラ1体ごとに、うしろから葉っぱ
      if (!(B.wind[u.side] > 0) || u.wall || u.hp <= 0) continue;
      const v = VIZ.m.get(u.id);
      if (v && v.h && Math.random() < V.leafRate * vdt) leafAt(u.side, v.x, v.y, v.w, v.h);
    }
    for (const lf of VIZ.leaves) { lf.t += vdt; lf.x += lf.vx * vdt; lf.y += lf.vy * vdt; lf.a += lf.va * vdt; }
    VIZ.leaves = VIZ.leaves.filter(lf => lf.t < lf.life);
    // 氷の結晶(道に広がる)
    for (const z of VIZ.spells) if (z.k === 'ice') iceFloor(z);
    return;
  }
  for (const z of VIZ.spells) if (z.k === 'bolt') boltDraw(z);
  leavesDraw();
  // 雷の最後に画面が一瞬白く
  for (const z of VIZ.spells) if (z.k === 'bolt' && z.t > V.flashAt) {
    const k = (z.t - V.flashAt) / V.flash; if (k < 1) { cx.fillStyle = `rgba(255,255,240,${0.55 * (1 - k) * (1 - k)})`; cx.fillRect(0, 0, W, H); }
  }
}
/* 稲妻: 空(画面の上)から、当たった敵(いなければ道にちらばる)へ */
function boltDraw(z) {
  const V = SPELL_VIZ, lx = laneX(VL(z.l)), n = V.boltN;
  for (let i = 0; i < n; i++) {
    const t0 = i * V.boltGap, k = (z.t - t0) / V.boltLife;
    const tp = z.ps.length ? z.ps[i % z.ps.length] : null, target = tp ? [tp[0] + (i >= z.ps.length ? (i % 2 ? 1 : -1) * ROAD() * 0.2 : 0), tp[1]] : [lx + (i % 2 ? 1 : -1) * ROAD() * 0.15, TOP() + (BOT() - TOP()) * (0.2 + 0.2 * i)];
    const id = z.hits[i % Math.max(1, z.hits.length)];
    if (k >= 0 && !z['hit' + i]) { z['hit' + i] = 1; if (id !== undefined) VIZ.shock.set(id, 0.45); }
    if (k < 0 || k > 1) continue;
    const a = k < 0.15 ? 1 : 1 - (k - 0.15) / 0.85;
    // ジグザグの道すじ(毎フレームちょっと変える = ちらつく)
    const pts = [], x0 = target[0] + ((z.seed + i * 37) % 30 - 15), steps = 9;
    for (let j = 0; j <= steps; j++) {
      const q = j / steps, jit = j === 0 || j === steps ? 0 : (Math.random() - 0.5) * ROAD() * 0.35;
      pts.push([x0 + (target[0] - x0) * q + jit, target[1] * q]);
    }
    cx.save(); cx.lineJoin = 'round'; cx.lineCap = 'round';
    for (const [lw, col] of [[SPR() * 0.55, `rgba(255,220,60,${0.3 * a})`], [SPR() * 0.26, `rgba(255,240,140,${0.85 * a})`], [SPR() * 0.11, `rgba(255,255,255,${a})`]]) {
      cx.strokeStyle = col; cx.lineWidth = lw; cx.beginPath(); pts.forEach(([px, py], j) => j ? cx.lineTo(px, py) : cx.moveTo(px, py)); cx.stroke();
    }
    // 落ちた所の光
    const g = cx.createRadialGradient(target[0], target[1], 0, target[0], target[1], SPR() * 0.9);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.4, `rgba(255,240,120,${0.6 * a})`); g.addColorStop(1, 'rgba(255,240,120,0)');
    cx.fillStyle = g; cx.beginPath(); cx.arc(target[0], target[1], SPR() * 0.9, 0, 7); cx.fill();
    cx.restore();
  }
}
/* 氷の結晶: 道の上を、敵のいる所(いなければ真ん中)から上下に広がる → 消える */
function iceFloor(z) {
  const V = SPELL_VIZ, lx = laneX(VL(z.l)), rw = ROAD() * 0.9;
  const grow = Math.min(1, z.t / V.iceGrow), fade = z.t < V.iceLife * 0.6 ? 1 : Math.max(0, 1 - (z.t - V.iceLife * 0.6) / (V.iceLife * 0.4));
  if (fade <= 0) return;
  const cy = z.ps.length ? z.ps.reduce((a, p) => a + p[1], 0) / z.ps.length : (TOP() + BOT()) / 2;
  const span = (BOT() - TOP()) * 0.6 * (1 - (1 - grow) * (1 - grow));
  const y0 = Math.max(TOP(), cy - span), y1 = Math.min(BOT(), cy + span);
  cx.save();
  const g = cx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, 'rgba(200,240,255,0)'); g.addColorStop(0.15, `rgba(200,240,255,${0.5 * fade})`); g.addColorStop(0.85, `rgba(200,240,255,${0.5 * fade})`); g.addColorStop(1, 'rgba(200,240,255,0)');
  cx.fillStyle = g; cx.fillRect(lx - rw / 2, y0, rw, y1 - y0);
  // 雪の結晶(6本の枝)
  let r = z.seed;
  const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  for (let i = 0; i < 16; i++) {
    const py = cy + (rnd() * 2 - 1) * (BOT() - TOP()) * 0.6, px = lx + (rnd() - 0.5) * rw * 0.85;
    if (py < y0 || py > y1) { rnd(); continue; }
    const sz = SPR() * (0.08 + rnd() * 0.1) * Math.min(1, grow * 1.5);
    cx.strokeStyle = `rgba(255,255,255,${0.95 * fade})`; cx.lineWidth = Math.max(1.5, sz * 0.18); cx.lineCap = 'round';
    for (let b = 0; b < 6; b++) {
      const an = b * Math.PI / 3 + z.t * 0.6, ex = px + Math.cos(an) * sz, ey = py + Math.sin(an) * sz;
      cx.beginPath(); cx.moveTo(px, py); cx.lineTo(ex, ey);
      const mx = px + Math.cos(an) * sz * 0.6, my = py + Math.sin(an) * sz * 0.6;
      cx.moveTo(mx, my); cx.lineTo(mx + Math.cos(an + 0.7) * sz * 0.3, my + Math.sin(an + 0.7) * sz * 0.3);
      cx.moveTo(mx, my); cx.lineTo(mx + Math.cos(an - 0.7) * sz * 0.3, my + Math.sin(an - 0.7) * sz * 0.3);
      cx.stroke();
    }
  }
  cx.restore();
}
/* 葉っぱ: 使った人の味方が進む向き(画面で、自分なら上・相手なら下)に流れる。道の中だけ */
const laneXs = () => Array.from({ length: B.lanes }, (_, l) => laneX(l));
function leafNew(side, x, y, sp, life) {
  const up = side === MS ? -1 : 1;
  VIZ.leaves.push({ x, y, vx: (Math.random() - 0.5) * ROAD() * 0.5, vy: up * sp, a: Math.random() * 6.28, va: (Math.random() - 0.5) * 10,
    t: 0, life, sz: SPR() * (0.09 + Math.random() * 0.05), c: Math.random() < 0.5 ? '#6cc24a' : '#a5dc5a' });
}
/* 使った瞬間: 自分の城のあたりから、道ごとにふわっと舞い上がる */
function leafAdd(side) {
  const up = side === MS ? -1 : 1, xs = laneXs(), lx = xs[Math.floor(Math.random() * xs.length)];
  const y = (up < 0 ? BOT() : TOP()) - up * Math.random() * (BOT() - TOP()) * 0.15;
  leafNew(side, lx + (Math.random() - 0.5) * ROAD() * 0.8, y, H * (0.3 + Math.random() * 0.25), 0.7 + Math.random() * 0.4);
}
/* 効いているあいだ: キャラのうしろから出て、キャラを追いこして前へ */
function leafAt(side, x, y, w, h) {
  const up = side === MS ? -1 : 1;
  leafNew(side, x + (Math.random() - 0.5) * w * 0.8, y - up * h * (0.4 + Math.random() * 0.2), H * (0.12 + Math.random() * 0.06), 0.6 + Math.random() * 0.3);
}
function leavesDraw() {
  cx.save();
  for (const lf of VIZ.leaves) {
    const a = Math.min(1, lf.t * 4, (lf.life - lf.t) * 3);
    // 風の線
    cx.strokeStyle = `rgba(255,255,255,${0.35 * a})`; cx.lineWidth = 1.5;
    cx.beginPath(); cx.moveTo(lf.x, lf.y); cx.lineTo(lf.x - lf.vx * 0.12, lf.y - lf.vy * 0.12); cx.stroke();
    cx.save(); cx.globalAlpha = a; cx.translate(lf.x, lf.y); cx.rotate(lf.a);
    cx.fillStyle = lf.c; cx.beginPath(); cx.ellipse(0, 0, lf.sz, lf.sz * 0.45, 0, 0, 7); cx.fill();
    cx.strokeStyle = 'rgba(40,110,30,.8)'; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(-lf.sz, 0); cx.lineTo(lf.sz, 0); cx.stroke();
    cx.restore();
  }
  cx.restore();
}
function unitDraw(u, vdt) {
  const mine = u.side === MS;
  let im = img(u.img);
  if (mine) im = backImg(u.img) || im;   // 後ろ向きの絵がまだ読めていなければ前向き
  const ok = im.complete && im.naturalWidth;
  const tall = ok && im.naturalHeight > im.naturalWidth * 0.75;   // 新しい人型の絵(前の顔だけの絵は 176×100 で横長)
  let w = SPR() * (u.d.size || 1), h = w * 100 / 176;
  if (tall) { h = SPR() * UNIT_H * (u.d.size || 1); w = h * im.naturalWidth / im.naturalHeight; }
  let v = VIZ.m.get(u.id);
  if (!v) { v = { lp: u.p + (u.dg || 0), ph: Math.random() * 6, mv: 0 }; VIZ.m.set(u.id, v); }
  const pk = u.p + (u.dg || 0), moving = Math.abs(pk - v.lp) > 1e-4; v.lp = pk;
  v.mv = Math.max(0, Math.min(1, v.mv + (moving ? vdt * 8 : -vdt * 8)));   // 歩いている度合い(なめらかに)
  if (moving) v.ph += vdt * 13;
  const fwd = mine ? -1 : 1;   // 画面での前(自分は上へ進む)
  const atk = u.act > 0 ? Math.sin(Math.PI * (1 - u.act / 0.2)) : 0;   // 攻撃: 0 → 1 → 0
  const hit = u.hitT > 0 ? u.hitT / 0.12 : 0;
  const bob = tall ? -Math.abs(Math.sin(v.ph)) * h * 0.07 * v.mv : 0;
  let x = X(u.x, u.lane), gy = Y(u.p);
  if (u.dg !== null) { const q = dgPos(u); x = x * (1 - q.q) + X(u.x, u.dgL) * q.q; gy = Y(q.p); }   // 曲がった道
  const y = gy + bob + fwd * atk * h * 0.16 - fwd * hit * h * 0.05;
  const rot = tall && !(u.iceT > 0) ? Math.sin(v.ph) * 0.07 * v.mv + (mine ? 1 : -1) * atk * 0.12 : 0;   // 固まっているときは、かたむかない
  // 足もとの影: 自分は青、相手は赤
  cx.fillStyle = mine ? 'rgba(40,130,230,.55)' : 'rgba(220,40,40,.55)';
  cx.beginPath();
  if (tall) cx.ellipse(x, gy + h * 0.46, w * 0.42 * (1 - 0.15 * Math.abs(Math.sin(v.ph)) * v.mv), h * 0.08, 0, 0, 7);
  else cx.ellipse(x - w * 0.08, y + h * 0.42, w * 0.26, h * 0.13, 0, 0, 7);
  cx.fill();
  if (u.slowT > 0) { cx.fillStyle = 'rgba(124,200,255,.35)'; cx.beginPath(); cx.ellipse(x, y, w * 0.3, h * 0.45, 0, 0, 7); cx.fill(); }
  const sh = VIZ.shock.get(u.id) || 0;   // 雷に打たれて光っている残り
  if (ok) {
    cx.save(); cx.translate(x, y + h * 0.5); cx.rotate(rot);   // 足もとを中心にかたむける
    cx.drawImage(im, -w / 2, -h, w, h);
    if (hit > 0) { cx.globalAlpha = Math.min(1, hit) * 0.85; cx.drawImage(whiteOf(im), -w / 2, -h, w, h); }
    if (u.iceT > 0) {   // 氷: キャラの形のまま青白い氷に(とける前の0.5秒で、うすくなる)
      cx.globalAlpha = Math.min(1, u.iceT / 0.5) * 0.85; cx.drawImage(iceOf(im), -w / 2, -h, w, h);
    }
    if (sh > 0) {   // 雷に打たれた: 黄色く光る
      cx.globalAlpha = (sh / 0.45) * (0.55 + 0.45 * Math.sin(sh * 60)); cx.drawImage(shockOf(im), -w / 2, -h, w, h);
    }
    cx.restore();
  }
  if (u.iceT > 0) {   // 氷のきらめき
    const a = Math.min(1, u.iceT / 0.5), tw = 0.5 + 0.5 * Math.sin(VIZ.t * 5 + u.id);
    cx.fillStyle = `rgba(255,255,255,${a * tw})`;
    const gx = x - w * 0.18, gy2 = y - h * 0.2, r = SPR() * 0.05;
    cx.beginPath(); cx.moveTo(gx, gy2 - r); cx.lineTo(gx + r * 0.25, gy2); cx.lineTo(gx, gy2 + r); cx.lineTo(gx - r * 0.25, gy2); cx.fill();
    cx.beginPath(); cx.moveTo(gx - r, gy2); cx.lineTo(gx, gy2 + r * 0.25); cx.lineTo(gx + r, gy2); cx.lineTo(gx, gy2 - r * 0.25); cx.fill();
  }
  if (sh > 0) {   // 雷に打たれた: まわりにビリビリ
    if (sh - vdt > 0) VIZ.shock.set(u.id, sh - vdt); else VIZ.shock.delete(u.id);
    cx.strokeStyle = '#fff59a'; cx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const an = Math.random() * 6.28, r0 = w * 0.3, r1 = w * 0.55;
      cx.beginPath(); cx.moveTo(x + Math.cos(an) * r0, y + Math.sin(an) * r0 * 1.3);
      cx.lineTo(x + Math.cos(an + 0.3) * (r0 + r1) / 2, y + Math.sin(an - 0.3) * (r0 + r1) / 2 * 1.3);
      cx.lineTo(x + Math.cos(an) * r1, y + Math.sin(an) * r1 * 1.3); cx.stroke();
    }
  }
  Object.assign(v, { x, y, w, h, im: ok ? im : null, dead: !!u.dead, fdir: mine ? -1 : 1 });
  bar(x, y - h * 0.5 - 4, u.hp / u.max, mine ? '#3fa9f5' : '#e74c3c', Math.max(w, SPR() * 0.5) * 0.5);
}
/* 攻撃の演出: 矢・魔法の玉・突き・斬りあと・音符・回復の光 */
const SHOT = { archer: 'arrow', sniper: 'arrow', skeleton: 'arrow', mage: 'orb', frost: 'orb', bard: 'note', cleric: 'heal', lancer: 'thrust' };
const fxKind = f => SHOT[f.k] || (f.line === '#ffd166' ? 'arrow' : f.line === '#4caf50' ? 'heal' : 'slash');
let SLASH_UNDER = true, SLASH_BACK = 0.8;   // 斬りあと: キャラのうしろにかく / 中心を相手からどれだけ手前にするか(R の何倍)
function fxLine(f) {
  const x1 = X(f.x, f.l), y1 = Y(f.p), x2 = X(f.x2, f.l), y2 = Y(f.p2);
  const kind = fxKind(f);
  const life = { slash: 0.25, thrust: 0.18, heal: 0.25 }[kind] || 0.3, k = Math.max(0, 1 - f.t / life);   // 0 → 1(出ている長さは sim の t と同じ)
  const s = SPR();
  cx.save(); cx.globalAlpha = 1;
  if (kind === 'arrow' || kind === 'orb' || kind === 'note' || kind === 'heal') {
    const q = Math.min(1, k * 1.4), px = x1 + (x2 - x1) * q, py = y1 + (y2 - y1) * q - Math.sin(q * Math.PI) * s * (kind === 'arrow' ? 0.25 : 0.1);
    if (q >= 1) { cx.globalAlpha = Math.max(0, 1 - (k - 0.71) / 0.29); }
    if (kind === 'arrow') {
      const a = Math.atan2(y2 - y1, x2 - x1); cx.translate(px, py); cx.rotate(a);
      cx.fillStyle = '#6b4423'; cx.fillRect(-s * 0.16, -1, s * 0.3, 2);
      cx.fillStyle = '#ddd'; cx.beginPath(); cx.moveTo(s * 0.16, 0); cx.lineTo(s * 0.08, -3); cx.lineTo(s * 0.08, 3); cx.fill();
      cx.fillStyle = '#e8e2c8'; cx.fillRect(-s * 0.18, -3, 4, 6);
    } else if (kind === 'orb') {
      const col = f.k === 'frost' ? '124,200,255' : '176,108,255', r = s * 0.09;
      const g = cx.createRadialGradient(px, py, 0, px, py, r * 2.2); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, `rgba(${col},1)`); g.addColorStop(1, `rgba(${col},0)`);
      cx.fillStyle = g; cx.beginPath(); cx.arc(px, py, r * 2.2, 0, 7); cx.fill();
    } else {
      cx.fillStyle = kind === 'note' ? '#c9a6ff' : '#7ddc82'; cx.font = `bold ${Math.round(s * 0.24)}px sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.fillText(kind === 'note' ? '♪' : '✚', px, py);
    }
  } else if (kind === 'thrust') {
    cx.globalAlpha = 1 - k; cx.strokeStyle = '#fff'; cx.lineWidth = 3; cx.lineCap = 'round';
    cx.beginPath(); cx.moveTo(x1 + (x2 - x1) * 0.2, y1 + (y2 - y1) * 0.2); cx.lineTo(x1 + (x2 - x1) * Math.min(1, 0.4 + k), y1 + (y2 - y1) * Math.min(1, 0.4 + k)); cx.stroke();
  } else slash(x1, y1, x2, y2, k, s);
  cx.restore();
}
/* 斬りあと: 大きな三日月 + 外と内に細い流線。小さいキャンバスにかいて、ドットのまま拡大する(ギザギザのシャギー) */
const SLASH_C = document.createElement('canvas');
function slash(x1, y1, x2, y2, k, s) {
  const px = Math.max(2, Math.round(s / 24));          // ドット1つの大きさ(画面の点)
  const R = s * 0.62, n = Math.ceil(R * 2.8 / px);    // 小さいキャンバスの大きさ
  SLASH_C.width = SLASH_C.height = n;
  const g = SLASH_C.getContext('2d'), c = n / 2, r = R / px;
  const dir = Math.atan2(y2 - y1, x2 - x1);              // 攻撃の向き
  const sweep = Math.min(1, k * 2.6);                    // ふりぬく(最初の4割で)
  const fade = k < 0.45 ? 1 : 1 - (k - 0.45) / 0.55;
  // 三日月の帯: rr = 半径、th = いちばん太いところ、t0〜t1 = 帯の長さ
  const band = (rr, th, t0, t1, col) => {
    const a0 = dir - 1.35, a1 = dir + 1.35, pts = [], inn = [];
    const tEnd = t0 + (t1 - t0) * sweep;
    for (let i = 0; i <= 24; i++) {
      const t = t0 + (tEnd - t0) * i / 24, a = a0 + (a1 - a0) * t, w = th * Math.sin(Math.PI * (t - t0) / (t1 - t0));
      pts.push([c + Math.cos(a) * rr, c + Math.sin(a) * rr]); inn.push([c + Math.cos(a) * (rr - w), c + Math.sin(a) * (rr - w)]);
    }
    g.fillStyle = col; g.beginPath(); g.moveTo(...pts[0]);
    for (const q of pts) g.lineTo(...q);
    for (const q of inn.reverse()) g.lineTo(...q);
    g.closePath(); g.fill();
  };
  g.imageSmoothingEnabled = false;
  band(r, r * 0.42, 0, 1, '#ffe9a8');          // ふち(うすい黄色)
  band(r * 0.97, r * 0.3, 0.06, 0.94, '#fff');  // しん(白)
  band(r * 1.18, r * 0.1, 0.2, 0.8, '#fff6d5'); // 外の流線
  band(r * 0.62, r * 0.08, 0.3, 0.9, '#fff6d5'); // 内の流線
  band(r * 1.32, r * 0.06, 0.35, 0.7, '#ffe9a8');
  // ふちのぼかしを消して、ドットのギザギザにする
  const id = g.getImageData(0, 0, n, n), dd = id.data;
  for (let i = 3; i < dd.length; i += 4) dd[i] = dd[i] > 110 ? 255 : 0;
  g.putImageData(id, 0, 0);
  // 相手の少し手前を中心に、ドットのまま拡大してかく
  const cxp = x2 - Math.cos(dir) * R * SLASH_BACK, cyp = y2 - Math.sin(dir) * R * SLASH_BACK;
  cx.save(); cx.imageSmoothingEnabled = false; cx.globalAlpha = Math.max(0, fade);
  cx.drawImage(SLASH_C, cxp - n * px / 2, cyp - n * px / 2, n * px, n * px);
  cx.restore();
}
const LANE_MARK = { 2: ['◀', '▶'], 3: ['◀', '▲', '▶'] };
/* バリケード(木の柵)。絵は使わず、キャンバスでかく */
function fence(u) {
  const w = ROAD() * 0.8, h = SPR() * 0.3, x = laneX(VL(u.lane)), y = Y(u.p);
  if (u.hitT > 0) cx.globalAlpha = 0.6;
  cx.fillStyle = u.side !== MS ? 'rgba(220,40,40,.45)' : 'rgba(40,130,230,.45)';
  cx.fillRect(x - w / 2, y + h * 0.35, w, h * 0.22);
  cx.fillStyle = '#8a5a2b'; cx.strokeStyle = '#4a2f15'; cx.lineWidth = 1.5;
  for (const yy of [y - h * 0.15, y + h * 0.15]) { cx.fillRect(x - w / 2, yy - h * 0.08, w, h * 0.16); cx.strokeRect(x - w / 2, yy - h * 0.08, w, h * 0.16); }
  for (let i = 0; i < 5; i++) {
    const px = x - w / 2 + (i + 0.5) * w / 5, pw = w / 9;
    cx.beginPath(); cx.moveTo(px - pw / 2, y + h * 0.4); cx.lineTo(px - pw / 2, y - h * 0.35); cx.lineTo(px, y - h * 0.55); cx.lineTo(px + pw / 2, y - h * 0.35); cx.lineTo(px + pw / 2, y + h * 0.4); cx.closePath(); cx.fill(); cx.stroke();
  }
  cx.globalAlpha = 1;
  bar(x, y - h * 0.55 - 6, u.hp / u.max, u.side !== MS ? '#e74c3c' : '#3fa9f5', w * 0.6);
}
/* ---------- 盤と城の絵(三つ城、2026-12-03) ----------
   盤 f-board.png(おもちゃの盤。道3本がかいてある)を画面いっぱいに。城は積み木の城壁 f-wall-b/r(自分 = 青、相手 = 赤)を道の幅に切って、真ん中に旗 f-flag-b/r。
   落ちた城はくずれた積み木 f-rubble.png(灰色)。中継所は城壁を小さくした台 + 旗(だれのものでもない = 灰色の台・白い旗) */
const FIELD_IMG = ['f-board', 'f-wall-b', 'f-wall-r', 'f-flag-b', 'f-flag-r', 'f-rubble'];
FIELD_IMG.forEach(img);
const isCanvas = im => typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement;
const ready = im => !!im && (isCanvas(im) || (im.complete && im.naturalWidth > 0));
const iw = im => im.naturalWidth || im.width, ih = im => im.naturalHeight || im.height;
/* 灰色の城壁・白い旗(だれのものでもない中継所)。青い絵から色をぬいて作る */
const TINT = {};
function tinted(key, mode) {
  const id = key + ':' + mode;
  if (TINT[id]) return TINT[id];
  const im = img(key);
  if (!ready(im)) return null;
  const c = document.createElement('canvas'); c.width = iw(im); c.height = ih(im);
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], gg = p[i + 1], b = p[i + 2], l = 0.3 * r + 0.59 * gg + 0.11 * b;
    if (mode === 'gray') { const v = Math.min(255, l * 1.08 + 6); p[i] = p[i + 1] = p[i + 2] = v; }
    else if (b > r + 25) { const v = Math.min(255, 175 + l * 0.45); p[i] = p[i + 1] = p[i + 2] = v; }   // 青い布だけ白く
  }
  g.putImageData(d, 0, 0);
  return (TINT[id] = c);
}
const BOARD_COL = { dark: '#452818', rail: '#a87a58', cream: '#f8ecd6' };
function ground() {
  const im = img('f-board');
  if (ready(im)) { cx.drawImage(im, 0, 0, W, H); return; }
  cx.fillStyle = '#93b58c'; cx.fillRect(0, 0, W, H);
  cx.fillStyle = BOARD_COL.cream; for (let l = 0; l < 3; l++) cx.fillRect(laneX(l) - ROAD() / 2, 0, ROAD(), H);
}
/* 曲がった道: 道 la の pa から、道 lb の pb へ(中継所 → 相手の真ん中の城の手前 / 真ん中の道 → 横の城の手前)。盤と同じクリーム色 + 茶色のふち。
   2本の道の中では、はみ出したふちをクリーム色でかきなおして、1本につなげる */
function bendRoad(la, pa, lb, pb) {
  const x1 = laneX(VL(la)), y1 = Y(pa), x2 = laneX(VL(lb)), y2 = Y(pb);
  const ex = x2 + (x2 - x1) * 0.06, ey = y2 + (y2 - y1) * 0.06;
  const seg = w => { cx.lineWidth = w; cx.beginPath(); cx.moveTo(x1, y1); cx.lineTo(ex, ey); cx.stroke(); };
  cx.save(); cx.lineCap = 'butt';
  cx.strokeStyle = BOARD_COL.dark; seg(ROAD());
  cx.strokeStyle = BOARD_COL.rail; seg(ROAD() * 0.93);
  cx.strokeStyle = BOARD_COL.dark; seg(ROAD() * 0.81);
  cx.strokeStyle = BOARD_COL.cream; seg(ROAD() * 0.76);
  cx.beginPath();
  for (const ln of [VL(la), VL(lb)]) cx.rect(laneX(ln) - ROAD() * 0.38, 0, ROAD() * 0.76, H);
  cx.clip();
  // はしの切り口の線が残らないように、少し長くかく(道の中だけなので、はみ出しても見えない)
  const ux = (ex - x1) / Math.hypot(ex - x1, ey - y1), uy = (ey - y1) / Math.hypot(ex - x1, ey - y1), m = ROAD();
  cx.lineWidth = ROAD() * 1.1; cx.beginPath(); cx.moveTo(x1 - ux * m, y1 - uy * m); cx.lineTo(ex + ux * m, ey + uy * m); cx.stroke();
  cx.restore();
}
/* 城壁を横にならべる(x から w のはばで。top = 上のはし、h = 高さ)。c: 'b' 青 / 'r' 赤 / 'g' 灰色 */
function wallStrip(c, x, top, w, h) {
  const im = c === 'g' ? tinted('f-wall-b', 'gray') : img('f-wall-' + c);
  if (!ready(im)) { cx.fillStyle = c === 'r' ? '#c0605a' : c === 'g' ? '#aaa' : '#6aa0c8'; cx.fillRect(x, top, w, h); return; }
  const tw = h * iw(im) / ih(im);
  for (let i = 0; i * tw < w - 0.5; i++) {
    const dw = Math.min(tw, w - i * tw);
    cx.drawImage(im, 0, 0, iw(im) * dw / tw, ih(im), x + i * tw, top, dw, h);
  }
}
function flagAt(c, x, bottom, fh) {
  const im = c === 'g' ? tinted('f-flag-b', 'white') : img('f-flag-' + c);
  if (!ready(im)) return;
  const fw = fh * iw(im) / ih(im);
  cx.drawImage(im, x - fw / 2, bottom - fh, fw, fh);
}
/* 城の大きさ: 幅は道より少し広く(積み木3つ)、旗の高さは城壁の 0.8 */
const CW = () => ROAD() * 1.08, CH = () => Math.min(ROAD() * 0.36, H * 0.075);   // 画面が低いときは城を少し低く
/* 陣営 s の、道 l の城。見ている人の城は下(青)、相手の城は上(赤)。前(道のほう)が TOP・BOT */
function castleDraw(s, l, bars) {
  const look = s !== MS, c = look ? 'r' : 'b', x = laneX(VL(l)), w = CW(), h = CH(), fh = h * 0.8;
  const top = look ? TOP() - h : BOT();
  if (castleUp(s, l)) {
    wallStrip(c, x - w / 2, top, w, h);
    flagAt(c, x, top + h * 0.06, fh);
    // HP のバー: 相手の城は旗の上、自分の城は城の下
    bars.push([x, look ? top - fh - BAR_H() - 1 : top + h + 2, w * 0.82, B.castle[s][l] / B.castleMax[s][l], look ? '#e74c3c' : '#3fa9f5', Math.ceil(B.castle[s][l])]);
  } else {
    // くずれた積み木(高さは城壁の 0.85。真ん中を城の幅に切る)
    const im = img('f-rubble'), rh = h * 0.85;
    if (ready(im)) { const k = rh / ih(im), sw = Math.min(iw(im), w / k); cx.drawImage(im, (iw(im) - sw) / 2, 0, sw, ih(im), x - sw * k / 2, top + h - rh, sw * k, rh); }
  }
}
/* 中継所: 積み木の小さな台(道の幅の 0.62)+ 旗。HP のバーは、だれのものでもない = 台の真ん中、自分 = 台の下、相手 = 旗の上 */
function relayDraw(l, bars) {
  const R = B.relay[l], x = laneX(VL(l)), y = Y(RELAY.at), w = ROAD() * 0.62, h = w / 3, fh = h * 0.8;
  const c = R.own < 0 ? 'g' : R.own === MS ? 'b' : 'r', top = y - h / 2;
  wallStrip(c, x - w / 2, top, w, h);
  flagAt(c, x, top + h * 0.06, fh);
  const bw = ROAD() * 0.56, bh = BAR_H();
  const by = R.own < 0 ? y - bh / 2 : R.own === MS ? top + h + 2 : top - fh - bh - 1;
  bars.push([x, by, bw, R.hp / RELAY.max, c === 'g' ? '#c8c8c8' : c === 'b' ? '#3fa9f5' : '#e74c3c', Math.ceil(R.hp)]);
}
/* 太い HP のバー(黒いふち + 白い線 + 数字) */
const BAR_H = () => Math.max(10, Math.round(W * 0.032));
function bigBar(x, y, w, frac, col, num) {
  const h = BAR_H(), px = Math.round(x - w / 2), py = Math.round(y);
  cx.fillStyle = '#111'; cx.fillRect(px - 1, py - 1, w + 2, h + 2);
  cx.fillStyle = '#fff'; cx.fillRect(px, py, w, h);
  cx.fillStyle = '#3a3a3a'; cx.fillRect(px + 1, py + 1, w - 2, h - 2);
  cx.fillStyle = col; cx.fillRect(px + 1, py + 1, (w - 2) * Math.max(0, Math.min(1, frac)), h - 2);
  cx.font = `bold ${h - 1}px sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
  cx.lineWidth = 2.5; cx.strokeStyle = '#000'; cx.strokeText(num, x, py + h / 2 + 0.5);
  cx.fillStyle = '#fff'; cx.fillText(num, x, py + h / 2 + 0.5); cx.textBaseline = 'alphabetic';
}
function bar(x, y, p, col, w) {
  const h = 4, px = x - w / 2;
  cx.fillStyle = 'rgba(0,0,0,.5)'; cx.fillRect(px, y, w, h);
  cx.fillStyle = col; cx.fillRect(px, y, w * Math.max(0, Math.min(1, p)), h);
}

/* ---------- 試合が終わったときの大きな文字(v=24) ----------
   戦場を止めたまま暗くして「〇〇 WIN!」/「LOSE」/「DRAW」を出し、OVER_SHOW 秒たったら(タップならすぐ)結果の画面へ。
   文字は3つの言語で同じ。勝ちの名前: ひとりは YOU、オンラインは自分の名前(チーム戦はチームの名前)、観戦は勝った側の名前 */
const OVER_SHOW = 2.5;
function overWhy() {
  return B.forfeit ? (ME >= 0 && B.pl[ME].out ? T('接続が切れていた') : T('相手がいなくなった')) : fallenN(1 - MS) >= WIN_FALL ? T('相手の城を2つ落とした！') : fallenN(MS) >= WIN_FALL ? T('城を2つ落とされた…') : T('時間切れ。落とした城の数と、城のHPでくらべた');
}
function showOver() {
  const el = $('over'); if (!el) return end();
  const r0 = B.over, spec = ME < 0;
  const winSide = r0 === 'win' ? 0 : r0 === 'lose' ? 1 : -1;
  let big, cls;
  if (winSide < 0) { big = 'DRAW'; cls = 'draw'; }
  else if (spec || winSide === MS) { big = (B.online || spec ? sideName(winSide) : 'YOU') + ' WIN!'; cls = 'win'; }
  else { big = 'LOSE'; cls = 'lose'; }
  el.className = 'over ' + cls;
  el.innerHTML = `<div class="big">${esc(big)}</div><div class="why">${esc(overWhy())}</div><div class="tap">${T('タップで次へ')}</div>`;
  el.hidden = false;
  let done = false;
  const go = () => { if (done) return; done = true; clearTimeout(tm); end(); };
  const tm = setTimeout(go, OVER_SHOW * 1000);
  el.onclick = go;
}

/* ---------- 画面: 結果 ---------- */
/* 4体の絵: ゲームと同じ大きさの差(size)。足もとに青・赤の影。高さは style.css の .tu img(74px × size。幅のせまいスマホでは小さく) */
const teamImgs = side => B.pl.map((P, i) => P.side !== side ? '' : `<span class="tm">${P.deck.map(k => { const st = UNITS[k].stats[lvOf(i, k) - 1]; return `<i class="tu"><img src="${imgSrc(st.img)}" alt="" style="--s:${st.size || 1}"></i>`; }).join('')}${P.spell ? `<b class="spi">${SPELLS[P.spell].icon}</b>` : ''}</span>`).join('');
/* 陣営の名前: ひとりで練習は「自分」「CPU」、オンラインは参加した人の名前(net.js) */
const sideName = sd => (B && B.online ? netSideName(sd) : sd === 0 ? T('自分') : 'CPU');
function end() {
  if (!B || !B.over) return;
  guardRoom(!!B.online);
  const s = Math.floor(B.t), r0 = B.over;   // B.over は side 0 から見た勝ち負け('win' / 'lose' / 'draw')
  const spec = ME < 0;
  const r = MS && r0 === 'win' ? 'lose' : MS && r0 === 'lose' ? 'win' : r0;
  const winSide = r0 === 'win' ? 0 : r0 === 'lose' ? 1 : -1;
  const ttl = spec ? (winSide < 0 ? T('引き分け') : T('{name} の勝ち！', { name: sideName(winSide) })) : r === 'win' ? T('🏆 勝利！') : r === 'lose' ? T('🏳️ 敗北…') : T('引き分け');
  const why = overWhy();
  app.innerHTML = `${TBL}
  <h1 class="title rt">${esc(ttl)}</h1>
  <div class="card res">
    ${spec ? '' : `<div>${why}</div>`}
    <div class="dim">${esc(sideName(MS))} 🏰${3 - fallenN(MS)}・${Math.ceil(castleSum(MS))} / ${esc(sideName(1 - MS))} 🏰${3 - fallenN(1 - MS)}・${Math.ceil(castleSum(1 - MS))}</div>
    <div class="dim">${T('時間 {m}分{s}秒・倒した敵 {k}', { m: Math.floor(s / 60), s: s % 60, k: B.kills[MS] })}</div>
  </div>
  <div class="tside"><div class="tname">${esc(sideName(MS))}</div><div class="team">${teamImgs(MS)}</div></div>
  <div class="tside"><div class="tname foe">${esc(sideName(1 - MS))}</div><div class="team foe">${teamImgs(1 - MS)}</div></div>
  ${B.online ? netEndButtons() : `<button id="again" class="wide wood">${T('同じキャラでもう一回')}</button>
  <div class="row2"><button id="re" class="wood sm">${T('キャラを選びなおす')}</button><button id="hm2" class="wood sm">${T('ホームへ')}</button></div>`}`;
  if (B.online) return netEndInit();
  $('again').onclick = () => play(); $('re').onclick = () => draft(); $('hm2').onclick = home;
}

/* テスト用(ブラウザのコンソールから: __br.B など) */
window.__br = { get B() { return B }, sim, spawn, strike, cast, setSpell(k) { spell = k }, newBattle, setPicks(p) { picks = p }, setCpu(l) { cpuLevel = l }, setLanes(n) { }, levelUp, play, get ME() { return ME }, get MS() { return MS } };
