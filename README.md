# The Voyages of Sinbad

A trick-taking card game for 2 to 5 players (best with 3 or 4), played in the browser. About 25 to 35 minutes a game, ages 10 and up.

*Sail for silver. Come back for gold.* Eight islands, four cargoes, one ship. The island where Sinbad stops sets the trumps and the prize, and after every trick he sails on, one island for every serpent in it. Win the treasure, dodge the serpents, and steer him somewhere that suits your hand.

**Play it online: <https://www.wombatgamefactory.com/sinbad-game/>**

## How a game goes

- The deck is 40 cargo cards in four cargoes (Spice, Pearls, Silk and Amber), numbered 1 to 10. Every 1 carries one **serpent** and every 10 carries two, twelve in all.
- A ring of 8 **island** cards is laid out, two of each cargo, in any order. Sinbad's ship starts on the first one. **The cargo of the island he is at is trumps.**
- Every island starts with a gold **chest** and a silver cube inside it.
- Everyone is dealt 13 cards (2 or 3 players), 10 (4 players) or 8 (5 players); the rest are set aside, unseen.
- The player left of the dealer leads any card. On every trick:
  - **Play.** If you hold the cargo that was led, you must play one of those cards. If you don't, play any card: a trump, or anything else.
  - **Win.** The highest trump wins. If there are no trumps in the trick, the highest card of the cargo led wins.
  - **Take.** The winner takes the cards and the silver cube from Sinbad's island, or the gold chest if the silver has gone, and leads the next trick. Serpent cards lie face up in front of the winner.
  - **Sail.** Sinbad sails clockwise, one island for every serpent in the trick (one for a 1, two for a 10). The island where he stops sets the next trick's trumps and prize. With no serpents he stays, and the next trick is for what is left there. He never moves during a trick.
- **Scoring.** A voyage (one deal) scores +1 for every trick you won, +1 for every silver cube, +2 for every gold chest and -1 for every serpent on the cards you won. Scores can go negative.
- A game is one voyage per player (four voyages at two players), and the deal passes left each time. The highest total wins. If totals are tied, the tied player with the most points in the final voyage wins; if that is level too, the win is shared.

The printed rule book is in [`rules/`](rules/sinbad-rule-book-v12.pdf), and the page has a short how-to-play.

## What is in the game

- 2 to 5 seats. Each seat can be a human or an Easy, Medium or Hard bot. Set every seat to a bot to watch a game.
- Pass and play: with two or more humans on one device, a cover hides each hand between turns.
- The ring shows where Sinbad is and how many serpents would bring him to each of the next four islands. While a trick is being played, the island he would reach is marked. Chips beside your hand always name the trumps and the treasure you are playing for, trumps in your hand are tagged, and each card tells you whether it would win as the trick stands what the trick would score, and where Sinbad would sail.
- For learners, you play every card yourself, even when only one is legal. Tick "Play forced cards for me" on the setup screen to have those played automatically.
- **Playtest rules.** A collapsed panel on the setup page holds four switches, each with the standard rule as the default. A game with any other setting is a playtest game, and its result is recorded with the rules it used.
  - *Matching islands*: two islands of the same cargo may be neighbours in the ring (standard), or never.
  - *Voyages*: one per player, four at two players (standard), or four at every player count.
  - *Scoring*: tricks score +1 (standard), or nothing, so that only treasure and serpents count.
  - *Treasure*: silver before gold (standard), gold first, or none.
- A local stats screen with CSV and JSON export. Results stay in your browser. Games from before the rules changed in December 2026 (when every player had a ship and there were no trumps) are kept and listed as earlier rules; games with the one ship but no treasure are listed under the *no treasure* switch.
- A built-in "report a problem" button (also Ctrl+Shift+B) that saves a JSON snapshot of the game as it stands, for bug reports. Nothing is sent automatically; it prepares an email to info@wombatgamefactory.com.
- The live site uses Google Analytics behind a cookie-consent banner. It counts games started, voyages finished, games finished and games left unfinished, and for each finished game sends a short anonymous summary: number of players, the kinds of seat (human or bot level), the rules code, the kind of seat that won (human, a bot level, or shared), the winning score and margin, whether the tiebreak was used, the number of tricks and of sails, and the game's length in seconds. It also counts when the stats screen or the rules are opened and when a playtest switch is changed. No names or free text are sent. Neither the banner nor Analytics loads on localhost.

## Run it locally

There is no build step and nothing to install. The game is plain JavaScript modules, HTML and CSS.

```sh
npm run dev
```

This serves the folder on <http://localhost:8080> (it uses `npx http-server`, so it needs Node.js and an internet connection the first time). Any other static file server works too: serve the repository root and open `index.html` through it. Opening the file directly from disk will not work in most browsers, because modules need a server.

Two URL options are handy while testing: `?seed=7` makes the deals repeatable, and `?botdelay=50` sets the pause (in milliseconds) before each bot move.

## Tests

```sh
npm test
```

Runs every Node test suite: the engine's purity, the rules (one check per numbered rule), a replay of games recorded from the original Python simulator, a smoke test that plays thousands of bot games, the game controller, the bots, the simulator, the stats store, the analytics whitelist and the interface helpers. It needs only Node.js.

```sh
npm run test:browser
```

Drives the real page in headless Chromium: full games against each bot level at 2 to 5 players, pass and play, the ring, the trumps and the sailing ship, the stats screen and exports, the bug reporter and several screen widths. This one needs [Playwright](https://playwright.dev) (`npm install -g playwright`, then `npx playwright install chromium`); the tests look for it in the global npm folder, or in the folder named by the `PLAYWRIGHT_PATH` environment variable. It takes several minutes.

Two more scripts are for people preparing a release:

```sh
npm run qa      # a longer browser run from a sub-path, with screenshots in your temp folder
npm run sweep   # checks that nothing private or oversized is in the files that would be published
```

## The bots

- **Easy** plays a random legal card.
- **Medium** follows a short list of rules of thumb for which card to play, looking one trick ahead and using only what it can see.
- **Hard** samples the cards it cannot see, plays each candidate move out over those samples, and picks the one with the best expected score. That includes where Sinbad would sail and what would be trumps, and to win, next. It runs in a Web Worker so the page never freezes.

The simulator can also seat some fixed-policy players that the page does not offer, for example one that never plays a serpent while it has another legal card.

## Simulations

The bots and the rules can be run without a browser. `npm run sim` plays many bot-versus-bot games and writes a JSON record; `tests/sim-report.mjs` summarises it.

```sh
# 400 four-player games, Medium at every seat, with 5% random noise so the seats are not copies of each other
npm run sim -- --players=4 --seats=medium --games=400 --seed=1 --jitter=5 --out=tests/tmp/medium.json

# 200 three-player games, one Hard against two Medium bots
npm run sim -- --players=3 --seats=hard,medium,medium --games=200 --seed=1 --out=tests/tmp/hard-v-medium.json

node tests/sim-report.mjs tests/tmp/medium.json tests/tmp/hard-v-medium.json
```

The header of `tests/sim.mjs` lists every option, including the Playtest switches (`--variant.twins=apart`). Output goes to `tests/tmp/`, which is not tracked.

## Project layout

```text
index.html, style.css      the page and its styles
src/engine/                the rules: pure functions on a plain-JSON game state (no DOM, no clock)
src/bots/                  Easy, Medium and Hard bots (and the simulator's fixed-policy players)
src/ui/                    the interface: setup page, game screen, stats, bug reporter, analytics
assets/                    runtime art, and manifest.json listing every image
rules/                     the printed rule book (PDF)
tests/                     Node suites, Playwright suites, the simulator and tests/qa (QA run and sweep)
```

The engine never touches the page, so the same code runs in the browser, in the Node tests and in the simulator.

## Credits

Game design and development: Wombat Game Factory.

## Copyright

© 2026 Dean Morris. All rights reserved. See [LICENSE](LICENSE.md).
