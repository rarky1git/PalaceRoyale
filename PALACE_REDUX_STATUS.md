# Palace Redux status

## Table layout · December 9, 2026

The shared `GameBoard` now anchors the local palace, hand and play controls at the near edge. The draw stack, play pile and discard sit together in the middle. Opponent seats follow clockwise turn order from the viewer and keep their positions as turns change and players go out. The paper seat panels use Big Dinosaur Energy’s warm palette, dot texture and layered edges alongside Palace Royale’s existing card faces and blue backs.

The far arc pans independently when seats exceed the available width. It supports native touch scrolling, keyboard scrolling and arrow buttons. Each opponent hand shows up to five overlapping backs and an exact count. Public palace cards are shown separately below the hand.

The checkout was clean and had no previous status file. The design plan and PR #110 guided the table layout and arc geometry. [Design plan](https://chatgpt.com/space/page_481e9484a7e88191a646dfae0c10ab4c) · [PR #110](https://github.com/rarky1git/PalaceRoyale/pull/110/files)

## Verification

Repeated the build and browser checks after rebasing onto `main` at `8b93ea7`. The browser checks use local fixtures and block backend requests.

- `npm run build` passed. Vite reported a bundle over 500 kB.
- `git diff --check` passed.
- Local Chromium checks passed for the solo route at 320 × 667 through blind selection and face-up palace selection.
- Local Chromium fixtures passed for 4 and 15 seats at 390 × 844 phone portrait and 768 × 1024 tablet portrait. The 15-seat fixture used a viewer in the middle of the turn order, a 10-card local hand and an 11-card opponent hand. Checks covered the clockwise wrap, card-back overlap and exact counts, reachability of all 14 opponents, native touch and keyboard panning, no page-level horizontal scroll, a fixed pile and local controls during panning, tapping Play, and seat stability across turn and elimination changes.
- Captured `palace-table-phone.png` (4 seats) and `palace-table-tablet.png` (15 seats) in the Cloud workspace under `/workspace/shared/downloads/PalaceRoyale/`.

## Next UI task

Prototype the local hand fan, with legible rank corners and touch and keyboard access to every card in a large hand.
