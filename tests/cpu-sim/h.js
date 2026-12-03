// 自動対戦の道具: node h.js <game dir>  を require して使う
const vm = require('vm'), fs = require('fs');
function load(dir) {
  const el = () => new Proxy(function () { }, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : el(), apply: () => el(), set: () => true });
  const ctx = { console, Math, Date, JSON, Object, Array, String, Number, Set, Map, Infinity, NaN, parseInt, parseFloat, isFinite, Symbol, Proxy, Promise,
    localStorage: { getItem: () => null, setItem() { } }, navigator: { language: 'ja' }, location: { search: '' },
    Image: function () { this.complete = false; }, requestAnimationFrame() { }, cancelAnimationFrame() { }, addEventListener() { }, setTimeout() { }, setInterval() { } };
  ctx.document = { getElementById: el, documentElement: {}, currentScript: null, addEventListener() { }, createElement: el, querySelector: el };
  ctx.window = ctx; ctx.BackGuard = { set() { }, use() { } };
  vm.createContext(ctx);
  if (process.env.PRE) vm.runInContext(fs.readFileSync(process.env.PRE, 'utf8'), ctx, { filename: 'pre.js' });   // 先に読む(定数の差しかえを試すとき)
  for (const f of ['units.js', 'game.js']) vm.runInContext(fs.readFileSync(dir + '/' + f, 'utf8'), ctx, { filename: f });
  if (process.env.EXTRA) vm.runInContext(fs.readFileSync(process.env.EXTRA, 'utf8'), ctx, { filename: 'extra.js' });
  vm.runInContext(`globalThis.__api = { get B(){return B}, newBattle, sim, spawn, levelUp, strike, canSpawn, fromHome, upCost, lvOf, setPicks(p){picks=p}, setCpu(l){cpuLevel=l}, setLanes(n){laneCount=n}, setSpell(k){spell=k}, cast, canCast, SPELLS, SPELL_KEYS, UNITS, UNIT_KEYS, STRIKE, LANE, CASTLE_HP, RELAY, castleUp, fallenN, castleSum, isSideLane }`, ctx);
  return ctx.__api;
}
module.exports = { load };
