// rules.js - constants and the VARIANTS table. Data only, plus resolveVariants(), rulesCode()
// and deriveParams().
//
// The Voyages of Sinbad (the numbered rules R1 - R15).
// 40 cargo cards: four cargoes x 1-10. Serpents on every 1 (one) and every 10 (two). A ring of 8
// islands (two per cargo) and ONE ship, Sinbad's: the cargo of his island is trumps. Follow the led
// cargo if you can; if not, play anything. The highest trump wins, else the highest card of the led
// cargo. Every island starts with a gold chest and a silver cube inside it (cubes in the code): the winner takes the top one
// of Sinbad's island, and only then does the ship sail, clockwise, one island for every serpent in the trick.
// +1 per trick, +1 per silver cube, +2 per gold chest, -1 per serpent taken.
//
// Vocabulary in code: a "suit" is a CARGO (SUITS = CARGOES), a "hand" in the shared plumbing
// (state.handNo, state.handLog, params.handsPerGame) is a VOYAGE. Events use voyage names.
//
// Every playtest switch (the Playtest switches) is a row of VARIANTS. A game stores its
// resolved switch values at `state.rules` (plain JSON) and the numbers they imply at
// `state.params`, both fixed at createGame. Logic reads `state.rules` / `state.params`, never these
// tables.
//
// CONSTANTS and DEFAULT_RULES are exported OBJECTS (not bare numbers) so a simulator probe
// can change a value at runtime (`--const.X=Y`) and every NEW game picks it up.
//
// A value that is declared but not in `implemented` makes resolveVariants throw, so nothing
// silently plays the default.

/** R1.8: the cargoes in code order (the print sheet order; also the sort order of a hand). */
export const SUITS = ['pearls', 'silk', 'spice', 'amber'];
/** The same list under the game's own word. */
export const CARGOES = SUITS;

/** Every card kind in display / sort order. */
export const SUIT_ORDER = [...SUITS];

export const SUIT_NAMES = { pearls: 'Pearls', silk: 'Silk', spice: 'Spice', amber: 'Amber' };

/** A shape per cargo, for colour-blind play and the text-chip card faces. */
export const SUIT_ICONS = { pearls: 'circle', silk: 'square', spice: 'triangle', amber: 'diamond' };

/** R1.1 the printed colours (Pearls blue, Silk green, Spice red, Amber yellow). */
export const SUIT_COLOURS = { pearls: 'blue', silk: 'green', spice: 'red', amber: 'yellow' };

/** Tunable numbers (R14). Mutable on purpose: see header. */
export const CONSTANTS = {
  RANK_MIN: 1,
  RANK_MAX: 10,
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 5,
  /** R3.2 cards dealt to each player. */
  HAND_SIZE_BY_COUNT: { 2: 13, 3: 13, 4: 10, 5: 8 },
  /** R2.1 voyages in a game (VOYAGES=four: 4 at every count). */
  VOYAGES_BY_COUNT: { 2: 4, 3: 3, 4: 4, 5: 5 },
  /** R1.2 serpents per card number (others carry none): 12 in the deck. Simulator-only override (R13.6). */
  SERPENTS_BY_NUMBER: { 1: 1, 10: 2 },
  /** R5.2 points per trick won (SCORING=serpents: 0). */
  TRICK_POINTS: 1,
  /** R5.2 points per serpent taken. */
  SERPENT_POINTS: -1,
  /** R5.2 points per cube, by kind. */
  CUBE_POINTS: { silver: 1, gold: 2 },
  /** R1.4 islands per cargo in the ring (8 islands). */
  ISLANDS_PER_CARGO: 2,
  /** R4.10 islands the ship sails for each serpent in the trick. */
  ISLANDS_PER_SERPENT: 1,
};

/**
 * @typedef {object} VariantDef
 * @property {string} id            V1 ... Vn
 * @property {string} name          constant name, used as the key in a rules object
 * @property {string} code          short code for rules_code
 * @property {string[]} values      every allowed value (strings)
 * @property {string[]} implemented values this engine plays; others throw
 * @property {string} default       the standard-rules value
 * @property {string} rule          rule numbers it touches
 * @property {string} label         short label for a settings panel
 * @property {object} valueLabels   value -> short label for a settings panel
 * @property {string} description   one-sentence rule text
 * @property {number[]} [onlyFor]   player counts at which the switch has any effect
 */

/**
 * The Playtest rules (the Playtest switches). The panel on the setup page, the stats
 * filter, the CSV columns and rules_code are all generated from this table. Order is the fixed
 * rules code order: twins, voyages, scoring, cubes.
 * @type {VariantDef[]}
 */
export const VARIANTS = [
  { id: 'V1', name: 'TWINS', code: 'twins', values: ['any', 'apart'], implemented: ['any', 'apart'],
    default: 'any', rule: 'R3.1, R13.1', label: 'Matching islands',
    valueLabels: { any: 'May be neighbours', apart: 'Never neighbours' },
    description: 'Apart: the ring is laid so that two islands of one cargo are never next to each other, so every sail of one island changes the trump cargo.' },
  { id: 'V2', name: 'VOYAGES', code: 'voyages', values: ['players', 'four'], implemented: ['players', 'four'],
    default: 'players', rule: 'R2.1, R13.2', label: 'Voyages',
    valueLabels: { players: 'One per player (4 at 2 players)', four: 'Four at every count' },
    description: 'Four: the game lasts four voyages at every player count; the deal still passes left each voyage.' },
  { id: 'V3', name: 'SCORING', code: 'scoring', values: ['tricks', 'serpents'], implemented: ['tricks', 'serpents'],
    default: 'tricks', rule: 'R5.2, R13.3', label: 'Scoring',
    valueLabels: { tricks: '+1 a trick', serpents: 'Tricks score nothing' },
    description: 'Tricks score nothing: a voyage scores only its treasure and -1 for each serpent on your face-up cards.' },
  { id: 'V4', name: 'CUBES', code: 'cubes', values: ['silver', 'gold', 'none'], implemented: ['silver', 'gold', 'none'],
    default: 'silver', rule: 'R3.6, R4.9, R13.4', label: 'Treasure',
    valueLabels: { silver: 'Silver first', gold: 'Gold first', none: 'No treasure' },
    description: 'Gold first: the gold chest of an island is won before its silver cube. No treasure: the islands only set trumps.' },
];

/** R3.6 the cubes each island starts with, bottom first, by CUBES value. */
const CUBE_STACKS = { silver: ['gold', 'silver'], gold: ['silver', 'gold'], none: [] };

/** Standard-rules values by name. Mutable on purpose (runtime probes); see header. */
export const DEFAULT_RULES = Object.fromEntries(VARIANTS.map((v) => [v.name, v.default]));

/**
 * Merges overrides onto DEFAULT_RULES and validates the result.
 * Numbers are accepted (a switch value 2 -> '2'). Throws on an unknown name, a value that is not
 * allowed, or a value that is not implemented.
 * @param {object} [overrides]  e.g. { TWINS: 'apart' }
 * @param {VariantDef[]} [table] for tests only
 * @returns {object} plain JSON rules object, every name present
 */
export function resolveVariants(overrides = {}, table = VARIANTS) {
  const byName = new Map(table.map((v) => [v.name, v]));
  for (const key of Object.keys(overrides || {})) {
    if (!byName.has(key)) {
      throw new Error(`Unknown rule "${key}". Known rules: ${table.map((v) => v.name).join(', ')}`);
    }
  }
  const defaults = table === VARIANTS ? DEFAULT_RULES : Object.fromEntries(table.map((v) => [v.name, v.default]));
  const rules = {};
  for (const def of table) {
    let value = overrides && Object.prototype.hasOwnProperty.call(overrides, def.name) ? overrides[def.name] : defaults[def.name];
    if (typeof value === 'number') value = String(value);
    if (!def.values.includes(value)) {
      throw new Error(`${def.name} must be one of ${def.values.join(', ')}, got ${JSON.stringify(value)}`);
    }
    if (!def.implemented.includes(value)) {
      throw new Error(`${def.name} = ${JSON.stringify(value)} is not implemented in the web engine`);
    }
    rules[def.name] = value;
  }
  return rules;
}

/**
 * The short rules code for stats and analytics (R13): 'std' when every switch is at its
 * default; otherwise the non-default values as `code-value` joined with '+', in table order, e.g.
 * 'twins-apart+scoring-serpents'. The rules list every non-default switch whatever the player count
 * (VOYAGES=four is listed at 2 and 4 players too, where it changes nothing), so no switch has
 * `onlyFor`; `n` is accepted for the shared interface and ignored unless a row has `onlyFor`.
 * @param {object} rules  a resolved rules object
 * @param {number} [n]    player count
 */
export function rulesCode(rules, n) {
  const parts = [];
  for (const def of VARIANTS) {
    if (n !== undefined && def.onlyFor && !def.onlyFor.includes(n)) continue;
    if (rules[def.name] !== def.default) parts.push(`${def.code}-${rules[def.name]}`);
  }
  return parts.length ? parts.join('+') : 'std';
}

/**
 * The numbers a rules object implies at player count n, read from CONSTANTS now (stored at
 * state.params by createGame, so a running game never sees a later --const change).
 * @returns {{ n:number, handSize:number, handsPerGame:number, deckSize:number, dealt:number,
 *   out:number, setAside:number, islands:number, trickPoints:number, serpentPoints:number,
 *   cubeStack:string[], cubePoints:object, serpentsByNumber:object, islandsPerSerpent:number, serpentsInDeck:number }}
 */
export function deriveParams(rules, n) {
  if (!Number.isInteger(n) || n < CONSTANTS.MIN_PLAYERS || n > CONSTANTS.MAX_PLAYERS) {
    throw new Error(`This game needs ${CONSTANTS.MIN_PLAYERS} to ${CONSTANTS.MAX_PLAYERS} players, got ${n}`);
  }
  const handSize = CONSTANTS.HAND_SIZE_BY_COUNT[n];
  const per = CONSTANTS.RANK_MAX - CONSTANTS.RANK_MIN + 1;
  const deckSize = SUITS.length * per;
  const dealt = n * handSize;
  if (dealt > deckSize || dealt < 0) throw new Error(`Hand size ${handSize} x ${n} players does not fit the deck`);
  const serpentsByNumber = {};
  for (const [k, v] of Object.entries(CONSTANTS.SERPENTS_BY_NUMBER)) {
    if (Number(v)) serpentsByNumber[String(k)] = Number(v);
  }
  let serpentsInDeck = 0;
  for (let r = CONSTANTS.RANK_MIN; r <= CONSTANTS.RANK_MAX; r++) serpentsInDeck += SUITS.length * (serpentsByNumber[String(r)] || 0);
  return {
    n,
    handSize,
    handsPerGame: rules.VOYAGES === 'four' ? 4 : CONSTANTS.VOYAGES_BY_COUNT[n], // R2.1, R13.2
    deckSize,
    dealt,
    out: deckSize - dealt, // the set-aside count (R3.2): 14 / 1 / 0 / 0
    setAside: deckSize - dealt,
    islands: SUITS.length * CONSTANTS.ISLANDS_PER_CARGO, // 8
    trickPoints: rules.SCORING === 'serpents' ? 0 : CONSTANTS.TRICK_POINTS, // R5.2, R13.3
    serpentPoints: CONSTANTS.SERPENT_POINTS,
    cubeStack: [...CUBE_STACKS[rules.CUBES]], // R3.6, bottom first
    cubePoints: { ...CONSTANTS.CUBE_POINTS }, // R5.2
    serpentsByNumber,
    serpentsInDeck,
    islandsPerSerpent: CONSTANTS.ISLANDS_PER_SERPENT,
  };
}
