/* 눈치 증시 — 규칙 엔진 (브라우저와 node 양쪽에서 씀)
   종목 규칙은 템플릿(TPL) + 숫자(a) + 대상 종목(tg)으로 표현해서, 게임마다 새로 만들 수 있다. */
const SECTORS = { tech: '테크', energy: '에너지', food: '식품', ent: '엔터' };
const SECS = ['tech', 'energy', 'food', 'ent'];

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
const COMMON = 3, NOISE = 3;
const common = n => COMMON * 4 / Math.max(4, n);

// ---------- 규칙 문장 속 가릴 수 있는 단어 ----------
// N: 숫자 (key는 규칙 값 이름, 'r*10'은 화면 값 = 값×10), W: 핵심 낱말, S: 다른 종목 이름
const N = (key, v) => `\u0001n\u0002${key}\u0002${v}\u0003`;
const W = w => `\u0001w\u0002\u0002${w}\u0003`;
const S = name => `\u0001s\u0002\u0002${name}\u0003`;
const MARK = /\u0001(\w)\u0002([^\u0002]*)\u0002([^\u0003]*)\u0003/g;
// 문장을 조각으로: { x: 글자 } 또는 { k: 'n'|'w'|'s'|'t', key, x }
function parseSegs(str) {
  const out = []; let last = 0;
  str.replace(MARK, (m, k, key, x, at) => { if (at > last) out.push({ x: str.slice(last, at) }); out.push({ k, key, x }); last = at + m.length; return m; });
  if (last < str.length) out.push({ x: str.slice(last) });
  return out;
}
const plain = str => String(str).replace(MARK, (m, k, key, x) => x);

// ---------- 규칙 템플릿 ----------
// text(s, n, rules): 카드에 적히는 규칙, fn(c, j, s): {p, why, mem?, div?}
const nm = (rules, j) => rules[j]?.name || '?';
const TPL = {
  minority: { ph: 1, tag: '소수파',
    gen: g => ({ up: g(18, 26), z: g(3, 6), dn: g(15, 22) }),
    text: (s, n) => `이번 라운드 ${W('산 사람')}이 딱 1명이면 +${N('up', s.a.up)}%. 0명 −${N('z', s.a.z)}%, ${T3(n)}명 이상 −${N('dn', s.a.dn)}%, 그 사이는 0%.`,
    fn: (c, j, s) => { const b = c.buyers[j]; return { p: b === 0 ? -s.a.z : b === 1 ? s.a.up : b >= T3(c.n) ? -s.a.dn : 0, why: `산 사람 ${b}명` }; } },
  crowd: { ph: 1, tag: '대세',
    gen: g => ({ k: g(10, 13), base: g(5, 7) }),
    text: (s, n) => `${W('산 사람')} 1명당 +${N('k', K(s.a.k, n))}% (기본 −${N('base', s.a.base)}%). 단, ${W('모두가 사면')} 고점 경고로 −15%.`,
    fn: (c, j, s) => { const b = c.buyers[j]; if (c.n >= 2 && b === c.n) return { p: -15, why: '전원 매수, 고점 경고' }; return { p: b * K(s.a.k, c.n) - s.a.base, why: `산 사람 ${b}명` }; } },
  bubble: { ph: 1, tag: '거품',
    gen: g => ({ up: g(15, 19), st: g(10, 14), dn: g(55, 70) }),
    text: s => `매 라운드 +${N('up', s.a.up)}%. ${W('연속으로 오를수록')} 붕괴 확률이 ${N('st', s.a.st)}%씩 커지고, 붕괴하면 −${N('dn', s.a.dn)}%.`,
    fn: (c, j, s) => { const k = c.mem[j].streak || 0, pr = Math.min(s.a.st * k / 100, 0.9); if (c.rand() < pr) return { p: -s.a.dn, why: `거품 붕괴 (확률 ${Math.round(pr * 100)}%)`, mem: { streak: 0 } }; return { p: s.a.up, why: `버팀 (붕괴 확률 ${Math.round(pr * 100)}%였음)`, mem: { streak: k + 1 } }; },
    hint: (st, j, s) => `지금 붕괴 확률 ${Math.min(90, (st.mem[j].streak || 0) * s.a.st)}%` },
  duel: { ph: 1, tag: '라이벌',
    gen: g => ({ w: g(18, 25), l: g(12, 17) }),
    text: (s, n, R) => `라이벌 ${S(nm(R, s.tg))}보다 이번 라운드 ${W('순매수 주식 수')}가 많으면 +${N('w', s.a.w)}%, 적으면 −${N('l', s.a.l)}%, 같으면 둘 다 +4%.`,
    fn: (c, j, s) => { const a = c.netSum[j], b = c.netSum[s.tg]; if (a === b) return { p: 4, why: `순매수 ${a} 대 ${b}, 무승부` }; return a > b ? { p: s.a.w, why: `순매수 ${a} 대 ${b}, 승리` } : { p: -s.a.l, why: `순매수 ${a} 대 ${b}, 패배` }; } },
  monopoly: { ph: 1, tag: '독점 배당',
    gen: g => ({ d: g(6, 9) }),
    text: s => `가진 사람이 딱 1명이면 그 사람에게 ${W('배당')} (최대 5주까지, 가치의 ${N('d', s.a.d)}%), 대신 가격은 −3%. 2명 이상이 가지면 −12%.`,
    fn: (c, j, s) => { const h = c.holders[j]; if (h === 1) return { p: -3, why: '혼자 보유, 배당 지급', div: s.a.d }; if (h === 0) return { p: 0, why: '보유자 없음' }; return { p: -12, why: `보유자 ${h}명, 나눠 먹기` }; } },
  volatile: { ph: 1, tag: '롤러코스터',
    gen: g => ({ lo: g(35, 40), hi: g(40, 44) }),
    text: s => `매 라운드 −${N('lo', s.a.lo)}%에서 +${N('hi', s.a.hi)}% 사이로 ${W('무작위로')} 움직임.`,
    fn: (c, j, s) => ({ p: -s.a.lo + c.rand() * (s.a.lo + s.a.hi), why: '예측 불가' }) },
  steady: { ph: 1, tag: '철벽', calm: true,
    gen: g => ({ u: g(3, 5) }),
    text: s => `${W('무슨 일이 있어도')} 매 라운드 +${N('u', s.a.u)}%. 사고팔아도, 운도 영향 없음.`,
    fn: (c, j, s) => ({ p: s.a.u, why: '늘 그렇듯' }) },
  harvest: { ph: 1, tag: '수확철',
    gen: g => ({ every: g(4, 5), up: g(35, 45), off: g(3, 5) }),
    text: s => `${N('every', s.a.every)}의 배수 라운드에 +${N('up', s.a.up)}%, 그 밖에는 −${N('off', s.a.off)}%. 수확 라운드에 ${W('절반 넘는 사람이 가지고 있으면')} 풍년이라 −25%.`,
    fn: (c, j, s) => { if (c.round % s.a.every) return { p: -s.a.off, why: '비수기' }; const h = c.holders[j]; if (h > c.n / 2) return { p: -25, why: `수확철에 ${h}명이 가지고 있어 풍년 폭락` }; return { p: s.a.up, why: '수확철 대박' }; },
    hint: (st, j, s) => { const r = st.round, e = s.a.every, nx = r % e ? r + (e - r % e) : r; return r % e ? (nx <= st.rounds ? `다음 수확: ${nx}라운드` : '남은 수확 없음') : '이번 라운드가 수확철!'; } },
  rumor: { ph: 1, tag: '소문',
    gen: g => ({ k: g(10, 13), base: g(4, 6) }),
    text: (s, n) => `${W('한 박자 늦게')} 반응. 지난 라운드 산 사람 1명당 +${N('k', K(s.a.k, n))}% (기본 −${N('base', s.a.base)}%). 1라운드는 0%.`,
    fn: (c, j, s) => { if (c.round === 1) return { p: 0, why: '아직 소문 없음' }; const b = c.lastBuyers[j]; return { p: b * K(s.a.k, c.n) - s.a.base, why: `지난 라운드 산 사람 ${b}명` }; },
    hint: (st, j) => `지난 라운드 산 사람 ${st.lastBuyers[j]}명` },
  hoard: { ph: 1, tag: '과열',
    gen: g => ({ k: 2, lim: g(7, 9) }),
    text: s => `${W('순매수 1주당')} +${N('k', s.a.k)}% (최대 ±30%). 모두가 가진 주식이 합쳐서 1인당 ${N('lim', s.a.lim)}주를 넘으면 ${W('과열')}로 −45%.`,
    fn: (c, j, s) => { if (c.held[j] > s.a.lim * c.n) return { p: -45, why: `총 ${c.held[j]}주, 과열 붕괴` }; const x = c.netSum[j]; return { p: Math.max(-30, Math.min(30, x * s.a.k)), why: `순매수 ${x}주` }; } },
  fandom: { ph: 1, tag: '팬덤',
    gen: g => ({ k: g(5, 6), base: g(6, 8) }),
    text: (s, n) => `${W('가지고 있는 사람')} 1명당 +${N('k', K(s.a.k, n))}% (기본 −${N('base', s.a.base)}%). 단, 모두가 가지면 ${W('팬덤 분열')}로 −12%.`,
    fn: (c, j, s) => { const h = c.holders[j]; if (c.n >= 2 && h === c.n) return { p: -12, why: '모두 보유, 팬덤 분열' }; return { p: h * K(s.a.k, c.n) - s.a.base, why: `팬(보유자) ${h}명` }; } },
  parity: { ph: 1, tag: '짝수',
    gen: g => ({ e: g(25, 32), o: g(12, 16) }),
    text: s => `산 사람 수가 ${W('짝수')}면 +${N('e', s.a.e)}%, ${W('홀수')}면 −${N('o', s.a.o)}%, 0명이면 그대로.`,
    fn: (c, j, s) => { const b = c.buyers[j]; if (!b) return { p: 0, why: '아무도 안 삼' }; return b % 2 ? { p: -s.a.o, why: `산 사람 ${b}명, 홀수` } : { p: s.a.e, why: `산 사람 ${b}명, 짝수` }; } },
  reverse: { ph: 1, tag: '역주행',
    gen: g => ({ r: g(7, 9) }),
    text: s => `지난 라운드 자기 등락의 ${N('r*10', s.a.r * 10)}%만큼 ${W('반대로')} 움직임. 1라운드는 −10%에서 +10% 사이 무작위.`,
    fn: (c, j, s) => { if (c.round === 1) return { p: c.rand() * 20 - 10, why: '데뷔 무대' }; const l = c.last[j]; return { p: -s.a.r / 10 * l, why: `지난 라운드 ${f1(l)}의 반대` }; },
    hint: (st, j) => `지난 라운드 ${f1(st.last[j])}` },
  bloomer: { ph: 1, tag: '대기만성',
    gen: g => ({ dn: g(3, 5), up: g(9, 12) }),
    text: s => `게임 ${W('앞 절반')}에는 매 라운드 −${N('dn', s.a.dn)}%, ${W('뒤 절반')}에는 매 라운드 +${N('up', s.a.up)}%.`,
    fn: (c, j, s) => c.round <= c.R / 2 ? { p: -s.a.dn, why: '아직 때가 아님' } : { p: s.a.up, why: '드디어 꽃핌' } },
  flowrev: { ph: 1, tag: '역발상',
    gen: g => ({ s: g(6, 9), b: g(4, 6) }),
    text: s => `${W('판 사람')} 1명당 +${N('s', s.a.s)}%, ${W('산 사람')} 1명당 −${N('b', s.a.b)}%. 아무도 안 건드리면 +2%.`,
    fn: (c, j, s) => { const b = c.buyers[j], x = c.sellers[j]; if (!b && !x) return { p: 2, why: '조용히 오름' }; return { p: x * s.a.s - b * s.a.b, why: `산 사람 ${b}명, 판 사람 ${x}명` }; } },
  magnet: { ph: 1, tag: '제자리',
    gen: g => ({ k: g(35, 50) }),
    text: s => `${W('시작 가격')}으로 돌아가려는 힘이 있음. 차이의 ${N('k', s.a.k)}%만큼 되돌아가고, 같으면 −8%에서 +8% 사이 무작위.`,
    fn: (c, j, s) => { const d = c.px0[j] / c.price[j] - 1; if (Math.abs(d) < 0.02) return { p: c.rand() * 16 - 8, why: '시작 가격 근처' }; return { p: Math.max(-30, Math.min(30, d * s.a.k)), why: `시작 가격보다 ${d > 0 ? '낮음' : '높음'}` }; } },
  mirror: { ph: 2, tag: '거울',
    gen: () => ({}),
    text: (s, n, R) => `${S(nm(R, s.tg))}의 이번 라운드 등락률을 ${W('그대로')} 따라감.`,
    fn: (c, j, s) => ({ p: c.pct[s.tg], why: `${nm(c.rules, s.tg)} ${f1(c.pct[s.tg])} 따라감` }) },
  antimirror: { ph: 2, tag: '반대 거울',
    gen: g => ({ r: g(7, 10) }),
    text: (s, n, R) => `${S(nm(R, s.tg))}의 이번 라운드 등락률의 ${N('r*10', s.a.r * 10)}%만큼 ${W('반대로')} 움직임.`,
    fn: (c, j, s) => ({ p: -s.a.r / 10 * c.pct[s.tg], why: `${nm(c.rules, s.tg)} ${f1(c.pct[s.tg])}의 반대` }) },
  secavg: { ph: 3, tag: '평균',
    gen: () => ({}),
    text: s => `다른 ${SECTORS[s.sec]} 종목 ${(s.tg || []).length}개의 ${W('평균')} 등락률을 따라감.`,
    fn: (c, j, s) => { const a = avg(s.tg.map(k => c.pct[k])); return { p: a, why: `${SECTORS[s.sec]} 평균 ${f1(a)}` }; } },
  contra: { ph: 3, tag: '청개구리',
    gen: () => ({}),
    text: s => `다른 ${SECTORS[s.sec]} 종목 ${(s.tg || []).length}개 평균 등락률의 ${W('정반대')}로 움직임.`,
    fn: (c, j, s) => { const a = avg(s.tg.map(k => c.pct[k])); return { p: -a, why: `${SECTORS[s.sec]} 평균 ${f1(a)}의 반대` }; } },
  shadow: { ph: 4, tag: '그림자',
    gen: g => ({ dn: g(17, 22), up: g(22, 27) }),
    text: s => `이번 라운드 ${W('가장 많은 사람이 산 종목')}이 오르면 −${N('dn', s.a.dn)}%, 내리면 +${N('up', s.a.up)}%.`,
    fn: (c, j, s) => {
      let best = -1, bb = 0, bn = -1e9;
      for (let k = 0; k < c.N; k++) { if (phOf(c.rules[k]) >= 4) continue; const b = c.buyers[k]; if (b > bb || (b === bb && b > 0 && c.netSum[k] > bn)) { best = k; bb = b; bn = c.netSum[k]; } }
      if (best < 0) return { p: 0, why: '아무도 안 사서 조용' };
      return { p: c.pct[best] > 0 ? -s.a.dn : s.a.up, why: `인기 1위 ${nm(c.rules, best)} ${f1(c.pct[best])}` };
    } },
  badnews: { ph: 4, tag: '나쁜 뉴스',
    gen: g => ({ k: 3, base: g(26, 30) }),
    text: s => `${W('나쁜 뉴스')}로 먹고삶. 이번 라운드 ${W('떨어진 종목')} 1개당 +${N('k', s.a.k)}% (기본 −${N('base', s.a.base)}%).`,
    fn: (c, j, s) => { let k = 0; for (let x = 0; x < c.N; x++) if (phOf(c.rules[x]) < 4 && c.pct[x] < 0) k++; return { p: k * s.a.k - s.a.base, why: `떨어진 종목 ${k}개` }; } },
  index: { ph: 5, tag: '지수',
    gen: g => ({ m: g(11, 13) }),
    text: s => `${W('나머지 종목 평균')} 등락률의 ${N('m/10', s.a.m / 10)}배로 움직임.`,
    fn: (c, j, s) => { const a = avg(c.pct.filter((x, k) => k !== j)); return { p: a * s.a.m / 10, why: `시장 평균 ${f1(a)}` }; } },
  // 직접 만든 규칙: 기본 등락 + 비례 효과(terms) + 조건(conds)
  custom: { ph: 1, tag: '직접 만든 규칙',
    gen: () => ({ tag: '내 규칙', base: 0, calm: false, terms: [{ x: 'buy', k: 5 }], conds: [] }),
    text: (s, n, R) => {
      const A = s.a, out = [`기본 매 라운드 ${N('base', sg(A.base))}%.`];
      A.terms.forEach((t, i) => { const X = SUBJ[t.x]; out.push(X.pct ? `${subjW(t.x, s, R, 'of')} ${N(`terms.${i}.k`, sg(t.k))}%만큼 더함.` : `${subjW(t.x, s, R, 'per')} ${N(`terms.${i}.k`, sg(t.k))}%.`); });
      A.conds.forEach((q, i) => { const X = SUBJ[q.x], w = X.w; const v = N(`conds.${i}.v`, q.v);
        const cond = q.op === 'even' ? '짝수' : q.op === 'odd' ? '홀수' : q.op === 'mul' ? `${v}의 배수` : `${v}${X.unit}${q.op === 'ge' ? ' 이상' : q.op === 'le' ? ' 이하' : ''}`;
        out.push(`${subjW(q.x, s, R, 'is')}${josa(w, '이', '가')} ${cond}이면 ${N(`conds.${i}.eff`, sg(q.eff))}%.`); });
      if (A.calm) out.push('사고팔기와 흔들림의 영향을 받지 않음.');
      return out.join(' ');
    },
    fn: (c, j, s) => {
      const A = s.a, dice = 1 + Math.floor(c.rand() * 6), val = x => SUBJ[x].f(c, j, s, dice), why = [];
      let p = A.base;
      for (const t of A.terms) { const v = val(t.x); p += SUBJ[t.x].pct ? v * t.k / 100 : v * t.k; why.push(`${SUBJ[t.x].w} ${SUBJ[t.x].pct ? f1(v) : v + SUBJ[t.x].unit}`); }
      for (const q of A.conds) { const v = val(q.x); const ok = q.op === 'ge' ? v >= q.v : q.op === 'le' ? v <= q.v : q.op === 'eq' ? Math.round(v) === q.v : q.op === 'mul' ? q.v > 0 && Math.round(v) % q.v === 0 : q.op === 'even' ? Math.round(v) % 2 === 0 : Math.round(v) % 2 !== 0;
        if (ok) why.push(`조건 맞음 ${sg(q.eff)}%`); if (ok) p += q.eff; }
      return { p: Math.max(-80, Math.min(80, p)), why: why.join(', ') || '기본 등락' };
    } },
};
const sg = v => v > 0 ? '+' + v : v < 0 ? '−' + (-v) : '0';
// 직접 만든 규칙에서 쓸 수 있는 값
const SUBJ = {
  buy: { w: '산 사람 수', per: '산 사람 1명당', unit: '명', f: (c, j) => c.buyers[j] },
  sell: { w: '판 사람 수', per: '판 사람 1명당', unit: '명', f: (c, j) => c.sellers[j] },
  hold: { w: '가진 사람 수', per: '가진 사람 1명당', unit: '명', f: (c, j) => c.holders[j] },
  net: { w: '순매수 주식 수', per: '순매수 1주당', unit: '주', f: (c, j) => c.netSum[j] },
  lastbuy: { w: '지난 라운드 산 사람 수', per: '지난 라운드 산 사람 1명당', unit: '명', f: (c, j) => c.round === 1 ? 0 : c.lastBuyers[j] },
  round: { w: '라운드 번호', per: '라운드 번호 1당', unit: '', f: c => c.round },
  dice: { w: '주사위 눈(1~6)', per: '주사위 눈 1당', unit: '', f: (c, j, s, d) => d },
  last: { w: '지난 라운드 등락률', unit: '%', pct: true, f: (c, j) => c.last[j] },
  vs0: { w: '시작 가격 대비 등락률', unit: '%', pct: true, f: (c, j) => (c.price[j] / c.px0[j] - 1) * 100 },
  sec: { w: '같은 업종 평균 등락률', unit: '%', pct: true, f: (c, j) => avg(c.rules.map((r, k) => k !== j && r.sec === c.rules[j].sec && phOf(r) <= 2 ? c.pct[k] : null).filter(x => x !== null)) },
  other: { w: '대상 종목 등락률', unit: '%', pct: true, other: true, f: (c, j, s) => s.tg === null || s.tg === undefined ? 0 : c.pct[s.tg] },
};
const OPS = { ge: '이상', le: '이하', eq: '같음', mul: '배수', even: '짝수', odd: '홀수' };
function subjW(x, s, R, mode) {
  const X = SUBJ[x];
  if (x === 'other') return `${S(nm(R, s.tg))}의 이번 등락률${mode === 'of' ? '의' : ''}`;
  if (mode === 'per') return W(X.per);
  return W(X.w) + (mode === 'of' ? '의' : '');
}
const usesOther = s => s.t === 'custom' && [...s.a.terms, ...s.a.conds].some(t => t.x === 'other' || t.x === 'sec');
const phOf = s => s.t === 'custom' ? (usesOther(s) ? 3 : 1) : TPL[s.t].ph;
// 숨긴 숫자를 모를 때 컴퓨터가 대신 쓰는 값: 그 규칙이 보통 갖는 값의 가운데
const PRIOR = {}; for (const t in TPL) PRIOR[t] = TPL[t].gen((lo, hi) => Math.round((lo + hi) / 2));

// ---------- 기본 규칙 세트 (처음 만든 20종목) ----------
const CLASSIC = [
  ['외톨이로보틱스', 'tech', 100, 'minority', { up: 22, z: 5, dn: 20 }],
  ['떼창소프트', 'tech', 100, 'crowd', { k: 12, base: 6 }],
  ['거품바이오', 'tech', 60, 'bubble', { up: 18, st: 12, dn: 65 }],
  ['거울반도체', 'tech', 120, 'mirror', {}, 1],
  ['청개구리AI', 'tech', 90, 'contra', {}, [0, 1, 2, 3]],
  ['해돋이태양광', 'energy', 110, 'duel', { w: 22, l: 15 }, 6],
  ['달맞이풍력', 'energy', 110, 'duel', { w: 22, l: 15 }, 5],
  ['외길가스', 'energy', 150, 'monopoly', { d: 8 }],
  ['화산석유', 'energy', 80, 'volatile', { lo: 38, hi: 42 }],
  ['그늘전력', 'energy', 70, 'shadow', { dn: 20, up: 25 }],
  ['느긋곡물', 'food', 100, 'steady', { u: 4 }],
  ['김장배추', 'food', 50, 'harvest', { every: 4, up: 45, off: 4 }],
  ['평균라면', 'food', 90, 'secavg', {}, [10, 11, 13, 14]],
  ['소문치킨', 'food', 75, 'rumor', { k: 12, base: 5 }],
  ['사재기커피', 'food', 130, 'hoard', { k: 2, lim: 8 }],
  ['팬덤엔터', 'ent', 100, 'fandom', { k: 6, base: 7 }],
  ['폭로미디어', 'ent', 60, 'badnews', { k: 3, base: 28 }],
  ['눈치스튜디오', 'ent', 80, 'parity', { e: 30, o: 15 }],
  ['역주행뮤직', 'ent', 100, 'reverse', { r: 8 }],
  ['대장주홀딩스', 'ent', 200, 'index', { m: 12 }],
].map(([name, sec, px, t, a, tg]) => ({ name, sec, px, t, a, tg: tg ?? null }));

// ---------- 무작위 규칙 세트 ----------
const NAMES = {
  tech: [['별빛', '번개', '은하', '픽셀', '양자', '구름', '반딧불', '메아리', '거울', '외톨이', '청개구리', '떼창'], ['로보틱스', '소프트', '반도체', '랩스', 'AI', '네트웍스', '칩스']],
  energy: [['해돋이', '달맞이', '바람', '화산', '외길', '그늘', '파도', '노을', '번쩍', '든든'], ['태양광', '풍력', '가스', '석유', '전력', '에너지', '배터리']],
  food: [['느긋', '김장', '소문', '사재기', '고소', '바삭', '새콤', '왕만두', '평균', '단짠'], ['곡물', '배추', '라면', '치킨', '커피', '제과', '식품', '떡집']],
  ent: [['팬덤', '폭로', '눈치', '역주행', '반짝', '무대', '앵콜', '대장', '꿈의', '첫사랑'], ['엔터', '미디어', '스튜디오', '뮤직', '픽처스', '방송', '홀딩스']],
};
const P1 = ['minority', 'crowd', 'bubble', 'monopoly', 'volatile', 'steady', 'harvest', 'rumor', 'hoard', 'fandom', 'parity', 'reverse', 'bloomer', 'flowrev', 'magnet'];
function genRules(seed) {
  const R = rng(seed), r = R.next, g = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; };
  const late = [];
  late.push(r() < .5 ? 'mirror' : 'antimirror'); if (r() < .5) late.push(r() < .5 ? 'mirror' : 'antimirror');
  late.push(r() < .5 ? 'secavg' : 'contra'); if (r() < .5) late.push(r() < .5 ? 'secavg' : 'contra');
  late.push(r() < .5 ? 'shadow' : 'badnews'); if (r() < .4) late.push(late[late.length - 1] === 'shadow' ? 'badnews' : 'shadow');
  if (r() < .7) late.push('index');
  const pairs = r() < .5 ? 1 : 2;
  const early = shuffle(P1.slice()).slice(0, 20 - late.length - pairs * 2);
  // 업종마다 5개씩: 쌍은 같은 업종에 둔다
  const groups = []; for (let p = 0; p < pairs; p++) groups.push(['duel', 'duel']);
  shuffle(early.concat(late)).forEach(t => groups.push([t]));
  const secCount = { tech: 0, energy: 0, food: 0, ent: 0 }, slots = [];
  groups.sort((a, b) => b.length - a.length).forEach(gr => {
    const sec = shuffle(SECS.slice()).find(s => secCount[s] + gr.length <= 5);
    gr.forEach(t => slots.push({ t, sec })); secCount[sec] += gr.length;
  });
  const used = new Set();
  const rules = slots.map(({ t, sec }) => {
    let name; do { name = NAMES[sec][0][g(0, NAMES[sec][0].length - 1)] + NAMES[sec][1][g(0, NAMES[sec][1].length - 1)]; } while (used.has(name)); used.add(name);
    return { name, sec, px: g(5, 20) * 10, t, a: TPL[t].gen(g), tg: null };
  });
  // 대상 종목 정하기
  const duels = rules.map((x, j) => x.t === 'duel' ? j : -1).filter(j => j >= 0);
  for (let p = 0; p < duels.length; p += 2) { rules[duels[p]].tg = duels[p + 1]; rules[duels[p + 1]].tg = duels[p]; }
  const ph1 = rules.map((x, j) => TPL[x.t].ph === 1 ? j : -1).filter(j => j >= 0);
  rules.forEach((x, j) => {
    if (x.t === 'mirror' || x.t === 'antimirror') x.tg = ph1[g(0, ph1.length - 1)];
    if (x.t === 'secavg' || x.t === 'contra') {
      let tg = rules.map((y, k) => k !== j && y.sec === x.sec && TPL[y.t].ph <= 2 ? k : -1).filter(k => k >= 0);
      if (tg.length < 2) { x.t = 'steady'; x.a = TPL.steady.gen(g); } else x.tg = tg;
    }
  });
  // 업종 순서대로 정렬해서 보기 좋게, 대상 번호도 함께 바꿈
  const order = rules.map((x, j) => j).sort((a, b) => SECS.indexOf(rules[a].sec) - SECS.indexOf(rules[b].sec) || a - b);
  const map = []; order.forEach((old, nw) => (map[old] = nw));
  return order.map(old => { const x = rules[old]; return { ...x, tg: x.tg === null ? null : Array.isArray(x.tg) ? x.tg.map(k => map[k]) : map[x.tg] }; });
}

const ruleOf = (st, j) => st.rules[j];
// 규칙 문장(표시용 표시 포함). 참가자 화면의 가려진 규칙(t:'hidden')은 방장이 보낸 조각을 그대로 씀
const rawText = (s, n, R) => TPL[s.t].text(s, n, R);
const ruleText = (st, j) => { const s = st.rules[j]; return s.t === 'hidden' ? s.segs.map(g => g.x ?? '□').join('') : plain(rawText(s, st.players.length, st.rules)); };
const tagText = s => s.t === 'custom' ? (s.a.tag || '내 규칙') : TPL[s.t]?.tag || '';
const tagOf = (st, j) => tagText(st.rules[j]);
const isCalm = (st, j) => { const s = st.rules[j]; return s.t !== 'hidden' && !!(TPL[s.t].calm || s.a?.calm); };
const hintOf = (st, j) => { const s = st.rules[j], h = TPL[s.t]?.hint; return h ? h(st, j, s) : ''; };
// 한 종목의 가릴 수 있는 단어 목록: 0번은 규칙 이름(태그), 나머지는 문장 속 숫자·낱말·종목 이름
function ruleSegs(st, j) {
  const s = st.rules[j];
  if (s.t === 'hidden') return s.segs;
  return [{ k: 't', key: 'tag', x: tagText(s) }, ...parseSegs(rawText(s, st.players.length, st.rules))];
}
const tokCount = (st, j) => ruleSegs(st, j).filter(g => g.k).length;

// 단어 공개: 처음엔 중요 단어를 모두 가리고, 라운드마다 몇 개씩 공개 → 게임의 60% 지점쯤 모두 공개
const tokTotal = st => st.tokN.reduce((a, b) => a + b, 0);
function revealCount(st, round) { const T = tokTotal(st); if (!st.hide) return T; return Math.min(T, Math.max(0, round - 1) * st.revK); }
function revealedTok(st, round) { return new Set(st.tokOrder.slice(0, revealCount(st, round ?? st.round))); }
// 화면용: 가려진 단어는 x 없이 { k, h: true }, 단어마다 i(그 종목 안에서 몇 번째 단어인지)
function maskedSegs(st, j, round) {
  const s = st.rules[j]; if (s.t === 'hidden') return s.segs;
  const R = revealedTok(st, round); let t = 0;
  return ruleSegs(st, j).map(g => { if (!g.k) return g; const i = t++; return R.has(j * 100 + i) ? { ...g, i } : { k: g.k, h: true, i }; });
}
// 종목의 단어가 전부 공개됐는지
function revealedSet(st, round) { const R = revealedTok(st, round); return st.rules.map((_, j) => { for (let t = 0; t < st.tokN[j]; t++) if (!R.has(j * 100 + t)) return false; return true; }); }
function allRevealRound(st) { return st.hide ? 1 + Math.ceil(tokTotal(st) / st.revK) : 1; }

function newGame(players, rounds, cash, seed, rules, hide) {
  const R = rng(seed ^ 0x5bd1e995), N = rules.length;
  const st = {
    players: players.map(p => ({ name: p.name, ai: p.ai || false, style: p.style || null, cash, hold: Array(N).fill(0) })),
    rules, rounds, cash0: cash, round: 1, seed: seed >>> 0, rs: seed >>> 0,
    hide: !!hide,
    prices: rules.map(s => s.px), last: Array(N).fill(0), lastBuyers: Array(N).fill(0), mem: rules.map(() => ({})),
    hist: [players.map(() => cash)], log: [],
  };
  st.tokN = rules.map((_, j) => tokCount(st, j));
  const ord = []; st.tokN.forEach((c, j) => { for (let t = 0; t < c; t++) ord.push(j * 100 + t); });
  for (let i = ord.length - 1; i > 0; i--) { const k = Math.floor(R.next() * (i + 1)); [ord[i], ord[k]] = [ord[k], ord[i]]; }
  st.tokOrder = ord; st.revK = Math.ceil(ord.length / Math.max(1, Math.floor(rounds * 0.6)));
  return st;
}

// 상태를 바꾸지 않고 한 라운드를 계산. orders[i][j] = 사고팔 주식 수(음수는 매도)
// guess[j]가 있으면 그 종목은 진짜 규칙 대신 추측 함수로 계산 (컴퓨터가 가려진 규칙을 모를 때)
function simulate(st, orders, rand, guess) {
  const n = st.players.length, P = st.prices, N = st.rules.length;
  const cash = st.players.map(p => p.cash), hold = st.players.map(p => p.hold.slice());
  const done = st.players.map(() => Array(N).fill(0));
  for (let i = 0; i < n; i++) {
    const o = orders[i] || [];
    for (let j = 0; j < N; j++) { let q = o[j] | 0; if (q < 0) { q = Math.max(q, -hold[i][j]); hold[i][j] += q; cash[i] -= q * P[j]; done[i][j] = q; } }
    for (let j = 0; j < N; j++) { let q = o[j] | 0; if (q > 0) { q = Math.min(q, Math.floor(cash[i] / P[j])); hold[i][j] += q; cash[i] -= q * P[j]; done[i][j] = q; } }
  }
  const z = () => Array(N).fill(0);
  const buyers = z(), sellers = z(), netSum = z(), holders = z(), held = z();
  for (let j = 0; j < N; j++) for (let i = 0; i < n; i++) {
    const q = done[i][j]; if (q > 0) buyers[j]++; if (q < 0) sellers[j]++; netSum[j] += q;
    if (hold[i][j] > 0) holders[j]++; held[j] += hold[i][j];
  }
  const pct = z(), why = Array(N).fill(''), div = z(), mem = st.mem.map(m => ({ ...m }));
  const c = { n, N, R: st.rounds, round: st.round, buyers, sellers, netSum, holders, held, pct, last: st.last, lastBuyers: st.lastBuyers, mem: st.mem, rand, rules: st.rules, price: P, px0: st.rules.map(s => s.px) };
  const order = st.rules.map((_, j) => j).sort((a, b) => phOf(st.rules[a]) - phOf(st.rules[b]) || a - b);
  for (const j of order) {
    const s = st.rules[j], T = TPL[s.t], r = guess && guess[j] ? guess[j](c, j) : T.fn(c, j, s);
    let p = r.p;
    if (!(T.calm || s.a?.calm) || (guess && guess[j])) p += common(n) * (buyers[j] - sellers[j]) + (rand() * 2 - 1) * NOISE;
    pct[j] = Math.max(-90, p); why[j] = r.why;
    if (r.div) div[j] = r.div;
    if (r.mem) mem[j] = r.mem;
  }
  const np = P.map((x, j) => Math.max(5, Math.round(x * (1 + pct[j] / 100))));
  const divs = [];
  for (let j = 0; j < N; j++) if (div[j]) for (let i = 0; i < n; i++) if (hold[i][j] > 0) { const a = Math.round(Math.min(5, hold[i][j]) * np[j] * div[j] / 100); cash[i] += a; divs.push({ i, j, a }); }
  return { done, cash, hold, buyers, sellers, netSum, holders, pct, why, np, divs, mem };
}

function worth(st, i, prices) { const p = st.players[i]; return p.cash + p.hold.reduce((s, h, j) => s + h * (prices || st.prices)[j], 0); }

function resolve(st, orders, notes) {
  const R = rng(st.rs); const res = simulate(st, orders, R.next); st.rs = R.s;
  const before = st.prices.slice();
  st.players.forEach((p, i) => { p.cash = res.cash[i]; p.hold = res.hold[i]; });
  st.prices = res.np; st.last = res.pct; st.lastBuyers = res.buyers; st.mem = res.mem;
  st.hist.push(st.players.map((p, i) => worth(st, i)));
  st.log.push({ round: st.round, before, after: res.np, pct: res.pct, why: res.why, done: res.done, divs: res.divs, buyers: res.buyers, sellers: res.sellers, notes: notes ? st.players.map((_, i) => String(notes[i] || '').slice(0, 140)) : [] });
  st.round++;
  return res;
}

// ---------- 컴퓨터 플레이어 ----------
// 공개된 규칙은 모의 계산으로, 가려진 규칙은 지난 가격 흐름과 사람 수의 관계를 보고 추측한다.
function guessModel(st, j) {
  const n = st.players.length, xs = [], ys = [];
  for (const L of st.log) {
    const b = L.buyers[j], s = L.sellers ? L.sellers[j] : 0;
    xs.push(b); ys.push(L.pct[j] - common(n) * (b - s));
  }
  const m = xs.length;
  if (!m) return { a: 0, b: 0, sd: 12 };
  const mx = avg(xs), my = avg(ys);
  let sxy = 0, sxx = 0, ss = 0;
  for (let k = 0; k < m; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; }
  const w = m / (m + 3);
  const b = sxx > 0 ? (sxy / sxx) * w : 0;
  for (let k = 0; k < m; k++) ss += (ys[k] - (my + b * (xs[k] - mx))) ** 2;
  // 최근 흐름에 조금 더 무게
  const recent = avg(ys.slice(-3));
  return { a: (my * 0.6 + recent * 0.4) * w - b * mx, b, sd: Math.max(4, Math.sqrt(ss / Math.max(1, m - 1))) };
}
// 컴퓨터가 보는 규칙: 가려진 숫자는 보통 값으로 채우고, 가려진 낱말·종목 이름이 있으면 규칙을 모르는 것으로 보고 가격 흐름으로 추측
function guessFn(st, j) {
  const M = guessModel(st, j);
  return (c, k) => { let u = 0; for (let t = 0; t < 3; t++) u += c.rand(); return { p: M.a + M.b * c.buyers[k] + (u - 1.5) * 2 * M.sd, why: '추측' }; };
}
function aiView(st) {
  if (!st.hide) return { vst: st, guess: null };
  const R = revealedTok(st), guess = []; let any = false;
  const rules = st.rules.map((s, j) => {
    let t = 0, unknown = false; const a = JSON.parse(JSON.stringify(s.a || {}));
    for (const g of ruleSegs(st, j)) {
      if (!g.k) continue;
      if (R.has(j * 100 + t++)) continue;
      if (g.k === 'w' || g.k === 's' || (g.k === 'n' && s.t === 'custom')) unknown = true;
      else if (g.k === 'n') { const key = g.key.split(/[*/]/)[0]; if (PRIOR[s.t] && key in PRIOR[s.t]) a[key] = PRIOR[s.t][key]; }
    }
    if (unknown) { any = true; guess[j] = guessFn(st, j); }
    return { ...s, a };
  });
  return { vst: { ...st, rules }, guess: any ? guess : null };
}
function randomOrder(st, i, r) {
  const p = st.players[i], N = st.rules.length, o = Array(N).fill(0);
  if (r() < 0.35) { const held = p.hold.map((h, j) => h > 0 ? j : -1).filter(j => j >= 0); if (held.length) { const j = held[Math.floor(r() * held.length)]; o[j] = -p.hold[j]; } }
  const k = 1 + Math.floor(r() * 3); let c = p.cash;
  for (let t = 0; t < k; t++) { const j = Math.floor(r() * N); const q = Math.floor(c * (0.3 + r() * 0.4) / st.prices[j]); o[j] += q; c -= q * st.prices[j]; }
  return o;
}
// 상대가 이번 라운드에 무엇을 살지 예측: 지난 라운드에 산 종목을 또 사거나, 많이 오른 종목을 따라 사는 경우가 많다
function predictOrder(st, x, r, w) {
  const L = st.log[st.log.length - 1];
  if (!L || r() >= w) return randomOrder(st, x, r);
  const p = st.players[x], N = st.rules.length, o = Array(N).fill(0);
  let picks = [];
  if (r() < 0.5) picks = L.done[x].map((q, j) => q > 0 ? j : -1).filter(j => j >= 0);
  if (!picks.length) picks = L.pct.map((v, j) => [v, j]).sort((a, b) => b[0] - a[0]).slice(0, 4).filter(() => r() < 0.5).map(a => a[1]);
  if (!picks.length) return randomOrder(st, x, r);
  let c = p.cash;
  for (const j of picks) { const q = Math.floor(c * (0.35 + r() * 0.4) / picks.length / st.prices[j]); o[j] += q; c -= q * st.prices[j]; }
  return o;
}
// 각 종목의 기대 등락률과 그 흔들림 (컴퓨터 시점). 가려진 규칙은 makeGuess의 추측으로 계산
function estimates(st, i, r, K0, opp) {
  const N = st.rules.length, K = K0 || 24, E = Array(N).fill(0), V = Array(N).fill(0), me = st.players[i], { vst, guess } = aiView(st);
  for (let k = 0; k < K; k++) {
    const base = st.players.map((_, x) => x === i ? null : predictOrder(st, x, r, opp ?? 0.5));
    const seed = Math.floor(r() * 4294967296);
    for (let j = 0; j < N; j++) {
      const o = Array(N).fill(0); o[j] = Math.max(1, Math.floor(me.cash * 0.5 / st.prices[j]));
      base[i] = o; const R = rng(seed); const s = simulate(vst, base, R.next, guess);
      const dv = s.divs.find(d => d.i === i && d.j === j);
      const v = s.pct[j] + (dv ? dv.a / Math.max(1, o[j] + me.hold[j]) / s.np[j] * 100 : 0);
      E[j] += v; V[j] += v * v;
    }
  }
  const mean = E.map(x => x / K);
  return { mean, sd: V.map((x, j) => Math.sqrt(Math.max(0, x / K - mean[j] ** 2))) };
}

// ---------- 컴퓨터 성향 ----------
// picks: 몇 종목에 나눠 살지, cash: 쓸 현금 비율, th: 살 만하다고 볼 최소 기대(%), sell: 이보다 낮으면 팜
// risk: 흔들림을 얼마나 싫어하는지, hid: 가려진 규칙 종목을 얼마나 피하는지, mom/rev: 지난 등락을 따라갈지 거스를지
// opp: 상대 행동을 예측하는 정도, k: 모의 계산 횟수
const STYLES = {
  balance: { name: '균형형', desc: '기대가 큰 종목 두세 개에 나눠 담아요.', picks: 3, cash: 0.95, th: 3, sell: 0, risk: 0.15, hid: 0, mom: 0, rev: 0, opp: 0.5, k: 24 },
  aggro: { name: '공격형', desc: '제일 좋아 보이는 한 종목에 거의 다 걸어요.', picks: 1, cash: 1, th: 3, sell: -2, risk: 0, hid: 0, mom: 0, rev: 0, opp: 0.2, k: 16, mood: 16 },
  safe: { name: '안정형', desc: '규칙이 공개된 종목 위주로 현금을 남겨 둬요. 크게 잃지 않는 대신 크게 벌기도 어려워요.', picks: 3, cash: 0.8, th: 3, sell: 1, risk: 0.2, hid: 1, mom: 0, rev: 0, opp: 0.5, k: 24 },
  sly: { name: '눈치형', desc: '상대가 무엇을 살지 예측해서 계산해요.', picks: 2, cash: 0.95, th: 3, sell: 0, risk: 0.1, hid: 0, mom: 0, rev: 0, opp: 0.85, k: 36 },
  contra: { name: '역발상형', desc: '많이 오른 종목은 팔고, 떨어진 종목을 주워요.', picks: 2, cash: 0.95, th: 2, sell: 0, risk: 0.1, hid: 0, mom: 0, rev: 0.07, opp: 0.5, k: 24 },
  trend: { name: '추세형', desc: '요즘 오르는 종목에 올라타요.', picks: 2, cash: 0.95, th: 2, sell: 0, risk: 0.1, hid: 0, mom: 0.07, rev: 0, opp: 0.5, k: 24 },
};
const STYLE_KEYS = Object.keys(STYLES);
// 받침에 따라 을/를, 이/가
const josa = (w, a, b) => { const c = String(w).charCodeAt(String(w).length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b; };

function aiPlan(st, i, r, mood, style) {
  const S = STYLES[style] || STYLES.balance; mood = S.mood ?? mood ?? 6;
  const me = st.players[i], N = st.rules.length, kn = revealedSet(st), L = st.log[st.log.length - 1];
  const { mean, sd } = estimates(st, i, r, S.k, S.opp);
  const est = mean.map((e, j) => {
    let v = e + (r() * 2 - 1) * mood - S.risk * sd[j];
    if (!kn[j]) v -= S.hid;
    if (L) v += Math.max(-40, Math.min(40, L.pct[j])) * (S.mom - S.rev);
    return v;
  });
  const o = Array(N).fill(0), sold = [];
  for (let j = 0; j < N; j++) if (me.hold[j] > 0 && est[j] < S.sell) { o[j] = -me.hold[j]; sold.push(j); }
  const cash = (me.cash + o.reduce((s, q, j) => s - q * st.prices[j], 0)) * S.cash;
  const picks = est.map((e, j) => [e, j]).filter(x => x[0] > S.th).sort((a, b) => b[0] - a[0]).slice(0, S.picks);
  const wt = e => e ** 1.5, tot = picks.reduce((s, x) => s + wt(x[0]), 0);
  for (const [e, j] of picks) o[j] += Math.floor(cash * 0.97 * wt(e) / tot / st.prices[j]);
  return { o, note: aiNote(st, i, S, o, picks.map(x => x[1]).filter(j => o[j] > 0), sold, kn, L) };
}
function aiNote(st, i, S, o, bought, sold, kn, L) {
  const nm = j => st.rules[j].name, eul = j => nm(j) + josa(nm(j), '을', '를');
  if (!bought.length) return sold.length ? `${eul(sold[0])} 정리하고 이번엔 현금을 지켰어요.` : '이번엔 살 만한 게 없어서 지켜봤어요.';
  const j = bought[0], up = L ? L.pct[j] : 0;
  const more = bought.length > 1 ? ` 외 ${bought.length - 1}종목` : '', also = bought.length > 1 ? `, 다른 ${bought.length - 1}종목도 함께` : '';
  const hidden = !kn[j] ? '규칙을 다 몰라도 흐름을 보고 ' : '';
  const k = Object.keys(STYLES).find(x => STYLES[x] === S);
  if (k === 'aggro') return `${hidden}${eul(j)} 크게 샀어요${more ? ', 나머지도 조금' : ''}.`;
  if (k === 'safe') return `${hidden}${nm(j)}${more}에 조금씩 나눠 담고 현금을 남겼어요.`;
  if (k === 'contra' && up < -3) return `떨어진 ${eul(j)} 주웠어요${also}.`;
  if (k === 'trend' && up > 3) return `오르는 ${nm(j)}에 올라탔어요${also}.`;
  if (k === 'sly') return `남들이 무엇을 살지 읽고 ${hidden}${eul(j)} 골랐어요${also}.`;
  return `${hidden}${nm(j)}${more}${josa(more || nm(j), '을', '를')} 샀어요.`;
}
function aiOrders(st, i, r, mood, style) { return aiPlan(st, i, r, mood, style).o; }
// 아직 정하지 않은 컴퓨터에게 겹치지 않게 성향을 나눠 줌
function assignStyles(list, r) {
  const used = new Set(list.filter(s => STYLES[s]));
  const pool = STYLE_KEYS.filter(k => !used.has(k)).sort(() => r() - 0.5);
  return list.map(s => STYLES[s] ? s : (pool.length ? pool.pop() : STYLE_KEYS[Math.floor(r() * STYLE_KEYS.length)]));
}

// ---------- 직접 만든 규칙 세트 확인 ----------
const num = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const LIMITS = { every: [2, 12], r: [0, 15], m: [0, 30], lim: [1, 50] };
function cleanCustom(a) {
  a = a && typeof a === 'object' ? a : {};
  const terms = (Array.isArray(a.terms) ? a.terms : []).slice(0, 2).filter(t => t && SUBJ[t.x]).map(t => ({ x: t.x, k: num(t.k, -100, 100, 0) }));
  const conds = (Array.isArray(a.conds) ? a.conds : []).slice(0, 3).filter(q => q && SUBJ[q.x] && OPS[q.op]).map(q => ({ x: q.x, op: q.op, v: num(q.v, -99, 999, 0), eff: num(q.eff, -80, 80, 0) }));
  return { tag: String(a.tag ?? '내 규칙').replace(/\s+/g, ' ').trim().slice(0, 10) || '내 규칙', base: num(a.base, -50, 50, 0), calm: !!a.calm, terms, conds };
}
function cleanA(t, a) {
  if (t === 'custom') return cleanCustom(a);
  const out = {}; a = a && typeof a === 'object' ? a : {};
  for (const key in PRIOR[t]) { const [lo, hi] = LIMITS[key] || [0, 100]; out[key] = num(a[key], lo, hi, PRIOR[t][key]); }
  return out;
}
// 규칙 세트를 게임에 쓸 수 있게 고침. notes: 바꾼 점 (사람에게 보여 줄 말)
function fixRules(raw) {
  const notes = [];
  if (!Array.isArray(raw) || raw.length !== 20) return { rules: null, notes: ['종목은 20개여야 해요.'] };
  const used = new Set();
  const rules = raw.map((r, j) => {
    r = r && typeof r === 'object' ? r : {};
    let name = String(r.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 12) || `종목${j + 1}`;
    while (used.has(name)) name = name.slice(0, 10) + (j + 1); used.add(name);
    const t = TPL[r.t] ? r.t : 'steady';
    return { name, sec: SECTORS[r.sec] ? r.sec : 'tech', px: num(r.px, 5, 999, 100), t, a: cleanA(t, r.a), tg: r.tg ?? null };
  });
  const ok = k => Number.isInteger(k) && k >= 0 && k < 20;
  rules.forEach((x, j) => {
    if (x.t === 'duel') {
      const k = x.tg;
      if (!ok(k) || k === j || rules[k].t !== 'duel' || rules[k].tg !== j) { notes.push(`${x.name}: 라이벌은 서로를 고른 두 종목이어야 해서 철벽으로 바꿨어요.`); x.t = 'steady'; x.a = cleanA('steady'); x.tg = null; }
    } else if (x.t === 'mirror' || x.t === 'antimirror') {
      if (!ok(x.tg) || x.tg === j || phOf(rules[x.tg]) !== 1) { const k = rules.findIndex((y, k2) => k2 !== j && phOf(y) === 1); if (k < 0) { x.t = 'steady'; x.a = cleanA('steady'); x.tg = null; } else { if (ok(x.tg)) notes.push(`${x.name}: 따라갈 종목을 ${rules[k].name}로 바꿨어요.`); x.tg = k; } }
    } else if (x.t === 'secavg' || x.t === 'contra') {
      const tg = rules.map((y, k) => k !== j && y.sec === x.sec && phOf(y) <= 2 && !['secavg', 'contra'].includes(y.t) ? k : -1).filter(k => k >= 0);
      if (tg.length < 2) { notes.push(`${x.name}: 같은 업종에 따라갈 종목이 2개 이상 없어서 철벽으로 바꿨어요.`); x.t = 'steady'; x.a = cleanA('steady'); x.tg = null; } else x.tg = tg;
    } else if (x.t === 'custom') {
      if ([...x.a.terms, ...x.a.conds].some(q => q.x === 'other')) {
        if (!ok(x.tg) || x.tg === j || phOf(rules[x.tg]) > 2) { const k = rules.findIndex((y, k2) => k2 !== j && phOf(y) <= 2 && y.t !== 'custom'); x.tg = k < 0 ? null : k; }
        if (x.tg === null) { x.a.terms = x.a.terms.filter(q => q.x !== 'other'); x.a.conds = x.a.conds.filter(q => q.x !== 'other'); }
      } else x.tg = null;
    } else x.tg = null;
  });
  return { rules, notes };
}
// 참가자가 방장에게 받은 공개 규칙이 화면에 그려도 되는 모양인지
function okRule(r) {
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' || !SECTORS[r.sec] || !Number.isFinite(r.px)) return false;
  if (r.t === 'hidden') return Array.isArray(r.segs) && r.segs.every(g => g && (g.h || typeof g.x === 'string'));
  if (!TPL[r.t]) return false;
  if (r.t === 'custom') { const c = cleanCustom(r.a); return JSON.stringify(c) === JSON.stringify({ ...c, ...r.a, terms: r.a?.terms, conds: r.a?.conds }) && Array.isArray(r.a?.terms) && r.a.terms.length <= 2 && Array.isArray(r.a?.conds) && r.a.conds.length <= 3; }
  return true;
}
// 공유 코드: 규칙 세트를 짧은 글자로
function rulesToCode(rules) { const j = JSON.stringify(rules.map(r => [r.name, r.sec, r.px, r.t, r.a, r.tg])); return 'NS1.' + (typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(j))) : Buffer.from(j, 'utf8').toString('base64')); }
function codeToRules(code) {
  try {
    const b = String(code).trim().replace(/^NS1\./, '').replace(/\s+/g, '');
    const j = typeof atob === 'function' ? decodeURIComponent(escape(atob(b))) : Buffer.from(b, 'base64').toString('utf8');
    const arr = JSON.parse(j); if (!Array.isArray(arr)) return { rules: null, notes: ['코드를 읽지 못했어요.'] };
    return fixRules(arr.map(x => Array.isArray(x) ? { name: x[0], sec: x[1], px: x[2], t: x[3], a: x[4], tg: x[5] } : null));
  } catch (e) { return { rules: null, notes: ['코드를 읽지 못했어요. 끝까지 다 붙여 넣었는지 봐 주세요.'] }; }
}

if (typeof module !== 'undefined') module.exports = { fixRules, okRule, rulesToCode, codeToRules, SUBJ, OPS, PRIOR, phOf, parseSegs, plain, rawText, ruleSegs, maskedSegs, tokTotal, aiView, tagText, cleanA, STYLES, STYLE_KEYS, aiPlan, assignStyles, predictOrder, TPL, CLASSIC, SECTORS, genRules, ruleText, tagOf, isCalm, hintOf, revealCount, revealedSet, allRevealRound, newGame, simulate, resolve, worth, aiOrders, estimates, randomOrder, rng, K };
