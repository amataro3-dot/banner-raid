// CPU の強さを自動対戦で測る(v=26。三つ城で道は3本だけ: 道の数の引数は使われない)。node tests/cpu-sim/run.js . oni human,flag,focus,plan,stack 3 30
// 引数: フォルダ CPUの強さ ボット(,で区切る) 道の数 自分の4体の数 種。scan.js は CPU の4体ごとの勝率(たつやの CPU_DECKS を選んだ道具)
// 環境変数: SPELL=bolt など(自分の呪文を決める)、CPUSPELL=ice など(CPU の呪文を決める)
// node run.js <dir> <cpu> <bot> <lanes> <nDecks or all> [seed]
const { load } = require('./h.js'), { mkBots } = require('./bots.js');
const [dir, cpu, botName, lanes = '2', N = '60', seed0 = '1'] = process.argv.slice(2);
const SP = process.env.SPELL;   // 自分の呪文(なければ順番に bolt・ice・wind)
const A = load(dir), bots = mkBots(A);
const keys = A.UNIT_KEYS, combos = [];
const K = keys.length; for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) for (let c = b + 1; c < K; c++) for (let d = c + 1; d < K; d++) combos.push([keys[a], keys[b], keys[c], keys[d]]);
let r = +seed0 * 7919; const rnd = () => (r = (r * 1103515245 + 12345) % 2147483648) / 2147483648;
const decks = N === 'all' ? combos : Array.from({ length: +N }, () => combos[Math.floor(rnd() * combos.length)]);
const botList = botName.split(',');
let win = 0, lose = 0, draw = 0, len = 0, n = 0, fall = 0, relayT = 0;
const per = {};
for (const bn of botList) per[bn] = [0, 0];
decks.forEach((deck, i) => {
  for (const bn of botList) {
    const own = bn === 'owner' || process.env.OWNER;   // owner ボットは持ち主の4体と雷
    A.setPicks(own ? ['merchant', 'shinobi', 'golem', 'viking'] : deck); A.setCpu(cpu); A.setLanes(+lanes); A.setSpell(own ? 'bolt' : SP || A.SPELL_KEYS[i % 3]);
    A.newBattle(1000 + i * 31 + (+seed0) * 100003);
    const B = A.B; if (process.env.CPUSPELL) B.pl[1].spell = process.env.CPUSPELL; let s = (i + 1) * 2654435761 >>> 0; B.rng2 = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const st = {}; const bot = bots[bn];
    while (!B.over) { bot(B, 1 / 30, st); A.sim(); }
    n++; len += B.t; per[bn][1]++; fall += A.fallenN(0) + A.fallenN(1);
    if (B.over === 'win') { win++; per[bn][0]++; } else if (B.over === 'lose') lose++; else draw++;
  }
});
console.log(`${cpu} lanes=${lanes} bots=${botName}: player win ${(100 * win / n).toFixed(1)}% (${win}/${n}) draw ${draw} avgLen ${(len / n).toFixed(0)}s fallen/game ${(fall / n).toFixed(2)} | ` + botList.map(b => `${b} ${(100 * per[b][0] / per[b][1]).toFixed(0)}%`).join(' '));
