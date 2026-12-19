// 컴퓨터 성향끼리 대결: node test/styles.js [판 수]
const E = require('../engine.js');
const { CLASSIC, genRules, newGame, resolve, worth, aiPlan, randomOrder, rng, STYLE_KEYS, STYLES } = E;
const G = +process.argv[2] || 60;
const win = {}, sum = {}, cnt = {}; let rndSum = 0, rndCnt = 0, rndWin = 0;
STYLE_KEYS.forEach(k => { win[k] = 0; sum[k] = 0; cnt[k] = 0; });
const t0 = Date.now();
for (let g = 0; g < G; g++) {
  const R = rng(4000 + g), rules = g % 3 ? genRules(77 + g) : CLASSIC;
  const n = 3 + (g % 6); // 3~8명
  // 성향 섞기 + 무작위로 주문하는 플레이어 1명
  const sty = Array.from({ length: n - 1 }, (_, i) => STYLE_KEYS[(g + i) % STYLE_KEYS.length]);
  const st = newGame([...sty.map((s, i) => ({ name: s, ai: 'bot', style: s })), { name: 'rnd' }], 15, 1000, 900 + g, rules, true);
  while (st.round <= st.rounds) {
    const o = st.players.map((p, i) => p.style ? aiPlan(st, i, R.next, 6, p.style).o : randomOrder(st, i, R.next));
    resolve(st, o);
  }
  const w = st.players.map((_, i) => worth(st, i)), avg = w.reduce((a, b) => a + b) / n, top = w.indexOf(Math.max(...w));
  st.players.forEach((p, i) => { if (p.style) { sum[p.style] += w[i] / avg; cnt[p.style]++; if (i === top) win[p.style]++; } else { rndSum += w[i] / avg; rndCnt++; if (i === top) rndWin++; } });
}
console.log(`${G}판, ${((Date.now() - t0) / G).toFixed(0)}ms/판`);
for (const k of STYLE_KEYS) console.log(`${STYLES[k].name.padEnd(5)} 평균 대비 x${(sum[k] / cnt[k]).toFixed(2)}  1등 ${win[k]}/${cnt[k]}판 (${(win[k] / cnt[k] * 100).toFixed(0)}%)`);
console.log(`무작위    평균 대비 x${(rndSum / rndCnt).toFixed(2)}  1등 ${rndWin}/${rndCnt}`);
