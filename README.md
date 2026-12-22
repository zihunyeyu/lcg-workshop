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

[ArkhamCore MOD 制作手册 / MOD Authoring Manual](https://zihunyeyu.github.io/lcg-workshop/manual/)

手册提供制作入口、合成案例、SDK API 与交互演示，HTML 可保存到本地阅读。[AI 制作资料（llms.txt）](https://zihunyeyu.github.io/lcg-workshop/manual/llms.txt)

### 私下提交候选与独立审阅 / Private Review

制作方在私下提供候选包。独立审阅者核对准确的最终归档、ID、版本和 SHA-256，并记录功能、版权与分发权限、安装及兼容性检查。开发测试包 `DEVELOPMENT-TEST-ONLY--…` 和 `development-test.json` 标记仅通过私下渠道传递。公开仓库的分支、PR、GitHub Raw 与 Release 均可公开访问，应在提交前完成私下审阅。

已获独立审阅通过的候选可提交面向 `main` 的 PR。为每个新包或改动版本添加下列文件：

- `reviews/<game>/<packId>/<归档摘要>/<发布标识摘要>.md`，记录审阅结论与实证，并清楚列出尚未覆盖的范围。
- 同名 `.json` 回执，基本字段为 `game`、`packId`、`version`、`sha256`、`download`、`author`、`reviewer`、`decision`、`report` 和 `reportSha256`。`decision` 必须为 `passed`。摘要均用 `sha256:<64位小写十六进制>`，`report` 为报告的仓库相对路径。资源包 `download` 与生成订阅中的值相同；逻辑包使用 `JSON.stringify([sourceRepo, releaseTag, download])`。报告随最终提交一起接受独立批准。路径中的两个摘要均省略 `sha256:` 前缀。发布标识摘要由下列数组的紧凑 JSON（UTF-8，不含尾随换行）计算，同一个归档在不同版本或下载位置的回执可并存：

```js
JSON.stringify([game, packId, version, sha256, download])
```

#### 单人维护与两个独立 AI / One Maintainer and Two Independent AIs

例如，AI A 输出候选包，AI B 在独立上下文中从归档复核并记录结论，维护者用同一 GitHub 账号提交通过审阅的材料。将两个 agent 的稳定身份分别写进 `author` 和 `reviewer`。维护者事先在受保护的 `reviews/trusted-reviewers.json` 登记独立签发者提供的公钥对象 `{ "id": "<审阅者 ID>", "keyId": "<公钥 ID>", "publicKey": "<PEM 格式 Ed25519 SPKI 公钥>" }`。回执填写 `reviewKey` 为对应公钥 ID。独立审阅者确认最终回执与报告摘要后，用自己独立保管的签发权签名，并提供同名 `.sig` 文件。签名是最终 JSON 文件原始字节的 Base64 编码 Ed25519 分离签名。若独立审阅环境已有签发密钥，审阅者可执行：

```sh
openssl pkeyutl -sign -rawin -inkey "$WORKSHOP_REVIEWER_KEY" -in "$WORKSHOP_REVIEW_RECEIPT" |
  openssl base64 -A > "$WORKSHOP_REVIEW_SIGNATURE"
```

签发私钥始终保留在审阅环境，维护者只接收公钥、回执、报告与签名。制作方和审阅方如可共用同一签发权，验签无法证明独立审阅。

#### 可选 GitHub 团队审批 / Optional GitHub Team Approval

有其他工坊所有者或协作者可独立批准时，回执将两方身份填写为 GitHub 账号，并用 `pullRequest` 指定 PR 编号。GitHub 审阅账号须不同于制作方及 PR 提交者。CI 从 GitHub 核对最终提交的审批及该提交中的回执与报告。GitHub 审批提交后，在 Actions 上重跑该 PR 的 `validate-publication` 作业，让校验读取最新审批。

两种方式均逐项核对订阅登记的摘要和下载位置。已发布的基线版本以 `reviews/legacy-packs.json` 中的精确记录识别。基线清单、工作流和发布校验代码均由维护者审查。

### 资源包和外部下载 / Asset Packs and External Downloads

1. 将资源包放入 `games/<slug>/packs/`，在 `games/<slug>/meta.json` 补充双语元数据。
2. 若使用已审核的外部 HTTPS 归档，在 `packs.<id>.download` 填归档地址。CI 会对实际下载的字节计算 SHA-256。逻辑包在 `games/<slug>/logic.json` 中声明 `sourceRepo`、`releaseTag`、`download` 和 `artifactSha256`，归档须属于声明的 GitHub 仓库及发行标签。玩家需下载该归档，核对 `artifactSha256`，把解包后的 MOD 目录作为本地素材安装或交给 Core 的本地目录安装命令。当前命令不接受远程 GitHub 下载地址。
3. 执行 `npm run build && npm test && npm run check`，CI 另执行 `npm run check:publication`。维护者从获准的 `main` 提交建立 `<game-slug>/<version>` 标签，现有 Actions 发布 GitHub Release。

### 封面 / Covers

资源包在自身清单中通过 `cover: "covers/selected.webp"` 指定归档内的位图。工坊提取归档中实际存在的同一路径（最大 8 MiB）；未显式指定时保留现有的 `covers/`、肖像、卡面排序回退。若同时用于桌面端远程预览，请控制在 5 MiB 以内。

逻辑 MOD 可提交一个只含指定封面的独立资源归档，资源清单的 `id` 与 `version` 须精确匹配唯一逻辑条目。工坊从中生成唯一逻辑条目的封面，其余发布与安装信息仍由逻辑条目声明。回执增加 `coverArchiveSha256`，取生成索引中的 `coverArchive.sha256`，计算发布标识摘要时在数组末尾追加该值。封面替换同样需要独立审阅。

### 仓库权限 / Repository Controls

维护者在 GitHub 配置 `main` 必须走 PR，将 `validate-publication` 设为必要检查，要求合并前 PR 与 `main` 同步，并限制工作流、信任公钥和基线文件的更改。GitHub PR 作业只读，但分支规则还须保护工作流定义和检查来源，避免提议改写工作流后通过自设检查。可信 PR 作业使用目标分支原有脚本与配置；新增或轮换签发公钥须先单独审核并合并公钥登记，再由采用该公钥的包 PR 同步最新 `main`。团队可额外要求最新提交获得 GitHub 批准。限制发布标签创建、更新与删除，并把仓库写入、外部镜像和手动 Release 权限交给维护者。标签须指向已经通过必需校验、包含当前门禁的 `main` 提交。历史提交保留其原工作流，仓库标签规则及维护者负责阻止通过对历史提交新增标签走旧工作流。具有发布权限的维护者也须先完成同一审阅。公开仓库权限与外部站点由各自的管理者执行；CI 发布门禁作用于本工坊管理的发布路径和所验证的版本。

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
