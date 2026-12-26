// archetypes.js - simulator-only reference bots (offered: false, never in the UI menus).
//
// They give balance runs something to measure the real levels against. Each differs from Medium in one
// habit, so a run says what that habit is worth. All of them read only the view.
//
//   always-duck      Medium, but it never takes a trick it can duck, even a clean one. Tests "is winning
//                    tricks worth anything" (the +1 per trick against the serpents that come with them).
//   serpent-hoarder  Medium, but it never plays a serpent card (a 1 or a 10) while it holds any other
//                    legal card. Tests the shed-serpents-first habit (and, since only serpents move the
//                    ship, a player who never steers).
//   naive            Leads its highest card. Otherwise plays the LOWEST card that would win the trick so
//                    far, else its lowest legal card. Knows nothing of serpents: the "win if you can" beginner.
//   high / low       Two plain reference bots: always the highest / lowest legal card.

import { legalActionsFromView } from '../engine/index.js';
import { cardValue, cardSerpents } from '../engine/cards.js';
import { trickWinner } from '../engine/legality.js';
import { mediumChoose, contextFrom } from './medium.js';

const byLowest = (a, b) => (cardValue(b.card) < cardValue(a.card) ? b : a);
const byHighest = (a, b) => (cardValue(b.card) > cardValue(a.card) ? b : a);

function archetype(id, label, choose) {
  return {
    id,
    label,
    offered: false,
    chooseAction(view, rng) {
      const legal = legalActionsFromView(view);
      if (legal.length === 1) return legal[0];
      return choose(view, legal, rng);
    },
  };
}

export const alwaysDuckBot = archetype('always-duck', 'Always duck', (view, legal, rng) => mediumChoose(contextFrom(view), legal, rng, { duckAlways: true }));

export const serpentHoarderBot = archetype('serpent-hoarder', 'Serpent hoarder', (view, legal, rng) => {
  const quiet = legal.filter((a) => cardSerpents(a.card, view.params) === 0);
  return mediumChoose(contextFrom(view), quiet.length ? quiet : legal, rng);
});

export const naiveBot = archetype('naive', 'Naive', (view, legal) => {
  const t = view.trick;
  if (!t || t.plays.length === 0) return legal.reduce(byHighest);
  const winners = legal.filter((a) => trickWinner([...t.plays, { seat: view.seat, card: a.card, mode: '' }], t.trumps).seat === view.seat);
  return (winners.length ? winners : legal).reduce(byLowest);
});

export const highBot = archetype('high', 'Always high', (view, legal) => legal.reduce(byHighest));
export const lowBot = archetype('low', 'Always low', (view, legal) => legal.reduce(byLowest));

/** The archetypes. */
export const ARCHETYPES = [alwaysDuckBot, serpentHoarderBot, naiveBot];
/** The plain reference bots. */
export const KIT_REFERENCES = [highBot, lowBot];
