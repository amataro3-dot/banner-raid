/* BANNER RAID 本体(キャラが相手の城へ攻めていくタイプ。ひとりで練習 = CPU対戦。v=7 からキャラ10体・Lv3まで)
   画面: home(ホーム)→ draft(キャラ選び)→ play(対戦)→ end(結果)
   - 戦場の計算は sim() だけ。1秒に30コマ(TICK)で進み、ランダムはシード付き(rng)。
     オンライン対戦では「何コマ目に・だれが・何を出したか」だけをやりとりして、2人のスマホで同じ計算をする予定。
   - 陣営: side 0 = 自分(下の城、道の 0)、side 1 = 相手(上の城、道の LANE)。 */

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
/* 道 l の城の前(せり出しぶん cut を足す)。l をわたさないときは、城そのもの(0 と LANE) */
const cutOf = l => (l === undefined || !B || !B.lay ? 0 : B.lay[l].cut);
const homeP = (s, l) => (s === 0 ? cutOf(l) : LANE - cutOf(l));
const fromHome = (s, p, l) => (s === 0 ? p - cutOf(l) : LANE - cutOf(l) - p);   // 道 l で、自分の城の前からの長さ
const clampP = (p, l) => Math.max(cutOf(l), Math.min(LANE - cutOf(l), p));

/* ---------- 対戦の状態 ---------- */
let B = null;
let picks = (LS.get('br-picks') || '').split(',').filter(k => UNITS[k]).slice(0, 4);
let spell = SPELLS[LS.get('br-spell')] ? LS.get('br-spell') : 'bolt';   // 呪文(v=27)
let cpuLevel = CPU_LEVELS[LS.get('br-cpu')] ? LS.get('br-cpu') : 'normal';
let laneCount = [1, 2, 3].includes(+LS.get('br-lanes')) ? +LS.get('br-lanes') : 2;   // 道の数(基本は2本。1本・3本も選べる)

/* 対戦に出る人(プレイヤー)は B.pl。1人ずつ、陣営・コイン・待ち時間・レベル・4体を持つ。
   陣営(side)は 0 と 1。城・城の一撃のゲージ・旗は陣営で共有(チーム戦では1つの陣営に何人もいる)。
   opt.online: { players: [{ side, deck }, ...], lanes } のときはオンライン対戦(CPU なし)。
   ひとりで練習: pl[0] = 自分(side 0)、pl[1] = CPU(side 1)。 */
function newBattle(seed, opt) {
  const on = opt && opt.online, lanes = on ? on.lanes : laneCount;
  const mk = (side, deck, coin, rate, kind, sp) => ({ side, deck: deck.slice(), coin, rate, kind: kind || 'u', cd: {}, lv: {}, spent: 0, spell: SPELLS[sp] ? sp : null });
  const pl = on ? on.players.map(p => mk(p.side, p.deck, START_COIN, 1, 'u', p.spell))
    : [mk(0, picks, START_COIN, 1, 'u', spell), mk(1, [], START_COIN, CPU_LEVELS[cpuLevel])];   // kind 'e' にすると CPU軍(ゴブリンたち)で戦う
  const size = [0, 1].map(sd => Math.max(1, pl.filter(p => p.side === sd).length));
  B = {
    tick: 0, t: 0, rng: makeRng(seed || 1), uid: 1, lanes, pl,
    castleMax: size.map(n => CASTLE_HP * n), castle: size.map(n => CASTLE_HP * n), gauge: [0, 0],
    wind: [0, 0],   // 追い風の残り秒数(陣営ごと)
    lay: LANE_SET[lanes],   // 道ごとの形と旗の特典
    flags: LANE_SET[lanes].map(L => ({ own: -1, prog: 0, perk: L.perk })),   // prog: +1 で side 0、-1 で side 1 のもの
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
  P.coin -= d.cost; P.spent += d.cost;
  P.cd[k] = d.cd * (1 - B.units.reduce((m, w) => (w.owner === p && w.hp > 0 && w.d.cdCut ? Math.max(m, w.d.cdCut) : m), 0));   // マーチャント Lv3
  lane = Math.max(0, Math.min(B.lanes - 1, lane | 0));
  const n = d.squad || 1;   // シノビは何人かで出る(横にならべる)
  for (let i = 0; i < n; i++) {
    const x = n > 1 ? (i / (n - 1)) * 1.6 - 0.8 + (B.rng() - 0.5) * 0.2 : B.rng() * 2 - 1;
    B.units.push({ id: B.uid++, side, owner: p, k, d, lane, img: d.img, lv: lvOf(p, k), p: homeP(side, lane) + DIR[side] * (3 - (i % 2) * 1.5), hp: d.hp, max: d.hp, atkT: 0.3, slowT: 0, x, hitT: 0, act: 0 });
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
  if (k === 'bolt') { for (const u of B.units) if (u.side === o && u.hp > 0 && u.lane === lane) hurt(u, S.dmg, side); }
  else if (k === 'ice') { for (const u of B.units) if (u.side === o && u.hp > 0 && u.lane === lane && !u.wall && !(u.iceT > 0) && !(u.iceG > 0)) u.iceT = S.time; }
  else if (k === 'wind') B.wind[side] = Math.max(B.wind[side], S.time);
  B.fx.push({ spell: k, side, l: S.lane ? lane : -1, t: k === 'wind' ? 0.8 : 0.6 });
  return true;
}

/* 城の一撃(陣営で1つのゲージ。チームのだれが撃ってもいい) */
function strike(side, lane) {
  if (B.over || B.gauge[side] < STRIKE.charge) return false;
  lane = Math.max(0, Math.min(B.lanes - 1, lane | 0));
  B.gauge[side] = 0;
  for (const u of B.units) if (u.side !== side && u.hp > 0 && u.lane === lane && fromHome(side, u.p, lane) <= STRIKE.reach) {
    hurt(u, STRIKE.dmg, side);
    u.p += DIR[1 - side] * -STRIKE.push;   // 城から遠ざける
    u.p = clampP(u.p, lane);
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
function sim() {
  if (B.over) return;
  const dt = TICK;
  B.tick++; B.t = B.tick * TICK;

  for (const s of [0, 1]) {
    let fix = 0, boost = 0;
    for (const u of B.units) if (u.side === s && u.hp > 0) { fix += u.d.repair || 0; boost += u.d.gauge || 0; }
    if (fix && B.castle[s] > 0) B.castle[s] = Math.min(B.castleMax[s], B.castle[s] + fix * dt);
    B.gauge[s] = Math.min(STRIKE.charge, B.gauge[s] + dt * (1 + Math.min(1, boost)));
    if (B.wind[s] > 0) B.wind[s] = Math.max(0, B.wind[s] - dt);
  }
  // コインは1人ずつ(旗のぶんは、その陣営のみんなに)
  B.pl.forEach((P, i) => {
    let bonus = 0;
    for (const u of B.units) if (u.owner === i && u.hp > 0) bonus += u.d.coin || 0;
    for (const f of B.flags) if (f.own === P.side && f.perk === 'coin') bonus += PERK.coin;   // コインの旗
    P.coin = Math.min(COIN_MAX, P.coin + (COIN_PER_SEC * P.rate + bonus) * dt);
    for (const k in P.cd) if (P.cd[k] > 0) P.cd[k] -= dt;
  });
  flagStep(dt);
  if (B.cpu) cpuThink(dt);

  const live = B.units.filter(u => u.hp > 0);
  const power = [0, 1].map(s => 1 + B.flags.filter(f => f.own === s && f.perk === 'power').length * PERK.power);   // 力の旗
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

    // 前にいる相手(前 = 自分の進む向き)。少しだけ重なっていても前とみなす
    let near = null, nd = Infinity;
    const foes = [];
    for (const v of live) if (v.side === o && v.hp > 0 && v.lane === u.lane) {
      const g = (v.p - u.p) * dir;
      if (g >= -1.5) { foes.push([v, g]); if (g < nd) { nd = g; near = v; } }
    }
    const castleGap = (homeP(o, u.lane) - u.p) * dir;

    let haste = 1, hasteMove = 1;
    for (const b of live) if (b.side === s && b !== u && b.d.haste && b.hp > 0 && b.lane === u.lane && Math.abs(b.p - u.p) <= b.d.range) { haste = Math.max(haste, b.d.haste); hasteMove = Math.max(hasteMove, b.d.hasteMove || 1); }
    u.atkT -= dt * haste * (wind ? wind.atk : 1) * (u.slowT > 0 ? 0.7 : 1);

    let stop = false;
    if (d.coin || d.repair) {
      // 戦わないキャラ: 前に味方がいるときだけ進む。エンジニアは城が満タンなら旗の手前にバリケードを建てて、もどる
      const me = fromHome(s, u.p, u.lane);
      let goal = d.stopAt;
      if (d.build) {
        const wall = live.some(w => w.wall && w.side === s && w.lane === u.lane && w.hp > 0);
        if (u.back && !wall && me <= d.stopAt + 1) u.back = false;
        if (!u.back && !wall && B.castle[s] >= B.castleMax[s]) goal = fromHome(s, FLAG.at, u.lane) - BARRICADE.gap;
        if (goal > d.stopAt && me >= goal - 0.5) {
          B.units.push({ id: B.uid++, side: s, owner: u.owner, k: 'barricade', d: { hp: BARRICADE.hp, cost: 0, range: 0, spd: 0, wall: true }, lane: u.lane, img: '', lv: 1, p: u.p, hp: BARRICADE.hp, max: BARRICADE.hp, atkT: 0, slowT: 0, x: 0, hitT: 0, act: 0, wall: true });
          B.fx.push({ txt: '🔨', p: u.p, x: 0, l: u.lane, t: 0.6 });
          u.back = true; goal = d.stopAt;
        }
      }
      stop = true;   // 動きはここで決める(下の「進む」は使わない)
      const cover = live.some(a => a.side === s && a.lane === u.lane && a.hp > 0 && !a.wall && !a.d.coin && !a.d.repair && fromHome(s, a.p, u.lane) > me + 2);
      if (me < goal - 0.5 && cover && nd > 3) u.p += dir * d.spd * slowF * wMove * dt;
      else if (me > goal + 0.5) u.p -= dir * d.spd * slowF * wMove * dt;
      u.p = clampP(u.p, u.lane);
    } else if (d.heal) {
      stop = nd <= d.range || castleGap <= d.range;
      const hurtAllies = live.filter(a => a.side === s && a.hp > 0 && !a.wall && a.lane === u.lane && a.hp < a.max && Math.abs(a.p - u.p) <= d.range);
      if (hurtAllies.length && u.atkT <= 0) {
        if (d.healAll) hurtAllies.forEach(a => { a.hp = Math.min(a.max, a.hp + d.heal); B.fx.push({ ring: '#4caf50', p: a.p, x: a.x, l: u.lane, t: 0.35 }); });
        else { const a = hurtAllies.sort((a1, a2) => a1.hp / a1.max - a2.hp / a2.max || a1.id - a2.id)[0]; a.hp = Math.min(a.max, a.hp + d.heal); B.fx.push({ k: u.k, line: '#4caf50', p: u.p, x: u.x, p2: a.p, x2: a.x, l: u.lane, t: 0.25 }); }
        u.atkT = d.rate; u.act = 0.2;
      }
    } else if (d.haste) {
      stop = nd <= d.range || castleGap <= d.range;
      // バードも弱く攻撃する(いちばん近い相手、いなければ城)
      if (d.dmg && u.atkT <= 0) {
        const inR = foes.filter(([v, g]) => g <= d.range).sort((a1, a2) => a1[1] - a2[1] || a1[0].id - a2[0].id);
        if (inR.length) { hurt(inR[0][0], d.dmg * power[s], s); B.fx.push({ k: u.k, line: '#c9a6ff', p: u.p, x: u.x, p2: inR[0][0].p, x2: inR[0][0].x, l: u.lane, t: 0.3 }); u.atkT = d.rate; u.act = 0.2; }
        else if (castleGap <= d.range) { B.castle[o] = Math.max(0, B.castle[o] - d.dmg * power[s]); u.atkT = d.rate; u.act = 0.2; }
      }
    } else if (d.slow) {
      stop = nd <= d.range || castleGap <= d.range;
      const inR = foes.filter(([v, g]) => g <= d.range);
      if (inR.length && u.atkT <= 0) {
        inR.forEach(([v]) => { v.slowT = 1.5; v.slowP = d.slow; hurt(v, d.dmg, s); });
        B.fx.push({ ring: '#7cc8ff', p: u.p, x: u.x, r: d.range, l: u.lane, t: 0.3 });
        u.atkT = d.rate; u.act = 0.2;
      }
    } else {
      // アタッカー・タンク・CPU軍: 射程に入った相手(または城)を攻撃
      const inR = foes.filter(([v, g]) => g <= d.range);
      const castleIn = castleGap <= d.range;
      stop = inR.length > 0 || castleIn;
      if (stop && u.atkT <= 0) {
        let tgt = null, dmg = d.dmg * power[s];
        if (d.crit && B.rng() < d.crit) { dmg *= 2; B.fx.push({ txt: '!!', p: u.p, x: u.x, l: u.lane, t: 0.5 }); }
        const slowIt = v => { if (d.slowOnHit) { v.slowT = 1.5; v.slowP = d.slowOnHit; } };
        if (d.sniper) tgt = castleIn ? 'castle' : inR.sort((a, b) => b[0].hp - a[0].hp || a[0].id - b[0].id)[0][0];
        else tgt = inR.length ? inR.sort((a, b) => a[1] - b[1] || a[0].id - b[0].id)[0][0] : 'castle';
        if (d.pierce && tgt !== 'castle') {
          const ts = inR.slice(0, d.pierce).map(a => a[0]);   // inR は近い順にならんでいる
          for (const v of ts) { hurt(v, dmg, s); slowIt(v); if (v.d.reflect) hurt(u, dmg * v.d.reflect, o); }
          B.fx.push({ k: u.k, line: '#fff', p: u.p, x: u.x, p2: ts[ts.length - 1].p, x2: ts[ts.length - 1].x, l: u.lane, t: 0.18 });
        } else if (tgt === 'castle') {
          B.castle[o] = Math.max(0, B.castle[o] - dmg);
          B.fx.push({ k: u.k, line: d.range > 8 ? '#ffd166' : '#fff', p: u.p, x: u.x, p2: homeP(o, u.lane), x2: u.x * 0.3, l: u.lane, t: d.range > 8 ? 0.3 : 0.15 });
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
    if (u.act > 0) u.act -= dt;
    // 進む(相手の体を通りぬけない・城の前で止まる)
    if (!stop && nd > 2 && castleGap > 2) {
      u.p += dir * d.spd * slowF * hasteMove * wMove * dt;
      u.p = clampP(u.p, u.lane);
    }
  }
  B.units = B.units.filter(u => u.hp > 0);
  for (const f of B.fx) f.t -= dt;
  B.fx = B.fx.filter(f => f.t > 0);

  if (B.castle[0] <= 0 || B.castle[1] <= 0) B.over = B.castle[1] <= 0 && B.castle[0] > 0 ? 'win' : B.castle[0] <= 0 && B.castle[1] > 0 ? 'lose' : 'draw';
  else if (B.t >= TIME_LIMIT) B.over = B.castle[0] > B.castle[1] ? 'win' : B.castle[0] < B.castle[1] ? 'lose' : 'draw';
}

/* 道のまん中の旗: 範囲にいるキャラが多いほうへかたむき、端まで行ったらその陣営のもの */
function flagStep(dt) {
  for (let l = 0; l < B.lanes; l++) {
    const f = B.flags[l]; let n0 = 0, n1 = 0;
    for (const u of B.units) if (u.hp > 0 && u.lane === l && !u.d.coin && !u.d.repair && !u.wall && Math.abs(u.p - FLAG.at) <= FLAG.zone) { if (u.side === 0) n0++; else n1++; }
    if (n0 !== n1) f.prog = Math.max(-1, Math.min(1, f.prog + Math.sign(n0 - n1) * dt / FLAG.capture));
    const was = f.own;
    if (f.prog >= 1) f.own = 0; else if (f.prog <= -1) f.own = 1;
    else if (f.own === 0 && f.prog <= 0) f.own = -1; else if (f.own === 1 && f.prog >= 0) f.own = -1;
    if (f.own !== was && f.own >= 0) { B.fx.push({ flagGet: f.own, perk: f.perk, l, t: 0.8 }); if (f.perk === 'gauge') flagBlast(f.own, l); }
  }
}

/* 一撃の旗: 取った瞬間、旗のまわりの敵に城の一撃(ゲージは使わない) */
function flagBlast(side, l) {
  for (const u of B.units) if (u.side !== side && u.hp > 0 && u.lane === l && Math.abs(u.p - FLAG.at) <= PERK.blastReach) {
    hurt(u, PERK.blastDmg, side);
    u.p = clampP(u.p + DIR[side] * STRIKE.push, l);   // 旗から相手の城のほうへ押し返す
  }
  B.fx.push({ blast: side, l, t: 0.6 });
}

/* ---------- CPU(ひとりで練習) ---------- */
/* CPU の呪文(v=27)。smart = かしこい頭(むずかしい・たつや)。使ったら true
   雷: その道の敵(戦うキャラ)の HP が多いとき / 氷: 城に近い敵が多い道 / 追い風: 味方が多く、前に出ているとき */
function cpuSpell(smart) {
  const P = B.pl[1];
  if (!canCast(1)) return false;
  const k = P.spell, S = SPELLS[k];
  if (k === 'wind') {
    if (B.wind[1] > 0) return false;   // まだ効いている
    let n = 0, front = 0;
    for (const u of B.units) if (u.side === 1 && u.hp > 0 && !u.wall && !isPassive(u.d)) { n++; if (fromHome(1, u.p, u.lane) >= 40) front++; }
    return n >= (smart ? 4 : 5) && front >= 2 ? cast(1, 0) : false;
  }
  let best = -1, bv = 0;
  for (let l = 0; l < B.lanes; l++) {
    let v = 0;
    for (const u of B.units) {
      if (u.side !== 0 || u.lane !== l || u.hp <= 0 || u.wall || isPassive(u.d)) continue;
      if (k === 'bolt') v += Math.min(u.hp, S.dmg);
      else if (!(u.iceT > 0) && !(u.iceG > 0)) v += uVal(u) * (fromHome(1, u.p, l) <= 25 || B.units.some(w => w.side === 1 && w.lane === l && !w.wall && !isPassive(w.d) && Math.abs(w.p - u.p) <= 10) ? 1 : 0.2);   // 味方とぶつかっている敵・城の前の敵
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
function cpuThink(dt) {
  if (B.ai.easy) return cpuThinkEasy(dt);
  if (AI_SMART[B.ai.mode]) return cpuThinkSmart(dt, AI_SMART[B.ai.mode]);
  const A = B.ai;
  A.think -= dt; if (A.think > 0) return;
  if (B.t < CPU_WAIT) return;
  A.think = 0.5;
  // 城のまわりに相手が来たら、城の一撃
  if (B.gauge[1] >= STRIKE.charge) {
    for (let l = 0; l < B.lanes; l++) {
      const close = B.units.filter(u => u.side === 0 && u.lane === l && fromHome(1, u.p, l) <= STRIKE.reach);
      const closeHp = close.reduce((a, u) => a + u.hp, 0);
      if (close.length >= 3 || closeHp >= 900 || B.castle[1] < CASTLE_HP * 0.35 && close.length) { strike(1, l); break; }
    }
  }
  if (cpuSpell(false)) return;
  // 押されていたら、安いのを急いで出す
  const danger = B.units.some(u => u.side === 0 && fromHome(1, u.p, u.lane) <= 30);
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
   押されても急がない。レベル上げしない。城の一撃は、相手が城のすぐ前(10)に来てから */
function cpuThinkEasy(dt) {
  const A = B.ai;
  A.think -= dt; if (A.think > 0) return;
  if (B.t < CPU_WAIT) return;
  A.think = 1.5;
  if (B.gauge[1] >= STRIKE.charge) for (let l = 0; l < B.lanes; l++) if (B.units.some(u => u.side === 0 && u.lane === l && fromHome(1, u.p, l) <= 10)) { strike(1, l); break; }
  if (canCast(1) && B.rng() < 0.12) { cast(1, Math.floor(B.rng() * B.lanes)); return; }   // 呪文はたまに、でたらめな道に
  const ks = B.pl[1].deck.filter(k => canSpawn(1, k) && !((UNITS[k].stats[0].coin || UNITS[k].stats[0].repair) && B.units.some(u => u.side === 1 && u.k === k)));
  if (ks.length && B.rng() < 0.7) spawn(1, ks[Math.floor(B.rng() * ks.length)], Math.floor(B.rng() * B.lanes));
}
/* むずかしい・たつや の CPU(かしこい頭。v=26)。o は AI_SMART の設定
   - 城の一撃: 届く範囲の敵の HP が多いとき・城がたたかれているときに、いちばん効く道へ
   - 守る: 城に近づいた敵の強さより、その道の味方が弱ければ、その道に出す(壁がいなければタンク、いればアタッカー)
   - 攻める: 1本の道(押す道)を決めて、壁 → うしろにアタッカー・回復 の順に重ねる
   - レベル上げ: 決めた順番で、コインがあまったら(たつやは最初にナイトを Lv3 = パラディン) */
const AI_SMART = {
  hard: { think: 0.4, reserve: 140, upFrom: 12, opening: false, push: false, strikeHp: 650, merchant: false },
  oni:  { think: 0.2, reserve: 60,  upFrom: 0,  opening: true,  push: true,  strikeHp: 500, merchant: true },
};
const LV_VAL = [1, 1.7, 2.6];
const isPassive = d => !!(d.coin || d.repair);
const uVal = u => (u.wall ? u.hp / 12 : u.d.cost / (u.d.squad || 1) * LV_VAL[u.lv - 1] * (0.35 + 0.65 * u.hp / u.max));
function laneInfo(l) {
  const I = { foe: 0, foeNear: 0, mine: 0, front: 999, myFront: -1, myTank: false, myFight: 0, foeN: 0 };
  for (const u of B.units) {
    if (u.lane !== l || u.hp <= 0) continue;
    const h = fromHome(1, u.p, l);
    if (u.side === 0) {
      if (isPassive(u.d) || u.wall) continue;
      const v = uVal(u); I.foe += v; I.foeN++;
      if (h <= 45) I.foeNear += v * (1 + (45 - h) / 30);
      I.front = Math.min(I.front, h);
    } else {
      if (isPassive(u.d)) continue;
      I.mine += uVal(u);
      if (!u.wall) { I.myFight++; I.myFront = Math.max(I.myFront, h); if (UNITS[u.k] && UNITS[u.k].role === 'tank') I.myTank = true; }
    }
  }
  return I;
}
/* CPU の4体(たつや): 強い組み合わせから(CPU_DECKS)。相手の4体は見ない */
function cpuDeckOni(rng) { return CPU_DECKS[Math.floor(rng() * CPU_DECKS.length)].slice(); }
function cpuThinkSmart(dt, o) {
  const A = B.ai, P = B.pl[1], deck = P.deck;
  A.think -= dt; if (A.think > 0) return;
  A.think = o.think;
  const L = Array.from({ length: B.lanes }, (_, l) => laneInfo(l));
  // 城の一撃
  if (B.gauge[1] >= STRIKE.charge) {
    let best = -1, bv = 0;
    for (let l = 0; l < B.lanes; l++) {
      let hp = 0, n = 0, atCastle = false;
      for (const u of B.units) if (u.side === 0 && u.lane === l && u.hp > 0 && !u.wall && fromHome(1, u.p, l) <= STRIKE.reach) { hp += Math.min(u.hp, STRIKE.dmg); n++; if (fromHome(1, u.p, l) <= 8) atCastle = true; }
      const v = hp + (atCastle ? 300 : 0);
      if ((hp >= o.strikeHp || n >= 3 || atCastle && hp >= 250) && v > bv) { bv = v; best = l; }
    }
    if (best >= 0) strike(1, best);
  }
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
    const b = fight.filter(k => UNITS[k].role === 'sup' && ok(k));
    if (b.length && I.myFight >= 2) return b[0];
    return null;
  };
  // 1) 守る: 城に近い敵が、その道の味方より強い
  let dl = -1, dv = 0;
  for (let l = 0; l < B.lanes; l++) { const I = L[l]; const need = I.foeNear * 1.15 - I.mine; if (I.front < 55 && need > dv) { dv = need; dl = l; } }
  if (dl >= 0) {
    const I = L[dl];
    let k = null;
    if (!I.myTank && I.front < 40) k = strongest(tanks) || null;
    if (!k) k = I.foeN >= 3 ? (fight.filter(x => ok(x) && (UNITS[x].stats[lvOf(1, x) - 1].splash || UNITS[x].stats[lvOf(1, x) - 1].pierce))[0] || strongest(dps)) : strongest(dps);
    if (!k && I.myFight) k = support(I);
    if (!k) k = cheapest(fight);
    if (k) { spawn(1, k, dl); return; }
    if (dv > 150) return;   // コインをためて守る
  }
  // 2) 最初の作戦(たつや): ナイトがいれば、最初にパラディンまで上げる
  if (o.opening && deck.includes('knight') && lvOf(1, 'knight') < LV_MAX && B.t < 40) {
    if (levelUp(1, 'knight')) return;
    if (P.coin < upCost(1, 'knight') + 10 && !L.some(I => I.foe > 0 && I.front < 60)) return;
  }
  // 3) マーチャント・エンジニア(安全なときだけ)
  for (const k of deck) {
    const d = defOf(1, k); if (!isPassive(d) || !ok(k) || B.units.some(u => u.owner === 1 && u.k === k)) continue;
    if (d.repair && B.castle[1] < B.castleMax[1] * 0.9 || d.coin && o.merchant && B.t < 200 || B.t > 15) {
      const safe = L.reduce((m, I, l) => (I.mine - I.foe > L[m].mine - L[m].foe ? l : m), 0);
      if (L.every(I => I.front > 45)) { spawn(1, k, safe); return; }
    }
  }
  // 4) レベル上げ
  if (B.t >= o.upFrom && P.coin >= o.reserve) {
    const order = deck.slice().sort((a, b) => upPrio(b) - upPrio(a));
    for (const k of order) if (lvOf(1, k) < LV_MAX && P.coin >= upCost(1, k) + o.reserve && upPrio(k) > 0) { if (levelUp(1, k)) return; }
  }
  // 5) 攻める: 押す道を決める(たつや)。むずかしいは、いちばん押されていない道 + 旗
  let pl = 0, ps = -Infinity;
  for (let l = 0; l < B.lanes; l++) {
    const I = L[l], f = B.flags[l];
    let sc = (I.mine - I.foe) * 0.8 + (f.own === 0 ? 120 : f.own === -1 ? 160 : 0) + (f.perk === 'coin' ? 60 : f.perk === 'power' ? 40 : 30) + (o.push && l === A.pushLane ? 150 : 0) + B.rng() * (o.push ? 40 : 200);
    if (sc > ps) { ps = sc; pl = l; }
  }
  A.pushLane = pl;
  const I = L[pl];
  // 押す波: 壁がいなければタンク。タンクがいればアタッカー・回復
  let k = null;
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
/* CPU が出す道: 押されている道を守る。ほかは、相手が強い道(+ランダム) */
function cpuLane(defend) {
  if (B.lanes === 1) return 0;
  let best = 0, bs = -Infinity;
  for (let l = 0; l < B.lanes; l++) {
    let threat = 0, mine = 0;
    for (const u of B.units) if (u.lane === l) { if (u.side === 0) threat += u.hp * (1 + (LANE - fromHome(1, u.p, l)) / LANE); else mine += u.hp; }
    const sc = (defend ? threat * 2 : threat) - mine + (B.flags[l].own === 0 ? 500 : B.flags[l].own === -1 ? 200 : 0) + B.rng() * 400;
    if (sc > bs) { bs = sc; best = l; }
  }
  return best;
}

/* ---------- 画面: ホーム ---------- */
function home() {
  stopLoop(); guardRoom(false);
  app.innerHTML = `
  <h1 class="title">BANNER RAID</h1>
  <div class="dim">${T('キャラを出撃させて、相手の城を落とせ！')}</div>
  ${langSwitchHtml()}
  <div class="card left">
    <div class="lbl">${T('遊び方')}</div>
    <div>${T('① 12体のキャラから4体と、呪文を1つ選ぶ')}</div>
    <div>${T('⬆ でキャラのレベルを上げられる(Lv3まで)。4体は Lv3 で進化する')}</div>
    <div>${T('② コインは時間でたまる。キャラのボタンを道までドラッグして出撃')}</div>
    <div>${T('③ キャラは相手の城へ進み、ぶつかった敵と戦う')}</div>
    <div>${T('④ ゲージがたまったら「城の一撃」。道を1本選んで、城のまわりの敵を一気に攻撃')}</div>
    <div>${T('呪文はコインで何回でも使える(🌩️ 雷・❄️ 氷は道までドラッグ、🍃 追い風はタップ)')}</div>
    <div>${T('⑤ 道のまん中の旗のまわりに、相手より多くキャラがいると旗が取れる。旗ごとに特典がある(💰 コインが多くたまる・⚡ 取った瞬間、旗のまわりの敵に城の一撃・⚔ 味方の攻撃が上がる)')}</div>
    <div>${T('道が2本以上のときは、城が前にせり出した短い道がある')}</div>
    <div>${T('⑥ 相手の城のHPを先に0にしたほうが勝ち(5分たったら、城のHPが多いほうの勝ち)')}</div>
  </div>
  <button id="solo" class="wide">${T('ひとりで練習(CPU対戦)')}</button>
  ${window.NO_ONLINE ? `<button class="wide sub" disabled>${T('オンライン対戦は muddys-games.com で遊べます')}</button>` : `<button id="online" class="wide">${T('オンライン対戦(8人まで)')}</button>`}
  <div class="dim small">${T('試作版です。キャラの強さは、遊びながら調整します')}</div>
  ${FOOT()}`;
  langSwitchInit(() => { });
  $('solo').onclick = () => draft();
  if ($('online')) $('online').onclick = () => netHome();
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
  const ln = [1, 2, 3].map(n => `<button class="sub mini ${n === laneCount ? 'on' : ''}" data-ln="${n}">${T('{n}本', { n })}</button>`).join('');
  app.innerHTML = `
  <h1>${T('キャラを4体選ぶ')}</h1>
  <div class="dim">${T('選んだ4体だけを、試合で出撃できます({n}/4)', { n: picks.length })}</div>
  <div class="ugrid">${cards}</div>
  <h2 class="sph">${T('呪文を1つ選ぶ')}</h2>
  <div class="dim small">${T('コインで何回でも使える')}</div>
  <div class="sgrid">${sps}</div>
  ${online ? `<div class="dim small">${online.note || ''}</div>` : `<div class="seg"><span class="dim small lb">${T('CPUの強さ')}</span>${lv}</div>
  <div class="seg"><span class="dim small lb">${T('道の数')}</span>${ln}</div>`}
  <button id="go" class="wide" ${picks.length === 4 ? '' : 'disabled'}>${online ? T('これで決定') : T('出陣！')}</button>
  <button id="back" class="sub">${online ? T('部屋を出る') : T('もどる')}</button>`;
  app.querySelectorAll('.ucard').forEach(b => b.onclick = () => {
    const k = b.dataset.k;
    if (picks.includes(k)) picks = picks.filter(x => x !== k);
    else if (picks.length < 4) picks.push(k);
    else return;
    const y = window.scrollY; draft(online); window.scrollTo(0, y);
  });
  app.querySelectorAll('[data-sp]').forEach(b => b.onclick = () => { spell = b.dataset.sp; LS.set('br-spell', spell); const y = window.scrollY; draft(online); window.scrollTo(0, y); });
  app.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { cpuLevel = b.dataset.lv; LS.set('br-cpu', cpuLevel); const y = window.scrollY; draft(); window.scrollTo(0, y); });
  app.querySelectorAll('[data-ln]').forEach(b => b.onclick = () => { laneCount = +b.dataset.ln; LS.set('br-lanes', laneCount); const y = window.scrollY; draft(); window.scrollTo(0, y); });
  $('go').onclick = () => { LS.set('br-picks', picks.join(',')); LS.set('br-spell', spell); if (online) online.done(picks.slice(), spell); else play(); };
  $('back').onclick = () => (online ? netLeave() : home());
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
    <div class="strikes" ${spec ? 'hidden' : ''}>${Array.from({ length: B.lanes }, (_, l) => `<button class="strike" data-sl="${l}"><i></i><span>${B.lanes === 1 ? T('城の一撃') : T('城の一撃') + ' ' + LANE_MARK[B.lanes][l]}</span></button>`).join('')}</div>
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
  app.querySelectorAll('[data-sl]').forEach(b => b.onclick = () => { if (B.gauge[MS] < STRIKE.charge) { toast(T('ゲージがたまっていない')); return; } act('x', null, VL(+b.dataset.sl)); });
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
  $('intro').innerHTML = `<div class="dim">${esc(foeName())}</div><div class="team foe">${teamImgs(1 - MS)}</div><div class="vs">VS</div><div class="team">${teamImgs(MS)}</div><div class="dim">${esc(sideName(MS))}</div><div class="small">${T('タップでスタート')}</div>`;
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
  for (const f of B.fx) if (f.flagGet !== undefined && !f.told) { f.told = true; toast(f.flagGet === MS ? T({ coin: '旗を取った！ コインが多くたまる', gauge: '一撃の旗を取った！ 旗のまわりの敵に城の一撃', power: '力の旗を取った！ 味方の攻撃が上がる' }[f.perk || 'coin']) : T('旗を取られた…')); }
  for (const f of B.fx) if (f.spell && !f.told) { f.told = true; const nm = T(SPELLS[f.spell].name); toast(f.side === MS ? T('{name}！', { name: nm }) : T('相手の{name}！', { name: nm })); }
  for (const t of toasts) t.t -= dt;
  toasts = toasts.filter(t => t.t > 0);
  draw(); hud();
  if (B.over) { raf = 0; if (B.over === 'quit') home(); else showOver(); return; }
  if (B.online) netHud();
  raf = requestAnimationFrame(loop);
}

function hud() {
  const pc = (v, sd) => Math.max(0, v / B.castleMax[sd] * 100) + '%';
  $('hb').style.width = pc(B.castle[MS], MS); $('hc').style.width = pc(B.castle[1 - MS], 1 - MS);
  $('hbn').textContent = Math.ceil(B.castle[MS]); $('hcn').textContent = Math.ceil(B.castle[1 - MS]);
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
  app.querySelectorAll('[data-sl]').forEach(b => { b.querySelector('i').style.width = g * 100 + '%'; b.classList.toggle('ready', g >= 1); });
  $('toasts').innerHTML = toasts.slice(-2).map(t => `<div class="toast">${esc(t.msg)}</div>`).join('');
}

/* ---------- 戦場をかく ---------- */
const TOP = () => H * 0.17, BOT = () => H * 0.9;
const VP = p => (MS ? LANE - p : p);                 // 相手側から見ているときは上下が逆
const VL = l => (MS && B ? B.lanes - 1 - l : l);     // 左右も逆(180度まわして見る)
const Y = p => BOT() - (VP(p) / LANE) * (BOT() - TOP());
const ROAD = () => W * (B.lanes === 1 ? 0.6 : B.lanes === 2 ? 0.38 : 0.28);
const laneX = l => W * (l + 0.5) / B.lanes;
const X = (x, l) => laneX(VL(l || 0)) + (MS ? -x : x) * ROAD() * 0.33;
const SPR = () => W * (B.lanes === 1 ? 0.27 : B.lanes === 2 ? 0.21 : 0.17);
function draw() {
  ground();
  // 道
  for (let l = 0; l < B.lanes; l++) {
    const rx = laneX(l) - ROAD() / 2;
    const hot = drag && drag.lane === l;
    road(rx, ROAD());
    if (hot) { cx.fillStyle = 'rgba(255,240,200,.35)'; cx.fillRect(rx, 0, ROAD(), H); }
    if (drag) { cx.strokeStyle = hot ? '#fff' : 'rgba(255,255,255,.5)'; cx.setLineDash(hot ? [] : [6, 6]); cx.lineWidth = hot ? 3 : 2; cx.strokeRect(rx + 2, 2, ROAD() - 4, H - 4); cx.setLineDash([]); }
  }
  // 城の一撃が届く範囲(ゲージがたまっているとき)
  if (B.gauge[MS] >= STRIKE.charge) { cx.fillStyle = 'rgba(255,215,0,.16)'; for (let l = 0; l < B.lanes; l++) { const ry = Y(MS ? LANE - cutOf(l) - STRIKE.reach : cutOf(l) + STRIKE.reach); cx.fillRect(laneX(VL(l)) - ROAD() / 2, ry, ROAD(), H - ry); } }
  for (let l = 0; l < B.lanes; l++) flagDraw(l);
  for (let l = 0; l < B.lanes; l++) if (cutOf(l)) { bastion(l, 1 - MS, 1); bastion(l, MS, 0); }   // せり出した城(先にかいて、城の旗を見せる)
  castle(Y(homeP(1 - MS)), 1); castle(Y(homeP(MS)), 0);
  // キャラ(奥=上から順に)
  const us = B.units.slice().sort((a, b) => Y(a.p) - Y(b.p) || a.id - b.id);
  const now = performance.now() / 1000, vdt = Math.min(0.1, now - (VIZ.t || now)); VIZ.t = now;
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
    if (f.blast !== undefined) {
      const y0 = Y(FLAG.at - PERK.blastReach), y1 = Y(FLAG.at + PERK.blastReach);
      cx.fillStyle = 'rgba(255,200,40,.5)'; cx.fillRect(laneX(VL(f.l)) - ROAD() / 2, Math.min(y0, y1), ROAD(), Math.abs(y1 - y0));
    }
    if (f.spell) {   // 呪文の光
      const S = SPELLS[f.spell];
      if (f.spell === 'wind') { cx.fillStyle = 'rgba(140,235,140,.22)'; cx.fillRect(0, 0, W, H); }
      else {
        const lx = laneX(VL(f.l));
        cx.fillStyle = f.spell === 'bolt' ? 'rgba(255,250,180,.45)' : 'rgba(150,220,255,.45)'; cx.fillRect(lx - ROAD() / 2, 0, ROAD(), H);
        if (f.spell === 'bolt') {   // ジグザグの稲妻
          cx.strokeStyle = '#fff6a0'; cx.lineWidth = 3; cx.beginPath();
          for (let i = 0; i <= 10; i++) { const yy = TOP() + (BOT() - TOP()) * i / 10, xx = lx + (i % 2 ? 1 : -1) * ROAD() * 0.18; if (i) cx.lineTo(xx, yy); else cx.moveTo(xx, yy); }
          cx.stroke();
        }
      }
      if (S) { cx.font = `${Math.round(SPR() * 0.5)}px sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(S.icon, f.l >= 0 ? laneX(VL(f.l)) : W / 2, H / 2); cx.textBaseline = 'alphabetic'; }
    }
    if (f.strike !== undefined) {
      const s = f.strike, y0 = Y(homeP(s, f.l)), y1 = Y(s === 0 ? cutOf(f.l) + STRIKE.reach : LANE - cutOf(f.l) - STRIKE.reach);
      cx.fillStyle = 'rgba(255,200,40,.5)'; cx.fillRect(laneX(VL(f.l)) - ROAD() / 2, Math.min(y0, y1), ROAD(), Math.abs(y1 - y0));
    }
    cx.globalAlpha = 1;
  }
}
/* ---------- キャラの絵と動き(見た目だけ。戦場の計算には使わない) ----------
   - 自分のキャラは後ろ向き(img + '-b')、相手のキャラは前向き。後ろ向きの絵がないキャラは前向きのまま
   - 歩く: ぴょこぴょこ上下 + 少し左右にかたむく(おもちゃの歩き方) / 攻撃: 前に踏みこんで戻る(u.act)
   - やられた: 白く光って、少しうしろへ(u.hitT) / 倒れた: パタンと倒れて消える(VIZ.falls) */
const VIZ = { m: new Map(), falls: [], t: 0, white: new Map() };
let UNIT_H = 0.78;   // 人型キャラの背の高さ(道の幅に対する割合)
function backImg(key) { const im = img(key + '-b'); return im.complete && im.naturalWidth ? im : null; }
const BACK_KEYS = new Set(['knight', 'archer', 'sword', 'mage', 'lancer', 'cleric', 'golem', 'bard', 'merchant', 'engineer', 'shinobi', 'shinobi2', 'viking', 'viking2', 'viking3']);   // 後ろ向きの絵があるキャラ(テスト中)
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
function unitDraw(u, vdt) {
  const mine = u.side === MS;
  let im = img(u.img);
  if (mine && BACK_KEYS.has(u.img)) im = backImg(u.img) || im;
  const ok = im.complete && im.naturalWidth;
  const tall = ok && im.naturalHeight > im.naturalWidth * 0.75;   // 新しい人型の絵(前の顔だけの絵は 176×100 で横長)
  let w = SPR() * (u.d.size || 1), h = w * 100 / 176;
  if (tall) { h = SPR() * UNIT_H * (u.d.size || 1); w = h * im.naturalWidth / im.naturalHeight; }
  let v = VIZ.m.get(u.id);
  if (!v) { v = { lp: u.p, ph: Math.random() * 6, mv: 0 }; VIZ.m.set(u.id, v); }
  const moving = Math.abs(u.p - v.lp) > 1e-4; v.lp = u.p;
  v.mv = Math.max(0, Math.min(1, v.mv + (moving ? vdt * 8 : -vdt * 8)));   // 歩いている度合い(なめらかに)
  if (moving) v.ph += vdt * 13;
  const fwd = mine ? -1 : 1;   // 画面での前(自分は上へ進む)
  const atk = u.act > 0 ? Math.sin(Math.PI * (1 - u.act / 0.2)) : 0;   // 攻撃: 0 → 1 → 0
  const hit = u.hitT > 0 ? u.hitT / 0.12 : 0;
  const bob = tall ? -Math.abs(Math.sin(v.ph)) * h * 0.07 * v.mv : 0;
  const x = X(u.x, u.lane);
  const y = Y(u.p) + bob + fwd * atk * h * 0.16 - fwd * hit * h * 0.05;
  const rot = tall ? Math.sin(v.ph) * 0.07 * v.mv + (mine ? 1 : -1) * atk * 0.12 : 0;
  // 足もとの影: 自分は青、相手は赤
  cx.fillStyle = mine ? 'rgba(40,130,230,.55)' : 'rgba(220,40,40,.55)';
  cx.beginPath();
  if (tall) cx.ellipse(x, Y(u.p) + h * 0.46, w * 0.42 * (1 - 0.15 * Math.abs(Math.sin(v.ph)) * v.mv), h * 0.08, 0, 0, 7);
  else cx.ellipse(x - w * 0.08, y + h * 0.42, w * 0.26, h * 0.13, 0, 0, 7);
  cx.fill();
  if (u.slowT > 0) { cx.fillStyle = 'rgba(124,200,255,.35)'; cx.beginPath(); cx.ellipse(x, y, w * 0.3, h * 0.45, 0, 0, 7); cx.fill(); }
  if (B.wind[u.side] > 0) {   // 追い風: うしろに緑の線
    const bk = mine ? 1 : -1; cx.strokeStyle = 'rgba(140,235,140,.8)'; cx.lineWidth = 2;
    for (const dx of [-0.2, 0, 0.2]) { const yy = y + bk * h * (0.25 + Math.abs(dx)); cx.beginPath(); cx.moveTo(x + dx * w, yy); cx.lineTo(x + dx * w, yy + bk * h * 0.35); cx.stroke(); }
  }
  if (ok) {
    cx.save(); cx.translate(x, y + h * 0.5); cx.rotate(rot);   // 足もとを中心にかたむける
    cx.drawImage(im, -w / 2, -h, w, h);
    if (hit > 0) { cx.globalAlpha = Math.min(1, hit) * 0.85; cx.drawImage(whiteOf(im), -w / 2, -h, w, h); }
    cx.restore();
  }
  if (u.iceT > 0) {   // 氷: 水色の四角でつつむ
    const iw = Math.max(w * 0.75, SPR() * 0.3);
    cx.fillStyle = 'rgba(170,225,255,.5)'; cx.strokeStyle = 'rgba(235,250,255,.95)'; cx.lineWidth = 2;
    cx.fillRect(x - iw / 2, y - h * 0.5, iw, h); cx.strokeRect(x - iw / 2, y - h * 0.5, iw, h);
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
const FLAG_COL = { '-1': '#f2efe6', 0: '#3fa9f5', 1: '#e74c3c' };
function flagDraw(l) {
  const f = B.flags[l], x = laneX(VL(l)), y = Y(FLAG.at), s = SPR(), prog = MS ? -f.prog : f.prog;
  // 取り合う範囲
  cx.fillStyle = 'rgba(255,255,255,.08)'; cx.fillRect(x - ROAD() / 2, Y(FLAG.at + FLAG.zone), ROAD(), Y(FLAG.at - FLAG.zone) - Y(FLAG.at + FLAG.zone));
  // 旗ざお と 旗
  const px = x + ROAD() * 0.42, top = y - s * 0.55;
  cx.strokeStyle = '#4a3a2a'; cx.lineWidth = 2; cx.beginPath(); cx.moveTo(px, y + s * 0.1); cx.lineTo(px, top); cx.stroke();
  cx.fillStyle = FLAG_COL[f.own < 0 ? -1 : f.own === MS ? 0 : 1]; cx.strokeStyle = 'rgba(0,0,0,.45)'; cx.lineWidth = 1;
  cx.beginPath(); cx.moveTo(px, top); cx.lineTo(px - s * 0.38, top + s * 0.13); cx.lineTo(px, top + s * 0.26); cx.closePath(); cx.fill(); cx.stroke();
  // 旗の特典のしるし
  cx.font = `${Math.round(s * 0.2)}px sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(PERK_ICON[f.perk] || '', px - s * 0.2, top + s * 0.4); cx.textBaseline = 'alphabetic';
  // どちらにかたむいているか(青 = 自分、赤 = 相手)
  const w = ROAD() * 0.5, bx = x - w / 2, by = y + s * 0.16;
  cx.fillStyle = 'rgba(0,0,0,.4)'; cx.fillRect(bx, by, w, 4);
  if (prog > 0) { cx.fillStyle = '#3fa9f5'; cx.fillRect(x, by, w / 2 * prog, 4); }
  if (prog < 0) { cx.fillStyle = '#e74c3c'; cx.fillRect(x + w / 2 * prog, by, -w / 2 * prog, 4); }
}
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
/* ---------- 地面と城の絵(v=19〜。Gemini の絵を切り分けたもの) ---------- */
const FIELD_IMG = ['f-grass', 'f-road', 'f-tower-b', 'f-tower-r', 'f-wall-b', 'f-wall-r', 'f-brick-b', 'f-brick-r'];
const PROPS = ['tree1', 'tree2', 'rock1', 'rock2', 'rock3', 'flower1', 'flower2', 'flower3', 'flower4', 'stump1', 'stump2', 'bush1', 'bush2', 'bush3'].map(k => 'f-' + k);
FIELD_IMG.concat(PROPS).forEach(img);
const ready = im => im.complete && im.naturalWidth > 0;
const PAT = {};
/* くり返しのもよう。tile = 1枚の幅(画面の px)、ox・oy = もようの始まり */
function pat(key, tile, ox = 0, oy = 0) {
  const im = img(key);
  if (!ready(im)) return null;
  const p = PAT[key] || (PAT[key] = cx.createPattern(im, 'repeat'));
  const k = tile / im.naturalWidth;
  p.setTransform(new DOMMatrix([k, 0, 0, k, ox, oy]));
  return p;
}
/* 草地 + 飾り(道とかぶらない、すき間にだけ。並びは道の本数で決まる) */
let propsKey = '', propsList = [];
function ground() {
  const g = pat('f-grass', Math.max(48, W * 0.18));
  cx.fillStyle = g || '#6a8f5a'; cx.fillRect(0, 0, W, H);
  const key = W + 'x' + H + 'x' + B.lanes;
  if (key !== propsKey) { propsKey = key; propsList = makeProps(); }
  for (const p of propsList) {
    const im = img(p.k);
    if (!ready(im)) continue;
    const w = p.w, h = w * im.naturalHeight / im.naturalWidth;
    cx.drawImage(im, p.x - w / 2, p.y - h, w, h);
  }
}
function makeProps() {
  const rng = makeRng(777 + B.lanes), out = [];
  const gaps = [];   // 道と道のすき間(画面の左右のはしも)
  let prev = 0;
  for (let l = 0; l < B.lanes; l++) { const a = laneX(l) - ROAD() / 2; gaps.push([prev, a]); prev = a + ROAD(); }
  gaps.push([prev, W]);
  for (const [a, b] of gaps) {
    const gw = b - a;
    const big = gw > W * 0.12;     // 道1本のときの左右(広い)
    const w0 = big ? Math.min(W * 0.12, gw * 0.7) : Math.max(W * 0.06, gw + ROAD() * 0.12);
    const n = Math.round((BOT() - TOP()) / (w0 * (big ? 1.5 : 2.2)));
    for (let i = 0; i < n; i++) {
      if (!big && rng() < 0.35) continue;
      const pool = big ? PROPS : PROPS.filter(k => /flower|bush|rock/.test(k));
      const k = pool[Math.floor(rng() * pool.length)];
      const w = w0 * (/tree/.test(k) ? 1.15 : /flower|bush/.test(k) ? 0.75 : 0.85) * (0.85 + rng() * 0.3);
      const x = big ? a + w / 2 + rng() * Math.max(0, gw - w) : (a + b) / 2 + (rng() - 0.5) * gw * 0.3;
      const y = TOP() + w * 0.8 + (i + 0.2 + rng() * 0.6) * ((BOT() - TOP() - w * 1.6) / n);
      out.push({ k, x, y, w });
    }
  }
  return out.sort((p, q) => p.y - q.y);
}
/* 土の道: 道の太さに合わせて、たてにしきつめる */
function road(rx, w) {
  const im = img('f-road');
  if (!ready(im)) { cx.fillStyle = '#c9a66b'; cx.fillRect(rx, 0, w, H); return; }
  for (let y = 0; y < H; y += w) cx.drawImage(im, rx, y, w, w);
  cx.fillStyle = 'rgba(255,235,200,.14)'; cx.fillRect(rx, 0, w, H);   // 少し明るく(キャラを見やすく)
  cx.fillStyle = 'rgba(0,0,0,.18)'; cx.fillRect(rx, 0, 2, H); cx.fillRect(rx + w - 2, 0, 2, H);
}
/* 城壁を横にならべる(x から w のはばで。top = 上のはし、h = 高さ) */
function wallStrip(c, x, top, w, h) {
  const im = img('f-wall-' + c);
  if (!ready(im)) { cx.fillStyle = c === 'r' ? '#5a1e1e' : '#3d4f6b'; cx.fillRect(x, top, w, h); return; }
  const tw = h * im.naturalWidth / im.naturalHeight;
  for (let i = 0; i * tw < w; i++) {
    const dw = Math.min(tw, w - i * tw);
    cx.drawImage(im, 0, 0, im.naturalWidth * dw / tw, im.naturalHeight, x + i * tw, top, dw, h);
  }
}
/* せり出した城(短い道): その道の幅だけ、城の正面が前に出る。本体の城壁はそこだけ切り、先っぽまでレンガで埋めて、先っぽに城壁と門の塔 */
const FORT_W = () => ROAD() * 0.95;
const castleTop = (y, side) => (side ? y - H * 0.07 * 1.05 : y - H * 0.07 * 0.05);
function bastion(l, sd, look) {
  const c = look ? 'r' : 'b', x = laneX(VL(l)), h = H * 0.07, ww = FORT_W();
  const ct = castleTop(Y(homeP(sd)), look), y1 = Y(homeP(sd, l));
  // 本体の城壁があった所から、先っぽまで
  const a = look ? ct : y1, b = look ? y1 : ct + h;
  const p = pat('f-brick-' + c, h * 0.6, x - ww / 2, a);
  cx.fillStyle = p || (look ? '#5a1e1e' : '#3d4f6b');
  cx.fillRect(x - ww / 2, a, ww, b - a);
  cx.fillStyle = 'rgba(0,0,0,.85)'; cx.fillRect(x - ww / 2 - 1.5, a, 1.5, b - a); cx.fillRect(x + ww / 2, a, 1.5, b - a);
  // 先っぽの城壁と門の塔(凸凹が相手のほうを向く)
  const wh = h * 0.8, wtop = look ? y1 - wh : y1 - wh * 0.2;
  wallStrip(c, x - ww / 2, wtop, ww, wh);
  const im = img('f-tower-' + c);
  if (ready(im)) {
    const th = h * 1.5, tw = th * im.naturalWidth / im.naturalHeight;
    cx.drawImage(im, x - tw / 2, wtop + wh - th, tw, th);
  }
}
function castle(y, side) {
  const c = side ? 'r' : 'b';
  const w = B.lanes === 1 ? W * 0.5 : W * 0.86, h = H * 0.07, x = W / 2 - w / 2, top = castleTop(y, side);
  // 城壁。せり出した道のところは切る
  const cuts = [];
  for (let l = 0; l < B.lanes; l++) if (cutOf(l)) { const cx0 = laneX(VL(l)); cuts.push([cx0 - FORT_W() / 2, cx0 + FORT_W() / 2]); }
  cuts.sort((p, q) => p[0] - q[0]);
  let from = x;
  for (const [a, b] of cuts) { if (a > from) wallStrip(c, from, top, Math.min(a, x + w) - from, h); from = Math.max(from, b); }
  if (from < x + w) wallStrip(c, from, top, x + w - from, h);
  // 真ん中に門の塔(下を城壁にそろえる)。真ん中の道がせり出しているときは、先っぽの塔があるので立てない
  const mid = cuts.some(([a, b]) => a < W / 2 && W / 2 < b);
  const im = img('f-tower-' + c);
  if (ready(im) && !mid) {
    const th = h * 1.75, tw = th * im.naturalWidth / im.naturalHeight;
    cx.drawImage(im, W / 2 - tw / 2, top + h - th, tw, th);
  }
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
  return B.forfeit ? (ME >= 0 && B.pl[ME].out ? T('接続が切れていた') : T('相手がいなくなった')) : B.castle[1 - MS] <= 0 ? T('相手の城を落とした！') : B.castle[MS] <= 0 ? T('城を落とされた…') : T('時間切れ。城のHPでくらべた');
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
const teamImgs = side => B.pl.map((P, i) => P.side !== side ? '' : `<span class="tm">${P.deck.map(k => `<img src="${imgSrc(UNITS[k].stats[lvOf(i, k) - 1].img)}" alt="">`).join('')}${P.spell ? `<b class="spi">${SPELLS[P.spell].icon}</b>` : ''}</span>`).join('');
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
  app.innerHTML = `
  <h1 class="title">${esc(ttl)}</h1>
  <div class="card">
    ${spec ? '' : `<div>${why}</div>`}
    <div class="dim">${esc(sideName(MS))} ${Math.ceil(B.castle[MS])} / ${esc(sideName(1 - MS))} ${Math.ceil(B.castle[1 - MS])}</div>
    <div class="dim">${T('時間 {m}分{s}秒・倒した敵 {k}', { m: Math.floor(s / 60), s: s % 60, k: B.kills[MS] })}</div>
    <div class="vsrow"><span class="dim small">${esc(sideName(MS))}</span><div class="team">${teamImgs(MS)}</div></div>
    <div class="vsrow"><span class="dim small">${esc(sideName(1 - MS))}</span><div class="team foe">${teamImgs(1 - MS)}</div></div>
  </div>
  ${B.online ? netEndButtons() : `<button id="again" class="wide">${T('同じキャラでもう一回')}</button>
  <button id="re" class="sub">${T('キャラを選びなおす')}</button>
  <button id="hm2" class="sub">${T('ホームへ')}</button>`}`;
  if (B.online) return netEndInit();
  $('again').onclick = () => play(); $('re').onclick = () => draft(); $('hm2').onclick = home;
}

/* テスト用(ブラウザのコンソールから: __br.B など) */
window.__br = { get B() { return B }, sim, spawn, strike, cast, setSpell(k) { spell = k }, newBattle, setPicks(p) { picks = p }, setCpu(l) { cpuLevel = l }, setLanes(n) { laneCount = n }, levelUp, play, get ME() { return ME }, get MS() { return MS } };
