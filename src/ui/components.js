// components.js - HTML string builders for the game screen: the ring of islands with Sinbad's ship on it and
// the trumps in the middle, the seats with their live score arithmetic, the trick, the hand and its callout,
// the score pad, the log and the overlays (pass-and-play cover, the reckoning at the end of a voyage, the end
// of the game). Pure string functions of a view-model `vm` built in main.js; no DOM access, no game logic
// (the engine is asked, never re-derived).
//
// vm = { board, names, types, humanSeats, me, shown, hand, reasons, hints, myTurn, view,
//        ui, log, state (read-only: handLog, result, params), frame (the playback frame or null) }
// `vm.shown` is the seat whose hand is on screen (the viewer, "you"); null when no hand is shown.

import { SUIT_NAMES, cardSuit, cardName, cardSerpents, trickWinner, trickSerpents, sailTarget, prizeOf } from '../engine/index.js';
import { esc, img, cardImg, cardBackImg, badgeImg, avatarId, islandImg, shipImg, cubeSvg, cubeStackSvg } from './assets.js';
import { turnPrompt, waitingText, winnerBanner, tiebreakText, playSituation, situationText, serpentsText, signed } from './text.js';

export { esc };

const youName = (n) => n === 'You';
/** '2 silver, 1 gold' / 'no treasure'. */
const cubesText = (silver, gold) => [silver ? `${silver} silver` : '', gold ? `${gold} gold` : ''].filter(Boolean).join(', ') || 'no treasure';
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

export function typeLabel(type) {
  if (type === 'human') return 'Human';
  return `${type.charAt(0).toUpperCase()}${type.slice(1)} bot`;
}

function badge(vm, s) {
  const t = vm.types[s];
  return `<span class="badge badge--${t === 'human' ? 'human' : 'bot'}">${esc(typeLabel(t))}</span>`;
}

function avatar(s, cls = 'seat__avatar') {
  return img(avatarId(s), { cls, alt: '', label: '', w: 96, h: 96, fallback: `<span class="${esc(cls)} avatar-chip avatar-chip--${(s % 5) + 1}" aria-hidden="true">${s + 1}</span>` });
}

// ---------- the ring ----------

// The ring is laid out in percentages of its stage, island 1 at the top and the rest clockwise, so the stage's
// aspect ratio (CSS) turns the circle into an oval on a wide screen and keeps it round on a phone.
const RX = 38;
const RY = 38;
const polar = (deg, rx = RX, ry = RY) => {
  const t = (deg * Math.PI) / 180;
  return { x: +(50 + rx * Math.sin(t)).toFixed(2), y: +(50 - ry * Math.cos(t)).toFixed(2) };
};

/** One chevron per gap between islands, pointing clockwise. */
function arrowsHtml(n) {
  let out = '';
  for (let k = 0; k < n; k++) {
    const deg = ((k + 0.5) * 360) / n;
    const p = polar(deg, 31, 31); // just inside the islands, on the dashed track
    out += `<span class="ring__arrow" style="left:${p.x}%;top:${p.y}%;--rot:${deg.toFixed(1)}deg" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 4l10 8-10 8" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
  }
  return out;
}

const CUBE_NAMES = { silver: 'Silver', gold: 'Gold' };
const TREASURE = { silver: 'silver cube', gold: 'gold chest' };

/** The cube the trick is for, with what it scores: "[cube] Silver +1", or "Nothing". */
function prizeHtml(b) {
  const k = prizeOf(b);
  return k ? `${cubeSvg(k, 'prize__cube')}<b>${CUBE_NAMES[k]}</b> <span class="prize__pts">+${b.cubePoints[k]}</span>` : '<b>Nothing</b>';
}

/** The cubes on an island, for a screen reader. */
const cubesLabel = (stack) => (stack.length === 2 ? ' A gold chest with a silver cube inside.' : stack.length ? ` A ${TREASURE[stack[0]]}.` : ' No treasure left.');

function ringCentreHtml(vm) {
  const b = vm.board;
  let big;
  let small;
  if (b.phase === 'over') { big = 'Game over'; small = ''; }
  else {
    const t = b.trick;
    const n = t ? t.n : b.trickNo + 1;
    const cargo = b.ring[b.ship];
    big = `<span class="ring__trumps" data-cargo="${cargo}">${badgeImg(cargo, 'ring__badge')}${esc(SUIT_NAMES[cargo])}</span>`;
    small = `Trick ${Math.min(n, b.handSize)} of ${b.handSize}`;
  }
  return `<div class="ring__centre">${b.phase === 'over' ? '' : '<span class="ring__label">Trumps</span>'}<b class="ring__big">${big}</b>${b.phase === 'over' || !b.cubesOn ? '' : `<span class="ring__prize" data-prize="${prizeOf(b) || 'none'}">${prizeHtml(b)}</span>`}<span class="ring__small">${small}</span></div>`;
}

/** Serpents in the trick on the table, and the island they would take Sinbad to (null with no trick or none). */
function landing(vm) {
  const b = vm.board;
  if (!b.trick || !b.trick.plays.length) return null;
  const serpents = trickSerpents(b.trick.plays, vm.state.params);
  return serpents ? { serpents, island: sailTarget(b.ship, serpents, vm.state.params) } : null;
}

/** How many islands ahead of the ship carry a "this many serpents" mark. */
const MARKS_AHEAD = 4;

/** The 8 islands clockwise, Sinbad's ship on one of them; the next few say how many serpents would bring him there. */
export function ringHtml(vm) {
  const b = vm.board;
  const over = b.phase === 'over';
  const land = over ? null : landing(vm);
  const items = b.ring.map((cargo, i) => {
    const p = polar((i * 360) / b.ring.length);
    const here = i === b.ship;
    const ahead = (i - b.ship + b.ring.length) % b.ring.length;
    const isLanding = !!land && land.island === i && !here;
    const cls = ['isle', `isle--${cargo}`];
    if (here) cls.push('is-trumps');
    if (isLanding) cls.push('is-landing');
    let label = `Island ${i + 1}, ${SUIT_NAMES[cargo]}.`;
    if (here) label += over ? ' Sinbad is here.' : ` Sinbad is here: ${SUIT_NAMES[cargo]} is trumps.`;
    else if (!over) label += ` ${serpentsText(ahead)} would bring Sinbad here.${isLanding ? ' As the trick stands, he sails here next.' : ''}`;
    if (b.cubesOn) label += cubesLabel(b.cubes[i]);
    const mark = !here && !over && (ahead <= MARKS_AHEAD || isLanding)
      ? `<span class="isle__need" title="${esc(`${serpentsText(ahead)} in the trick would bring Sinbad here`)}" aria-hidden="true">${ahead}${img('serpent-black', { cls: 'isle__serpent', alt: '', label: '', w: 18, h: 18, fallback: '&#167;' })}</span>` : '';
    const inner = `${islandImg(b.islandFaces[i], 'isle__img')}
        <span class="isle__num" aria-hidden="true">${i + 1}</span>
        ${mark}
        ${cubeStackSvg(b.cubes[i], 'isle__cubes')}
        <span class="isle__ships">${here ? `<span class="pawn" id="ship">${shipImg('pawn__img')}</span>` : ''}</span>
        <span class="isle__cargo" aria-hidden="true">${badgeImg(cargo, 'isle__badge')}<b>${esc(SUIT_NAMES[cargo])}</b></span>
        ${isLanding ? '<span class="isle__go" aria-hidden="true">Next?</span>' : ''}`;
    return `<li class="ring__isle" data-island="${i}" style="left:${p.x}%;top:${p.y}%"><div class="${cls.join(' ')}" role="group" aria-label="${esc(label)}">${inner}</div></li>`;
  }).join('');
  let caption = 'The number on an island is how many serpents would bring Sinbad there.';
  let sailing = false;
  if (vm.frame && vm.frame.kind === 'sail' && vm.frame.log) { caption = vm.frame.log; sailing = true; }
  else if (over) caption = '';
  else if (land) caption = `${serpentsText(land.serpents)} in the trick: Sinbad ${b.trick.done ? 'sails' : 'would sail'} to island ${land.island + 1} (${SUIT_NAMES[b.ring[land.island]]})${b.trick.done ? '' : ' as it stands'}${b.cubesOn ? `. Next prize: ${b.cubes[land.island].length ? `a ${prizeOf({ cubes: b.cubes, ship: land.island })}` : 'nothing'}` : ''}.`;
  return `<div class="ring${b.fx && b.fx.ring ? ' is-fresh' : ''}" aria-label="The ring of eight islands, clockwise from island 1">
    <div class="ring__stage"><span class="ring__track" aria-hidden="true"></span>${arrowsHtml(b.ring.length)}${ringCentreHtml(vm)}<ol class="ring__list">${items}</ol></div>
    <p class="ring__caption${sailing ? ' is-sail' : ''}" id="ring-caption">${esc(caption)}</p></div>`;
}

// ---------- seats ----------

export function seatHtml(vm, s) {
  const b = vm.board;
  const name = vm.names[s];
  const toAct = b.toAct === s && b.phase !== 'over';
  const tags = [];
  if (b.phase !== 'over' && b.dealer === s) tags.push('<span class="tag tag--dealer" title="Dealer this voyage">Dealer</span>');
  if (b.phase === 'play' && ((b.trick && b.trick.leader === s) || (!b.trick && b.toAct === s))) tags.push('<span class="tag tag--leader" title="Leads this trick">Leads</span>');
  if (toAct) tags.push(`<span class="tag tag--turn">${vm.types[s] === 'human' && vm.humanSeats.length === 1 ? 'Your turn' : 'To play'}</span>`);
  const cards = b.handCounts[s];
  const winning = b.trick && b.trick.winner === s;
  const row = b.serpentRows[s].map((c) => cardImg(c, { cls: 'seat__serpentcard', alt: cardName(c) })).join('');
  const t = b.tricksWon[s];
  const sp = b.serpentsTaken[s];
  const trickScore = t * b.trickPoints;
  const serpentScore = sp * b.serpentPoints;
  const cubes = b.cubesTaken[s];
  const cubeScore = cubes.reduce((a, k) => a + b.cubePoints[k], 0);
  const cubeWords = cubesText(cubes.filter((k) => k === 'silver').length, cubes.filter((k) => k === 'gold').length);
  const voyagePts = trickScore + cubeScore + serpentScore;
  const minus = (n) => signed(n); // 0 shows as 0, never -0
  return `<article class="seat${toAct ? ' is-turn' : ''}${winning ? ' is-winning' : ''}${vm.shown === s ? ' is-you' : ''}" data-seat="${s}" aria-label="${esc(name)}">
    <header class="seat__head">
      ${avatar(s)}
      <div class="seat__id"><b class="seat__name">${esc(name)}</b>${badge(vm, s)}</div>
      <div class="seat__cards" title="Cards in hand" aria-label="${plural(cards, 'card', 'cards')} in hand"><b class="seat__cardsnum" data-cards="${s}">${cards}</b><small>in hand</small></div>
    </header>
    <div class="seat__tags">${tags.join('')}</div>
    <div class="calc${b.cubesOn ? ' calc--cubes' : ''}" role="group" aria-label="${esc(`${name}, this voyage so far: ${plural(t, 'trick', 'tricks')}, ${b.cubesOn ? `${cubeWords}, ` : ''}${plural(sp, 'serpent', 'serpents')}, ${plural(voyagePts, 'point', 'points')}`)}">
      <span class="calc__part calc__part--tricks${b.trickPoints ? '' : ' is-off'}${b.fx && b.fx.won === s ? ' fx-bump' : ''}" title="${b.trickPoints ? `${plural(t, 'trick', 'tricks')} won this voyage, +${b.trickPoints} each` : `${plural(t, 'trick', 'tricks')} won: tricks score nothing in this game`}"><b>+${trickScore}</b><i>${t === 1 ? 'trick' : 'tricks'}</i></span>
      ${b.cubesOn ? `<span class="calc__part calc__part--cubes${b.fx && b.fx.cube === s ? ' fx-bump' : ''}" title="${esc(`Treasure: ${cubeWords} (silver +${b.cubePoints.silver}, gold +${b.cubePoints.gold})`)}" data-cubes="${s}"><b>+${cubeScore}</b><i>treasure</i></span>` : ''}
      <span class="calc__part calc__part--serpents${b.fx && b.fx.serpents === s ? ' fx-bump' : ''}" title="${plural(sp, 'serpent', 'serpents')} on your face-up cards, ${b.serpentPoints} each" data-serpents="${s}"><b>${minus(serpentScore)}</b><i>${sp === 1 ? 'serpent' : 'serpents'}</i></span>
      <span class="calc__eq" aria-hidden="true">=</span>
      <span class="calc__part calc__part--score" title="This voyage so far"><b>${voyagePts}</b><i>voyage</i></span>
    </div>
    ${cubes.length ? `<div class="seat__cubes" role="img" aria-label="${esc(`Treasure won: ${cubeWords}`)}">${cubes.map((k) => cubeSvg(k)).join('')}</div>` : ''}
    ${row ? `<div class="seat__serpents" aria-label="Face-up serpent cards">${row}</div>` : ''}
    <footer class="seat__total" title="Total over finished voyages">Total <b>${b.totals[s]}</b></footer>
  </article>`;
}

// ---------- the table ----------

export function tableHtml(vm) {
  return `<div class="table" data-n="${vm.board.n}">
    <div class="table__status">${statusHtml(vm)}</div>
    <div class="table__ring">${ringHtml(vm)}</div>
    <div class="table__trick">${trickHtml(vm)}</div>
  </div>`;
}

/** Every seat with its live score arithmetic and its face-up serpents. */
export function seatsHtml(vm) {
  const seats = Array.from({ length: vm.board.n }, (_, s) => seatHtml(vm, s)).join('');
  return `<div class="table__seats" data-n="${vm.board.n}" role="group" aria-label="The players">${seats}</div>`;
}

// ---------- status and trick ----------

export function statusHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  let line1;
  if (b.phase === 'over') line1 = 'Game over';
  else {
    const voyage = `Voyage ${Math.min(b.handNo + 1, b.handsPerGame)} of ${b.handsPerGame}`;
    const step = `Trick ${Math.min(b.trickNo + 1, b.handSize)} of ${b.handSize}`;
    const aside = b.setAsideCount ? ` &middot; ${b.setAsideCount} set aside` : '';
    line1 = `${voyage} &middot; ${step} &middot; ${esc(names[b.dealer])} ${youName(names[b.dealer]) ? 'deal' : 'deals'}${aside}`;
  }
  let prompt = '';
  if (vm.myTurn && vm.view && !vm.frame) prompt = turnPrompt(vm.view);
  else prompt = waitingText(b, names, vm.types);
  return `<div class="status" role="status"><p class="status__line">${line1}</p><p class="status__prompt" id="prompt">${esc(prompt)}</p></div>`;
}

/** Who is best right now, by the engine's own trickWinner (never worked out here). */
function bestNow(t) {
  if (!t || t.winner !== null || !t.plays.length) return null;
  try { return trickWinner(t.plays, t.trumps); } catch { return null; }
}

export function trickHtml(vm) {
  const b = vm.board;
  const names = vm.names;
  const live = b.trick;
  const recap = !live && b.last ? b.last.trick : null;
  const t = live || recap;
  const startSeat = t ? t.leader : (b.toAct !== null ? b.toAct : 0);
  const order = t ? t.seats : Array.from({ length: b.n }, (_, k) => (startSeat + k) % b.n);
  const best = bestNow(t);
  const slots = order.map((s) => {
    const idx = t ? t.plays.findIndex((x) => x.seat === s) : -1;
    const p = idx >= 0 ? t.plays[idx] : null;
    const who = `<span class="tplay__who">${avatar(s, 'tplay__avatar')}<span class="tplay__name">${esc(names[s])}</span></span>`;
    if (!p) return `<li class="tplay tplay--empty" data-seat="${s}"><span class="tplay__box"><span class="tplay__slot"></span></span>${who}</li>`;
    const win = t.winner === s;
    const isBest = !win && best && best.seat === s;
    const n = cardSerpents(p.card);
    const tags = [];
    if (p.mode === 'lead') tags.push(['led', 'Leads']);
    if (cardSuit(p.card) === t.trumps) tags.push(['trump', 'Trump']);
    if (p.mode === 'discard') tags.push(['discard', "Discard: can't win"]);
    if (n > 0) tags.push(['serpent', `${plural(n, 'serpent', 'serpents')}`]);
    if (win) tags.push(['wins', 'Wins']);
    else if (isBest) tags.push(['best', 'Best so far']);
    const cls = ['tplay'];
    if (win) cls.push('is-winner');
    if (isBest) cls.push('is-best');
    if (p.mode === 'discard') cls.push('is-discard');
    if (t.winner !== null && !win) cls.push('is-lost');
    return `<li class="${cls.join(' ')}" data-mode="${p.mode}" data-seat="${s}"><span class="tplay__box"><span class="tplay__rot">${cardImg(p.card, { alt: cardName(p.card) })}</span></span>${who}<span class="tplay__tags">${tags.map(([k, x]) => `<i class="mark mark--${k}">${esc(x)}</i>`).join('')}</span></li>`;
  }).join('');
  let title;
  if (recap) title = `Trick ${recap.n} taken`;
  else if (!live) title = `Trick ${Math.min(b.trickNo + 1, b.handSize)}`;
  else if (live.ledSuit) title = `Trick ${live.n} of ${b.handSize} &middot; <span class="led led--${live.ledSuit}">${badgeImg(live.ledSuit, 'led__badge')}${esc(`${SUIT_NAMES[live.ledSuit]} led`)}</span>`;
  else title = `Trick ${live.n} of ${b.handSize}`;
  let banner = b.banner;
  if (!banner && live && live.done) banner = { winner: live.winner, card: live.winningCard, mode: live.winningMode };
  if (!banner && recap && b.last.event) banner = { winner: b.last.event.winner, card: b.last.event.card, mode: b.last.event.mode, serpents: b.last.event.serpents, cube: b.last.event.cube };
  let msg = '';
  if (banner) msg = winnerBanner(banner, names);
  else if (live && best) {
    const w = names[best.seat];
    msg = `${w} ${youName(w) ? 'are' : 'is'} winning with ${cardName(best.card)}${best.mode === 'trump' ? ' (a trump)' : ''}.`;
  } else if (!live && b.phase === 'play') msg = b.toAct !== null ? `${names[b.toAct]} ${youName(names[b.toAct]) ? 'lead' : 'leads'} the next trick.` : '';
  return `<div class="trick${recap ? ' trick--recap' : ''}"><p class="trick__title">${title}</p><ol class="tplays">${slots}</ol><p class="trick__msg${banner ? ' is-banner' : ''}" id="trick-msg">${esc(msg)}</p></div>`;
}

// ---------- the hand ----------

export function handHtml(vm) {
  const hand = vm.hand;
  if (!hand) return '';
  const items = hand.map((card, i) => {
    const reason = vm.reasons.get(card) || null;
    const hint = vm.hints.get(card) || null;
    const legal = vm.myTurn && vm.state.phase === 'play' && !reason;
    const suit = cardSuit(card);
    const cls = ['card', `card--${suit}`];
    if (!vm.myTurn || vm.state.phase !== 'play') cls.push('is-wait');
    else if (legal) cls.push('is-legal'); else cls.push('is-blocked');
    if (i === 0 || cardSuit(hand[i - 1]) !== suit) cls.push('is-first');
    if (vm.ui.selected === card) cls.push('is-selected');
    const trump = vm.state.phase === 'play' && suit === vm.board.ring[vm.board.ship];
    if (trump) cls.push('is-trump');
    let mark = '';
    if (legal && hint && (hint.mode === 'follow' || hint.mode === 'trump')) mark = `<span class="card__hint ${hint.wins ? 'is-win' : 'is-lose'}" aria-hidden="true">${hint.wins ? '&#10003;' : '&#10007;'}</span>`;
    const tag = trump ? '<span class="card__tag" aria-hidden="true">Trump</span>' : '';
    let title;
    if (!vm.myTurn) title = `${cardName(card)}: wait for your turn`;
    else if (reason) title = reason;
    else if (hint && hint.mode === 'trump') title = `Trump with ${cardName(card)}`;
    else if (hint && hint.mode === 'discard') title = `Discard ${cardName(card)}: cannot win`;
    else title = `Play ${cardName(card)}`;
    const sr = legal && hint && (hint.mode === 'follow' || hint.mode === 'trump') ? (hint.wins ? ' (would win the trick as it stands)' : ' (would not win)') : '';
    return `<button type="button" class="${cls.join(' ')}" data-action="play" data-card="${card}" title="${esc(title)}" aria-label="${esc(cardName(card) + (trump ? ', a trump' : '') + sr)}"${legal ? '' : ' aria-disabled="true"'}>${cardImg(card)}${mark}${tag}</button>`;
  }).join('');
  return `<div class="hand" role="group" aria-label="Your hand, sorted by cargo">${items}</div>`;
}

/** The callout above the hand: what the led cargo and the trumps mean for this hand, in words. */
export function situationHtml(vm) {
  if (!vm.myTurn || !vm.view || vm.frame) return '';
  const sit = playSituation(vm.view);
  const text = situationText(sit);
  if (!text) return '<p class="situation situation--lead" id="situation">You lead: any card is allowed, trumps included. Its cargo is the cargo led.</p>';
  return `<div class="situation situation--${sit.kind}" id="situation" role="note">
    <div class="situation__text"><p class="situation__title">${esc(text.title)}</p><p>${esc(text.body)}</p>${text.tip ? `<p class="situation__tip">${esc(text.tip)}</p>` : ''}</div>
  </div>`;
}

/** The trump cargo, in the hand panel: Sinbad's ship, the cargo badge and name, in the cargo's colour. */
export function trumpChipHtml(vm) {
  const b = vm.board;
  const cargo = b.ring[b.ship];
  return `<p class="trumpchip trumpchip--${cargo}" data-island="${b.ship}" data-cargo="${cargo}" aria-label="${esc(`${SUIT_NAMES[cargo]} is trumps`)}">${shipImg('trumpchip__ship')}<span class="trumpchip__txt">Trumps</span>${badgeImg(cargo, 'trumpchip__badge')}<b>${esc(SUIT_NAMES[cargo])}</b></p>`;
}

/** What this trick is for, beside the trumps chip. */
export function prizeChipHtml(vm) {
  const b = vm.board;
  if (!b.cubesOn || b.phase === 'over') return '';
  const k = prizeOf(b);
  return `<p class="trumpchip prizechip" data-prize="${k || 'none'}" aria-label="${esc(k ? `This trick is for a ${TREASURE[k]}, worth ${b.cubePoints[k]}` : 'No treasure left on this island')}"><span class="trumpchip__txt">Prize</span>${prizeHtml(b)}</p>`;
}

export function handBoxHtml(vm) {
  const who = vm.humanSeats.length > 1 ? `${esc(vm.names[vm.shown])}'s hand` : 'Your hand';
  if (vm.hand === null) {
    // Pass-and-play and it is not this human's decision (or nobody is human): never show a hand.
    if (vm.humanSeats.length === 0) return '';
    return `<div class="handbox handbox--hidden"><p class="handbox__title">Hands are hidden</p>${cardBackImg('handbox__back')}</div>`;
  }
  const playing = vm.myTurn && vm.state.phase === 'play';
  const title = `${who} <span>sorted by cargo</span>`;
  return `<div class="handbox${vm.myTurn ? ' is-turn' : ''}">
    ${playing ? situationHtml(vm) : ''}
    <div class="handbox__head">${trumpChipHtml(vm)}${prizeChipHtml(vm)}<p class="handbox__title">${title}</p></div>
    <div class="hand-wrap">${handHtml(vm)}</div>
    <p class="preview" id="preview" aria-live="polite"></p>
    <p class="note" id="note" role="status">${esc(vm.ui.note || '')}</p>
  </div>`;
}

// ---------- score pad and log ----------

/** Score pad rows by voyage: finished voyages, this one so far, the rest to come. */
export function padHtml(vm) {
  const b = vm.board;
  const log = vm.state.handLog;
  const names = vm.names;
  const rows = [];
  for (let h = 0; h < b.handsPerGame; h++) {
    if (h < log.length && (h < b.handNo || b.phase === 'over')) {
      const rec = log[h];
      rows.push(`<tr><th scope="row">Voyage ${h + 1}</th>${rec.scores.map((x, s) => `<td title="${esc(`${plural(rec.tricksWon[s], 'trick', 'tricks')}, ${b.cubesOn ? `${cubesText(rec.silverTaken[s], rec.goldTaken[s])}, ` : ''}${plural(rec.serpentsTaken[s], 'serpent', 'serpents')}`)}">${x}</td>`).join('')}</tr>`);
    } else if (h === b.handNo && b.phase !== 'over') {
      rows.push(`<tr class="is-now"><th scope="row">Voyage ${h + 1} <small>so far</small></th>${names.map((_, s) => `<td title="So far">${b.tricksWon[s] * b.trickPoints + b.cubesTaken[s].reduce((a, k) => a + b.cubePoints[k], 0) + b.serpentsTaken[s] * b.serpentPoints}</td>`).join('')}</tr>`);
    } else {
      rows.push(`<tr class="is-todo"><th scope="row">Voyage ${h + 1}</th>${names.map(() => '<td>&middot;</td>').join('')}</tr>`);
    }
  }
  return `<table class="pad"><caption class="sr-only">Score pad by voyage</caption>
    <thead><tr><th scope="col"></th>${names.map((n, s) => `<th scope="col" title="${esc(n)}">${avatar(s, 'pad__avatar')}<span class="pad__name">${esc(n)}</span></th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${b.totals.map((t) => `<td>${t}</td>`).join('')}</tr></tfoot></table>`;
}

export function logHtml(vm) {
  const items = vm.log.slice().reverse().slice(0, 80).map((l) => `<li class="log__item log__item--${l.kind || 'info'}">${esc(l.text)}</li>`).join('');
  return `<ol class="log__list" id="log" aria-label="What has happened, newest first">${items || '<li class="log__item">Nothing yet.</li>'}</ol>`;
}

export function sideHtml(vm) {
  const open = (k, d = true) => (vm.ui.panels[k] === undefined ? d : vm.ui.panels[k]) ? ' open' : '';
  return `<aside class="side">
    <details class="panel" data-panel="pad"${open('pad')}><summary>Score pad</summary>${padHtml(vm)}</details>
    <details class="panel" data-panel="log"${open('log')}><summary>What happened</summary>${logHtml(vm)}</details>
  </aside>`;
}

// ---------- overlays ----------

/** Pass-and-play cover: nothing from the game is in the DOM while it is up. */
export function coverHtml(vm, seat) {
  const name = vm.names[seat];
  return `<div class="cover" id="cover" role="dialog" aria-modal="true" aria-labelledby="cover-title">
    <div class="cover__card">
      ${avatar(seat, 'cover__avatar')}
      <p class="cover__kicker">Pass the device</p>
      <h2 id="cover-title">Pass to ${esc(name)}</h2>
      <p class="cover__msg">It is your turn. Everyone else look away: your hand is about to appear.</p>
      <button type="button" class="btn btn--primary btn--big" data-action="reveal" data-seat="${seat}">I am ${esc(name)}: show my hand</button>
    </div>
  </div>`;
}

/** The reckoning at the end of a voyage (R5.7): +tricks, +cubes, -serpents, = score, and the running total. */
export function handSummaryHtml(vm, modal) {
  const ev = modal.event;
  const names = vm.names;
  const last = vm.state.phase === 'over' && modal.handNo === vm.state.handLog.length - 1;
  const tp = vm.board.trickPoints;
  const sp = vm.board.serpentPoints;
  const cp = vm.board.cubePoints;
  const on = vm.board.cubesOn;
  const lines = ev.lines || ev.scores.map((x, s) => ({ tricks: ev.tricksWon[s], silver: 0, gold: 0, cubeScore: 0, serpents: (ev.serpentsTaken || [])[s] || 0, trickScore: ev.tricksWon[s] * tp, serpentScore: (((ev.serpentsTaken || [])[s]) || 0) * sp, score: x, total: ev.totals[s] }));
  const top = Math.max(...ev.scores);
  const minus = (n) => signed(n); // 0 shows as 0, never -0
  const rows = names.map((n, s) => `<tr${ev.scores[s] === top ? ' class="is-top"' : ''}>
    <th scope="row"><span class="who">${avatar(s, 'pad__avatar')}<span>${esc(n)}</span></span></th>
    <td class="num num--tricks" title="${esc(plural(lines[s].tricks, 'trick', 'tricks'))}"><b>+${lines[s].trickScore}</b><small>${plural(lines[s].tricks, 'trick', 'tricks')}</small></td>
    ${on ? `<td class="num num--cubes" title="${esc(cubesText(lines[s].silver, lines[s].gold))}"><b>+${lines[s].cubeScore}</b><small aria-label="${esc(cubesText(lines[s].silver, lines[s].gold))}">${lines[s].silver}${cubeSvg('silver')} ${lines[s].gold}${cubeSvg('gold')}</small></td>` : ''}
    <td class="num num--serpents" title="${esc(plural(lines[s].serpents, 'serpent', 'serpents'))}"><b>${minus(lines[s].serpentScore)}</b><small>${plural(lines[s].serpents, 'serpent', 'serpents')}</small></td>
    <td class="num num--score"><b>${ev.scores[s]}</b></td>
    <td class="num num--total">${ev.totals[s]}</td></tr>`).join('');
  const title = `Voyage ${modal.handNo + 1} of ${vm.board.handsPerGame} is over`;
  const plus = [tp ? `+${tp} for each trick won` : '', on ? `+${cp.silver} for each silver cube, +${cp.gold} for each gold chest` : ''].filter(Boolean).join(', ');
  const note = `Score = ${plus ? `${plus} and ` : ''}${signed(sp)} for each serpent on your face-up cards.${tp ? '' : ' Tricks score nothing.'} Scores can go below zero.`;
  // The pad up to and including this voyage, from the event (the live state may already be on the next one).
  const prior = vm.state.handLog.slice(0, modal.handNo);
  const padRows = [...prior.map((r, i) => `<tr><th scope="row">Voyage ${i + 1}</th>${r.scores.map((x) => `<td>${x}</td>`).join('')}</tr>`), `<tr class="is-now"><th scope="row">Voyage ${modal.handNo + 1}</th>${ev.scores.map((x) => `<td>${x}</td>`).join('')}</tr>`].join('');
  return `<div class="overlay" data-overlay="hand"><div class="end end--hand" role="dialog" aria-modal="true" aria-labelledby="hand-title">
    <p class="end__kicker">The reckoning</p>
    <h2 id="hand-title">${esc(title)}</h2>
    <div class="table-wrap"><table class="summary"><thead><tr><th scope="col">Player</th><th scope="col" title="Tricks won this voyage">${tp ? `Tricks <em>+${tp} each</em>` : 'Tricks <em>score nothing</em>'}</th>${on ? '<th scope="col" title="Treasure won this voyage">Treasure <em>silver, gold</em></th>' : ''}<th scope="col" title="Serpents taken this voyage">Serpents <em>${signed(sp)} each</em></th><th scope="col">Voyage score</th><th scope="col">Total</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="end__note">${esc(note)}</p>
    <details class="panel panel--pad"><summary>Score pad</summary><table class="pad pad--end"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${padRows}</tbody><tfoot><tr><th>Total</th>${ev.totals.map((t) => `<td>${t}</td>`).join('')}</tr></tfoot></table></details>
    <div class="end__buttons"><button type="button" class="btn btn--primary btn--big" data-action="continue" id="continue">${last ? 'See the final result' : 'Lay the next ring'}</button></div>
  </div></div>`;
}

export function gameEndHtml(vm) {
  const result = vm.state.result;
  const names = vm.names;
  const winners = result.winners;
  const wName = winners.map((s) => names[s]);
  let headline;
  if (result.shared) headline = `Shared win: ${wName.slice(0, -1).join(', ')}${wName.length > 1 ? ' and ' : ''}${wName[wName.length - 1]}`;
  else headline = `${wName[0]} ${youName(wName[0]) ? 'win' : 'wins'}!`;
  const rows = result.ranking.map((r) => {
    const win = winners.includes(r.seat);
    const eq = result.ranking.filter((x) => x.rank === r.rank).length > 1 ? '=' : '';
    return `<li class="rank${win ? ' is-winner' : ''}"><span class="rank__pos">${eq}${r.rank}</span>${avatar(r.seat, 'rank__avatar')}<span class="rank__who"><b>${esc(names[r.seat])}</b>${badge(vm, r.seat)}${win ? `<i class="crown">${result.shared ? 'Shared win' : 'Winner'}</i>` : ''}</span><span class="rank__last" title="Points in the final voyage (the tiebreak)">final voyage <b>${r.last}</b></span><span class="rank__total"><b>${r.total}</b> pts</span></li>`;
  }).join('');
  const tb = tiebreakText(result, names);
  const code = vm.state.rulesCode;
  const padRows = vm.state.handLog.map((h, i) => `<tr><th scope="row">Voyage ${i + 1}</th>${h.scores.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('');
  return `<div class="overlay" data-overlay="end"><div class="end end--game" role="dialog" aria-modal="true" aria-labelledby="end-title">
    <p class="end__kicker">Game over</p>
    <h2 id="end-title">${esc(headline)}</h2>
    ${tb ? `<p class="end__tiebreak" id="tiebreak">${esc(tb)}</p>` : ''}
    <ol class="ranking" aria-label="Final ranking">${rows}</ol>
    <details class="panel panel--pad"><summary>Score pad</summary><table class="pad pad--end"><thead><tr><th></th>${names.map((n) => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${padRows}</tbody><tfoot><tr><th>Total</th>${result.totals.map((t) => `<td>${t}</td>`).join('')}</tr></tfoot></table></details>
    <p class="end__rules">${code === 'std' ? 'Standard rules.' : `Non-standard rules were on: ${esc(code)}.`}</p>
    <div class="end__buttons" id="end-buttons">
      <button type="button" class="btn btn--primary btn--big" data-action="again">Play again</button>
      <button type="button" class="btn" data-action="new">Change setup</button>
      <button type="button" class="btn btn--quiet" data-action="review">Look at the table</button>
      <button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button>
    </div>
  </div></div>`;
}

export function endBarHtml(vm) {
  const result = vm.state.result;
  const w = result.winners.map((s) => vm.names[s]).join(' and ');
  return `<div class="endbar" role="status"><span><b>Game over.</b> ${esc(result.shared ? `Shared win: ${w}.` : `${w} ${youName(w) ? 'win' : 'wins'}.`)}</span><button type="button" class="btn btn--primary" data-action="again">Play again</button><button type="button" class="btn" data-action="show-end">Show result</button><button type="button" class="btn btn--quiet" data-action="open-stats">Stats</button></div>`;
}
