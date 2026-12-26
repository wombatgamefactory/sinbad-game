// ui-browser.mjs - drives the real UI in headless Chromium: landing and setup, human v Easy (and every
// level that is registered), 2 / 3 / 4 / 5 players, bot v bot, pass-and-play, a game under a
// non-standard rule, the no-Worker fallback, reduced motion, phone widths, the keyboard and a clean
// console. Starts its own static server on a free port; needs Playwright, which is NOT a dependency
// of this repo (see tests/browser-lib.mjs). Without it the suite prints SKIPPED (exit 0), or exits 1 with --require.
// Screenshots go to a fresh folder under the system temp folder (the path is printed).
// Sinbad: the ring, Sinbad's ship and the trumps, the serpent marks, the callout when you cannot follow, the sail
// animation, the reckoning arithmetic, pass-and-play cover with the bug button off, phone widths.
// --part=1|2|3|4 runs a quarter of the suite, so the parts can run side by side; no --part runs it all.
// Run: node tests/ui-browser.mjs [--require]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suite } from './lib.mjs';
import { requireChromium, serveRepo } from './browser-lib.mjs';
import { VARIANTS } from '../src/engine/index.js';
import { GAME_NAME, GAME_TAGLINE, PUBLISH_URL, RULEBOOK_URL } from '../src/game-config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// One folder per run: a fixed name would be overwritten by the next run, and on Windows an overwrite can
// fail while a virus scanner or indexer still holds the file from the last run.
const SHOTS = fs.mkdtempSync(path.join(os.tmpdir(), 'card-game-ui-shots-'));
const { check, done } = suite('ui-browser');

/** How many seats show an arithmetic that reads and adds up: +tricks +cubes -serpents = voyage. */
const sumsRight = (page) => page.locator('.seat .calc').evaluateAll((els) => els.filter((e) => {
  const at = (k) => { const x = e.querySelector(`.calc__part--${k} b`); return x ? x.textContent.trim() : 'missing'; };
  const [t, c, s, v] = ['tricks', 'cubes', 'serpents', 'score'].map(at);
  const num = (x) => Number(x.replace('\u2212', '-'));
  return /^\+\d+$/.test(t) && /^\+\d+$/.test(c) && /^(0|\u2212\d+)$/.test(s) && num(t) + num(c) + num(s) === num(v);
}).length);

const partArg = process.argv.find((a) => a.startsWith('--part='));
const PART = partArg ? Number(partArg.slice(7)) : 0;
const inPart = (k) => PART === 0 || PART === k;

const chromium = await requireChromium('ui-browser');
const { base: BASE, close } = await serveRepo(ROOT);
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const tokensLeft = /\{\{[A-Z_]+\}\}/.test(html);

const browser = await chromium.launch();
const problems = [];
async function newPage(w = 1280, h = 900, opts = {}, init = null) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${w}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`[${w}] pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`[${w}] request failed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`[${w}] HTTP ${r.status()} ${r.url()}`); });
  page.__touch = !!opts.hasTouch;
  return page;
}
// A screenshot is evidence for a human, never a pass/fail check: failing to take one must not end the run.
const shot = (page, name, full = true) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: full }).catch((e) => console.log(`  (screenshot ${name} failed: ${String(e.message).slice(0, 80)})`));

/** A click that gives up after a few seconds and says so, instead of waiting out Playwright's 30 s default and throwing. */
async function tryClick(locator, opts = {}) {
  try { await locator.click({ timeout: 5000, ...opts }); return true; } catch { return false; }
}

/** Which bot levels the registry offers (read from the setup page itself). */
let levels = ['easy'];
{
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  levels = await page.$$eval('select[name=type1] option:not([disabled])', (o) => o.map((x) => x.value).filter((v) => v !== 'human'));
  await page.close();
}
console.log(`bot levels offered: ${levels.join(', ')}`);

async function setup(page, { players = 4, types = ['human', 'easy', 'easy', 'easy', 'easy'], names = [], rules = {}, q = 'seed=11', delay = 40 } = {}) {
  await page.goto(`${BASE}?botdelay=${delay}&${q}`);
  await page.waitForSelector('#setup-form');
  await page.check(`input[name=players][value="${players}"]`);
  for (let i = 0; i < players; i++) {
    await page.selectOption(`select[name=type${i}]`, types[i]);
    if (names[i]) await page.fill(`input[name=name${i}]`, names[i]);
  }
  if (Object.keys(rules).length) {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    for (const [k, v] of Object.entries(rules)) await page.selectOption(`select[name="rule-${k}"]`, v);
  }
  await page.click('#start');
}

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const newStats = () => ({ plays: 0, covers: 0, coverLeaks: 0, summaries: 0, illegalTried: 0, tooltipMatches: 0, hints: 0 });

/**
 * One human decision, whatever it is: a cover, a reckoning or a card (the first few times a
 * dimmed card is clicked first, to see that it explains itself). Returns what it did.
 */
async function humanStep(page, stats) {
  if (await page.locator('.end--game').count()) return 'end';
  if (await page.locator('.cover').count()) {
    stats.covers++;
    if (await page.locator('.hand, .card, .cardimg, .table, .log__list').count()) stats.coverLeaks++;
    await tryClick(page.locator('.cover .btn--primary'));
    return 'cover';
  }
  if (await page.locator('#continue').count()) { if (await tryClick(page.locator('#continue'))) stats.summaries++; return 'summary'; }
  const legal = page.locator('.hand .card.is-legal');
  if (await legal.count()) {
    const blocked = page.locator('.hand .card.is-blocked');
    if (stats.illegalTried < 4 && await blocked.count()) {
      const title = await blocked.first().getAttribute('title');
      if (await tryClick(blocked.first(), { force: true })) {
        stats.illegalTried++;
        const note = await page.textContent('#note');
        if (title && /^Follow /.test(title) && title === note) stats.tooltipMatches++;
      }
    }
    if (await page.locator('.hand .card__hint').count()) stats.hints++;
    stats.plays++;
    if (!(await tryClick(legal.first()))) { stats.plays--; return 'retry'; }
    if (page.__touch) await tryClick(page.locator('.hand .card.is-selected'), { timeout: 1500 });
    return 'card';
  }
  await page.waitForTimeout(30);
  return 'wait';
}

async function playHuman(page, limitMs = 170000) {
  const stats = newStats();
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if ((await humanStep(page, stats)) === 'end') break;
  }
  return stats;
}

/** Waits (confirming covers) until the human has a card to play. */
async function toFirstCard(page, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await page.locator('.hand .card.is-legal').count()) return;
    if (await page.locator('.cover').count()) { await tryClick(page.locator('.cover .btn--primary')); continue; }
    await page.waitForTimeout(40);
  }
  throw new Error('no playable card appeared');
}

// ---------- landing ----------
if (inPart(1)) {
  const page = await newPage();
  await page.goto(`${BASE}?seed=1`);
  await page.waitForSelector('#setup-form');
  check('landing: title is the game name', (await page.title()) === GAME_NAME, await page.title());
  check('landing: the hook is the tagline', (await page.textContent('.hero__hook')) === GAME_TAGLINE);
  check('landing: stat strip', /Players[\s\S]*Minutes[\s\S]*Ages/.test(await page.textContent('.stats')));
  check('landing: pills say 2-5 players (best 3-4), 25-35 minutes, 10+ and cards 1 to 10', /2-5[\s\S]*best 3-4[\s\S]*25-35[\s\S]*10\+[\s\S]*1 to 10/.test(await page.textContent('.stats')));
  check('landing: the title banner loads', (await page.locator('.hero__img').count()) === 1 && await page.$$eval('.hero__img', (els) => els.every((e) => e.complete && e.naturalWidth > 100)));
  check('landing: How to play lists the four steps and the scoring', /Play[\s\S]*Win[\s\S]*Take[\s\S]*Sail/.test(await page.textContent('.how__steps')) && /\+1 per trick won, \+1 per silver cube, \+2 per gold chest/.test(await page.textContent('.how__score')));
  check('landing: a watch-the-bots shortcut is offered', (await page.locator('[data-action=watch-bots]').count()) === 1);
  {
    await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
    const txt = await page.textContent('#rules-panel');
    check('landing: the Playtest rules read as sentences (matching islands, voyages, scoring, cubes)', /matching islands are always kept apart/.test(txt) && /four at two players/.test(txt) && /Tricks score nothing/.test(txt) && /the silver has to go before anyone can win the gold/.test(txt));
    await page.evaluate(() => { document.getElementById('rules-panel').open = false; });
  }
  const opts = await page.$$eval('select[name=type1] option', (o) => o.map((x) => x.value));
  check('landing: Human and the three bot levels are on the menu, simulator bots are not', ['human', 'easy', 'medium', 'hard'].every((v) => opts.includes(v)) && !opts.includes('high'), opts.join(','));
  check('landing: hint to watch bots', /Set every seat to a bot to watch a game/.test(await page.textContent('.hint')));
  const href = await page.getAttribute('a[data-action=rulebook]', 'href');
  const r = await page.request.get(BASE + href);
  check('landing: the rule book link answers 200', href === RULEBOOK_URL && r.status() === 200, `${href} ${r.status()}`);
  check('landing: Playtest rules collapsed, no note', !(await page.$eval('#rules-panel', (d) => d.open)) && !(await page.isVisible('#rules-note')));
  await page.evaluate(() => { document.getElementById('rules-panel').open = true; });
  const visible = VARIANTS.filter((v) => !v.onlyFor || v.onlyFor.includes(4)).length;
  check('landing: one visible switch per VARIANTS row that applies at four players', (await page.locator('.rule:visible').count()) === visible);
  const v0 = VARIANTS[0];
  const other = v0.values.find((x) => x !== v0.default);
  await page.selectOption(`select[name="rule-${v0.name}"]`, other);
  check('landing: a non-standard switch shows the visible note with the code', await page.isVisible('#rules-note') && new RegExp(`Non-standard rules are on \\(${v0.code}-${other}\\)`).test(await page.textContent('#rules-note')));
  await page.click('[data-action=reset-rules]');
  check('landing: Standard rules resets and clears the note', !(await page.isVisible('#rules-note')) && (await page.inputValue(`select[name="rule-${v0.name}"]`)) === v0.default);
  await page.check('input[name=players][value="2"]');
  check('landing: 2 players shows 2 seats', (await page.locator('.seatform:visible').count()) === 2);
  await page.check('input[name=players][value="5"]');
  check('landing: 5 players shows 5 seats', (await page.locator('.seatform:visible').count()) === 5);
  if (!tokensLeft) check('landing: og:url is the published address', (await page.$eval('meta[property="og:url"]', (m) => m.content)) === PUBLISH_URL);
  check('landing: the favicon is declared and loads', (await (await page.request.get(`${BASE}assets/favicon.png`)).status()) === 200 && (await page.getAttribute('link[rel=icon]', 'href')) === 'assets/favicon.png');
  check('landing: a bug button is on the body', (await page.locator('body > #bug-button').count()) === 1);
  await shot(page, 'landing-1280');
  await page.click('[data-action=open-rules]');
  check('landing: the How to play dialog opens', (await page.locator('.dialog').count()) === 1 && /Play[\s\S]*Win[\s\S]*Take[\s\S]*Sail/.test(await page.textContent('.dialog')));
  await page.keyboard.press('Escape');
  check('landing: Escape closes the dialog', (await page.locator('.dialog').count()) === 0);
  await page.close();
}

// ---------- human v Easy, 4 players ----------
if (inPart(1)) {
  const page = await newPage();
  await setup(page, { names: ['Mia'] });
  await toFirstCard(page);
  check('4p: four seats round the table with their trick counts', (await page.locator('.seat').count()) === 4 && (await page.locator('.seat .calc__part--tricks').count()) === 4 && (await page.locator('.seat .calc__part--serpents').count()) === 4);
  check('4p: ten cards in the hand, sorted by cargo', (await page.locator('.hand .card').count()) === 10);
  check('4p: the ring of eight islands is on the table with one ship, on island 1', (await page.locator('.ring__isle').count()) === 8 && (await page.locator('.ring .pawn').count()) === 1 && (await page.locator('.ring__isle[data-island="0"] .pawn').count()) === 1);
  check('4p: the trumps are named in the ring and beside the hand, and agree with the ship\'s island', await page.evaluate(() => { const c = document.querySelector('.ring__trumps').dataset.cargo; return c === document.querySelector('.trumpchip').dataset.cargo && document.querySelector('.isle.is-trumps').classList.contains(`isle--${c}`); }));
  check('4p: an arrow marks each gap of the ring, and the next four islands carry a serpent count', (await page.locator('.ring__arrow').count()) === 8 && (await page.locator('.isle__need').allTextContents()).map((t) => t.trim()).join() === '1,2,3,4');
  check('4p: every island has its chest and silver cube, and the silver is the prize in the ring and beside the hand', (await page.locator('.isle__cubes[data-cubes="gold-silver"]').count()) === 8 && (await page.getAttribute('.ring__prize', 'data-prize')) === 'silver' && (await page.getAttribute('.prizechip', 'data-prize')) === 'silver');
  check('4p: the ship does not cover the treasure on its own island', await page.evaluate(() => { const a = document.querySelector('.ring .pawn').getBoundingClientRect(); const b = document.querySelector('.isle.is-trumps .isle__cubes').getBoundingClientRect(); return b.left + b.width * 0.75 <= a.left || Number(getComputedStyle(document.querySelector('.isle.is-trumps .isle__cubes')).zIndex) > 0; }));
  check('4p: every trump in the hand is tagged', await page.evaluate(() => { const c = document.querySelector('.trumpchip').dataset.cargo; return [...document.querySelectorAll('.hand .card')].every((e) => e.dataset.card.startsWith(`${c}-`) === !!e.querySelector('.card__tag')); }));
  {
    const counts = await page.$$eval('.seat', (els) => els.map((e) => e.querySelector('.seat__cardsnum') && e.querySelector('.seat__cardsnum').textContent));
    check('4p: every seat shows its cards in hand as a number (10 each at the start), and your own matches the hand', counts.length === 4 && counts.every((t) => t === '10') && Number(await page.textContent('.seat.is-you .seat__cardsnum')) === (await page.locator('.hand .card').count()));
    check('4p: the number sits in the seat head beside the name, with the caption', (await page.locator('.seat__head .seat__cards small').allTextContents()).every((t) => /in hand/i.test(t)));
    const fsHand = await page.$eval('.seat.is-you .seat__cardsnum', (e) => parseFloat(getComputedStyle(e).fontSize));
    const fsTricks = await page.$eval('.seat.is-you .calc__part--tricks b', (e) => parseFloat(getComputedStyle(e).fontSize));
    const fsScore = await page.$eval('.seat.is-you .calc__part--score b', (e) => parseFloat(getComputedStyle(e).fontSize));
    check('4p: what decides the score (+tricks, -serpents, = voyage) is big; cards in hand is the small number', fsTricks > fsHand * 1.4 && fsScore > fsTricks && fsHand <= 18, `${fsHand} / ${fsTricks} / ${fsScore}`);
    check('4p: the voyage arithmetic reads +tricks, +cubes, serpents (0, or minus N), = voyage on every seat, and adds up', await sumsRight(page) === 4);
  }
  await shot(page, 'start-1280');
  await page.locator('.hand .card.is-legal').first().click();
  await page.waitForFunction(() => document.querySelector('.seat.is-you .seat__cardsnum').textContent === '9', null, { timeout: 8000 }).catch(() => {});
  check('4p: playing a card lowers your cards-in-hand number', (await page.textContent('.seat.is-you .seat__cardsnum')) === '9');
  const s = await playHuman(page);
  check('4p: human plays and the game ends', s.plays >= 10 && (await page.locator('.end--game').count()) === 1, JSON.stringify(s));
  check('4p: after a whole voyage the arithmetic on every seat still adds up, cubes included', await sumsRight(page) === 4 && await page.locator('.seat .calc__part--cubes b').evaluateAll((els) => els.some((e) => Number(e.textContent) > 0)));
  check('4p: every voyage end showed the reckoning (4)', s.summaries >= 3, `${s.summaries}`);
  check('4p: the log has sailing lines that name the new trumps', (await page.locator('.log__item--sail', { hasText: /^Sinbad sails \d islands?, from island .* is (trumps now|still trumps)\.$/ }).count()) > 5);
  check('4p: illegal cards explain themselves (tooltip equals the note)', s.illegalTried > 0 && s.tooltipMatches === s.illegalTried, `${s.tooltipMatches}/${s.illegalTried}`);
  check('4p: legal cards carry a would-win hint', s.hints > 3);
  check('4p: end screen ranks everyone with seat badges and a winner', (await page.locator('.ranking .rank').count()) === 4 && (await page.locator('.ranking .badge').count()) === 4 && (await page.locator('.rank.is-winner').count()) >= 1);
  check('4p: the typed name is used', /Mia/.test(await page.textContent('.ranking')));
  // Regression (post-launch QA): the result replaced the final reckoning, which counted as "an overlay was already up", so keyboard focus stayed on nothing.
  check('4p: the result screen puts keyboard focus on Play again', await page.evaluate(() => document.activeElement && document.activeElement.dataset.action === 'again'), await page.evaluate(() => String(document.activeElement && (document.activeElement.className || document.activeElement.tagName))));
  check('4p: the log has trick lines', (await page.locator('.log__item--trick').count()) > 15, `${await page.locator('.log__item--trick').count()}`);
  await shot(page, 'end-1280');
  check('4p: no horizontal scroll at the end', (await overflow(page)) <= 0);
  await page.click('.end--game [data-action=again]');
  await toFirstCard(page);
  check('play again starts a new game with the same setup', (await page.locator('.seat').count()) === 4 && (await page.locator('.log__item--trick').count()) === 0);
  await page.close();
}

// ---------- every registered level, and 2 / 3 / 5 players ----------
if (inPart(2)) for (const level of levels.filter((l) => ['easy', 'medium', 'hard'].includes(l))) {
  for (const n of [2, 3, 5]) {
    if (level !== 'easy' && n === 3) continue; // keep the run short: every level meets 2 and 5 players, Easy meets 3 too
    const page = await newPage();
    await setup(page, { players: n, types: ['human', level, level, level, level], q: 'seed=21' });
    await toFirstCard(page);
    const s = await playHuman(page);
    check(`${n}p v ${level}: the game ends with a ranking of ${n}`, (await page.locator('.end--game').count()) === 1 && (await page.locator('.rank').count()) === n, JSON.stringify(s));
    check(`${n}p v ${level}: the human played a fair share of cards`, s.plays >= ({ 2: 13, 3: 13, 5: 8 })[n] / 2);
    await page.close();
  }
}

// ---------- bot v bot, with and without Workers ----------
if (inPart(1)) {
  const page = await newPage();
  await setup(page, { players: 3, types: ['easy', 'medium', 'easy'], q: 'seed=3' });
  await page.waitForSelector('.end--game', { timeout: 120000 });
  check('bot v bot: finishes by itself', (await page.locator('.rank').count()) === 3);
  check('bot v bot: no hand is shown', (await page.locator('.hand .card').count()) === 0);
  check('bot v bot: the Worker was used', (await page.evaluate(() => document.body.dataset.botMode)) === 'worker');
  await page.close();
  const p2 = await newPage(1280, 900, {}, () => { delete window.Worker; });
  await setup(p2, { players: 3, types: ['easy', 'easy', 'easy'], q: 'seed=4' });
  await p2.waitForSelector('.end--game', { timeout: 120000 });
  check('no Worker: falls back to synchronous bots and still finishes', (await p2.evaluate(() => document.body.dataset.botMode)) === 'sync');
  await p2.close();
}

// ---------- pass and play ----------
if (inPart(2)) {
  const page = await newPage();
  await setup(page, { players: 3, types: ['human', 'human', 'easy'], names: ['Ann', 'Bo'], q: 'seed=5' });
  await page.waitForSelector('.cover', { timeout: 30000 });
  check('pass-and-play: a cover comes first and body is marked covered', (await page.getAttribute('body', 'data-covered')) === '1' && /Pass to (Ann|Bo)/.test(await page.textContent('.cover')));
  check('pass-and-play: the bug button is disabled while the cover is up', await page.$eval('#bug-button', (b) => b.disabled === true));
  await page.keyboard.press('Control+Shift+B');
  await page.waitForTimeout(150);
  check('pass-and-play: Ctrl+Shift+B opens nothing behind the cover', (await page.locator('[data-bug-root]').count()) === 0);
  await tryClick(page.locator('.cover .btn--primary'));
  await page.waitForSelector('.hand .card.is-legal', { timeout: 15000 });
  check('pass-and-play: the bug button is back once the cover is off', await page.$eval('#bug-button', (b) => b.disabled === false));
  const s = newStats();
  const deadline = Date.now() + 150000;
  while (Date.now() < deadline) { if ((await humanStep(page, s)) === 'end') break; }
  check('pass-and-play: the game ends, with a cover before each human turn and no leak behind it', (await page.locator('.end--game').count()) === 1 && s.covers > 10 && s.coverLeaks === 0, JSON.stringify(s));
  await page.close();
}

// ---------- non-standard rules ----------
if (inPart(2)) {
  const v0 = VARIANTS[0];
  const other = v0.values.find((x) => x !== v0.default);
  const page = await newPage();
  await setup(page, { players: 4, rules: { [v0.name]: other }, q: 'seed=7' });
  await toFirstCard(page);
  check('variants: the game screen flags the non-standard rules', new RegExp(`${v0.code}-${other}`).test(await page.textContent('.rules-flag')));
  const s = await playHuman(page);
  check('variants: the game ends and the end panel names the rules', (await page.locator('.end--game').count()) === 1 && new RegExp(`${v0.code}-${other}`).test(await page.textContent('.end__rules')), JSON.stringify(s));
  await page.close();
}

// ---------- motion ----------
if (inPart(2)) {
  const page = await newPage(1280, 900);
  await setup(page, { q: 'seed=11', delay: 800 });
  await toFirstCard(page);
  check('motion: cards transition by default', parseFloat(await page.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) > 0);
  await page.close();
  const rm = await newPage(1280, 900, { reducedMotion: 'reduce' });
  await setup(rm, { q: 'seed=11', delay: 800 });
  await toFirstCard(rm);
  check('motion: prefers-reduced-motion turns the transitions off', parseFloat(await rm.$eval('.card', (e) => getComputedStyle(e).transitionDuration)) === 0);
  await rm.close();
}

// ---------- the trick winner is shown ----------
if (inPart(2)) {
  const page = await newPage();
  await setup(page, { players: 3, q: 'seed=13', delay: 300 });
  await toFirstCard(page);
  await tryClick(page.locator('.hand .card.is-legal').first());
  const seen = await page.waitForSelector('.tplay.is-winner, .trick__msg.is-banner', { timeout: 15000 }).then(() => true, () => false);
  check('trick: the winner is marked on the table before the trick is taken', seen);
  await page.close();
}

// ---------- responsive ----------
for (const [w, h] of [[1440, 900], [1024, 800], [390, 844]]) {
  if (!inPart(w === 390 ? 4 : 3)) continue;
  for (const n of [2, 3, 4, 5]) {
    const page = await newPage(w, h, w < 700 ? { hasTouch: true, isMobile: true } : {});
    await page.goto(`${BASE}?seed=1`);
    await page.waitForSelector('#setup-form');
    if (n === 4) {
      check(`responsive ${w}px: landing has no horizontal scroll`, (await overflow(page)) <= 0);
      await shot(page, `landing-${w}`);
    }
    await setup(page, { players: n, types: ['human', 'medium', 'easy', 'easy', 'easy'], q: 'seed=9' });
    await toFirstCard(page);
    check(`responsive ${w}px ${n}p: first screen has no horizontal scroll`, (await overflow(page)) <= 0);
    if (n === 4) await shot(page, `start-${w}`);
    const stats = newStats();
    for (let i = 0; i < 30 && stats.plays < 6; i++) await humanStep(page, stats);
    const box = await page.$eval('.table', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; });
    check(`responsive ${w}px ${n}p: mid-game has no horizontal scroll, table fits with gutters`, (await overflow(page)) <= 0 && box[0] >= 0 && box[1] <= w, JSON.stringify(box));
    {
      // measured in one go, after the islands' fade-in has settled (a new ring lands with a 0.5 s animation)
      let m = null;
      for (let k = 0; k < 4; k++) {
        await page.waitForTimeout(700);
        m = await page.evaluate(() => {
          const st = document.querySelector('.ring__stage');
          if (!st) return null;
          const b = st.getBoundingClientRect();
          return { r: [b.left, b.right, b.width, b.height], isles: [...document.querySelectorAll('.ring__isle')].map((e) => { const x = e.getBoundingClientRect(); return [x.left, x.right, x.width]; }) };
        });
        if (m && m.isles.length === 8 && m.isles.every((x) => x[2] > 0)) break;
      }
      check(`responsive ${w}px ${n}p: the ring fits the screen and every island is big enough to read and tap`, !!m && m.r[0] >= 0 && m.r[1] <= w && m.isles.length === 8 && m.isles.every((x) => x[0] >= -4 && x[1] <= w + 4 && x[2] >= (w < 700 ? 70 : 95)), JSON.stringify(m));
    }
    if (w === 390) {
      // Regression: a hint that made the page taller pushed the card from under the pointer, which cleared the hint, and so on for ever.
      const heights = await page.evaluate(async () => {
        const box = document.getElementById('preview');
        const out = [];
        for (const c of document.querySelectorAll('.hand .card')) {
          c.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
          out.push(Math.round(box.getBoundingClientRect().height));
          c.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }));
          out.push(Math.round(box.getBoundingClientRect().height));
        }
        return [...new Set(out)];
      });
      check(`responsive ${w}px ${n}p: card hints never change the height of the page`, heights.length <= 1, heights.join());
    }
    await shot(page, `play-${n}p-${w}`);
    if ((w === 390 && n === 4) || (w === 1024 && n === 5) || (w === 1440 && n === 2)) {
      const s = await playHuman(page);
      check(`responsive ${w}px ${n}p: the whole game plays and ends without sideways scroll`, (await page.locator('.end--game').count()) === 1 && (await overflow(page)) <= 0, JSON.stringify(s));
      if (n === 4) await shot(page, `end-${w}`);
    }
    await page.close();
  }
}

// ---------- the table: no card to follow, the landing mark, the sail animation, the reckoning ----------
if (inPart(3)) {
  const page = await newPage(1280, 900, {}, () => {
    window.__sail = { seen: 0 };
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => { if (document.querySelector('.pawn.is-sailing')) window.__sail.seen++; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    });
  });
  await setup(page, { players: 3, types: ['human', 'easy', 'easy'], names: ['Mia'], q: 'seed=5', delay: 200 });
  const seen = { void: '', trump: false, discard: false, landing: '', reckon: '', trumps: new Set(), wrong: 0, preview: '' };
  const deadline = Date.now() + 160000;
  const st = newStats();
  while (Date.now() < deadline) {
    if (await page.locator('.end--game').count()) break;
    const r = await page.evaluate(() => {
      const c = document.querySelector('.trumpchip'); const m = document.querySelector('.ring__trumps'); const p = document.querySelector('.ring .pawn');
      const land = document.querySelector('.isle.is-landing');
      return { c: c && c.dataset.cargo, m: m && m.dataset.cargo, at: p && p.closest('.ring__isle').dataset.island, chipAt: c && c.dataset.island, landing: land ? `${Number(land.closest('.ring__isle').dataset.island) + 1}|${document.getElementById('ring-caption').textContent}` : '',
        trump: !!document.querySelector('.tplay .mark--trump'), discard: !!document.querySelector('.tplay .mark--discard') };
    });
    if (r.c && r.m) { seen.trumps.add(r.c); if (r.c !== r.m || r.at !== r.chipAt) seen.wrong++; }
    if (r.landing && !seen.landing) { seen.landing = r.landing; await shot(page, 'landing-mark-1280'); }
    seen.trump = seen.trump || r.trump; seen.discard = seen.discard || r.discard;
    if (!seen.void && await page.locator('.situation--void').count()) {
      seen.void = await page.textContent('#situation');
      const all = await page.locator('.hand .card').count();
      if ((await page.locator('.hand .card.is-legal').count()) !== all) seen.void = '';
      await page.locator('.hand .card').first().hover().catch(() => {});
      seen.preview = await page.textContent('#preview').catch(() => '');
      await shot(page, 'void-1280');
    }
    if (!seen.reckon && await page.locator('#continue').count()) {
      seen.reckon = await page.textContent('.summary');
      await shot(page, 'reckoning-1280', false);
    }
    await humanStep(page, st);
  }
  check('no card to follow: the callout says any card may be played, and every card may', /No (Spice|Pearls|Silk|Amber): play any card/.test(seen.void), seen.void.slice(0, 160));
  check('no card to follow: the hint under the hand says what the card would do', seen.preview.length > 20, seen.preview);
  check('trick: trumps and discards are tagged on the table', seen.trump && seen.discard);
  check('ring: with a serpent in the trick, the island Sinbad would reach is marked and named in the caption', /^(\d)\|\d+ serpents? in the trick: Sinbad (would sail|sails) to island \1 /.test(seen.landing), seen.landing);
  check('trumps: the ring, the ship and the chip beside the hand always agree, and trumps change during the game', seen.wrong === 0 && seen.trumps.size >= 3, `${[...seen.trumps]}, ${seen.wrong} mismatches`);
  check('sail: the ship slid round the ring (the sail animation ran)', (await page.evaluate(() => window.__sail.seen)) > 0);
  check('reckoning: the arithmetic is on screen (+tricks, +cubes, -serpents, voyage score, total)', /Tricks[\s\S]*\+1 each[\s\S]*Treasure[\s\S]*silver, gold[\s\S]*Serpents[\s\S]*Voyage score[\s\S]*Total/.test(seen.reckon) && /[+]\d/.test(seen.reckon) && /\u2212\d/.test(seen.reckon), seen.reckon.replace(/\s+/g, ' ').slice(0, 160));
  check('game ends with a ranking and final-voyage points', (await page.locator('.end--game').count()) === 1 && (await page.locator('.rank__last').count()) === 3);
  await shot(page, 'end-3p-1280', false);
  await page.close();
}
if (inPart(4)) {
  // the slide starts where the ship was and passes over every island between
  const page = await newPage(1280, 900, {}, () => {
    window.__paths = [];
    const real = Element.prototype.animate;
    Element.prototype.animate = function (k, o) { if (this.classList.contains('pawn')) window.__paths.push({ n: k.length, last: k[k.length - 1].transform, ms: o.duration }); return real.call(this, k, o); };
  });
  await setup(page, { players: 4, types: ['easy', 'easy', 'easy', 'easy'], q: 'seed=6', delay: 250 });
  await page.waitForFunction(() => window.__paths.length >= 6, null, { timeout: 60000 }).catch(() => {});
  const paths = await page.evaluate(() => window.__paths);
  check('sail: the slide has a point for every island passed, ends on the new island, and longer sails take longer', paths.length >= 6 && paths.every((p) => p.n >= 2 && /^translate\(0px, 0px\)$/.test(p.last)) && paths.some((p) => p.n > 2) && new Set(paths.map((p) => p.ms)).size > 1, JSON.stringify(paths.slice(0, 6)));
  await page.close();
}
if (inPart(4)) {
  // reduced motion: no sail animation runs
  const page = await newPage(1280, 900, { reducedMotion: 'reduce' }, () => {
    window.__sail = { seen: 0 };
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => { if (document.querySelector('.pawn.is-sailing')) window.__sail.seen++; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    });
  });
  await setup(page, { players: 2, types: ['human', 'easy'], q: 'seed=5', delay: 200 });
  const st = newStats();
  const t0 = Date.now();
  while (Date.now() - t0 < 40000 && st.plays < 10) await humanStep(page, st);
  check('reduced motion: the ship still moves but no sail animation runs', st.plays >= 10 && (await page.evaluate(() => window.__sail.seen)) === 0 && (await page.locator('.log__item--sail').count()) > 0, JSON.stringify(st));
  await page.close();
}
if (inPart(1)) {
  // watch the bots: one click, no hand, finishes
  const page = await newPage();
  await page.goto(`${BASE}?botdelay=0&seed=8`);
  await page.waitForSelector('#setup-form');
  await page.check('input[name=players][value="3"]');
  await page.click('[data-action=watch-bots]');
  await page.waitForSelector('.end--game', { timeout: 120000 });
  check('watch the bots: a game with every seat a bot runs to the end with no hand shown', (await page.locator('.hand .card').count()) === 0 && (await page.locator('.rank').count()) === 3);
  await page.close();
}

// ---------- keyboard ----------
if (inPart(3)) {
  const page = await newPage();
  await setup(page, { q: 'seed=11' });
  await toFirstCard(page);
  await page.focus('.hand .card.is-legal');
  check('keyboard: focusing a card shows its hint', (await page.textContent('#preview')).length > 10);
  await page.keyboard.press('ArrowRight');
  check('keyboard: arrow keys move along the hand', await page.evaluate(() => document.activeElement.classList.contains('card')));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  check('keyboard: Enter on a focused card plays it or explains why not', (await page.locator('#note').count()) === 1);
  await page.close();
}

check('console is clean (no errors, warnings, failed requests)', problems.length === 0, problems.slice(0, 5).join(' || '));

await browser.close();
close();
console.log(`screenshots: ${SHOTS}`);
done();
