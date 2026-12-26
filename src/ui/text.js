// text.js - the sentences the UI shows: trick log lines, turn prompts, hover hints, tiebreak
// explanations. Pure functions of data (no DOM), so they run in Node tests.
//
// `names` is the per-seat label array from the controller ('You', 'Mia', 'Easy bot 2' ...).
// A seat called "You" gets second-person verbs ("You led", "your hand"). Islands are numbered 1 to 8
// for players. Plain English: a player should never need the rule book to read the log.

import { SUIT_NAMES, cardSuit, cardName, legalActionsFromView, prizeOf } from '../engine/index.js';

const isYou = (name) => name === 'You';

/** A score part with its sign: +3, 0 and the typographic minus for -2. */
export const signed = (x) => (x > 0 ? `+${x}` : (x < 0 ? `−${-x}` : '0'));

/** 'a, b and c'. */
const listed = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** What a winner takes besides the cards: ['the silver', '2 serpents']. */
const spoils = ({ cube, serpents }) => [cube ? `the ${cube}` : '', serpents ? serpentsText(serpents) : ''].filter(Boolean);

/** 'Sam' -> "Sam's", 'You' -> 'your'. */
export function poss(name) {
  return isYou(name) ? 'your' : `${name}'s`;
}

/** Third-person verb to the form that agrees with the name ('wins' -> 'win' for You). */
function v(name, third, second) {
  return isYou(name) ? (second || third.replace(/s$/, '')) : third;
}

const cargoName = (s) => SUIT_NAMES[s];

/** "Spice was led". */
export function ledText(suit) {
  return `${cargoName(suit)} was led`;
}

/** 'island 3 (Pearls)'. */
export function islandText(index, ring) {
  return `island ${index + 1} (${cargoName(ring[index])})`;
}

/**
 * One plain-English line for a finished trick, e.g.
 * "Mia led Spice 4; Sam followed with Spice 7; Ann discarded Amber 10; Bo trumped with Silk 5 and wins."
 * @param {{leader:number, ledSuit:string|null, plays:{seat:number, card:string, mode:string}[]}} trick
 * @param {object} ev  the trick-won event
 */
export function trickSentence(trick, ev, names) {
  const parts = trick.plays.map((p) => {
    const who = names[p.seat];
    const win = p.seat === ev.winner;
    let clause;
    if (p.mode === 'lead') clause = `${who} led ${cardName(p.card)}`;
    else if (p.mode === 'follow') clause = `${who} followed with ${cardName(p.card)}`;
    else if (p.mode === 'trump') clause = `${who} trumped with ${cardName(p.card)}`;
    else clause = `${who} discarded ${cardName(p.card)}`;
    if (win) clause += ` and ${v(who, 'wins')}`;
    return clause;
  });
  const got = spoils(ev);
  const tail = got.length ? ` ${names[ev.winner]} ${v(names[ev.winner], 'takes')} ${listed(got)}.` : '';
  return `${parts.join('; ')}.${tail}`;
}

/** The short banner under the trick: "Sam wins with Silk 9 (a trump), taking the silver and 2 serpents". */
export function winnerBanner(banner, names) {
  const who = names[banner.winner];
  const how = banner.mode === 'trump' ? ' (a trump)' : '';
  const got = spoils(banner);
  return `${who} ${v(who, 'wins')} with ${cardName(banner.card)}${how}${got.length ? `, taking ${listed(got)}` : ''}`;
}

/** "1 serpent" / "3 serpents". */
export const serpentsText = (k) => `${k} serpent${k === 1 ? '' : 's'}`;

/**
 * What kind of play the human is facing, from the legal set the engine gives:
 * { kind: 'lead' | 'follow' | 'void', led, trumps, count, cards (the legal cards), trumpCount (legal trumps,
 * when void) }. null when it is not a play decision.
 */
export function playSituation(view) {
  if (!view || view.phase !== 'play') return null;
  const led = view.trick ? view.trick.ledSuit : null;
  if (led === null || led === undefined) return { kind: 'lead', trumps: view.trumps, prize: prizeOf(view), cubesOn: view.params.cubeStack.length > 0 };
  const cards = legalActionsFromView(view).map((a) => a.card);
  const base = { led, trumps: view.trick.trumps, count: cards.length, cards };
  if (cards.some((c) => cardSuit(c) === led)) return { kind: 'follow', ...base };
  return { kind: 'void', ...base, trumpCount: cards.filter((c) => cardSuit(c) === view.trick.trumps).length };
}

/** What the human should do now, as a sentence. `view` = the seat's view. */
export function turnPrompt(view) {
  const sit = playSituation(view);
  if (!sit) return '';
  if (sit.kind === 'lead') return `You lead${sit.prize ? `, for a ${sit.prize === 'gold' ? 'gold chest' : 'silver cube'}` : (sit.cubesOn ? '. No treasure is left here' : '')}. Play any card: everyone else must follow its cargo if they can. ${cargoName(sit.trumps)} is trumps.`;
  const only = sit.count === 1;
  if (sit.kind === 'follow') return only ? `${ledText(sit.led)}. ${cardName(sit.cards[0])} is the only card you can play.` : `${ledText(sit.led)}. You hold ${cargoName(sit.led)}, so you must follow.`;
  if (only) return `${ledText(sit.led)} and you have none. ${cardName(sit.cards[0])} is your last card.`;
  if (sit.trumpCount) return `${ledText(sit.led)} and you have none, so play any card. ${cargoName(sit.trumps)} is trumps and can win; any other card cannot.`;
  return `${ledText(sit.led)} and you have none, so play any card. You have no trumps, so it cannot win.`;
}

/** The callout above the hand: { title, body, tip } for a situation from playSituation(), or null for a lead. */
export function situationText(sit) {
  if (!sit || sit.kind === 'lead') return null;
  const led = cargoName(sit.led);
  const trumps = cargoName(sit.trumps);
  const tick = 'A tick means the card would win the trick as it stands; a cross means it would not.';
  if (sit.kind === 'follow') {
    return {
      title: `Follow ${led}`,
      body: sit.count === 1 ? `${led} was led and you hold it, so you must play your ${cardName(sit.cards[0])}.` : `${led} was led and you hold it, so you must play one of your ${led} cards.`,
      tip: sit.count === 1 ? '' : tick,
    };
  }
  let body;
  if (sit.led === sit.trumps) body = `${led} was led and you hold none. ${led} is trumps too, so nothing you play can win.`;
  else if (sit.trumpCount) body = `${led} was led and you hold none. ${trumps} is trumps: any ${trumps} card beats every ${led} card. Any other card cannot win.`;
  else body = `${led} was led and you hold none, and you have no ${trumps} (trumps) either. Your card cannot win.`;
  return {
    title: `No ${led}: play any card`,
    body,
    tip: `A serpent you add goes to whoever wins the trick, and takes Sinbad one island further.${sit.trumpCount ? ` ${tick}` : ''}`,
  };
}

/** The sentence for the status line when a bot or another human is to act. */
export function waitingText(board, names, seatTypes) {
  if (board.phase === 'over') return 'Game over.';
  if (board.toAct === null) return '';
  const who = names[board.toAct];
  const bot = seatTypes && seatTypes[board.toAct] !== 'human';
  return `${who} ${isYou(who) ? 'are' : 'is'} ${bot ? 'thinking' : 'to play'}.`;
}

/** "1 point" / "3 points". */
export const points = (k) => `${k} point${k === 1 ? '' : 's'}`;

/** Where Sinbad goes after the trick, for a previewCard() result: '' while there is no serpent in it. */
function sailHint(pv) {
  const next = pv.nextCube ? `, for a ${pv.nextCube}` : (pv.cubesOn ? ', for no treasure' : '');
  if (!pv.serpents) return pv.final ? ` No serpents, so ${cargoName(pv.trumps)} stays trumps${next}.` : '';
  const to = `island ${pv.sailTo + 1} (${cargoName(pv.sailToCargo)})`;
  const then = pv.sailToCargo === pv.trumps ? `${cargoName(pv.trumps)} stays trumps` : `${cargoName(pv.sailToCargo)} becomes trumps`;
  if (pv.final) return ` Sinbad then sails to ${to}: ${then}${next}.`;
  return ` ${serpentsText(pv.serpents)} so far: Sinbad would sail to ${to}${next}.`;
}

/** Hover / tap hint for a card the human may play, from previewCard(). */
export function previewText(pv, names) {
  if (!pv) return '';
  const name = cardName(pv.card);
  const sail = sailHint(pv);
  if (pv.kind === 'lead') return `${name}: you would lead ${cargoName(cardSuit(pv.card))}. Everyone else must follow it if they can.${sail}`;
  if (pv.mode === 'discard') return `${name} is a discard: it cannot win.${sail}`;
  const how = pv.mode === 'trump' ? ' It is a trump.' : '';
  if (pv.wins) {
    if (pv.final) return `${name} wins ${listed(['the trick', ...spoils(pv)])}: ${pv.points > 0 ? '+' : ''}${points(pv.points).replace('-', '−')}.${how}${sail}`;
    return `${name} would win the trick as it stands; ${pv.remaining} still to play.${how}${sail}`;
  }
  const w = names[pv.winnerSeat];
  if (pv.final) return `${name} loses: ${w} ${v(w, 'wins')} with ${cardName(pv.winnerCard)}.${how}${sail}`;
  return `${name} would not win as it stands (${w} ${isYou(w) ? 'are' : 'is'} ahead with ${cardName(pv.winnerCard)}; ${pv.remaining} still to play).${how}${sail}`;
}

/** Players who share a total, grouped: [[seat, seat], ...] only groups of two or more. */
export function tiedGroups(result) {
  const byTotal = new Map();
  for (const r of result.ranking) {
    if (!byTotal.has(r.total)) byTotal.set(r.total, []);
    byTotal.get(r.total).push(r.seat);
  }
  return [...byTotal.values()].filter((g) => g.length > 1);
}

/**
 * The tiebreak explanation for the end screen (R6.2): only players tied on the top total, most points
 * in the final voyage, else shared. '' when nobody was tied at the top.
 */
export function tiebreakText(result, names) {
  const tied = result.tiedOnTotal;
  if (tied.length < 2) return '';
  const label = (s) => names[s];
  const join = (seats) => (seats.length === 1 ? label(seats[0]) : seats.length === 2 ? `${label(seats[0])} and ${label(seats[1])}` : `${seats.slice(0, -1).map(label).join(', ')} and ${label(seats[seats.length - 1])}`);
  const head = `${join(tied)} tied on ${result.winningScore}.`;
  const counts = `Points in the final voyage: ${tied.map((s) => `${label(s)} ${result.lastHand[s]}`).join(', ')}.`;
  if (result.shared && !result.tiebreakUsed) return `${head} ${counts} Still level, so the win is shared.`;
  if (result.tiebreakUsed) {
    const w = result.winners;
    return `${head} Tiebreak: most points in the final voyage. ${counts} ${join(w)} ${w.length > 1 ? 'share the win' : (isYou(label(w[0])) ? 'win' : 'wins')}.`;
  }
  return head;
}

/** One-line summary of the voyage for the log (tricks, treasure, serpents): "Voyage 1: Ann +3 +2 -2 = 3, ...". */
export function handEndText(ev, names) {
  const sgn = (x) => (x >= 0 ? `+${x}` : `${x}`); // plain ASCII: this is a log line
  const scores = ev.scores.map((x, s) => (ev.lines ? `${names[s]} ${sgn(ev.lines[s].trickScore)} ${sgn(ev.lines[s].cubeScore)} ${sgn(ev.lines[s].serpentScore)} = ${x}` : `${names[s]} ${x}`)).join(', ');
  return `Voyage ${ev.handNo + 1} scores: ${scores}.`;
}
