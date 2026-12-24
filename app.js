/* 눈치 증시 — 화면과 진행 (한 폰으로 / 온라인 방) */
{
const app = document.getElementById('app');
const KEY = 'nunchi-stock-v3';
const IS_ARTIFACT = !!window.NUNCHI_ARTIFACT;
const BOT = ['로봇 팽', '로봇 두더지', '로봇 너구리', '로봇 수달', '로봇 고슴도치', '로봇 다람쥐', '로봇 판다'];
const MAX = 8, PREFIX = 'nunchi-stock-room-', ROUNDS = [8, 10, 12, 15];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = x => Math.round(x).toLocaleString('ko-KR') + '냥';
const pf = x => (x > 0 ? '+' : '') + (Math.round(x * 10) / 10).toFixed(1) + '%';
const cls = x => x > 0.05 ? 'up' : x < -0.05 ? 'dn' : '';
const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 12);
const zero = () => Array(20).fill(0);
let G, armed = false;

// 온라인: 연결 객체는 저장하지 않음
const net = { peer: null, conns: new Map(), conn: null, timer: 0 };
const canOnline = () => typeof Peer !== 'undefined';
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
const cid = (() => { let c = store.get('nunchi-cid'); if (!c) { c = Math.random().toString(36).slice(2, 12); store.set('nunchi-cid', c); } return c; })();

function fresh() {
  return { scr: 'setup', mode: 'local', myname: '아가곰', joincode: '', filter: 'all',
    setup: { n: 3, rounds: 15, hide: true, rules: { kind: 'classic' }, slots: [{ name: '아가곰', ai: false }, ...BOT.map(b => ({ name: b, ai: 'bot', style: 'random' }))] } };
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(G)); } catch (e) {} }
function load() { try { const d = JSON.parse(localStorage.getItem(KEY)); return d && d.scr ? d : null; } catch (e) { return null; } }
const online = () => G.mode === 'online' && (G.room || G.view);
const isHost = () => G.mode === 'online' && !!G.room;
const humans = () => G.st.players.map((p, i) => p.ai ? -1 : i).filter(i => i >= 0);
const setupRules = () => G.setup.rules?.kind === 'random' ? genRules(G.setup.rules.seed) : G.setup.rules?.kind === 'custom' && Array.isArray(G.setup.rules.set) ? G.setup.rules.set : CLASSIC;
const ruleLabel = () => G.setup.rules?.kind === 'random' ? `새 규칙 #${G.setup.rules.seed % 10000}` : G.setup.rules?.kind === 'custom' ? '내 규칙' : '기본 규칙';
const kindLabel = k => k === 'host' ? '방장' : k === 'ai' ? '컴퓨터' : '사람';
const styleName = k => STYLES[k] ? STYLES[k].name : '성향 무작위';
const STYLE_OPTS = ['random', ...STYLE_KEYS];
const nextStyle = k => STYLE_OPTS[(STYLE_OPTS.indexOf(k) + 1) % STYLE_OPTS.length];

// ---------- 컴퓨터 주문 ----------
// 컴퓨터는 성향대로, 공개된 규칙은 계산하고 가려진 규칙은 가격 흐름으로 추리해서 둔다
function kickAi() {
  const st = G.st; G.notes = G.notes || {};
  st.players.forEach((p, i) => {
    if (!p.ai || G.orders[i]) return;
    const plan = aiPlan(st, i, Math.random, 6, p.style);
    G.orders[i] = plan.o; G.notes[i] = plan.note;
  });
}

// ---------- 한 폰으로 ----------
function startLocal() {
  const s = G.setup, sl = s.slots.slice(0, s.n);
  if (!sl.some(p => !p.ai)) { G.err = '사람이 최소 1명은 있어야 해요.'; return; }
  G.err = '';
  const sty = assignStyles(sl.map(p => p.ai ? p.style : null), Math.random);
  const pl = sl.map((p, i) => ({ name: cleanName(p.name) || (p.ai ? BOT[i % BOT.length] : '플레이어 ' + (i + 1)), ai: p.ai ? 'bot' : false, style: p.ai ? sty[i] : null }));
  G.st = newGame(pl, s.rounds, 1000, Math.floor(Math.random() * 4e9), setupRules(), s.hide);
  beginLocalRound();
}
function beginLocalRound() {
  const st = G.st;
  G.orders = st.players.map(() => null); G.notes = {}; kickAi();
  G.cur = humans()[0]; G.draft = zero(); G.filter = 'all';
  G.scr = humans().length > 1 ? 'cover' : 'trade';
  countdown(`${st.round}라운드 시작`);
}
function finishLocal() {
  kickAi(); resolve(G.st, G.orders.map(o => o || zero()), G.notes); G.scr = 'reveal';
}
function confirmLocal() {
  G.orders[G.cur] = G.draft.slice();
  const next = humans().find(i => i > G.cur);
  if (next !== undefined) { G.cur = next; G.draft = zero(); G.filter = 'all'; G.scr = 'cover'; return; }
  finishLocal();
}

// ---------- 온라인: 방장 ----------
function newCode() { return String(Math.floor(10000 + Math.random() * 90000)); }
function hostOpen(resume) {
  if (!canOnline()) { G.err = '이 화면에서는 온라인 방을 열 수 없어요.'; return; }
  const name = cleanName(G.myname) || '방장';
  if (!resume) G.room = { code: newCode(), phase: 'lobby', seats: [{ name, kind: 'host', cid, on: true }] };
  else G.room.seats.forEach(s => { if (s.kind === 'net') s.on = false; });
  G.view = null; G.live = false; G.err = '';
  closeNet();
  let tries = 0;
  const open = () => {
    const p = new Peer(PREFIX + G.room.code, { debug: 0 });
    net.peer = p;
    p.on('open', () => { G.live = true; if (G.room.phase === 'round') kickAi(); render(true); });
    p.on('connection', c => {
      c.on('data', m => hostMsg(c, m));
      c.on('close', () => { const s = G.room?.seats.find(x => x.cid === c.cid); if (s && net.conns.get(c.cid) === c) { s.on = false; net.conns.delete(c.cid); broadcast(); render(true); } });
    });
    p.on('disconnected', () => { try { p.reconnect(); } catch (e) {} });
    p.on('error', e => {
      if (e.type === 'unavailable-id' && !resume && tries++ < 4) { p.destroy(); G.room.code = newCode(); open(); return; }
      G.err = e.type === 'unavailable-id' ? '방 번호가 아직 사용 중이에요. 잠시 뒤 다시 열어 주세요.' : '온라인 연결에 문제가 생겼어요 (' + esc(e.type) + ').';
      render(true);
    });
  };
  open();
  G.scr = scrFor();
}
function seatOf(c) { return G.room.seats.findIndex(s => s.cid === c); }
function hostMsg(conn, m) {
  if (!m || typeof m !== 'object' || !G.room) return;
  const R = G.room;
  if (m.t === 'join') {
    const c = String(m.cid || '').slice(0, 40), name = cleanName(m.name) || '손님';
    if (!c || c === cid) return;
    let i = seatOf(c);
    if (i < 0) {
      if (R.phase !== 'lobby' || R.seats.length >= MAX) { conn.send({ t: 'full', started: R.phase !== 'lobby' }); return; }
      R.seats.push({ name, kind: 'net', cid: c, on: true }); i = R.seats.length - 1;
    } else { R.seats[i].on = true; if (R.phase === 'lobby') R.seats[i].name = name; }
    conn.cid = c; net.conns.set(c, conn);
    broadcast(); render(true); return;
  }
  const i = seatOf(conn.cid); if (i < 0 || R.phase !== 'round' || !G.st) return;
  if (m.t === 'order' && m.round === G.st.round) {
    G.orders[i] = Array.from({ length: 20 }, (_, j) => Math.max(-9999, Math.min(9999, (Array.isArray(m.order) ? m.order[j] : 0) | 0)));
    checkAll(); return;
  }
  if (m.t === 'unorder' && m.round === G.st.round) { G.orders[i] = null; broadcast(); render(true); }
}
function hostStart() {
  const R = G.room;
  R.seats = R.seats.filter(s => s.kind !== 'net' || s.on);
  if (R.seats.length < 2) { G.err = '2명 이상이어야 시작할 수 있어요.'; return; }
  G.err = '';
  const sty = assignStyles(R.seats.map(s => s.kind === 'ai' ? s.style : null), Math.random);
  G.st = newGame(R.seats.map((s, i) => ({ name: s.name, ai: s.kind === 'ai' ? 'bot' : false, style: s.kind === 'ai' ? sty[i] : null })), G.setup.rounds, 1000, Math.floor(Math.random() * 4e9), setupRules(), G.setup.hide);
  hostRound();
}
function hostRound() {
  const st = G.st;
  G.orders = st.players.map(() => null); G.notes = {}; kickAi();
  G.room.phase = 'round'; G.cur = 0; G.draft = zero(); G.filter = 'all';
  broadcast(); G.scr = scrFor(); countdown(`${st.round}라운드 시작`);
}
function checkAll(force) {
  if (G.orders.every(Boolean) || force) {
    resolve(G.st, G.orders.map(o => o || zero()), G.notes);
    G.room.phase = 'reveal';
  }
  broadcast(); G.scr = scrFor(); render(true);
}
function hostNext() {
  if (G.st.round > G.st.rounds) { G.room.phase = 'end'; broadcast(); G.scr = scrFor(); }
  else hostRound();
}
function hostLobby() { G.room.phase = 'lobby'; G.st = null; G.orders = null; G.room.seats = G.room.seats.filter(s => s.kind !== 'net' || s.on); broadcast(); G.scr = scrFor(); }
// 참가자에게 보내는 상태: 아직 가려진 규칙, 그 규칙의 계산 이유, 난수 상태는 빼고 보냄
function publicState() {
  const st = G.st; if (!st) return null;
  const known = revealedSet(st), cnt = revealCount(st, st.round);
  const rest = st.tokOrder.slice(cnt).sort((a, b) => a - b);
  return { ...st, rs: 0, seed: 0, tokOrder: st.tokOrder.slice(0, cnt).concat(rest),
    rules: st.rules.map((s, j) => known[j] ? s : { name: s.name, sec: s.sec, px: s.px, t: 'hidden', a: {}, tg: null, segs: maskedSegs(st, j).map(g => g.h ? { k: g.k, h: true, i: g.i } : g) }),
    mem: st.mem.map((m, j) => known[j] ? m : {}),
    log: st.log.map(L => ({ ...L, why: L.why.map((w, j) => known[j] ? w : '') })) };
}
function pub(c) {
  const R = G.room;
  return { t: 'state', code: R.code, phase: R.phase, rounds: G.setup.rounds, rules: ruleLabel(), hide: G.setup.hide, me: seatOf(c),
    seats: R.seats.map(s => ({ name: s.name, kind: s.kind, style: s.style, on: s.on })),
    submitted: R.phase === 'round' && G.orders ? G.orders.map(o => !!o) : [], st: publicState() };
}
function broadcast() { const shared = G.room ? pub('') : null; for (const [c, conn] of net.conns) if (conn.open) { try { conn.send({ ...shared, me: seatOf(c) }); } catch (e) {} } save(); }

// ---------- 온라인: 참가자 ----------
function guestJoin(code) {
  if (!canOnline()) { G.err = '이 화면에서는 온라인 방에 들어갈 수 없어요.'; return; }
  code = String(code || '').replace(/\D/g, '');
  if (code.length !== 5) { G.err = '방 번호 5자리를 넣어 주세요.'; return; }
  G.joincode = code; G.room = null; G.err = ''; G.scr = 'conn';
  closeNet();
  const p = new Peer({ debug: 0 }); net.peer = p;
  clearTimeout(net.timer);
  net.timer = setTimeout(() => { if (G.scr === 'conn') { G.err = '방을 찾지 못했어요. 번호를 확인하고, 방장 화면이 켜져 있는지 봐 주세요.'; G.scr = 'setup'; closeNet(); render(true); } }, 15000);
  p.on('open', () => {
    const c = p.connect(PREFIX + code, { reliable: true }); net.conn = c;
    c.on('open', () => c.send({ t: 'join', cid, name: cleanName(G.myname) || '손님' }));
    c.on('data', guestMsg);
    c.on('close', () => { if (net.conn === c) { G.lost = true; render(true); } });
  });
  p.on('error', e => {
    clearTimeout(net.timer);
    G.err = e.type === 'peer-unavailable' ? '그 번호의 방이 없어요. 번호를 확인해 주세요.' : '온라인 연결에 문제가 생겼어요 (' + esc(e.type) + ').';
    if (G.scr === 'conn') G.scr = 'setup'; else G.lost = true;
    render(true);
  });
}
// 방장이 보낸 상태도 그대로 믿지 않고 모양을 확인
function validState(st) {
  if (st === null) return true;
  if (!st || !Array.isArray(st.rules) || st.rules.length !== 20 || !Array.isArray(st.players) || !st.players.length || st.players.length > MAX) return false;
  if (!st.rules.every(okRule) || !Array.isArray(st.tokN) || st.tokN.length !== 20 || !st.tokN.every(Number.isInteger)) return false;
  return Array.isArray(st.prices) && st.prices.length === 20 && st.prices.every(Number.isFinite) && Array.isArray(st.log) && Array.isArray(st.hist) && Array.isArray(st.tokOrder);
}
function guestMsg(m) {
  if (!m || typeof m !== 'object') return;
  clearTimeout(net.timer);
  if (m.t === 'full') { G.err = m.started ? '이미 시작한 방이에요.' : '방이 꽉 찼어요 (최대 8명).'; G.scr = 'setup'; G.view = null; closeNet(); render(true); return; }
  if (m.t !== 'state' || !validState(m.st)) return;
  const prev = G.st?.round;
  G.view = m; G.st = m.st; G.cur = m.me; G.lost = false;
  if (G.st && G.st.round !== prev) { G.draft = zero(); G.filter = 'all'; if (m.phase === 'round' && prev !== undefined) countdown(`${G.st.round}라운드 시작`); }
  G.scr = scrFor(); render(true);
}
function guestSend(o) { try { net.conn?.send(o); } catch (e) {} }
function closeNet() { try { net.conn?.close(); } catch (e) {} try { net.peer?.destroy(); } catch (e) {} net.conn = null; net.peer = null; net.conns.clear(); }

function phase() { return isHost() ? G.room.phase : G.view?.phase; }
function submitted() { return isHost() ? (G.room.phase === 'round' && G.orders ? G.orders.map(o => !!o) : []) : (G.view?.submitted || []); }
function seats() { return isHost() ? G.room.seats : (G.view?.seats || []); }
function scrFor() {
  const ph = phase();
  if (ph === 'lobby') return 'lobby';
  if (ph === 'round') return submitted()[G.cur] ? 'wait' : 'trade';
  if (ph === 'reveal') return 'reveal';
  if (ph === 'end') return 'end';
  return 'setup';
}
function confirmOrder() {
  if (!online()) return confirmLocal();
  if (isHost()) { G.orders[0] = G.draft.slice(); checkAll(); return; }
  guestSend({ t: 'order', round: G.st.round, order: G.draft.slice() });
  G.view.submitted = G.view.submitted.slice(); G.view.submitted[G.cur] = true; G.scr = 'wait';
}
function unorder() {
  if (isHost()) { G.orders[0] = null; broadcast(); }
  else { guestSend({ t: 'unorder', round: G.st.round }); G.view.submitted[G.cur] = false; }
  G.scr = 'trade';
}

// ---------- 주문 ----------
function preview() {
  const p = G.st.players[G.cur], P = G.st.prices; let c = p.cash;
  G.draft.forEach((q, j) => { if (q < 0) c -= q * P[j]; });
  G.draft.forEach((q, j) => { if (q > 0) c -= q * P[j]; });
  return c;
}
function bump(j, d) {
  const p = G.st.players[G.cur];
  G.draft[j] = Math.max(G.draft[j] + d, -p.hold[j]);
  while (preview() < 0 && G.draft[j] > 0) G.draft[j]--;
}
function maxBuy(j) { const P = G.st.prices[j]; G.draft[j] = Math.max(0, G.draft[j]); G.draft[j] += Math.floor(preview() / P); }
const holdersOf = j => G.st.players.filter(p => p.hold[j] > 0).length;
const nameOf = j => esc(G.st.rules[j].name);
const known = () => revealedSet(G.st);
// 규칙 문장을 화면용으로: 가려진 단어는 빈칸, 이번에 새로 드러난 단어는 강조
const BLANK = { n: '?', w: '???', s: '종목?', t: '???' };
const freshTok = (st, L) => new Set(L ? st.tokOrder.slice(revealCount(st, L.round), revealCount(st, st.round)) : []);
function ruleParts(st, j, fresh) {
  const segs = maskedSegs(st, j), hide = st.hide;
  const show = g => g.h ? `<span class="blank" title="가려진 단어">${BLANK[g.k] || '?'}</span>` : !g.k ? esc(g.x) : fresh?.has(j * 100 + g.i) ? `<mark class="fresh">${esc(g.x)}</mark>` : hide ? `<span class="kw">${esc(g.x)}</span>` : esc(g.x);
  const tag = segs[0]?.k === 't' ? segs[0] : null;
  return { tag: tag ? show(tag) : '', body: segs.slice(tag ? 1 : 0).map(show).join('') };
}

// ---------- 차트 ----------
const histOf = j => [G.st.rules[j].px, ...G.st.log.map(l => l.after[j])];
function spark(h, height) {
  const lo = Math.min(...h), hi = Math.max(...h), span = hi - lo || 1, n = h.length;
  const y = v => 3 + (1 - (v - lo) / span) * 26, x = k => n < 2 ? (k ? 100 : 0) : k / (n - 1) * 100;
  const pts = (n < 2 ? [h[0], h[0]] : h).map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const c = h[n - 1] > h[0] ? 'var(--up)' : h[n - 1] < h[0] ? 'var(--dn)' : 'var(--mut)';
  return `<svg class="spark" viewBox="0 0 100 32" preserveAspectRatio="none" style="height:${height}px" aria-hidden="true"><line x1="0" x2="100" y1="${y(h[0]).toFixed(1)}" y2="${y(h[0]).toFixed(1)}" stroke="var(--line)" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/><polyline fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="${pts}"/></svg>`;
}
function chartGrid() {
  const k = known();
  return `<div class="charts">${G.st.rules.map((t, j) => { const h = histOf(j), ch = (h[h.length - 1] / h[0] - 1) * 100;
    return `<div class="chartbox"><div class="row"><b class="small">${nameOf(j)}</b><span class="sp"></span><b>${h[h.length - 1]}</b></div>${spark(h, 54)}<div class="row small mut"><span>${ruleParts(G.st, j).tag}</span><span class="sp"></span><span class="${cls(ch)}">처음부터 ${pf(ch)}</span></div></div>`; }).join('')}</div>
  <p class="small mut">점선은 시작 가격이에요. 라운드마다 한 칸씩 이어져요.</p>`;
}

// ---------- 라운드 시작 카운트다운 ----------
function countdown(label) {
  if (typeof document.createElement !== 'function') return;
  document.getElementById('cd')?.remove();
  const o = document.createElement('div'); o.id = 'cd'; o.className = 'cd'; o.setAttribute('role', 'status');
  document.body.appendChild(o);
  const steps = ['3', '2', '1', label]; let k = 0;
  const show = () => {
    if (k >= steps.length) { o.remove(); return; }
    o.innerHTML = `<span class="${k === 3 ? 'go' : ''}">${esc(steps[k])}</span>`;
    k++; setTimeout(show, k === 4 ? 700 : 780);
  };
  show();
}

// ---------- 화면 ----------
const seg = (a, v, cur, label) => `<button data-a="${a}" data-v="${v}" aria-pressed="${cur}">${label}</button>`;
function rulesPanel(canEdit) {
  const s = G.setup, kind = s.rules?.kind || 'classic', mine = store.get(MYKEY);
  const probe = newGame([{ name: 'a' }, { name: 'b' }], s.rounds, 1000, 1, setupRules(), true);
  const btns = canEdit ? `<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px"><button data-a="emake">규칙 만들기</button><button data-a="newrules">무작위 새 규칙</button>${kind !== 'classic' ? '<button data-a="classic">기본 규칙</button>' : ''}${mine && kind !== 'custom' ? '<button data-a="mine">내 규칙 불러오기</button>' : ''}</div>` : '';
  return `<div class="card"><div class="row"><b>규칙</b><span class="tag">${esc(ruleLabel())}</span></div>${btns}
    <div class="row seg" style="margin-top:8px"><b style="width:5.5em">단어 가리기</b>${canEdit ? seg('hide', 1, s.hide, '가리기') + seg('hide', 0, !s.hide, '다 보이기') : `<span>${s.hide ? '가리기' : '다 보이기'}</span>`}</div>
    <p class="small mut" style="margin:6px 0 0">${s.hide ? `규칙 문장 속 숫자·핵심 낱말·종목 이름 ${tokTotal(probe)}개가 가려진 채 시작하고, 라운드마다 몇 개씩 드러나요. ${s.rounds}라운드 게임이면 ${allRevealRound(probe)}라운드에 모두 보여요. 컴퓨터도 가려진 단어는 모른 채 추리해요.` : '처음부터 모든 규칙이 보여요.'}</p>
    ${G.ruleNotes?.length ? `<p class="small" role="status" style="margin:6px 0 0">${G.ruleNotes.map(esc).join('<br>')}</p>` : ''}</div>`;
}

// ---------- 규칙 만들기 ----------
const MYKEY = 'nunchi-myrules';
const clone = x => JSON.parse(JSON.stringify(x));
const TYPE_OPTS = Object.keys(TPL).filter(t => t !== 'custom');
const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`;
// 평균·청개구리는 같은 업종에서 따라갈 종목을 바로 채워 미리보기가 맞게
function autoTargets(set) {
  set.forEach((x, j) => { if (x.t === 'secavg' || x.t === 'contra') x.tg = set.map((y, k) => k !== j && y.sec === x.sec && phOf(y) <= 2 && !['secavg', 'contra'].includes(y.t) ? k : -1).filter(k => k >= 0); });
}
function openEditor() { G.edit = { set: clone(setupRules()), j: null, notes: [], code: '', paste: '', back: G.scr }; autoTargets(G.edit.set); G.err = ''; G.scr = 'edit'; }
function tplForm(r, j, set) {
  const segs = parseSegs(rawText(r, 4, set));
  const targets = r.t === 'duel' ? set.map((y, k) => k !== j ? k : -1).filter(k => k >= 0) : set.map((y, k) => k !== j && phOf(y) === 1 ? k : -1).filter(k => k >= 0);
  return `<p class="rule ed">${segs.map(g => {
    if (!g.k) return esc(g.x);
    if (g.k === 'n') return `<input class="ein" type="number" step="any" inputmode="numeric" id="e-a.${esc(g.key)}" data-e="a.${esc(g.key)}" value="${esc(g.x)}" aria-label="숫자">`;
    if (g.k === 's') return `<select id="e-tg" data-e="tg" aria-label="대상 종목">${r.tg === null || r.tg === undefined ? '<option value="">고르기</option>' : ''}${targets.map(k => opt(k, set[k].name, r.tg)).join('')}</select>`;
    return `<b>${esc(g.x)}</b>`;
  }).join('')}</p>
  ${r.t === 'duel' ? '<p class="small mut">라이벌을 고르면 그 종목도 이 종목의 라이벌로 바뀌어요.</p>' : ''}
  ${r.t === 'secavg' || r.t === 'contra' ? '<p class="small mut">같은 업종의 일반 종목을 자동으로 따라가요.</p>' : ''}`;
}
function customForm(r, j, set) {
  const A = r.a, subj = cur => Object.keys(SUBJ).map(x => opt(x, SUBJ[x].w, cur)).join('');
  const terms = A.terms.map((t, i) => `<div class="erow"><select id="e-a.terms.${i}.x" data-e="a.terms.${i}.x" aria-label="어떤 값">${subj(t.x)}</select><span>${SUBJ[t.x].pct ? '의' : `1${SUBJ[t.x].unit || ''}당`}</span><input class="ein" type="number" step="any" id="e-a.terms.${i}.k" data-e="a.terms.${i}.k" value="${t.k}" aria-label="몇 %"><span>%${SUBJ[t.x].pct ? '만큼' : ''}</span><button data-a="edel" data-w="terms" data-i="${i}">빼기</button></div>`).join('');
  const conds = A.conds.map((q, i) => `<div class="erow"><span>만약</span><select id="e-a.conds.${i}.x" data-e="a.conds.${i}.x" aria-label="어떤 값">${subj(q.x)}</select><select id="e-a.conds.${i}.op" data-e="a.conds.${i}.op" aria-label="비교">${Object.keys(OPS).map(o => opt(o, OPS[o], q.op)).join('')}</select>${q.op === 'even' || q.op === 'odd' ? '' : `<input class="ein" type="number" step="any" id="e-a.conds.${i}.v" data-e="a.conds.${i}.v" value="${q.v}" aria-label="기준 값">`}<span>이면</span><input class="ein" type="number" step="any" id="e-a.conds.${i}.eff" data-e="a.conds.${i}.eff" value="${q.eff}" aria-label="몇 %"><span>%</span><button data-a="edel" data-w="conds" data-i="${i}">빼기</button></div>`).join('');
  const needT = [...A.terms, ...A.conds].some(q => q.x === 'other');
  const targets = set.map((y, k) => k !== j && phOf(y) <= 2 && y.t !== 'custom' ? k : -1).filter(k => k >= 0);
  return `<div class="egrid"><label>규칙 이름<input id="e-a.tag" data-e="a.tag" maxlength="10" value="${esc(A.tag)}"></label>
    <label>기본 등락 (매 라운드 %)<input type="number" id="e-a.base" data-e="a.base" value="${A.base}"></label></div>
    <p class="small" style="margin:10px 0 4px"><b>값에 따라 더하기</b> (최대 2개)</p>${terms}${A.terms.length < 2 ? '<button data-a="eadd" data-w="terms">+ 더하기 추가</button>' : ''}
    <p class="small" style="margin:10px 0 4px"><b>조건</b> (최대 3개, 맞으면 더해요)</p>${conds}${A.conds.length < 3 ? '<button data-a="eadd" data-w="conds">+ 조건 추가</button>' : ''}
    ${needT ? `<label style="display:block;margin-top:10px">대상 종목<select id="e-tg" data-e="tg">${targets.map(k => opt(k, set[k].name, r.tg)).join('')}</select></label>` : ''}
    <label class="row" style="margin-top:10px"><input type="checkbox" id="e-a.calm" data-e="a.calm" ${A.calm ? 'checked' : ''}> 사고팔기와 흔들림의 영향 안 받기</label>`;
}
function vEdit() {
  const E = G.edit, set = E.set;
  const row = (r, j) => {
    const open = E.j === j;
    let body = '';
    if (open) body = `<div class="egrid" style="margin-top:10px">
      <label>이름<input id="e-name" data-e="name" maxlength="12" value="${esc(r.name)}"></label>
      <label>업종<select id="e-sec" data-e="sec">${Object.keys(SECTORS).map(k => opt(k, SECTORS[k], r.sec)).join('')}</select></label>
      <label>시작 가격<input type="number" inputmode="numeric" id="e-px" data-e="px" value="${r.px}"></label>
      <label>규칙 종류<select id="e-t" data-e="t">${opt('custom', '직접 만들기', r.t)}${TYPE_OPTS.map(t => opt(t, TPL[t].tag, r.t)).join('')}</select></label></div>
      ${r.t === 'custom' ? customForm(r, j, set) : tplForm(r, j, set)}
      <p class="small mut" style="margin:10px 0 0">카드 문장: ${esc(plain(rawText(r, 4, set)))}</p>`;
    return `<article class="card"><div class="row"><span class="chip ${r.sec}">${SECTORS[r.sec]}</span><b>${esc(r.name)}</b><span class="small mut">${r.px}냥 · ${esc(tagText(r))}</span><span class="sp"></span><button data-a="ej" data-i="${j}" aria-expanded="${open}">${open ? '접기' : '고치기'}</button></div>${body}</article>`;
  };
  return `<div class="sign"><div class="wrap"><h1 style="font-size:30px">규칙 만들기</h1><p style="margin:6px 0 0">종목을 눌러 이름, 업종, 시작 가격, 규칙을 바꿔요. 규칙 종류를 '직접 만들기'로 고르면 완전히 새로운 규칙을 짤 수 있어요.</p></div></div>
  <div class="wrap"><section class="row" style="flex-wrap:wrap;gap:6px"><button data-a="eclassic">기본 규칙으로 채우기</button><button data-a="erandom">무작위로 채우기</button></section>
  ${set.map(row).join('')}
  <section class="card"><b>친구와 나누기</b><p class="small mut" style="margin:4px 0 8px">코드를 친구에게 보내면 같은 규칙으로 할 수 있어요. 온라인 방에서는 방장의 규칙이 그대로 쓰여요.</p>
    <button data-a="ecopy">공유 코드 만들기</button>${E.code ? `<textarea id="ecodeout" readonly rows="3" style="width:100%;margin-top:8px">${esc(E.code)}</textarea>` : ''}
    <div class="slot" style="margin-top:10px"><input id="ecode" placeholder="받은 코드 붙여넣기" value="${esc(E.paste)}" aria-label="공유 코드"><button data-a="eload">불러오기</button></div></section>
  ${E.notes.length ? `<div class="card" role="status">${E.notes.map(esc).join('<br>')}</div>` : ''}
  <p class="err" role="alert">${esc(G.err || '')}</p><div style="height:70px"></div></div>
  <div class="foot"><div class="wrap row"><button data-a="ecancel">취소</button><span class="sp"></span><button class="btn" data-a="esave">저장하고 쓰기</button></div></div>`;
}
// 편집 칸 하나를 바꿈
function editSet(path, el) {
  const set = G.edit.set, j = G.edit.j, r = set[j]; if (!r) return;
  const v = el.type === 'checkbox' ? el.checked : el.value;
  if (path === 'name') { r.name = cleanName(v) || r.name; return; }
  if (path === 'sec') { r.sec = SECTORS[v] ? v : r.sec; }
  else if (path === 'px') { r.px = Math.max(5, Math.min(999, Math.round(+v) || r.px)); }
  else if (path === 't') {
    const old = r; if (!TPL[v]) return;
    if (old.t === 'duel' && Number.isInteger(old.tg) && set[old.tg]?.t === 'duel' && set[old.tg].tg === j) { const p = set[old.tg]; p.t = 'steady'; p.a = clone(PRIOR.steady); p.tg = null; G.edit.notes = [`${p.name}의 라이벌이 없어져서 철벽으로 바꿨어요.`]; }
    r.t = v; r.a = v === 'custom' ? TPL.custom.gen() : clone(PRIOR[v]); r.tg = null;
    if (v === 'mirror' || v === 'antimirror') { const k = set.findIndex((y, k2) => k2 !== j && phOf(y) === 1); r.tg = k < 0 ? null : k; }
  } else if (path === 'tg') {
    const k = v === '' ? null : +v; if (k === null || !Number.isInteger(k) || k === j || !set[k]) return;
    if (r.t === 'duel') {
      const old = r.tg;
      if (Number.isInteger(old) && old !== k && set[old]?.t === 'duel' && set[old].tg === j) { set[old].t = 'steady'; set[old].a = clone(PRIOR.steady); set[old].tg = null; }
      const p = set[k];
      if (p.t === 'duel' && Number.isInteger(p.tg) && p.tg !== j && set[p.tg]?.t === 'duel') { const q = set[p.tg]; q.t = 'steady'; q.a = clone(PRIOR.steady); q.tg = null; }
      p.t = 'duel'; p.tg = j; p.a = clone(r.a); G.edit.notes = [`${p.name}도 ${r.name}의 라이벌로 바꿨어요.`];
    }
    r.tg = k;
  } else if (path.startsWith('a.')) {
    const key = path.slice(2);
    if (r.t === 'custom') {
      const parts = key.split('.'); let o = r.a; for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
      const last = parts[parts.length - 1];
      o[last] = ['x', 'op', 'tag'].includes(last) ? v : last === 'calm' ? !!v : Math.round(+v) || 0;
      r.a = cleanA('custom', r.a);
      if ([...r.a.terms, ...r.a.conds].some(q => q.x === 'other') && !Number.isInteger(r.tg)) { const k = set.findIndex((y, k2) => k2 !== j && phOf(y) <= 2 && y.t !== 'custom'); r.tg = k < 0 ? null : k; }
    } else {
      const m = key.match(/^(\w+)(?:([*/])(\d+))?$/); if (!m) return;
      let x = +v; if (!Number.isFinite(x)) return;
      if (m[2] === '*') x /= +m[3]; if (m[2] === '/') x *= +m[3];
      r.a[m[1]] = x; r.a = cleanA(r.t, r.a);
    }
  }
  autoTargets(set);
}
function vSetup() {
  const s = G.setup, R = setupRules(), ticks = R.map(t => `<span>${esc(t.name)} ${t.px}</span>`).join('');
  const resume = G.mode === 'online' && (G.room ? G.room.phase !== 'lobby' || G.room.seats.length > 1 : G.view) ?
    `<section class="card"><b>${G.room ? `방 ${esc(G.room.code)}에서 하던 게임이 있어요.` : `방 ${esc(G.joincode)}에 있었어요.`}</b><div class="row" style="margin-top:8px"><button class="btn" data-a="${G.room ? 'reopen' : 'rejoin'}">${G.room ? '방 다시 열기' : '다시 들어가기'}</button><button data-a="forget">지우기</button></div></section>` : '';
  return `<div class="hero"><div class="wrap"><h1>눈치 증시</h1><p>종목 20개가 저마다 다른 규칙으로 움직여요. 처음엔 규칙이 가려져 있어서, 가격 흐름과 남들의 투자를 보고 추리해야 해요.</p></div></div>
  <div class="ticker" aria-hidden="true"><div>${ticks}${ticks}</div></div>
  <div class="wrap">${resume}
  <section><div class="row seg">${seg('mode', 'local', G.mode !== 'online', '한 폰으로')}${seg('mode', 'online', G.mode === 'online', '온라인 방')}</div>
  ${G.mode === 'online' ? vOnlineSetup() : vLocalSetup(s)}
  <p class="err" role="alert">${esc(G.err || '')}</p></section>
  <section><h2 style="font-size:28px">종목 20개</h2><p class="mut small" style="margin:6px 0 12px">${s.hide ? '규칙 문장의 중요 단어가 가려진 채 시작하고, 라운드마다 몇 개씩 드러나요.' : '각 종목의 규칙은 게임 중 카드에 그대로 적혀 있어요.'}</p>
  <div class="board">${R.map(t => `<div class="mini"><span class="chip ${t.sec}">${SECTORS[t.sec]}</span><b>${esc(t.name)}</b><span class="small mut">${s.hide ? '규칙 일부 가려짐' : esc(tagText(t))} · ${t.px}냥</span></div>`).join('')}</div></section>
  ${howto()}<p class="small mut" style="padding-bottom:30px">종목과 회사 이름은 모두 지어낸 것이에요.</p></div>`;
}
function vLocalSetup(s) {
  return `<p class="mut small" style="margin:10px 0 12px">사람끼리는 폰 하나를 돌려 가며 몰래 주문하고, 컴퓨터는 알아서 둡니다.</p>
    <div class="row seg" style="margin-bottom:12px"><b style="width:4em">인원</b>${[2, 3, 4, 5, 6, 7, 8].map(n => seg('n', n, s.n === n, n)).join('')}</div>
    ${s.slots.slice(0, s.n).map((p, i) => `<div class="slot"><input id="p${i}" data-slot="${i}" maxlength="12" value="${esc(p.name)}" aria-label="${i + 1}번 이름"><div class="seg row"><button data-a="ai" data-i="${i}" data-v="0" aria-pressed="${!p.ai}">사람</button><button data-a="ai" data-i="${i}" data-v="1" aria-pressed="${!!p.ai}">컴퓨터</button></div></div>${p.ai ? `<div class="row" style="margin:-4px 0 10px"><button data-a="sty" data-i="${i}" class="tag">${styleName(p.style)} ▸</button><span class="small mut">${STYLES[p.style] ? esc(STYLES[p.style].desc) : '시작할 때 성향이 정해져요.'}</span></div>` : ''}`).join('')}
    <div class="row seg" style="margin:12px 0"><b style="width:4em">라운드</b>${ROUNDS.map(n => seg('r', n, s.rounds === n, n)).join('')}</div>
    ${rulesPanel(true)}
    <p class="mut small">시작 자금은 1,000냥이에요.</p>
    <button class="btn" data-a="start" style="width:100%">게임 시작</button>`;
}
function vOnlineSetup() {
  if (!canOnline()) return `<p class="card">온라인 방은 이 화면에서 열 수 없어요. GitHub에 올린 게임 주소에서 열어 주세요.</p>`;
  return `<p class="mut small" style="margin:10px 0 12px">각자 자기 폰으로 들어와서 동시에 해요. 최대 8명, 빈자리는 컴퓨터로 채울 수 있어요.</p>
    <label class="small" for="myname">내 이름</label><input id="myname" maxlength="12" value="${esc(G.myname)}" style="margin:4px 0 14px">
    <button class="btn" data-a="host" style="width:100%">방 만들기</button>
    <p class="small mut" style="margin:16px 0 4px">친구가 만든 방에 들어가기</p>
    <div class="slot"><input id="joincode" inputmode="numeric" maxlength="5" placeholder="방 번호 5자리" value="${esc(G.joincode)}" aria-label="방 번호"><button class="btn" data-a="join">참가</button></div>
    <p class="small mut">방장 폰이 게임을 진행하니, 방장은 끝날 때까지 이 화면을 켜 두세요. 같은 와이파이면 잘 되고, 일부 모바일 데이터에서는 연결이 안 될 수 있어요.</p>`;
}
function howto() {
  return `<details><summary>게임 방법</summary><ol>
  <li>매 라운드 각자 몰래 주문을 넣어요. 산 가격과 판 가격은 모두 지금 시세예요.</li>
  <li>모두 주문하면 한꺼번에 공개되고, 종목마다 자기 규칙대로 값이 바뀌어요.</li>
  <li>단어 가리기를 켜면 규칙 문장 속 숫자·핵심 낱말·종목 이름이 빈칸으로 가려져요. 라운드마다 몇 개씩 드러나니, 그 전까지는 문장 모양과 가격 흐름, 누가 샀는지를 보고 추리하세요.</li>
  <li>공통 규칙: 그 종목을 산 사람 1명당 +3%, 판 사람 1명당 −3%예요 (5명 이상이면 조금씩 줄어요). 여기에 ±3% 정도의 작은 흔들림이 더해져요. '철벽' 규칙은 예외예요.</li>
  <li>여러 종목이 다른 종목 결과를 따라가요. 계산 순서는 일반 종목 → 거울 → 평균·청개구리 → 그림자·나쁜 뉴스 → 지수예요.</li>
  <li>'규칙 만들기'에서 종목 이름, 시작 가격, 규칙을 직접 정할 수 있어요. '직접 만들기'를 고르면 기본 등락, 값에 따라 더하기, 조건을 엮어 완전히 새 규칙을 짤 수 있어요. '무작위 새 규칙'은 20개를 한 번에 새로 만들어요.</li>
    <li>컴퓨터는 저마다 성향이 있어요. ${STYLE_KEYS.map(k => `${STYLES[k].name}: ${STYLES[k].desc}`).join(' ')} 컴퓨터도 가려진 규칙은 모른 채 추리하고, 상대가 무엇을 살지도 예측해요.</li>
  <li>마지막 라운드가 끝났을 때 현금과 주식 가치를 더한 총자산이 가장 많은 사람이 이겨요.</li></ol></details>`;
}
function standings(st) { return st.players.map((p, i) => `<span class="tag">${esc(p.name)}${p.ai && STYLES[p.style] ? ` · ${STYLES[p.style].name}` : ''} ${won(worth(st, i))}</span>`).join(' '); }
function revealLine() {
  const st = G.st; if (!st.hide) return '';
  const T = tokTotal(st), c = revealCount(st, st.round), nx = revealCount(st, st.round + 1) - c;
  return `<p class="small" style="margin:8px 0 0"><b>드러난 단어 ${c} / ${T}</b>${c < T ? ` · 다음 라운드에 ${nx}개 더, ${allRevealRound(st)}라운드에 모두 공개` : ' · 모든 규칙 공개됨'}</p>`;
}
function vLobby() {
  const S = seats(), host = isHost(), code = host ? G.room.code : G.view.code;
  return `<div class="sign"><div class="wrap"><p class="small" style="margin:0">방 번호</p><h1 class="podium" style="letter-spacing:.08em">${esc(code)}</h1>
    <p style="margin:6px 0 0">${host ? (G.live ? '친구에게 이 페이지 주소와 방 번호를 알려 주세요. 친구는 온라인 방에서 번호를 넣으면 돼요.' : '방을 여는 중이에요…') : '방장이 시작하면 바로 시작돼요.'}</p></div></div>
  <div class="wrap"><section><h2 style="font-size:24px">참가자 ${S.length} / ${MAX}</h2>
  ${S.map((s, i) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(s.name)}</b><span class="tag">${kindLabel(s.kind)}</span>${s.kind === 'ai' ? (host ? `<button data-a="seatsty" data-i="${i}" class="tag">${styleName(s.style)} ▸</button>` : `<span class="tag">${styleName(s.style)}</span>`) : ''}${s.on === false ? '<span class="tag dn">연결 끊김</span>' : ''}${!host && i === G.cur ? '<span class="tag">나</span>' : ''}<span class="sp"></span>${host && s.kind === 'ai' ? `<button data-a="rmai" data-i="${i}">빼기</button>` : ''}</div>`).join('')}
  ${host ? `<div class="row" style="margin-top:12px"><button data-a="addai" ${S.length >= MAX ? 'disabled' : ''}>+ 컴퓨터</button></div>
    <div class="row seg" style="margin:14px 0"><b style="width:4em">라운드</b>${ROUNDS.map(n => seg('r', n, G.setup.rounds === n, n)).join('')}</div>
    ${rulesPanel(true)}
    <button class="btn" data-a="hstart" style="width:100%;margin-top:10px" ${S.length < 2 ? 'disabled' : ''}>게임 시작</button>` : `<p class="mut">${G.view.rounds}라운드 · ${esc(G.view.rules)} · 규칙 ${G.view.hide ? '가리기' : '다 보이기'}</p>`}
  <p class="err" role="alert">${esc(G.err || '')}</p>
  <button data-a="leave" style="margin-top:8px">${armed ? '정말 나갈까요?' : (host ? '방 닫기' : '나가기')}</button>
  </section></div>`;
}
function vConn() { return `<div class="cover"><div><h2>방 ${esc(G.joincode)}</h2><p>들어가는 중이에요…</p><button data-a="cancel" style="margin-top:12px">취소</button></div></div>`; }
function lostBar() { return G.lost ? `<div class="card" role="alert" style="margin:10px 0"><b>방장과 연결이 끊겼어요.</b><div class="row" style="margin-top:6px"><button class="btn" data-a="rejoin">다시 연결</button></div></div>` : ''; }
function subLine() {
  if (!online() || phase() !== 'round') return '';
  const sb = submitted(), S = seats();
  return `<p class="small" style="margin:8px 0 0">주문 낸 사람 ${sb.filter(Boolean).length} / ${sb.length}: ${S.map((s, i) => `<span class="tag ${sb[i] ? '' : 'mut'}">${sb[i] ? '✓ ' : ''}${esc(s.name)}</span>`).join(' ')}</p>`;
}
function vCover() {
  const p = G.st.players[G.cur];
  return `<div class="cover"><div><p class="disp" style="font-size:22px">${G.st.round}라운드</p><h2>${esc(p.name)} 차례</h2><p>다른 사람은 화면을 보지 마세요.</p><button class="btn" data-a="go" style="margin-top:16px;width:220px">내 차례 시작</button></div></div>`;
}
function vTrade() {
  const st = G.st, p = st.players[G.cur], left = preview(), f = G.filter;
  const list = st.rules.map((t, j) => [t, j]).filter(([t, j]) => f === 'all' || (f === 'mine' ? p.hold[j] > 0 || G.draft[j] : t.sec === f));
  const k = G.draft.filter(q => q).length, kn = known();
  return `<div class="top sign"><div class="wrap">
    <div class="row"><h1 style="font-size:26px">${st.round} / ${st.rounds} 라운드</h1><span class="sp"></span><b>${esc(p.name)}</b><button data-a="quit" style="background:transparent;min-height:36px;font-size:14px">${armed ? '정말 그만둘까요?' : (online() ? '나가기' : '그만두기')}</button></div>
    <div class="stats"><div><small>현금</small><b>${won(p.cash)}</b></div><div><small>주문 후 현금</small><b>${won(left)}</b></div><div><small>총자산</small><b>${won(worth(st, G.cur))}</b></div></div>
  </div></div>
  <div class="wrap">${lostBar()}
    <p class="small" style="margin:12px 0 0">${standings(st)}</p>${revealLine()}${subLine()}
    ${howto()}
    <div class="filters" role="group" aria-label="종목 거르기">${[['all', '전체'], ['tech', '테크'], ['energy', '에너지'], ['food', '식품'], ['ent', '엔터'], ['mine', '내 보유·주문'], ['chart', '차트']].map(([a, l]) => `<button data-a="f" data-v="${a}" aria-pressed="${f === a}">${l}</button>`).join('')}</div>
    ${f === 'chart' ? chartGrid() : list.map(([t, j]) => card(t, j, p, kn[j])).join('') || '<p class="mut">해당하는 종목이 없어요.</p>'}
  </div>
  <div class="foot"><div class="wrap row"><span class="small">${k ? `주문 ${k}건` : '주문 없이 넘어가도 돼요'}</span><span class="sp"></span>${k ? '<button data-a="clear">비우기</button>' : ''}<button class="btn" data-a="confirm">주문 확정</button></div></div>`;
}
function card(t, j, p, isKnown) {
  const st = G.st, q = G.draft[j], P = st.prices[j], lp = st.round > 1 ? st.last[j] : null, ex = isKnown ? hintOf(st, j) : '';
  const canBuy = preview() >= P;
  return `<article class="card">
    <div class="row"><span class="chip ${t.sec}">${SECTORS[t.sec]}</span><h3>${esc(t.name)}</h3><span class="sp"></span><span class="px">${P}</span>${lp === null ? '' : `<b class="${cls(lp)} small">${pf(lp)}</b>`}</div>
    ${st.log.length ? spark(histOf(j), 30) : ''}
    <p class="rule">${(r => `<b>${r.tag}</b>${r.body}`)(ruleParts(st, j))}</p>
    <p class="meta" style="margin:0 0 8px">지금 가진 사람 ${holdersOf(j)}명${ex ? ' · ' + esc(ex) : ''}</p>
    <div class="row"><span class="small">보유 <b>${p.hold[j]}</b>주${p.hold[j] ? ` (${won(p.hold[j] * P)})` : ''}</span><span class="sp"></span>
      <div class="step"><button data-a="b" data-j="${j}" data-d="-5" ${q <= -p.hold[j] ? 'disabled' : ''} aria-label="5주 덜">−5</button><button data-a="b" data-j="${j}" data-d="-1" ${q <= -p.hold[j] ? 'disabled' : ''} aria-label="1주 덜">−</button><output class="${q > 0 ? 'q-buy' : q < 0 ? 'q-sell' : ''}">${q > 0 ? '+' + q : q}</output><button data-a="b" data-j="${j}" data-d="1" ${canBuy || q < 0 ? '' : 'disabled'} aria-label="1주 더">+</button><button data-a="max" data-j="${j}" ${canBuy ? '' : 'disabled'} aria-label="살 수 있는 만큼">최대</button></div>
    </div>
    ${q ? `<p class="small" style="margin:6px 0 0">${q > 0 ? `<span class="up">${q}주 매수 · ${won(q * P)}</span>` : `<span class="dn">${-q}주 매도 · ${won(-q * P)}</span>`}</p>` : ''}
  </article>`;
}
function vWait() {
  const sb = submitted(), offline = seats().some((s, i) => s.on === false && !sb[i]);
  return `<div class="sign"><div class="wrap"><h1 style="font-size:30px">${G.st.round}라운드 주문 완료</h1><p style="margin:6px 0 0">다른 사람이 다 내면 결과가 나와요.</p></div></div>
  <div class="wrap">${lostBar()}${subLine()}
  <section class="row"><button data-a="unorder">주문 고치기</button>${isHost() ? `<button data-a="force">${armed ? '정말 진행할까요?' : '안 낸 사람은 주문 없이 진행'}</button>` : ''}</section>
  ${isHost() && offline ? '<p class="small mut">연결이 끊긴 사람이 있어요. 다시 들어오면 이어서 할 수 있어요.</p>' : ''}
  <p class="small">${standings(G.st)}</p></div>`;
}
function vReveal() {
  const st = G.st, L = st.log[st.log.length - 1], names = st.players.map(p => p.name), kn = known();
  const order = L.pct.map((x, j) => j).sort((a, b) => L.pct[b] - L.pct[a]);
  const prev = st.hist[st.hist.length - 2], now = st.hist[st.hist.length - 1];
  const last = st.round > st.rounds;
  const rk = st.players.map((p, i) => i).sort((a, b) => now[b] - now[a]), top = Math.max(...now);
  const fr = freshTok(st, L), fresh = st.rules.map((_, j) => j).filter(j => [...fr].some(id => Math.floor(id / 100) === j));
  const notes = st.players.map((p, i) => p.ai && L.notes?.[i] ? `<p class="small" style="margin:6px 0 0"><b>${esc(p.name)}</b>${STYLES[p.style] ? ` <span class="tag">${STYLES[p.style].name}</span>` : ''} ${esc(L.notes[i])}</p>` : '').join('');
  const nextBtn = !online() || isHost() ? `<button class="btn" data-a="next" style="width:100%">${last ? '최종 결과 보기' : `${st.round}라운드로`}</button>` : `<p class="mut">방장이 ${last ? '최종 결과를 열면' : '다음 라운드를 열면'} 넘어가요.</p>`;
  return `<div class="sign"><div class="wrap"><h1 style="font-size:34px">${L.round}라운드 결과</h1><p style="margin:6px 0 0">오른 종목 ${L.pct.filter(x => x > 0.05).length}개 · 내린 종목 ${L.pct.filter(x => x < -0.05).length}개</p></div></div>
  <div class="wrap">${lostBar()}
  <section><h2 style="font-size:24px">순위</h2>${rk.map((i, r) => `<div class="rank"><b class="big">${r + 1}</b><span>${esc(names[i])}${online() && i === G.cur ? ' (나)' : ''} <span class="small ${cls(now[i] - prev[i])}">${now[i] >= prev[i] ? '+' : ''}${Math.round(now[i] - prev[i]).toLocaleString('ko-KR')}</span></span><b>${won(now[i])}</b><span class="b"><i style="width:${now[i] / top * 100}%"></i></span></div>`).join('')}
  ${L.divs.length ? `<p class="small">배당: ${L.divs.map(d => `${esc(names[d.i])} ${won(d.a)} (${nameOf(d.j)})`).join(', ')}</p>` : ''}${notes ? `<div style="margin-top:10px"><p class="small mut" style="margin:0">컴퓨터 한마디</p>${notes}</div>` : ''}
  </section>
  ${fresh.length ? `<section class="card"><h2 style="font-size:22px">새로 드러난 단어 ${fr.size}개</h2>${fresh.map(j => { const r = ruleParts(st, j, fr); return `<p style="margin:8px 0 0"><b>${nameOf(j)}</b> <span class="tag">${r.tag}</span><br><span class="small">${r.body}</span></p>`; }).join('')}</section>` : ''}
  <section>${nextBtn}</section>
  <section><h2 style="font-size:24px">종목 차트</h2>${chartGrid()}</section>
  <section><h2 style="font-size:24px">종목별 등락과 이유</h2>
  ${order.map(j => { const x = L.pct[j], who = L.done.map((o, i) => o[j] ? `<span class="tag ${o[j] > 0 ? 'up' : 'dn'}">${esc(names[i])} ${o[j] > 0 ? '+' : ''}${o[j]}주</span>` : '').join('');
    return `<div class="res"><span><b>${nameOf(j)}</b> <span class="small mut">${ruleParts(st, j).tag}</span></span><b class="${cls(x)}">${pf(x)}</b>
    <span class="bar"><i style="width:${Math.min(100, Math.abs(x) / 60 * 100)}%;background:var(${x >= 0 ? '--up' : '--dn'})"></i></span>
    <span class="why">${L.before[j]} → ${L.after[j]}냥 · ${kn[j] ? esc(L.why[j]) + (isCalm(st, j) ? '' : ' · 공통·흔들림 포함') : '이유는 규칙이 다 드러나면 보여요'}</span>${who ? `<span class="who">${who}</span>` : ''}</div>`; }).join('')}
  </section>
  <section>${nextBtn}</section></div>`;
}
function vEnd() {
  const st = G.st, now = st.players.map((p, i) => worth(st, i)), rk = now.map((x, i) => i).sort((a, b) => now[b] - now[a]);
  const hi = Math.max(...st.hist.flat());
  const sp = i => { const h = st.hist.map(r => r[i]); return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" style="width:100%;height:36px;display:block" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${h.map((v, k) => `${k / (h.length - 1) * 100},${30 - v / hi * 28}`).join(' ')}"/></svg>`; };
  const best = i => { let b = -1, bv = 0; st.players[i].hold.forEach((h, j) => { if (h * st.prices[j] > bv) { bv = h * st.prices[j]; b = j; } }); return b < 0 ? '전부 현금' : `가장 큰 보유: ${nameOf(b)}`; };
  const btns = !online() ? `<button class="btn" data-a="again" style="flex:1">같은 설정으로 다시</button><button data-a="home" style="flex:1">처음으로</button>`
    : isHost() ? `<button class="btn" data-a="hlobby" style="flex:1">같은 방에서 다시</button><button data-a="leave" style="flex:1">${armed ? '정말 닫을까요?' : '방 닫기'}</button>`
    : `<p class="mut" style="flex:1">방장이 다시 시작하면 대기실로 돌아가요.</p><button data-a="leave">${armed ? '정말 나갈까요?' : '나가기'}</button>`;
  return `<div class="hero"><div class="wrap"><p class="disp" style="font-size:22px">최종 결과</p><h1 class="podium">${esc(st.players[rk[0]].name)} 우승</h1><p>${won(now[rk[0]])} · 수익률 ${pf((now[rk[0]] / st.cash0 - 1) * 100)}</p></div></div>
  <div class="wrap"><section>${rk.map((i, r) => `<div class="rank"><b class="big">${r + 1}</b><span>${esc(st.players[i].name)}<br><span class="small mut">${best(i)}</span></span><span style="text-align:end"><b>${won(now[i])}</b><br><span class="small ${cls(now[i] - st.cash0)}">${pf((now[i] / st.cash0 - 1) * 100)}</span></span><span style="grid-column:2/-1">${sp(i)}</span></div>`).join('')}</section>
  <section class="row">${btns}</section>
  <section><h2 style="font-size:24px">종목 차트</h2>${chartGrid()}</section>
  <section><h2 style="font-size:24px">이번 게임의 규칙</h2>${st.rules.map((s, j) => { const r = ruleParts(st, j); return `<p style="margin:10px 0 0"><b>${nameOf(j)}</b> <span class="tag">${r.tag}</span><br><span class="small">${r.body}</span></p>`; }).join('')}</section></div>`;
}

function render(keep) {
  const v = { edit: vEdit, setup: vSetup, cover: vCover, trade: vTrade, wait: vWait, reveal: vReveal, end: vEnd, lobby: vLobby, conn: vConn }[G.scr] || vSetup;
  const y = window.scrollY, f = document.activeElement?.id;
  app.innerHTML = v(); save();
  if (keep) { window.scrollTo(0, y); if (f) document.getElementById(f)?.focus({ preventScroll: true }); }
}
function toSetup() { closeNet(); const keep = { setup: G.setup, myname: G.myname, mode: G.mode, joincode: G.joincode }; G = Object.assign(fresh(), keep); }

document.addEventListener('input', e => {
  const t = e.target, i = t.dataset.slot;
  if (i !== undefined) G.setup.slots[+i].name = t.value;
  if (t.id === 'myname') G.myname = t.value;
  if (t.id === 'joincode') G.joincode = t.value.replace(/\D/g, '').slice(0, 5);
  if (t.id === 'ecode' && G.edit) G.edit.paste = t.value.slice(0, 20000);
  if (t.dataset?.e === 'name' && G.edit) { editSet('name', t); return; }
  save();
});
document.addEventListener('change', e => { const t = e.target, path = t.dataset?.e; if (!path || !G.edit || G.scr !== 'edit') return; editSet(path, t); render(true); });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'joincode') document.querySelector('[data-a="join"]')?.click();
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const a = b.dataset.a, v = b.dataset.v, j = +b.dataset.j;
  const wasArmed = armed; if (!['quit', 'leave', 'force'].includes(a)) armed = false;
  let top = false;
  switch (a) {
    case 'mode': G.mode = v; G.err = ''; break;
    case 'n': G.setup.n = +v; break;
    case 'r': G.setup.rounds = +v; if (isHost()) broadcast(); break;
    case 'ai': { const sl = G.setup.slots[+b.dataset.i]; sl.ai = v === '1' ? 'bot' : false; sl.style = sl.style || 'random'; break; }
    case 'sty': { const sl = G.setup.slots[+b.dataset.i]; sl.style = nextStyle(sl.style || 'random'); break; }
    case 'hide': G.setup.hide = v === '1'; if (isHost()) broadcast(); break;
    case 'newrules': G.setup.rules = { kind: 'random', seed: Math.floor(Math.random() * 4e9) }; G.ruleNotes = []; if (isHost()) broadcast(); break;
    case 'mine': { let raw = null; try { raw = JSON.parse(store.get(MYKEY)); } catch (e) {} const f = fixRules(raw); if (f.rules) { G.setup.rules = { kind: 'custom', set: f.rules }; G.ruleNotes = f.notes; if (isHost()) broadcast(); } else G.err = '저장된 내 규칙을 읽지 못했어요.'; break; }
    case 'emake': openEditor(); top = true; break;
    case 'ej': G.edit.j = G.edit.j === +b.dataset.i ? null : +b.dataset.i; G.edit.notes = []; break;
    case 'eclassic': G.edit.set = clone(CLASSIC); G.edit.j = null; G.edit.notes = ['기본 규칙으로 채웠어요.']; break;
    case 'erandom': G.edit.set = clone(genRules(Math.floor(Math.random() * 4e9))); G.edit.j = null; G.edit.notes = ['무작위 규칙으로 채웠어요.']; break;
    case 'eadd': { const r = G.edit.set[G.edit.j]; if (r?.t !== 'custom') break; if (b.dataset.w === 'terms' && r.a.terms.length < 2) r.a.terms.push({ x: 'buy', k: 5 }); if (b.dataset.w === 'conds' && r.a.conds.length < 3) r.a.conds.push({ x: 'buy', op: 'ge', v: 3, eff: -10 }); break; }
    case 'edel': { const r = G.edit.set[G.edit.j]; if (r?.t !== 'custom') break; const arr = b.dataset.w === 'terms' ? r.a.terms : r.a.conds; arr.splice(+b.dataset.i, 1); r.a = cleanA('custom', r.a); break; }
    case 'ecopy': { const f = fixRules(G.edit.set); if (!f.rules) { G.err = f.notes.join(' '); break; } G.edit.set = f.rules; G.edit.code = rulesToCode(f.rules); G.edit.notes = f.notes.concat(['공유 코드를 만들었어요. 아래 칸의 글자를 모두 복사해서 보내 주세요.']); try { navigator.clipboard?.writeText(G.edit.code).then(() => { G.edit && (G.edit.notes = f.notes.concat(['공유 코드를 복사했어요. 친구에게 붙여 넣어 보내 주세요.'])); render(true); }, () => {}); } catch (e) {} break; }
    case 'eload': { const f = codeToRules(G.edit.paste); if (!f.rules) { G.err = f.notes.join(' '); break; } G.err = ''; G.edit.set = f.rules; G.edit.j = null; G.edit.paste = ''; G.edit.notes = ['코드의 규칙을 불러왔어요.'].concat(f.notes); break; }
    case 'esave': { const f = fixRules(G.edit.set); if (!f.rules) { G.err = f.notes.join(' '); break; } G.setup.rules = { kind: 'custom', set: f.rules }; G.ruleNotes = f.notes; store.set(MYKEY, JSON.stringify(f.rules)); G.edit = null; G.err = ''; G.scr = G.room ? scrFor() : 'setup'; if (isHost()) broadcast(); top = true; break; }
    case 'ecancel': G.edit = null; G.err = ''; G.scr = G.room ? scrFor() : 'setup'; top = true; break;
    case 'classic': G.setup.rules = { kind: 'classic' }; G.ruleNotes = []; if (isHost()) broadcast(); break;
    case 'start': startLocal(); top = true; break;
    case 'go': G.scr = 'trade'; top = true; break;
    case 'f': G.filter = v; break;
    case 'b': bump(j, +b.dataset.d); break;
    case 'max': maxBuy(j); break;
    case 'clear': G.draft = zero(); break;
    case 'confirm': confirmOrder(); top = true; break;
    case 'unorder': unorder(); top = true; break;
    case 'next': if (isHost()) hostNext(); else if (G.st.round > G.st.rounds) G.scr = 'end'; else beginLocalRound(); top = true; break;
    case 'again': { G.st = null; startLocal(); top = true; break; }
    case 'home': toSetup(); top = true; break;
    case 'quit': if (!wasArmed) { armed = true; break; } armed = false; toSetup(); top = true; break;
    // 온라인
    case 'host': hostOpen(false); top = true; break;
    case 'reopen': hostOpen(true); top = true; break;
    case 'join': guestJoin(G.joincode); top = true; break;
    case 'rejoin': guestJoin(G.joincode); top = true; break;
    case 'cancel': closeNet(); clearTimeout(net.timer); G.scr = 'setup'; break;
    case 'forget': toSetup(); G.room = null; G.view = null; break;
    case 'addai': if (G.room.seats.length < MAX) { const used = new Set(G.room.seats.map(s => s.name)); G.room.seats.push({ name: BOT.find(x => !used.has(x)) || '로봇', kind: 'ai', style: 'random', on: true }); broadcast(); } break;
    case 'seatsty': { const st0 = G.room.seats[+b.dataset.i]; if (st0?.kind === 'ai') { st0.style = nextStyle(st0.style || 'random'); broadcast(); } break; }
    case 'rmai': G.room.seats.splice(+b.dataset.i, 1); broadcast(); break;
    case 'hstart': hostStart(); top = true; break;
    case 'force': if (!wasArmed) { armed = true; break; } armed = false; checkAll(true); top = true; break;
    case 'hlobby': hostLobby(); top = true; break;
    case 'leave': if (!wasArmed) { armed = true; break; } armed = false; toSetup(); top = true; break;
  }
  render(!top); if (top) window.scrollTo(0, 0);
  if (!top && b.dataset.j !== undefined) { const nb = app.querySelector(`[data-a="${a}"][data-j="${j}"]${b.dataset.d ? `[data-d="${b.dataset.d}"]` : ''}`); if (nb && !nb.disabled) nb.focus({ preventScroll: true }); }
});

function boot(d) {
  G = d && d.scr ? d : (load() || fresh());
  G.setup = Object.assign(fresh().setup, G.setup || {});
  // 연결은 새로 맺어야 하므로 온라인 게임은 시작 화면에서 다시 열기
  if (G.mode === 'online') G.scr = 'setup';
  G.lost = false; G.live = false;
  // 단어 가리기 이전 버전에서 하던 게임은 이어 할 수 없어 처음 화면으로
  if (G.st && !Array.isArray(G.st.tokOrder)) { G.st = null; G.orders = null; if (G.room) { G.room.phase = 'lobby'; } G.scr = 'setup'; }
  if (G.scr === 'edit' && !G.edit) G.scr = 'setup';
  if (G.setup.rules?.kind === 'custom') { const f = fixRules(G.setup.rules.set); G.setup.rules = f.rules ? { kind: 'custom', set: f.rules } : { kind: 'classic' }; }
  // 예전 버전의 Claude 컴퓨터는 일반 컴퓨터로 바꿈
  const fix = p => { if (p && p.ai === 'claude') { p.ai = 'bot'; p.style = p.style || 'balance'; } };
  G.setup.slots.forEach((p, i) => { fix(p); if (p.ai && /^Claude/.test(p.name)) p.name = BOT.find(b => !G.setup.slots.some(q => q.name === b)) || BOT[i % BOT.length]; });
  // 같은 이름의 컴퓨터가 겹치면 다른 로봇 이름으로
  G.setup.slots.forEach((p, i) => { if (p.ai && G.setup.slots.slice(0, i).some(q => q.name === p.name)) p.name = BOT.find(b => !G.setup.slots.some(q => q.name === b)) || p.name; }); G.st?.players?.forEach(fix);
  G.room?.seats?.forEach(x => { if (x.kind === 'claude') { x.kind = 'ai'; x.style = 'balance'; } });
  // 한 폰 게임 도중이면 컴퓨터 주문을 다시 채움
  if (G.mode !== 'online' && G.st && G.orders && ['cover', 'trade', 'think'].includes(G.scr)) { kickAi(); if (G.scr === 'think') finishLocal(); }
  render();
}
window.claude?.hot?.snapshot?.(() => G);
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
