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

// ---------- 규칙 템플릿 ----------
// text(s, n, rules): 카드에 적히는 규칙, fn(c, j, s): {p, why, mem?, div?}
const nm = (rules, j) => rules[j]?.name || '?';
const TPL = {
  minority: { ph: 1, tag: '소수파',
    gen: g => ({ up: g(18, 26), z: g(3, 6), dn: g(15, 22) }),
    text: (s, n) => `이번 라운드 산 사람이 딱 1명이면 +${s.a.up}%. 0명 −${s.a.z}%, ${T3(n)}명 이상 −${s.a.dn}%, 그 사이는 0%.`,
    fn: (c, j, s) => { const b = c.buyers[j]; return { p: b === 0 ? -s.a.z : b === 1 ? s.a.up : b >= T3(c.n) ? -s.a.dn : 0, why: `산 사람 ${b}명` }; } },
  crowd: { ph: 1, tag: '대세',
    gen: g => ({ k: g(10, 13), base: g(5, 7) }),
    text: (s, n) => `산 사람 1명당 +${K(s.a.k, n)}% (기본 −${s.a.base}%). 단, 모두가 사면 고점 경고로 −15%.`,
    fn: (c, j, s) => { const b = c.buyers[j]; if (c.n >= 2 && b === c.n) return { p: -15, why: '전원 매수, 고점 경고' }; return { p: b * K(s.a.k, c.n) - s.a.base, why: `산 사람 ${b}명` }; } },
  bubble: { ph: 1, tag: '거품',
    gen: g => ({ up: g(15, 19), st: g(10, 14), dn: g(55, 70) }),
    text: s => `매 라운드 +${s.a.up}%. 연속으로 오를수록 붕괴 확률이 ${s.a.st}%씩 커지고, 붕괴하면 −${s.a.dn}%.`,
    fn: (c, j, s) => { const k = c.mem[j].streak || 0, pr = Math.min(s.a.st * k / 100, 0.9); if (c.rand() < pr) return { p: -s.a.dn, why: `거품 붕괴 (확률 ${Math.round(pr * 100)}%)`, mem: { streak: 0 } }; return { p: s.a.up, why: `버팀 (붕괴 확률 ${Math.round(pr * 100)}%였음)`, mem: { streak: k + 1 } }; },
    hint: (st, j, s) => `지금 붕괴 확률 ${Math.min(90, (st.mem[j].streak || 0) * s.a.st)}%` },
  duel: { ph: 1, tag: '라이벌',
    gen: g => ({ w: g(18, 25), l: g(12, 17) }),
    text: (s, n, R) => `${nm(R, s.tg)}과 경쟁. 이번 라운드 순매수 주식 수가 더 많은 쪽 +${s.a.w}%, 적은 쪽 −${s.a.l}%, 같으면 둘 다 +4%.`,
    fn: (c, j, s) => { const a = c.netSum[j], b = c.netSum[s.tg]; if (a === b) return { p: 4, why: `순매수 ${a} 대 ${b}, 무승부` }; return a > b ? { p: s.a.w, why: `순매수 ${a} 대 ${b}, 승리` } : { p: -s.a.l, why: `순매수 ${a} 대 ${b}, 패배` }; } },
  monopoly: { ph: 1, tag: '독점 배당',
    gen: g => ({ d: g(6, 9) }),
    text: s => `가진 사람이 딱 1명이면 그 사람에게 배당 (최대 5주까지, 가치의 ${s.a.d}%), 대신 가격은 −3%. 2명 이상이 가지면 −12%.`,
    fn: (c, j, s) => { const h = c.holders[j]; if (h === 1) return { p: -3, why: '혼자 보유, 배당 지급', div: s.a.d }; if (h === 0) return { p: 0, why: '보유자 없음' }; return { p: -12, why: `보유자 ${h}명, 나눠 먹기` }; } },
  volatile: { ph: 1, tag: '롤러코스터',
    gen: g => ({ lo: g(35, 40), hi: g(40, 44) }),
    text: s => `매 라운드 −${s.a.lo}%에서 +${s.a.hi}% 사이로 무작위로 움직임.`,
    fn: (c, j, s) => ({ p: -s.a.lo + c.rand() * (s.a.lo + s.a.hi), why: '예측 불가' }) },
  steady: { ph: 1, tag: '철벽', calm: true,
    gen: g => ({ u: g(3, 5) }),
    text: s => `무슨 일이 있어도 매 라운드 +${s.a.u}%. 사고팔아도, 운도 영향 없음.`,
    fn: (c, j, s) => ({ p: s.a.u, why: '늘 그렇듯' }) },
  harvest: { ph: 1, tag: '수확철',
    gen: g => ({ every: g(4, 5), up: g(35, 45), off: g(3, 5) }),
    text: s => `${s.a.every}의 배수 라운드에 +${s.a.up}%, 그 밖에는 −${s.a.off}%. 수확 라운드에 절반 넘는 사람이 가지고 있으면 풍년이라 −25%.`,
    fn: (c, j, s) => { if (c.round % s.a.every) return { p: -s.a.off, why: '비수기' }; const h = c.holders[j]; if (h > c.n / 2) return { p: -25, why: `수확철에 ${h}명이 가지고 있어 풍년 폭락` }; return { p: s.a.up, why: '수확철 대박' }; },
    hint: (st, j, s) => { const r = st.round, e = s.a.every, nx = r % e ? r + (e - r % e) : r; return r % e ? (nx <= st.rounds ? `다음 수확: ${nx}라운드` : '남은 수확 없음') : '이번 라운드가 수확철!'; } },
  rumor: { ph: 1, tag: '소문',
    gen: g => ({ k: g(10, 13), base: g(4, 6) }),
    text: (s, n) => `한 박자 늦게 반응. 지난 라운드 산 사람 1명당 +${K(s.a.k, n)}% (기본 −${s.a.base}%). 1라운드는 0%.`,
    fn: (c, j, s) => { if (c.round === 1) return { p: 0, why: '아직 소문 없음' }; const b = c.lastBuyers[j]; return { p: b * K(s.a.k, c.n) - s.a.base, why: `지난 라운드 산 사람 ${b}명` }; },
    hint: (st, j) => `지난 라운드 산 사람 ${st.lastBuyers[j]}명` },
  hoard: { ph: 1, tag: '과열',
    gen: g => ({ k: 2, lim: g(7, 9) }),
    text: s => `순매수 1주당 +${s.a.k}% (최대 ±30%). 모두가 가진 주식이 합쳐서 1인당 ${s.a.lim}주를 넘으면 과열로 −45%.`,
    fn: (c, j, s) => { if (c.held[j] > s.a.lim * c.n) return { p: -45, why: `총 ${c.held[j]}주, 과열 붕괴` }; const x = c.netSum[j]; return { p: Math.max(-30, Math.min(30, x * s.a.k)), why: `순매수 ${x}주` }; } },
  fandom: { ph: 1, tag: '팬덤',
    gen: g => ({ k: g(5, 6), base: g(6, 8) }),
    text: (s, n) => `가지고 있는 사람 1명당 +${K(s.a.k, n)}% (기본 −${s.a.base}%). 단, 모두가 가지면 팬덤 분열로 −12%.`,
    fn: (c, j, s) => { const h = c.holders[j]; if (c.n >= 2 && h === c.n) return { p: -12, why: '모두 보유, 팬덤 분열' }; return { p: h * K(s.a.k, c.n) - s.a.base, why: `팬(보유자) ${h}명` }; } },
  parity: { ph: 1, tag: '짝수',
    gen: g => ({ e: g(25, 32), o: g(12, 16) }),
    text: s => `산 사람 수가 짝수면 +${s.a.e}%, 홀수면 −${s.a.o}%, 0명이면 그대로.`,
    fn: (c, j, s) => { const b = c.buyers[j]; if (!b) return { p: 0, why: '아무도 안 삼' }; return b % 2 ? { p: -s.a.o, why: `산 사람 ${b}명, 홀수` } : { p: s.a.e, why: `산 사람 ${b}명, 짝수` }; } },
  reverse: { ph: 1, tag: '역주행',
    gen: g => ({ r: g(7, 9) }),
    text: s => `지난 라운드 자기 등락의 ${s.a.r * 10}%만큼 반대로 움직임. 1라운드는 −10%에서 +10% 사이 무작위.`,
    fn: (c, j, s) => { if (c.round === 1) return { p: c.rand() * 20 - 10, why: '데뷔 무대' }; const l = c.last[j]; return { p: -s.a.r / 10 * l, why: `지난 라운드 ${f1(l)}의 반대` }; },
    hint: (st, j) => `지난 라운드 ${f1(st.last[j])}` },
  bloomer: { ph: 1, tag: '대기만성',
    gen: g => ({ dn: g(3, 5), up: g(9, 12) }),
    text: s => `게임 앞 절반에는 매 라운드 −${s.a.dn}%, 뒤 절반에는 매 라운드 +${s.a.up}%.`,
    fn: (c, j, s) => c.round <= c.R / 2 ? { p: -s.a.dn, why: '아직 때가 아님' } : { p: s.a.up, why: '드디어 꽃핌' } },
  flowrev: { ph: 1, tag: '역발상',
    gen: g => ({ s: g(6, 9), b: g(4, 6) }),
    text: s => `판 사람 1명당 +${s.a.s}%, 산 사람 1명당 −${s.a.b}%. 아무도 안 건드리면 +2%.`,
    fn: (c, j, s) => { const b = c.buyers[j], x = c.sellers[j]; if (!b && !x) return { p: 2, why: '조용히 오름' }; return { p: x * s.a.s - b * s.a.b, why: `산 사람 ${b}명, 판 사람 ${x}명` }; } },
  magnet: { ph: 1, tag: '제자리',
    gen: g => ({ k: g(35, 50) }),
    text: s => `시작 가격으로 돌아가려는 힘이 있음. 시작 가격과의 차이의 ${s.a.k}%만큼 되돌아가고, 같으면 −8%에서 +8% 사이 무작위.`,
    fn: (c, j, s) => { const d = c.px0[j] / c.price[j] - 1; if (Math.abs(d) < 0.02) return { p: c.rand() * 16 - 8, why: '시작 가격 근처' }; return { p: Math.max(-30, Math.min(30, d * s.a.k)), why: `시작 가격보다 ${d > 0 ? '낮음' : '높음'}` }; } },
  mirror: { ph: 2, tag: '거울',
    gen: () => ({}),
    text: (s, n, R) => `${nm(R, s.tg)}의 이번 라운드 등락률을 그대로 따라감.`,
    fn: (c, j, s) => ({ p: c.pct[s.tg], why: `${nm(c.rules, s.tg)} ${f1(c.pct[s.tg])} 따라감` }) },
  antimirror: { ph: 2, tag: '반대 거울',
    gen: g => ({ r: g(7, 10) }),
    text: (s, n, R) => `${nm(R, s.tg)}의 이번 라운드 등락률의 ${s.a.r * 10}%만큼 반대로 움직임.`,
    fn: (c, j, s) => ({ p: -s.a.r / 10 * c.pct[s.tg], why: `${nm(c.rules, s.tg)} ${f1(c.pct[s.tg])}의 반대` }) },
  secavg: { ph: 3, tag: '평균',
    gen: () => ({}),
    text: s => `다른 ${SECTORS[s.sec]} 종목 ${s.tg.length}개의 평균 등락률을 따라감.`,
    fn: (c, j, s) => { const a = avg(s.tg.map(k => c.pct[k])); return { p: a, why: `${SECTORS[s.sec]} 평균 ${f1(a)}` }; } },
  contra: { ph: 3, tag: '청개구리',
    gen: () => ({}),
    text: s => `다른 ${SECTORS[s.sec]} 종목 ${s.tg.length}개 평균 등락률의 정반대로 움직임.`,
    fn: (c, j, s) => { const a = avg(s.tg.map(k => c.pct[k])); return { p: -a, why: `${SECTORS[s.sec]} 평균 ${f1(a)}의 반대` }; } },
  shadow: { ph: 4, tag: '그림자',
    gen: g => ({ dn: g(17, 22), up: g(22, 27) }),
    text: s => `이번 라운드 가장 많은 사람이 산 종목이 오르면 −${s.a.dn}%, 내리면 +${s.a.up}%.`,
    fn: (c, j, s) => {
      let best = -1, bb = 0, bn = -1e9;
      for (let k = 0; k < c.N; k++) { if (TPL[c.rules[k].t].ph >= 4) continue; const b = c.buyers[k]; if (b > bb || (b === bb && b > 0 && c.netSum[k] > bn)) { best = k; bb = b; bn = c.netSum[k]; } }
      if (best < 0) return { p: 0, why: '아무도 안 사서 조용' };
      return { p: c.pct[best] > 0 ? -s.a.dn : s.a.up, why: `인기 1위 ${nm(c.rules, best)} ${f1(c.pct[best])}` };
    } },
  badnews: { ph: 4, tag: '나쁜 뉴스',
    gen: g => ({ k: 3, base: g(26, 30) }),
    text: s => `나쁜 뉴스로 먹고삶. 이번 라운드 떨어진 종목 1개당 +${s.a.k}% (기본 −${s.a.base}%).`,
    fn: (c, j, s) => { let k = 0; for (let x = 0; x < c.N; x++) if (TPL[c.rules[x].t].ph < 4 && c.pct[x] < 0) k++; return { p: k * s.a.k - s.a.base, why: `떨어진 종목 ${k}개` }; } },
  index: { ph: 5, tag: '지수',
    gen: g => ({ m: g(11, 13) }),
    text: s => `나머지 종목 평균 등락률의 ${s.a.m / 10}배로 움직임.`,
    fn: (c, j, s) => { const a = avg(c.pct.filter((x, k) => k !== j)); return { p: a * s.a.m / 10, why: `시장 평균 ${f1(a)}` }; } },
};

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
const ruleText = (st, j) => { const s = st.rules[j]; return TPL[s.t].text(s, st.players.length, st.rules); };
const tagOf = (st, j) => TPL[st.rules[j].t].tag;
const isCalm = (st, j) => !!TPL[st.rules[j].t].calm;
const hintOf = (st, j) => { const h = TPL[st.rules[j].t].hint; return h ? h(st, j, st.rules[j]) : ''; };

// 규칙 공개: 처음엔 모두 가려 두고, 라운드마다 몇 개씩 공개 → 게임의 60% 지점쯤 모두 공개
function revealCount(st, round) { if (!st.hide) return st.rules.length; return Math.min(st.rules.length, Math.max(0, round - 1) * st.revK); }
function revealedSet(st, round) { const s = new Set(st.revOrder.slice(0, revealCount(st, round ?? st.round))); return st.rules.map((_, j) => s.has(j)); }
function allRevealRound(st) { return st.hide ? 1 + Math.ceil(st.rules.length / st.revK) : 1; }

function newGame(players, rounds, cash, seed, rules, hide) {
  const R = rng(seed ^ 0x5bd1e995), N = rules.length;
  const revOrder = rules.map((_, j) => j); for (let i = N - 1; i > 0; i--) { const k = Math.floor(R.next() * (i + 1)); [revOrder[i], revOrder[k]] = [revOrder[k], revOrder[i]]; }
  return {
    players: players.map(p => ({ name: p.name, ai: p.ai || false, cash, hold: Array(N).fill(0) })),
    rules, rounds, cash0: cash, round: 1, seed: seed >>> 0, rs: seed >>> 0,
    hide: !!hide, revOrder, revK: Math.ceil(N / Math.max(1, Math.floor(rounds * 0.6))),
    prices: rules.map(s => s.px), last: Array(N).fill(0), lastBuyers: Array(N).fill(0), mem: rules.map(() => ({})),
    hist: [players.map(() => cash)], log: [],
  };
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
  const order = st.rules.map((_, j) => j).sort((a, b) => TPL[st.rules[a].t].ph - TPL[st.rules[b].t].ph || a - b);
  for (const j of order) {
    const s = st.rules[j], T = TPL[s.t], r = guess && guess[j] ? guess[j](c, j) : T.fn(c, j, s);
    let p = r.p;
    if (!T.calm || (guess && guess[j])) p += common(n) * (buyers[j] - sellers[j]) + (rand() * 2 - 1) * NOISE;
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

function resolve(st, orders) {
  const R = rng(st.rs); const res = simulate(st, orders, R.next); st.rs = R.s;
  const before = st.prices.slice();
  st.players.forEach((p, i) => { p.cash = res.cash[i]; p.hold = res.hold[i]; });
  st.prices = res.np; st.last = res.pct; st.lastBuyers = res.buyers; st.mem = res.mem;
  st.hist.push(st.players.map((p, i) => worth(st, i)));
  st.log.push({ round: st.round, before, after: res.np, pct: res.pct, why: res.why, done: res.done, divs: res.divs, buyers: res.buyers, sellers: res.sellers });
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
function makeGuess(st) {
  const known = revealedSet(st);
  const g = st.rules.map((_, j) => {
    if (known[j]) return null;
    const M = guessModel(st, j);
    return (c, k) => { let u = 0; for (let t = 0; t < 3; t++) u += c.rand(); return { p: M.a + M.b * c.buyers[k] + (u - 1.5) * 2 * M.sd, why: '추측' }; };
  });
  return g.some(Boolean) ? g : null;
}
function randomOrder(st, i, r) {
  const p = st.players[i], N = st.rules.length, o = Array(N).fill(0);
  if (r() < 0.35) { const held = p.hold.map((h, j) => h > 0 ? j : -1).filter(j => j >= 0); if (held.length) { const j = held[Math.floor(r() * held.length)]; o[j] = -p.hold[j]; } }
  const k = 1 + Math.floor(r() * 3); let c = p.cash;
  for (let t = 0; t < k; t++) { const j = Math.floor(r() * N); const q = Math.floor(c * (0.3 + r() * 0.4) / st.prices[j]); o[j] += q; c -= q * st.prices[j]; }
  return o;
}
// 각 종목의 기대 등락률 (컴퓨터 시점). Claude 컴퓨터에게 참고로 줄 때도 씀
function estimates(st, i, r, K0) {
  const N = st.rules.length, K = K0 || 24, E = Array(N).fill(0), me = st.players[i], guess = makeGuess(st);
  for (let k = 0; k < K; k++) {
    const base = st.players.map((_, x) => x === i ? null : randomOrder(st, x, r));
    const seed = Math.floor(r() * 4294967296);
    for (let j = 0; j < N; j++) {
      const o = Array(N).fill(0); o[j] = Math.max(1, Math.floor(me.cash * 0.5 / st.prices[j]));
      base[i] = o; const R = rng(seed); const s = simulate(st, base, R.next, guess);
      const dv = s.divs.find(d => d.i === i && d.j === j);
      E[j] += s.pct[j] + (dv ? dv.a / Math.max(1, o[j] + me.hold[j]) / s.np[j] * 100 : 0);
    }
  }
  return E.map(x => x / K);
}
function aiOrders(st, i, r, mood) {
  mood = mood ?? 8; const me = st.players[i], N = st.rules.length;
  const est = estimates(st, i, r).map(x => x + (r() * 2 - 1) * mood);
  const o = Array(N).fill(0);
  for (let j = 0; j < N; j++) if (me.hold[j] > 0 && est[j] < 0) o[j] = -me.hold[j];
  const cash = me.cash + o.reduce((s, q, j) => s - q * st.prices[j], 0);
  const picks = est.map((e, j) => [e, j]).filter(x => x[0] > 3).sort((a, b) => b[0] - a[0]).slice(0, 3);
  const tot = picks.reduce((s, x) => s + x[0], 0);
  for (const [e, j] of picks) o[j] += Math.floor(cash * 0.92 * e / tot / st.prices[j]);
  return o;
}

if (typeof module !== 'undefined') module.exports = { TPL, CLASSIC, SECTORS, genRules, ruleText, tagOf, isCalm, hintOf, revealCount, revealedSet, allRevealRound, newGame, simulate, resolve, worth, aiOrders, estimates, randomOrder, rng, K };
