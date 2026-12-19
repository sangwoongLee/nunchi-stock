// 규칙 세트 균형 확인: node test/balance.js [세트 수]
const E = require('../engine.js');
const { CLASSIC, TPL, genRules, newGame, resolve, worth, aiOrders, randomOrder, rng, ruleText } = E;
const SETS = +process.argv[2] || 20;

function check(rules) {
  const cnt = {}; rules.forEach(r => (cnt[r.sec] = (cnt[r.sec] || 0) + 1));
  if (rules.length !== 20 || Object.values(cnt).some(c => c !== 5)) throw Error('sector counts ' + JSON.stringify(cnt));
  rules.forEach((r, j) => {
    const T = TPL[r.t]; if (!T) throw Error('bad template ' + r.t);
    const tg = r.tg === null ? [] : [].concat(r.tg);
    tg.forEach(k => { if (!(k >= 0 && k < 20) || k === j) throw Error('bad target'); if (r.t !== 'duel' && TPL[rules[k].t].ph >= T.ph) throw Error(`target phase ${r.t}->${rules[k].t}`); });
    if (r.t === 'duel' && rules[r.tg].tg !== j) throw Error('duel not paired');
  });
}
function play(rules, nP, seed, hide, fixed) {
  const st = newGame(Array.from({ length: nP }, (_, i) => ({ name: 'P' + i, ai: true })), 15, 1000, seed, rules, hide);
  const R = rng(seed * 7 + 1);
  st.rules.forEach((_, j) => { const t = ruleText(st, j); if (/undefined|NaN/.test(t)) throw Error('rule text: ' + t); });
  while (st.round <= st.rounds) {
    const o = st.players.map((p, i) => {
      if (fixed !== undefined && i === 0) { if (fixed < 0) return randomOrder(st, i, R.next); const x = Array(20).fill(0); x[fixed] = 999; return x; }
      return aiOrders(st, i, R.next, 5 + i * 2);
    });
    resolve(st, o);
    if (st.players.some(p => !(p.cash >= 0)) || st.prices.some(x => !(x >= 5) || !Number.isFinite(x))) throw Error('bad state');
  }
  return st;
}
const sets = [['기본', CLASSIC]];
for (let s = 0; s < SETS; s++) { const r = genRules(1000 + s * 77); check(r); sets.push(['무작위' + s, r]); }
check(CLASSIC);
let worst = [];
for (const [label, rules] of sets) {
  // AI끼리 (규칙 가림) 평균, 그리고 한 종목만 사는 전략 몇 개
  const G = 4; let ai = [];
  for (let g = 0; g < G; g++) { const st = play(rules, 4, 50 + g, true); ai.push(...st.players.map((_, i) => worth(st, i))); }
  const aiAvg = ai.reduce((a, b) => a + b) / ai.length;
  let best = ['', 0], rnd = 0;
  for (let j = -1; j < 20; j++) {
    let a = 0; for (let g = 0; g < 3; g++) { const st = play(rules, 4, 900 + g, true, j); a += worth(st, 0) / 3; }
    if (j < 0) rnd = a; else if (a > best[1]) best = [rules[j].name + '(' + rules[j].t + ')', a];
  }
  const ratio = best[1] / aiAvg;
  worst.push([ratio, label, best[0]]);
  console.log(`${label.padEnd(6)} AI평균 ${Math.round(aiAvg)}  무작위 ${Math.round(rnd)}  최고 몰빵 ${best[0]} ${Math.round(best[1])} (x${ratio.toFixed(2)})`);
}
worst.sort((a, b) => b[0] - a[0]);
console.log('\n몰빵/AI 비율 상위:', worst.slice(0, 5).map(w => `${w[1]} ${w[2]} x${w[0].toFixed(2)}`).join(' | '));
console.log('평균 비율', (worst.reduce((s, w) => s + w[0], 0) / worst.length).toFixed(2));
