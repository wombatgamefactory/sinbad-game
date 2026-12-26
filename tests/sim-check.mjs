// sim-check.mjs - the simulator is deterministic and its records are consistent (a few seconds).
// Same seed twice gives identical JSON (also across worker threads); every game plays n hands and the
// records agree with the engine's own totals and winners; bad arguments are refused; --const is
// restored after a run; a few sanity reference numbers; the report and the cross-check run.
// Also checks the measures recorded per voyage against each other and against the numbers of the Python design
// simulator (wide ranges), the serpent probe, and that the report runs.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, runSim, runSimThreaded } from './sim.mjs';
import { report, winnersOf, summarise, MEASURES, corr } from './sim-report.mjs';
import { CONSTANTS } from '../src/engine/index.js';
import { suite } from './lib.mjs';

const { check, done } = suite('sim-check');
const run = (argv) => runSim(parseArgs(argv));
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

// ---- determinism, termination, consistency ----
for (const argv of [
  ['--players=2', '--seats=easy', '--games=60', '--seed=7'],
  ['--players=3', '--seats=medium,high,easy', '--games=60', '--seed=7', '--jitter=10'],
  ['--players=4', '--seats=medium,high,low,easy', '--games=60', '--seed=9', '--variant.TWINS=apart'],
  ['--players=5', '--seats=medium', '--games=40', '--seed=3', '--variant.VOYAGES=four', '--variant.SCORING=serpents'],
  ['--players=3', '--seats=hard:2,medium,easy', '--games=6', '--seed=4'],
]) {
  const a = JSON.stringify(run(argv));
  const b = JSON.stringify(run(argv));
  const tag = argv.slice(0, 3).join(' ');
  check(`same seed, same JSON (${tag})`, a === b);
  const games = JSON.parse(a);
  const n = parseArgs(argv).players;
  const voyages = parseArgs(argv).variants.VOYAGES === 'four' ? 4 : { 2: 4, 3: 3, 4: 4, 5: 5 }[n];
  check(`${tag}: one voyage per player (4 at 2p; VOYAGES=four 4)`, games.every((g) => g.h.length === voyages));
  check(`${tag}: hand scores add up to the totals`, games.every((g) => g.tot.every((t, s) => g.h.reduce((x, h) => x + h.s[s], 0) === t)));
  check(`${tag}: tricks won add up to the tricks played`, games.every((g) => g.h.every((h) => h.tw.reduce((x, y) => x + y, 0) === h.tp)));
  check(`${tag}: the winners are the top total, then the best last-hand score, and the report agrees`, games.every((g) => {
    const w = winnersOf(g);
    return JSON.stringify(w.winners) === JSON.stringify(g.win) && JSON.stringify(w.tied) === JSON.stringify(g.tied) && g.tb === (g.win.length < g.tied.length);
  }));
}
check('different seeds differ', JSON.stringify(run(['--games=30', '--seed=1', '--seats=easy'])) !== JSON.stringify(run(['--games=30', '--seed=2', '--seats=easy'])));
{
  const a = parseArgs(['--players=4', '--seats=medium,easy,easy,easy', '--games=24', '--seed=5']);
  const serial = JSON.stringify(runSim(a));
  const threaded = JSON.stringify((await runSimThreaded({ ...a, threads: 3 })).games);
  check('worker threads give the same games as one thread', serial === threaded);
  const rot = runSim(a);
  check('seat rotation moves the bot list', rot[0].lv[0] === 'medium' && rot[1].lv[3] === 'medium' && rot[1].lv[0] === 'easy');
  const fixed = runSim({ ...a, rotate: false });
  check('--rotate=0 keeps the seats as listed', fixed.every((g) => g.lv[0] === 'medium' && g.lv[1] === 'easy'));
}
{
  const before = JSON.stringify(CONSTANTS);
  const a = parseArgs(['--players=4', '--seats=medium', '--games=10', '--seed=1', '--const.TRICK_POINTS=3']);
  const g = run(['--players=4', '--seats=medium', '--games=10', '--seed=1', '--const.TRICK_POINTS=3']);
  check('--const changes the rules for the run (3 points a trick)', a.consts.TRICK_POINTS === 3 && g.every((x) => x.h.every((h) => h.s.every((sc, s) => sc === h.tw[s] * 3 + h.sv[s] + 2 * h.gd[s] - h.sp[s]))));
  check('--const is restored after the run', JSON.stringify(CONSTANTS) === before);
}

// ---- the Sinbad measures recorded per voyage agree with each other ----
{
  const games = run(['--players=4', '--seats=medium,easy,easy,medium', '--games=150', '--seed=3']).concat(run(['--players=2', '--seats=medium', '--games=40', '--seed=3']));
  const sm = (xs) => xs.reduce((a, b) => a + b, 0);
  const hs = games.flatMap((g) => g.h.map((h) => ({ h, n: g.n })));
  check('tricks won by a trump = tricks trumps decided; never more than the trumps played', hs.every(({ h }) => sm(h.tl) === h.dc && sm(h.tl) <= sm(h.tr)));
  check('a sail for every trick with a serpent, one island a serpent', hs.every(({ h }) => h.sl === h.tp - h.ca && h.il === sm(h.sp)));
  check('sails either change the trump cargo or keep it', hs.every(({ h }) => h.ch + h.sc === h.sl && h.tv >= 1 && h.tv <= 4 && h.tv <= h.ch + 1));
  check('a cube for every trick that had one; at most 8 of each a voyage, never more golds than silvers', hs.every(({ h }) => sm(h.sv) + sm(h.gd) + h.bt === h.tp && sm(h.sv) <= 8 && sm(h.gd) <= sm(h.sv)));
  check('serpents dealt: at most 12, exactly 12 with 4 players (whole deck dealt)', hs.every(({ h, n }) => sm(h.hs.map((r) => r[2])) <= 12 && (n !== 4 || sm(h.hs.map((r) => r[2])) === 12)));
}

// ---- the numbers of the Python design simulator (its own heuristic), as wide ranges: without cubes, then with ----
{
  const want = { 2: [11.4, 4.3, 14.2], 3: [15.6, 6.1, 14.4], 4: [20.1, 5.6, 14.3], 5: [24.4, 5.0, 14.5] }; // trumps decided %, trump changes, sails that kept trumps %
  const at = (label) => MEASURES.findIndex((m) => m[0] === label);
  for (const n of [2, 3, 4, 5]) {
    const s = summarise({ games: run([`--players=${n}`, '--seats=medium', '--games=700', '--seed=11', '--variant.CUBES=none']) });
    const got = [s.measures[at('tricks trumps decided %')].v, s.measures[at('trump changes / voyage')].v, s.measures[at('sails that kept the trump cargo %')].v];
    check(`Python reference ${n}p: trumps decide near ${want[n][0]}% of tricks, near ${want[n][1]} trump changes a voyage, near ${want[n][2]}% of sails keep trumps`, Math.abs(got[0] - want[n][0]) < 1.5 && Math.abs(got[1] - want[n][1]) < 0.25 && Math.abs(got[2] - want[n][2]) < 2, got.map((x) => x.toFixed(2)).join(' / '));
  }
  const cubes = { 2: [5.2, 2.94, 37.4, 8.14, 11.5], 3: [5.97, 3.52, 27.0, 4.77, 19.0], 4: [5.63, 2.74, 16.2, 2.28, 28.5], 5: [5.24, 2.04, 9.0, 1.06, 38.1] }; // silvers, golds, no-cube %, score, trumps decided %
  const tol = [0.2, 0.2, 1.6, 0.25, 1.6];
  for (const n of [2, 3, 4, 5]) {
    const s = summarise({ games: run([`--players=${n}`, '--seats=medium', '--games=700', '--seed=12']) });
    const got = ['silver cubes won / voyage', 'gold cubes won / voyage', 'tricks with no cube %', 'voyage score, mean', 'tricks trumps decided %'].map((l) => s.measures[at(l)].v);
    check(`Python reference ${n}p with cubes: silvers, golds, tricks with no cube, mean score and tricks decided by trumps`, got.every((x, i) => Math.abs(x - cubes[n][i]) < tol[i]), `${got.map((x) => x.toFixed(2)).join(' / ')} v ${cubes[n].join(' / ')}`);
  }
  check('corr: exact on a line', Math.abs(corr([1, 2, 3], [2, 4, 6]) - 1) < 1e-12 && Math.abs(corr([1, 2, 3], [3, 2, 1]) + 1) < 1e-12);
}

// ---- the serpent-value probe, and the simulator-only bots ----
{
  const hands = run(['--players=4', '--seats=medium', '--games=60', '--seed=2', '--const.SERPENTS_BY_NUMBER={"10":2}', '--variant.CUBES=none']).flatMap((g) => g.h);
  check('--const.SERPENTS_BY_NUMBER={"10":2}: 8 serpents in the deck, so a 4-player voyage totals 10 tricks - 8 serpents = +2', hands.every((h) => h.s.reduce((a, b) => a + b, 0) === 2));
  check('the archetypes are accepted as seats', run(['--players=3', '--seats=always-duck,naive,serpent-hoarder', '--games=5', '--seed=1']).length === 5);
}

// ---- refusals ----
{
  let threw = 0;
  const bad = [['--variant.NOPE=1'], ['--variant.TWINS=9'], ['--seats=genius'], ['--players=6'], ['--players=1'], ['--players=4', '--seats=easy,easy'], ['--const.NOPE=1'], ['--bogus=1']];
  for (const b of bad) {
    try { parseArgs(b); } catch { threw++; }
  }
  check('bad variants, bots, counts, constants and options are refused', threw === bad.length, `${threw}/${bad.length}`);
}

// ---- sanity numbers (R5.5): with 4 players every voyage is 10 tricks; scores per voyage average -0.5 plus the cubes ----
{
  const games = run(['--players=4', '--seats=medium', '--games=200', '--seed=1']);
  const hands = games.flatMap((g) => g.h);
  check('4p medium: 10 tricks a voyage, -0.5 points a voyage per seat on average (10 tricks - 12 serpents over 4), plus the cubes', mean(hands.map((h) => h.tp)) === 10 && Math.abs(mean(hands.flatMap((h) => h.s.map((x, s) => x - h.sv[s] - 2 * h.gd[s]))) + 0.5) < 1e-9);
}

// ---- the report ----
{
  const dir = mkdtempSync(join(tmpdir(), 'sim-check-'));
  try {
    const f = join(dir, 'a.json');
    const a = parseArgs(['--players=3', '--seats=medium,high,easy', '--games=40', '--seed=1']);
    writeFileSync(f, JSON.stringify({ meta: { players: 3, seats: a.seats, rotate: true, jitter: 0, variants: {}, consts: {}, rules: a.rules }, games: runSim(a) }));
    const text = report([f]);
    check('report prints the measures, the ties and the bot table', /tricks trumps decided %/.test(text) && /tie for 1st/.test(text) && /still shared/.test(text) && /Win % by bot/.test(text) && !/NaN|undefined/.test(text));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

done();
