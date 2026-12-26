// preview.js - "what would this do?", by clone-and-apply.
//
// The UI never re-derives a rule. To hint at a card it copies the state, applies the action with
// the engine, and reads what happened: the card-played event says what the card IS (lead / follow /
// trump / discard); if the trick completed (the engine plays forced moves on its own) the trick-won
// event says who won and the sailed event where Sinbad went; if the trick is still open, the engine's
// trickWinner() names who leads it right now and sailTarget() where he would sail if nobody added a
// serpent. The real state is never touched.

import { applyAction, getActionBlockReason, trickWinner, trickSerpents, sailTarget, cubeValue, prizeOf, cloneState } from '../engine/index.js';

/**
 * @param {object} state  the live state; the seat to act is state.toAct (phase 'play')
 * @param {string} card
 * @returns {null | object}  null if the card may not be played now. Otherwise
 *   { kind: 'lead'|'follow', mode: 'lead'|'follow'|'trump'|'discard', seat, card, ledSuit, trumps,
 *     wins, final (the trick is decided), remaining (plays still to come when not final),
 *     winnerSeat, winnerCard, serpents (in the trick, this card included), sailTo, sailToCargo,
 *     cube (what the trick is for: 'silver' | 'gold' | null), nextCube (what the next one would be for),
 *     points (what the trick scores its winner as it stands), cubesOn }
 */
export function previewCard(state, card) {
  const seat = state.toAct;
  if (seat === null || state.phase !== 'play') return null;
  const action = { type: 'play', card };
  if (getActionBlockReason(state, action) !== null) return null;
  const sim = cloneState(state);
  const events = applyAction(sim, action);
  const played = events.find((e) => e.type === 'card-played');
  const trickN = state.trick ? state.trick.n : state.trickNo + 1;
  const won = events.find((e) => e.type === 'trick-won' && e.handNo === state.handNo && e.trickNo === trickN);
  const serpents = won ? won.serpents : trickSerpents(sim.trick.plays, state.params);
  const sailTo = sailTarget(state.ship, serpents, state.params);
  const cube = prizeOf(state);
  const left = state.cubes[sailTo].length - (sailTo === state.ship && cube ? 1 : 0); // the winner has taken one here
  const base = {
    kind: !won && played.setsSuit ? 'lead' : 'follow',
    seat, card, mode: played.mode, ledSuit: played.ledSuit, trumps: played.trumps, final: !!won, remaining: 0,
    serpents, sailTo, sailToCargo: state.ring[sailTo],
    cube, nextCube: left ? state.cubes[sailTo][left - 1] : null, cubesOn: state.params.cubeStack.length > 0,
    points: state.params.trickPoints + cubeValue(cube, state.params) + serpents * state.params.serpentPoints,
  };
  if (won) return { ...base, wins: won.winner === seat, winnerSeat: won.winner, winnerCard: won.card };
  const win = trickWinner(sim.trick.plays, sim.trick.trumps);
  return { ...base, remaining: sim.trick.seats.length - sim.trick.plays.length, wins: win.seat === seat, winnerSeat: win.seat, winnerCard: win.card };
}
