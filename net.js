/* BANNER RAID オンライン対戦(v=13〜: 8人まで。フロア式・トーナメント・チーム戦)。game.js のあとに読む。最後にホーム画面を出す。
   Firebase は Labyrinth・お絵描きと同じプロジェクト(labyrinth-game-bc5aa)。場所は br-rooms/{部屋コード}。

   部屋のデータ:
   meta      { state: 'lobby' | 'play', mode: 'floor' | 'tour' | 'team', lanes, round, champ }
   players/{uid}  { name, joined, seat: 'A'〜'D' + '0'/'1'(フロア式の席), team: 0 / 1(チーム戦) }   … 回線が切れたら消える
   games/{gid}    { round, seed, lanes, s0: "uid,uid", s1: "uid,uid", label, tr(トーナメントの何回戦), result: 'w0' | 'w1' | 'd' }
   picks/{gid}/{uid}   "sword,archer,knight,cleric|bolt"(| のあとは呪文。v=27)
   tour/{tr}           "uid,uid,uid,,..."(2人ずつ組。'' は不戦勝)
   cmds/{gid}/{push}   操作 { p: プレイヤー番号, t: コマ, a: 's'出撃 / 'u'強化 / 'x'城の一撃 / 'm'呪文(v=27), k, l, n }
   fr/{gid}/{p}        フロンティア
   hash/{gid}/{p}/{コマ}

   同じ戦場にするしくみ(1試合の中):
   - 戦場の計算(sim)は、出ている人も観戦している人も同じものを同じコマ数だけ進める。ランダムは試合ごとの同じ種(seed)。
   - 操作は、押したコマ + DELAY のコマで、みんな同時に実行する。
   - 出ている人はそれぞれ fr(「このコマまでは、もう新しい操作を出さない」という約束)を書く。
     全員の fr のいちばん小さいコマより先へは進まない(待つ)。部屋からいなくなった人の fr は数えない。
   - 150コマごとに、城のHP・キャラの数・コインを hash に書いてくらべる。

   接続が切れたとき(v=25。全ゲーム共通のルール「60秒待つ」):
   - 切れたら players/{uid}/gone に切れた時刻が入る(onDisconnect)。部屋からは消さない(席・チーム・ホストはそのまま)。
     つながり直したら gone を消す。60秒(GONE_WAIT)たっても戻らない人は、いない人として数える(NET.players に入れない)。
   - 試合中: 切れた人の fr が進まないので、みんなの戦場が止まって待つ。60秒すぎたら(か、自分で部屋を出たら)、
     試合に残っている人のうち番号がいちばん小さい人が、操作 a:'g'(その人を外す)を送る。
     外すコマは「その人の最後の fr + 24」なので、まだだれもそこまで進んでいない → みんな同じコマで外れる。
     外れた人の、その fr より先の操作は使わない。陣営が全員外れたら、残ったほうの勝ち。外れた人は、その試合は観戦になる。
   - 60秒以内に戻ったら(読み直しても)、cmds を最初から早送りでやり直して追いつき、続きから遊ぶ。
   - キャラ選び中に60秒戻らない人は、ホストが試合から外す。陣営が空になったら、相手の不戦勝。
   - 読み直したら、前の部屋に自動で入り直す(br-in)。部屋コード(br-room)は出たあとも残す。 */

const DELAY = 12;        // 操作は 12コマ(0.4秒)あとに実行する
const FR_EVERY = 3;      // fr は 3コマごとに書く
const HASH_EVERY = 150;  // 5秒ごとに、ずれていないか確かめる
const MAX_PLAYERS = 8;
const FLOORS = ['A', 'B', 'C', 'D'];
const GONE_WAIT = window.BR_GONE_WAIT || 60000;   // 接続が切れた人を待つ時間(全ゲーム共通。テストでは短くできる)

const NET = { db: null, uid: null, code: null, ref: null, got: {}, meta: null, raw: {}, players: {}, games: {}, picks: {}, tour: {}, off: 0, tm: 0,
  gid: null, watch: false, slots: [], me: -1, cmds: {}, fr: {}, sentFr: -1, seq: 0, pend: {}, hashes: {}, wait: 0, desync: false, leaving: false, outGames: new Set() };
const srvNow = () => Date.now() + (NET.off || 0);
const TS = () => firebase.database.ServerValue.TIMESTAMP;
/* 部屋にいる人(切れて60秒すぎた人は入れない。自分はいつも入れる) */
const isHere = (id, p) => !!(p && p.name && (id === NET.uid || !p.gone || srvNow() - p.gone < GONE_WAIT));
/* つながっている人(切れている人は入れない) */
const isLive = id => !!(NET.raw[id] && NET.raw[id].name && (id === NET.uid || !NET.raw[id].gone));
function netFilter() {
  NET.players = Object.fromEntries(Object.entries(NET.raw || {}).filter(([id, p]) => isHere(id, p)));
  return Object.entries(NET.players).map(([id, p]) => id + (p.gone ? '!' : '')).sort().join(',');
}
let myName = LS.get('br-name') || '';
let netScreen = '';

/* ---------- つなぐ(はじめて「オンライン対戦」を押したときだけ) ---------- */
function netInit() {
  if (NET.db) return Promise.resolve(true);
  if (typeof firebase === 'undefined' || typeof firebaseConfig === 'undefined') return Promise.resolve(false);
  try {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    /* App Check: このサイトから来たアクセスだと証明する(失敗してもゲームは続ける) */
    try { firebase.appCheck().activate(new firebase.appCheck.ReCaptchaEnterpriseProvider('6LfFffwtAAAAAKMoDAtqJDlgLK720RWBuBENti2t'), true); } catch (e) { console.warn('App Check', e); }
    NET.db = firebase.database();
  } catch (e) { console.warn(e); return Promise.resolve(false); }
  /* 見えない匿名ログイン。uid をそのままプレイヤーの ID にする(ルールで「自分の場所しか書けない」をチェック) */
  return new Promise(res => {
    let done = false; const fin = ok => { if (!done) { done = true; res(ok); } };
    try { firebase.auth().signInAnonymously().then(c => { NET.uid = c.user.uid; fin(true); }).catch(e => { console.warn(e); fin(false); }); } catch (e) { fin(false); }
    setTimeout(() => fin(!!NET.uid), 8000);
  });
}

/* ---------- 画面: オンラインのホーム ---------- */
function netHome(err) {
  stopLoop(); netScreen = 'home'; guardRoom(false);
  app.innerHTML = `
  <h1 class="title">BANNER RAID</h1>
  <div class="dim">${T('オンライン対戦(8人まで)')}</div>
  <div class="card">
    <input id="nm" maxlength="8" placeholder="${T('なまえ')}" value="${esc(myName)}">
    <button id="mk" class="wide">${T('部屋を作る')}</button>
    <hr>
    <input id="cd" inputmode="numeric" maxlength="4" placeholder="${T('部屋コード(4けた)')}" value="${esc(LS.get('br-room') || '')}">
    <button id="jn" class="wide sub">${T('入室する')}</button>
    <div class="err" id="er">${err ? esc(err) : ''}</div>
  </div>
  <button id="back" class="sub">${T('もどる')}</button>`;
  $('mk').onclick = () => netEnter(null);
  $('jn').onclick = () => netEnter($('cd').value.trim());
  $('back').onclick = home;
}

async function netEnter(code) {
  LS.set('br-in', '');   // 入れたら、もう一度 '1' にする(入れなかった部屋に、読み直すたびに入ろうとしないように)
  const nm = $('nm').value.trim();
  if (!nm) { $('er').textContent = T('なまえを入れてね'); return; }
  if (code !== null && !/^\d{4}$/.test(code)) { $('er').textContent = T('部屋コードは4けたの数字だよ'); return; }
  myName = nm; LS.set('br-name', nm);
  $('er').textContent = T('接続中…');
  if (!(await netInit()) || !NET.uid) { $('er').textContent = T('つながりませんでした。もう一度ためしてね'); return; }
  try {
    const rooms = NET.db.ref('br-rooms');
    if (code === null) {
      for (let i = 0; i < 20; i++) { code = String(1000 + Math.floor(Math.random() * 9000)); if (!(await rooms.child(code).get()).exists()) break; }
      await rooms.child(code + '/meta').set({ state: 'lobby', mode: LS.get('br-mode') || 'floor', lanes: laneCount, round: 0, created: firebase.database.ServerValue.TIMESTAMP });
    } else {
      const meta = (await rooms.child(code + '/meta').get()).val();
      if (!meta) { $('er').textContent = T('部屋がありません'); return; }
      const ps = (await rooms.child(code + '/players').get()).val() || {};
      if (!ps[NET.uid] && Object.keys(ps).filter(id => isHere(id, ps[id])).length >= MAX_PLAYERS) { $('er').textContent = T('満員です'); return; }
    }
    NET.code = code; NET.ref = rooms.child(code);
    const me = NET.ref.child('players/' + NET.uid);
    const old = (await me.get()).val();
    // 60秒以内に戻ったら、席・チーム・入った順(ホスト)はそのまま。60秒すぎていたら、新しく入った人と同じ
    const keep = old && old.name && !(old.gone && Date.now() - old.gone >= GONE_WAIT);
    await me.update(keep ? { name: myName, gone: null } : { name: myName, joined: TS(), gone: null, seat: null, team: null });
    me.onDisconnect().update({ gone: TS() });
    LS.set('br-room', code); LS.set('br-in', '1');
    netListen();
  } catch (e) { console.warn(e); $('er').textContent = T('つながりませんでした。もう一度ためしてね'); }
}

/* 部屋を見はる(5つとも最初の値が届いてから画面を決める) */
const NET_PARTS = ['meta', 'players', 'games', 'picks', 'tour'];
function netListen() {
  NET.leaving = false; NET.got = {};
  for (const c of NET_PARTS) NET.ref.child(c).on('value', s => {
    if (c === 'players') { NET.raw = s.val() || {}; NET.pkey = netFilter(); } else NET[c] = s.val() || (c === 'meta' ? null : {});
    NET.got[c] = 1; netRoute();
  });
  // つながり直したら「切れた」を消して、切れたときの書きこみをもう一度たのむ
  NET.db.ref('.info/connected').on('value', s => {
    if (s.val() !== true) { NET.offAt = NET.offAt || Date.now(); return; }
    const long = NET.offAt && Date.now() - NET.offAt >= GONE_WAIT; NET.offAt = 0;
    if (!NET.ref || NET.leaving) return;
    const me = NET.ref.child('players/' + NET.uid);
    me.onDisconnect().update({ gone: TS() });
    if (!NET.raw[NET.uid]) return;
    // 60秒すぎてから戻ったら、新しく入った人と同じ(席・チームは空ける。ホストは今のホストのまま)
    me.update(long ? { gone: null, joined: TS(), seat: null, team: null } : { gone: null });
  });
  NET.db.ref('.info/serverTimeOffset').on('value', s => { NET.off = s.val() || 0; });
  // 時間がたって「60秒すぎた人」が出たら、画面を作りなおす。ホストは、キャラ選びで戻らない人を外す
  clearInterval(NET.tm);
  NET.tm = setInterval(() => {
    if (!NET.ref || NET.leaving) return;
    const k = netFilter();
    if (k !== NET.pkey) { NET.pkey = k; netRoute(); }
    if (NET.got.games && netIsHost()) netHostCheck();
  }, 1000);
}
function netUnlisten() {
  clearInterval(NET.tm); NET.tm = 0;
  if (NET.db) { NET.db.ref('.info/connected').off(); NET.db.ref('.info/serverTimeOffset').off(); }
  if (!NET.ref) return;
  for (const c of NET_PARTS) NET.ref.child(c).off();
  netBattleOff();
}

/* ---------- 部屋の人 ---------- */
function netOrder() {
  return Object.entries(NET.players).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0) || (a[0] < b[0] ? -1 : 1)).map(e => e[0]);
}
const netIsHost = () => netOrder()[0] === NET.uid;
const pname = id => (NET.players[id] ? NET.players[id].name : (NET.names && NET.names[id]) || T('いなくなった人'));
const gameSides = g => [g.s0 ? String(g.s0).split(',') : [], g.s1 ? String(g.s1).split(',') : []];
const gameSlots = g => { const [a, b] = gameSides(g); return a.map(id => ({ id, side: 0 })).concat(b.map(id => ({ id, side: 1 }))); };
/* 陣営の名前(チームなら「青チーム」、1人ならその人の名前) */
function netSideName(sd) {
  const g = NET.games[NET.gid]; if (!g) return sd ? T('相手') : T('自分');
  const ids = gameSides(g)[sd];
  if (ids.length > 1) return sd === 0 ? T('青チーム') : T('赤チーム');
  return ids[0] ? pname(ids[0]) : '?';
}
function netCurGames() {
  const r = NET.meta ? NET.meta.round : 0;
  return Object.entries(NET.games).filter(([, g]) => g.round === r).sort((a, b) => (a[1].tr || 0) - (b[1].tr || 0) || (a[0] < b[0] ? -1 : 1));
}
/* 自分が出る、まだ終わっていない試合 */
function netMyGame() {
  for (const [gid, g] of netCurGames()) {
    const i = gameSlots(g).findIndex(s => s.id === NET.uid);
    if (g.result || i < 0) continue;
    if (NET.outGames.has(gid) || (g.out && g.out[i] !== undefined && g.out[i] !== null)) continue;   // 切れて外された試合は、観戦だけ
    return gid;
  }
  return null;
}
/* 名前のあとに「(切断中)」 */
const pnameG = id => pname(id) + (NET.players[id] && NET.players[id].gone ? ' ' + T('(切断中)') : '');
const allPicked = gid => gameSlots(NET.games[gid]).every(s => NET.picks[gid] && NET.picks[gid][s.id]);

/* ---------- 部屋の状態で画面を切りかえる ---------- */
function netRoute() {
  if (NET.leaving || !NET.ref || NET_PARTS.some(c => !NET.got[c])) return;
  const m = NET.meta;
  if (!m) { netCleanup(); return netHome(T('部屋が閉じました')); }
  if (!NET.players[NET.uid]) { netCleanup(); return netHome(T('部屋から外れました')); }
  NET.names = Object.assign(NET.names || {}, Object.fromEntries(Object.entries(NET.players).map(([id, p]) => [id, p.name])));
  // 観戦中に自分の次の試合ができたら、観戦をやめてそちらへ
  if (netScreen === 'watch' && netMyGame()) netStopWatch(true);
  // 対戦中・観戦中
  if (B && B.online && NET.gid && !B.over && (netScreen === 'play' || netScreen === 'watch')) return;   // いなくなった人は netDropCheck で外す
  // 試合が終わって「〇〇 WIN!」を出しているあいだは、ほかの画面に切りかえない(結果の画面に進むと netScreen = 'end')
  if (B && B.online && B.over && (netScreen === 'play' || netScreen === 'watch')) return;
  if (netScreen === 'end') return;   // 結果の画面は「つづける」を押すまでそのまま
  if (m.state === 'lobby') return netLobby();
  // 試合の進行(ホスト): トーナメントの次の回戦・優勝
  if (netIsHost()) netHostTick();
  const gid = netMyGame();
  if (gid) {
    if (!(NET.picks[gid] && NET.picks[gid][NET.uid])) { if (netScreen !== 'pick:' + gid) netPickScreen(gid); return; }
    if (allPicked(gid)) return netStart(gid, false);
    return netMenu(T('ほかの人がキャラを選ぶのを待っています…'));
  }
  netMenu();
}

/* キャラ選び中にいなくなった人(60秒すぎた・部屋を出た)を、ホストが試合から外す。陣営が空になったら相手の不戦勝。
   まだ選んでいない人だけ外す(選んだ人がいなくなったら、試合が始まってから netDropCheck で外す)。
   だれかが選び終わっていないうちは、まだだれも試合を始めていないので、組を書きかえてもずれない */
function netHostCheck() {
  const m = NET.meta;
  if (!m || m.state !== 'play') return;
  for (const [gid, g] of netCurGames()) {
    if (g.result || allPicked(gid)) continue;
    const pk = NET.picks[gid] || {}, away = id => !NET.players[id] && !pk[id];
    const sides = gameSides(g);
    if (!sides.some(ids => ids.some(away))) continue;
    const ns = sides.map(ids => ids.filter(id => !away(id)));
    const up = ns[0].length && ns[1].length ? { s0: ns[0].join(','), s1: ns[1].join(',') }
      : { result: ns[0].length ? 'w0' : ns[1].length ? 'w1' : 'd', ff: true };
    NET.ref.child('games/' + gid).update(up).catch(e => console.warn('外す', e));
  }
}

/* ---------- 画面: 待ちあい ---------- */
const MODE_NAME = { floor: 'フロア式', tour: 'トーナメント', team: 'チーム戦' };
const MODE_NOTE = { floor: 'A〜Dのフロアに2人ずつ座ると、そろったフロアがいっせいに始まる(座らない人は観戦)', tour: '入っている人で、くじびきのトーナメント。負けた人は観戦', team: '青と赤に分かれて戦う。城・城の一撃・旗はチームで共有。コインと4体は1人ずつ' };
function netLobby() {
  netScreen = 'lobby'; stopLoop(); guardRoom(true);
  const order = netOrder(), host = netIsHost(), m = NET.meta, mode = m.mode || 'floor', me = NET.players[NET.uid];
  const modes = Object.keys(MODE_NAME).map(k => `<button class="sub mini ${k === mode ? 'on' : ''}" data-md="${k}" ${host ? '' : 'disabled'}>${T(MODE_NAME[k])}</button>`).join('');
  const ln = [1, 2, 3].map(n => `<button class="sub mini ${n === m.lanes ? 'on' : ''}" data-ln="${n}" ${host ? '' : 'disabled'}>${T('{n}本', { n })}</button>`).join('');
  const tag = id => `<span class="pl ${id === NET.uid ? 'me' : ''}">${id === order[0] ? '👑 ' : ''}${esc(pnameG(id))}</span>`;
  let body = '', ready = false;
  if (mode === 'floor') {
    const full = FLOORS.filter(f => [0, 1].every(i => order.some(id => NET.players[id].seat === f + i)));
    ready = full.length > 0;
    body = `<div class="floors">${FLOORS.map(f => `<div class="floor"><b>${f}</b>${[0, 1].map(i => {
      const id = order.find(x => NET.players[x].seat === f + i);
      return `<button class="seat ${id ? 'taken' : ''} ${id === NET.uid ? 'mine' : ''}" data-seat="${f}${i}" ${id && id !== NET.uid ? 'disabled' : ''}>${id ? esc(pnameG(id)) : T('座る')}</button>`;
    }).join('<span class="vs">VS</span>')}</div>`).join('')}</div>
    <div class="dim small">${T('座っていない人')}: ${order.filter(id => !NET.players[id].seat).map(id => esc(pnameG(id))).join('、') || '-'}</div>`;
  } else if (mode === 'team') {
    const t = [0, 1].map(n => order.filter(id => NET.players[id].team === n));
    ready = t[0].length > 0 && t[1].length > 0;
    body = `<div class="teams">${[0, 1].map(n => `<div class="teamcol t${n}"><b>${n ? T('赤チーム') : T('青チーム')}</b>${t[n].map(tag).join('')}<button class="sub mini" data-team="${n}">${me.team === n ? T('ぬける') : T('入る')}</button></div>`).join('')}</div>
    <div class="dim small">${T('チームに入っていない人')}: ${order.filter(id => NET.players[id].team !== 0 && NET.players[id].team !== 1).map(id => esc(pnameG(id))).join('、') || '-'}</div>`;
  } else {
    ready = order.length >= 2;
    body = `<div class="card">${order.map(tag).join('')}</div>`;
  }
  app.innerHTML = `
  <h1>${T('部屋コード')}</h1>
  <div class="code">${esc(NET.code)}</div>
  <div class="dim small">${T('このコードを教えてね(8人まで)')}・${order.length}/${MAX_PLAYERS}</div>
  <div class="seg">${modes}</div>
  <div class="dim small">${T(MODE_NOTE[mode])}</div>
  ${mode === 'tour' ? '' : `<div class="dim small">${T('入っている人')}: ${order.map(tag).join('')}</div>`}
  ${body}
  <div class="seg"><span class="dim small">${T('道の数')}</span> ${ln}</div>
  ${host ? `<button id="st" class="wide" ${ready ? '' : 'disabled'}>${T('はじめる(キャラ選びへ)')}</button>` : `<div class="dim">${T('ホストが「はじめる」を押すのを待っています')}</div>`}
  <button id="lv" class="sub">${T('部屋を出る')}</button>`;
  if (host) {
    app.querySelectorAll('[data-md]').forEach(b => b.onclick = () => { LS.set('br-mode', b.dataset.md); NET.ref.child('meta/mode').set(b.dataset.md); });
    app.querySelectorAll('[data-ln]').forEach(b => b.onclick = () => { laneCount = +b.dataset.ln; LS.set('br-lanes', laneCount); NET.ref.child('meta/lanes').set(laneCount); });
    $('st').onclick = netHostStart;
  }
  app.querySelectorAll('[data-seat]').forEach(b => b.onclick = () => NET.ref.child('players/' + NET.uid + '/seat').set(me.seat === b.dataset.seat ? null : b.dataset.seat));
  app.querySelectorAll('[data-team]').forEach(b => b.onclick = () => NET.ref.child('players/' + NET.uid + '/team').set(me.team === +b.dataset.team ? null : +b.dataset.team));
  $('lv').onclick = netLeave;
}

/* ホストが「はじめる」: 遊び方ごとに試合を作る */
function netHostStart() {
  const m = NET.meta, order = netOrder(), r = (m.round || 0) + 1, lanes = m.lanes || 2, mode = m.mode || 'floor';
  const seed = () => Math.floor(Math.random() * 0x7fffffff) | 1;
  /* games・tour は、前の回のものを消して新しいものに入れかえるので、まるごと1つの値として書く。
     (本物の Firebase は、1回の update で「games: null」と「games/r1A」のような親と子を同時に書くとエラーになる。v=23 で直した) */
  const games = {}, tour = {};
  if (mode === 'floor') {
    for (const f of FLOORS) {
      const a = order.find(id => NET.players[id].seat === f + '0'), b = order.find(id => NET.players[id].seat === f + '1');
      if (a && b) games['r' + r + f] = { round: r, seed: seed(), lanes, s0: a, s1: b, label: f };
    }
  } else if (mode === 'team') {
    const t = [0, 1].map(n => order.filter(id => NET.players[id].team === n));
    games['r' + r + 'T'] = { round: r, seed: seed(), lanes, s0: t[0].join(','), s1: t[1].join(','), label: 'T' };
  } else {
    // トーナメント: くじびき。2の何乗かにそろえて、足りないぶんは不戦勝('')。組は (i, size/2+i) にして、不戦勝が1つの組に固まらないようにする
    const ids = order.slice().sort(() => Math.random() - 0.5);
    let size = 2; while (size < ids.length) size *= 2;
    const pairs = []; for (let i = 0; i < size / 2; i++) pairs.push(ids[i] || '', ids[size / 2 + i] || '');
    tour[1] = pairs.join(',');
    for (const [k, g] of Object.entries(netTourGames(r, 1, pairs, lanes))) games[k.slice('games/'.length)] = g;
  }
  const up = { 'meta/state': 'play', 'meta/round': r, 'meta/champ': null, games, tour: Object.keys(tour).length ? tour : null, picks: null, cmds: null, fr: null, hash: null };
  NET.ref.update(up).catch(e => console.warn('はじめる', e));
}
function netTourGames(r, tr, pairs, lanes) {
  const up = {};
  for (let i = 0; i < pairs.length; i += 2) if (pairs[i] && pairs[i + 1]) up['games/r' + r + 't' + tr + '_' + (i / 2)] = { round: r, seed: Math.floor(Math.random() * 0x7fffffff) | 1, lanes, s0: pairs[i], s1: pairs[i + 1], label: tr + '-' + (i / 2 + 1), tr };
  return up;
}
/* トーナメントの勝ち上がり(ホストだけ): その回戦が全部終わったら、次の回戦を作る */
function netHostTick() {
  const m = NET.meta;
  if (m.mode !== 'tour' || m.champ || m.state !== 'play') return;
  const trs = Object.keys(NET.tour).map(Number).sort((a, b) => a - b), tr = trs[trs.length - 1];
  if (!tr) return;
  const pairs = String(NET.tour[tr]).split(',');
  const win = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i], b = pairs[i + 1];
    if (!a || !b) { win.push(a || b || ''); continue; }
    const g = NET.games['r' + m.round + 't' + tr + '_' + (i / 2)];
    if (!g || !g.result) return;   // まだ終わっていない試合がある
    win.push(netWinnerIds(g)[0]);
  }
  const alive = win.filter(Boolean);
  if (alive.length <= 1) { NET.ref.child('meta/champ').set(alive[0] || 'none'); return; }
  if (NET.tour[tr + 1]) return;
  NET.ref.update(Object.assign({ ['tour/' + (tr + 1)]: win.join(',') }, netTourGames(m.round, tr + 1, win, m.lanes || 2)));
}
/* 勝った陣営の人(引き分けは、試合の種で決める) */
function netWinnerIds(g) {
  const sides = gameSides(g);
  if (g.result === 'w0') return sides[0];
  if (g.result === 'w1') return sides[1];
  return sides[(g.seed || 0) % 2];
}

/* ---------- キャラ選び ---------- */
const netLabel = g => (g.tr ? T('{n}回戦', { n: g.tr }) : g.label === 'T' ? T('チーム戦') : T('{f}フロア', { f: g.label }));
function netPickScreen(gid) {
  netScreen = 'pick:' + gid;
  const g = NET.games[gid], sides = gameSides(g), mySide = sides[0].includes(NET.uid) ? 0 : 1;
  const foes = sides[1 - mySide].map(pname).join('・');
  draft({ note: T('{label} ・ 相手: {foes} ・ 道は{n}本', { label: netLabel(g), foes, n: g.lanes }), done: (p, sp) => NET.ref.child('picks/' + gid + '/' + NET.uid).set(p.join(',') + '|' + sp) });
}

/* ---------- 試合の一覧(観戦・待つ人) ---------- */
function netMenu(msg) {
  const m = NET.meta, host = netIsHost(), games = netCurGames();
  const key = 'menu:' + JSON.stringify([msg, m, games.map(([id, g]) => [id, g.result, allPicked(id)]), NET.tour, NET.pkey]);
  if (netScreen === key) return;
  netScreen = key; stopLoop(); guardRoom(true);
  const status = (id, g) => g.result ? T('{name} の勝ち', { name: netWinnerIds(g).map(pname).join('・') }) + (g.result === 'd' ? T('(引き分け)') : '') + (g.ff ? T('(不戦勝)') : '') : allPicked(id) ? T('対戦中') : T('キャラ選び中');
  const vs = g => gameSides(g).map(ids => ids.map(pnameG).map(esc).join('・')).join(' <span class="vs">VS</span> ');
  const list = games.map(([id, g]) => `<div class="gm ${g.result ? 'done' : ''}"><div><b>${esc(netLabel(g))}</b> ${vs(g)}</div><div class="dim small">${status(id, g)}</div>${!g.result && allPicked(id) ? `<button class="sub mini" data-watch="${id}">${T('観戦する')}</button>` : ''}</div>`).join('');
  const allDone = games.every(([, g]) => g.result) && (m.mode !== 'tour' || !!m.champ);
  let tour = '';
  if (m.mode === 'tour') {
    const trs = Object.keys(NET.tour).map(Number).sort((a, b) => a - b);
    tour = `<div class="card left small">${trs.map(tr => { const ps = String(NET.tour[tr]).split(','), out = []; for (let i = 0; i < ps.length; i += 2) out.push(`${ps[i] ? esc(pname(ps[i])) : T('不戦勝')} vs ${ps[i + 1] ? esc(pname(ps[i + 1])) : T('不戦勝')}`); return `<div><b>${T('{n}回戦', { n: tr })}</b> ${out.join(' / ')}</div>`; }).join('')}</div>`;
  }
  const champ = m.mode === 'tour' && m.champ && m.champ !== 'none' ? `<div class="champ">👑 ${T('優勝: {name}', { name: esc(pname(m.champ)) })}</div>` : '';
  app.innerHTML = `
  <h1>${T(MODE_NAME[m.mode || 'floor'])}</h1>
  ${champ}
  ${msg ? `<div class="card">${esc(msg)}</div>` : ''}
  ${tour}
  <div class="gms">${list || `<div class="dim">${T('試合はありません')}</div>`}</div>
  ${host ? `<button id="lobby" class="wide ${allDone ? '' : 'sub'}">${T('待ちあいへ(みんな)')}</button>${allDone ? '' : `<div class="dim small">${T('まだ終わっていない試合があります')}</div>`}` : `<div class="dim small">${allDone ? T('ホストが待ちあいにもどすのを待っています') : ''}</div>`}
  <button id="lv" class="sub">${T('部屋を出る')}</button>`;
  app.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => netStart(b.dataset.watch, true));
  if ($('lobby')) $('lobby').onclick = () => { if (allDone || $('lobby').classList.contains('sure')) NET.ref.update({ 'meta/state': 'lobby', 'meta/champ': null }); else { $('lobby').classList.add('sure'); $('lobby').textContent = T('本当にもどす？'); } };
  $('lv').onclick = netLeave;
}

/* ---------- 対戦(出る人も、観戦する人も) ---------- */
function netStart(gid, watch) {
  const g = NET.games[gid]; if (!g) return;
  netBattleOff();
  const slots = gameSlots(g), me = watch ? -1 : slots.findIndex(s => s.id === NET.uid);
  Object.assign(NET, { gid, watch: me < 0, slots, me, cmds: {}, fr: {}, sentFr: -1, seq: 0, pend: {}, hashes: {}, wait: 0, desync: false, toldDesync: false,
    frReady: false, cmdReady: false, myFr0: -1, mine: new Set(), seen: new Set(), dropKnown: {}, outF: {}, dropSent: {}, rewatch: false, wroteResult: null });
  slots.forEach((s, i) => { NET.fr[i] = DELAY - 1; });
  netScreen = me < 0 ? 'watch' : 'play';
  // picks は「4体,…|呪文」(v=27)
  const players = slots.map(s => { const [dk, sp] = String(NET.picks[gid][s.id]).split('|'); return { side: s.side, deck: dk.split(',').filter(k => UNITS[k]).slice(0, 4), spell: SPELLS[sp] ? sp : null }; });
  play({ me, view: me < 0 ? 0 : slots[me].side, seed: g.seed, lanes: g.lanes || 2, players, specNote: netLabel(g) });
  const cref = NET.ref.child('cmds/' + gid);
  cref.on('child_added', s => netGotCmd(s.val(), s.key));
  // いままでの操作を全部読んでから進める(読み直して戻ったとき・観戦のときは、最初から早送り)
  cref.get().then(s => { const v = s.val() || {}; for (const k of Object.keys(v).sort()) netGotCmd(v[k], k); NET.cmdReady = true; })
    .catch(e => { console.warn(e); NET.cmdReady = true; });
  NET.ref.child('fr/' + gid).on('value', s => {
    const v = s.val() || {};
    if (!NET.frReady) {
      NET.frReady = true;
      // 前にこの試合に出ていた(読み直して戻った): その約束のコマまでは、新しい操作を出さずに早送りで追いつく
      if (NET.me >= 0 && typeof v[NET.me] === 'number' && v[NET.me] >= DELAY) { NET.myFr0 = NET.sentFr = v[NET.me]; intro = 0; }
    }
    for (const k in v) if (typeof v[k] === 'number') NET.fr[k] = Math.max(NET.fr[k] || 0, v[k]);
  });
  slots.forEach((s, i) => { if (i !== me) NET.ref.child('hash/' + gid + '/' + i).on('child_added', h => netCheckHash(+h.key, h.val())); });
}
const netCatching = () => NET.me >= 0 && B && B.tick + DELAY <= NET.myFr0;
function netBattleOff() {
  if (!NET.ref || !NET.gid) return;
  const gid = NET.gid;
  NET.ref.child('cmds/' + gid).off(); NET.ref.child('fr/' + gid).off();
  (NET.slots || []).forEach((s, i) => NET.ref.child('hash/' + gid + '/' + i).off());
}

/* 自分の操作を送る(自分の表にもすぐ入れる) */
function netSend(a, k, lane) {
  if (!B || B.over || NET.me < 0 || !NET.frReady || !NET.cmdReady || netCatching() || B.pl[NET.me].out) return false;
  if (a === 'u' && NET.pend['u' + k]) return false;   // 同じキャラの強化は、前のが終わるまで待つ
  netPush({ p: NET.me, t: B.tick + DELAY, a, k: k || null, l: lane | 0, n: NET.seq++ });
  if (a === 'u') NET.pend['u' + k] = true;
  return true;
}
/* 自分の表にすぐ入れて、Firebase に送る */
function netPush(c) {
  NET.mine.add(c.n);
  if (c.a === 'g') { NET.dropKnown[c.l] = true; NET.outF[c.l] = c.f; }
  netAddCmd(c);
  NET.ref.child('cmds/' + NET.gid).push(c);
}
function netAddCmd(c) { (NET.cmds[c.t] = NET.cmds[c.t] || []).push(c); }
function netGotCmd(c, key) {
  if (!c) return;
  if (key) { if (NET.seen.has(key)) return; NET.seen.add(key); }   // 同じ操作を2回入れない(child_added と get の両方で届く)
  if (NET.me >= 0 && c.p === NET.me) { NET.seq = Math.max(NET.seq, c.n + 1); if (NET.mine.has(c.n)) return; }   // 自分が今送ったのは、もう入れてある
  if (c.a === 'g') { if (NET.dropKnown[c.l]) return; NET.dropKnown[c.l] = true; NET.outF[c.l] = c.f; }
  else if (NET.outF[c.p] !== undefined && c.t > NET.outF[c.p]) return;   // 外された人の、外す約束より先の操作は使わない
  if (B && c.t <= B.tick) { NET.desync = true; console.warn('おそすぎる操作', c, B.tick); }
  netAddCmd(c);
}
/* そのコマの操作を実行する(プレイヤー番号・通し番号の順。みんな同じ順) */
function netApply(tick) {
  const list = NET.cmds[tick]; if (!list) return;
  list.sort((a, b) => a.p - b.p || a.n - b.n);
  for (const c of list) {
    if (c.a === 's') spawn(c.p, c.k, c.l);
    else if (c.a === 'u') { levelUp(c.p, c.k); if (c.p === NET.me) delete NET.pend['u' + c.k]; }
    else if (c.a === 'x') strike(sideOf(c.p), c.l);
    else if (c.a === 'm') cast(c.p, c.l);
    else if (c.a === 'g') netOut(c.l);
  }
  delete NET.cmds[tick];
}
/* プレイヤーを試合から外す(みんな同じコマで)。陣営が全員外れたら、残ったほうの勝ち */
function netOut(i) {
  const P = B.pl[i]; if (!P || P.out || B.over) return;
  P.out = true;
  if (i === NET.me) NET.rewatch = true;
  for (const sd of [0, 1]) if (B.pl.every(Q => Q.side !== sd || Q.out)) { B.over = sd === 1 ? 'win' : 'lose'; B.forfeit = true; return; }
}
/* いなくなった人(切れて60秒すぎた・部屋を出た)を外す操作を送る。
   送るのは、試合に残っていてつながっている人のうち、番号がいちばん小さい人だけ(2人が送らないように) */
function netDropCheck() {
  if (NET.me < 0 || B.over || B.pl[NET.me].out || !NET.cmdReady || netCatching()) return;
  NET.slots.forEach((s, i) => {
    if (i === NET.me || NET.dropKnown[i] || NET.dropSent[i] || NET.players[s.id]) return;
    const writer = NET.slots.findIndex((t, j) => j !== i && !NET.dropKnown[j] && isLive(t.id));
    if (writer !== NET.me) return;
    NET.dropSent[i] = true;
    const f = NET.fr[i] || 0;   // その人の最後の約束。みんな、ここより先へは進んでいない
    NET.ref.child('games/' + NET.gid + '/out/' + i).set(f);
    netPush({ p: NET.me, t: Math.max(f, B.tick) + DELAY * 2, a: 'g', k: null, l: i, n: NET.seq++, f });
  });
}

/* 1フレームぶん進める(みんなの約束より先へは進まない。観戦は追いつくまで速く進む) */
function netStep(dt) {
  if (!NET.frReady || !NET.cmdReady) { acc = 0; return; }   // いままでの操作を読み終わるまで待つ
  acc = NET.watch || netCatching() ? acc + dt * 8 : Math.min(acc + dt, 0.3);
  // 待つ相手: 出ている人のうち、まだ外されていない人(自分はのぞく)。接続が切れている人も、外されるまでは待つ
  let lim = Infinity;
  NET.slots.forEach((s, i) => { if (i !== NET.me && !NET.dropKnown[i]) lim = Math.min(lim, NET.fr[i] || 0); });
  if (NET.me >= 0) lim = Math.min(lim, Math.max(B.tick + DELAY - 1, NET.myFr0));
  let moved = 0;
  while (acc >= TICK && !B.over && moved < 900) {
    const next = B.tick + 1;
    if (next > lim) break;
    netApply(next); sim(); acc -= TICK; moved++;
    if (B.tick % HASH_EVERY === 0) netHash();
  }
  if ((NET.watch || netCatching()) && !moved) acc = 0;
  NET.wait = moved ? 0 : NET.wait + dt;
  netDropCheck();
  // 自分が外された(接続が切れて60秒すぎた): この試合は、最初から観戦でやり直す
  if (NET.rewatch && !B.over) {
    NET.rewatch = false; const gid = NET.gid; NET.outGames.add(gid);
    setTimeout(() => { if (NET.gid !== gid) return; stopLoop(); netStart(gid, true); toast(T('接続が切れていたので、この試合は観戦になりました')); }, 0);
    return;
  }
  if (NET.me >= 0 && !B.pl[NET.me].out) {
    // 自分の約束(このコマ + DELAY - 1 までは、もう操作を出さない)
    const myFr = B.tick + DELAY - 1;
    if (myFr - NET.sentFr >= FR_EVERY || (B.over && myFr > NET.sentFr)) { NET.sentFr = myFr; NET.ref.child('fr/' + NET.gid + '/' + NET.me).set(myFr); }
  }
  if (B.over) netGameOver();
}
function netHud() {
  const w = $('netwait');
  // 接続が切れている人がいたら、名前と残り秒数を出す
  let msg = '';
  if (!NET.watch && NET.me >= 0) {
    for (const [i, s] of NET.slots.entries()) {
      const p = NET.raw[s.id];
      if (i === NET.me || NET.dropKnown[i] || !p || !p.gone) continue;
      msg = T('{name} の接続が切れました。待っています(あと {n}秒)', { name: esc(pname(s.id)), n: Math.max(0, Math.ceil((p.gone + GONE_WAIT - srvNow()) / 1000)) });
      break;
    }
    if (!msg && netCatching()) msg = T('追いついています…');
    if (!msg && NET.wait > 1) msg = T('相手を待っています…');
  }
  if (msg && !w) $('toasts').insertAdjacentHTML('afterend', `<div id="netwait" class="netwait">${msg}</div>`);
  else if (msg && w.innerHTML !== msg) w.innerHTML = msg;
  if (!msg && w) w.remove();
  if (NET.desync && !NET.toldDesync) { NET.toldDesync = true; toast(T('画面にずれが出ました')); }
}
/* 試合が終わったら、出ていた人が結果を書く(みんな同じ結果なので、だれが書いても同じ) */
function netGameOver() {
  const g = NET.games[NET.gid];
  if (NET.me < 0 || !g || g.result || NET.wroteResult === NET.gid) return;
  NET.wroteResult = NET.gid;
  NET.ref.child('games/' + NET.gid + '/result').set(B.over === 'win' ? 'w0' : B.over === 'lose' ? 'w1' : 'd');
}
/* ずれていないかの確かめ */
const netSig = () => [B.castle.map(Math.round).join('/'), B.units.length, B.pl.map(P => Math.floor(P.coin)).join('/'), B.uid, B.wind.map(w => Math.round(w * 30)).join('/'), B.units.filter(u => u.iceT > 0).length].join(',');   // 追い風・氷も(v=27)
function netHash() {
  const h = netSig(); NET.hashes[B.tick] = h;
  if (NET.me >= 0) NET.ref.child('hash/' + NET.gid + '/' + NET.me + '/' + B.tick).set(h);
  for (const k of Object.keys(NET.hashes)) if (k.startsWith('o' + B.tick + ':')) { netCheckHash(B.tick, NET.hashes[k]); delete NET.hashes[k]; }
}
function netCheckHash(tick, h) {
  if (NET.hashes[tick] === undefined) { NET.hashes['o' + tick + ':' + Math.random()] = h; return; }
  NET.checked = (NET.checked || 0) + 1;
  if (NET.hashes[tick] !== h) { NET.desync = true; console.warn('ずれ', tick, NET.hashes[tick], h); }
}

function netStopWatch(quiet) {
  stopLoop(); netBattleOff(); NET.gid = null; netScreen = '';
  if (!quiet) netRoute();
}

/* ---------- 結果 ---------- */
function netEndButtons() {
  return `<button id="next" class="wide">${T('つづける')}</button>
  <button id="lv" class="sub">${T('部屋を出る')}</button>`;
}
function netEndInit() {
  netScreen = 'end';
  netGameOver();
  netBattleOff();
  $('next').onclick = () => { netScreen = ''; NET.gid = null; netRoute(); };
  $('lv').onclick = netLeave;
}

/* ---------- 部屋を出る ---------- */
async function netLeave() {
  if (!NET.ref) return home();
  NET.leaving = true;
  const ref = NET.ref, last = Object.keys(NET.players).filter(id => id !== NET.uid).length === 0;
  netUnlisten();
  try {
    ref.child('players/' + NET.uid).onDisconnect().cancel();
    if (last) await ref.remove(); else await ref.child('players/' + NET.uid).remove();
  } catch (e) { console.warn(e); }
  netCleanup();
  if (B && B.online && !B.over) B.over = 'quit';
  home();
}
function netCleanup() {
  netUnlisten();
  Object.assign(NET, { ref: null, code: null, meta: null, players: {}, games: {}, picks: {}, tour: {}, gid: null, got: {} });
  netScreen = '';
  LS.set('br-in', '');   // 部屋コード(br-room)は残す(まちがえて出ても、すぐ入り直せる)
}

/* 読み直したとき: 部屋に入ったままだったら、自動で入り直す(自分で「部屋を出る」を押したときは戻らない) */
if (!window.NO_ONLINE && LS.get('br-in') === '1' && /^\d{4}$/.test(LS.get('br-room') || '') && myName) { netHome(); netEnter(LS.get('br-room')); }
else home();
