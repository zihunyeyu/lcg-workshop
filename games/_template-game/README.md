# Add a New Game Channel / 接入新游戏频道

Directories starting with `_` (like `_template-game`) are skipped by `tools/build-all.mjs`.
以 `_` 开头的目录（如 `_template-game`）会被 `tools/build-all.mjs` 自动跳过。

## 3 Steps / 三步完成接入

1. **Copy the template / 复制模板目录**
   ```bash
   cp -r games/_template-game games/<slug>
   ```
   Choose a lowercase kebab-case `<slug>` (for example, `marvel-champions-lcg` or `lotr-lcg`).

2. **Edit `game.json` & add packs / 配置 `game.json` 并放入资源包**
   - Update `slug`, `title`, `description`, `source`, `mirrors` (every mirror **must** be `https://` and end with `/`), `adapter` (`arkham-pack-v1` or `generic-pack-v1`), and `extensions` (for `generic-pack-v1`).
   - Put homebrew packs (`<= 50 MiB`) into `games/<slug>/packs/`, or host larger packs on GitHub Releases and set `meta.json` `packs.<id>.download` to the `https://` release asset URL.
   - Optionally place raster preview images (`.avif`, `.webp`, `.png`, `.jpg`, `.jpeg`) in `games/<slug>/previews/<packId>/` for `generic-pack-v1`.

3. **Build & verify / 构建与校验**
   ```bash
   npm run build
   npm test
   npm run check
   ```
   `catalog.json` and `games/<slug>/workshop.json` are generated automatically, and the web storefront discovers the new game tab from `catalog.json`.
