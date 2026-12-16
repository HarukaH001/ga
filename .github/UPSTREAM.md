# Keeping up with oilxiii/ga

- The Pi mirrors oilxiii/ga `main` into branch `upstream` every 6 hours and opens one PR `upstream -> main` when it has commits main lacks.
- Merge it by hand (`git merge upstream`), never squash, so later syncs only show new commits.
- Our version always wins on conflicts. Keep our card behavior (it follows the printed Bandai cards), our server, access, AI and history code, and our mobile modal layout.
- Take upstream's new features, UI improvements and assets when they don't change our rules.
- PA01: we keep our own implementation (faction id `pa01`, tactic ids without the `pa-` prefix). Upstream's PaintPack data, engine helpers (`paPattern`, `paAdjacentTargets`, ...) and game.js PA handlers are left out; their Thai card PNGs are used for the Thai card art.
- Run `for t in tests/*.test.js; do node $t; done` and `python3 tests/test_access.py; python3 tests/test_providers.py` before merging.
