// conformance.mjs - replays voyages recorded from the Python design simulator (tests/fixtures/
// python-conformance.json) through the JS engine and requires identical results: the seat to play and
// the size of the legal set at every card, every trick's winner (so every next leader), the ship's
// island after every trick (so every trump cargo), the cube every trick was for, and the voyage score of
// every seat. Most voyages use the standard rules; some have the gold on top, some no cubes at all.
// Every voyage is replayed twice: learner style (every card an explicit action) and with forced cards
// played by the engine. JS seat (d + 1 + s) mod n is Python seat s.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import { readFileSync } from 'node:fs';
import { startGame, applyAction, getValidActions, fullDeck, cardSuit, SUITS } from '../src/engine/index.js';
import { suite, same } from './lib.mjs';

const { check, done } = suite('conformance');
const FX = JSON.parse(readFileSync(new URL('./fixtures/python-conformance.json', import.meta.url), 'utf8'));
const DECK = fullDeck();
const card = (c) => DECK[FX.alphabet.indexOf(c)];

const bad = [];
const cover = { silver: 0, gold: 0, goldFirst: 0, noCubes: 0, goldOnReturn: 0, bare: 0, trumpWins: 0, discards: 0, trumpLeads: 0, multiSail: 0, wrap: 0, sameCargoSail: 0, autoPlays: 0, setAside14: 0, setAside1: 0, negative: 0 };

function replay(fx, id, manual) {
  const { n, d } = fx;
  const js = (s) => (d + 1 + s) % n;
  const say = (what) => bad.push(`voyage ${id}${manual ? '' : ' (auto)'}: ${what}`);
  const hands = [];
  fx.h.forEach((h, s) => { hands[js(s)] = [...h].map(card); });
  const ring = [...fx.g].map((x) => SUITS[Number(x)]);
  const { state } = startGame({ seed: `fx${id}`, players: n, firstDealer: d, deals: [{ hands, ring }], rules: { CUBES: fx.x }, manualSeats: manual ? hands.map((_, s) => s) : [] });
  if (state.toAct !== js(0) || state.ship !== 0) return say('start');
  const events = [];
  for (let i = 0; i < fx.p.length; i++) {
    const played = events.filter((e) => e.type === 'card-played' && e.handNo === 0);
    if (played.length > i) { // the engine already played it (one legal card)
      if (played[i].card !== card(fx.p[i]) || !played[i].auto || fx.l[i] !== '1') return say(`play ${i} auto ${played[i].card}`);
      cover.autoPlays++;
      continue;
    }
    const legal = getValidActions(state).map((a) => a.card);
    if (legal.length !== parseInt(fx.l[i], 16)) return say(`play ${i}: ${legal.length} legal v ${fx.l[i]}`);
    events.push(...applyAction(state, { type: 'play', card: card(fx.p[i]) }));
  }
  const rec = state.handLog[0];
  if (!rec) return say('the voyage did not end');
  if (!same(rec.tricks.map((t) => t.winner), [...fx.w].map((w) => js(Number(w))))) return say('winners');
  let at = 0;
  const ships = rec.tricks.map((t) => { if (t.trumps !== ring[at]) say(`trick ${t.n} trumps`); if (t.sail) at = t.sail.to; return at; });
  if (!same(ships, [...fx.q].map(Number))) return say(`ship ${ships} v ${fx.q}`);
  if (!same(rec.tricks.map((t) => (t.cube ? state.params.cubePoints[t.cube] : 0)), [...fx.c].map(Number))) return say(`cubes v ${fx.c}`);
  if (!same(rec.scores, hands.map((_, s) => fx.r[(s - d - 1 + 2 * n) % n]))) return say('scores');
  if (manual) {
    if (fx.x === 'gold') cover.goldFirst++;
    if (fx.x === 'none') cover.noCubes++;
    if (fx.x === 'silver') rec.tricks.forEach((t, i) => {
      if (t.cube) cover[t.cube]++; else cover.bare++;
      if (t.cube === 'gold' && i && rec.tricks[i - 1].sail) cover.goldOnReturn++;
    });
    for (const t of rec.tricks) {
      if (t.winningMode === 'trump') cover.trumpWins++;
      if (t.ledSuit === t.trumps) cover.trumpLeads++;
      cover.discards += t.plays.filter((p) => p.mode === 'discard').length;
      if (t.sail && t.sail.islands > 1) cover.multiSail++;
      if (t.sail && t.sail.to < t.sail.from) cover.wrap++;
      if (t.sail && ring[t.sail.to] === ring[t.sail.from]) cover.sameCargoSail++;
      if (t.plays.some((p) => p.mode === 'discard' && cardSuit(p.card) === t.trumps)) say('a trump marked as a discard');
    }
    if (rec.setAside === 14) cover.setAside14++;
    if (rec.setAside === 1) cover.setAside1++;
    if (rec.scores.some((x) => x < 0)) cover.negative++;
  }
  return null;
}

FX.voyages.forEach((fx, i) => { replay(fx, i, true); replay(fx, i, false); });
check('fixtures: at least 100 voyages at every player count', [2, 3, 4, 5].every((n) => FX.voyages.filter((v) => v.n === n).length >= 100));
check(`replay: ${FX.voyages.length * 2} replays agree with the Python on legal sets, winners, cubes, the ship, trumps and scores`, bad.length === 0, `${bad.length}: ${bad.slice(0, 6).join(' | ')}`);
for (const [k, v] of Object.entries(cover)) check(`coverage: ${k} reached (${v})`, v > 0);
done();
