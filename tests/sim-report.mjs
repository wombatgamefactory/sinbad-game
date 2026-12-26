// sim-report.mjs - summarises one or more sim.mjs JSON files (several = side-by-side columns).
//
//   node tests/sim-report.mjs tests/tmp/a.json [tests/tmp/b.json ...]
//
// Prints, per file: the measures of the game (how often trumps decide, how far the ship sails ...) with 95%
// intervals taken over games, ties and the tiebreak, the mean voyage score by place after the dealer, how much
// of a voyage's score the dealt hand explains, and the win rate of every bot in the file.
//
// Definitions:
//   "tie for 1st"  = two or more players on the top total BEFORE any tiebreak.
//   "still shared" = still tied after the tiebreak (level on the final voyage's score too).
//   leader offset  = (seat - dealer - 1) mod n: 0 is the player on the dealer's left, who leads the first trick.
// Everything is recomputed from the records, so any file in the sim.mjs format works.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const sum = (xs) => xs.reduce((s, x) => s + x, 0);
export const mean = (xs) => (xs.length ? sum(xs) / xs.length : NaN);
export const sd = (xs) => { const m = mean(xs); return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / Math.max(1, xs.length - 1)); };

/** 95% Wilson interval of k successes in n. */
export function wilson(k, n, z = 1.96) {
  if (n <= 0) return [0, 0];
  const p = k / n; const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** Winners of one game under the tiebreak (most points in the final voyage), from the records alone. */
export function winnersOf(g) {
  const top = Math.max(...g.tot);
  const tied = g.tot.map((t, s) => (t === top ? s : -1)).filter((s) => s >= 0);
  const last = g.h[g.h.length - 1].s;
  const most = Math.max(...tied.map((s) => last[s]));
  return { tied, winners: tied.filter((s) => last[s] === most) };
}

/** Measures as [label, numerator(voyage, n), denominator(voyage, n), scale, decimals]. */
export const MEASURES = [
  ['clean tricks %', (h) => h.ca, (h) => h.tp, 100, 1],
  ['tricks trumps decided %', (h) => h.dc, (h) => h.tp, 100, 1],
  ['tricks won by trumping in %', (h) => sum(h.tl), (h) => h.tp, 100, 1],
  ['trumps played in / player / voyage', (h) => sum(h.tr), (h, n) => n, 1, 2],
  ['discards / player / voyage', (h) => sum(h.ds), (h, n) => n, 1, 2],
  ['sails / voyage', (h) => h.sl, () => 1, 1, 2],
  ['islands sailed / voyage', (h) => h.il, () => 1, 1, 2],
  ['trump changes / voyage', (h) => h.ch, () => 1, 1, 2],
  ['sails that kept the trump cargo %', (h) => h.sc, (h) => h.sl, 100, 1],
  ['different trump cargoes / voyage', (h) => h.tv, () => 1, 1, 2],
  ['silver cubes won / voyage', (h) => sum(h.sv), () => 1, 1, 2],
  ['gold cubes won / voyage', (h) => sum(h.gd), () => 1, 1, 2],
  ['tricks with no cube %', (h) => h.bt, (h) => h.tp, 100, 1],
  ['voyage score, mean', (h) => sum(h.s), (h, n) => n, 1, 2],
];

/** Value and 95% half-width of a ratio measure, with games as the independent unit. */
export function measure(games, [, num, den, scale]) {
  const a = games.map((g) => sum(g.h.map((h) => num(h, g.n))));
  const b = games.map((g) => sum(g.h.map((h) => den(h, g.n))));
  const r = sum(a) / sum(b);
  const se = sd(a.map((x, i) => x - r * b[i])) / (mean(b) * Math.sqrt(games.length));
  return { v: r * scale, half: 1.96 * se * scale };
}

/** Correlation of two lists. */
export function corr(xs, ys) {
  const mx = mean(xs); const my = mean(ys);
  const c = sum(xs.map((x, i) => (x - mx) * (ys[i] - my)));
  return c / Math.sqrt(sum(xs.map((x) => (x - mx) ** 2)) * sum(ys.map((y) => (y - my) ** 2)));
}

export function summarise(data) {
  const { games } = data;
  const n = games[0].n;
  const w = games.map(winnersOf);
  const bots = {};
  games.forEach((g, i) => g.lv.forEach((id, s) => {
    const b = bots[id] || (bots[id] = { seats: 0, credit: 0, total: 0 });
    b.seats++; b.total += g.tot[s];
    if (w[i].winners.includes(s)) b.credit += 1 / w[i].winners.length;
  }));
  const offset = Array.from({ length: n }, (_, o) => mean(games.flatMap((g) => g.h.map((h) => h.s[(h.dl + 1 + o) % n]))));
  const flat = games.flatMap((g) => g.h.flatMap((h) => h.s.map((x, s) => [h.hs[s], x])));
  const dealt = ['sum of ranks', 'cards of 8+', 'serpents dealt', 'longest cargo'].map((label, k) => [label, corr(flat.map((r) => r[0][k]), flat.map((r) => r[1]))]);
  return {
    n, games: games.length, bots, offset, dealt,
    scoreSd: sd(flat.map((r) => r[1])),
    tie: w.filter((x) => x.tied.length > 1).length, shared: w.filter((x) => x.winners.length > 1).length,
    measures: MEASURES.map((m) => measure(games, m)),
  };
}

function table(head, rows) {
  const all = [head, ...rows].map((r) => r.map(String));
  const width = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => (i ? c.padStart(width[i]) : c.padEnd(width[i]))).join('  ').trimEnd()).join('\n');
}

export function report(files) {
  const data = files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const s = data.map(summarise);
  const label = (d) => `${d.meta.players}p ${[...new Set(d.meta.seats)].join('/')}${Object.keys(d.meta.variants).length ? ` ${Object.entries(d.meta.variants).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''}`;
  const rate = (k, g) => { const [lo, hi] = wilson(k, g); return `${((100 * k) / g).toFixed(1)} [${(100 * lo).toFixed(1)}, ${(100 * hi).toFixed(1)}]`; };
  const rows = [
    ['games', ...s.map((x) => x.games)],
    ...MEASURES.map((m, i) => [m[0], ...s.map((x) => `${x.measures[i].v.toFixed(m[4])} ±${x.measures[i].half.toFixed(m[4])}`)]),
    ['voyage score, sd', ...s.map((x) => x.scoreSd.toFixed(2))],
    ['tie for 1st %', ...s.map((x) => rate(x.tie, x.games))],
    ['still shared %', ...s.map((x) => rate(x.shared, x.games))],
    ...s[0].dealt.map(([l], i) => [`score v ${l}, correlation`, ...s.map((x) => x.dealt[i][1].toFixed(2))]),
  ];
  const out = [table(['', ...data.map(label)], rows)];
  s.forEach((x, i) => {
    out.push('', `${label(data[i])}: voyage score by leader offset (0 leads the first trick): ${x.offset.map((v) => v.toFixed(2)).join(' / ')}`);
    out.push(table(['Win % by bot', 'seats', 'win %', 'fair share', 'mean total'], Object.entries(x.bots).map(([id, b]) => [id, b.seats, ((100 * b.credit) / b.seats).toFixed(1), (100 / x.n).toFixed(1), (b.total / b.seats).toFixed(2)])));
  });
  return out.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('usage: node tests/sim-report.mjs file.json [more.json ...]'); process.exit(2); }
  console.log(report(files));
}
