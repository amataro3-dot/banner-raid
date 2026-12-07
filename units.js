/* BANNER RAID の数値(キャラ12体・Lv3まで。呪文3つ。v=11・v=14 で強さを調整)。強さの調整はここだけ直せばよい。
   - 道の長さは 100(自分の城 0 → 相手の城 100)。range・spd もこの長さで数える(spd は 1秒に進む長さ)。
   - rate は「何秒に1回」。cd は出撃したあと、次に出せるまでの秒数。size は絵の大きさ(1 がふつう)。
   - キャラは lv[0]〜lv[2] が Lv1〜Lv3。Lv2・Lv3 は、前のレベルから変わるところだけ書く。
     img は、そのレベルの絵(v=18 からレベルごとにちがう絵)。name を書いたレベルで進化する(名前が変わる = 進化)。
   - レベルは試合中にコインで上げる。上げたあとに出すキャラから強くなる(もう出ているキャラはそのまま)。 */

const LANE = 100;
const LANES = 3;                // 道は3本だけ(三つ城。1本・2本はなし)
const CASTLE_HP = 1000;         // 左右の城1つの HP(三つ城: 1人3つ。チーム戦は × 人数)
const CASTLE_MID_HP = 1500;     // 真ん中の城の HP(こわれにくくした。2026-12-04)
const WIN_FALL = 2;             // 相手の城をこの数だけ落としたら勝ち
const START_COIN = 150;         // はじめのコイン(v=15: 250 → 150。CPU も同じ)
const COIN_PER_SEC = 18;
const COIN_MAX = 2000;
const KILL_BONUS = 0.25;        // 敵を倒すと、その敵の値段 × これのコイン
const TIME_LIMIT = 300;         // 5分。すぎたら、落とした城の数 → 残った城の HP の合計 でくらべる
const LV_MAX = 3;

/* 城の一撃: たまるまでの秒数、届く範囲(自分の城から)、ダメージ、押し返す長さ。道を1本選んで撃つ(v=9〜)。落ちた城の道には撃てない */
const STRIKE = { charge: 30, reach: 25, dmg: 450, push: 8 };

/* 中継所(三つ城): 左右の道(lanes)のまん中(at)にある。最初はだれのものでもない(HP max)。
   HP を削りきった陣営のものになり、HP は taken から。自分のキャラが1回出撃したぶん通るたびに +pass(max まで)。
   相手の中継所は通れない(壁)。持っているあいだ、その陣営のみんなのコインが1秒に coin 多くたまる(1つにつき) */
const RELAY = { at: 50, max: 600, taken: 300, pass: 60, coin: 3, lanes: [0, 2] };
/* 曲がる道: 中継所を持っていて、その道の相手の城を落としたら、中継所から斜めに相手の真ん中の城へ。
   join = 真ん中の道に入る所(相手の城からの長さ)、len = 斜めの道の長さ。
   相手の真ん中の城を落としたら、真ん中の道は join の所から横に曲がって、相手の左右の城のうち HP が少ないほうへ(side = 横の道に入る所。相手の城からの長さ) */
const BEND = { join: 28, len: 40, side: 12 };

/* role: atk アタッカー / tank タンク / heal ヒーラー / sup サポート
   up: [Lv2 にする値段, Lv3 にする値段]
   とくべつな力: crit(会心の確率) / pierce(前に並んだ何体まで当たる) / splash(まわりにも当たる長さ) / slowOnHit(当てた敵を遅くする)
   sniper(城とHPの多い敵をねらう) / reflect(受けたダメージをはね返す割合) / regen(1秒に回復) / heal・healAll(回復)
   haste(まわりの攻撃を速く) / hasteMove(まわりの歩きを速く) / coin(1秒にふえるコイン) / repair(1秒に城を直す) / gauge(城の一撃が速くたまる割合) / stopAt(城からこの長さで止まる)
   squad(1回で何人出るか。値段は全員ぶん) / vsTank(HP が TANK_HP 以上の敵に、ダメージ × これ)
   build(城が満タンなら中継所を直す。中継所がなければバリケードを建てる) / cdCut(出ているあいだ、持ち主の出撃の待ち時間をこの割合だけ短く)
   戦わないキャラ(coin・repair)は、前に味方がいるときだけ進む(v=14) */
const UNITS = {
  sword: { role: 'atk', cost: 60, cd: 3, up: [60, 120], lv: [
    { name: 'ソード', img: 'sword', hp: 230, dmg: 45, rate: 1.0, range: 6, spd: 9, size: 0.9, desc: '近接。1体に大ダメージ。HPは低い。安くてすぐ出せる' },
    { img: 'sword2', dmg: 60, desc: '攻撃力アップ' },
    { img: 'sword3', crit: 0.25, desc: 'ときどき2倍ダメージ(会心の一撃)' } ] },
  archer: { role: 'atk', cost: 65, cd: 4, up: [65, 130], lv: [
    { name: 'アーチャー', img: 'archer', hp: 150, dmg: 20, rate: 0.95, range: 22, spd: 8, size: 0.8, desc: '遠くから速く撃つ' },
    { img: 'archer2', rate: 0.7, desc: '撃つのが速くなる' },
    { name: 'スナイパー', img: 'sniper', hp: 170, dmg: 130, rate: 2.6, range: 42, spd: 6, sniper: true, desc: '射程がとても長い。城やHPの多い敵をねらう' } ] },
  mage: { role: 'atk', cost: 100, cd: 8, up: [100, 200], lv: [
    { name: 'メイジ', img: 'mage', hp: 160, dmg: 45, rate: 1.8, range: 18, spd: 7, splash: 8, size: 0.8, desc: 'まとめて攻撃。かたまった敵に強い' },
    { img: 'mage2', splash: 12, desc: '攻撃の範囲が広がる' },
    { name: 'フロスト', img: 'frost', hp: 180, rate: 1.6, slowOnHit: 0.45, desc: 'まとめて攻撃して、敵を遅くする' } ] },
  lancer: { role: 'atk', cost: 70, cd: 4, up: [70, 140], lv: [
    { name: 'ランサー', img: 'lancer', hp: 220, dmg: 32, rate: 1.1, range: 10, spd: 8, pierce: 2, size: 0.9, desc: '少し遠くから突く。前に並んだ2体に当たる' },
    { img: 'lancer2', dmg: 44, desc: '攻撃力アップ' },
    { img: 'lancer3', pierce: 3, desc: '前に並んだ3体までつらぬく' } ] },
  knight: { role: 'tank', cost: 80, cd: 5, up: [80, 160], lv: [
    { name: 'ナイト', img: 'knight', hp: 700, dmg: 18, rate: 1.1, range: 6, spd: 7, size: 0.9, desc: 'HPが高く、前で敵を止める。攻撃は弱い' },
    { img: 'knight2', hp: 950, desc: 'HPアップ' },
    { name: 'パラディン', img: 'paladin', hp: 1100, dmg: 26, reflect: 0.3, regen: 8, desc: '受けたダメージの一部をはね返す。少しずつ自分も回復' } ] },
  golem: { role: 'tank', cost: 300, cd: 20, up: [200, 400], lv: [
    { name: 'ゴーレム', img: 'golem', hp: 5000, dmg: 70, rate: 2.2, range: 7, spd: 3, size: 1.26, desc: 'HPがとても多い。とても高くて、とても遅い。前でずっと止める' },
    { img: 'golem2', hp: 6500, desc: 'HPアップ' },
    { img: 'golem3', dmg: 110, desc: '攻撃力アップ' } ] },
  cleric: { role: 'heal', cost: 85, cd: 9, up: [85, 170], lv: [
    { name: 'クレリック', img: 'cleric', hp: 150, heal: 70, rate: 1.6, range: 18, spd: 7, size: 0.8, desc: '味方1体を大きく回復' },
    { img: 'cleric2', heal: 95, desc: '回復量アップ' },
    { name: 'シャーマン', img: 'shaman', hp: 190, heal: 30, healAll: true, rate: 1.3, range: 16, desc: 'まわりの味方をみんな回復' } ] },
  bard: { role: 'sup', cost: 55, cd: 8, up: [55, 110], lv: [
    { name: 'バード', img: 'bard', hp: 160, range: 14, spd: 7, haste: 1.4, dmg: 12, rate: 1.0, size: 0.8, desc: 'まわりの味方の攻撃を速くする。自分も弱く攻撃する' },
    { img: 'bard2', range: 20, desc: '効果の範囲が広がる' },
    { img: 'bard3', haste: 1.5, hasteMove: 1.3, desc: '攻撃だけでなく、歩く速さも上がる' } ] },
  merchant: { role: 'sup', cost: 100, cd: 15, up: [100, 200], lv: [
    { name: 'マーチャント', img: 'merchant', hp: 220, range: 0, spd: 3, coin: 5, stopAt: 10, size: 0.8, desc: '戦わない。出撃しているあいだ、コインのたまる速さが上がる' },
    { img: 'merchant2', coin: 8, desc: '稼ぐコインが増える' },
    { img: 'merchant3', coin: 12, cdCut: 0.3, desc: 'さらに増える。出撃の待ち時間も短くなる' } ] },
  engineer: { role: 'sup', cost: 80, cd: 12, up: [80, 160], lv: [
    { name: 'エンジニア', img: 'engineer', hp: 200, range: 0, spd: 3, repair: 12, stopAt: 6, build: true, size: 0.8, desc: '戦わない。城がけずられたら直す。城が無事なら自分の中継所を直す。中継所がなければバリケードを建てる' },
    { img: 'engineer2', repair: 20, desc: '城を直す量が増える' },
    { img: 'engineer3', gauge: 0.5, desc: '城の一撃のゲージも速くたまる' } ] },
  /* v=27 で追加。進化はしない(強くなるだけ)。v=28: タイタン → ヴァイキング(もとのゴーレムの数値)。ゴーレムはもとのタイタンの数値 */
  shinobi: { role: 'atk', cost: 70, cd: 5, up: [70, 140], lv: [
    { name: 'シノビ', img: 'shinobi', hp: 90, dmg: 12, rate: 0.8, range: 6, spd: 13, size: 0.48, squad: 3, vsTank: 3, desc: '3人で出る。足が速い。HPの多い敵(タンク)に3倍ダメージ' },
    { img: 'shinobi2', hp: 110, dmg: 15, desc: 'HP・攻撃アップ' },
    { img: 'shinobi2', squad: 4, desc: '4人で出る' } ] },
  viking: { role: 'tank', cost: 100, cd: 14, up: [100, 200], lv: [
    { name: 'ヴァイキング', img: 'viking', hp: 1900, dmg: 32, rate: 1.6, range: 6, spd: 5, size: 1, desc: 'HPがとても多い。歩くのは遅い' },
    { img: 'viking2', hp: 2500, desc: 'HPアップ' },
    { img: 'viking3', splash: 8, desc: '攻撃がまわりの敵にも当たる(地ならし)' } ] },
};
const UNIT_KEYS = Object.keys(UNITS);

/* バリケード(v=14): エンジニアが道のまん中の手前(まん中から gap だけ自分の城より)に建てる。攻撃しない。敵だけを止める。1本の道に1つまで */
const BARRICADE = { hp: 800, gap: 4 };
const TANK_HP = 600;            // vsTank(シノビ)が「HP の多い敵」とみなす、最大HP

/* 呪文(v=27): キャラ選びで1つ選ぶ。コインで使う。待ち時間はない。lane: true は道を1本選ぶ(ボタンを道へドラッグ)
   bolt 雷 = 選んだ道の敵ぜんぶに dmg(城には当たらない)
   ice 氷 = 選んだ道の敵が time 秒、動かず攻撃もしない。とけたあと guard 秒は、もう固まらない(連発で止めつづけないように)
   数値は自動対戦で決めた(2026-12-02。同じ4体で呪文なし 30% → 雷 36%・氷 39%・追い風 36%)
   wind 追い風 = 味方全員(全部の道)の歩く速さ × move、攻撃の速さ × atk を time 秒 */
const SPELLS = {
  bolt: { name: '雷', icon: '🌩️', cost: 150, lane: true, dmg: 250, desc: '選んだ道の敵ぜんぶに250ダメージ(城には当たらない)' },
  ice: { name: '氷', icon: '❄️', cost: 70, lane: true, time: 5, guard: 3, desc: '選んだ道の敵を5秒固める(動かない・攻撃しない)' },
  wind: { name: '追い風', icon: '🍃', cost: 60, lane: false, time: 8, move: 1.5, atk: 1.4, desc: '味方全員が8秒速くなる(歩く×1.5・攻撃×1.4)' },
};
const SPELL_KEYS = Object.keys(SPELLS);
const ROLE_NAME = { atk: 'アタッカー', tank: 'タンク', heal: 'ヒーラー', sup: 'サポート' };

/* レベルごとの数値をまとめる(Lv1 から順に、変わるところを重ねる) */
for (const k of UNIT_KEYS) {
  const u = UNITS[k]; let cur = {};
  u.stats = u.lv.map(l => (cur = Object.assign({}, cur, l, { cost: u.cost, cd: u.cd, role: u.role })));
}

/* ひとりで練習の CPU 軍(絵: img/e-○○.png)。CPU もコインで強化する(HP・攻撃が Lv2 ×1.3 / Lv3 ×1.6) */
const ENEMIES = {
  goblin:   { name: 'ゴブリン',     cost: 40,  cd: 2.5, hp: 220,  dmg: 35, rate: 1.0, range: 6,  spd: 8 },
  wolf:     { name: 'オオカミ',     cost: 55,  cd: 3,   hp: 160,  dmg: 30, rate: 0.7, range: 6,  spd: 16 },
  orc:      { name: 'オーク',       cost: 145, cd: 10,  hp: 1100, dmg: 60, rate: 1.4, range: 7,  spd: 5, size: 1.2 },
  skeleton: { name: 'ガイコツ弓兵', cost: 75,  cd: 4,   hp: 150,  dmg: 22, rate: 1.0, range: 22, spd: 7 },
  assassin: { name: '刺客',         cost: 215, cd: 14,  hp: 900,  dmg: 90, rate: 0.9, range: 6,  spd: 11, size: 1.1 },
};
const ENEMY_LV = [1, 1.3, 1.6];
const ENEMY_UP = [1, 2];        // CPU が強化する値段 = 値段 × これ

/* CPU の強さ(コインのたまる速さの倍率)。かんたん = やさしい頭(cpuThinkEasy)、ふつう = cpuThink、
   むずかしい・たつや(英語・韓国語は Oni)= かしこい頭(cpuThinkSmart。v=26〜。設定は game.js の AI_SMART)。
   むずかしい・たつや はコインの速さは同じ(×1.0)で、頭だけがちがう。
   CPU は最初の CPU_WAIT 秒は出撃しない(v=15 から 0 = 最初から出す) */
const CPU_WAIT = 0;
const CPU_LEVELS = { easy: 0.6, normal: 0.75, hard: 1.0, oni: 1.0 };
/* たつや の4体: 自動対戦で強かった組み合わせから、毎回ランダムに1つ(相手の4体は見ない。v=26) */
const CPU_DECKS = [['viking', 'cleric', 'bard', 'merchant'], ['mage', 'knight', 'viking', 'merchant'], ['mage', 'viking', 'cleric', 'merchant'], ['sword', 'lancer', 'cleric', 'bard'], ['mage', 'knight', 'cleric', 'merchant'], ['mage', 'knight', 'merchant', 'engineer'], ['sword', 'mage', 'cleric', 'bard'], ['sword', 'archer', 'lancer', 'bard'], ['sword', 'archer', 'viking', 'merchant'], ['lancer', 'knight', 'bard', 'merchant']];
