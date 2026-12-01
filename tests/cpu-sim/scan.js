// CPU の4体ごとに、ボットの勝率を調べる: node scan.js dir mode lanes nPlayerDecks
const { load } = require('./h.js'), { mkBots } = require('./bots.js');
const [dir, mode, lanes = '2', NP = '12', from = '0', to = '210'] = process.argv.slice(2);
const A = load(dir), bots = mkBots(A);
const keys = A.UNIT_KEYS, combos = [];
const K = keys.length; for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) for (let c = b + 1; c < K; c++) for (let d = c + 1; d < K; d++) combos.push([keys[a], keys[b], keys[c], keys[d]]);
let r = 12345; const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
const pdecks = Array.from({ length: +NP }, () => combos[Math.floor(rnd() * combos.length)]);
const out = [];
for (let ci = +from; ci < +to; ci++) {
  const cd = combos[ci]; let w = 0, n = 0;
  pdecks.forEach((deck, i) => { for (const bn of ['human', 'flag', 'focus', 'plan']) {
    A.setPicks(deck); A.setCpu(mode); A.setLanes(+lanes); A.newBattle(500 + i * 17 + ci * 7);
    const B = A.B; B.pl[1].deck = cd.slice(); let s = (i + 1) * 2654435761 >>> 0; B.rng2 = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const st = {}; while (!B.over) { bots[bn](B, 1 / 30, st); A.sim(); } n++; if (B.over === 'win') w++; } });
  out.push([cd.join(','), w / n]);
}
console.log(JSON.stringify(out));
