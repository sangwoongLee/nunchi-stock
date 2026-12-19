/* 눈치 증시 — 규칙 엔진 (브라우저와 node 양쪽에서 씀) */
const SECTORS = { tech: '테크', energy: '에너지', food: '식품', ent: '엔터' };

function rng(seed) { // mulberry32, 상태는 객체에 저장
  const o = { s: seed >>> 0 };
  o.next = () => { let t = (o.s = (o.s + 0x6D2B79F5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return o;
}
const f1 = x => (x > 0 ? '+' : '') + (Math.round(x * 10) / 10) + '%';
const avg = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
// 인원이 많을수록 '1명당' 효과를 줄임 (4명 기준)
const K = (x, n) => Math.round(x * 4 / Math.max(4, n || 4));
const T3 = n => Math.max(3, Math.ceil((n || 4) / 2));

// phase: 같은 라운드 안에서 계산 순서 (다른 종목 결과를 쓰는 종목은 뒤에)
const STOCKS = [
  { name: '외톨이로보틱스', sec: 'tech', px: 100, ph: 1, tag: '소수파',
    rule: n => `이번 라운드 산 사람이 딱 1명이면 +22%. 0명 −5%, ${T3(n)}명 이상 −20%, 그 사이는 0%.`,
    fn: c => { const b = c.buyers[0]; return { p: b === 0 ? -5 : b === 1 ? 22 : b >= T3(c.n) ? -20 : 0, why: `산 사람 ${b}명` }; } },
  { name: '떼창소프트', sec: 'tech', px: 100, ph: 1, tag: '대세',
    rule: n => `산 사람 1명당 +${K(12, n)}% (기본 −6%). 단, 모두가 사면 고점 경고로 −15%.`,
    fn: c => { const b = c.buyers[1]; if (c.n >= 2 && b === c.n) return { p: -15, why: '전원 매수, 고점 경고' }; return { p: b * K(12, c.n) - 6, why: `산 사람 ${b}명` }; } },
  { name: '거품바이오', sec: 'tech', px: 60, ph: 1, tag: '거품',
    rule: '매 라운드 +18%. 연속으로 오를수록 붕괴 확률이 12%씩 커지고, 붕괴하면 −65%.',
    fn: c => { const k = c.streak, pr = Math.min(0.12 * k, 0.9); if (c.rand() < pr) return { p: -65, why: `거품 붕괴 (확률 ${Math.round(pr * 100)}%)`, streak: 0 }; return { p: 18, why: `버팀 (붕괴 확률 ${Math.round(pr * 100)}%였음)`, streak: k + 1 }; } },
  { name: '거울반도체', sec: 'tech', px: 120, ph: 2, tag: '거울',
    rule: '떼창소프트의 이번 라운드 등락률을 그대로 따라감.',
    fn: c => ({ p: c.pct[1], why: `떼창소프트 ${f1(c.pct[1])} 따라감` }) },
  { name: '청개구리AI', sec: 'tech', px: 90, ph: 3, tag: '청개구리',
    rule: '다른 테크 종목 4개 평균 등락률의 정반대로 움직임.',
    fn: c => { const a = avg([0, 1, 2, 3].map(j => c.pct[j])); return { p: -a, why: `테크 평균 ${f1(a)}의 반대` }; } },

  { name: '해돋이태양광', sec: 'energy', px: 110, ph: 1, tag: '라이벌',
    rule: '달맞이풍력과 경쟁. 이번 라운드 순매수 주식 수가 더 많은 쪽 +22%, 적은 쪽 −15%, 같으면 둘 다 +4%.',
    fn: c => duel(c, 5, 6) },
  { name: '달맞이풍력', sec: 'energy', px: 110, ph: 1, tag: '라이벌',
    rule: '해돋이태양광과 경쟁. 이번 라운드 순매수 주식 수가 더 많은 쪽 +22%, 적은 쪽 −15%, 같으면 둘 다 +4%.',
    fn: c => duel(c, 6, 5) },
  { name: '외길가스', sec: 'energy', px: 150, ph: 1, tag: '독점 배당',
    rule: '가진 사람이 딱 1명이면 그 사람에게 배당 (최대 5주까지, 가치의 8%), 대신 가격은 −3%. 2명 이상이 가지면 −12%.',
    fn: c => { const h = c.holders[7]; if (h === 1) return { p: -3, why: '혼자 보유, 배당 지급', div: 8 }; if (h === 0) return { p: 0, why: '보유자 없음' }; return { p: -12, why: `보유자 ${h}명, 나눠 먹기` }; } },
  { name: '화산석유', sec: 'energy', px: 80, ph: 1, tag: '롤러코스터',
    rule: '매 라운드 −38%에서 +42% 사이로 무작위로 움직임.',
    fn: c => ({ p: -38 + c.rand() * 80, why: '분화 예측 불가' }) },
  { name: '그늘전력', sec: 'energy', px: 70, ph: 4, tag: '그림자',
    rule: '이번 라운드 가장 많은 사람이 산 종목이 오르면 −20%, 내리면 +25%.',
    fn: c => {
      let best = -1, bb = 0, bn = -1e9;
      for (let j = 0; j < 20; j++) { if (j === 9 || j === 16 || j === 19) continue; const b = c.buyers[j]; if (b > bb || (b === bb && b > 0 && c.netSum[j] > bn)) { best = j; bb = b; bn = c.netSum[j]; } }
      if (best < 0) return { p: 0, why: '아무도 안 사서 조용' };
      const up = c.pct[best] > 0; return { p: up ? -20 : 25, why: `인기 1위 ${STOCKS[best].name} ${f1(c.pct[best])}` };
    } },

  { name: '느긋곡물', sec: 'food', px: 100, ph: 1, tag: '철벽', calm: true,
    rule: '무슨 일이 있어도 매 라운드 +4%. 사고팔아도, 운도 영향 없음.',
    fn: () => ({ p: 4, why: '늘 그렇듯' }) },
  { name: '김장배추', sec: 'food', px: 50, ph: 1, tag: '수확철',
    rule: '4의 배수 라운드에 +60%, 그 밖에는 −3%. 수확 라운드에 절반 넘는 사람이 사면 풍년이라 −25%.',
    fn: c => {
      if (c.round % 4) return { p: -3, why: '비수기' };
      const b = c.buyers[11]; if (b > c.n / 2) return { p: -25, why: `수확철에 ${b}명이 사서 풍년 폭락` };
      return { p: 60, why: '수확철 대박' };
    } },
  { name: '평균라면', sec: 'food', px: 90, ph: 3, tag: '평균',
    rule: '다른 식품 종목 4개의 평균 등락률을 따라감.',
    fn: c => { const a = avg([10, 11, 13, 14].map(j => c.pct[j])); return { p: a, why: `식품 평균 ${f1(a)}` }; } },
  { name: '소문치킨', sec: 'food', px: 75, ph: 1, tag: '소문',
    rule: n => `한 박자 늦게 반응. 지난 라운드 산 사람 1명당 +${K(12, n)}% (기본 −5%). 1라운드는 0%.`,
    fn: c => { if (c.round === 1) return { p: 0, why: '아직 소문 없음' }; const b = c.lastBuyers[13]; return { p: b * K(12, c.n) - 5, why: `지난 라운드 산 사람 ${b}명` }; } },
  { name: '사재기커피', sec: 'food', px: 130, ph: 1, tag: '과열',
    rule: '순매수 1주당 +2% (최대 ±30%). 모두가 가진 주식이 합쳐서 1인당 8주를 넘으면 과열로 −45%.',
    fn: c => { if (c.held[14] > 8 * c.n) return { p: -45, why: `총 ${c.held[14]}주, 과열 붕괴` }; const s = c.netSum[14]; return { p: Math.max(-30, Math.min(30, s * 2)), why: `순매수 ${s}주` }; } },

  { name: '팬덤엔터', sec: 'ent', px: 100, ph: 1, tag: '팬덤',
    rule: n => `가지고 있는 사람 1명당 +${K(7, n)}% (기본 −6%). 단, 모두가 가지면 팬덤 분열로 −12%.`,
    fn: c => { const h = c.holders[15]; if (c.n >= 2 && h === c.n) return { p: -12, why: '모두 보유, 팬덤 분열' }; return { p: h * K(7, c.n) - 6, why: `팬(보유자) ${h}명` }; } },
  { name: '폭로미디어', sec: 'ent', px: 60, ph: 4, tag: '나쁜 뉴스',
    rule: '나쁜 뉴스로 먹고삶. 이번 라운드 떨어진 종목 1개당 +3% (기본 −28%).',
    fn: c => { let k = 0; for (let j = 0; j < 20; j++) if (j !== 16 && j !== 19 && c.pct[j] < 0) k++; return { p: k * 3 - 28, why: `떨어진 종목 ${k}개` }; } },
  { name: '눈치스튜디오', sec: 'ent', px: 80, ph: 1, tag: '짝수',
    rule: '산 사람 수가 짝수(2, 4명)면 +30%, 홀수(1, 3명)면 −15%, 0명이면 그대로.',
    fn: c => { const b = c.buyers[17]; if (!b) return { p: 0, why: '아무도 안 삼' }; return b % 2 ? { p: -15, why: `산 사람 ${b}명, 홀수` } : { p: 30, why: `산 사람 ${b}명, 짝수` }; } },
  { name: '역주행뮤직', sec: 'ent', px: 100, ph: 1, tag: '역주행',
    rule: '지난 라운드 자기 등락의 80%만큼 반대로 움직임. 1라운드는 −10%에서 +10% 사이 무작위.',
    fn: c => { if (c.round === 1) return { p: c.rand() * 20 - 10, why: '데뷔 무대' }; const l = c.last[18]; return { p: -0.8 * l, why: `지난 라운드 ${f1(l)}의 반대` }; } },
  { name: '대장주홀딩스', sec: 'ent', px: 200, ph: 5, tag: '지수',
    rule: '나머지 19개 종목 평균 등락률의 1.2배로 움직임.',
    fn: c => { const a = avg(c.pct.slice(0, 19)); return { p: a * 1.2, why: `시장 평균 ${f1(a)}` }; } },
];
function duel(c, me, other) {
  const a = c.netSum[me], b = c.netSum[other];
  if (a === b) return { p: 4, why: `순매수 ${a} 대 ${b}, 무승부` };
  return a > b ? { p: 22, why: `순매수 ${a} 대 ${b}, 승리` } : { p: -15, why: `순매수 ${a} 대 ${b}, 패배` };
}
const ruleText = (s, n) => typeof s.rule === 'function' ? s.rule(n) : s.rule;
const ORDER = STOCKS.map((s, j) => j).sort((a, b) => STOCKS[a].ph - STOCKS[b].ph || a - b);
const COMMON = 3, NOISE = 3;

function newGame(players, rounds, cash, seed) {
  const n = players.length;
  return {
    players: players.map(p => ({ name: p.name, ai: !!p.ai, cash, hold: Array(20).fill(0) })),
    rounds, cash0: cash, round: 1, seed: seed >>> 0, rs: seed >>> 0,
    prices: STOCKS.map(s => s.px), last: Array(20).fill(0), lastBuyers: Array(20).fill(0), streak: 0,
    hist: [players.map(() => cash)], log: [], n,
  };
}

// 상태를 바꾸지 않고 한 라운드를 계산. orders[i][j] = 사고팔 주식 수(음수는 매도)
function simulate(st, orders, rand) {
  const n = st.players.length, P = st.prices;
  const cash = st.players.map(p => p.cash), hold = st.players.map(p => p.hold.slice());
  const done = st.players.map(() => Array(20).fill(0));
  for (let i = 0; i < n; i++) {
    const o = orders[i] || [];
    for (let j = 0; j < 20; j++) { let q = o[j] | 0; if (q < 0) { q = Math.max(q, -hold[i][j]); hold[i][j] += q; cash[i] -= q * P[j]; done[i][j] = q; } }
    for (let j = 0; j < 20; j++) { let q = o[j] | 0; if (q > 0) { q = Math.min(q, Math.floor(cash[i] / P[j])); hold[i][j] += q; cash[i] -= q * P[j]; done[i][j] = q; } }
  }
  const buyers = Array(20).fill(0), sellers = Array(20).fill(0), netSum = Array(20).fill(0), holders = Array(20).fill(0), held = Array(20).fill(0);
  for (let j = 0; j < 20; j++) for (let i = 0; i < n; i++) {
    const q = done[i][j]; if (q > 0) buyers[j]++; if (q < 0) sellers[j]++; netSum[j] += q;
    if (hold[i][j] > 0) holders[j]++; held[j] += hold[i][j];
  }
  const pct = Array(20).fill(0), rule = Array(20).fill(0), why = Array(20).fill(''), div = Array(20).fill(0);
  let streak = st.streak;
  const c = { n, round: st.round, buyers, sellers, netSum, holders, held, pct, last: st.last, lastBuyers: st.lastBuyers, streak, rand };
  for (const j of ORDER) {
    const s = STOCKS[j], r = s.fn(c);
    let p = r.p; rule[j] = p;
    if (!s.calm) p += COMMON * 4 / Math.max(4, n) * (buyers[j] - sellers[j]) + (rand() * 2 - 1) * NOISE;
    pct[j] = Math.max(-90, p); why[j] = r.why;
    if (r.div) div[j] = r.div;
    if (r.streak !== undefined) streak = r.streak;
  }
  const np = P.map((x, j) => Math.max(5, Math.round(x * (1 + pct[j] / 100))));
  const divs = [];
  for (let j = 0; j < 20; j++) if (div[j]) for (let i = 0; i < n; i++) if (hold[i][j] > 0) { const a = Math.round(Math.min(5, hold[i][j]) * np[j] * div[j] / 100); cash[i] += a; divs.push({ i, j, a }); }
  return { done, cash, hold, buyers, sellers, netSum, holders, pct, rule, why, np, divs, streak };
}

function worth(st, i, prices) { const p = st.players[i]; return p.cash + p.hold.reduce((s, h, j) => s + h * (prices || st.prices)[j], 0); }

function resolve(st, orders) {
  const R = rng(st.rs); const res = simulate(st, orders, R.next); st.rs = R.s;
  const before = st.prices.slice();
  st.players.forEach((p, i) => { p.cash = res.cash[i]; p.hold = res.hold[i]; });
  st.prices = res.np; st.last = res.pct; st.lastBuyers = res.buyers; st.streak = res.streak;
  st.hist.push(st.players.map((p, i) => worth(st, i)));
  st.log.push({ round: st.round, before, after: res.np, pct: res.pct, why: res.why, done: res.done, divs: res.divs, buyers: res.buyers });
  st.round++;
  return res;
}

// 컴퓨터 플레이어: 다른 사람의 주문을 무작위로 가정하고 각 종목의 기대 수익을 모의 계산
function randomOrder(st, i, r) {
  const p = st.players[i], o = Array(20).fill(0);
  if (r() < 0.35) { const held = p.hold.map((h, j) => h > 0 ? j : -1).filter(j => j >= 0); if (held.length) { const j = held[Math.floor(r() * held.length)]; o[j] = -p.hold[j]; } }
  const k = 1 + Math.floor(r() * 3); let c = p.cash;
  for (let t = 0; t < k; t++) { const j = Math.floor(r() * 20); const q = Math.floor(c * (0.3 + r() * 0.4) / st.prices[j]); o[j] += q; c -= q * st.prices[j]; }
  return o;
}
function aiOrders(st, i, r, mood) {
  mood = mood ?? 8; const K = 24, E = Array(20).fill(0), me = st.players[i];
  for (let k = 0; k < K; k++) {
    const base = st.players.map((_, x) => x === i ? null : randomOrder(st, x, r));
    const seed = Math.floor(r() * 4294967296);
    for (let j = 0; j < 20; j++) {
      const o = Array(20).fill(0); o[j] = Math.max(1, Math.floor(me.cash * 0.5 / st.prices[j]));
      base[i] = o; const R = rng(seed); const s = simulate(st, base, R.next);
      const dv = s.divs.find(d => d.i === i && d.j === j); E[j] += s.pct[j] + (dv ? dv.a / Math.max(1, o[j] + me.hold[j]) / s.np[j] * 100 : 0);
    }
  }
  const est = E.map(x => x / K + (r() * 2 - 1) * mood);
  const o = Array(20).fill(0);
  for (let j = 0; j < 20; j++) if (me.hold[j] > 0 && est[j] < 0) o[j] = -me.hold[j];
  let cash = me.cash + o.reduce((s, q, j) => s - q * st.prices[j], 0);
  const picks = est.map((e, j) => [e, j]).filter(x => x[0] > 3).sort((a, b) => b[0] - a[0]).slice(0, 3);
  const tot = picks.reduce((s, x) => s + x[0], 0);
  for (const [e, j] of picks) { const q = Math.floor(cash * 0.92 * e / tot / st.prices[j]); o[j] += q; }
  return o;
}

if (typeof module !== 'undefined') module.exports = { ruleText, K, STOCKS, SECTORS, newGame, simulate, resolve, worth, aiOrders, randomOrder, rng };
