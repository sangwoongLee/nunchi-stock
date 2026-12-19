// 가짜 DOM과 가짜 P2P 연결로 화면 전체를 자동 플레이: node test/smoke.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const code = ['engine.js', 'app.js'].map(f => fs.readFileSync(path.join(root, f), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- 가짜 PeerJS ---
const peers = new Map();
class Emitter { constructor() { this.h = {}; } on(e, f) { (this.h[e] ||= []).push(f); } emit(e, ...a) { (this.h[e] || []).forEach(f => f(...a)); } }
class Conn extends Emitter { constructor() { super(); this.open = false; } send(m) { const o = this.other; const d = structuredClone(m); setTimeout(() => o.open && o.emit('data', d), 1); } close() { if (!this.open) return; this.open = false; this.other.open = false; this.emit('close'); this.other.emit('close'); } }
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
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = v) }, scrollY: 0, scrollTo() {} };
  if (withPeer) ctx.Peer = Peer;
  ctx.window = ctx; vm.createContext(ctx); code.forEach(c => vm.runInContext(c, ctx));
  const check = a => { if (/NaN|undefined|\[object/.test(app.innerHTML)) throw Error(`${name}: bad text after ${a}: ` + (app.innerHTML.match(/.{60}(NaN|undefined|\[object).{30}/) || [])[0]); };
  const c = {
    name, app, has: re => re.test(app.innerHTML), pick: re => [...app.innerHTML.matchAll(re)].map(m => m[1]),
    click(a, d = {}) { handlers.click({ target: { dataset: { a, ...d }, disabled: false, closest() { return this; } } }); check(a); },
    type(id, value, data = {}) { handlers.input({ target: { id, value, dataset: data } }); },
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
  if (!gs[0].has(/아직 공개되지 않은 규칙/) || !H.has(/공개된 규칙 0 \/ 20/)) throw Error('hidden rules not shown');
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
