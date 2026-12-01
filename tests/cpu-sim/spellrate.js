// 同じ4体で、呪文だけ変えてくらべる(v=27): node tests/cpu-sim/spellrate.js . hard 2 100
// none = 呪文なし。数値を試すときは EXTRA=ファイル(例: SPELLS.ice.time=5;)
const { load } = require('./h.js'), { mkBots } = require('./bots.js');
const [dir, mode = 'hard', lanes = '2', N = '100'] = process.argv.slice(2);
const A = load(dir), bots = mkBots(A), keys = A.UNIT_KEYS, list = ['none'].concat(A.SPELL_KEYS);
let r = 4242; const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
const sp = {}, uses = {}; list.forEach(k => { sp[k] = [0, 0]; uses[k] = 0; });
for (let i = 0; i < +N; i++) {
  const ks = keys.slice(), deck = []; while (deck.length < 4) deck.push(ks.splice(Math.floor(rnd() * ks.length), 1)[0]);
  for (const spell of list) for (const bn of ['flag', 'human', 'focus']) {
    A.setPicks(deck); A.setCpu(mode); A.setLanes(+lanes); A.setSpell(spell); A.newBattle(9000 + i * 13);
    const B = A.B; let s = (i + 1) * 2654435761 >>> 0; B.rng2 = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const o = {}; while (!B.over) { bots[bn](B, 1 / 30, o); A.sim(); }
    const w = B.over === 'win' ? 1 : B.over === 'draw' ? 0.5 : 0;
    sp[spell][0] += w; sp[spell][1]++;
  }
}
console.log(Object.entries(sp).map(([k, [w, n]]) => k + ' ' + Math.round(100 * w / n)).join(' / '));
