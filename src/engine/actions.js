// actions.js - applyAction (returns events).
//
// applyAction(state, action) mutates `state` and RETURNS the events it produced; nothing is
// logged into the state. It throws, before changing anything, if getActionBlockReason refuses.
//
// One choice per turn (the cross-game one-choice rule, R4.16): the action is the card. Everything after
// it is mechanical and happens inside the same call: what the card is (lead / follow / trump / discard),
// the trick's winner, taking the top cube of the island and the cards (serpent cards face up), the sail and the new trump cargo, the
// next lead, the end of the voyage, the next voyage's ring and deal, the result.
//
// After the action, every decision that has exactly ONE legal option is applied at once and its
// events carry `auto: true` (R4.16, R15.2): the only card of the led cargo, the last card of a voyage.
//
// Events, in order (R8.1 - R8.3; kebab-case):
//   game-started, voyage-started, ring-laid,
//   card-played x n, trick-won, cube-taken (only if Sinbad's island still had one),
//   serpent-taken and sailed (both only if the trick held a serpent),
//   ... voyage-ended, then the next voyage-started ... or game-over.
//
// A completed trick (state.tricks, and handLog[h].tricks) is:
//   { n, leader, seats, trumps, ledSuit, plays: [{ seat, card, mode }], winner, winningCard, winningMode,
//     island, cube: 'silver' | 'gold' | null, serpents, serpentCards, sail: { from, to, islands } | null }
//   `trumps` is the trump cargo while the trick was played (the ship sails after it).

import { cardSuit, cardSerpents } from './cards.js';
import { getActionBlockReason, getValidActions, trickWinner, playMode, trumpsOf, prizeOf, cubeValue, sailTarget } from './legality.js';
import { dealHand } from './state.js';
import { reckonHand, gameResult } from './scoring.js';

/**
 * Applies one action by state.toAct, then any forced (single-option) decisions.
 * @param {object} state
 * @param {object} action
 * @param {{silent?: boolean}} [opts]  silent: skip building events (search / simulator speed)
 * @returns {object[]} events (empty array when silent)
 */
export function applyAction(state, action, opts = {}) {
  const reason = getActionBlockReason(state, action);
  if (reason !== null) throw new Error(reason);
  const events = opts.silent ? null : [];
  playCard(state, action.card, events, false);
  runForced(state, events);
  return events || [];
}

/**
 * Applies single-option decisions until a real choice or the end. A card play by one of
 * state.manualSeats is left for that seat to make, even when it is the only legal card.
 */
function runForced(state, events) {
  const manual = state.manualSeats || [];
  while (state.toAct !== null) {
    if (state.phase === 'play' && manual.includes(state.toAct)) return;
    const acts = getValidActions(state);
    if (acts.length !== 1) return;
    playCard(state, acts[0].card, events, true);
  }
}

// ---------- a trick (R4) ----------

function playCard(state, card, events, auto) {
  const seat = state.toAct;
  const n = state.n;
  const m = state.measures;
  const vs = state.voyageStats;
  if (state.trick === null) {
    state.trick = { n: state.trickNo + 1, leader: seat, seats: Array.from({ length: n }, (_, k) => (seat + k) % n), trumps: trumpsOf(state), ledSuit: null, plays: [] };
  }
  const t = state.trick;
  const mode = playMode(card, t.ledSuit, t.trumps);
  if (mode === 'trump') {
    m.trumpsPlayed++;
    m.trumpsBySeat[seat]++;
    vs.trumpsPlayed[seat]++;
  } else if (mode === 'discard') {
    m.discards++;
    vs.discards[seat]++;
  }
  state.hands[seat] = state.hands[seat].filter((c) => c !== card);
  const lead = t.ledSuit === null;
  if (lead) t.ledSuit = cardSuit(card);
  t.plays.push({ seat, card, mode });
  if (events) {
    events.push({
      type: 'card-played', handNo: state.handNo, trickNo: t.n, seat, card, mode, asLeader: lead, setsSuit: lead,
      ledSuit: t.ledSuit, trumps: t.trumps, serpents: cardSerpents(card, state.params), auto,
    });
  }
  const i = t.seats.indexOf(seat);
  if (i < t.seats.length - 1) {
    state.toAct = t.seats[i + 1];
    return;
  }
  resolveTrick(state, events);
}

function resolveTrick(state, events) {
  const t = state.trick;
  const m = state.measures;
  const vs = state.voyageStats;
  const params = state.params;
  // R8.1 step 2: the winner (R4.7).
  const win = trickWinner(t.plays, t.trumps);
  const w = win.seat;
  const serpentCards = t.plays.map((p) => p.card).filter((c) => cardSerpents(c, params) > 0);
  const serpents = serpentCards.reduce((a, c) => a + cardSerpents(c, params), 0);
  const island = state.ship;
  const cube = prizeOf(state); // R4.9 the prize is the top cube of the island the trick was played at
  if (events) {
    events.push({
      type: 'trick-won', handNo: state.handNo, trickNo: t.n, winner: w, card: win.card, mode: win.mode, ledSuit: t.ledSuit, trumps: t.trumps,
      cards: t.plays.map((p) => p.card), serpents, cube, cubePoints: cubeValue(cube, params),
    });
  }
  // R8.1 step 3: the winner takes that cube, before the ship moves.
  if (cube) {
    state.cubes[island] = state.cubes[island].slice(0, -1);
    state.cubesTaken[w] = [...state.cubesTaken[w], cube];
    m[cube][w]++;
    if (events) events.push({ type: 'cube-taken', handNo: state.handNo, trickNo: t.n, seat: w, cube, points: cubeValue(cube, params), island, next: prizeOf(state) });
  } else if (params.cubeStack.length) m.bareTricks++;
  // ... and takes the cards; serpent cards face up in front of the winner (R4.9), the rest face down.
  for (const p of t.plays) {
    if (cardSerpents(p.card, params) > 0) state.serpentRows[w].push(p.card);
    else state.wonPiles[w].push(p.card);
  }
  state.tricksWon[w]++;
  state.serpentsTaken[w] += serpents;
  m.tricks++;
  m.tricksWon[w]++;
  m.serpentsTaken[w] += serpents;
  if (serpents === 0) m.cleanTricks++;
  if (w === t.leader) m.leaderWins++;
  if (win.mode === 'trump') { m.trumpWins++; vs.trumpWins[w]++; }
  if (serpents > 0 && events) {
    events.push({ type: 'serpent-taken', handNo: state.handNo, trickNo: t.n, seat: w, cards: serpentCards, serpents, totalSerpents: state.serpentsTaken[w] });
  }
  // R8.1 step 4: the ship sails clockwise, one island for every serpent in the trick (R4.10); the island it
  // reaches is trumps from the next trick on.
  let sail = null;
  if (serpents > 0) {
    const from = state.ship;
    const to = sailTarget(from, serpents, params);
    state.ship = to;
    sail = { from, to, islands: serpents * params.islandsPerSerpent };
    m.sails++; vs.sails++;
    m.islandsSailed += sail.islands; vs.islandsSailed += sail.islands;
    if (state.ring[from] !== state.ring[to]) { m.trumpChanges++; vs.trumpChanges++; }
    if (events) events.push({ type: 'sailed', handNo: state.handNo, trickNo: t.n, ...sail, fromCargo: state.ring[from], toCargo: state.ring[to] });
  }
  const record = {
    n: t.n, leader: t.leader, seats: [...t.seats], trumps: t.trumps, ledSuit: t.ledSuit,
    plays: t.plays.map((p) => ({ ...p })),
    winner: w, winningCard: win.card, winningMode: win.mode,
    island, cube, serpents, serpentCards, sail,
  };
  state.tricks.push(record);
  state.trick = null;
  state.trickNo++;
  afterTrick(state, events);
}

/** 'hands-empty' when the voyage is over (R5.1: every hand empties on the same trick), else null. */
export function handEndReason(state) {
  return state.hands.every((h) => h.length === 0) ? 'hands-empty' : null;
}

function afterTrick(state, events) {
  const reason = handEndReason(state);
  if (reason) { endHand(state, reason, events); return; }
  const last = state.tricks[state.tricks.length - 1];
  state.leader = last.winner; // R4.11 the winner leads the next trick
  state.toAct = last.winner;
}

// ---------- the end of a voyage (R5, R8.2) and of the game (R6) ----------

function endHand(state, reason, events) {
  const n = state.n;
  const m = state.measures;
  const vs = state.voyageStats;
  state.phase = 'voyageEnd';
  state.toAct = null;
  const rk = reckonHand(state);
  const rec = {
    handNo: state.handNo,
    voyage: state.handNo + 1,
    dealer: state.dealer,
    firstLeader: (state.dealer + 1) % n,
    handSize: state.handSize,
    setAside: state.setAside.length, // R5.6: the count only, never the cards (R9.7)
    ring: [...state.ring],
    islandFaces: [...state.islandFaces],
    startIsland: 0,
    endIsland: state.ship,
    endReason: reason,
    tricksWon: [...state.tricksWon],
    serpentsTaken: [...state.serpentsTaken],
    silverTaken: rk.lines.map((l) => l.silver),
    goldTaken: rk.lines.map((l) => l.gold),
    cubeScores: rk.lines.map((l) => l.cubeScore),
    trickPoints: rk.trickPoints,
    serpentPoints: rk.serpentPoints,
    scores: rk.scores,
    trumpsPlayed: [...vs.trumpsPlayed],
    trumpWins: [...vs.trumpWins],
    discards: [...vs.discards],
    sails: vs.sails,
    islandsSailed: vs.islandsSailed,
    trumpChanges: vs.trumpChanges,
    tricksPlayed: state.tricks.length,
    tricks: state.tricks,
  };
  for (let s = 0; s < n; s++) state.totals[s] += rk.scores[s];
  m.hands++;
  state.handLog.push(rec);
  state.tricks = [];
  if (events) {
    events.push({
      type: 'voyage-ended', handNo: state.handNo, voyage: state.handNo + 1, handsPerGame: state.params.handsPerGame, endReason: reason,
      tricksWon: [...rec.tricksWon], serpentsTaken: [...rec.serpentsTaken], trickPoints: rk.trickPoints, serpentPoints: rk.serpentPoints,
      scores: [...rk.scores], totals: [...state.totals],
      lines: rk.lines.map((l, s) => ({ ...l, total: state.totals[s] })),
    });
  }

  state.handNo++;
  if (state.handNo >= state.params.handsPerGame) {
    state.phase = 'over';
    state.toAct = null;
    state.result = gameResult(state);
    if (events) events.push({ type: 'game-over', ...JSON.parse(JSON.stringify(state.result)) });
    return;
  }
  dealHand(state, events); // R2.5 everything gathered, a fresh ring and a fresh deal
}
