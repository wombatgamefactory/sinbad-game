// assets.js - the one place that turns an art id into an <img>.
//
// Every image in the UI is asked for by manifest id (assets/manifest.json): `img('card-back')`,
// `cardImg('red-7')`. Missing art never leaves a broken image: an unknown id, a failed manifest
// load or a 404 on the file all end in a small text chip carrying the id's label (a card face
// falls back to a plain face with its number and suit shape). The page is built to look finished
// with the chips and to improve by itself when the art is there.
// The art ids follow assets/manifest.json (the runtime art set); BUILT_IN mirrors it
// (ui-node checks every built-in id is in the manifest). Never edit assets/ from here.

import { SUITS, SUIT_ICONS, SUIT_NAMES, cardFace, cardSuit, cardValue, cardName, fullDeck, allIslandFaces, islandFaceCargo } from '../engine/index.js';

const BASE = 'assets/';

// Built-in id -> file table, used until (and if) assets/manifest.json loads. It mirrors the
// manifest, so the page works even if the manifest fetch fails (offline, file://, 404).
const BUILT_IN = {
  'card-back': 'cards/card-back.webp',
  favicon: 'favicon.png',
  'hero-wide': 'hero/hero-wide.jpg',
  'serpent-black': 'icons/serpent-black.webp',
  'serpent-white': 'icons/serpent-white.webp',
  'table-texture': 'table-texture.webp',
};
for (const s of SUITS) { BUILT_IN[`badge-${s}`] = `icons/badge-${s}.webp`; BUILT_IN[`icon-${s}`] = `icons/icon-${s}.webp`; }
for (let s = 1; s <= 5; s++) BUILT_IN[`avatar-${s}`] = `avatars/avatar-${s}.webp`;
for (const c of fullDeck()) BUILT_IN[cardFace(c)] = `cards/${cardFace(c)}.webp`;
for (const f of allIslandFaces()) BUILT_IN[f] = `islands/${f}.webp`;
/** Sinbad's ship: the dhow silhouette, cream with a dark edge. */
export const SHIP_ID = 'dhow-ivory';
BUILT_IN[SHIP_ID] = `ships/${SHIP_ID}.webp`;

const table = new Map(Object.entries(BUILT_IN).map(([id, file]) => [id, { file, w: 0, h: 0 }]));

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Reads assets/manifest.json ({ assets: [...] } or a bare array). Never throws; on any failure the built-in table stays. */
export async function loadManifest(timeoutMs = 2500) {
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    const res = await fetch(`${BASE}manifest.json`, ctl ? { signal: ctl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json();
    const list = Array.isArray(data) ? data : (data && data.assets);
    if (!Array.isArray(list)) return false;
    for (const a of list) {
      if (a && typeof a.id === 'string' && typeof a.file === 'string') {
        if (a.status === 'missing') table.delete(a.id); // known to be absent: go straight to the chip, no 404
        else table.set(a.id, { file: a.file, w: a.width || 0, h: a.height || 0 });
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Replaces the table from an already parsed manifest (tests). */
export function useManifest(data) {
  const list = Array.isArray(data) ? data : data.assets;
  table.clear();
  for (const a of list) if (a.status !== 'missing') table.set(a.id, { file: a.file, w: a.width || 0, h: a.height || 0 });
}

/** URL for an art id, or null if the id is unknown or marked missing. */
export function assetUrl(id) {
  const a = table.get(id);
  return a ? BASE + a.file : null;
}

/** Every id the built-in table knows (tests compare it with the manifest). */
export function builtInIds() {
  return Object.keys(BUILT_IN);
}

/** A text chip standing in for art. */
export function chip(label, cls = '') {
  return `<span class="asset-chip ${esc(cls)}" role="img" aria-label="${esc(label)}">${esc(label)}</span>`;
}

/**
 * An <img> for an art id, as an HTML string. Options: alt, cls, label (chip text if the art
 * is missing; defaults to alt or the id), w / h (intrinsic size attributes, stops layout jumps),
 * fallback (an HTML string to use instead of the plain chip when the art is missing).
 */
export function img(id, { alt = '', cls = '', label = '', w = 0, h = 0, fallback = '' } = {}) {
  const url = assetUrl(id);
  const text = label || alt || id;
  if (!url) return fallback || chip(text, cls);
  const size = w && h ? ` width="${w}" height="${h}"` : '';
  return `<img class="${esc(cls)}" src="${url}" alt="${esc(alt)}" data-asset="${esc(id)}" data-label="${esc(text)}"${size} decoding="async" draggable="false">`;
}

/** Glyph for each suit icon (a shape, so suits never rely on colour alone). */
const GLYPHS = { circle: '●', triangle: '▲', square: '■', diamond: '◆' };
export const suitGlyph = (suit) => GLYPHS[SUIT_ICONS[suit]] || '?';

/** A card face drawn in HTML: the number and the suit shape, in the suit's colour. */
export function cardChip(card, cls = '') {
  const suit = cardSuit(card);
  return `<span class="asset-chip cardimg cardchip cardchip--${suit} ${esc(cls)}" role="img" aria-label="${esc(cardName(card))}"><b>${cardValue(card)}</b><i aria-hidden="true">${suitGlyph(suit)}</i></span>`;
}

/** A card face as an <img> (the aspect ratio is fixed by CSS), or the drawn face when there is no art. */
export function cardImg(card, { cls = '', alt = '' } = {}) {
  return img(cardFace(card), { cls: `cardimg ${cls}`.trim(), alt, label: cardName(card), w: 300, h: 429, fallback: cardChip(card, cls) });
}

export function cardBackImg(cls = '') {
  return img('card-back', { cls: `cardimg ${cls}`.trim(), alt: '', label: 'Card back', w: 300, h: 429, fallback: `<span class="asset-chip cardimg cardchip cardchip--back ${esc(cls)}" role="img" aria-label="Card back"></span>` });
}

/** The suit badge (a coloured disc, the colour-blind cue). */
export function badgeImg(kind, cls = '') {
  return img(`badge-${kind}`, { cls: `badge-suit ${cls}`.trim(), alt: '', label: kind, w: 64, h: 64, fallback: `<span class="badge-suit badge-suit--${esc(kind)} ${esc(cls)}" aria-hidden="true">${suitGlyph(kind)}</span>` });
}

/** An island card by face id ('island-silk-a'); falls back to a chip naming the cargo. */
export function islandImg(face, cls = '') {
  const cargo = islandFaceCargo(face);
  return img(face, { cls: `islandimg ${cls}`.trim(), alt: `${SUIT_NAMES[cargo]} island`, label: SUIT_NAMES[cargo], w: 480, h: 335 });
}

/** The treasure: a gold chest, open, with or without the silver cube inside it. Same drawings as the rule book's (v12). */
const EDGE = 'stroke="#64430a" stroke-width="1.1" stroke-linejoin="round"';
const CHEST_BACK = '<path fill="#b87f12" d="M 3.5,18 V 7.5 Q 3.5,4 7,4 H 23 Q 26.5,4 26.5,7.5 V 18 Z"/><path fill="#7d520a" stroke="none" d="M 6.3,18 V 8.5 Q 6.3,6.8 8,6.8 H 22 Q 23.7,6.8 23.7,8.5 V 18 Z"/>';
const CHEST_COINS = '<path fill="#ffd75e" d="M 4.5,18 Q 5,13 9,13.5 Q 11,9.5 15,10.5 Q 19,9.5 21,13.5 Q 25,13 25.5,18 Z"/>';
const CHEST_FRONT = '<rect fill="#e9b233" x="2" y="18" width="26" height="12" rx="1.2"/><rect fill="#ffe596" x="1" y="16.5" width="28" height="4" rx="1"/><path fill="none" d="M 7.5,20.5 V 30 M 22.5,20.5 V 30"/><rect fill="#64430a" stroke="none" x="12.7" y="19" width="4.6" height="5.6" rx="1"/>';
const CUBE_INSIDE = '<g stroke="#4a535c"><polygon fill="#ffffff" points="15,1 24,5.8 15,10.6 6,5.8"/><polygon fill="#ccd5dc" points="6,5.8 15,10.6 15,19 6,19"/><polygon fill="#98a5b1" points="24,5.8 15,10.6 15,19 24,19"/></g>';
const CUBE_ALONE = '<g stroke="#4a535c" stroke-width="1" stroke-linejoin="round"><polygon fill="#f3f6f8" points="12,1 23,7 12,13 1,7"/><polygon fill="#c3ccd4" points="1,7 12,13 12,26 1,20"/><polygon fill="#93a0ac" points="23,7 12,13 12,26 23,20"/></g>';
const chestShape = (withCube) => `<g ${EDGE}>${CHEST_BACK}${withCube ? CUBE_INSIDE : CHEST_COINS}${CHEST_FRONT}</g>`;

/** One treasure: 'silver' is the cube, 'gold' the chest. Decorative: the words next to it carry the meaning. */
export function cubeSvg(kind, cls = '') {
  const gold = kind === 'gold';
  return `<svg class="cube cube--${kind} ${esc(cls)}" viewBox="${gold ? '0 0 30 31' : '0 0 24 27'}" aria-hidden="true" focusable="false">${gold ? chestShape(false) : CUBE_ALONE}</svg>`;
}

/** What is left on an island: the chest with the cube in it, the chest, or (gold won first) the cube; '' when there is nothing. */
export function cubeStackSvg(stack, cls = '') {
  if (!stack.length) return '';
  const chest = stack.includes('gold');
  return `<svg class="cube cubestack ${esc(cls)}" data-cubes="${stack.join('-')}" viewBox="${chest ? '0 0 30 31' : '0 0 24 27'}" aria-hidden="true" focusable="false">${chest ? chestShape(stack.includes('silver')) : CUBE_ALONE}</svg>`;
}

/** Sinbad's ship. */
export function shipImg(cls = '') {
  return img(SHIP_ID, { cls: `shipimg ${cls}`.trim(), alt: '', label: "Sinbad's ship", w: 256, h: 215, fallback: `<span class="shipchip ${esc(cls)}" aria-hidden="true">&#9973;</span>` });
}

/** Seat avatar: seat k uses avatar-(k+1), wrapping after five. */
export function avatarId(seat) {
  return `avatar-${(seat % 5) + 1}`;
}

/**
 * Once per page: turns any <img data-asset> that fails to load into its text chip.
 * `error` does not bubble, so the listener is a capture listener on the document.
 */
export function installImageFallback(doc = document) {
  doc.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG' || !el.dataset || !el.dataset.asset) return;
    const span = doc.createElement('span');
    span.className = `asset-chip ${el.className || ''}`.trim();
    span.setAttribute('role', 'img');
    span.setAttribute('aria-label', el.dataset.label || el.dataset.asset);
    span.textContent = el.dataset.label || el.dataset.asset;
    el.replaceWith(span);
  }, true);
}
