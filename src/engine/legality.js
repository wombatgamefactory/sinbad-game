// legality.js - legal actions, block reasons, the play mode (lead / follow / trump / discard), the
// trick-winner rule and where the ship sails.
//
// ONE implementation of "which cards may this seat play": playableCards(). It reads only the
// actor's own hand and the led cargo, so getValidActions (full state) and legalActionsFromView (a
// bot's view, view.js) both call it and cannot disagree. applyAction refuses through
// getActionBlockReason, which asks the same function.
//
// One action (the acting seat is always state.toAct; actions carry no seat):
//   { type: 'play', card }    a card to the trick (R4.1, R4.3). The engine works out what the card IS;
//                             the winner, the sail and the next trumps are consequences, never actions.

import { SUIT_NAMES } from './rules.js';
import { cardSuit, cardValue, cardName, listCardNames, cardSerpents } from './cards.js';

/**
 * R4.3 every card of `hand` that may be played now: the led cargo if the hand holds any, else anything.
 * @param {string[]} hand
 * @param {string|null} ledSuit  the led cargo, or null in a lead position (anything may be led, trumps too)
 */
export function playableCards(hand, ledSuit) {
  if (ledSuit === null || ledSuit === undefined) return [...hand]; // R4.1
  const follow = hand.filter((c) => cardSuit(c) === ledSuit);
  return follow.length ? follow : [...hand];
}

/** No interchangeable cards in Sinbad: the legal cards are the playable cards. */
export function legalCards(hand, ledSuit) {
  return playableCards(hand, ledSuit);
}

/** The trump cargo now: the cargo of the island Sinbad's ship is at (R4.2). Works on a state, a view or a board. */
export const trumpsOf = (st) => st.ring[st.ship];

/** R4.9 the cube the trick being played is for: the top one on Sinbad's island ('silver' | 'gold'), or null. */
export const prizeOf = (st) => { const stack = st.cubes[st.ship]; return stack.length ? stack[stack.length - 1] : null; };

/** What a cube scores (0 for no cube). */
export const cubeValue = (cube, params) => (cube ? params.cubePoints[cube] : 0);

/**
 * R4.16 what a legal card IS: 'lead' | 'follow' | 'trump' | 'discard'. A trump that is led is a 'lead'
 * and a trump played when trumps are led is a 'follow'; 'trump' is a trump played on another cargo.
 */
export function playMode(card, ledSuit, trumps) {
  if (ledSuit === null || ledSuit === undefined) return 'lead';
  const s = cardSuit(card);
  if (s === ledSuit) return 'follow';
  return s === trumps ? 'trump' : 'discard';
}

/**
 * R4.7 the winner of a (possibly partial) trick: the highest trump, else the highest card of the led
 * cargo. Every card is different, so there is never a tie. Null when no plays yet.
 * @param {{seat:number, card:string, mode:string}[]} plays in play order (the first is the lead)
 * @param {string} trumps  the trump cargo while this trick is played
 * @returns {{ index:number, seat:number, card:string, mode:string, value:number } | null}
 */
export function trickWinner(plays, trumps) {
  if (!plays.length) return null;
  const led = cardSuit(plays[0].card);
  let best = 0;
  let bestKey = -1;
  plays.forEach((p, i) => {
    const s = cardSuit(p.card);
    if (s !== trumps && s !== led) return; // a discard never wins
    const key = cardValue(p.card) + (s === trumps ? 1000 : 0);
    if (key > bestKey) { best = i; bestKey = key; }
  });
  const w = plays[best];
  return { index: best, seat: w.seat, card: w.card, mode: w.mode, value: cardValue(w.card) };
}

/** Serpents on the cards played to a trick so far. */
export function trickSerpents(plays, params) {
  return plays.reduce((a, p) => a + cardSerpents(p.card, params), 0);
}

/** R4.10 the island the ship reaches from `ship` after a trick holding `serpents` serpents: one island clockwise each. */
export function sailTarget(ship, serpents, params) {
  return (ship + serpents * params.islandsPerSerpent) % params.islands;
}

/** The legal actions of the seat to act in a state-like object (state or view) holding `hand`. */
function actionsFor(st, hand) {
  if (st.phase !== 'play') return [];
  return legalCards(hand, st.trick ? st.trick.ledSuit : null).map((card) => ({ type: 'play', card }));
}

/** Every legal action for state.toAct; empty when nobody may act. Complete and sound. */
export function getValidActions(state) {
  if (state.toAct === null || state.phase !== 'play') return [];
  return actionsFor(state, state.hands[state.toAct]);
}

/** Internal: shared with view.js. */
export { actionsFor as legalActionsFor };

/**
 * Why `seat` may not play `card` now, as a sentence addressed to that player, or null if it is
 * legal. For UI tooltips.
 */
export function getPlayBlockReason(state, seat, card) {
  if (state.phase === 'over') return 'The game is over.';
  if (seat !== state.toAct) return 'It is not your turn.';
  if (state.phase !== 'play') return 'Wait for the next voyage.';
  const hand = state.hands[seat];
  if (!hand.includes(card)) return `You do not hold ${typeof card === 'string' && card.includes('-') ? cardName(card) : JSON.stringify(card)}.`;
  const led = state.trick ? state.trick.ledSuit : null;
  const ok = playableCards(hand, led);
  if (ok.includes(card)) return null;
  return `Follow ${SUIT_NAMES[led]}: ${SUIT_NAMES[led]} was led, and you hold ${listCardNames(ok)}.`;
}

/** Why an action object is refused, or null. */
export function getActionBlockReason(state, action) {
  if (!action || action.type !== 'play' || typeof action.card !== 'string') {
    return `Unknown action ${JSON.stringify(action)}; the only action is { type: 'play', card }.`;
  }
  if (state.phase === 'over' || state.toAct === null) return 'The game is over.';
  return getPlayBlockReason(state, state.toAct, action.card);
}
