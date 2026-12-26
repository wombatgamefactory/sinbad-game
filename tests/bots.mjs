// bots.mjs - the bots: registry, determinism, no view mutation, legality of every move at every player
// count and under every variant value, Medium against the Python heuristic's recorded decisions,
// Medium's habits on hand-built positions, the archetypes, Hard (steering the ship, timing, budget, timeout
// fallback, sampling) and strength checks (Easy < Medium < Hard).
//
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.
//   node tests/bots.mjs                    the default run (a few minutes: the legality sweep, the decision
//                                          match, the hand-built checks, a short strength run)
//   node tests/bots.mjs --full             adds Hard at its real budget to the sweeps and 3x the games
//   node tests/bots.mjs --strength         ONLY the long strength run: Medium v Easy, Hard v Medium and
//                                          Hard v Easy at 2-5 players, with win counts and z-scores
//                                          [--games=N per cell, default 400] [--workers=N, at most 8]
//                                          [--strong=hard:32 --opp=medium --n=4  one cell only, for tuning]
//                                          Run it through simrun:
//                                          python D:/data/pc-health/scripts/simrun.py node tests/bots.mjs --strength
//   node tests/bots.mjs --timing           ONLY Hard's decision times at 2-5 players (p50 / p95 / max)

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createGame, applyAction, viewFor, legalActionsFromView, getActionBlockReason, makeRng, deriveSeed, VARIANTS, rngPick,
  SUITS, cardSuit, fullDeck, resolveVariants, deriveParams, shownVoids, determinise,
} from '../src/engine/index.js';
import { getBot, botLevels, registerBot, getFallbackBot } from '../src/bots/index.js';
import { searchAction, samplingView, samplesFor, HARD_SAMPLES, HARD_MIN_SAMPLES, HARD_MAX_ROLLOUTS, HARD_TIME_BUDGET_MS } from '../src/bots/hard.js';
import { mediumChoose } from '../src/bots/medium.js';
import { suite, position, same } from './lib.mjs';

const ARGS = process.argv.slice(2);
const flag = (name) => ARGS.includes(`--${name}`);
const numArg = (name, dflt) => { const a = ARGS.find((x) => x.startsWith(`--${name}=`)); return a ? Number(a.split('=')[1]) : dflt; };
const FULL = flag('full');

/** Level ids: any registered bot, `hard:N` (Hard with N worlds per decision) and `hard-fast` (2 worlds). */
function botOf(level) {
  if (level === 'hard-fast') return { id: level, chooseAction: (view, rng) => searchAction(view, rng, { samples: 2 }).action };
  if (/^hard:\d+$/.test(level)) return { id: level, chooseAction: (view, rng) => searchAction(view, rng, { samples: Number(level.slice(5)) }).action };
  return getBot(level);
}
const sameAction = (a, b) => a.type === b.type && a.card === b.card;

/** Plays one game; `levels[seat]` names each seat's bot. Bots get the view and their own rng only. */
function playGame({ levels, seed, rules = {}, checkView = true }) {
  const players = levels.length;
  const state = createGame({ seed, players, rules });
  const rngs = Array.from({ length: players }, (_, s) => makeRng(deriveSeed(seed, 'bot', s)));
  let refusals = 0; let illegal = 0; let mutated = 0; let actions = 0;
  while (state.toAct !== null && actions < 3000) {
    const seat = state.toAct;
    const view = viewFor(state, seat);
    const before = checkView ? JSON.stringify(view) : null;
    const act = botOf(levels[seat]).chooseAction(view, rngs[seat]);
    if (checkView && JSON.stringify(view) !== before) mutated++;
    if (!legalActionsFromView(view).some((a) => sameAction(a, act))) illegal++;
    if (getActionBlockReason(state, act) !== null) { refusals++; break; }
    applyAction(state, act, { silent: true });
    actions++;
  }
  return { state, refusals, illegal, mutated, actions, over: state.phase === 'over' && state.result !== null };
}

// ---------- strength: one strong seat against the rest, win credit and margin, z-scores ----------
function strengthChunk({ strong, opp, n, from, to, tag, rules = {} }) {
  let credit = 0; let wins = 0; let shared = 0; let marginSum = 0; let marginSq = 0; let ownSum = 0; let oppSum = 0;
  for (let i = from; i < to; i++) {
    const strongSeat = i % n;
    const r = playGame({ levels: Array.from({ length: n }, (_, s) => (s === strongSeat ? strong : opp)), seed: deriveSeed(tag, n, i), rules, checkView: false });
    const res = r.state.result;
    if (res.winners.includes(strongSeat)) { credit += 1 / res.winners.length; if (res.winners.length === 1) wins++; else shared++; }
    const margin = res.totals[strongSeat] - Math.max(...res.totals.filter((_, s) => s !== strongSeat));
    marginSum += margin; marginSq += margin * margin;
    ownSum += res.totals[strongSeat];
    oppSum += (res.totals.reduce((a, b) => a + b, 0) - res.totals[strongSeat]) / (n - 1);
  }
  return { credit, wins, shared, marginSum, marginSq, ownSum, oppSum, games: to - from };
}

/** Combine chunk results into the numbers the report shows. Base rate is 1/n (a shared win counts 1/winners). */
function summarise(parts, n) {
  const t = parts.reduce((a, p) => ({ credit: a.credit + p.credit, wins: a.wins + p.wins, shared: a.shared + p.shared, marginSum: a.marginSum + p.marginSum, marginSq: a.marginSq + p.marginSq, ownSum: a.ownSum + p.ownSum, oppSum: a.oppSum + p.oppSum, games: a.games + p.games }), { credit: 0, wins: 0, shared: 0, marginSum: 0, marginSq: 0, ownSum: 0, oppSum: 0, games: 0 });
  const g = t.games;
  const p0 = 1 / n;
  const z = (t.credit - g * p0) / Math.sqrt(g * p0 * (1 - p0));
  const mean = t.marginSum / g;
  const sd = Math.sqrt(Math.max(0, t.marginSq / g - mean * mean));
  return { games: g, wins: t.wins, shared: t.shared, credit: t.credit, win: t.credit / g, z, own: t.ownSum / g, opp: t.oppSum / g, margin: mean, marginSe: sd / Math.sqrt(g), marginZ: sd ? mean / (sd / Math.sqrt(g)) : 0 };
}

if (!isMainThread) {
  // A worker of the --strength run: play one chunk, report, and wait to be terminated by the main thread
  // (the rest of this file is the main thread's).
  parentPort.postMessage(strengthChunk(workerData));
  await new Promise(() => {});
}

/** Runs the chunks on up to `workers` worker threads; resolves to the summary. */
async function strengthParallel({ strong, opp, n, games, tag, rules = {}, workers }) {
  const per = Math.ceil(games / workers);
  const jobs = [];
  for (let from = 0; from < games; from += per) jobs.push({ strong, opp, n, from, to: Math.min(games, from + per), tag, rules });
  const parts = await Promise.all(jobs.map((job) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: job, argv: [] });
    w.once('message', (m) => { w.terminate(); resolve(m); });
    w.once('error', reject);
  })));
  return summarise(parts, n);
}

const fmt = (r) => `${r.wins}+${r.shared}sh/${r.games} = ${(r.win * 100).toFixed(1)}%, z ${r.z.toFixed(1)}, mean total ${r.own.toFixed(2)} v ${r.opp.toFixed(2)} each, margin over best rival ${r.margin >= 0 ? '+' : ''}${r.margin.toFixed(2)} (z ${r.marginZ.toFixed(1)})`;

// ---------- Hard timing ----------
function hardTiming(n, games, level = 'hard') {
  const times = [];
  for (let g = 0; g < games; g++) {
    const state = createGame({ seed: deriveSeed('timing', n, g), players: n });
    const rngs = Array.from({ length: n }, (_, s) => makeRng(deriveSeed('timing', n, g, s)));
    while (state.toAct !== null) {
      const seat = state.toAct;
      const view = viewFor(state, seat);
      const t0 = process.hrtime.bigint();
      const act = botOf(level).chooseAction(view, rngs[seat]);
      times.push(Number(process.hrtime.bigint() - t0) / 1e6);
      applyAction(state, act, { silent: true });
    }
  }
  times.sort((a, b) => a - b);
  const q = (p) => times[Math.min(times.length - 1, Math.floor(p * times.length))];
  return { n, decisions: times.length, p50: q(0.5), p95: q(0.95), max: times[times.length - 1], mean: times.reduce((a, b) => a + b, 0) / times.length };
}

if (flag('timing')) {
  for (const n of [2, 3, 4, 5]) {
    const t = hardTiming(n, numArg('games', 6));
    console.log(`Hard at ${n} players: ${t.decisions} decisions, p50 ${t.p50.toFixed(1)} ms, p95 ${t.p95.toFixed(1)} ms, max ${t.max.toFixed(1)} ms, mean ${t.mean.toFixed(1)} ms`);
  }
  process.exit(0);
}

if (flag('strength')) {
  const games = numArg('games', 400);
  const workers = Math.min(8, numArg('workers', 8));
  const strArg = (name) => { const a = ARGS.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=')[1] : null; };
  const cells = strArg('strong') ? [[strArg('strong'), strArg('opp') || 'medium']] : [['medium', 'easy'], ['hard', 'medium'], ['hard', 'easy']];
  const counts = ARGS.some((a) => a.startsWith('--n=')) ? [numArg('n', 4)] : [2, 3, 4, 5];
  console.log(`Strength: one strong seat against the rest, ${games} games per cell, seat rotated; base rate 1/n; z = win credit against 1/n (a shared win counts 1/winners)`);
  for (const [strong, opp] of cells) {
    for (const n of counts) {
      const t0 = Date.now();
      const r = await strengthParallel({ strong, opp, n, games, tag: `str-${strong}-${opp}`, workers });
      console.log(`  ${strong} v ${opp} x${n - 1} at ${n}p: ${fmt(r)}  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
    }
  }
  process.exit(0);
}

const { check, done } = suite('bots');
const info = (s) => console.log(`  info: ${s}`);

// ---------- 1. registry ----------
{
  const levels = botLevels();
  const ids = levels.map((l) => l.id);
  check('registry: easy, medium and hard are offered', ['easy', 'medium', 'hard'].every((id) => levels.some((l) => l.id === id && l.offered)));
  const sim = ['always-duck', 'serpent-hoarder', 'naive'];
  check('registry: the archetypes are registered and not offered', sim.every((id) => levels.some((l) => l.id === id && !l.offered)));
  check('registry: nothing else is hidden but the plain references high and low', levels.filter((l) => !l.offered).length === sim.length + 2 && levels.some((l) => l.id === 'high') && levels.some((l) => l.id === 'low') && levels.filter((l) => l.offered).length === 3, ids.join(','));
  check('registry: an unknown level is refused with the known list', (() => { try { getBot('genius'); return false; } catch (e) { return /Known:/.test(e.message); } })());
  check('registry: a bot needs an id and a chooseAction', (() => { try { registerBot({ id: 'x' }); return false; } catch { return true; } })());
  check('registry: Hard falls back to Medium, everything else to itself', getFallbackBot('hard').id === 'medium' && getFallbackBot('medium').id === 'medium' && getFallbackBot('easy').id === 'easy');
}

// ---------- 2. determinism and no mutation ----------
{
  const g = createGame({ seed: 77, players: 4 });
  const seat = g.toAct;
  const view = viewFor(g, seat);
  let ok = true;
  for (const id of ['easy', 'medium', 'hard-fast', 'always-duck', 'serpent-hoarder', 'naive']) {
    const a = botOf(id).chooseAction(view, { s: 5 });
    const b = botOf(id).chooseAction(view, { s: 5 });
    if (!sameAction(a, b)) ok = false;
  }
  check('determinism: the same view and the same rng give the same action, for every bot', ok);
  const r1 = { s: 9 }; const r2 = { s: 9 };
  getBot('easy').chooseAction(view, r1);
  check('determinism: a bot advances only the rng it is given', r1.s !== r2.s);
  const rng = makeRng('pick');
  const picked = rngPick(rng, legalActionsFromView(view));
  check('determinism: rngPick returns an element', legalActionsFromView(view).some((a) => sameAction(a, picked)));
  // The same on a mid-voyage position, and a whole game replays from its seed.
  const a1 = playGame({ levels: ['medium', 'hard-fast', 'naive', 'easy'], seed: 'replay' });
  const a2 = playGame({ levels: ['medium', 'hard-fast', 'naive', 'easy'], seed: 'replay' });
  check('determinism: a whole mixed game replays identically from its seed', same(a1.state.totals, a2.state.totals) && same(a1.state.measures, a2.state.measures));
}

// ---------- 3. legality at every player count and variant ----------
{
  const CHEAP = ['easy', 'medium', 'always-duck', 'serpent-hoarder', 'naive', 'high', 'low'];
  const nonDefault = VARIANTS.flatMap((v) => v.values.filter((x) => x !== v.default).map((x) => ({ [v.name]: x })));
  const allOn = Object.assign({}, ...nonDefault);
  const rulesSets = [{}, ...nonDefault, allOn, { TWINS: 'apart', SCORING: 'serpents' }];
  const per = (rules) => (Object.keys(rules).length === 0 ? (FULL ? 1500 : 500) : (FULL ? 120 : 40));
  const stats = { games: 0, refusals: 0, illegal: 0, mutated: 0, unfinished: 0, seatsByLevel: {} };
  const tally = (r, levels) => {
    stats.games++; stats.refusals += r.refusals; stats.illegal += r.illegal; stats.mutated += r.mutated;
    if (!r.over) stats.unfinished++;
    for (const l of levels) stats.seatsByLevel[l] = (stats.seatsByLevel[l] || 0) + 1;
  };
  for (const n of [2, 3, 4, 5]) {
    for (const rules of rulesSets) {
      const games = per(rules);
      const rng = makeRng(deriveSeed('legal-assign', n, JSON.stringify(rules)));
      for (let i = 0; i < games; i++) {
        const levels = Array.from({ length: n }, () => rngPick(rng, CHEAP));
        tally(playGame({ levels, seed: deriveSeed('leg', n, JSON.stringify(rules), i), rules, checkView: i % 8 === 0 }), levels);
      }
      // Hard (two worlds a decision: legality does not depend on the budget) sits in a seat of mixed tables.
      const hardGames = Object.keys(rules).length === 0 ? (FULL ? 150 : 30) : (FULL ? 25 : 8);
      for (let i = 0; i < hardGames; i++) {
        const levels = Array.from({ length: n }, (_, s) => (s === i % n ? 'hard-fast' : rngPick(rng, CHEAP)));
        tally(playGame({ levels, seed: deriveSeed('leg-hard', n, JSON.stringify(rules), i), rules, checkView: i % 4 === 0 }), levels);
      }
    }
  }
  check(`legality: ${stats.games} mixed bot games (all 4 player counts, std and ${rulesSets.length - 1} variant sets) finish`, stats.unfinished === 0, `${stats.unfinished}`);
  check('legality: no bot ever proposes an action the view does not list, or one the engine refuses', stats.illegal === 0 && stats.refusals === 0, `${stats.illegal} illegal, ${stats.refusals} refused`);
  check('legality: no bot mutates its view', stats.mutated === 0, `${stats.mutated}`);
  const allLevels = [...CHEAP, 'hard-fast'];
  check('legality: every level sat in many seats', allLevels.every((l) => (stats.seatsByLevel[l] || 0) > (l === 'hard-fast' ? 150 : 400)), JSON.stringify(stats.seatsByLevel));
  info(`legality sweep: ${stats.games} games; seats by level ${JSON.stringify(stats.seatsByLevel)}`);
  // 500 games per player count for each cheap level on its own (zero refusals), standard rules.
  let own = 0; let bad = 0;
  for (const level of CHEAP) {
    for (const n of [2, 3, 4, 5]) {
      for (let i = 0; i < (FULL ? 500 : 120); i++) {
        const r = playGame({ levels: Array(n).fill(level), seed: deriveSeed('own', level, n, i), checkView: false });
        own++; if (!r.over || r.illegal || r.refusals) bad++;
      }
    }
  }
  check(`legality: ${own} all-one-level games (each cheap level at 2-5 players) have no illegal or refused move`, bad === 0, `${bad}`);
}

// ---------- 4. Medium against the Python heuristic's recorded decisions ----------
{
  const fx = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/python-bot-decisions.json', import.meta.url)), 'utf8'));
  const DECK = fullDeck();
  const cardOf = (c) => DECK[fx.alphabet.indexOf(c)];
  const t = { n: 0, det: 0, outside: 0, uncovered: 0, ties: 0 };
  const prizes = [0, 0, 0];
  const branch = { lead: 0, follow: 0, void: 0 };
  const sample = [];
  fx.play.forEach((r, idx) => {
    t.n++;
    const params = deriveParams(resolveVariants({ CUBES: r.x }), r.n);
    const plays = [...r.t].map((c) => ({ card: cardOf(c) }));
    const trick = plays.length ? { plays, ledSuit: cardSuit(plays[0].card), trumps: SUITS[r.u] } : null;
    const legal = [...r.c].map((c) => ({ type: 'play', card: cardOf(c) }));
    branch[!trick ? 'lead' : cardSuit(legal[0].card) === trick.ledSuit && legal.every((a) => cardSuit(a.card) === trick.ledSuit) ? 'follow' : 'void']++;
    const ok = new Set([...r.k].map(cardOf));
    if (ok.size > 1) t.ties++;
    const ctx = { n: r.n, trick, params, prize: r.z, trumps: SUITS[r.u] };
    prizes[r.z]++;
    const det = mediumChoose(ctx, legal, null).card;
    if (!ok.has(det)) { t.det++; if (sample.length < 4) sample.push(`#${idx} ${det} not in ${[...ok]}`); }
    const rng = makeRng(`match-${idx}`);
    const seen = new Set();
    for (let d = 0; d < 60; d++) seen.add(mediumChoose(ctx, legal, rng).card);
    if ([...seen].some((c) => !ok.has(c))) t.outside++;
    if (seen.size < ok.size) t.uncovered++;
  });
  check(`decision-match: on all ${t.n} recorded positions Medium (no rng) plays a card the Python can play`, t.det === 0 && t.n > 1500, `${t.det}: ${sample.join(' | ')}`);
  check('decision-match: with an rng it never plays any other card, and reaches every one the Python can', t.outside === 0 && t.uncovered === 0, JSON.stringify(t));
  check('decision-match: leads, follows and void hands are all well covered', Object.values(branch).every((x) => x >= 150), JSON.stringify(branch));
  check('decision-match: positions with no cube, a silver and a gold to win are all well covered', prizes.every((x) => x >= 300), prizes.join());
  info(`decision-match: ${t.n} positions (${JSON.stringify(branch)}), ${t.ties} with a tie`);
}

// ---------- 5. Medium's habits on hand-built positions (Silk is trumps unless said) ----------
// The plain habits are shown with no cube to win (CUBES=none); the cube habits follow.
const med = (g, seat, rng = null) => getBot('medium').chooseAction(viewFor(g, seat), rng).card;
/** 4 players: seat 0 leads `lead`, seat 1 holds `hand` and is to act. */
const facing = (lead, hand, opts = {}) => {
  const filler = ['amber-6', 'amber-7', 'pearls-8', 'pearls-7'].filter((c) => !hand.includes(c));
  const g = position({ hands: [[lead, filler[0], filler[1]], hand, ['spice-2', 'pearls-3', 'amber-3'], ['spice-6', 'pearls-6', 'amber-4']], leader: 0, ...opts, rules: { CUBES: 'none', ...(opts.rules || {}) } });
  if (opts.top) g.cubes[g.ship] = opts.top === 'gold' ? ['gold'] : opts.top === 'silver' ? ['gold', 'silver'] : [];
  g.manualSeats = [0, 1, 2, 3];
  applyAction(g, { type: 'play', card: lead });
  return g;
};
{
  const lead = (h) => position({ hands: [h, ['spice-2', 'pearls-2', 'amber-2'], ['spice-4', 'pearls-3', 'amber-3'], ['spice-6', 'pearls-6', 'amber-4']], leader: 0 });
  check('medium: leads a 1 when it holds one', med(lead(['spice-1', 'spice-5', 'pearls-4']), 0) === 'spice-1');
  check('medium: with no 1, leads the lowest card of its longest cargo', med(lead(['spice-3', 'spice-5', 'pearls-4']), 0) === 'spice-3');
  check('medium: takes a clean trick with the lowest winner', med(facing('spice-3', ['spice-4', 'spice-8', 'amber-2']), 1) === 'spice-4');
  check('medium: a trick with a serpent in it, it ducks if it can', med(facing('spice-10', ['spice-4', 'spice-3', 'amber-2']), 1) === 'spice-4');
  check('medium: ducking, it sheds its own serpent first', med(facing('spice-10', ['spice-1', 'spice-3', 'amber-2']), 1) === 'spice-1');
  check('medium: void in the led cargo, a 10 goes on somebody else\'s trick', med(facing('spice-5', ['amber-10', 'amber-2', 'pearls-2']), 1) === 'amber-10');
  check('medium: void, clean trick, nothing to shed: it trumps in, as low as it can', med(facing('spice-5', ['silk-3', 'silk-7', 'amber-2']), 1) === 'silk-3');
  check('medium: void, the trick holds two serpents: it does not trump', med(facing('spice-10', ['silk-3', 'silk-7', 'amber-2']), 1) === 'amber-2');
  check('medium: the same hand with Amber as trumps (the ship at island 3) keeps the Silk for a discard', med(facing('spice-10', ['silk-3', 'silk-7', 'amber-2'], { ship: 2 }), 1) === 'silk-7');
  check('variant scoring=serpents: a trick is worth nothing, so it ducks where the standard bot wins', med(facing('spice-5', ['spice-8', 'spice-2', 'amber-3'], { rules: { SCORING: 'serpents' } }), 1) === 'spice-2' && med(facing('spice-5', ['spice-8', 'spice-2', 'amber-3']), 1) === 'spice-8');
  const cubes = { CUBES: 'silver' };
  check('medium: for a gold it trumps in over two serpents; with no cube left it does not', med(facing('spice-10', ['silk-3', 'silk-7', 'amber-2'], { rules: cubes, top: 'gold' }), 1) === 'silk-3' && med(facing('spice-10', ['silk-3', 'silk-7', 'amber-2'], { rules: cubes, top: 'none' }), 1) === 'amber-2');
  const goldLead = position({ hands: [['silk-8', 'silk-7', 'silk-10', 'spice-1'], ['spice-2', 'pearls-2', 'amber-2', 'amber-5'], ['spice-4', 'pearls-3', 'amber-3', 'amber-6'], ['spice-6', 'pearls-6', 'amber-4', 'amber-7']], leader: 0 });
  check('medium: leads a 1 for a silver, but its best trump from 7 to 9 for a gold', med(goldLead, 0) === 'spice-1' && (() => { goldLead.cubes[0] = ['gold']; return med(goldLead, 0) === 'silk-8'; })());
}

// ---------- 6. the archetypes ----------
{
  const pick = (id, g, seat) => getBot(id).chooseAction(viewFor(g, seat), { s: 1 }).card;
  const start = position({ hands: [['spice-3', 'spice-9', 'pearls-4'], ['spice-4', 'spice-8', 'amber-2'], ['spice-2', 'pearls-3', 'amber-3'], ['spice-5', 'pearls-6', 'amber-4']], leader: 0 });
  check('naive: leads its highest card', pick('naive', start, 0) === 'spice-9');
  check('naive: wins with the lowest card that beats the trick, trumps included', pick('naive', facing('spice-3', ['spice-4', 'spice-8', 'amber-2']), 1) === 'spice-4' && pick('naive', facing('spice-10', ['silk-7', 'silk-3', 'amber-2']), 1) === 'silk-3');
  check('naive: cannot win, plays its lowest legal card', pick('naive', facing('spice-9', ['spice-4', 'spice-6', 'amber-2']), 1) === 'spice-4');
  check('always-duck: ducks a clean trick that Medium would take', pick('always-duck', facing('spice-3', ['spice-1', 'spice-4', 'amber-2']), 1) === 'spice-1');
  check('always-duck: forced to win, wins as cheaply as it can', pick('always-duck', facing('spice-3', ['spice-5', 'spice-9', 'amber-2']), 1) === 'spice-5');
  const gh = position({ hands: [['spice-1', 'spice-5', 'pearls-4'], ['spice-2', 'pearls-2', 'amber-2'], ['spice-3', 'pearls-3', 'amber-3'], ['spice-4', 'pearls-5', 'amber-4']], leader: 0 });
  check('serpent-hoarder: keeps its 1 where Medium leads it', pick('serpent-hoarder', gh, 0) === 'spice-5' && med(gh, 0) === 'spice-1');
  check('serpent-hoarder: with serpent cards only, it plays one', ['spice-1', 'spice-10'].includes(pick('serpent-hoarder', facing('spice-9', ['spice-1', 'spice-10', 'amber-2']), 1)));
}

// ---------- 7. imports: the bots see views, never the game ----------
{
  const dir = fileURLToPath(new URL('../src/bots/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  const bad = [];
  for (const f of files) {
    const text = readFileSync(dir + f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    if (/\b(createGame|startGame|viewFor)\s*\(/.test(text)) bad.push(`${f} builds or views a game`);
    if (/from '\.\.\/ui\//.test(text)) bad.push(`${f} imports the UI`);
  }
  check('bots: no bot file creates a game or calls viewFor (they receive a view)', bad.length === 0, bad.join('; '));
}

// ---------- 8. Hard ----------
{
  check('hard: sample counts shrink as candidates grow, within the bounds', samplesFor(1) === HARD_SAMPLES && samplesFor(10) >= HARD_MIN_SAMPLES && samplesFor(10) <= HARD_SAMPLES && samplesFor(10000) === HARD_MIN_SAMPLES);
  check('hard: the rollout budget a decision may use is bounded by HARD_MAX_ROLLOUTS (or the minimum samples)', [2, 3, 8, 10, 13].every((k) => samplesFor(k) * k <= Math.max(HARD_MAX_ROLLOUTS, HARD_MIN_SAMPLES * k)));
  const g = createGame({ seed: 31, players: 3 });
  const v = viewFor(g, g.toAct);
  const a = searchAction(v, { s: 3 }, { samples: 8 });
  const b = searchAction(v, { s: 3 }, { samples: 8 });
  check('hard: a search is reproducible from its rng, and scores one entry per legal action', sameAction(a.action, b.action) && a.scores.length === legalActionsFromView(v).length && same(a.scores, b.scores));
  const single = position({ players: 3, hands: [['spice-5'], ['spice-3'], ['spice-2']], leader: 0 });
  check('hard: a single legal action is returned at once', searchAction(viewFor(single, 0), { s: 1 }).scores.length === 1);

  // The caller's clock: expired from the start -> Medium's choice; expired after 4 worlds -> a search of 4.
  const mid = position({ hands: [['spice-1', 'spice-5', 'pearls-4', 'amber-5'], ['spice-2', 'pearls-2', 'amber-2', 'silk-4'], ['spice-3', 'pearls-3', 'amber-3', 'silk-5'], ['spice-4', 'pearls-5', 'amber-4', 'silk-6']], leader: 0 });
  const mv = viewFor(mid, 0);
  const instant = searchAction(mv, { s: 1 }, { expired: () => true });
  check('hard timeout: out of time before any world, it returns Medium\'s choice', sameAction(instant.action, getBot('medium').chooseAction(mv, null)) && instant.worlds === 0);
  let calls = 0;
  const after4 = searchAction(mv, { s: 1 }, { expired: () => calls++ >= 4 });
  check('hard timeout: out of time after 4 worlds, it uses the 4 it has', after4.worlds === 4);
  let c2 = 0;
  const after2 = searchAction(mv, { s: 1 }, { expired: () => c2++ >= 2 });
  check('hard timeout: out of time with fewer than 3 worlds done, Medium\'s choice', after2.worlds === 2 && sameAction(after2.action, getBot('medium').chooseAction(mv, null)));
  check('hard timeout: the bot object takes the caller\'s clock as ctx.expired', sameAction(getBot('hard').chooseAction(mv, { s: 1 }, { expired: () => true }), getBot('medium').chooseAction(mv, null)));
  check('hard timeout: the budget constant is a sane number of milliseconds', HARD_TIME_BUDGET_MS >= 500 && HARD_TIME_BUDGET_MS <= 5000);

  // Hard steers: with every card known, the last-but-one trick decides trumps for the last. Seat 1 is void in
  // Spice; both its discards lose the trick, but only the Amber 1 sails the ship to Spice's neighbour, where its
  // last card, a Pearls 2, is a trump and wins.
  {
    const st = position({ players: 2, hands: [['spice-9', 'silk-9'], ['amber-1', 'pearls-2']], ring: ['spice', 'pearls', 'amber', 'silk', 'spice', 'pearls', 'amber', 'silk'], leader: 0 });
    st.manualSeats = [0, 1];
    applyAction(st, { type: 'play', card: 'spice-9' });
    const known = viewFor(st, 1);
    const r = searchAction(known, { s: 1 }, { samples: 40, prior: 0 });
    const at = (c) => r.scores[legalActionsFromView(known).findIndex((a) => a.card === c)];
    check('hard: it plans for the next trumps (the Amber 1 sails the ship to Pearls, making its Pearls 2 a trump)', r.action.card === 'amber-1' && at('amber-1') > at('pearls-2') + 0.5, JSON.stringify(r.scores));
  }
  // No world Hard samples may rule out a card a seat really holds.
  let wrong = 0; let looked = 0; let worldsBad = 0;
  for (let i = 0; i < (FULL ? 60 : 24); i++) {
    const n = 3 + (i % 3);
    const state = createGame({ seed: deriveSeed('voids', i), players: n });
    const rngs = Array.from({ length: n }, (_, s) => makeRng(deriveSeed('voids-bot', i, s)));
    let decisions = 0;
    while (state.toAct !== null) {
      const seat = state.toAct;
      const view = viewFor(state, seat);
      if (decisions++ % 5 === 0) {
        const voids = shownVoids(samplingView(view));
        const w = determinise(samplingView(view), makeRng(`w${i}${decisions}`));
        for (let o = 0; o < n; o++) {
          if (o === seat) continue;
          looked++;
          if (voids[o].some((c) => state.hands[o].some((x) => x.startsWith(`${c}-`)))) wrong++;
          if (w.hands[o].length !== state.hands[o].length || voids[o].some((c) => w.hands[o].some((x) => x.startsWith(`${c}-`)))) worldsBad++;
        }
      }
      applyAction(state, getBot('easy').chooseAction(view, rngs[seat]), { silent: true });
    }
  }
  check('hard sampling: shown voids never rule out a card a seat really holds, and every sampled world honours them', wrong === 0 && worldsBad === 0 && looked > 500, `${wrong} wrong voids, ${worldsBad} bad worlds in ${looked} seat checks`);

  // Time per decision at 5 players with the real budget.
  const t5 = hardTiming(5, FULL ? 8 : 3);
  check('hard: a decision at 5 players has p95 under 250 ms in Node', t5.p95 < 250, `p50 ${t5.p50.toFixed(1)}, p95 ${t5.p95.toFixed(1)}, max ${t5.max.toFixed(1)} ms`);
  info(`Hard at 5 players (real budget, ${t5.decisions} decisions): p50 ${t5.p50.toFixed(1)} ms, p95 ${t5.p95.toFixed(1)} ms, max ${t5.max.toFixed(1)} ms, mean ${t5.mean.toFixed(1)} ms`);
}

// ---------- 9. strength (a short run; the long one is --strength) ----------
{
  const games = FULL ? 400 : 240;
  const rows = [];
  for (const n of [2, 3, 4, 5]) {
    const m = summarise([strengthChunk({ strong: 'medium', opp: 'easy', n, from: 0, to: games, tag: 'm-v-e' })], n);
    rows.push(`medium v easy at ${n}p: ${fmt(m)}`);
    check(`strength: one Medium against ${n - 1} Easy wins clearly more than 1/${n} at ${n} players (${games} games)`, m.z > 3, fmt(m));
    check(`strength: and its mean total is above an Easy seat's at ${n} players`, m.own > m.opp, `${m.own.toFixed(2)} v ${m.opp.toFixed(2)}`);
  }
  // Hard (12 worlds a decision, a quarter of the real budget, to keep the default run short) against Medium and Easy.
  const hGames = FULL ? 160 : 60;
  for (const n of [2, 3, 4, 5]) {
    const hm = summarise([strengthChunk({ strong: 'hard:12', opp: 'medium', n, from: 0, to: hGames, tag: 'h-v-m' })], n);
    rows.push(`hard:12 v medium at ${n}p: ${fmt(hm)}`);
    check(`strength: one Hard (12 worlds) against ${n - 1} Medium wins clearly more than 1/${n} at ${n} players (${hGames} games)`, hm.z > 3, fmt(hm));
  }
  const h = summarise([strengthChunk({ strong: 'hard:12', opp: 'easy', n: 4, from: 0, to: hGames, tag: 'h-v-e' })], 4);
  check(`strength: one Hard (12 worlds) against three Easy wins well over a quarter of games (${hGames} games)`, h.z > 3, fmt(h));
  for (const r of rows) info(r);
  info('the long run, with the real Hard budget and 400 games a cell: node tests/bots.mjs --strength (through simrun)');
}

done();
