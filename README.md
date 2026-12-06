# The Lighthouse Keeper's Last Light

[![make.fun · best-point-and-click-game-20261206-2000](https://make.fun/badge/best-point-and-click-game-20261206-2000.svg)](https://make.fun/bounty/best-point-and-click-game-20261206-2000?utm_source=github&utm_medium=readme&utm_campaign=best-point-and-click-game-20261206-2000)
[![rank](https://make.fun/badge/best-point-and-click-game-20261206-2000/wantakimax6/lighthouse-keepers-last-light/rank.svg)](https://make.fun/bounty/best-point-and-click-game-20261206-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-point-and-click-game-20261206-2000)
[![reward](https://make.fun/badge/best-point-and-click-game-20261206-2000/wantakimax6/lighthouse-keepers-last-light/reward.svg)](https://make.fun/bounty/best-point-and-click-game-20261206-2000?utm_source=github&utm_medium=readme&utm_campaign=best-point-and-click-game-20261206-2000)

A point-and-click adventure for the [make.fun bounty **Make the best point and click game**](https://make.fun/bounty/best-point-and-click-game-20261206-2000).

Mira, young keeper of the Senja Island lighthouse, has one night to relight the great lamp before the storm hits. Search the cottage terrace, talk to old Bram, find the brass key in the tangled net, open the sea chest, and climb the tower to pour the oil and turn the crank — then watch the beam sweep the dawn.

## Play

Serve `game/` and open it in a desktop browser (no build step, no network):

```sh
node serve.ts
# open http://localhost:8080
```

Click a glowing spot to walk there. Click an inventory item, then a spot, to use it. `M` mutes the synthesised sound (all audio is WebAudio — no sound files).

## What is inside

- `game/` — the playable game as static files: `index.html` plus its ES module `src/main.js` and `src/style.css`. Painted 2D canvas scenes, a walking character, dialogue, an inventory strip, and a four-step puzzle chain (oil can → brass key → crank handle → light).
- `screenshots/` — three real renders of the game's own code: the terrace at dusk, the lamp room, and the lit lamp at dawn.
- `main.ts` — the entry program (Node 22): copies `game/` and `screenshots/` to the output directory and writes `dossier.json` with the vendored make.fun library.
- `vendor/makefun-game.ts` — copied from the kit unchanged.
- `shots.json` — the screenshot staging queries (`?shot=start|play|end`).

## Entry

Run the entry program from this directory:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
