// 가짜 DOM과 가짜 P2P 연결로 화면 전체를 자동 플레이: node test/smoke.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const code = ['engine.js', 'app.js'].map(f => fs.readFileSync(path.join(root, f), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- 가짜 PeerJS ---
const peers = new Map();
class Emitter { constructor() { this.h = {}; } on(e, f) { (this.h[e] ||= []).push(f); } emit(e, ...a) { (this.h[e] || []).forEach(f => f(...a)); } }
const sent = []; class Conn extends Emitter { constructor() { super(); this.open = false; } send(m) { const o = this.other; const d = structuredClone(m); if (d && d.t === 'state') sent.push(d); setTimeout(() => o.open && o.emit('data', d), 1); } close() { if (!this.open) return; this.open = false; this.other.open = false; this.emit('close'); this.other.emit('close'); } }
class Peer extends Emitter {
  constructor(id) { super(); if (typeof id !== 'string') id = 'anon' + Math.random(); this.id = id;
    setTimeout(() => { if (peers.has(id)) return this.emit('error', { type: 'unavailable-id' }); peers.set(id, this); this.emit('open', id); }, 2); }
  connect(target) { const a = new Conn(), b = new Conn(); a.other = b; b.other = a;
    setTimeout(() => { const t = peers.get(target); if (!t) return this.emit('error', { type: 'peer-unavailable' }); t.emit('connection', b); a.open = b.open = true; a.emit('open'); b.emit('open'); }, 2); return a; }
  destroy() { if (peers.get(this.id) === this) peers.delete(this.id); }
  reconnect() {}
}

function client(name, withPeer = true) {
  const handlers = {}, app = { innerHTML: '', querySelector: () => null }, store = {};
  const ctx = { console, Math, JSON, String, Array, Object, Number, Date, Map, Set, setTimeout, clearTimeout, structuredClone,
    document: { getElementById: () => app, addEventListener: (t, f) => (handlers[t] = f), querySelector: () => null },
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = v), removeItem: k => delete store[k] }, scrollY: 0, scrollTo() {},
    btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary') };
  if (withPeer) ctx.Peer = Peer;
  ctx.window = ctx; vm.createContext(ctx); code.forEach(c => vm.runInContext(c, ctx));
  const check = a => { if (/NaN|undefined|\[object/.test(app.innerHTML)) throw Error(`${name}: bad text after ${a}: ` + (app.innerHTML.match(/.{60}(NaN|undefined|\[object).{30}/) || [])[0]); };
  const c = {
    name, app, has: re => re.test(app.innerHTML), pick: re => [...app.innerHTML.matchAll(re)].map(m => m[1]),
    click(a, d = {}) { handlers.click({ target: { dataset: { a, ...d }, disabled: false, closest() { return this; } } }); check(a); },
    type(id, value, data = {}) { handlers.input({ target: { id, value, dataset: data } }); },
    change(e, value, type = 'text') { handlers.change({ target: { id: 'e-' + e, value: String(value), type, checked: !!value, dataset: { e } } }); check('change ' + e); },
    // 주문 화면이면 무작위로 사고팔고 확정
    trade() {
      const buy = c.pick(/data-a="max" data-j="(\d+)" (?!disabled)/g);
      if (buy.length) c.click('max', { j: buy[Math.floor(Math.random() * buy.length)] });
      const sell = c.pick(/data-a="b" data-j="(\d+)" data-d="-5" (?!disabled)/g);
      if (sell.length && Math.random() < .6) c.click('b', { j: sell[0], d: '-5' });
      c.click('confirm');
    },
  };
  return c;
}

(async () => {
  // 1) 한 폰으로: 2~8명, 사람 여럿
  const L = client('local', false);
  let games = 0;
  for (let g = 0; g < 21; g++) {
    const n = 2 + (g % 7), hu = 1 + (g % Math.min(n, 3));
    L.click('n', { v: String(n) });
    for (let i = 0; i < n; i++) L.click('ai', { i: String(i), v: i < hu ? '0' : '1' });
    for (let i = hu; i < n; i++) for (let k = 0; k < (g + i) % 4; k++) L.click('sty', { i: String(i) });
    if (g % 5 === 1) L.click('newrules'); if (g % 5 === 2) L.click('classic'); L.click('hide', { v: g % 2 ? '1' : '0' });
    L.click('r', { v: ['8', '10', '12', '15'][g % 4] });
    L.click('start');
    let guard = 0;
    while (!L.has(/data-a="again"/) && guard++ < 2000) {
      if (L.has(/data-a="go"/)) L.click('go');
      else if (L.has(/data-a="confirm"/) && !L.has(/class="charts"/) && Math.random() < .3) { L.click('f', { v: 'chart' }); if (!L.has(/class="charts"/)) throw Error('no chart grid'); L.click('f', { v: 'all' }); L.trade(); }
      else if (L.has(/data-a="confirm"/)) L.trade();
      else if (L.has(/data-a="next"/)) { if (hu < n && !L.has(/컴퓨터 한마디/)) throw Error('no computer notes'); L.click('next'); }
      else throw Error('local stuck');
    }
    if (!L.has(/우승/)) throw Error('local no end');
    games++; L.click('home');
  }
  // 규칙 만들기: 직접 만든 규칙, 라이벌 짝 맞추기, 숫자 고치기, 공유 코드
  L.click('emake'); if (!L.has(/규칙 만들기/) || !L.has(/data-a="ej"/)) throw Error('editor');
  L.click('ej', { i: '3' }); L.change('t', 'custom'); L.click('eadd', { w: 'conds' });
  L.change('a.conds.0.x', 'round'); L.change('a.conds.0.op', 'mul'); L.change('a.conds.0.v', 3); L.change('a.conds.0.eff', 20);
  L.change('a.terms.0.x', 'other'); L.change('tg', 0); L.change('a.tag', '따라쟁이'); L.type('e-name', '내가만든주', { e: 'name' }); L.change('px', 150);
  if (!L.has(/라운드 번호가 3의 배수이면 \+20%/) || !L.has(/외톨이로보틱스의 이번 등락률의 \+5%만큼/)) throw Error('custom text: ' + (L.app.innerHTML.match(/카드 문장: [^<]+/) || [])[0]);
  L.click('ej', { i: '5' }); L.change('tg', 9); if (!L.has(/그늘전력도 해돋이태양광의 라이벌로/)) throw Error('duel pairing');
  L.click('ej', { i: '10' }); L.change('a.u', 7); if (!L.has(/매 라운드 \+7%/)) throw Error('number edit');
  L.click('ecopy'); const code = (L.app.innerHTML.match(/id="ecodeout"[^>]*>([^<]+)</) || [])[1]; if (!code || !code.startsWith('NS1.')) throw Error('share code');
  L.click('eclassic'); L.type('ecode', code); L.click('eload'); if (!L.has(/코드의 규칙을 불러왔어요/) || !L.has(/내가만든주/)) throw Error('code load');
  L.click('esave'); if (!L.has(/내 규칙/) || L.has(/규칙 만들기<\/h1>/)) throw Error('save');
  for (let g = 0; g < 4; g++) {
    L.click('n', { v: '4' }); L.click('hide', { v: g % 2 ? '0' : '1' }); L.click('r', { v: '8' }); L.click('start');
    let guard = 0;
    while (!L.has(/data-a="again"/) && guard++ < 500) { if (L.has(/data-a="go"/)) L.click('go'); else if (L.has(/data-a="confirm"/)) L.trade(); else if (L.has(/data-a="next"/)) L.click('next'); else throw Error('custom stuck'); }
    if (!L.has(/따라쟁이/)) throw Error('custom rule not shown at end');
    L.click('home');
  }
  L.click('classic'); L.click('mine'); if (!L.has(/내 규칙/)) throw Error('load mine');
  console.log('editor OK');
  L.click('mode', { v: 'online' }); if (!L.has(/GitHub에 올린 게임 주소/)) throw Error('no-peer notice');
  console.log('local OK', games, 'games');

  // 2) 온라인: 방장 + 손님 3명 + 컴퓨터 2명
  const H = client('host'), gs = [client('g1'), client('g2'), client('g3')];
  H.click('mode', { v: 'online' }); H.type('myname', '아가곰'); H.click('host'); await sleep(20);
  const roomCode = H.pick(/class="podium"[^>]*>(\d{5})</g)[0];
  if (!roomCode || !H.has(/친구에게/)) throw Error('host lobby');
  for (const [k, g] of gs.entries()) { g.click('mode', { v: 'online' }); g.type('myname', '친구' + (k + 1)); g.type('joincode', roomCode); g.click('join'); }
  await sleep(40);
  if (!H.has(/참가자 4 \/ 8/)) throw Error('guests not joined: ' + H.pick(/참가자 (\d)/g));
  H.click('addai'); H.click('addai'); H.click('seatsty', { i: '4' }); H.click('seatsty', { i: '4' }); await sleep(10);
  if (!gs[0].has(/공격형/)) throw Error('guest sees no style');
  if (!gs[0].has(/참가자 6 \/ 8/) || !gs[0].has(/로봇 팽/)) throw Error('guest lobby sync');
  H.click('r', { v: '8' }); H.click('hstart'); await sleep(20);
  if (!gs[0].has(/class="blank"/) || !H.has(/드러난 단어 0 \/ \d+/)) throw Error('hidden words not shown');
  { const m = sent[sent.length - 1]; const hid = m.st.rules.filter(r => r.t === 'hidden'); if (hid.length !== 20 || hid.some(r => Object.keys(r.a).length || r.segs.some(g => g.h && 'x' in g))) throw Error('hidden words leaked'); }
  const all = [H, ...gs];
  for (let r = 1; r <= 8; r++) {
    for (const c of all) { if (!c.has(/data-a="confirm"/)) throw Error(c.name + ' not trading in round ' + r); }
    H.trade(); await sleep(10);
    if (!H.has(/주문 완료/) || !gs[0].has(/주문 낸 사람 3 \/ 6/)) throw Error('submit sync');
    gs[0].trade(); await sleep(10); gs[0].click('unorder'); await sleep(10); gs[0].trade();
    if (r === 3) { // 한 명 연결 끊김 → 다시 연결
      gs[2].click('quit'); gs[2].click('quit'); await sleep(10);
      gs[2].click('rejoin'); await sleep(30);
      if (!gs[2].has(/data-a="confirm"/)) throw Error('rejoin failed');
    }
    gs[1].trade(); gs[2].trade(); await sleep(40);
    for (const c of all) if (!c.has(/라운드 결과/) || !c.has(/컴퓨터 한마디/)) throw Error(c.name + ' no reveal/notes r' + r);
    if (gs[0].has(/data-a="next"/)) throw Error('guest has next');
    H.click('next'); await sleep(20);
  }
  for (const c of all) if (!c.has(/우승/)) throw Error(c.name + ' no end');
  const w = H.pick(/<h1 class="podium">([^<]+)</g)[0]; if (gs.some(g => g.pick(/<h1 class="podium">([^<]+)</g)[0] !== w)) throw Error('winner mismatch');
  // 같은 방에서 다시 → 대기실
  H.click('hlobby'); await sleep(20); if (!gs[1].has(/방장이 시작하면/)) throw Error('back to lobby');
  // 손님이 안 낸 채로 방장이 강제 진행
  H.click('hstart'); await sleep(20); H.trade(); H.click('force'); H.click('force'); await sleep(20);
  if (!gs[0].has(/1라운드 결과/)) throw Error('force');
  // 꽉 찬 방
  for (let i = 0; i < 2; i++) H.click('addai');
  console.log('online OK, room', roomCode, 'winner', w);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
