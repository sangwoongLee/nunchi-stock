const { STOCKS, newGame, resolve, worth, aiOrders, randomOrder, rng } = require('../engine.js');
function play(nP, seed, fixed) {
  const st = newGame(Array.from({ length: nP }, (_, i) => ({ name: 'P' + i, ai: true })), 8, 1000, seed);
  const R = rng(seed * 7 + 1);
  while (st.round <= 8) {
    const o = st.players.map((p, i) => { if (fixed !== undefined && i === 0) { if (fixed < 0) return randomOrder(st, i, R.next); const x = Array(20).fill(0); x[fixed] = 999; return x; } return aiOrders(st, i, R.next, 5 + i * 2); });
    resolve(st, o);
    if (st.players.some(p => !(p.cash >= 0)) || st.prices.some(x => !(x >= 5))) throw Error('bad');
  }
  return st;
}
for (const nP of [6, 8]) {
  const stat = STOCKS.map(() => 0); let ws = [], t = Date.now(); const G = 40;
  for (let g = 0; g < G; g++) { const st = play(nP, 100 + g); st.log.forEach(l => l.pct.forEach((p, j) => stat[j] += p / 8 / G)); ws.push(...st.players.map((_, i) => worth(st, i))); }
  console.log(`n=${nP} avg worth ${Math.round(ws.reduce((a, b) => a + b) / ws.length)} ms/game ${Math.round((Date.now() - t) / G)}`);
  console.log(STOCKS.map((s, j) => s.name.slice(0, 3) + ' ' + stat[j].toFixed(1)).join(' | '));
  const M = 15, out = [];
  for (let j = -1; j < 20; j++) { let a = 0, b = 0, w = 0; for (let g = 0; g < M; g++) { const st = play(nP, 900 + g, j); const v = st.players.map((_, i) => worth(st, i)); a += v[0]; b += (v.reduce((x, y) => x + y) - v[0]) / (nP - 1); if (v[0] === Math.max(...v)) w++; } out.push(`${j < 0 ? 'random' : STOCKS[j].name.slice(0, 4)} ${Math.round(a / M)}/${Math.round(b / M)} win${Math.round(w / M * 100)}%`); }
  console.log(out.join(' | '));
}
