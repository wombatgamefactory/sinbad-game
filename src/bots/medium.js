// medium.js - Medium bot: the Python heuristic of the design simulator, ported decision for decision. Level id 'medium'.
//
// What the Python does, and so what this does:
//
//   LEAD     a 1 if it holds one (random among them), else the LOWEST card of its LONGEST cargo.
//   OTHERWISE  every legal card gets a value, and the best one is played (a tie is broken at random):
//            - a card that would be winning the trick as it stands is worth what the trick would score
//              (+1, -1 for each serpent in it, the card's own included) times the chance that it holds up
//              (0.4 + 0.6 x cards down / players, so 1 for the last card), minus 0.02 x its number;
//            - a card that would not be winning is worth 0.35 for each serpent it carries (they go to
//              somebody else) plus 0.02 x its number (get rid of high cards).
//            So it takes clean tricks cheaply, ducks dirty ones, sheds serpents on other people's tricks,
//            and trumps in only when the trick is worth having.
//
// It looks one trick ahead and never at where the ship will sail: planning for the next trumps is what
// Hard adds. The values are compared as whole numbers (x 100 x players), so a tie is a tie, exactly as in
// the Python. Hard's rollouts call it with no rng: the first of equals, deterministic and cheap.
//
// SCORING=serpents (not in the Python) needs nothing extra: a trick is worth 0, so it ducks when it can.
//
// Two rules hold whatever it plays:
//   1. The decision is a pure function of plain data (mediumChoose), so the SAME code serves the real bot
//      (from a view) and Hard's rollouts (from a full state, no viewFor per step).
//   2. It returns one of the legal actions it was given.

import { legalActionsFromView, getValidActions, SUITS, rngPick } from '../engine/index.js';
import { cardSuit, cardValue, cardSerpents } from '../engine/cards.js';

/** One of `items`: a draw from `rng` when it is given and there is a choice, else the first. */
function pickOne(items, rng) {
  return items.length > 1 && rng ? rngPick(rng, items) : items[0];
}

/** Cargoes with the greatest number of cards in a hand, in cargo order. */
function longestCargoes(hand) {
  let best = 0;
  const counts = SUITS.map((s) => {
    let k = 0;
    for (const c of hand) if (cardSuit(c) === s) k++;
    if (k > best) best = k;
    return k;
  });
  return SUITS.filter((_, i) => counts[i] === best);
}

/** The Python's lead: a 1, else the lowest card of the longest cargo (everything is legal). */
function chooseLead(cards, rng) {
  const ones = cards.filter((c) => cardValue(c) === 1);
  if (ones.length) return pickOne(ones, rng);
  const cargo = pickOne(longestCargoes(cards), rng);
  return cards.filter((c) => cardSuit(c) === cargo).reduce((a, b) => (cardValue(b) < cardValue(a) ? b : a));
}

/** Strength of a card in this trick: trumps above the led cargo, -1 for a discard. */
const strength = (c, led, trumps) => { const s = cardSuit(c); return s === trumps ? 100 + cardValue(c) : (s === led ? cardValue(c) : -1); };

/** The Python's value of a card that is not a lead, as a whole number (x 100 x players). */
function cardWorth(ctx, c, bestSoFar, serpentsSoFar) {
  const { n, params, trick } = ctx;
  const own = cardSerpents(c, params);
  if (strength(c, trick.ledSuit, trick.trumps) > bestSoFar && !ctx.duckAlways) {
    const down = trick.plays.length + 1;
    return (params.trickPoints + params.serpentPoints * (serpentsSoFar + own)) * 20 * (2 * n + 3 * down) - 2 * n * cardValue(c);
  }
  if (ctx.duckAlways && strength(c, trick.ledSuit, trick.trumps) > bestSoFar) return -1e6 - cardValue(c);
  return n * (35 * own + 2 * cardValue(c));
}

function chooseInTrick(ctx, cards, rng) {
  const t = ctx.trick;
  let best = -1;
  let serpents = 0;
  for (const p of t.plays) {
    best = Math.max(best, strength(p.card, t.ledSuit, t.trumps));
    serpents += cardSerpents(p.card, ctx.params);
  }
  let top = -Infinity;
  let ties = [];
  for (const c of cards) {
    const w = cardWorth(ctx, c, best, serpents);
    if (w > top) { top = w; ties = [c]; } else if (w === top) ties.push(c);
  }
  return pickOne(ties, rng);
}

/**
 * The Medium decision from plain data.
 * @param {{ n:number, trick:object|null, params:object }} ctx
 * @param {{type:string, card:string}[]} legal  the legal actions
 * @param {{s:number}|null} [rng] draws the Python's random corners; none = the first of equals
 * @param {{ duckAlways?:boolean }} [opts]  duckAlways: never win a trick that can be ducked (an archetype)
 */
export function mediumChoose(ctx, legal, rng = null, opts = null) {
  if (legal.length === 1) return legal[0];
  const cards = legal.map((a) => a.card);
  const t = ctx.trick;
  const card = !t || t.plays.length === 0 ? chooseLead(cards, rng) : chooseInTrick({ ...ctx, duckAlways: !!(opts && opts.duckAlways) }, cards, rng);
  return legal.find((a) => a.card === card);
}

/** The plain-data context mediumChoose needs, from a view or a full state (the archetypes share it). */
export const contextFrom = (st) => ({ n: st.n, trick: st.trick, params: st.params });

/** The Medium choice from a view (what the real bot sees). `rng` draws the random corners. */
export function chooseMediumFromView(view, rng = null) {
  return mediumChoose(contextFrom(view), legalActionsFromView(view), rng);
}

/** The Medium choice for the seat to act in a full state (Hard's rollouts; no view is built, no rng). */
export function mediumActionFromState(st) {
  return mediumChoose(contextFrom(st), getValidActions(st), null);
}

export const mediumBot = {
  id: 'medium',
  label: 'Medium',
  chooseAction(view, rng) {
    return chooseMediumFromView(view, rng);
  },
};
