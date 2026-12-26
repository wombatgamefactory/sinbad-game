// ui-node.mjs - Node-level checks of the UI's pure parts: the table model and its frames (the
// event reducer must land exactly on the live state after every action, in every variant), the
// sentences, the clone-and-apply hints, the landing/setup builders (Playtest rules generated from
// VARIANTS), the art ids against the manifest, and the pass-and-play hand-hiding rules.
// Sinbad: trumps and discards in the sentences and hints, where the ship would sail, the ring and its marks.
// Semantics: PERMANENTLY GREEN. Exit 1 on any failure. Run: node tests/ui-node.mjs

import fs from 'node:fs';
import { suite, position, play } from './lib.mjs';
import { createController } from '../src/ui/controller.js';
import { boardFromState, reduceBoard, buildFrames, sameBoard } from '../src/ui/board.js';
import { trickSentence, tiebreakText, turnPrompt, previewText, winnerBanner, tiedGroups, waitingText, handEndText, playSituation, situationText, serpentsText, signed } from '../src/ui/text.js';
import { previewCard } from '../src/ui/preview.js';
import { makeVm } from '../src/ui/viewmodel.js';
import { tableHtml, seatsHtml, handBoxHtml, sideHtml, coverHtml, handSummaryHtml, gameEndHtml, statusHtml, endBarHtml, ringHtml, trickHtml, seatHtml, prizeChipHtml } from '../src/ui/components.js';
import { landingHtml, howToPlayHtml, rulesPanelHtml, seatTypeOptions, uniqueNames, DEFAULT_SETUP, RULEBOOK_URL, safeCode, PLAYER_COUNTS, humanCount, variantText } from '../src/ui/landing.js';
import { SHIP_ID, shipImg, useManifest, assetUrl, builtInIds, img, cardImg, cardBackImg, badgeImg, esc } from '../src/ui/assets.js';
import { GAME_NAME, GAME_SLUG, GAME_TAGLINE, PUBLISH_URL } from '../src/game-config.js';
import { botLevels } from '../src/bots/index.js';
import {
  SUIT_NAMES, startGame, applyAction, getValidActions, describeEvent, makeRng, rngPick, VARIANTS, fullDeck, cardFace, viewFor, cloneState,
} from '../src/engine/index.js';

const { check, done } = suite('ui-node');
const BAD = /undefined|NaN|\[object/;

// ---------- config and the page ----------
{
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  check('config: name, slug and address are set', GAME_NAME.length > 0 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(GAME_SLUG) && /^https:\/\/.+\/$/.test(PUBLISH_URL));
  const tokens = [...new Set(html.match(/\{\{[A-Z_]+\}\}/g) || [])];
  console.log(`  info: index.html still has ${tokens.length} unfilled token(s)${tokens.length ? `: ${tokens.join(' ')}` : ''}`);
  check('index.html: one app root, one module script, the consent loader before gtag, nothing loads on localhost', /id="app"/.test(html) && /type="module" src="src\/ui\/main\.js"/.test(html)
    && html.indexOf('cdn-cookieyes.com') < html.indexOf('googletagmanager.com/gtag/js') && /localhost/.test(html));
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  check('package.json: the scripts the workflow relies on', ['dev', 'test', 'test:browser', 'sim', 'qa', 'sweep'].every((k) => pkg.scripts[k]) && pkg.type === 'module');
}

// ---------- art ids against the manifest ----------
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../assets/manifest.json', import.meta.url), 'utf8'));
  const ids = new Set(manifest.assets.map((a) => a.id));
  check('assets: every built-in art id is in the manifest', builtInIds().every((id) => ids.has(id)), builtInIds().filter((id) => !ids.has(id)).join(','));
  check('assets: all 40 cards resolve to a face in the manifest', fullDeck().every((c) => ids.has(cardFace(c))));
  check('assets: every file the manifest calls real or placeholder exists', manifest.assets.filter((a) => a.status !== 'missing').every((a) => fs.existsSync(new URL(`../assets/${a.file}`, import.meta.url))));
  check('assets: one ship, built in, in the manifest and on disk; the retired ships and the old how-to-play card are gone', SHIP_ID === 'dhow-ivory' && ids.has(SHIP_ID) && builtInIds().includes(SHIP_ID)
    && fs.readdirSync(new URL('../assets/ships/', import.meta.url)).sort().join() === 'dhow-ivory.webp,dhow.svg' && !manifest.assets.some((a) => /how-to-play|dhow-(black|purple|magenta|brown)/.test(a.id)) && !fs.readdirSync(new URL('../assets/cards/', import.meta.url)).some((f) => /how-to-play/.test(f)));
  check('assets: shipImg keeps the dhow aspect ratio', /data-asset="dhow-ivory"/.test(shipImg()) && /width="256" height="215"/.test(shipImg()));
  check('assets: the manifest\'s byte total is the sum of its files', manifest.total_bytes === manifest.assets.reduce((a, x) => a + (x.bytes || 0), 0));
  check('assets: no absolute or Windows path in the manifest', manifest.assets.every((a) => !/^([A-Za-z]:|[\\/])/.test(a.file) && !/\\/.test(a.file)));
  check('assets: the UI\'s art ids are all built in', ['card-back', 'favicon', 'avatar-1', 'avatar-5', 'badge-spice', 'badge-pearls', 'island-silk-a', 'dhow-ivory', 'hero-wide', 'serpent-black'].every((id) => builtInIds().includes(id)));
  check('assets: every manifest id the UI needs is built in (cards, islands, ships, badges)', manifest.assets.filter((a) => /^(card-|island-|dhow-(?!svg)|badge-|avatar-)/.test(a.id)).every((a) => builtInIds().includes(a.id)));
  useManifest(manifest);
  check('assets: assetUrl resolves by manifest id and refuses an unknown id', assetUrl('badge-pearls') === 'assets/icons/badge-pearls.webp' && assetUrl('card-spice-7') === 'assets/cards/card-spice-7.webp' && assetUrl('card-red-7') === null);
  check('assets: an unknown id gives a text chip, not a broken image', /asset-chip/.test(img('nope', { label: 'Nope' })) && !/<img/.test(img('nope')));
  check('assets: a card with art is an <img> by manifest id', /<img/.test(cardImg('spice-7')) && /cards\/card-spice-7\.webp/.test(cardImg('spice-7')));
  check('assets: a card with no art is drawn as a face with its number, cargo shape and a label', (() => {
    useManifest({ assets: [] });
    const ok = /cardchip--spice/.test(cardImg('spice-7')) && />7</.test(cardImg('spice-7')) && /aria-label="Spice 7"/.test(cardImg('spice-7')) && !BAD.test(cardBackImg()) && !BAD.test(badgeImg('spice'));
    useManifest(manifest);
    return ok;
  })());
}

// ---------- sentences ----------
{
  const names = ['Mia', 'Sam', 'Ann', 'Bo'];
  // Silk is trumps. Mia leads Spice 4, Sam follows Spice 7, Ann discards Amber 10, Bo trumps with Silk 5.
  const g = position({ hands: [['spice-4', 'pearls-2', 'pearls-3'], ['spice-7', 'silk-3', 'silk-4'], ['amber-10', 'silk-2', 'amber-4'], ['silk-5', 'silk-8', 'amber-5']], leader: 0 });
  const ev = play(g, 'spice-4', 'amber-10', 'silk-5');
  const won = ev.find((e) => e.type === 'trick-won');
  const s = trickSentence(g.tricks[0], won, names);
  check('sentence: a lead, a follow, a discard and a trump, the winner and the serpents', s === 'Mia led Spice 4; Sam followed with Spice 7; Ann discarded Amber 10; Bo trumped with Silk 5 and wins. Bo takes the silver and 2 serpents.', s);
  check('banner: says who won with what, and a trump', winnerBanner({ winner: 1, card: 'silk-9', mode: 'trump' }, names) === 'Sam wins with Silk 9 (a trump)');
  check('banner: the cube, with or without serpents', winnerBanner({ winner: 1, card: 'silk-9', mode: 'lead', cube: 'gold' }, names) === 'Sam wins with Silk 9, taking the gold' && winnerBanner({ winner: 1, card: 'silk-9', mode: 'lead', cube: 'silver', serpents: 1 }, names) === 'Sam wins with Silk 9, taking the silver and 1 serpent');
  check('banner: second person for You, and the serpents', winnerBanner({ winner: 0, card: 'spice-9', mode: 'lead', serpents: 2 }, ['You', 'Sam']) === 'You win with Spice 9, taking 2 serpents');
  const t = (hand, lead = 'spice-4', opts = {}) => {
    const x = position({ players: 3, hands: [[lead, 'pearls-1', 'pearls-5'], hand, ['spice-2', 'pearls-2', 'pearls-6']], leader: 0, ...opts });
    x.manualSeats = [0, 1, 2];
    play(x, lead);
    return viewFor(x, 1);
  };
  const lead = position({ players: 3, hands: [['spice-4', 'pearls-1'], ['silk-3', 'amber-3'], ['spice-2', 'pearls-2']], leader: 0 });
  check('prompt: a lead names the prize and the trumps', /^You lead, for a silver cube\. .*Silk is trumps\.$/.test(turnPrompt(viewFor(lead, 0)))
    && (() => { const x = cloneState(lead); x.cubes[0] = ['gold']; const y = cloneState(lead); y.cubes[0] = []; return /for a gold chest\./.test(turnPrompt(viewFor(x, 0))) && /^You lead\. No treasure is left here\. Play/.test(turnPrompt(viewFor(y, 0))); })()
    && /^You lead\. Play/.test(turnPrompt(viewFor(position({ players: 3, hands: [['spice-1', 'spice-2'], ['spice-3', 'silk-2'], ['spice-4', 'silk-3']], rules: { CUBES: 'none' } }), 0))), turnPrompt(viewFor(lead, 0)));
  check('prompt: must follow; the only card', /You hold Spice, so you must follow/.test(turnPrompt(t(['spice-3', 'spice-9', 'silk-3']))) && /Spice 3 is the only card you can play/.test(turnPrompt(t(['spice-3', 'silk-9', 'silk-3']))));
  check('prompt: void with a trump, and void without', /Silk is trumps and can win; any other card cannot/.test(turnPrompt(t(['silk-3', 'amber-9', 'amber-3']))) && /You have no trumps, so it cannot win/.test(turnPrompt(t(['pearls-3', 'amber-9', 'amber-3']))));
  const sit = (v) => situationText(playSituation(v));
  check('situation: follow names the cargo', sit(t(['spice-3', 'spice-9', 'silk-3'])).title === 'Follow Spice' && /only|must play your Spice 3/.test(sit(t(['spice-3', 'silk-9', 'silk-3'])).body));
  check('situation: void with trumps says what beats what, and that serpents move Sinbad', /any Silk card beats every Spice card/.test(sit(t(['silk-3', 'amber-9', 'amber-3'])).body) && /takes Sinbad one island further/.test(sit(t(['silk-3', 'amber-9', 'amber-3'])).tip));
  check('situation: void without trumps, and void when trumps are led', /no Silk \(trumps\) either/.test(sit(t(['pearls-3', 'amber-9', 'amber-3'])).body) && /Silk is trumps too, so nothing you play can win/.test(sit(t(['pearls-3', 'amber-9', 'amber-3'], 'silk-4')).body));
  check('situation: a lead has no callout text', situationText(playSituation(viewFor(lead, 0))) === null && playSituation(viewFor(lead, 0)).kind === 'lead');
  check('serpentsText', serpentsText(1) === '1 serpent' && serpentsText(3) === '3 serpents');
}
{
  const names = ['Ann', 'Bo', 'Cy'];
  const mk = (tied, winners, shared, used, lastHand) => ({ tiedOnTotal: tied, winners, shared, tiebreakUsed: used, winningScore: 14, lastHand, ranking: [] });
  const t1 = tiebreakText(mk([0, 1], [1], false, true, [3, 6, 0]), names);
  check('tiebreak text: most points in the final voyage decides, tied players only', /^Ann and Bo tied on 14\. Tiebreak: most points in the final voyage\. Points in the final voyage: Ann 3, Bo 6\. Bo wins\.$/.test(t1), t1);
  const t2 = tiebreakText(mk([0, 1], [0, 1], true, false, [4, 4, 0]), names);
  check('tiebreak text: a shared win says shared', /Still level, so the win is shared\.$/.test(t2), t2);
  const t3 = tiebreakText(mk([0, 1, 2], [0, 1], true, true, [5, 5, 2]), names);
  check('tiebreak text: a three-way tie with two level on the final voyage shares between those two', /^Ann, Bo and Cy tied on 14\. Tiebreak: most points in the final voyage\. Points in the final voyage: Ann 5, Bo 5, Cy 2\. Ann and Bo share the win\.$/.test(t3), t3);
  check('tiebreak text: no tie at the top says nothing', tiebreakText(mk([0], [0], false, false, [3, 2, 1]), names) === '');
  check('tied groups: only groups of two or more', JSON.stringify(tiedGroups({ ranking: [{ seat: 0, total: 9 }, { seat: 1, total: 9 }, { seat: 2, total: 4 }] })) === '[[0,1]]');
  check('voyage end text: names every score, with the arithmetic when given', handEndText({ handNo: 0, scores: [3, 5, 0] }, names) === 'Voyage 1 scores: Ann 3, Bo 5, Cy 0.'
    && handEndText({ handNo: 1, scores: [1, -2, 0], lines: [{ trickScore: 3, cubeScore: 2, serpentScore: -4 }, { trickScore: 1, cubeScore: 0, serpentScore: -3 }, { trickScore: 0, cubeScore: 0, serpentScore: 0 }] }, names) === 'Voyage 2 scores: Ann +3 +2 -4 = 1, Bo +1 +0 -3 = -2, Cy +0 +0 +0 = 0.');
  check('waiting text: bot, human, You and the end', waitingText({ phase: 'play', toAct: 1 }, names, ['human', 'easy', 'human']) === 'Bo is thinking.'
    && waitingText({ phase: 'play', toAct: 0 }, ['You', 'x'], ['human', 'easy']) === 'You are to play.' && waitingText({ phase: 'over', toAct: null }, names, []) === 'Game over.');
}

// ---------- clone-and-apply hints ----------
{
  const g = position({ hands: [['spice-8', 'spice-1', 'pearls-1'], ['spice-2', 'spice-9', 'pearls-2'], ['spice-3', 'spice-5', 'pearls-3'], ['spice-4', 'spice-10', 'pearls-4']], leader: 0 });
  const before = JSON.stringify(g);
  const lead = previewCard(g, 'spice-8');
  check('preview: leading is a lead hint and never touches the real state', lead.kind === 'lead' && JSON.stringify(g) === before);
  play(g, 'spice-8');
  const lose = previewCard(g, 'spice-2');
  const win = previewCard(g, 'spice-9');
  check('preview: a card that cannot beat the lead says so, with who is ahead', lose.kind === 'follow' && lose.mode === 'follow' && !lose.wins && lose.winnerSeat === 0 && lose.winnerCard === 'spice-8' && lose.remaining === 2 && lose.serpents === 0 && lose.sailTo === 0);
  check('preview: a card that beats the lead says it would win as it stands', win.wins && !win.final && win.remaining === 2);
  check('preview: a card that may not be played has no hint', previewCard(g, 'pearls-2') === null && previewCard(g, 'nope') === null);
  play(g, 'spice-9', 'spice-3');
  const last = previewCard(g, 'spice-4');
  const lastWin = previewCard(g, 'spice-10');
  const names = ['A', 'B', 'C', 'D'];
  check('preview: the last card of a trick knows the final result', last.final && !last.wins && last.winnerSeat === 1 && lastWin.final && lastWin.wins);
  check('preview: the last card of a trick knows the serpents it takes and where Sinbad goes', lastWin.serpents === 2 && lastWin.sailTo === 2 && lastWin.sailToCargo === 'amber' && last.serpents === 0
    && /Sinbad then sails to island 3 \(Amber\): Amber becomes trumps, for a silver\.$/.test(previewText(lastWin, names)) && /wins the trick, the silver and 2 serpents: 0 points\./.test(previewText(lastWin, names)) && /No serpents, so Silk stays trumps, for a gold\.$/.test(previewText(last, names)), previewText(lastWin, names));
  const g2 = position({ hands: [['spice-8', 'spice-1', 'pearls-1'], ['silk-2', 'amber-9', 'pearls-10'], ['spice-3', 'spice-5', 'pearls-3'], ['spice-4', 'spice-10', 'pearls-4']], leader: 0 });
  const lead1 = previewCard(g2, 'spice-1');
  check('preview: a serpent lead says where Sinbad would go as it stands; a clean lead says nothing about sailing', / 1 serpent so far: Sinbad would sail to island 2 \(Spice\), for a silver\.$/.test(previewText(lead1, names)) && !/Sinbad/.test(previewText(previewCard(g2, 'spice-8'), names)));
  play(g2, 'spice-1');
  const tr = previewCard(g2, 'silk-2'); const dis = previewCard(g2, 'pearls-10');
  check('preview: a trump would win and is named as one; a discard cannot', tr.mode === 'trump' && tr.wins && /It is a trump\./.test(previewText(tr, names)) && dis.mode === 'discard' && !dis.wins && /it cannot win/.test(previewText(dis, names)));
  check('preview: serpents already in the trick are counted (1 + 2 = 3 islands)', dis.serpents === 3 && dis.sailTo === 3 && tr.serpents === 1);
  const same = position({ players: 2, hands: [['spice-4', 'spice-6'], ['spice-1', 'spice-9']], ship: 3, leader: 0 });
  play(same, 'spice-4');
  check('preview: a sail to a matching island says trumps stay', /to island 5 \(Pearls\): Pearls stays trumps, for a silver\./.test(previewText(previewCard(same, 'spice-1'), names)));
  check('preview text: short enough for the space kept for it on a phone (five lines), with the longest names', [lead, lose, win, last, lastWin, tr, dis, lead1].every((p) => previewText(p, Array(4).fill('Bartholomew Jone')).length <= 170), String(Math.max(...[lead, lose, win, last, lastWin, tr, dis, lead1].map((p) => previewText(p, Array(4).fill('Bartholomew Jone')).length))));
  check('preview text: reads as English with no raw values', [lead, lose, win, last, lastWin, tr, dis].every((p) => !BAD.test(previewText(p, names)) && previewText(p, names).length > 10));
  check('cloneState: a deep, independent copy', (() => { const c = cloneState(g); c.hands[0].pop(); c.totals[0] = 99; return g.totals[0] !== 99 && JSON.stringify(cloneState(g)) === JSON.stringify(g); })());
}

// ---------- the table model: events land exactly on the live state ----------
{
  const CONFIGS = [{ rules: {} }, { rules: { TWINS: 'apart' } }, { rules: { VOYAGES: 'four', SCORING: 'serpents' } }];
  let actions = 0; let drift = 0; let firstDrift = ''; let framesBad = 0; let modals = 0; let handEnds = 0; let decided = 0; let tricks = 0; let games = 0; let sailFrames = 0; let sailEvents = 0;
  for (const cfg of CONFIGS) {
    for (let seed = 1; seed <= 10; seed++) {
      for (const players of [2, 3, 4, 5]) {
        for (const humans of [[0], [0, 2], []]) {
          if (humans.some((h) => h >= players)) continue;
          if (!(seed <= 3 || humans.length === 1)) continue;
          const started = startGame({ seed: seed * 7 + players, players, rules: cfg.rules });
          games++;
          const state = started.state;
          const names = Array.from({ length: players }, (_, i) => `P${i + 1}`);
          let board = boardFromState(state, humans);
          const rng = makeRng(`b${seed}${players}`);
          while (state.phase !== 'over') {
            const action = rngPick(rng, getValidActions(state));
            const events = applyAction(state, action);
            const ctx = { names, describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s] };
            const frames = buildFrames(board, events, ctx);
            actions++;
            if (frames.length) board = frames[frames.length - 1].board;
            const live = boardFromState(state, humans);
            if (!sameBoard(board, live)) { drift++; if (!firstDrift) firstDrift = `${JSON.stringify(cfg.rules)} seed ${seed} p${players}: ${diffKeys(board, live)}`; board = live; }
            for (const f of frames) {
              if (f.hold === Infinity && !f.modal) framesBad++;
              if (f.modal) modals++;
              if (f.kind === 'decided') { decided++; if (!f.board.trick || !f.board.banner || f.board.trick.winner === undefined) framesBad++; }
              if (f.kind === 'resolve') { tricks++; if (!f.log || !/\.$/.test(f.log)) framesBad++; }
            }
            const he = events.filter((e) => e.type === 'voyage-ended').length;
            sailEvents += events.filter((e) => e.type === 'sailed').length;
            sailFrames += frames.filter((f) => f.kind === 'sail').length;
            for (const f of frames.filter((x) => x.kind === 'sail')) if (!f.sail || f.sail.to !== (f.sail.from + f.sail.islands) % 8 || f.board.ship !== f.sail.to || !/^Sinbad sails/.test(f.log)) framesBad++;
            handEnds += he;
            if (frames.filter((f) => f.modal).length !== he) framesBad++;
            if (events.some((e) => e.type === 'trick-won' && !frames.some((f) => f.kind === 'decided'))) framesBad++;
          }
        }
      }
    }
  }
  check('board: walking the events lands exactly on the live state, every action, every variant', drift === 0, `${actions} actions in ${games} games, ${drift} drifts, first: ${firstDrift}`);
  check('board: frames are well formed (a decided beat per trick, one modal per voyage end, one beat per sail, with the ship already on its new island)', framesBad === 0 && modals === handEnds && handEnds > 100 && decided === tricks && tricks > 1000 && sailFrames > 1000 && sailFrames === sailEvents, `bad ${framesBad}, modals ${modals}, voyage ends ${handEnds}, decided ${decided}, tricks ${tricks}, sail frames ${sailFrames}`);
}
function diffKeys(a, b) {
  const keys = Object.keys(a).filter((k) => !['fx', 'last', 'banner'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return keys.map((k) => `${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`).join(' | ');
}
{
  // The last trick of a hand plays itself: the frames must show the trick, the reckoning, and then the new deal.
  let seen = 0; let ok = true;
  for (let seed = 1; seed <= 8; seed++) {
    const { state } = startGame({ seed, players: 4 });
    let board = boardFromState(state, [0]);
    const rng = makeRng(`z${seed}`);
    while (state.phase !== 'over') {
      const action = rngPick(rng, getValidActions(state));
      const events = applyAction(state, action);
      const frames = buildFrames(board, events, { names: ['A', 'B', 'C', 'D'], describe: describeEvent, trickText: trickSentence, liveHands: (s) => state.hands[s] });
      if (frames.length) board = frames[frames.length - 1].board;
      if (events.some((e) => e.type === 'voyage-ended')) {
        seen++;
        const kinds = frames.map((f) => f.kind);
        const iEnd = kinds.indexOf('hand-end');
        const iNext = kinds.indexOf('deal');
        if (!(state.phase === 'over' ? iNext === -1 : iNext > iEnd)) ok = false;
        if (frames[iEnd].board.trickNo !== state.handSize && state.phase !== 'over') { /* the board at the reckoning still shows the full hand */ }
      }
    }
  }
  check('board: a voyage end shows the reckoning before the next deal', seen >= 20 && ok, `${seen} voyage ends`);
  const b0 = boardFromState(startGame({ seed: 1, players: 3 }).state, [0]);
  check('board: reduceBoard returns a fresh copy and ignores unknown events', reduceBoard(b0, { type: 'nope' }) !== b0 && sameBoard(reduceBoard(b0, { type: 'nope' }), b0));
}

// ---------- landing and setup ----------
{
  const levels = botLevels();
  const html = landingHtml(levels, DEFAULT_SETUP, '');
  check('landing: a radio per player count and five seat forms', PLAYER_COUNTS.every((n) => html.includes(`name="players" value="${n}"`)) && (html.match(/class="seatform"/g) || []).length === 5);
  check('landing: the Playtest rules panel has one row per VARIANTS entry, each with its options and description', (html.match(/class="rule"/g) || []).length === VARIANTS.length
    && VARIANTS.every((v) => html.includes(`name="rule-${v.name}"`) && v.values.every((x) => html.includes(esc(variantText(v).values[x]))) && html.includes(esc(variantText(v).description))));
  check('landing: every switch has player-facing text (no raw codes), the standard named in its description', VARIANTS.every((v) => {
    const t = variantText(v);
    return t.label.length > 3 && t.description.length > 60 && v.values.every((x) => t.values[x] && t.values[x] !== x) && /Standard/.test(t.description);
  }));
  check('landing: the pills (2-5 best 3-4, 25-35, 10+, 1 to 10), the hook, and watch-the-bots; no trace of the old how-to-play card', /2-5/.test(html) && /best 3-4/.test(html) && /25-35/.test(html) && /10\+/.test(html) && /1 to 10/.test(html) && html.includes(esc(GAME_TAGLINE)) && /data-action="watch-bots"/.test(html) && /hero-wide|The Voyages of Sinbad/.test(html) && !/how-to-play card/i.test(html));
  const how = howToPlayHtml();
  const steps = ['Play', 'Win', 'Take', 'Sail'];
  check('how to play: the four steps in order, the scoring and the 1 to 10 range', steps.every((k, i) => how.includes(`<h4>${k}</h4>`) && (i === 0 || how.indexOf(`<h4>${k}</h4>`) > how.indexOf(`<h4>${steps[i - 1]}</h4>`)))
    && /\+1 per trick won, \+1 per silver cube, \+2 per gold chest, &minus;1 per serpent/.test(how) && /the silver cube from Sinbad's island/.test(how) && /If the silver has gone, the gold chest is the prize/.test(how) && /One on every 1 and two on every 10/.test(how) && /one for a 1, two for a 10/.test(how) && /1 to 10/.test(how));
  check('landing: the panel marks the standard value and has a reset', /\(standard\)/.test(rulesPanelHtml(DEFAULT_SETUP)) && /data-action="reset-rules"/.test(html));
  check('landing: Play forced cards for me is off by default and explained', /Play forced cards for me/.test(html) && !/id="autoPlayForced" checked/.test(html));
  check('landing: How to play and the rule book link are on the page', /How to play/.test(html) && html.includes(RULEBOOK_URL) && howToPlayHtml().includes(RULEBOOK_URL));
  check('landing: the bug-free text (no undefined / NaN / [object])', !BAD.test(html) && !BAD.test(howToPlayHtml()));
  check('landing: the contact for bug reports is not on the page as a raw address', !/@/.test(html));
  check('seat menu: human and the three levels, a missing level disabled', /value="human"/.test(seatTypeOptions(levels, 'human')) && /value="hard"/.test(seatTypeOptions(levels, 'easy'))
    && /disabled/.test(seatTypeOptions(levels.filter((l) => l.id !== 'hard'), 'easy')));
  check('seat menu: simulator-only bots are not offered', !/value="high"/.test(seatTypeOptions(levels, 'easy')) && !/value="low"/.test(seatTypeOptions(levels, 'easy')));
  check('setup: names made unique, case-insensitive', JSON.stringify(uniqueNames(['Sam', 'sam', '', 'Ann', 'SAM'])) === '["Sam","sam 2","","Ann","SAM 3"]');
  check('setup: the rules code of a setup', safeCode(DEFAULT_SETUP) === 'std' && safeCode({ players: 4, rules: { TWINS: 'apart' } }) === 'twins-apart' && safeCode({ players: 4, rules: { TWINS: 'nonsense' } }) === 'std');
  check('setup: humans counted over the seats in play only', humanCount({ players: 3, seats: [{ type: 'human' }, { type: 'easy' }, { type: 'human' }, { type: 'human' }] }) === 2);
}

// ---------- pass-and-play: hands stay hidden ----------
{
  const ui = { selected: null, note: '', panels: {}, frame: null, modal: null };
  const mk = (seats, reveal) => {
    const ctl = createController({ seats, seed: 21 });
    if (reveal !== undefined) ctl.reveal(reveal);
    return ctl;
  };
  const lone = mk([{ type: 'human' }, { type: 'easy' }, { type: 'easy' }]);
  const vmLone = makeVm({ ctl: lone, ui, board: boardFromState(lone.state, lone.humanSeats), log: [] });
  check('viewmodel: a lone human always has their hand on show, with a reason or a hint on every card when it is their turn to play', vmLone.hand !== null && vmLone.hand.length === 13 && (!vmLone.myTurn || vmLone.state.phase !== 'play' || vmLone.hand.every((c) => vmLone.reasons.has(c))));
  const duo = mk([{ type: 'human', name: 'A' }, { type: 'human', name: 'B' }, { type: 'easy' }]);
  const vmCover = makeVm({ ctl: duo, ui, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: with two humans no hand is shown until the next human confirms', duo.needsHandoff() ? vmCover.hand === null : true);
  if (duo.isHumanTurn()) duo.reveal(duo.toAct());
  const vmShown = makeVm({ ctl: duo, ui, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: after the cover is confirmed the hand of that human is shown', !duo.isHumanTurn() || (vmShown.hand !== null && vmShown.shown === duo.toAct()));
  const cover = coverHtml({ names: duo.names }, 1);
  check('cover: names the player and shows no card, trick or score', /Pass to B/.test(cover) && !/class="hand"|cardimg|cardchip|tplay|Total/.test(cover));
  const replay = makeVm({ ctl: duo, ui: { ...ui, frame: { board: boardFromState(duo.state, duo.humanSeats) } }, board: boardFromState(duo.state, duo.humanSeats), log: [] });
  check('viewmodel: while a replay frame is on screen with two humans, no hand is shown', replay.hand === null || replay.shown === null);
}

// ---------- screens ----------
{
  const ui = { selected: null, note: '', panels: {}, frame: null, modal: null };
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }, { type: 'easy' }], seed: 31 });
  let guard = 0; let screens = 0; let bad = '';
  const rng = makeRng('scr');
  let sawSummary = false; let sawEnd = false; let sawPlay = false;
  while (guard++ < 400) {
    ctl.runBots();
    const board = boardFromState(ctl.state, ctl.humanSeats);
    const vm = makeVm({ ctl, ui, board, log: ctl.log.map((l) => ({ text: l.text, kind: 'info' })) });
    const html = [tableHtml(vm), seatsHtml(vm), handBoxHtml(vm), sideHtml(vm), statusHtml(vm)].join('');
    screens++;
    if (BAD.test(html) && !bad) bad = (html.match(/.{40}(undefined|NaN|\[object).{20}/) || ['?'])[0];
    if (ctl.isFinished()) {
      const end = gameEndHtml(vm) + endBarHtml(vm);
      if (BAD.test(end) && !bad) bad = 'end';
      sawEnd = true;
      check('end screen: ranks everyone, names a winner, offers Play again and Stats', (end.match(/class="rank/g) || []).length >= 4 && /Play again/.test(end) && /data-action="open-stats"/.test(end));
      break;
    }
    if (ctl.state.handLog.length && !sawSummary) {
      const rec = ctl.state.handLog[0];
      const html2 = handSummaryHtml(vm, { kind: 'hand', handNo: 0, event: { handNo: 0, tricksWon: rec.tricksWon, scores: rec.scores, totals: rec.scores } });
      sawSummary = true;
      check('voyage summary: a row per player, the arithmetic and a Lay the next ring button', (html2.match(/<tr/g) || []).length >= 5 && /Lay the next ring/.test(html2) && /Serpents/.test(html2) && !BAD.test(html2));
      const noSerp = handSummaryHtml(vm, { kind: 'hand', handNo: 0, event: { handNo: 0, tricksWon: rec.tricksWon, serpentsTaken: [0, 0, 0, 0, 0], scores: rec.scores, totals: rec.scores } });
      check('voyage summary: zero serpents shows 0, never -0', /num--serpents[^>]*><b>0<\/b>/.test(noSerp) && !/[−-]0/.test(noSerp.replace(/<[^>]*>/g, ' ')));
    }
    if (ctl.isHumanTurn()) {
      const legal = ctl.legalActions();
      const myHtml = handBoxHtml(vm);
      if (ctl.state.phase === 'play' && !sawPlay) { sawPlay = true; check('hand: every playable card is a button, every other dimmed with its reason', (myHtml.match(/is-legal/g) || []).length === legal.length && (myHtml.match(/is-blocked/g) || []).length === vm.hand.length - legal.length); }
      ctl.play(rngPick(rng, legal));
    }
  }
  check('screens: the table, hand, side and status render for the whole game with no raw values', screens > 20 && !bad, bad);
  check('screens: the summary, the end screen and a play were all reached', sawSummary && sawEnd && sawPlay);
  const seatZero = seatHtml(makeVm({ ctl, ui, board: boardFromState(ctl.state, ctl.humanSeats), log: [] }), 0);
  check('seat calc: a player with no serpents shows 0, never -0', /data-serpents="0"[^>]*><b>(0|[−+]\d+)<\/b>/.test(seatZero) && !/[−-]0/.test(seatZero.replace(/<[^>]*>/g, ' ')));
  {
    // the hand panel's trumps chip: Sinbad's island and its cargo
    const bd = boardFromState(ctl.state, ctl.humanSeats);
    const vm0 = makeVm({ ctl, ui, board: bd, log: [] });
    const html0 = handBoxHtml(vm0);
    const chip = (k) => new RegExp(`class="trumpchip trumpchip--${bd.ring[k]}" data-island="${k}" data-cargo="${bd.ring[k]}"`);
    check('hand panel: the trumps chip shows the cargo of the ship\'s island, by badge and name', vm0.hand !== null && chip(bd.ship).test(html0) && html0.includes(`data-asset="badge-${bd.ring[bd.ship]}"`) && html0.includes(SUIT_NAMES[bd.ring[bd.ship]]) && !BAD.test(html0));
    const next = (bd.ship + 1) % bd.ring.length;
    check('hand panel: the chip follows a sail', chip(next).test(handBoxHtml({ ...vm0, board: { ...bd, ship: next } })));
    const hidden = handBoxHtml({ ...vm0, hand: null, humanSeats: [0, 1], shown: null });
    check('hand panel: pass-and-play while hands are hidden shows no chip', !/trumpchip/.test(hidden) && /Hands are hidden/.test(hidden));
  }
}

// ---------- the Sinbad table: the ring, the marks, the trick, the arithmetic ----------
{
  const mk = (state, extra = {}) => ({ board: boardFromState(state, [0]), state, names: ['Mia', 'Sam', 'Ann', 'Bo'], types: ['human', 'easy', 'easy', 'easy'], humanSeats: [0], shown: 0, ui: { selected: null, panels: {} }, frame: null, view: null, myTurn: false, ...extra });
  const hands = () => [['spice-4', 'pearls-2', 'pearls-3'], ['spice-7', 'silk-3', 'silk-4'], ['amber-10', 'silk-2', 'amber-4'], ['silk-9', 'silk-8', 'pearls-1']];
  const start = position({ hands: hands(), leader: 0 });
  const r0 = ringHtml(mk(start));
  check('ring: eight islands in order, a clockwise arrow in each gap, one ship, on the trumps island', (r0.match(/class="ring__isle" data-island=/g) || []).length === 8 && (r0.match(/class="ring__arrow"/g) || []).length === 8 && (r0.match(/id="ship"/g) || []).length === 1 && (r0.match(/is-trumps/g) || []).length === 1 && !BAD.test(r0));
  check('ring: the middle names the trumps', /ring__trumps" data-cargo="silk"/.test(r0) && />Trumps</.test(r0));
  const marks = [...r0.matchAll(/data-island="(\d)"[\s\S]*?<\/li>/g)].map((m) => { const k = /isle__need"[^>]*>(\d)/.exec(m[0]); return k ? Number(k[1]) : 0; });
  check('ring: the next four islands say how many serpents would bring Sinbad there', JSON.stringify(marks) === '[0,1,2,3,4,0,0,0]', marks.join());
  check('ring: every island is described for a screen reader, trumps and distance included', /aria-label="Island 1, Silk\. Sinbad is here: Silk is trumps\. A gold chest with a silver cube inside\."/.test(r0) && /aria-label="Island 4, Pearls\. 3 serpents would bring Sinbad here\. A gold chest with a silver cube inside\."/.test(r0));
  check('ring: a chest on every island, and the prize in the middle and by the hand', (r0.match(/data-cubes="gold-silver"/g) || []).length === 8 && /ring__prize" data-prize="silver"/.test(r0) && /data-prize="silver"[^>]*aria-label="This trick is for a silver cube, worth 1"/.test(prizeChipHtml(mk(start))));
  {
    const x = cloneState(start); x.cubes[0] = []; x.cubes[1] = ['gold'];
    const h = ringHtml(mk(x));
    check('ring: an island with only the gold left, and one with none', (h.match(/data-cubes="gold"/g) || []).length === 1 && (h.match(/data-cubes=/g) || []).length === 7 && /No treasure left\."/.test(h) && /data-prize="none"/.test(h) && /Nothing</.test(prizeChipHtml(mk(x))));
    const none = position({ hands: start.hands, rules: { CUBES: 'none' } });
    check('CUBES=none: no cube, prize or cubes column anywhere', !/cube|chest|treasure|prize/i.test(ringHtml(mk(none))) && prizeChipHtml(mk(none)) === '' && !/cube|chest|treasure/i.test(seatHtml(mk(none), 0)));
  }
  check('ring: no serpents in the trick, no landing mark', !/is-landing/.test(r0));
  play(start, 'spice-4', 'spice-7', 'amber-10');
  const r1 = ringHtml(mk(start));
  check('ring: two serpents down: island 3 is marked as where he would sail, and the caption says so', (r1.match(/is-landing/g) || []).length === 1 && /data-island="2"[^>]*><div class="isle isle--amber is-landing"/.test(r1) && /2 serpents in the trick: Sinbad would sail to island 3 \(Amber\) as it stands\. Next prize: a silver\./.test(r1));
  const trick = trickHtml(mk(start));
  check('trick: cards in play order, the discard marked cannot win, the best card named, a slot for the last player', /Leads/.test(trick) && /Discard: can&#39;t win/.test(trick) && /tplay is-best/.test(trick) && /Best so far/.test(trick) && /Sam is winning with Spice 7/.test(trick) && /tplay--empty/.test(trick) && /2 serpents/.test(trick));
  const tr = position({ hands: [['spice-4', 'pearls-2', 'pearls-3'], ['spice-3', 'silk-3', 'silk-4'], ['silk-9', 'silk-2', 'amber-4'], ['silk-8', 'silk-5', 'amber-5']], leader: 0 });
  play(tr, 'spice-4', 'spice-3', 'silk-2');
  const th = trickHtml(mk(tr));
  check('trick: a trump is tagged and leads the trick', /mark--trump">Trump</.test(th) && /Ann is winning with Silk 2 \(a trump\)/.test(th));
  const wrap = position({ hands: hands(), ship: 6, leader: 0 });
  play(wrap, 'spice-4', 'spice-7', 'amber-10');
  check('ring: the marks go round the corner (from island 7, two serpents reach island 1)', /data-island="0"[^>]*><div class="isle isle--silk is-landing"/.test(ringHtml(mk(wrap))));

  const board = boardFromState(start, [0]);
  const seat = seatHtml({ ...mk(start), board: { ...board, tricksWon: [3, 0, 0, 0], serpentsTaken: [2, 0, 0, 0], serpentRows: [['spice-1', 'amber-10'], [], [], []], totals: [5, 0, 0, 0] } }, 0);
  check('seat: tricks, serpents and the voyage score are shown as +3 −2 = 1, with the total and the cards in hand', />\+3</.test(seat) && />−2</.test(seat) && /calc__part--score[^>]*><b>1<\/b>/.test(seat) && /Total <b>5<\/b>/.test(seat) && /seat__cardsnum/.test(seat) && (seat.match(/seat__serpentcard/g) || []).length === 2, seat.slice(0, 300));
  check('signed: plus, typographic minus and zero', signed(3) === '+3' && signed(-2) === '−2' && signed(0) === '0');
  const ctl = createController({ seats: [{ type: 'human' }, { type: 'easy' }, { type: 'easy' }], seed: 5, autoPlayForced: false });
  ctl.runBots();
  const vm = makeVm({ ctl, ui: { selected: null, note: '', panels: {}, frame: null, modal: null }, board: boardFromState(ctl.state, [0]), log: [] });
  const trumps = ctl.state.ring[ctl.state.ship];
  check('hand: every trump in the hand is tagged, and nothing else', (handBoxHtml(vm).match(/card__tag/g) || []).length === vm.hand.filter((c) => c.startsWith(`${trumps}-`)).length && vm.hand.some((c) => c.startsWith(`${trumps}-`)));
}
{
  // Leftover words from a template and from other games must not be in the UI; no script-like decoration.
  const files = ['src/ui/components.js', 'src/ui/landing.js', 'src/ui/text.js', 'src/ui/board.js', 'src/ui/main.js', 'src/ui/viewmodel.js', 'src/ui/preview.js', 'style.css', 'index.html'];
  // The marker is written in two pieces so that this guard does not trip the publication sweep (tests/qa/sweep.mjs).
  const marker = 'TO' + 'DO\\(game\\)';
  const re = new RegExp(`\\b(summit|mob|sheep|troopers?|climbs?|descents?|moor(s|ed|ing)?|your ship|demands? its cargo|sideways|brumby|snowy|waltzing|matilda|starter kit)\\b|1-12|1 to 12|${marker}`, 'i');
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').split('\n');
    text.forEach((line, i) => { if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 80)}`); });
  }
  check('leftovers: no leftover words from other games, from a template or from the earlier rules in the UI', hits.length === 0, hits.slice(0, 5).join(' | '));
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  check('guardrails: no web fonts and no script-imitating faces', !/@import|@font-face|fonts\.googleapis/.test(css) && !/aladin|arabic|kufi|naskh|nastaliq|cairo|amiri/i.test(css));
}

done();
