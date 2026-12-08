/* 言語(日本語・English・한국어)。game.js より先に読む。Party-Arcade・Labyrinth・Hit & Blow と同じ決まり。
   - 画面の文字は T('日本語の文')。下の辞書 I18N に [英語, 韓国語] を書く。辞書にない文は日本語のまま出る。
   - {n} などは T('{n}けた',{n:3}) のように置きかえる(HTMLもそのまま入る)。
   - 名前のあとの「さん」は SAN(名前)(英語はなし、韓国語は「님」)。
   - Firebase には数字・名前・uid だけが入る(文は入らない)ので、同じ部屋でも人それぞれの言語で出る。
   - 言語は URL の ?lang=ja/en/ko → localStorage の muddys-lang(全ゲーム共通)→ スマホの言語設定 の順で決める。 */

const LANGS = ['ja', 'en', 'ko'];
const LANG_NAMES = { ja: '日本語', en: 'English', ko: '한국어' };
const LANG = (() => {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (LANGS.includes(q)) { localStorage.setItem('muddys-lang', q); return q; }
  } catch (e) { }
  try { const s = localStorage.getItem('muddys-lang'); if (LANGS.includes(s)) return s; } catch (e) { }
  const n = String(navigator.language || '').toLowerCase();
  return n.startsWith('ko') ? 'ko' : n.startsWith('ja') ? 'ja' : 'en';
})();
document.documentElement.lang = LANG;

function T(ja, vars) {
  const e = I18N[ja];
  let s = LANG === 'ja' || !e ? ja : (e[LANG === 'en' ? 0 : 1] ?? ja);
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}
const SAN = n => n + (LANG === 'ja' ? 'さん' : LANG === 'ko' ? '님' : '');
/* サイトへのリンク(英語・韓国語は /en/ /ko/ のページ) */
const sitePath = p => (LANG !== 'ja' ? '/' + LANG + p : p);

/* ホームの「日本語 / English / 한국어」。押したら、なまえを覚えてから読みこみ直す */
const langSwitchHtml = () => `<div class="seg lang">${LANGS.map(l => `<button class="sub ${l === LANG ? 'on' : ''}" data-lang="${l}">${LANG_NAMES[l]}</button>`).join('')}</div>`;
function langSwitchInit(saveName) {
  document.querySelectorAll('[data-lang]').forEach(b => b.onclick = () => {
    const l = b.dataset.lang; if (l === LANG) return;
    try { saveName(); localStorage.setItem('muddys-lang', l); } catch (e) { }
    const u = new URL(location.href); u.searchParams.delete('lang'); location.href = u.toString();
  });
}

const I18N = {
  // --- ホーム ---
  "Muddy's Games トップ": ["Muddy's Games home", "Muddy's Games 홈"],
  'プライバシーポリシー': ['Privacy policy', '개인정보 처리방침'],
  '遊び方': ['How to play', '게임 방법'],
  'ひとりで練習(CPU対戦)': ['Practice (vs CPU)', '혼자 연습 (CPU 대전)'],
  'オンライン対戦(準備中)': ['Online battle (coming soon)', '온라인 대전 (준비 중)'],
  '試作版です。キャラの強さは、遊びながら調整します': ['Prototype. Character balance will change as we test.', '시제품 버전이에요. 캐릭터 밸런스는 플레이하면서 조정해요'],
  // --- キャラ選び ---
  'キャラを4体選ぶ': ['Pick 4 characters', '캐릭터 4명 고르기'],
  '出陣！': ['To battle!', '출진!'],
  'もどる': ['Back', '뒤로'],
  'アタッカー': ['Attacker', '어태커'],
  'タンク': ['Tank', '탱커'],
  'ヒーラー': ['Healer', '힐러'],
  'サポート': ['Support', '서포터'],
  'ソード': ['Sword', '소드'],
  'アーチャー': ['Archer', '아처'],
  'メイジ': ['Mage', '메이지'],
  'スナイパー': ['Sniper', '스나이퍼'],
  'ナイト': ['Knight', '나이트'],
  'ゴーレム': ['Golem', '골렘'],
  'パラディン': ['Paladin', '팔라딘'],
  'クレリック': ['Cleric', '클레릭'],
  'シャーマン': ['Shaman', '샤먼'],
  'フロスト': ['Frost', '프로스트'],
  'バード': ['Bard', '바드'],
  'マーチャント': ['Merchant', '머천트'],
  '受けたダメージの一部をはね返す。少しずつ自分も回復': ['Reflects part of the damage taken. Slowly heals itself', '받은 피해의 일부를 되돌려준다. 조금씩 스스로 회복'],
  'まわりの味方の攻撃を速くする': ['Speeds up nearby allies’ attacks', '주변 아군의 공격을 빠르게 한다'],
  'まわりの味方の攻撃を速くする。自分も弱く攻撃する': ['Speeds up nearby allies’ attacks. Also attacks weakly itself', '주변 아군의 공격을 빠르게 한다. 자신도 약하게 공격한다'],
  // --- 対戦 ---
  'コインが足りない': ['Not enough coins', '코인이 부족해요'],
  // --- 結果 ---
  '🏆 勝利！': ['🏆 Victory!', '🏆 승리!'],
  '🏳️ 敗北…': ['🏳️ Defeat…', '🏳️ 패배…'],
  '同じキャラでもう一回': ['Again with the same team', '같은 캐릭터로 한 번 더'],
  'キャラを選びなおす': ['Pick again', '캐릭터 다시 고르기'],
  'ホームへ': ['Home', '홈으로'],
  // --- v=2(攻めていくタイプ) ---
  'キャラを出撃させて、相手の城を落とせ！': ['Send out your characters and take the enemy castle!', '캐릭터를 출격시켜 상대 성을 무너뜨려라!'],
  '② コインは時間でたまる。キャラのボタンを道までドラッグして出撃': ['② Coins build up over time. Drag a character button onto a lane to send it out', '② 코인은 시간이 지나면 쌓인다. 캐릭터 버튼을 길까지 드래그해서 출격'],
  '③ キャラは相手の城へ進み、ぶつかった敵と戦う': ['③ Characters march to the enemy castle and fight whoever they meet', '③ 캐릭터는 상대 성으로 나아가며 마주친 적과 싸운다'],
  '選んだ4体だけを、試合で出撃できます({n}/4)': ['Only your 4 picks can be sent out in battle ({n}/4)', '고른 4명만 경기에서 출격할 수 있어요 ({n}/4)'],
  'CPUの強さ': ['CPU level', 'CPU 난이도'],
  'かんたん': ['Easy', '쉬움'],
  'ふつう': ['Normal', '보통'],
  'むずかしい': ['Hard', '어려움'],
  'たつや': ['Oni', '오니'],
  '相手の城': ['Enemy castle', '상대 성'],
  '自分の城': ['Your castle', '내 성'],
  '城の一撃': ['Castle Strike', '성의 일격'],
  '引き分け': ['Draw', '무승부'],
  '相手の城を落とした！': ['You took the enemy castle!', '상대 성을 무너뜨렸다!'],
  '城を落とされた…': ['Your castle fell…', '성이 무너졌다…'],
  '時間切れ。城のHPでくらべた': ['Time’s up. Decided by castle HP', '시간 종료. 성 HP로 비교했어요'],
  '時間 {m}分{s}秒・倒した敵 {k}': ['Time {m}m {s}s · Enemies defeated {k}', '시간 {m}분 {s}초 · 쓰러뜨린 적 {k}'],
  '遠くから速く撃つ': ['Shoots fast from a distance', '멀리서 빠르게 쏜다'],
  'まとめて攻撃。かたまった敵に強い': ['Area attack. Strong against packed enemies', '범위 공격. 뭉친 적에게 강하다'],
  'HPがとても多い。歩くのは遅い': ['Huge HP. Walks slowly', 'HP가 매우 많다. 걸음이 느리다'],
  '味方1体を大きく回復': ['Greatly heals one ally', '아군 1명을 크게 회복'],
  '戦わない。出撃しているあいだ、コインのたまる速さが上がる': ['Doesn’t fight. Coins build up faster while it is out', '싸우지 않는다. 출격해 있는 동안 코인이 더 빨리 쌓인다'],
  'ゴブリン': ['Goblin', '고블린'],
  'オオカミ': ['Wolf', '늑대'],
  'オーク': ['Orc', '오크'],
  'ガイコツ弓兵': ['Skeleton archer', '해골 궁수'],
  '刺客': ['Assassin', '자객'],
  '道の数': ['Lanes', '길 수'],
  '{n}本': ['{n}', '{n}개'],
  '道までドラッグして出撃': ['Drag onto a lane to send it out', '길까지 드래그해서 출격'],
  'まだ出せない': ['Not ready yet', '아직 출격할 수 없어요'],
  '城がない道には出せない': ['Your castle on this lane has fallen', '성이 무너진 길에는 출격할 수 없어요'],
  // --- v=7(キャラ10体・レベル) ---
  '① 10体のキャラから4体を選ぶ': ['① Pick 4 of the 10 characters', '① 캐릭터 10명 중 4명을 고른다'],
  '⬆ でキャラのレベルを上げられる(Lv3まで)。4体は Lv3 で進化する': ['⬆ levels up a character (up to Lv3). Four of them evolve at Lv3', '⬆ 로 캐릭터 레벨을 올릴 수 있다 (Lv3까지). 4명은 Lv3에서 진화한다'],
  'Lv3で{name}に進化': ['Evolves into {name} at Lv3', 'Lv3에서 {name}(으)로 진화'],
  '{a} が {b} に進化！': ['{a} evolved into {b}!', '{a}이(가) {b}(으)로 진화!'],
  '{name} が Lv{n} に！': ['{name} is now Lv{n}!', '{name} Lv{n} 달성!'],
  '近接。1体に大ダメージ。HPは低い。安くてすぐ出せる': ['Melee. Big damage to one enemy. Low HP. Cheap and quick to send', '근접. 적 1명에게 큰 피해. HP는 낮다. 싸고 빨리 출격'],
  '攻撃力アップ': ['Attack up', '공격력 업'],
  'ときどき2倍ダメージ(会心の一撃)': ['Sometimes deals double damage (critical hit)', '가끔 2배 피해 (회심의 일격)'],
  '撃つのが速くなる': ['Shoots faster', '더 빠르게 쏜다'],
  '射程がとても長い。城やHPの多い敵をねらう': ['Very long range. Aims at castles and tough enemies', '사거리가 매우 길다. 성이나 HP가 많은 적을 노린다'],
  '攻撃の範囲が広がる': ['Wider attack area', '공격 범위가 넓어진다'],
  'まとめて攻撃して、敵を遅くする': ['Area attack that also slows enemies', '범위 공격으로 적을 느리게 한다'],
  'ランサー': ['Lancer', '랜서'],
  '少し遠くから突く。前に並んだ2体に当たる': ['Thrusts from a little farther. Hits 2 enemies in a row', '조금 멀리서 찌른다. 앞에 늘어선 2명에게 맞는다'],
  '前に並んだ3体までつらぬく': ['Pierces up to 3 enemies in a row', '앞에 늘어선 3명까지 관통'],
  'HPが高く、前で敵を止める。攻撃は弱い': ['High HP. Holds enemies at the front. Weak attack', 'HP가 높아 앞에서 적을 막는다. 공격은 약하다'],
  'HPアップ': ['HP up', 'HP 업'],
  '攻撃がまわりの敵にも当たる(地ならし)': ['Attacks also hit nearby enemies (ground slam)', '공격이 주변 적에게도 맞는다 (땅 고르기)'],
  '回復量アップ': ['Healing up', '회복량 업'],
  'まわりの味方をみんな回復': ['Heals all nearby allies', '주변 아군 모두를 회복'],
  '効果の範囲が広がる': ['Wider effect area', '효과 범위가 넓어진다'],
  '攻撃だけでなく、歩く速さも上がる': ['Boosts walking speed as well as attacks', '공격뿐 아니라 걷는 속도도 오른다'],
  '稼ぐコインが増える': ['Earns more coins', '버는 코인이 늘어난다'],
  'さらに増える': ['Earns even more', '더욱 늘어난다'],
  '⑤ 道のまん中の旗のまわりに、相手より多くキャラがいると旗が取れる。旗ごとに特典がある(💰 コインが多くたまる・⚡ 取った瞬間、旗のまわりの敵に城の一撃・⚔ 味方の攻撃が上がる)': ['⑤ Have more units than your opponent around a flag in the middle of a lane to take it. Each flag gives a bonus (💰 more coins, ⚡ a Castle Strike around the flag the moment you take it, ⚔ stronger attacks)', '⑤ 길 가운데 깃발 주위에 상대보다 많은 캐릭터가 있으면 깃발을 차지한다. 깃발마다 특전이 있다(💰 코인이 더 모인다・⚡ 차지한 순간 깃발 주위의 적에게 성의 일격・⚔ 아군 공격이 오른다)'],
  '道が2本以上のときは、城が前にせり出した短い道がある': ['With 2 or more lanes, one lane is shorter: the castles stick out into it', '길이 2개 이상이면, 성이 앞으로 튀어나온 짧은 길이 있다'],
  '一撃の旗を取った！ 旗のまわりの敵に城の一撃': ['Took the strike flag! Castle Strike around the flag', '일격 깃발을 차지했다! 깃발 주위의 적에게 성의 일격'],
  '力の旗を取った！ 味方の攻撃が上がる': ['Took the power flag! Your units hit harder', '힘의 깃발을 차지했다! 아군 공격이 오른다'],
  'さらに増える。出撃の待ち時間も短くなる': ['Earns even more, and your units recharge faster', '더욱 늘어난다. 출격 대기 시간도 짧아진다'],
  'エンジニア': ['Engineer', '엔지니어'],
  '戦わない。城のそばで、城を少しずつ直す': ['Doesn’t fight. Stays by the castle and slowly repairs it', '싸우지 않는다. 성 옆에서 성을 조금씩 고친다'],
  '戦わない。城が無事なら旗の手前にバリケードを建てて、もどる。城がけずられたら直す': ['Doesn’t fight. If the castle is unhurt, builds a barricade before the flag and comes back. Repairs the castle when it is damaged', '싸우지 않는다. 성이 멀쩡하면 깃발 앞에 바리케이드를 세우고 돌아온다. 성이 깎이면 고친다'],
  '城を直す量が増える': ['Repairs more', '성을 고치는 양이 늘어난다'],
  '城の一撃のゲージも速くたまる': ['Also charges the Castle Strike gauge faster', '성의 일격 게이지도 빨리 찬다'],
  // --- v=9(旗・道を選ぶ城の一撃) ---
  '④ ゲージがたまったら「城の一撃」。道を1本選んで、城のまわりの敵を一気に攻撃': ['④ When the gauge is full, use Castle Strike on one lane to hit every enemy near your castle', '④ 게이지가 차면 「성의 일격」. 길 하나를 골라 성 주변의 적을 한꺼번에 공격'],
  '⑤ 道のまん中の旗のまわりに、相手より多くキャラがいると旗が取れる。取った旗の数だけコインが多くたまる': ['⑤ Have more characters than the enemy around the flag in the middle of a lane to take it. Each flag you hold earns extra coins', '⑤ 길 가운데 깃발 주변에 상대보다 캐릭터가 많으면 깃발을 차지한다. 차지한 깃발 수만큼 코인이 더 쌓인다'],
  '⑥ 相手の城のHPを先に0にしたほうが勝ち(5分たったら、城のHPが多いほうの勝ち)': ['⑥ First to bring the enemy castle to 0 HP wins (after 5 minutes, more castle HP wins)', '⑥ 상대 성의 HP를 먼저 0으로 만들면 승리 (5분이 지나면 성 HP가 많은 쪽이 승리)'],
  'ゲージがたまっていない': ['The gauge isn’t full yet', '게이지가 아직 안 찼어요'],
  '旗を取った！ コインが多くたまる': ['Flag taken! You earn extra coins', '깃발 획득! 코인이 더 쌓인다'],
  '旗を取られた…': ['The enemy took a flag…', '깃발을 빼앗겼다…'],
  // --- v=10(CPU もキャラで戦う) ---
  '自分': ['You', '나'],
  'タップでスタート': ['Tap to start', '탭해서 시작'],
  // --- v=12(オンライン対戦) ---
  'これで決定': ['Lock in', '이걸로 결정'],
  '部屋を出る': ['Leave room', '방 나가기'],
  '本当に出る？': ['Really leave?', '정말 나갈래요?'],
  '相手がいなくなった': ['Your opponent left', '상대가 나갔어요'],
  'タップで次へ': ['Tap to continue', '탭해서 다음으로'],
  'なまえ': ['Name', '이름'],
  '部屋を作る': ['Create a room', '방 만들기'],
  '部屋コード(4けた)': ['Room code (4 digits)', '방 코드 (4자리)'],
  '入室する': ['Join', '입장하기'],
  'なまえを入れてね': ['Please enter your name', '이름을 입력해 주세요'],
  '部屋コードは4けたの数字だよ': ['The room code is a 4-digit number', '방 코드는 4자리 숫자예요'],
  '接続中…': ['Connecting…', '연결 중…'],
  'つながりませんでした。もう一度ためしてね': ['Couldn’t connect. Please try again', '연결하지 못했어요. 다시 시도해 주세요'],
  '部屋がありません': ['That room doesn’t exist', '방이 없어요'],
  '満員です': ['The room is full', '방이 꽉 찼어요'],
  'もう始まっています': ['The game has already started', '이미 시작했어요'],
  '相手': ['Opponent', '상대'],
  '部屋が閉じました': ['The room was closed', '방이 닫혔어요'],
  '部屋から外れました': ['You left the room', '방에서 나왔어요'],
  '部屋コード': ['Room code', '방 코드'],
  'はじめる(キャラ選びへ)': ['Start (pick characters)', '시작 (캐릭터 고르기)'],
  'ホストが「はじめる」を押すのを待っています': ['Waiting for the host to press Start', '호스트가 「시작」을 누르길 기다리는 중'],
  '相手を待っています…': ['Waiting for opponent…', '상대를 기다리는 중…'],
  'オンライン対戦は muddys-games.com で遊べます': ['Online battles are on muddys-games.com', '온라인 대전은 muddys-games.com 에서 할 수 있어요'],
  // --- v=13(8人まで: フロア式・トーナメント・チーム戦) ---
  '観戦中': ['Spectating', '관전 중'],
  '{name} の勝ち！': ['{name} wins!', '{name} 승리!'],
  'オンライン対戦(8人まで)': ['Online battle (up to 8)', '온라인 대전 (8명까지)'],
  'いなくなった人': ['(left)', '(나간 사람)'],
  '青チーム': ['Blue team', '파랑 팀'],
  '赤チーム': ['Red team', '빨강 팀'],
  'ほかの人がキャラを選ぶのを待っています…': ['Waiting for the others to pick…', '다른 사람이 고르는 중…'],
  '座る': ['Sit', '앉기'],
  '座っていない人': ['Not seated', '앉지 않은 사람'],
  'ぬける': ['Leave', '빠지기'],
  '入る': ['Join', '들어가기'],
  'チームに入っていない人': ['No team', '팀에 없는 사람'],
  'このコードを教えてね(8人まで)': ['Share this code (up to 8 players)', '이 코드를 알려 주세요 (8명까지)'],
  '入っている人': ['In the room', '방에 있는 사람'],
  '{n}回戦': ['Round {n}', '{n}회전'],
  'チーム戦': ['Team battle', '팀전'],
  '{f}フロア': ['Floor {f}', '{f} 플로어'],
  '{label} ・ 相手: {foes} ・ 道は{n}本': ['{label} · vs {foes} · {n} lane(s)', '{label} · 상대: {foes} · 길 {n}개'],
  '{name} の勝ち': ['{name} won', '{name} 승리'],
  '(引き分け)': [' (draw)', ' (무승부)'],
  '対戦中': ['In battle', '대전 중'],
  'キャラ選び中': ['Picking', '고르는 중'],
  '観戦する': ['Watch', '관전하기'],
  '不戦勝': ['bye', '부전승'],
  '優勝: {name}': ['Champion: {name}', '우승: {name}'],
  '試合はありません': ['No matches', '경기가 없어요'],
  '待ちあいへ(みんな)': ['Everyone back to lobby', '모두 대기실로'],
  'まだ終わっていない試合があります': ['Some matches are still going', '아직 끝나지 않은 경기가 있어요'],
  'ホストが待ちあいにもどすのを待っています': ['Waiting for the host to return to the lobby', '호스트가 대기실로 돌아가길 기다리는 중'],
  '本当にもどす？': ['Really go back?', '정말 돌아갈래요?'],
  '画面にずれが出ました': ['The screens went out of sync', '화면이 어긋났어요'],
  'つづける': ['Continue', '계속'],
  // --- v=25(接続が切れたら60秒待つ・入り直し) ---
  '(切断中)': ['(offline)', '(연결 끊김)'],
  '(不戦勝)': [' (by forfeit)', ' (부전승)'],
  '{name} の接続が切れました。待っています(あと {n}秒)': ['{name} lost connection. Waiting… ({n}s)', '{name}의 연결이 끊겼어요. 기다리는 중… ({n}초)'],
  '接続が切れていた': ['You were offline too long', '연결이 끊겨 있었어요'],
  '追いついています…': ['Catching up…', '따라잡는 중…'],
  '接続が切れていたので、この試合は観戦になりました': ['You were offline too long, so you are watching this match', '연결이 끊겨 있어서 이 경기는 관전이 되었어요'],
  'フロア式': ['Floors', '플로어'],
  'トーナメント': ['Tournament', '토너먼트'],
  'A〜Dのフロアに2人ずつ座ると、そろったフロアがいっせいに始まる(座らない人は観戦)': ['Sit two to a floor (A–D). Every full floor starts at once (others spectate)', 'A~D 플로어에 2명씩 앉으면, 꽉 찬 플로어가 한꺼번에 시작 (앉지 않은 사람은 관전)'],
  '入っている人で、くじびきのトーナメント。負けた人は観戦': ['A random tournament with everyone in the room. Losers spectate', '방에 있는 사람으로 제비뽑기 토너먼트. 진 사람은 관전'],
  '青と赤に分かれて戦う。城・城の一撃・旗はチームで共有。コインと4体は1人ずつ': ['Split into Blue and Red. Castle, Castle Strike and flags are shared. Coins and 4 characters are your own', '파랑과 빨강으로 나눠 싸운다. 성·성의 일격·깃발은 팀 공유. 코인과 4명은 각자'],
  // --- v=27(呪文・シノビ・タイタン) ---
  '① 12体のキャラから4体と、呪文を1つ選ぶ': ['① Pick 4 of the 12 characters and 1 spell', '① 캐릭터 12명 중 4명과 주문 1개를 고른다'],
  '呪文はコインで何回でも使える(🌩️ 雷・❄️ 氷は道までドラッグ、🍃 追い風はタップ)': ['Spells cost coins and can be used any number of times (drag 🌩️ Thunder / ❄️ Ice onto a lane, tap 🍃 Tailwind)', '주문은 코인으로 몇 번이든 쓸 수 있다 (🌩️ 번개·❄️ 얼음은 길까지 드래그, 🍃 순풍은 탭)'],
  '呪文を1つ選ぶ': ['Pick 1 spell', '주문 1개 고르기'],
  'コインで何回でも使える': ['Costs coins. Use it as often as you like', '코인으로 몇 번이든 쓸 수 있어요'],
  '雷': ['Thunder', '번개'],
  '氷': ['Ice', '얼음'],
  '追い風': ['Tailwind', '순풍'],
  '選んだ道の敵ぜんぶに250ダメージ(城には当たらない)': ['250 damage to every enemy on the chosen lane (not the castle)', '고른 길의 적 전부에게 250 피해 (성에는 안 맞음)'],
  '選んだ道の敵を5秒固める(動かない・攻撃しない)': ['Freezes enemies on the chosen lane for 5s (no moving, no attacking)', '고른 길의 적을 5초 동안 얼린다 (못 움직이고 공격도 못 함)'],
  '味方全員が8秒速くなる(歩く×1.5・攻撃×1.4)': ['All allies speed up for 8s (walk ×1.5, attack ×1.4)', '아군 전원이 8초 동안 빨라진다 (걷기 ×1.5·공격 ×1.4)'],
  '道までドラッグして使う': ['Drag onto a lane to cast', '길까지 드래그해서 사용'],
  '{name}！': ['{name}!', '{name}!'],
  '相手の{name}！': ['Enemy {name}!', '상대의 {name}!'],
  'シノビ': ['Shinobi', '시노비'],
  'タイタン': ['Titan', '타이탄'],
  'ヴァイキング': ['Viking', '바이킹'],
  '3人で出る。足が速い。HPの多い敵(タンク)に3倍ダメージ': ['Comes as a team of 3. Fast. Triple damage to high-HP enemies (tanks)', '3명이 함께 나간다. 발이 빠르다. HP가 많은 적(탱커)에게 3배 피해'],
  'HP・攻撃アップ': ['HP and attack up', 'HP·공격 업'],
  '4人で出る': ['Comes as a team of 4', '4명이 함께 나간다'],
  'HPがとても多い。とても高くて、とても遅い。前でずっと止める': ['Enormous HP. Very expensive and very slow. Holds the front line', 'HP가 매우 많다. 아주 비싸고 아주 느리다. 앞에서 계속 막는다'],
  // --- 三つ城(城3つと中継所。2026-12-03) ---
  '⑤ 道は3本。城は左・真ん中・右の3つ。左右の道のまん中に中継所があり、HPを削りきると自分のものになる(コインが多くたまる・相手は通れない)': ['⑤ 3 lanes, 3 castles each (left, middle, right). The side lanes have an outpost in the middle: wear down its HP to take it (extra coins, and the enemy can’t pass it)', '⑤ 길은 3개. 성은 왼쪽·가운데·오른쪽 3개. 좌우 길 한가운데에 중계소가 있고, HP를 다 깎으면 내 것이 된다(코인이 더 쌓이고, 상대는 지나갈 수 없다)'],
  '中継所を取って、その先の相手の城を落とすと、道が曲がって相手の真ん中の城へ向かう': ['Hold an outpost and take the castle behind it: that lane then bends toward the enemy’s middle castle', '중계소를 차지하고 그 너머의 상대 성을 무너뜨리면, 길이 꺾여 상대의 가운데 성으로 향한다'],
  '⑥ 相手の城を2つ先に落としたほうが勝ち(5分たったら、落とした城の数 → 残った城のHPでくらべる)': ['⑥ First to take 2 enemy castles wins (after 5 minutes: castles taken, then remaining castle HP)', '⑥ 상대 성을 먼저 2개 무너뜨리면 승리(5분이 지나면 무너뜨린 성의 수 → 남은 성 HP로 비교)'],
  '中継所を取った！ コインが多くたまる': ['Outpost taken! You earn extra coins', '중계소 획득! 코인이 더 쌓인다'],
  '中継所を取られた…': ['The enemy took an outpost…', '중계소를 빼앗겼다…'],
  '城を1つ落とされた…': ['One of your castles fell…', '성 하나가 무너졌다…'],
  '相手の城を1つ落とした！': ['You took an enemy castle!', '상대 성 하나를 무너뜨렸다!'],
  '相手の城を2つ落とした！': ['You took 2 enemy castles!', '상대 성 2개를 무너뜨렸다!'],
  '城を2つ落とされた…': ['2 of your castles fell…', '성 2개가 무너졌다…'],
  '時間切れ。落とした城の数と、城のHPでくらべた': ['Time’s up. Decided by castles taken, then castle HP', '시간 종료. 무너뜨린 성의 수와 성 HP로 비교했어요'],
  '落とされた城の道には撃てない': ['Can’t strike a lane whose castle has fallen', '무너진 성의 길에는 쏠 수 없다'],
  '戦わない。城がけずられたら直す。城が無事なら自分の中継所を直す。中継所がなければバリケードを建てる': ['Doesn’t fight. Repairs a damaged castle. If the castle is fine, repairs your outpost; with no outpost, builds a barricade', '싸우지 않는다. 성이 깎이면 고친다. 성이 멀쩡하면 내 중계소를 고치고, 중계소가 없으면 바리케이드를 세운다'],
  '{label} ・ 相手: {foes}': ['{label} · vs {foes}', '{label} · 상대: {foes}'],
  '青と赤に分かれて戦う。城・城の一撃・中継所はチームで共有。コインと4体は1人ずつ': ['Split into Blue and Red. Castles, Castle Strike and outposts are shared. Coins and the 4 characters are per player', '파랑과 빨강으로 나뉘어 싸운다. 성·성의 일격·중계소는 팀이 함께 쓴다. 코인과 4체는 각자'],
};
