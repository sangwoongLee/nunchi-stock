/* 눈치 증시 — 화면과 진행 (한 폰으로 / 온라인 방 / Claude 컴퓨터) */
{
const app = document.getElementById('app');
const KEY = 'nunchi-stock-v3', KEYKEY = 'nunchi-claude-key';
const IS_ARTIFACT = !!window.NUNCHI_ARTIFACT;
const BOT = ['로봇 팽', '로봇 두더지', '로봇 너구리', '로봇 수달', '로봇 고슴도치', '로봇 다람쥐', '로봇 판다'];
const MODELS = [['claude-opus-5-5', 'Claude Opus 5.5 (가장 똑똑함)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (빠름)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (가장 빠르고 저렴)']];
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
// API 키는 게임 상태와 따로, 이 기기 브라우저에만 저장 (온라인으로 보내지 않음)
const getKey = () => store.get(KEYKEY) || '';

function fresh() {
  return { scr: 'setup', mode: 'local', myname: '아가곰', joincode: '', model: MODELS[0][0], filter: 'all',
    setup: { n: 3, rounds: 15, hide: true, rules: { kind: 'classic' }, slots: [{ name: '아가곰', ai: false }, ...BOT.map(b => ({ name: b, ai: 'bot' }))] } };
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(G)); } catch (e) {} }
function load() { try { const d = JSON.parse(localStorage.getItem(KEY)); return d && d.scr ? d : null; } catch (e) { return null; } }
const online = () => G.mode === 'online' && (G.room || G.view);
const isHost = () => G.mode === 'online' && !!G.room;
const humans = () => G.st.players.map((p, i) => p.ai ? -1 : i).filter(i => i >= 0);
const setupRules = () => G.setup.rules?.kind === 'random' ? genRules(G.setup.rules.seed) : CLASSIC;
const ruleLabel = () => G.setup.rules?.kind === 'random' ? `새 규칙 #${G.setup.rules.seed % 10000}` : '기본 규칙';
const kindLabel = k => k === 'host' ? '방장' : k === 'ai' ? '컴퓨터' : k === 'claude' ? 'Claude' : '사람';

// ---------- 컴퓨터 주문 (로봇은 바로, Claude는 비동기) ----------
function kickAi() {
  const st = G.st, round = st.round; G.pend = G.pend || {};
  st.players.forEach((p, i) => {
    if (!p.ai || G.orders[i]) return;
    if (p.ai === 'claude') { if (G.pend[i] === round) return; G.pend[i] = round; claudeOrders(st, i).then(o => onAi(i, round, o)); }
    else G.orders[i] = aiOrders(st, i, Math.random, 5 + (i % 4) * 2);
  });
}
function onAi(i, round, o) {
  if (!G.st || G.st.round !== round || !G.orders || G.orders[i]) return;
  G.orders[i] = o; if (G.pend) delete G.pend[i];
  if (isHost()) { checkAll(); return; }
  if (G.scr === 'think') { finishLocal(); render(true); } else save();
}

// ---------- Claude 컴퓨터 ----------
const SCHEMA = { type: 'object', additionalProperties: false, required: ['orders', 'note'], properties: {
  orders: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stock', 'qty'], properties: { stock: { type: 'integer' }, qty: { type: 'integer' } } } },
  note: { type: 'string' } } };
const SYS = `너는 가상 주식 보드게임 '눈치 증시'의 플레이어야. 목표는 마지막 라운드가 끝났을 때 현금과 주식 가치를 더한 총자산을 가장 크게 만드는 것.
진행: 매 라운드 모든 플레이어가 동시에 몰래 주문하고, 주문은 지금 가격으로 체결된 뒤 각 종목이 자기 규칙대로 움직여.
공통: 그 종목을 산 사람 1명당 약 +3%, 판 사람 1명당 약 −3% (5명 이상이면 조금 작아짐), 여기에 ±3% 정도 흔들림이 더해져 ('철벽' 규칙은 예외).
규칙 중 일부는 '비공개'야. 비공개 종목은 가격 흐름과 사람들이 사고판 기록만 보고 규칙을 추리해서 판단해.
다른 사람도 똑같이 머리를 쓰니까, 너무 뻔한 곳에 몰리면 손해일 수 있어.
답은 주문 목록으로: stock은 종목 번호, qty는 사면 양수, 팔면 음수(가진 만큼만). 현금보다 많이 사면 뒤 주문부터 줄어들어. note는 한국어 한 문장으로 이번 판단 이유.`;
function claudePrompt(st, i) {
  const p = st.players[i], known = revealedSet(st), L = st.log[st.log.length - 1];
  const holders = j => st.players.filter(x => x.hold[j] > 0).length;
  const rows = st.rules.map((s, j) => {
    const h = [s.px, ...st.log.map(l => l.after[j])].slice(-8).join('→');
    const rule = known[j] ? `${tagOf(st, j)}: ${ruleText(st, j)}` : '비공개';
    return `${j}. ${s.name} (${SECTORS[s.sec]}) 지금 ${st.prices[j]}냥 | 가격 흐름 ${h} | 지난 라운드 산 사람 ${L ? L.buyers[j] : 0}명·판 사람 ${L && L.sellers ? L.sellers[j] : 0}명 | 지금 가진 사람 ${holders(j)}명 | 내 보유 ${p.hold[j]}주 | 규칙 ${rule}`;
  });
  const others = st.players.map((x, k) => k === i ? null : `${x.name} 총자산 ${Math.round(worth(st, k))}냥`).filter(Boolean).join(', ');
  return `지금 ${st.round} / ${st.rounds} 라운드야. 플레이어 ${st.players.length}명.
내 현금 ${p.cash}냥, 내 총자산 ${Math.round(worth(st, i))}냥. 다른 플레이어: ${others}.
공개된 규칙 ${known.filter(Boolean).length}/20개.

종목:
${rows.join('\n')}

이번 라운드 주문을 정해 줘.`;
}
let sdk = null;
async function askClaude(st, i) {
  if (IS_ARTIFACT) {
    const sample = window.claude?.use ? await window.claude.use('sample') : null;
    if (!sample) throw new Error('nosample');
    const r = await sample(`${SYS}\n\n${claudePrompt(st, i)}\n\n다른 말 없이 JSON 하나만 답해: {"orders":[{"stock":번호,"qty":수량}],"note":"이유"}`, { modelTier: 'default' });
    const m = String(r.text || '').match(/\{[\s\S]*\}/);
    if (!m) throw new Error('badjson');
    return JSON.parse(m[0]);
  }
  const key = getKey(); if (!key) throw new Error('nokey');
  sdk = sdk || await import('./vendor/anthropic-sdk.mjs');
  const client = new sdk.Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
  const model = MODELS.some(m => m[0] === G.model) ? G.model : MODELS[0][0];
  const params = { model, max_tokens: 16000, system: SYS, messages: [{ role: 'user', content: claudePrompt(st, i) }],
    output_config: { effort: 'low', format: sdk.betaJSONSchemaOutputFormat(SCHEMA) } };
  // 안전 거절이 나오면 서버가 다른 모델로 대신 답하게 함 (Haiku는 지원 안 함)
  if (model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
  const res = await client.beta.messages.parse(params);
  if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error('refusal');
  return res.parsed_output;
}
function claudeError(e) {
  const A = sdk?.Anthropic;
  if (e?.message === 'nokey') return 'Claude API 키가 없어서 기본 컴퓨터가 대신 뒀어요. 시작 화면의 Claude 설정에서 키를 넣어 주세요.';
  if (e?.message === 'nosample') return '이 화면에서는 Claude를 부를 수 없어서 기본 컴퓨터가 대신 뒀어요.';
  if (A && e instanceof A.AuthenticationError) return 'Claude API 키가 맞지 않아서 기본 컴퓨터가 대신 뒀어요.';
  if (A && e instanceof A.RateLimitError) return 'Claude 요청이 잠시 너무 많아서 기본 컴퓨터가 대신 뒀어요.';
  if (A && e instanceof A.APIError) return `Claude 연결에 문제가 있어서(${e.status || '오류'}) 기본 컴퓨터가 대신 뒀어요.`;
  if (e?.message === 'timeout') return 'Claude가 너무 오래 고민해서 기본 컴퓨터가 대신 뒀어요.';
  return 'Claude 답을 읽지 못해서 기본 컴퓨터가 대신 뒀어요.';
}
async function claudeOrders(st, i) {
  try {
    const plan = await Promise.race([askClaude(st, i), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 120000))]);
    const o = zero(), me = st.players[i];
    for (const x of Array.isArray(plan?.orders) ? plan.orders : []) {
      const j = x?.stock | 0, q = x?.qty | 0; if (j < 0 || j >= 20) continue;
      o[j] = Math.max(-me.hold[j], Math.min(9999, o[j] + q));
    }
    (G.notes = G.notes || {})[i] = String(plan?.note || '').slice(0, 140);
    G.claudeErr = '';
    return o;
  } catch (e) {
    G.claudeErr = claudeError(e);
    return aiOrders(st, i, Math.random, 6);
  }
}

// ---------- 한 폰으로 ----------
function startLocal() {
  const s = G.setup, sl = s.slots.slice(0, s.n);
  if (!sl.some(p => !p.ai)) { G.err = '사람이 최소 1명은 있어야 해요.'; return; }
  G.err = ''; G.notes = {}; G.claudeErr = '';
  const pl = sl.map((p, i) => ({ name: cleanName(p.name) || (p.ai === 'claude' ? 'Claude' : p.ai ? BOT[i % BOT.length] : '플레이어 ' + (i + 1)), ai: p.ai || false }));
  G.st = newGame(pl, s.rounds, 1000, Math.floor(Math.random() * 4e9), setupRules(), s.hide);
  beginLocalRound();
}
function beginLocalRound() {
  const st = G.st;
  G.orders = st.players.map(() => null); G.pend = {}; kickAi();
  G.cur = humans()[0]; G.draft = zero(); G.filter = 'all';
  G.scr = humans().length > 1 ? 'cover' : 'trade';
  countdown(`${st.round}라운드 시작`);
}
function finishLocal() {
  if (G.orders.every(Boolean)) { resolve(G.st, G.orders); G.scr = 'reveal'; }
  else G.scr = 'think';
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
  G.err = ''; G.notes = {}; G.claudeErr = '';
  G.st = newGame(R.seats.map(s => ({ name: s.name, ai: s.kind === 'ai' ? 'bot' : s.kind === 'claude' ? 'claude' : false })), G.setup.rounds, 1000, Math.floor(Math.random() * 4e9), setupRules(), G.setup.hide);
  hostRound();
}
function hostRound() {
  const st = G.st;
  G.orders = st.players.map(() => null); G.pend = {}; kickAi();
  G.room.phase = 'round'; G.cur = 0; G.draft = zero(); G.filter = 'all';
  broadcast(); G.scr = scrFor(); countdown(`${st.round}라운드 시작`);
}
function checkAll(force) {
  if (G.orders.every(Boolean) || force) {
    resolve(G.st, G.orders.map(o => o || zero()));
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
  const rest = st.revOrder.slice(cnt).sort((a, b) => a - b);
  return { ...st, rs: 0, seed: 0, revOrder: st.revOrder.slice(0, cnt).concat(rest),
    rules: st.rules.map((s, j) => known[j] ? s : { name: s.name, sec: s.sec, px: s.px, t: 'hidden', a: {}, tg: null }),
    mem: st.mem.map((m, j) => known[j] ? m : {}),
    log: st.log.map(L => ({ ...L, why: L.why.map((w, j) => known[j] ? w : '') })) };
}
function pub(c) {
  const R = G.room;
  return { t: 'state', code: R.code, phase: R.phase, rounds: G.setup.rounds, rules: ruleLabel(), hide: G.setup.hide, me: seatOf(c),
    seats: R.seats.map(s => ({ name: s.name, kind: s.kind, on: s.on })),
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
  if (!st.rules.every(r => r && (TPL[r.t] || r.t === 'hidden') && SECTORS[r.sec] && Number.isFinite(r.px))) return false;
  return Array.isArray(st.prices) && st.prices.length === 20 && st.prices.every(Number.isFinite) && Array.isArray(st.log) && Array.isArray(st.hist) && Array.isArray(st.revOrder);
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
    return `<div class="chartbox"><div class="row"><b class="small">${nameOf(j)}</b><span class="sp"></span><b>${h[h.length - 1]}</b></div>${spark(h, 54)}<div class="row small mut"><span>${k[j] ? esc(tagOf(G.st, j)) : '???'}</span><span class="sp"></span><span class="${cls(ch)}">처음부터 ${pf(ch)}</span></div></div>`; }).join('')}</div>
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
  const s = G.setup;
  return `<div class="card"><div class="row"><b>규칙</b><span class="tag">${esc(ruleLabel())}</span><span class="sp"></span>${canEdit ? `<button data-a="newrules">새 규칙</button>${s.rules?.kind === 'random' ? '<button data-a="classic">기본 규칙</button>' : ''}` : ''}</div>
    <div class="row seg" style="margin-top:8px"><b style="width:5.5em">규칙 가리기</b>${canEdit ? seg('hide', 1, s.hide, '가리기') + seg('hide', 0, !s.hide, '다 보이기') : `<span>${s.hide ? '가리기' : '다 보이기'}</span>`}</div>
    <p class="small mut" style="margin:6px 0 0">${s.hide ? `처음엔 종목 규칙이 모두 가려져 있고, 라운드마다 몇 개씩 공개돼요. ${s.rounds}라운드 게임이면 ${1 + Math.ceil(20 / Math.ceil(20 / Math.max(1, Math.floor(s.rounds * 0.6))))}라운드에 모두 보여요. 컴퓨터도 가려진 규칙은 모른 채 가격 흐름으로 추리해요.` : '처음부터 모든 규칙이 보여요.'}</p></div>`;
}
function claudePanel() {
  const s = G.setup, any = G.mode === 'online' ? true : s.slots.slice(0, s.n).some(p => p.ai === 'claude');
  if (!any) return '';
  if (IS_ARTIFACT) return `<details class="card" open><summary>Claude 컴퓨터</summary><p class="small">이 페이지에서는 아가곰의 Claude 계정으로 바로 생각해요. 처음 한 번 허락을 물어볼 수 있어요.</p></details>`;
  const k = getKey();
  return `<details class="card" ${k ? '' : 'open'}><summary>Claude 컴퓨터 설정</summary>
    <p class="small" style="margin:8px 0">Claude 컴퓨터는 Anthropic API 키로 Claude에게 투자를 물어봐요. 키가 없거나 연결이 안 되면 기본 컴퓨터가 대신 둬요.</p>
    ${k ? `<div class="row"><span class="small">저장된 키 …${esc(k.slice(-4))}</span><span class="sp"></span><button data-a="delkey">키 지우기</button></div>` : `<label class="small" for="ckey">Anthropic API 키</label><div class="slot"><input id="ckey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"><button class="btn" data-a="savekey">저장</button></div>`}
    <label class="small" for="cmodel" style="display:block;margin-top:10px">모델</label>
    <select id="cmodel" style="width:100%">${MODELS.map(([v, l]) => `<option value="${v}" ${G.model === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <p class="small mut" style="margin:8px 0 0">키는 이 기기의 브라우저에만 저장되고, 다른 플레이어에게 보내지 않아요. 요청 비용은 키 주인의 Anthropic 계정에 청구돼요. Claude 컴퓨터는 라운드마다 한 번씩 물어봐요.</p></details>`;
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
  <section><h2 style="font-size:28px">종목 20개</h2><p class="mut small" style="margin:6px 0 12px">${s.hide ? '규칙은 게임 중에 하나씩 공개돼요.' : '각 종목의 규칙은 게임 중 카드에 그대로 적혀 있어요.'}</p>
  <div class="board">${R.map(t => `<div class="mini"><span class="chip ${t.sec}">${SECTORS[t.sec]}</span><b>${esc(t.name)}</b><span class="small mut">${s.hide ? '규칙 비공개' : esc(TPL[t.t].tag)} · ${t.px}냥</span></div>`).join('')}</div></section>
  ${howto()}<p class="small mut" style="padding-bottom:30px">종목과 회사 이름은 모두 지어낸 것이에요.</p></div>`;
}
function vLocalSetup(s) {
  return `<p class="mut small" style="margin:10px 0 12px">사람끼리는 폰 하나를 돌려 가며 몰래 주문하고, 컴퓨터는 알아서 둡니다.</p>
    <div class="row seg" style="margin-bottom:12px"><b style="width:4em">인원</b>${[2, 3, 4, 5, 6, 7, 8].map(n => seg('n', n, s.n === n, n)).join('')}</div>
    ${s.slots.slice(0, s.n).map((p, i) => `<div class="slot"><input id="p${i}" data-slot="${i}" maxlength="12" value="${esc(p.name)}" aria-label="${i + 1}번 이름"><div class="seg row"><button data-a="ai" data-i="${i}" data-v="0" aria-pressed="${!p.ai}">사람</button><button data-a="ai" data-i="${i}" data-v="1" aria-pressed="${p.ai === 'bot'}">컴퓨터</button><button data-a="ai" data-i="${i}" data-v="2" aria-pressed="${p.ai === 'claude'}">Claude</button></div></div>`).join('')}
    <div class="row seg" style="margin:12px 0"><b style="width:4em">라운드</b>${ROUNDS.map(n => seg('r', n, s.rounds === n, n)).join('')}</div>
    ${rulesPanel(true)}${claudePanel()}
    <p class="mut small">시작 자금은 1,000냥이에요.</p>
    <button class="btn" data-a="start" style="width:100%">게임 시작</button>`;
}
function vOnlineSetup() {
  if (!canOnline()) return `<p class="card">온라인 방은 이 화면에서 열 수 없어요. GitHub에 올린 게임 주소에서 열어 주세요.</p>`;
  return `<p class="mut small" style="margin:10px 0 12px">각자 자기 폰으로 들어와서 동시에 해요. 최대 8명, 빈자리는 컴퓨터나 Claude로 채울 수 있어요.</p>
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
  <li>규칙 가리기를 켜면 처음엔 규칙이 모두 '???'예요. 라운드마다 몇 개씩 공개되니, 그 전까지는 가격 흐름과 누가 샀는지를 보고 추리하세요.</li>
  <li>공통 규칙: 그 종목을 산 사람 1명당 +3%, 판 사람 1명당 −3%예요 (5명 이상이면 조금씩 줄어요). 여기에 ±3% 정도의 작은 흔들림이 더해져요. '철벽' 규칙은 예외예요.</li>
  <li>여러 종목이 다른 종목 결과를 따라가요. 계산 순서는 일반 종목 → 거울 → 평균·청개구리 → 그림자·나쁜 뉴스 → 지수예요.</li>
  <li>'새 규칙'을 누르면 종목 이름과 규칙 20개가 모두 새로 만들어져요.</li>
  <li>마지막 라운드가 끝났을 때 현금과 주식 가치를 더한 총자산이 가장 많은 사람이 이겨요.</li></ol></details>`;
}
function standings(st) { return st.players.map((p, i) => `<span class="tag">${p.ai === 'claude' ? '✦ ' : ''}${esc(p.name)} ${won(worth(st, i))}</span>`).join(' '); }
function revealLine() {
  const st = G.st; if (!st.hide) return '';
  const c = revealCount(st, st.round), nx = revealCount(st, st.round + 1) - c;
  return `<p class="small" style="margin:8px 0 0"><b>공개된 규칙 ${c} / 20</b>${c < 20 ? ` · 다음 라운드에 ${nx}개 더, ${allRevealRound(st)}라운드에 모두 공개` : ' · 모든 규칙 공개됨'}</p>`;
}
function vLobby() {
  const S = seats(), host = isHost(), code = host ? G.room.code : G.view.code;
  return `<div class="sign"><div class="wrap"><p class="small" style="margin:0">방 번호</p><h1 class="podium" style="letter-spacing:.08em">${esc(code)}</h1>
    <p style="margin:6px 0 0">${host ? (G.live ? '친구에게 이 페이지 주소와 방 번호를 알려 주세요. 친구는 온라인 방에서 번호를 넣으면 돼요.' : '방을 여는 중이에요…') : '방장이 시작하면 바로 시작돼요.'}</p></div></div>
  <div class="wrap"><section><h2 style="font-size:24px">참가자 ${S.length} / ${MAX}</h2>
  ${S.map((s, i) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(s.name)}</b><span class="tag">${kindLabel(s.kind)}</span>${s.on === false ? '<span class="tag dn">연결 끊김</span>' : ''}${!host && i === G.cur ? '<span class="tag">나</span>' : ''}<span class="sp"></span>${host && (s.kind === 'ai' || s.kind === 'claude') ? `<button data-a="rmai" data-i="${i}">빼기</button>` : ''}</div>`).join('')}
  ${host ? `<div class="row" style="margin-top:12px"><button data-a="addai" ${S.length >= MAX ? 'disabled' : ''}>+ 컴퓨터</button><button data-a="addclaude" ${S.length >= MAX ? 'disabled' : ''}>+ Claude</button></div>
    <div class="row seg" style="margin:14px 0"><b style="width:4em">라운드</b>${ROUNDS.map(n => seg('r', n, G.setup.rounds === n, n)).join('')}</div>
    ${rulesPanel(true)}${S.some(s => s.kind === 'claude') ? claudePanel() : ''}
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
function vThink() {
  const st = G.st, wait = st.players.map((p, i) => !G.orders[i] ? esc(p.name) : null).filter(Boolean);
  return `<div class="cover"><div><p class="disp" style="font-size:22px">${st.round}라운드</p><h2>Claude가 고민 중</h2><p>${wait.join(', ')}의 주문을 기다리고 있어요.</p><p class="small">보통 몇 초에서 1분쯤 걸려요.</p></div></div>`;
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
    <p class="rule">${isKnown ? `<b>${esc(tagOf(st, j))}</b>${esc(ruleText(st, j))}` : '<b>???</b><span class="mut">아직 공개되지 않은 규칙이에요. 가격 흐름을 보고 추리해 보세요.</span>'}</p>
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
  const before = revealCount(st, L.round), after = revealCount(st, st.round);
  const fresh = st.revOrder.slice(before, after).filter(j => kn[j]);
  const notes = !online() || isHost() ? st.players.map((p, i) => p.ai === 'claude' && G.notes?.[i] ? `<p class="small">✦ ${esc(p.name)}: ${esc(G.notes[i])}</p>` : '').join('') : '';
  const nextBtn = !online() || isHost() ? `<button class="btn" data-a="next" style="width:100%">${last ? '최종 결과 보기' : `${st.round}라운드로`}</button>` : `<p class="mut">방장이 ${last ? '최종 결과를 열면' : '다음 라운드를 열면'} 넘어가요.</p>`;
  return `<div class="sign"><div class="wrap"><h1 style="font-size:34px">${L.round}라운드 결과</h1><p style="margin:6px 0 0">오른 종목 ${L.pct.filter(x => x > 0.05).length}개 · 내린 종목 ${L.pct.filter(x => x < -0.05).length}개</p></div></div>
  <div class="wrap">${lostBar()}
  <section><h2 style="font-size:24px">순위</h2>${rk.map((i, r) => `<div class="rank"><b class="big">${r + 1}</b><span>${esc(names[i])}${online() && i === G.cur ? ' (나)' : ''} <span class="small ${cls(now[i] - prev[i])}">${now[i] >= prev[i] ? '+' : ''}${Math.round(now[i] - prev[i]).toLocaleString('ko-KR')}</span></span><b>${won(now[i])}</b><span class="b"><i style="width:${now[i] / top * 100}%"></i></span></div>`).join('')}
  ${L.divs.length ? `<p class="small">배당: ${L.divs.map(d => `${esc(names[d.i])} ${won(d.a)} (${nameOf(d.j)})`).join(', ')}</p>` : ''}${notes}
  ${G.claudeErr && (!online() || isHost()) ? `<p class="small err">${esc(G.claudeErr)}</p>` : ''}</section>
  ${fresh.length ? `<section class="card"><h2 style="font-size:22px">새로 공개된 규칙 ${fresh.length}개</h2>${fresh.map(j => `<p style="margin:8px 0 0"><b>${nameOf(j)}</b> <span class="tag">${esc(tagOf(st, j))}</span><br><span class="small">${esc(ruleText(st, j))}</span></p>`).join('')}</section>` : ''}
  <section>${nextBtn}</section>
  <section><h2 style="font-size:24px">종목 차트</h2>${chartGrid()}</section>
  <section><h2 style="font-size:24px">종목별 등락과 이유</h2>
  ${order.map(j => { const x = L.pct[j], who = L.done.map((o, i) => o[j] ? `<span class="tag ${o[j] > 0 ? 'up' : 'dn'}">${esc(names[i])} ${o[j] > 0 ? '+' : ''}${o[j]}주</span>` : '').join('');
    return `<div class="res"><span><b>${nameOf(j)}</b> <span class="small mut">${kn[j] ? esc(tagOf(st, j)) : '???'}</span></span><b class="${cls(x)}">${pf(x)}</b>
    <span class="bar"><i style="width:${Math.min(100, Math.abs(x) / 60 * 100)}%;background:var(${x >= 0 ? '--up' : '--dn'})"></i></span>
    <span class="why">${L.before[j]} → ${L.after[j]}냥 · ${kn[j] ? esc(L.why[j]) + (isCalm(st, j) ? '' : ' · 공통·흔들림 포함') : '이유는 규칙이 공개되면 보여요'}</span>${who ? `<span class="who">${who}</span>` : ''}</div>`; }).join('')}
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
  <section><h2 style="font-size:24px">이번 게임의 규칙</h2>${st.rules.map((s, j) => `<p style="margin:10px 0 0"><b>${nameOf(j)}</b> <span class="tag">${known()[j] ? esc(tagOf(st, j)) : '???'}</span><br><span class="small">${known()[j] ? esc(ruleText(st, j)) : ''}</span></p>`).join('')}</section></div>`;
}

function render(keep) {
  const v = { setup: vSetup, cover: vCover, trade: vTrade, think: vThink, wait: vWait, reveal: vReveal, end: vEnd, lobby: vLobby, conn: vConn }[G.scr] || vSetup;
  const y = window.scrollY, f = document.activeElement?.id;
  app.innerHTML = v(); save();
  if (keep) { window.scrollTo(0, y); if (f) document.getElementById(f)?.focus({ preventScroll: true }); }
}
function toSetup() { closeNet(); const keep = { setup: G.setup, myname: G.myname, mode: G.mode, joincode: G.joincode, model: G.model }; G = Object.assign(fresh(), keep); }

document.addEventListener('input', e => {
  const t = e.target, i = t.dataset.slot;
  if (i !== undefined) G.setup.slots[+i].name = t.value;
  if (t.id === 'myname') G.myname = t.value;
  if (t.id === 'joincode') G.joincode = t.value.replace(/\D/g, '').slice(0, 5);
  if (t.id === 'cmodel') G.model = t.value;
  save();
});
document.addEventListener('change', e => { if (e.target.id === 'cmodel') { G.model = e.target.value; save(); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'joincode') document.querySelector('[data-a="join"]')?.click();
  if (e.key === 'Enter' && e.target.id === 'ckey') document.querySelector('[data-a="savekey"]')?.click();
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
    case 'ai': { const sl = G.setup.slots[+b.dataset.i], was = sl.ai; sl.ai = v === '2' ? 'claude' : v === '1' ? 'bot' : false;
      if (sl.ai === 'claude' && was !== 'claude') sl.name = 'Claude'; else if (sl.ai === 'bot' && was === 'claude') sl.name = BOT[+b.dataset.i % BOT.length]; break; }
    case 'hide': G.setup.hide = v === '1'; if (isHost()) broadcast(); break;
    case 'newrules': G.setup.rules = { kind: 'random', seed: Math.floor(Math.random() * 4e9) }; if (isHost()) broadcast(); break;
    case 'classic': G.setup.rules = { kind: 'classic' }; if (isHost()) broadcast(); break;
    case 'savekey': { const k = (document.getElementById('ckey')?.value || '').trim(); if (k) store.set(KEYKEY, k); break; }
    case 'delkey': store.set(KEYKEY, null); break;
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
    case 'addai': if (G.room.seats.length < MAX) { const used = new Set(G.room.seats.map(s => s.name)); G.room.seats.push({ name: BOT.find(x => !used.has(x)) || '로봇', kind: 'ai', on: true }); broadcast(); } break;
    case 'addclaude': if (G.room.seats.length < MAX) { const k = G.room.seats.filter(s => s.kind === 'claude').length; G.room.seats.push({ name: k ? `Claude ${k + 1}` : 'Claude', kind: 'claude', on: true }); broadcast(); } break;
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
  G.lost = false; G.live = false; G.pend = {};
  // 한 폰 게임 도중이면 컴퓨터 주문을 다시 채움
  if (G.mode !== 'online' && G.st && G.orders && ['cover', 'trade', 'think'].includes(G.scr)) { kickAi(); if (G.scr === 'think') finishLocal(); }
  render();
}
window.claude?.hot?.snapshot?.(() => G);
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
