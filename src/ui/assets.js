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

/** The two cubes: face colours (top, left, right) and edge. Same drawing as the rule book's. */
const CUBE_COLOURS = { silver: ['#f3f6f8', '#c3ccd4', '#93a0ac', '#4a535c'], gold: ['#ffe596', '#e9b233', '#b87f12', '#64430a'] };
const cubeShape = (kind, dy = 0) => {
  const [top, left, right, edge] = CUBE_COLOURS[kind];
  const pts = (list) => list.map(([x, y]) => `${x},${y + dy}`).join(' ');
  return `<g stroke="${edge}" stroke-width="1" stroke-linejoin="round"><polygon fill="${top}" points="${pts([[12, 1], [23, 7], [12, 13], [1, 7]])}"/><polygon fill="${left}" points="${pts([[1, 7], [12, 13], [12, 26], [1, 20]])}"/><polygon fill="${right}" points="${pts([[23, 7], [12, 13], [12, 26], [23, 20]])}"/></g>`;
};

/** One cube ('silver' | 'gold'), decorative: the words next to it carry the meaning. */
export function cubeSvg(kind, cls = '') {
  return `<svg class="cube cube--${kind} ${esc(cls)}" viewBox="0 0 24 27" aria-hidden="true" focusable="false">${cubeShape(kind)}</svg>`;
}

/** The cubes left on an island, bottom first; '' when there are none. */
export function cubeStackSvg(stack, cls = '') {
  if (!stack.length) return '';
  const h = 27 + 13 * (stack.length - 1);
  return `<svg class="cube cubestack ${esc(cls)}" data-cubes="${stack.join('-')}" style="aspect-ratio:24/${h}" viewBox="0 0 24 ${h}" aria-hidden="true" focusable="false">${stack.map((k, i) => cubeShape(k, 13 * (stack.length - 1 - i))).join('')}</svg>`;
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
