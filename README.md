# LCG Community Workshop / LCG 社区创意工坊

A multi-game, zero-dependency, homebrew-only static workshop hub powered by GitHub Pages, GitHub Raw, and GitHub Releases.

面向多款 LCG 的零依赖、仅收录自制内容的静态创意工坊仓库，通过 GitHub Pages、GitHub Raw 与 GitHub Releases 提供订阅与分发。

> **Homebrew Only / 仅限自制内容**: This repository does not host official copyrighted card scans or official packs. See [`CONTENT-POLICY.md`](./CONTENT-POLICY.md).

---

## Live Subscription URLs · Arkham Horror LCG

诡镇奇谈 LCG 频道（`arkham-horror-lcg`）订阅地址：

- **GitHub Raw**:
  `https://raw.githubusercontent.com/zihunyeyu/lcg-workshop/main/games/arkham-horror-lcg/workshop.json`
- **GitHub Pages**:
  `https://zihunyeyu.github.io/lcg-workshop/games/arkham-horror-lcg/workshop.json`
- **Web Storefront**:
  `https://zihunyeyu.github.io/lcg-workshop/`

Root multi-game catalog:

- `catalog.json`:
  `https://zihunyeyu.github.io/lcg-workshop/catalog.json`

---

## Architecture / 多游戏架构

```text
.
├── catalog.json                  # Generated root index across all games
├── index.html                    # Static storefront (auto-discovers games)
├── assets/
│   ├── portal.css                # Moonlit Archive responsive dark-gold theme
│   └── portal.js                 # Loads catalog.json + active workshop.json
├── tools/
│   └── build-all.mjs             # Zero-dep ESM builder & validator (--root, --check)
├── tests/
│   └── build-all.test.mjs        # node:test verification suite
├── games/
│   ├── _template-game/           # Copy this template to add a new game
│   └── arkham-horror-lcg/
│       ├── game.json             # Slug, adapter, mirrors (must end with '/')
│       ├── meta.json             # Bilingual title, author, description, tags
│       ├── packs/                # Local homebrew packs (<= 50 MiB)
│       ├── previews/             # Auto-extracted raster-only previews
│       └── workshop.json         # Generated channel feed
└── .github/workflows/
    └── workshop.yml              # CI validate, Pages deploy, tag-based Releases
```

---

## Add a New MOD Pack / 添加新资源包

[ArkhamCore MOD API 手册 / MOD API Manual](https://zihunyeyu.github.io/lcg-workshop/manual/)

### 1. Small Packs (`<= 50 MiB`) — Stored in Git
1. Place `<pack>.pack` into `games/<slug>/packs/`.
2. Add bilingual metadata under `packs.<id>` in `games/<slug>/meta.json`.
3. Rebuild and verify:
   ```bash
   npm run build
   npm test
   npm run check
   ```

### 2. Large Packs (`> 50 MiB`) — Hosted on GitHub Releases
1. Push a tag formatted as `<game-slug>/<version>` (e.g. `arkham-horror-lcg/v0.3.0`) to trigger the automated Release workflow, or upload the pack manually to a GitHub Release.
2. Set `packs.<id>.download` in `games/<slug>/meta.json` to the `https://` release asset URL.
3. Run `npm run build && npm test && npm run check`.

---

## Add a New Game / 接入新游戏

```bash
cp -r games/_template-game games/<slug>
```

1. Edit `games/<slug>/game.json` — ensure `slug` matches the directory name and every mirror is a credential-free `https://` URL ending with `/`.
2. Choose `adapter`: `arkham-pack-v1` (for `ARKPACK\x01` `.pack` archives) or `generic-pack-v1` (for `.pack`, `.zip`, `.ypk`, etc.).
3. Add packs to `games/<slug>/packs/` and run `npm run build && npm test && npm run check`.

---

## License

MIT — see [`LICENSE`](./LICENSE).
