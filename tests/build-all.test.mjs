import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUILDER_PATH = path.resolve(TEST_DIR, '../tools/build-all.mjs');

function makeTempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcg-workshop-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function createArkPackBuffer({ manifest, files }) {
  const payloadChunks = [];
  const entries = [];
  let offset = 0;

  for (const file of files) {
    const rawBuf = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8');
    const codec = file.codec ?? 0;
    const storedBuf = codec === 1 ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const crc = zlib.crc32(rawBuf) >>> 0;
    entries.push([file.rel, offset, storedBuf.length, rawBuf.length, codec, crc]);
    payloadChunks.push(storedBuf);
    offset += storedBuf.length;
  }

  const indexRaw = Buffer.from(JSON.stringify({ manifest, entries }), 'utf8');
  const indexStored = zlib.deflateRawSync(indexRaw);
  const indexCrc = zlib.crc32(indexStored) >>> 0;
  const payload = Buffer.concat(payloadChunks);

  const header = Buffer.alloc(32);
  header.write('ARKPACK\x01', 0, 8, 'latin1');
  header.writeUInt32LE(0, 8);
  header.writeUInt32LE(indexStored.length, 12);
  header.writeUInt32LE(indexRaw.length, 16);
  header.writeUInt32LE(indexCrc, 20);
  header.writeBigUInt64LE(BigInt(payload.length), 24);

  return Buffer.concat([header, indexStored, payload]);
}

function runBuilder(root, extraArgs = []) {
  return execFileSync(process.execPath, [BUILDER_PATH, '--root', root, ...extraArgs], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

function createArkhamGameFixture(root, packOverrides = {}) {
  const gameDir = path.join(root, 'games', 'arkham-horror-lcg');
  writeJson(path.join(gameDir, 'game.json'), {
    slug: 'arkham-horror-lcg',
    title: { zh: '诡镇奇谈 LCG', en: 'Arkham Horror LCG' },
    description: { zh: '测试频道', en: 'Test channel' },
    adapter: 'arkham-pack-v1',
    source: { id: 'lcg-workshop.arkham-horror-lcg', name: 'Test Arkham' },
    mirrors: [
      'https://raw.githubusercontent.com/example/lcg-workshop/main/games/arkham-horror-lcg/',
    ],
    tags: ['arkham-horror-lcg', 'homebrew'],
  });
  writeJson(path.join(gameDir, 'meta.json'), {
    packs: {
      'sample-pack': {
        title: { zh: '示例调查员包', en: 'Sample Investigator Pack' },
        author: 'Tester',
        description: { zh: '合成测试包', en: 'Synthetic test pack' },
        tags: ['investigator'],
      },
    },
  });

  const manifest = {
    schema: 1,
    id: 'sample-pack',
    version: '0.1.0',
    kind: 'investigator',
    mount: 'homebrew/sample-pack',
    digest: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
    ...packOverrides.manifest,
  };

  const files = packOverrides.files ?? [
    { rel: 'portraits/001.jpg', data: 'front-portrait-001', codec: 1 },
    { rel: 'portraits/001b.jpg', data: 'back-portrait-001', codec: 0 },
    { rel: 'portraits/icon.svg', data: '<svg></svg>', codec: 0 },
    { rel: 'cards/001.png', data: 'card-001-bytes', codec: 0 },
    { rel: 'cards/002.webp', data: 'card-002-bytes', codec: 1 },
  ];

  const packsDir = path.join(gameDir, 'packs');
  fs.mkdirSync(packsDir, { recursive: true });
  const fileName = packOverrides.fileName ?? 'sample-pack.pack';
  fs.writeFileSync(path.join(packsDir, fileName), createArkPackBuffer({ manifest, files }));
  return gameDir;
}

test('arkham-pack-v1 extracts raster previews, skips svg and back portraits, merges meta, preserves history, and passes deterministic check', (t) => {
  const root = makeTempRoot(t);
  const gameDir = createArkhamGameFixture(root);

  runBuilder(root);

  const workshopPath = path.join(gameDir, 'workshop.json');
  const workshop1 = JSON.parse(fs.readFileSync(workshopPath, 'utf8'));
  assert.equal(workshop1.schema, 1);
  assert.equal(workshop1.game, 'arkham-horror-lcg');
  assert.equal(workshop1.packs.length, 1);

  const pack1 = workshop1.packs[0];
  assert.equal(pack1.id, 'sample-pack');
  assert.equal(pack1.title.zh, '示例调查员包');
  assert.equal(pack1.author, 'Tester');
  assert.equal(pack1.download, 'packs/sample-pack.pack');
  assert.equal(pack1.cover, 'previews/sample-pack/portraits/001.jpg');
  assert.equal(pack1.coverPosition, '50% 18%');
  assert.deepEqual(pack1.portraits, ['previews/sample-pack/portraits/001.jpg']);
  assert.ok(pack1.previews.every((rel) => !rel.endsWith('.svg')));
  assert.ok(pack1.previews.every((rel) => !rel.endsWith('001b.jpg')));

  const extractedPortrait = path.join(gameDir, 'previews', 'sample-pack', 'portraits', '001.jpg');
  assert.equal(fs.readFileSync(extractedPortrait, 'utf8'), 'front-portrait-001');
  assert.equal(
    fs.existsSync(path.join(gameDir, 'previews', 'sample-pack', 'portraits', 'icon.svg')),
    false,
  );
  assert.equal(
    fs.existsSync(path.join(gameDir, 'previews', 'sample-pack', 'portraits', '001b.jpg')),
    false,
  );

  // Deterministic --check preserves updatedAt
  runBuilder(root, ['--check']);
  const firstUpdatedAt = workshop1.updatedAt;
  runBuilder(root);
  const workshopAfterRebuild = JSON.parse(fs.readFileSync(workshopPath, 'utf8'));
  assert.equal(workshopAfterRebuild.updatedAt, firstUpdatedAt);

  // Updating pack version/digest records history[]
  fs.writeFileSync(
    path.join(gameDir, 'packs', 'sample-pack.pack'),
    createArkPackBuffer({
      manifest: {
        schema: 1,
        id: 'sample-pack',
        version: '0.2.0',
        kind: 'investigator',
        mount: 'homebrew/sample-pack',
        digest: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      },
      files: [
        { rel: 'covers/cover.webp', data: 'cover-image-bytes', codec: 0 },
        { rel: 'portraits/001.jpg', data: 'front-portrait-001-v2', codec: 1 },
      ],
    }),
  );

  runBuilder(root);
  const workshop2 = JSON.parse(fs.readFileSync(workshopPath, 'utf8'));
  const pack2 = workshop2.packs[0];
  assert.equal(pack2.version, '0.2.0');
  assert.equal(pack2.cover, 'previews/sample-pack/covers/cover.webp');
  assert.equal(pack2.coverPosition, undefined);
  assert.equal(pack2.history.length, 1);
  assert.equal(pack2.history[0].version, '0.1.0');
  assert.equal(
    pack2.history[0].digest,
    'sha256:1111111111111111111111111111111111111111111111111111111111111111',
  );
  // Stale card preview was cleaned up
  assert.equal(
    fs.existsSync(path.join(gameDir, 'previews', 'sample-pack', 'cards', '001.png')),
    false,
  );
  runBuilder(root, ['--check']);
});

test('generic-pack-v1 adds a second game to catalog.json alongside arkham-pack-v1', (t) => {
  const root = makeTempRoot(t);
  createArkhamGameFixture(root);

  const mcDir = path.join(root, 'games', 'marvel-champions-lcg');
  writeJson(path.join(mcDir, 'game.json'), {
    slug: 'marvel-champions-lcg',
    title: { zh: '漫威冠军 LCG', en: 'Marvel Champions LCG' },
    description: { zh: '第二游戏测试频道', en: 'Second game test channel' },
    adapter: 'generic-pack-v1',
    extensions: ['.zip', '.pack'],
    mirrors: [
      'https://zihunyeyu.github.io/lcg-workshop/games/marvel-champions-lcg/',
    ],
    tags: ['marvel-champions-lcg', 'homebrew'],
  });
  writeJson(path.join(mcDir, 'meta.json'), {
    packs: {
      'hero-alpha': {
        title: { zh: '英雄 Alpha', en: 'Hero Alpha' },
        version: '1.0.0',
        tags: ['hero'],
      },
    },
  });
  fs.mkdirSync(path.join(mcDir, 'packs'), { recursive: true });
  fs.writeFileSync(path.join(mcDir, 'packs', 'hero-alpha.zip'), Buffer.from('fake-zip-bytes'));
  fs.mkdirSync(path.join(mcDir, 'previews', 'hero-alpha'), { recursive: true });
  fs.writeFileSync(path.join(mcDir, 'previews', 'hero-alpha', 'cover.png'), Buffer.from('png-data'));

  runBuilder(root);
  runBuilder(root, ['--check']);

  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'catalog.json'), 'utf8'));
  assert.equal(catalog.games.length, 2);
  const mcEntry = catalog.games.find((game) => game.slug === 'marvel-champions-lcg');
  assert.ok(mcEntry);
  assert.equal(mcEntry.adapter, 'generic-pack-v1');
  assert.equal(mcEntry.packCount, 1);
  assert.equal(mcEntry.cover, 'games/marvel-champions-lcg/previews/hero-alpha/cover.png');
});

test('rejects mirrors without trailing slash', (t) => {
  const root = makeTempRoot(t);
  const gameDir = path.join(root, 'games', 'arkham-horror-lcg');
  writeJson(path.join(gameDir, 'game.json'), {
    slug: 'arkham-horror-lcg',
    title: { zh: '测试', en: 'Test' },
    adapter: 'generic-pack-v1',
    mirrors: ['https://zihunyeyu.github.io/lcg-workshop/games/arkham-horror-lcg'],
  });

  assert.throws(
    () => runBuilder(root),
    (err) => err.stderr.includes("must end with '/'"),
  );
});

test('rejects official* packs by filename, manifest.id, or manifest.mount', (t) => {
  for (const mode of ['filename', 'id', 'mount']) {
    const root = makeTempRoot(t);
    const overrides =
      mode === 'filename'
        ? { fileName: 'Official-core.pack' }
        : mode === 'id'
          ? { manifest: { id: 'official-core' } }
          : { manifest: { mount: 'official/core' } };
    createArkhamGameFixture(root, overrides);

    assert.throws(
      () => runBuilder(root),
      (err) => err.stderr.toLowerCase().includes('official'),
      `expected rejection for mode=${mode}`,
    );
  }
});

test('rejects a development marker inside a workshop archive', (t) => {
  const root = makeTempRoot(t);
  createArkhamGameFixture(root, {
    files: [{ rel: 'nested/development-test.json', data: '{}' }],
  });
  assert.throws(() => runBuilder(root), /Rejected a private development-test marker/);
});

test('a valid declared cover takes priority over the sorted covers and portraits', (t) => {
  const root = makeTempRoot(t);
  const gameDir = createArkhamGameFixture(root, {
    manifest: { cover: 'covers/最终版.webp' },
    files: [
      { rel: 'covers/a.webp', data: 'alphabetical-cover' },
      { rel: 'covers/最终版.webp', data: 'declared-cover' },
      { rel: 'portraits/001.jpg', data: 'portrait' },
    ],
  });
  runBuilder(root);
  const workshop = JSON.parse(fs.readFileSync(path.join(gameDir, 'workshop.json'), 'utf8'));
  const pack = workshop.packs[0];
  assert.equal(pack.cover, 'previews/sample-pack/covers/最终版.webp');
  assert.equal(pack.coverPosition, undefined);
  assert.equal(fs.readFileSync(path.join(gameDir, pack.cover), 'utf8'), 'declared-cover');
  runBuilder(root, ['--check']);
});

test('rejects missing, unsafe, oversized or non-raster declared covers', (t) => {
  const root = makeTempRoot(t);
  for (const cover of ['covers/missing.webp', 'covers/../cover.png', 'covers/cover.svg']) {
    createArkhamGameFixture(root, {
      manifest: { cover },
      files: [
        { rel: 'covers/cover.png', data: 'cover' },
        { rel: 'covers/cover.svg', data: '<svg></svg>' },
      ],
    });
    assert.throws(() => runBuilder(root), /Invalid manifest.cover/);
  }
  createArkhamGameFixture(root, {
    manifest: { cover: 'covers/large.webp' },
    files: [{ rel: 'covers/large.webp', data: Buffer.alloc(8 * 1024 * 1024 + 1), codec: 1 }],
  });
  assert.throws(() => runBuilder(root), /at most 8 MiB/);
});

test('a cover-only resource archive belongs to the exact logic MOD ID and version', (t) => {
  const root = makeTempRoot(t);
  const gameDir = createArkhamGameFixture(root, {
    manifest: { cover: 'covers/selected.webp' },
    files: [{ rel: 'covers/selected.webp', data: 'logic-cover' }],
  });
  const logicPath = path.join(gameDir, 'logic.json');
  writeJson(logicPath, [{ id: 'sample-pack', version: '0.1.1' }]);
  assert.throws(() => runBuilder(root), /match exactly one logic MOD ID and version/);
  writeJson(logicPath, [{ id: 'different-pack', version: '0.1.0' }]);
  assert.throws(() => runBuilder(root), /match exactly one logic MOD ID and version/);

  writeJson(logicPath, [{ id: 'sample-pack', version: '0.1.0', coverPosition: '50% 18%' }]);
  runBuilder(root);
  const workshop = JSON.parse(fs.readFileSync(path.join(gameDir, 'workshop.json'), 'utf8'));
  assert.deepEqual(workshop.packs, []);
  assert.equal(workshop.logic[0].cover, 'previews/@logic/sample-pack/covers/selected.webp');
  assert.equal(workshop.logic[0].coverPosition, undefined);
  assert.equal(workshop.logic[0].coverArchive.path, 'packs/sample-pack.pack');
  assert.match(workshop.logic[0].coverArchive.sha256, /^sha256:[a-f0-9]{64}$/);
  assert.equal(fs.readFileSync(path.join(gameDir, workshop.logic[0].cover), 'utf8'), 'logic-cover');
  runBuilder(root, ['--check']);

  writeJson(logicPath, [
    { id: 'sample-pack', version: '0.1.0' },
    { id: 'sample-pack', version: '0.1.0' },
  ]);
  assert.throws(() => runBuilder(root), /match exactly one logic MOD ID and version/);
});
