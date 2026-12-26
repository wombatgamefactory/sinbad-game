// rules.mjs - one check (or a few) per rule of the numbered rules list, named by its number:
// components, structure, the voyage start, the trick (follow, trump, discard, the winner, the sail and the
// next trumps), scoring, the game end and tiebreak, the order of events, the player view, card
// conservation, the Playtest switches and the constants. Full games, deal rotation, totals and the
// tiebreak are tested here with hand-made states (the Python plays single voyages only).
// It is the executable form of the rules. Semantics: PERMANENTLY GREEN. Exit 1 on any failure.

import {
  startGame, createGame, applyAction, getValidActions, getPlayBlockReason, getActionBlockReason, trickWinner, gameResult,
  viewFor, legalActionsFromView, shownVoids, unknownCards, determinise, dealRespectingVoids,
  makeRng, rngNext, rngInt, shuffle, deriveSeed, forkRng, hashSeed, rngPick,
  playableCards, fullDeck, sortCards, cardName, listCardNames, isCard, cardFace, cardSerpents, isSerpentCard, allIslandFaces, playMode, reckonHand,
  VARIANTS, DEFAULT_RULES, CONSTANTS, SUITS, CARGOES, resolveVariants, rulesCode, deriveParams, describeEvent, hasTwins, trumpsOf, prizeOf, cubeValue, sailTarget,
} from '../src/engine/index.js';
import { suite, position, play, conservation, roundTrip, same, throws, RING } from './lib.mjs';

const { check, done } = suite('rules');
const types = (evs) => evs.map((e) => e.type);
const P = (seat, card, mode) => ({ seat, card, mode });
/** This voyage's completed tricks, or the last finished voyage's if the voyage ended inside the call. */
const tricksOf = (g) => (g.tricks.length ? g.tricks : (g.handLog.length ? g.handLog[g.handLog.length - 1].tricks : []));

/** Plays a whole game with a chooser (default: random legal), checking conservation after every action. */
function fullGame(opts, choose = null) {
  const { state, events } = startGame(opts);
  const rng = makeRng(`fg-${opts.seed}`);
  const all = [...events];
  let consOk = true; let steps = 0; let problem = '';
  while (state.toAct !== null && steps < 3000) {
    const acts = getValidActions(state);
    const a = choose ? choose(state, acts, rng) : rngPick(rng, acts);
    all.push(...applyAction(state, a));
    const c = conservation(state);
    if (!c.ok && consOk) { consOk = false; problem = c.problem; }
    if (!['play', 'over'].includes(state.phase) && consOk) { consOk = false; problem = `returned in phase ${state.phase}`; }
    steps++;
  }
  return { state, events: all, consOk, problem };
}

// ---------- rng ----------
{
  const a = makeRng(7); const b = makeRng(7); const c = makeRng('7');
  const xs = Array.from({ length: 5 }, () => rngNext(a));
  const ys = Array.from({ length: 5 }, () => rngNext(b));
  check('rng: same seed, same stream', same(xs, ys));
  check('rng: a number seed and a string seed differ', rngNext(makeRng(7)) !== rngNext(c));
  check('rng: floats are in [0, 1)', xs.every((x) => x >= 0 && x < 1));
  check('rng: rngInt stays in range', Array.from({ length: 200 }, () => rngInt(a, 6)).every((x) => x >= 0 && x < 6));
  check('rng: a missing seed is refused', throws(() => makeRng(null)) && throws(() => makeRng(NaN)));
  const deck = shuffle(makeRng(1), fullDeck());
  check('rng: shuffle is a permutation', same([...deck].sort(), [...fullDeck()].sort()) && !same(deck, fullDeck()));
  check('rng: deriveSeed is a plain label', deriveSeed(4, 'bot', 2) === '4:bot:2' && hashSeed('x') === hashSeed('x'));
  const p = makeRng(3); const f = forkRng(p);
  check('rng: a fork is its own stream', f.s !== p.s && Number.isInteger(f.s));
}

// ---------- R1 components ----------
{
  const deck = fullDeck();
  check('R1.1 40 cargo cards, four cargoes x 1-10', deck.length === 40 && new Set(deck).size === 40 && SUITS.length === 4 && CARGOES === SUITS);
  check('R1.8 cargo code order pearls, silk, spice, amber; ids <cargo>-<number>', same(SUITS, ['pearls', 'silk', 'spice', 'amber']) && deck[0] === 'pearls-1' && deck[39] === 'amber-10');
  check('R1.8 hands sort by cargo order then number', same(sortCards(['amber-2', 'pearls-10', 'pearls-2', 'spice-1']), ['pearls-2', 'pearls-10', 'spice-1', 'amber-2']));
  check('R1.2 every 1 carries 1 serpent, every 10 carries 2, 2-9 none', SUITS.every((s) => cardSerpents(`${s}-1`) === 1 && cardSerpents(`${s}-10`) === 2 && [2, 3, 4, 5, 6, 7, 8, 9].every((r) => cardSerpents(`${s}-${r}`) === 0)));
  check('R1.2 12 serpents on 8 serpent cards in the deck', deck.reduce((a, c) => a + cardSerpents(c), 0) === 12 && deck.filter((c) => isSerpentCard(c)).length === 8 && deriveParams(resolveVariants({}), 4).serpentsInDeck === 12);
  check('R1.4 8 island faces, two per cargo, a and b', allIslandFaces().length === 8 && SUITS.every((s) => allIslandFaces().filter((f) => f.startsWith(`island-${s}-`)).length === 2) && allIslandFaces()[0] === 'island-pearls-a');
  check('cards: names read well', cardName('spice-7') === 'Spice 7' && listCardNames(['spice-3', 'pearls-4']) === 'Spice 3 and Pearls 4' && listCardNames(['spice-3', 'pearls-4', 'amber-1']) === 'Spice 3, Pearls 4 and Amber 1');
  check('cards: isCard accepts the deck and refuses the rest', deck.every(isCard) && !isCard('spice-11') && !isCard('red-1') && !isCard(7) && !isCard('spice-0'));
  check('cards: one face asset per card', cardFace('silk-7') === 'card-silk-7');
  check('R1.7 2 to 5 players', CONSTANTS.MIN_PLAYERS === 2 && CONSTANTS.MAX_PLAYERS === 5 && throws(() => createGame({ seed: 1, players: 1 })) && throws(() => createGame({ seed: 1, players: 6 })));
}

// ---------- R13 variants table, rules code ----------
{
  check('R13 exactly the four switches twins, voyages, scoring, cubes, in rules code order', same(VARIANTS.map((v) => v.code), ['twins', 'voyages', 'scoring', 'cubes']));
  check('R13 values, defaults first', same(VARIANTS.map((v) => v.values), [['any', 'apart'], ['players', 'four'], ['tricks', 'serpents'], ['silver', 'gold', 'none']]) && VARIANTS.every((v) => v.default === v.values[0]));
  check('R13 every row has the fields the panel needs and every value is implemented', VARIANTS.every((v) => v.id && v.name && v.code && v.label && v.description && v.values.includes(v.default)
    && v.values.every((x) => v.valueLabels[x] && v.implemented.includes(x))));
  check('R13 resolveVariants fills the defaults', same(resolveVariants({}), DEFAULT_RULES) && same(DEFAULT_RULES, { TWINS: 'any', VOYAGES: 'players', SCORING: 'tricks', CUBES: 'silver' }));
  check('R13 an unknown rule is refused (the retired switches too)', throws(() => resolveVariants({ NOPE: '1' }), /Unknown rule/) && throws(() => resolveVariants({ TRADE: 'optional' }), /Unknown rule/));
  check('R13 a value that is not allowed is refused', throws(() => resolveVariants({ TWINS: 'last' }), /must be one of/));
  const table = [{ id: 'V9', name: 'X', code: 'x', values: ['a', 'b'], implemented: ['a'], default: 'a' }];
  check('R13 a declared but unimplemented value is refused', throws(() => resolveVariants({ X: 'b' }, table), /not implemented/));
  check('R13 rules_code: standard is std at every count', [2, 3, 4, 5].every((n) => rulesCode(resolveVariants({}), n) === 'std'));
  check('R13 rules_code: one switch is code-value', rulesCode(resolveVariants({ TWINS: 'apart' }), 4) === 'twins-apart' && rulesCode(resolveVariants({ VOYAGES: 'four' }), 4) === 'voyages-four');
  check('R13 rules_code: switches joined by + in the fixed order', rulesCode(resolveVariants({ CUBES: 'gold', SCORING: 'serpents', TWINS: 'apart', VOYAGES: 'four' }), 3) === 'twins-apart+voyages-four+scoring-serpents+cubes-gold');
  check('R13 the state carries the rules code', createGame({ seed: 1, players: 3, rules: { TWINS: 'apart' } }).rulesCode === 'twins-apart' && createGame({ seed: 1, players: 3 }).rulesCode === 'std');
}

// ---------- R2 structure, R3.2 deal table, R14 constants ----------
{
  const want = { 2: [13, 14, 4], 3: [13, 1, 3], 4: [10, 0, 4], 5: [8, 0, 5] };
  for (const n of [2, 3, 4, 5]) {
    const p = deriveParams(resolveVariants({}), n);
    check(`R3.2 / R2.1 ${n}p: ${want[n][0]} cards each, ${want[n][1]} set aside, ${want[n][2]} voyages`, p.handSize === want[n][0] && p.setAside === want[n][1] && p.handsPerGame === want[n][2]);
    const g = createGame({ seed: 10 + n, players: n });
    check(`R3.2 ${n}p: the deal gives ${want[n][0]} different cards to each, ${want[n][1]} set aside`, g.hands.every((h) => h.length === want[n][0]) && new Set(g.hands.flat()).size === n * want[n][0] && g.setAside.length === want[n][1] && conservation(g).ok);
    check(`R13.2 VOYAGES=four ${n}p: four voyages`, deriveParams(resolveVariants({ VOYAGES: 'four' }), n).handsPerGame === 4);
  }
  check('R14 constants', same(CONSTANTS.HAND_SIZE_BY_COUNT, { 2: 13, 3: 13, 4: 10, 5: 8 }) && same(CONSTANTS.VOYAGES_BY_COUNT, { 2: 4, 3: 3, 4: 4, 5: 5 })
    && same(CONSTANTS.SERPENTS_BY_NUMBER, { 1: 1, 10: 2 }) && CONSTANTS.TRICK_POINTS === 1 && CONSTANTS.SERPENT_POINTS === -1 && same(CONSTANTS.CUBE_POINTS, { silver: 1, gold: 2 }) && CONSTANTS.ISLANDS_PER_SERPENT === 1 && deriveParams(resolveVariants({}), 4).islands === 8);
  const dealers = new Set(Array.from({ length: 40 }, (_, i) => createGame({ seed: `fd${i}`, players: 4 }).firstDealer));
  check('R2.2 the first dealer is drawn from the seed (repeatable, every seat possible)', dealers.size === 4 && createGame({ seed: 'x', players: 4 }).firstDealer === createGame({ seed: 'x', players: 4 }).firstDealer);
  check('R2.2 an explicit first dealer is used; a bad one is refused', createGame({ seed: 1, players: 3, firstDealer: 2 }).dealer === 2 && throws(() => createGame({ seed: 1, players: 3, firstDealer: 3 })));
}

// ---------- R2.3 - R2.7 full games: rotation, fresh ring and deal, totals, conservation ----------
for (const n of [2, 3, 4, 5]) {
  for (const fd of [0, n - 1]) {
    const { state: g, events, consOk, problem } = fullGame({ seed: `game-${n}-${fd}`, players: n, firstDealer: fd });
    const V = g.params.handsPerGame;
    const log = g.handLog;
    check(`R2.1 ${n}p fd${fd}: the game ends after ${V} voyages`, g.phase === 'over' && g.result !== null && log.length === V && events.filter((e) => e.type === 'voyage-ended').length === V);
    check(`R2.3 ${n}p fd${fd}: the deal passes left; the dealer's left leads the first trick`, log.every((h, v) => h.dealer === (fd + v) % n && h.firstLeader === (fd + v + 1) % n && h.tricks[0].leader === (fd + v + 1) % n));
    if (n === 2) check('R2.4 2p: each player deals twice', [0, 1].every((s) => log.filter((h) => h.dealer === s).length === 2));
    else check(`R2.4 ${n}p: each player deals once`, Array.from({ length: n }, (_, s) => s).every((s) => log.filter((h) => h.dealer === s).length === 1));
    const starts = events.filter((e) => e.type === 'voyage-started');
    check(`R2.5 ${n}p fd${fd}: a fresh ring and deal every voyage (ring-laid each voyage)`, starts.length === V && events.filter((e) => e.type === 'ring-laid').length === V);
    check(`R10 / R8.4 ${n}p fd${fd}: every card in exactly one place after every action; never returned in voyageEnd`, consOk, problem);
    const ty = types(events);
    check(`R8.2 ${n}p fd${fd}: each voyage-ended follows its last trick and that trick's cube, serpents and sail only`, ty.every((t, i) => {
      if (t !== 'voyage-ended') return true;
      const j = ty.lastIndexOf('trick-won', i);
      return ty.slice(j + 1, i).every((x) => ['cube-taken', 'serpent-taken', 'sailed'].includes(x));
    }));
    check(`R5.3 ${n}p fd${fd}: totals are the sums of the voyage scores`, g.totals.every((t, s) => t === log.reduce((a, h) => a + h.scores[s], 0)));
    check(`R5.5 ${n}p fd${fd}: every voyage, tricks sum to the hand size and serpents to those dealt`, log.every((h) => h.tricksWon.reduce((a, b) => a + b, 0) === h.handSize
      && h.serpentsTaken.reduce((a, b) => a + b, 0) === h.tricks.reduce((a, t) => a + t.serpents, 0)));
    check(`R8.4 ${n}p: nobody may act after the end`, getValidActions(g).length === 0 && throws(() => applyAction(g, { type: 'play', card: 'spice-1' })));
  }
}
{
  // R2.6 / R2.5 everything resets at a new voyage; scores carry over.
  const g = createGame({ seed: 'reset', players: 4, firstDealer: 0 });
  const rng = makeRng(5);
  while (g.handNo === 0) applyAction(g, rngPick(rng, getValidActions(g)));
  check('R2.6 a new voyage: the ship on the first island, piles and rows empty, counts 0, no trick, the dealer\'s left to lead', g.phase === 'play' && g.ship === 0 && g.toAct === 2 && g.leader === 2 && g.serpentRows.every((r) => r.length === 0)
    && g.wonPiles.every((r) => r.length === 0) && g.tricksWon.every((x) => x === 0) && g.serpentsTaken.every((x) => x === 0) && g.trick === null && g.trickNo === 0 && g.tricks.length === 0);
  check('R2.5 scores carry over to the next voyage', same(g.totals, g.handLog[0].scores) && g.hands.every((h) => h.length === 10));
  check('R2.7 a new game starts at 0, no voyage played', createGame({ seed: 2, players: 3 }).totals.every((t) => t === 0) && createGame({ seed: 2, players: 3 }).handLog.length === 0);
}
{
  // R3.1 rings: two islands of each cargo, any order; twins can be adjacent.
  let adj = 0; let ok = true;
  for (let i = 0; i < 200; i++) {
    const g = createGame({ seed: `ring${i}`, players: 3 });
    if (!SUITS.every((s) => g.ring.filter((x) => x === s).length === 2) || g.islandFaces.length !== 8 || new Set(g.islandFaces).size !== 8) ok = false;
    if (g.ring.some((c, k) => g.ring[(k + 1) % 8] === c)) adj++;
  }
  check('R3.1 every ring holds two islands of each cargo and all 8 faces', ok);
  check('R3.1 matching islands may be neighbours', adj > 0, `${adj}`);
  const g = createGame({ seed: 1, players: 4, deals: [{ hands: [fullDeck().slice(0, 10), fullDeck().slice(10, 20), fullDeck().slice(20, 30), fullDeck().slice(30, 40)], ring: RING }] });
  check('fixed deal: hands and ring as given (cargo ids get faces a then b)', same(g.ring, RING) && g.islandFaces[1] === 'island-spice-a' && g.islandFaces[7] === 'island-spice-b' && same(g.hands[0], fullDeck().slice(0, 10)));
  check('fixed deal: a bad ring is refused', throws(() => createGame({ seed: 1, players: 4, deals: [{ hands: g.handLog.length ? [] : [fullDeck().slice(0, 10), fullDeck().slice(10, 20), fullDeck().slice(20, 30), fullDeck().slice(30, 40)], ring: ['spice', 'spice', 'spice', 'amber', 'silk', 'pearls', 'silk', 'amber'] }] }), /two|2 islands/));
}

// ---------- R3.3 set-aside ----------
{
  // 3p: the one set-aside card is a 10: its 2 serpents play no part .
  const all = fullDeck();
  const aside = 'amber-10';
  const rest = all.filter((c) => c !== aside);
  const g = createGame({ seed: 3, players: 3, firstDealer: 2, deals: [{ hands: [rest.slice(0, 13), rest.slice(13, 26), rest.slice(26, 39)], ring: RING }] });
  check('R3.3 the set-aside card is held aside', same(g.setAside, [aside]));
  check('R9.7 the view shows only the set-aside count', viewFor(g, 0).setAsideCount === 1 && !JSON.stringify(viewFor(g, 0)).includes(aside) && !('setAside' in viewFor(g, 0)));
  const rng = makeRng(9);
  while (g.handNo === 0) applyAction(g, rngPick(rng, getValidActions(g)));
  check('R3.3 a set-aside serpent card plays no part: 10 serpents taken, not 12', g.handLog[0].serpentsTaken.reduce((a, b) => a + b, 0) === 10 && g.handLog[0].setAside === 1);
}

// ---------- R3.5 the ship and the first trumps ----------
{
  const { state: g, events } = startGame({ seed: 'start', players: 4, firstDealer: 1 });
  check('R8.3 a voyage starts: voyage-started, then ring-laid, then the first lead', same(types(events), ['game-started', 'voyage-started', 'ring-laid']) && g.phase === 'play');
  check('R3.5 the ship starts on the first island laid; its cargo is trumps', g.ship === 0 && trumpsOf(g) === g.ring[0] && events[2].ship === 0 && events[2].trumps === g.ring[0]);
  check('R3.7 the dealer\'s left leads, and may lead any card', g.toAct === 2 && g.leader === 2 && getValidActions(g).length === 10);
  check('R4.1 the only action is a card', getActionBlockReason(g, { type: 'moor', island: 1 }) !== null && getActionBlockReason(g, null) !== null && getActionBlockReason(g, { type: 'play' }) !== null);
  check('R9.3 the ship and the trumps are public', viewFor(g, 0).ship === 0 && viewFor(g, 0).trumps === g.ring[0]);
}

// ---------- R4 the trick: the rule book's worked examples ----------
{
  // Loretta 0, Charles 1, Jean 2, Alan 3. Sinbad is at island 1 (Silk).
  const g = position({ hands: [['spice-4', 'amber-3', 'silk-2'], ['spice-7', 'amber-6', 'silk-3'], ['amber-10', 'amber-9', 'silk-4'], ['pearls-1', 'pearls-4', 'silk-5']], leader: 0 });
  check('R4.2 trumps are the cargo of the ship\'s island', trumpsOf(g) === 'silk');
  const e1 = applyAction(g, { type: 'play', card: 'spice-4' });
  const charles = e1.find((e) => e.seat === 1);
  check('R4.3 a player who holds the led cargo must follow (his only Spice auto-plays, although he holds a trump)', charles && charles.mode === 'follow' && charles.auto && charles.card === 'spice-7');
  check('R4.3 a player with none of the led cargo may play anything', same(getValidActions(g).map((a) => a.card), ['silk-4', 'amber-9', 'amber-10']));
  applyAction(g, { type: 'play', card: 'amber-10' });
  check('R4.3 trumping is a choice, never forced', same(getValidActions(g).map((a) => a.card), ['pearls-1', 'pearls-4', 'silk-5']));
  check('R4.10 the ship does not move during a trick', g.ship === 0 && g.trick.trumps === 'silk');
  const e3 = applyAction(g, { type: 'play', card: 'pearls-1' });
  check('R8.1 trick events in order: card-played, trick-won, cube-taken, serpent-taken, sailed (the cube goes before the ship)', same(types(e3).slice(0, 5), ['card-played', 'trick-won', 'cube-taken', 'serpent-taken', 'sailed']));
  const won = e3.find((e) => e.type === 'trick-won');
  check('R4.7 no trump in the trick: the highest card of the led cargo wins; discards never do', won.winner === 1 && won.card === 'spice-7' && won.mode === 'follow' && won.serpents === 3);
  check('R4.9 the serpent cards lie face up in front of the winner, the rest face down', same(g.serpentRows[1], ['amber-10', 'pearls-1']) && same(sortCards(g.wonPiles[1]), ['spice-4', 'spice-7']) && g.serpentsTaken[1] === 3);
  const sail = e3.find((e) => e.type === 'sailed');
  check('R4.10 three serpents sail the ship three islands: 1 -> 4, and Pearls is trumps', same([sail.from, sail.to, sail.islands, sail.fromCargo, sail.toCargo], [0, 3, 3, 'silk', 'pearls']) && g.ship === 3 && trumpsOf(g) === 'pearls');
  check('R4.11 the winner leads the next trick', g.toAct === 1 && g.leader === 1);
  check('R5.2 Charles: 1 trick, 3 serpents = -2 so far', g.tricksWon[1] * g.params.trickPoints + g.serpentsTaken[1] * g.params.serpentPoints === -2);
  const cube1 = e3.find((e) => e.type === 'cube-taken');
  check('R4.9 Charles takes the silver of island 1, where the trick was played, although Sinbad then sails off', same([cube1.seat, cube1.cube, cube1.points, cube1.island, cube1.next], [1, 'silver', 1, 0, 'gold']) && same(g.cubesTaken, [[], ['silver'], [], []]) && same(g.cubes[0], ['gold']) && same(g.cubes[3], ['gold', 'silver']));
  check('R5.2 the rule book: +1 for the trick, +1 for the silver, -3 for the serpents = -1', reckonHand(g).scores[1] === -1);
  check('R4.9 the next prize is on the island he reached: a silver', prizeOf(g) === 'silver' && tricksOf(g)[0].cube === 'silver' && tricksOf(g)[0].island === 0);
  // the second example: a trump wins a clean trick
  applyAction(g, { type: 'play', card: 'amber-6' }); // Jean's Amber 9 is her only Amber: it follows by itself
  check('R4.3 Jean must follow with her last Amber', g.trick.plays[1].card === 'amber-9' && g.trick.plays[1].mode === 'follow' && g.toAct === 3);
  const e5 = applyAction(g, { type: 'play', card: 'pearls-4' });
  const w2 = e5.find((e) => e.type === 'trick-won');
  check('R4.7 a trump beats every card of the led cargo: the Pearls 4 beats the Amber 9', w2.winner === 3 && w2.card === 'pearls-4' && w2.mode === 'trump' && w2.serpents === 0);
  check('R4.10 a clean trick: no sail, trumps stay', !e5.some((e) => e.type === 'sailed' && e.trickNo === 2) && tricksOf(g)[1].sail === null && tricksOf(g)[1].trumps === 'pearls');
  check('R4.9 the rule book: Alan takes the silver of island 4 for +2 in all, Sinbad stays, and the gold is the next prize', e5.find((e) => e.type === 'cube-taken').seat === 3 && reckonHand({ ...g, tricksWon: [0, 0, 0, 1], serpentsTaken: [0, 0, 0, 0], cubesTaken: [[], [], [], ['silver']] }).scores[3] === 2 && tricksOf(g)[1].cube === 'silver' && tricksOf(g)[1].island === 3);
}
{
  // R3.6 / R4.9 / R13.4 one island worked down its stack: clean tricks at 2 players, ship at island 1.
  const run = (CUBES, SCORING = 'tricks') => {
    const g = position({ players: 2, hands: [['spice-9', 'spice-8', 'spice-7', 'spice-6'], ['spice-2', 'spice-3', 'spice-4', 'spice-5']], leader: 0, rules: { CUBES, SCORING } });
    g.manualSeats = [0, 1];
    const prizes = [];
    const ev = [];
    for (const m of ['spice-9', 'spice-2', 'spice-8', 'spice-3', 'spice-7', 'spice-4', 'spice-6', 'spice-5']) { if (!g.trick && g.handNo === 0) prizes.push(prizeOf(g)); ev.push(...play(g, m)); }
    return { rec: g.handLog[0], prizes, ev, m: g.measures };
  };
  const s = run('silver');
  check('R4.9 silver first, then the gold under it, then nothing; a trick with no cube still scores its point', same(s.prizes, ['silver', 'gold', null, null]) && s.rec.scores[0] === 4 + 1 + 2 && same(s.rec.silverTaken, [1, 0]) && same(s.rec.goldTaken, [1, 0]) && same(s.rec.cubeScores, [3, 0]));
  check('R4.9 no cube left: no cube-taken event, and the trick is counted as bare', s.ev.filter((e) => e.type === 'cube-taken').length === 2 && s.m.bareTricks === 2 && same(s.m.silver, [1, 0]) && same(s.m.gold, [1, 0]));
  const g = run('gold');
  check('R13.4 CUBES=gold: the gold goes first, then the silver', same(g.prizes, ['gold', 'silver', null, null]) && g.rec.scores[0] === 7);
  const none = run('none');
  check('R13.4 CUBES=none: no cubes anywhere, tricks and serpents only', same(none.prizes, [null, null, null, null]) && none.rec.scores[0] === 4 && none.m.bareTricks === 0 && !none.ev.some((e) => e.type === 'cube-taken'));
  check('R13.3 SCORING=serpents: tricks score nothing, cubes still count', run('silver', 'serpents').rec.scores[0] === 3);
  const start = createGame({ seed: 3, players: 4 });
  check('R3.6 every island starts with a gold under a silver', start.cubes.length === 8 && start.cubes.every((c) => same(c, ['gold', 'silver'])) && prizeOf(start) === 'silver');
  check('cubeValue: silver 1, gold 2, none 0', cubeValue('silver', start.params) === 1 && cubeValue('gold', start.params) === 2 && cubeValue(null, start.params) === 0);
  check('R9.3 the cubes are public, on the islands and in front of the players', same(viewFor(start, 1).cubes, start.cubes) && same(viewFor(start, 1).cubesTaken, [[], [], [], []]));
}
{
  // R4.7 which trump wins; trumps led; trickWinner directly.
  check('R4.7 the highest of several trumps wins', trickWinner([P(0, 'spice-9', 'lead'), P(1, 'silk-2', 'trump'), P(2, 'silk-6', 'trump'), P(3, 'spice-10', 'follow')], 'silk').seat === 2);
  check('R4.7 trumps led: the highest trump wins, whatever else is thrown', trickWinner([P(0, 'silk-3', 'lead'), P(1, 'silk-8', 'follow'), P(2, 'amber-10', 'discard')], 'silk').seat === 1);
  check('R4.7 a discard never wins, however high', trickWinner([P(0, 'spice-1', 'lead'), P(1, 'amber-10', 'discard')], 'silk').seat === 0);
  check('R4.7 no plays, no winner', trickWinner([], 'silk') === null);
  check('R4.16 what a card is', playMode('spice-2', null, 'silk') === 'lead' && playMode('silk-2', null, 'silk') === 'lead' && playMode('spice-2', 'spice', 'silk') === 'follow' && playMode('silk-2', 'silk', 'silk') === 'follow'
    && playMode('silk-2', 'spice', 'silk') === 'trump' && playMode('amber-2', 'spice', 'silk') === 'discard' && playMode('amber-2', 'silk', 'silk') === 'discard');
  check('R4.3 playableCards: follow if able, else the whole hand', same(playableCards(['spice-2', 'silk-4'], 'spice'), ['spice-2']) && same(playableCards(['amber-2', 'silk-4'], 'spice'), ['amber-2', 'silk-4']) && playableCards(['amber-2', 'silk-4'], null).length === 2);
  const f = position({ players: 3, hands: [['pearls-1', 'spice-1', 'pearls-5'], ['silk-10', 'pearls-3', 'pearls-4'], ['spice-2', 'pearls-2', 'pearls-6']], leader: 0 });
  applyAction(f, { type: 'play', card: 'pearls-1' });
  check('R9.12 a refused card names the cargo to follow and the cards that do; a trump cannot jump in', /^Follow Pearls: Pearls was led, and you hold Pearls 3 and Pearls 4\./.test(getPlayBlockReason(f, 1, 'silk-10') || ''));
}
{
  // R4.10 how far the ship sails, for every kind of trick (4 players, from island 1 of RING).
  const four = (cards, ship = 0) => {
    const g = position({ hands: cards.map((c, i) => [c, `${['silk', 'silk', 'silk', 'silk'][i]}-${i + 4}`]), ship, leader: 0 });
    g.manualSeats = [0, 1, 2, 3];
    const ev = play(g, ...cards);
    return { g, t: tricksOf(g)[0], ev };
  };
  const go = [[['spice-4', 'spice-5', 'spice-6', 'spice-7'], 0], [['spice-1', 'spice-5', 'spice-6', 'spice-7'], 1], [['spice-10', 'spice-5', 'spice-6', 'spice-7'], 2],
    [['spice-1', 'spice-10', 'spice-6', 'spice-7'], 3], [['spice-10', 'amber-10', 'spice-6', 'spice-7'], 4], [['spice-1', 'spice-10', 'amber-10', 'pearls-10'], 7], [['spice-10', 'amber-10', 'pearls-10', 'silk-10'], 8]];
  check('R4.10 one island for every serpent, leads, follows, trumps and discards alike', go.every(([cards, k]) => { const { g, t } = four(cards); return g.ship === k % 8 && (k === 0 ? t.sail === null : t.sail.islands === k); }), go.map(([c]) => four(c).g.ship).join());
  check('R4.10 the ring wraps: from island 8, two serpents reach island 2', four(['spice-10', 'spice-5', 'spice-6', 'spice-7'], 7).g.ship === 1);
  check('R4.10 eight serpents go all the way round', four(['spice-10', 'amber-10', 'pearls-10', 'silk-10'], 5).g.ship === 5);
  check('sailTarget: the same sum, without a game', sailTarget(6, 3, { islandsPerSerpent: 1, islands: 8 }) === 1);
  const twin = four(['spice-1', 'spice-5', 'spice-6', 'spice-7'], 3); // island 4 -> island 5, both Pearls
  check('R4.10 a sail to a matching island keeps the trump cargo and is not counted as a change', twin.g.ship === 4 && trumpsOf(twin.g) === 'pearls' && twin.g.measures.sails === 1 && twin.g.measures.trumpChanges === 0 && /still trumps/.test(describeEvent(twin.ev.find((e) => e.type === 'sailed'))));
}
{
  // R4.16 auto-play and manual seats.
  const hands = () => [['spice-9', 'spice-8'], ['spice-2', 'amber-1'], ['amber-3', 'amber-4']];
  const g = position({ players: 3, hands: hands(), leader: 0 });
  const autos = play(g, 'spice-9').filter((e) => e.type === 'card-played' && e.auto);
  check('R4.16 a single legal card is played at once and marked auto', autos.length === 1 && autos[0].seat === 1 && g.toAct === 2);
  const m = position({ players: 3, hands: hands(), leader: 0 });
  m.manualSeats = [1];
  check('R4.16 a manual (learner) seat is left to click even a forced card', play(m, 'spice-9').filter((e) => e.auto).length === 0 && m.toAct === 1);
  check('auto: manualSeats must be real seats', throws(() => startGame({ seed: 1, players: 3, manualSeats: [7] })));
  const last = position({ players: 2, hands: [['spice-9'], ['amber-1']], leader: 0 });
  const ev3 = play(last, 'spice-9');
  check('R4.16 the last card of a voyage auto-plays (and the voyage ends in the same call)', ev3.some((e) => e.type === 'card-played' && e.auto && e.seat === 1) && ev3.some((e) => e.type === 'voyage-ended'));
}
// R4.7 / R4.10 over whole random games: the winner, the sail and the trumps of every trick, worked out again here.
for (const n of [2, 3, 4, 5]) {
  let why = ''; let tricks = 0; let trumpWins = 0; let golds = 0; let bare = 0; let back = 0;
  for (let k = 0; k < 8 && !why; k++) {
    const { state: g } = fullGame({ seed: `sail-${n}-${k}`, players: n, firstDealer: k % n });
    for (const h of g.handLog) {
      let ship = 0;
      const left = Array(8).fill(2); // cubes still on each island
      const want = { silver: Array(n).fill(0), gold: Array(n).fill(0) };
      for (const t of h.tricks) {
        tricks++;
        const cube = [null, 'gold', 'silver'][left[ship]];
        if (t.cube !== cube || t.island !== ship) why = `trick ${t.n}: cube ${t.cube} at ${t.island}, want ${cube} at ${ship}`;
        if (cube) { left[ship]--; want[cube][t.winner]++; }
        if (cube === 'gold') golds++;
        if (cube === 'gold' && t.n > 1 && h.tricks[t.n - 2].sail) back++;
        if (!cube) bare++;
        if (t.trumps !== h.ring[ship]) why = `trick ${t.n}: trumps ${t.trumps}, ship on ${h.ring[ship]}`;
        const num = (c) => Number(c.split('-')[1]);
        const pool = t.plays.some((p) => p.card.startsWith(`${t.trumps}-`)) ? t.trumps : t.plays[0].card.split('-')[0];
        const best = t.plays.filter((p) => p.card.startsWith(`${pool}-`)).sort((a, b) => num(b.card) - num(a.card))[0];
        if (best.seat !== t.winner) why = `trick ${t.n}: winner ${t.winner}, want ${best.seat}`;
        if (t.winningMode === 'trump') trumpWins++;
        const serp = t.plays.reduce((a, p) => a + (num(p.card) === 1 ? 1 : num(p.card) === 10 ? 2 : 0), 0);
        ship = (ship + serp) % 8;
        if ((t.sail ? t.sail.to : h.ring.length && t.sail === null ? ship : -1) !== ship || (t.sail === null) !== (serp === 0)) why = `trick ${t.n}: sail`;
      }
      if (!same(h.silverTaken, want.silver) || !same(h.goldTaken, want.gold) || h.scores.some((x, s) => x !== h.tricksWon[s] + want.silver[s] + 2 * want.gold[s] - h.serpentsTaken[s])) why = 'cubes or scores of the voyage';
      if (h.endIsland !== ship || h.startIsland !== 0) why = 'end island';
      if (h.setAside === 0 && h.endIsland !== 4) why = `all 12 serpents out: the ship must end opposite its start, not at ${h.endIsland}`;
      if (h.islandsSailed !== h.serpentsTaken.reduce((a, b) => a + b, 0) || h.sails !== h.tricks.filter((t) => t.sail).length) why = 'voyage counters';
    }
  }
  check(`R4.7 / R4.10 ${n}p: over 8 random games (${tricks} tricks, ${trumpWins} won by trumping in) every winner, cube, sail, trump cargo and score is right (${golds} golds, ${back} won on a return visit, ${bare} tricks with no cube)`, why === '' && trumpWins > 0 && golds > 0 && back > 0 && bare > 0, why);
}

// ---------- R5 scoring, R8.2 voyage end ----------
{
  // A hand-built two-card voyage: seat 0 wins a clean trick, seat 1 wins one with 3 serpents.
  const g = position({ players: 2, hands: [['spice-5', 'pearls-1'], ['spice-3', 'pearls-10']], leader: 0 });
  const ev = play(g, 'spice-5', 'pearls-1');
  check('R5.1 the voyage ends when the hands are empty', g.handLog.length === 1 && g.handLog[0].endReason === 'hands-empty' && g.handLog[0].tricksPlayed === 2);
  check('R5.2 +1 a trick, +1 a silver, +2 a gold, -1 a serpent, whoever played them: 1 + 1 = 2 and 1 + 2 - 3 = 0', same(g.handLog[0].scores, [2, 0]) && same(g.handLog[0].serpentsTaken, [0, 3]));
  const neg = position({ players: 2, hands: [['spice-5', 'pearls-1'], ['spice-3', 'pearls-10']], leader: 0, rules: { CUBES: 'none' } });
  play(neg, 'spice-5', 'pearls-1');
  check('R5.3 voyage scores and totals may be negative', neg.totals[1] === -2);
  const ve = ev.find((e) => e.type === 'voyage-ended');
  check('R5.7 the voyage-ended event carries the arithmetic: +tricks, +cubes, -serpents, = score, total', same(ve.lines[1], { tricks: 1, silver: 0, gold: 1, serpents: 3, trickScore: 1, cubeScore: 2, serpentScore: -3, score: 0, total: 0 }) && ve.trickPoints === 1 && ve.serpentPoints === -1);
  const i = types(ev).indexOf('voyage-ended');
  check('R8.2 order at the end: the last trick, then voyage-ended, then the next voyage-started and ring-laid', types(ev).slice(i, i + 3).join() === 'voyage-ended,voyage-started,ring-laid' && types(ev).lastIndexOf('trick-won') < i);
  const r = g.handLog[0];
  check('R5.6 the voyage record carries every field', ['tricksWon', 'serpentsTaken', 'silverTaken', 'goldTaken', 'cubeScores', 'scores', 'trumpsPlayed', 'trumpWins', 'discards', 'sails', 'islandsSailed', 'trumpChanges', 'startIsland', 'endIsland', 'dealer', 'firstLeader', 'setAside', 'endReason'].every((k) => k in r));
  check('R8.4 a returned state is never in voyageEnd: the next voyage is ready to play', g.phase === 'play' && g.handNo === 1);
}
{
  // R5.4 a trick holding only serpent cards still counts as a trick; R10.4 tricksWon x n = cards won.
  const g = position({ players: 2, hands: [['spice-10', 'pearls-2', 'pearls-4'], ['spice-1', 'pearls-3', 'pearls-5']], leader: 0 });
  play(g, 'spice-10');
  check('R5.4 a trick of serpent cards only counts (2 cards face up, 0 face down, 1 trick)', g.tricksWon[0] === 1 && g.serpentRows[0].length === 2 && g.wonPiles[0].length === 0 && g.serpentsTaken[0] === 3);
}
{
  // R5.5 sums over a full 4p voyage: tricks 10, serpents 12, scores -2 plus the cubes won.
  let ok = true;
  for (let i = 0; i < 40; i++) {
    const g = createGame({ seed: `sum${i}`, players: 4 });
    const rng = makeRng(i);
    while (g.handNo === 0) applyAction(g, rngPick(rng, getValidActions(g)));
    const h = g.handLog[0];
    if (h.tricksWon.reduce((a, b) => a + b, 0) !== 10 || h.serpentsTaken.reduce((a, b) => a + b, 0) !== 12 || h.scores.reduce((a, b) => a + b, 0) !== -2 + h.cubeScores.reduce((a, b) => a + b, 0)) ok = false;
  }
  check('R5.5 at 4 players every voyage: tricks sum to 10, serpents to 12, scores to -2 plus the cubes', ok);
}

// ---------- R6 game result and tiebreak ----------
{
  const mk = (totals, last) => ({ n: totals.length, totals, handLog: [{ scores: last }], measures: { tricks: 9 } });
  const r1 = gameResult(mk([10, 7, 4], [3, 2, 1]));
  check('R6.1 the top total wins, margin to the next', same(r1.winners, [0]) && !r1.shared && !r1.tiebreakUsed && r1.margin === 3 && r1.winningScore === 10);
  const r2 = gameResult(mk([10, 10, 4], [2, 5, 1]));
  check('R6.2 a tied total goes to the most points in the final voyage', same(r2.winners, [1]) && r2.tiebreakUsed && same(r2.tiedOnTotal, [0, 1]) && r2.margin === 0);
  const r3 = gameResult(mk([10, 10, 4], [4, 4, 1]));
  check('R6.2 still level is a shared win', same(r3.winners, [0, 1]) && r3.shared && !r3.tiebreakUsed);
  const r4 = gameResult(mk([3, 3, 3, 9], [2, 2, 0, 5]));
  check('R6.3 three tie but one leads: only the top total is compared', same(r4.winners, [3]) && !r4.tiebreakUsed);
  const r5 = gameResult(mk([4, 4, 4, 1], [2, 2, 0, 7]));
  check('R6.3 three tie on the top total; two score 2 in the final voyage and share the win', same(r5.winners, [0, 1]) && r5.shared && r5.tiebreakUsed && same(r5.tiedOnTotal, [0, 1, 2]));
  const r6 = gameResult(mk([-3, 2, 2, -9], [1, 0, 2, -4]));
  check('R6.5 the rule book example: Charles and Jean tie on 2, Jean scored 2 in the final voyage to Charles\'s 0: Jean wins', same(r6.winners, [2]) && r6.tiebreakUsed);
  check('R6.4 ranking by total then final voyage; equal on both = equal rank', same(r5.ranking.map((r) => r.seat), [0, 1, 2, 3]) && same(r5.ranking.map((r) => r.rank), [1, 1, 3, 4]));
  const r7 = gameResult(mk([-5, -2, -2], [-1, -3, -1]));
  check('R5.3 / R6.2 negative totals: highest (closest to zero) wins, tiebreak on the final voyage', same(r7.winners, [2]) && r7.tiebreakUsed);
  // A real game whose final voyage decides a tie.
  let found = false;
  for (let i = 0; i < 400 && !found; i++) {
    const { state } = fullGame({ seed: `tb${i}`, players: 3 });
    if (state.result.tiebreakUsed) {
      const last = state.handLog[state.handLog.length - 1].scores;
      found = state.result.winners.every((s) => last[s] === Math.max(...state.result.tiedOnTotal.map((x) => last[x])));
    }
  }
  check('R6.2 in a played game the final voyage separates a tie on the top total', found);
}

// ---------- R9 the player view ----------
{
  const { state: g } = startGame({ seed: 'view', players: 2, firstDealer: 1 });
  const v0 = viewFor(g, 0);
  check('R9.1 / R9.2 own hand only, counts for everyone; no other hand, no rng, no set-aside', same(v0.hand, g.hands[0]) && same(v0.handCounts, [13, 13]) && !('hands' in v0) && !('rng' in v0) && !('setAside' in v0) && !('deals' in v0));
  check('R9.7 at 2 players only the set-aside COUNT (14) is shown', v0.setAsideCount === 14 && g.setAside.every((c) => !JSON.stringify(v0).includes(`"${c}"`)));
  check('R9.3 the ring is public from the start', same(v0.ring, g.ring) && v0.islandFaces.length === 8);
  check('view: plain JSON, a fresh copy', same(roundTrip(v0), v0) && (() => { v0.hand.pop(); v0.totals[0] = 99; return g.hands[0].length === 13 && g.totals[0] !== 99; })());
  check('view: a bad seat is refused', throws(() => viewFor(g, 9)));
  const rng = makeRng(4);
  while (g.phase !== 'over') applyAction(g, rngPick(rng, getValidActions(g)));
  const vEnd = viewFor(g, 1);
  check('R9.7 the set-aside is never revealed, not after the game either', !('setAside' in vEnd) && vEnd.setAsideCount === 14 && vEnd.handLog.every((h) => h.setAside === 14 && !('setAsideCards' in h))
    && g.setAside.every((c) => !JSON.stringify(vEnd.handLog[vEnd.handLog.length - 1].tricks).includes(`"${c}"`)));
}
{
  const g = position({ hands: [['spice-4', 'pearls-2', 'pearls-3'], ['spice-7', 'silk-3', 'silk-4'], ['amber-10', 'silk-2', 'amber-4'], ['silk-5', 'silk-8', 'amber-5']], leader: 0 });
  play(g, 'spice-4', 'amber-10');
  const v = viewFor(g, 3);
  check('R9.4 the current trick: plays in order, the led cargo, the trumps', v.trick.ledSuit === 'spice' && v.trick.trumps === 'silk' && same(v.trick.plays.map((p) => p.card), ['spice-4', 'spice-7', 'amber-10']));
  check('legal actions from the view equal getValidActions for the actor, empty for others', same(legalActionsFromView(v), getValidActions(g)) && legalActionsFromView(viewFor(g, 0)).length === 0);
  play(g, 'silk-5');
  const v2 = viewFor(g, 0);
  check('R9.5 face-up serpent rows are public with counts', same(v2.serpentRows[3], ['amber-10']) && v2.serpentsTaken[3] === 2);
  check('R9.6 trick counts public; face-down piles as counts only', same(v2.tricksWon, [0, 0, 0, 1]) && same(v2.wonPileCounts, [0, 0, 0, 3]) && !('wonPiles' in v2));
  check('R9.8 the trick log is public (completed tricks this voyage), with the sail', v2.tricks.length === 1 && v2.tricks[0].winner === 3 && same(v2.tricks[0].sail, { from: 0, to: 2, islands: 2 }) && v2.ship === 2 && v2.trumps === 'amber');
  const voids = shownVoids(v2);
  check('R9.9 a trump or a discard on another cargo\'s lead shows a void in the led cargo, and nothing more', same(voids[3], ['spice']) && same(voids[2], ['spice']) && voids[0].length === 0 && voids[1].length === 0);
  check('unknown: the viewer cannot place other hands or the set-aside', unknownCards(v2).length === 40 - (2 + 4) && !unknownCards(v2).includes('amber-10'));
}

// ---------- determinised worlds ----------
{
  for (const n of [2, 3, 5]) {
    const g = createGame({ seed: 21 + n, players: n });
    const rng = makeRng(`det${n}`);
    const prng = makeRng(`p${n}`);
    let ok = true; let voidOk = true; let steps = 0; let why = '';
    while (g.toAct !== null && g.handNo < 2 && steps < 400) {
      const seat = g.toAct;
      const v = viewFor(g, seat);
      const w = determinise(v, rng);
      const c = conservation(w);
      if (!c.ok) { ok = false; why = why || c.problem; }
      if (!same(w.hands[seat], g.hands[seat]) || !w.hands.every((h, s) => h.length === g.hands[s].length) || w.setAside.length !== g.setAside.length) { ok = false; why = why || 'sizes'; }
      if (!same(w.serpentRows, g.serpentRows) || w.ship !== g.ship || !same(w.cubes, g.cubes) || !same(w.cubesTaken, g.cubesTaken) || !same(w.ring, g.ring) || !same(getValidActions(w), getValidActions(g))) { ok = false; why = why || 'public state'; }
      const sv = shownVoids(v);
      for (let s = 0; s < n; s++) if (s !== seat && w.hands[s].some((card) => sv[s].includes(card.slice(0, card.indexOf('-'))))) voidOk = false;
      if (!same(roundTrip(w), w)) ok = false;
      const copy = roundTrip(w);
      let guard = 0;
      while (copy.toAct !== null && guard++ < 600) applyAction(copy, getValidActions(copy)[0], { silent: true });
      if (copy.phase !== 'over') { ok = false; why = why || 'did not play out'; }
      applyAction(g, rngPick(prng, getValidActions(g)), { silent: true });
      steps++;
    }
    check(`determinise ${n}p: every world holds all 40 cards once, keeps the viewer's hand, the public state and the counts, and plays out`, ok, `${steps} worlds ${why}`);
    check(`determinise ${n}p: no hand holds a cargo its owner has shown it lacks`, voidOk);
  }
  const pool = ['spice-1', 'spice-2', 'amber-1', 'amber-2', 'pearls-1', 'pearls-2'];
  const dealt = dealRespectingVoids(pool, [0, 2, 2], [new Set(), new Set(['spice']), new Set(['amber'])], makeRng(1), [1, 2]);
  check('dealRespectingVoids: honours voids and returns the rest as leftover', dealt.hands[1].every((c) => !c.startsWith('spice')) && dealt.hands[2].every((c) => !c.startsWith('amber')) && dealt.leftover.length === 2);
}

// ---------- R13.1 TWINS=apart ----------
{
  let twins = 0; let short = 0; const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const g = createGame({ seed: `apart${i}`, players: 3, rules: { TWINS: 'apart' } });
    if (hasTwins(g.ring)) twins++;
    if (!SUITS.every((s) => g.ring.filter((x) => x === s).length === 2)) short++;
    seen.add(g.ring.join());
  }
  check('R13.1 no matching islands are ever neighbours (island 8 and island 1 included), and rings still vary', twins === 0 && short === 0 && seen.size > 100, `${twins} twins, ${seen.size} rings`);
  check('hasTwins looks round the corner', hasTwins(['silk', 'spice', 'amber', 'pearls', 'spice', 'amber', 'pearls', 'silk']) && !hasTwins(['silk', 'spice', 'amber', 'pearls', 'silk', 'spice', 'amber', 'pearls']));
  const { state } = fullGame({ seed: 'apart', players: 4, rules: { TWINS: 'apart' } });
  check('R13.1 every voyage of the game has such a ring; a one-island sail always changes trumps', state.handLog.every((h) => !hasTwins(h.ring) && h.tricks.every((t) => !t.sail || t.sail.islands !== 1 || h.ring[t.sail.from] !== h.ring[t.sail.to])));
}

// ---------- R13.2 VOYAGES=four ----------
{
  const g3 = fullGame({ seed: 'v4-3', players: 3, firstDealer: 1, rules: { VOYAGES: 'four' } }).state;
  check('R13.2 3 players play 4 voyages; the first dealer deals twice', g3.handLog.length === 4 && same(g3.handLog.map((h) => h.dealer), [1, 2, 0, 1]));
  const g5 = fullGame({ seed: 'v4-5', players: 5, firstDealer: 2, rules: { VOYAGES: 'four' } }).state;
  check('R13.2 5 players play 4 voyages; the player on the first dealer\'s right never deals', g5.handLog.length === 4 && same(g5.handLog.map((h) => h.dealer), [2, 3, 4, 0]) && !g5.handLog.some((h) => h.dealer === 1));
  check('R13.2 the tiebreak is still the final voyage', same(g5.result.lastHand, g5.handLog[3].scores));
}

// ---------- R13.3 SCORING=serpents ----------
{
  const g = position({ players: 2, hands: [['spice-5', 'pearls-1'], ['spice-3', 'pearls-10']], leader: 0, rules: { SCORING: 'serpents', CUBES: 'none' } });
  const ev = play(g, 'spice-5', 'pearls-1');
  check('R13.3 a voyage scores -1 per serpent and nothing for tricks', same(g.handLog[0].scores, [0, -3]) && g.handLog[0].trickPoints === 0 && same(g.handLog[0].tricksWon, [1, 1]));
  check('R13.3 the reckoning still shows the tricks, scored 0', same(ev.find((e) => e.type === 'voyage-ended').lines[0], { tricks: 1, silver: 0, gold: 0, serpents: 0, trickScore: 0, cubeScore: 0, serpentScore: 0, score: 0, total: 0 }));
  const { state } = fullGame({ seed: 'ss', players: 4, rules: { SCORING: 'serpents', CUBES: 'none' } });
  check('R13.3 with no cubes, totals are never positive; every voyage sums to -12 at 4 players', state.totals.every((t) => t <= 0) && state.handLog.every((h) => h.scores.reduce((a, b) => a + b, 0) === -12));
}

// ---------- constants for the simulator ----------
{
  const saved = { ...CONSTANTS.SERPENTS_BY_NUMBER };
  CONSTANTS.SERPENTS_BY_NUMBER = { 5: 3 };
  const g = createGame({ seed: 1, players: 4 });
  CONSTANTS.SERPENTS_BY_NUMBER = saved;
  check('serpent values come from CONSTANTS at createGame (simulator --const); a running game keeps its own', g.params.serpentsInDeck === 12 && same(g.params.serpentsByNumber, { 5: 3 }) && cardSerpents('spice-5', g.params) === 3 && cardSerpents('spice-10', g.params) === 0
    && same(createGame({ seed: 1, players: 4 }).params.serpentsByNumber, { 1: 1, 10: 2 }));
}

// ---------- events and describe ----------
{
  const { state: g, events } = startGame({ seed: 'desc', players: 3, firstDealer: 0 });
  const names = ['You', 'Sam', 'Ann'];
  const rng = makeRng(1);
  const all = [...events];
  while (g.phase !== 'over') all.push(...applyAction(g, rngPick(rng, getValidActions(g))));
  const lines = all.map((e) => describeEvent(e, names)).filter(Boolean);
  check('describe: every event type has a line ', new Set(all.filter((e) => describeEvent(e, names)).map((e) => e.type)).size === 10);
  check('describe: lines read as English, second person for You', lines.some((l) => /^You (lead|follow|discard|win)/.test(l)) && lines.some((l) => /^Sam (leads|follows|discards|wins)/.test(l)));
  check('describe: no line has undefined, NaN or [object]', lines.every((l) => !/undefined|NaN|\[object/.test(l)));
  check('R4.17 every play event carries its mode and the trumps', all.filter((e) => e.type === 'card-played').every((e) => ['lead', 'follow', 'trump', 'discard'].includes(e.mode) && SUITS.includes(e.trumps)));
  check('R4.17 every sail carries from, to and the islands sailed', all.filter((e) => e.type === 'sailed').every((e) => e.islands > 0 && e.to === (e.from + e.islands) % 8 && SUITS.includes(e.toCargo)));
  check('describe: a trump is named as one, and so is the new trump cargo', lines.some((l) => /trumps? with /.test(l)) && lines.some((l) => /^Sinbad sails \d islands?, from island \d \(\w+\) to island \d \(\w+\): \w+ is (trumps now|still trumps)\.$/.test(l)));
  check('describe: a cube, what it scores, and the one it uncovers', lines.some((l) => /^(You take|\w+ takes) the silver cube from island \d \(\+1\)\. That uncovers the gold\.$/.test(l)) && lines.some((l) => /the gold chest from island \d \(\+2\)\.$/.test(l)));
  const go = all[all.length - 1];
  check('game-over carries the ranking, the tiebreak flag and the shared flag', go.type === 'game-over' && Array.isArray(go.ranking) && typeof go.tiebreakUsed === 'boolean' && typeof go.shared === 'boolean');
}

done();
