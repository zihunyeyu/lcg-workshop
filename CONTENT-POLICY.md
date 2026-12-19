# Content Policy / 内容策略

## Homebrew & DIY Only / 仅限自制与 DIY 内容

This repository (`lcg-workshop`) distributes **community-created homebrew and DIY card game packs only**.

本仓库（`lcg-workshop`）**仅分发社区自制与 DIY 卡牌游戏资源包**。

### Strictly Prohibited / 严禁收录
- Official copyrighted card scans, reprints, or translations packaged as official content packs (for example, any file, `manifest.id`, or `manifest.mount` starting with `official`, case-insensitive).
- 官方受版权保护的卡牌扫描图、重印卡图或以官方内容包形式打包的资产（例如文件名、`manifest.id` 或 `manifest.mount` 以 `official` 开头，不区分大小写）。
- Executable scripts, binaries, credentials, API keys, or private tokens.
- Large local `.pack` binaries exceeding **50 MiB** stored directly in Git; packs larger than 50 MiB must be hosted on GitHub Releases or another trusted HTTPS origin and referenced via `meta.json` `download`.

### Verification & Preview Safety / 校验与预览安全
- Every pack entry is verified with **SHA-256** (`fileSha256` and manifest `digest` when present).
- Every `ARKPACK\x01` archive header, index, and extracted preview entry is verified with **CRC32**.
- Extracted preview images use a **raster-only allowlist** (`.avif`, `.webp`, `.png`, `.jpg`, `.jpeg`, max `8 MiB` per file). `.svg` files and other active/vector formats are never extracted as previews.
- All mirror URLs must be credential-free `https://` URLs ending with `/`.

### Takedown / 移除申诉
If you believe any content in this repository infringes your rights or violates this policy, please open an issue in this repository with the pack ID and reason so it can be reviewed and removed promptly.
