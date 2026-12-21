#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');

const ARKPACK_MAGIC = Buffer.from('ARKPACK\x01', 'latin1');
const ARKPACK_HEADER_SIZE = 32;
const MAX_LOCAL_PACK_BYTES = 50 * 1024 * 1024;
const MAX_PREVIEW_RAW_BYTES = 8 * 1024 * 1024;
const ALLOWED_ADAPTERS = new Set(['arkham-pack-v1', 'generic-pack-v1']);
const DEFAULT_GENERIC_EXTENSIONS = ['.pack', '.zip', '.ypk'];
const RASTER_EXTS = new Set(['.avif', '.webp', '.png', '.jpg', '.jpeg']);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PACK_ID_RE = /^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/;
const BACK_PORTRAIT_RE = /b\.(?:avif|webp|png|jpe?g)$/i;

const CATALOG_TITLE = {
  zh: 'LCG 社区创意工坊',
  en: 'LCG Community Workshop',
};

function parseArgs(argv) {
  let root = DEFAULT_ROOT;
  let check = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      check = true;
    } else if (arg === '--root') {
      const next = argv[i + 1];
      if (!next) {
        throw new Error('Missing directory argument after --root');
      }
      root = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--root=')) {
      root = path.resolve(arg.slice('--root='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { root, check };
}

function fail(message) {
  throw new Error(message);
}

function readJson(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function readJsonIfExists(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  return readJson(filePath);
}

function formatJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256Prefixed(buffer) {
  const hex = crypto.createHash('sha256').update(buffer).digest('hex');
  return `sha256:${hex}`;
}

function crc32Unsigned(buffer) {
  return zlib.crc32(buffer) >>> 0;
}

function normalizeRelPath(rel) {
  if (typeof rel !== 'string' || rel.length === 0) {
    fail(`Invalid archive entry path: ${String(rel)}`);
  }
  if (rel.includes('\\') || rel.includes('\0') || rel.startsWith('/')) {
    fail(`Unsafe archive entry path: ${rel}`);
  }
  const normalized = path.posix.normalize(rel);
  if (
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith('/')
  ) {
    fail(`Path traversal detected in archive entry: ${rel}`);
  }
  return normalized;
}

function isOfficialIdentifier(value) {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith('official');
}

function isDevelopmentTestFile(filename) {
  return /^(?:\.?development-test\.json$|development-test-only--)/i.test(filename);
}

function isRasterPath(rel) {
  return RASTER_EXTS.has(path.posix.extname(rel).toLowerCase());
}

function validateHttpsUrl(raw, label, { requireTrailingSlash = false } = {}) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    fail(`${label} must be a non-empty https:// URL`);
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail(`${label} is not a valid URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:') {
    fail(`${label} must use https://: ${raw}`);
  }
  if (parsed.username || parsed.password) {
    fail(`${label} must not contain credentials: ${raw}`);
  }
  if (requireTrailingSlash && !raw.endsWith('/')) {
    fail(`${label} must end with '/': ${raw}`);
  }
  return raw;
}

function validateGameConfig(dirName, game) {
  if (!game || typeof game !== 'object') {
    fail(`games/${dirName}/game.json must be an object`);
  }
  if (!SLUG_RE.test(dirName)) {
    fail(`Invalid game directory slug: ${dirName}`);
  }
  if (dirName !== game.slug) {
    fail(`Slug mismatch: directory is "${dirName}" but game.json slug is "${String(game.slug)}"`);
  }
  if (!ALLOWED_ADAPTERS.has(game.adapter)) {
    fail(`Unsupported adapter "${String(game.adapter)}" in games/${dirName}/game.json`);
  }
  if (!Array.isArray(game.mirrors) || game.mirrors.length === 0) {
    fail(`games/${dirName}/game.json must define a non-empty mirrors array`);
  }
  const mirrors = game.mirrors.map((mirror, idx) =>
    validateHttpsUrl(mirror, `games/${dirName}/game.json mirrors[${idx}]`, {
      requireTrailingSlash: true,
    }),
  );
  const source =
    game.source && typeof game.source === 'object'
      ? game.source
      : { id: `lcg-workshop.${game.slug}`, name: game.slug };
  const extensions =
    Array.isArray(game.extensions) && game.extensions.length > 0
      ? game.extensions.map((ext) => String(ext).toLowerCase())
      : DEFAULT_GENERIC_EXTENSIONS;

  return {
    slug: game.slug,
    title: game.title ?? { zh: game.slug, en: game.slug },
    description: game.description ?? { zh: '', en: '' },
    adapter: game.adapter,
    source,
    mirrors,
    tags: Array.isArray(game.tags) ? game.tags : [],
    extensions,
  };
}

function parseArkPack(filePath, fileName) {
  if (isOfficialIdentifier(fileName)) {
    fail(`Rejected prohibited official pack file: ${fileName}`);
  }

  const buffer = fs.readFileSync(filePath);
  if (buffer.length < ARKPACK_HEADER_SIZE) {
    fail(`Pack file too small to contain ARKPACK header: ${fileName}`);
  }

  const magic = buffer.subarray(0, 8);
  if (!magic.equals(ARKPACK_MAGIC)) {
    fail(`Invalid ARKPACK magic header in ${fileName}`);
  }

  const flags = buffer.readUInt32LE(8);
  if (flags !== 0) {
    fail(`Unsupported ARKPACK flags (${flags}) in ${fileName}`);
  }

  const indexStoredBytes = buffer.readUInt32LE(12);
  const indexRawBytes = buffer.readUInt32LE(16);
  const indexCrc32 = buffer.readUInt32LE(20);
  const payloadBytes = buffer.readBigUInt64LE(24);

  const indexStart = ARKPACK_HEADER_SIZE;
  const indexEnd = indexStart + indexStoredBytes;
  if (indexEnd > buffer.length) {
    fail(`Truncated ARKPACK index in ${fileName}`);
  }

  const indexStored = buffer.subarray(indexStart, indexEnd);
  const actualIndexCrc = crc32Unsigned(indexStored);
  if (actualIndexCrc !== indexCrc32) {
    fail(
      `ARKPACK index CRC32 mismatch in ${fileName}: expected 0x${indexCrc32.toString(16)}, got 0x${actualIndexCrc.toString(16)}`,
    );
  }

  const actualPayloadBytes = BigInt(buffer.length - indexEnd);
  if (actualPayloadBytes !== payloadBytes) {
    fail(
      `ARKPACK payload length mismatch in ${fileName}: expected ${payloadBytes}, got ${actualPayloadBytes}`,
    );
  }

  const indexRaw =
    indexStoredBytes === indexRawBytes ? indexStored : zlib.inflateRawSync(indexStored);
  if (indexRaw.length !== indexRawBytes) {
    fail(
      `ARKPACK decompressed index size mismatch in ${fileName}: expected ${indexRawBytes}, got ${indexRaw.length}`,
    );
  }

  const index = JSON.parse(indexRaw.toString('utf8'));
  const manifest = index?.manifest;
  if (!manifest || typeof manifest !== 'object') {
    fail(`Missing manifest object in ${fileName}`);
  }
  if (typeof manifest.id !== 'string' || !PACK_ID_RE.test(manifest.id)) {
    fail(`Invalid manifest.id in ${fileName}`);
  }
  if (isOfficialIdentifier(manifest.id) || isOfficialIdentifier(manifest.mount)) {
    fail(
      `Rejected prohibited official pack manifest in ${fileName} (id=${manifest.id}, mount=${String(manifest.mount ?? '')})`,
    );
  }
  if (!Array.isArray(index.entries)) {
    fail(`Missing entries array in ${fileName}`);
  }

  const entries = index.entries.map((tuple, idx) => {
    if (!Array.isArray(tuple) || tuple.length < 6) {
      fail(`Invalid entry tuple at index ${idx} in ${fileName}`);
    }
    const [relRaw, offset, storedBytes, rawBytes, codec, crc32] = tuple;
    const rel = normalizeRelPath(relRaw);
    if (isDevelopmentTestFile(path.posix.basename(rel))) {
      fail(`Rejected a private development-test marker in ${fileName}: ${rel}`);
    }
    if (codec !== 0 && codec !== 1) {
      fail(`Unsupported codec ${codec} for entry "${rel}" in ${fileName}`);
    }
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(storedBytes) ||
      storedBytes < 0 ||
      !Number.isInteger(rawBytes) ||
      rawBytes < 0 ||
      offset + storedBytes > buffer.length - indexEnd
    ) {
      fail(`Invalid entry bounds for "${rel}" in ${fileName}`);
    }
    return { rel, relRaw, offset, storedBytes, rawBytes, codec, crc32: crc32 >>> 0 };
  });

  return {
    buffer,
    payloadStart: indexEnd,
    size: buffer.length,
    fileSha256: sha256Prefixed(buffer),
    manifest,
    entries,
  };
}

function extractEntryBytes(pack, entry, fileName) {
  const start = pack.payloadStart + entry.offset;
  const end = start + entry.storedBytes;
  const stored = pack.buffer.subarray(start, end);
  const raw = entry.codec === 0 ? stored : zlib.inflateRawSync(stored);

  if (raw.length !== entry.rawBytes) {
    fail(
      `Entry size mismatch for "${entry.rel}" in ${fileName}: expected ${entry.rawBytes}, got ${raw.length}`,
    );
  }

  const actualCrc = crc32Unsigned(raw);
  if (actualCrc !== entry.crc32) {
    fail(
      `Entry CRC32 mismatch for "${entry.rel}" in ${fileName}: expected 0x${entry.crc32.toString(16)}, got 0x${actualCrc.toString(16)}`,
    );
  }

  return raw;
}

function declaredCoverEntry(pack, fileName) {
  const cover = pack.manifest.cover;
  if (cover === undefined) return null;
  const validPath =
    typeof cover === 'string' &&
    cover.length <= 1024 &&
    !/[\x00-\x1f\x7f\\?#%]/.test(cover) &&
    !/^[a-zA-Z]:/.test(cover) &&
    cover.includes('/') &&
    cover
      .split('/')
      .every((part) => part.length > 0 && !part.startsWith('.') && !part.endsWith('.'));
  if (!validPath || !isRasterPath(cover)) {
    fail(`Invalid manifest.cover in ${fileName}: expected a package-relative raster image path`);
  }
  const matches = pack.entries.filter((entry) => entry.rel === cover);
  if (
    matches.length !== 1 ||
    matches[0].relRaw !== cover ||
    matches[0].rawBytes > MAX_PREVIEW_RAW_BYTES
  ) {
    fail(
      `Invalid manifest.cover in ${fileName}: image must exist once in the pack and be at most 8 MiB`,
    );
  }
  return matches[0];
}

function selectPreviewAssets(entries, declaredCover) {
  const eligible = entries
    .filter((entry) => isRasterPath(entry.rel) && entry.rawBytes <= MAX_PREVIEW_RAW_BYTES)
    .sort((a, b) => a.rel.localeCompare(b.rel));

  const coverCandidates = eligible.filter((entry) => entry.rel.startsWith('covers/'));
  const allPortraits = eligible.filter((entry) => /(^|\/)portraits\//.test(entry.rel));
  const frontPortraits = allPortraits.filter((entry) => !BACK_PORTRAIT_RE.test(entry.rel));
  const selectedPortraits = frontPortraits.length > 0 ? frontPortraits : allPortraits;
  const cardCandidates = eligible.filter((entry) => /^(zh\/)?cards\//.test(entry.rel));

  let coverEntry = null;
  let coverPosition;

  if (declaredCover) {
    coverEntry = declaredCover;
  } else if (coverCandidates.length > 0) {
    coverEntry = coverCandidates[0];
  } else if (selectedPortraits.length > 0) {
    coverEntry = selectedPortraits[0];
    coverPosition = '50% 18%';
  } else if (cardCandidates.length > 0) {
    coverEntry = cardCandidates[0];
    coverPosition = '50% 22%';
  }

  const portraitEntries = selectedPortraits.slice(0, 6);

  const previewMap = new Map();
  const addPreview = (entry) => {
    if (entry && previewMap.size < 8 && !previewMap.has(entry.rel)) {
      previewMap.set(entry.rel, entry);
    }
  };

  addPreview(coverEntry);
  for (const entry of portraitEntries) {
    addPreview(entry);
  }
  for (const entry of cardCandidates) {
    addPreview(entry);
  }

  return {
    coverEntry,
    coverPosition,
    portraitEntries,
    previewEntries: [...previewMap.values()],
  };
}

function syncPreviews(gameDir, packId, pack, fileName, previewEntries, check) {
  const packPreviewRoot = path.join(gameDir, 'previews', packId);
  const expectedRelPaths = new Set(previewEntries.map((entry) => entry.rel));
  const errors = [];

  if (!check) {
    fs.rmSync(packPreviewRoot, { recursive: true, force: true });
    if (previewEntries.length > 0) {
      fs.mkdirSync(packPreviewRoot, { recursive: true });
    }
  }

  for (const entry of previewEntries) {
    const raw = extractEntryBytes(pack, entry, fileName);
    const outPath = path.join(packPreviewRoot, ...entry.rel.split('/'));
    if (check) {
      if (!fs.existsSync(outPath)) {
        errors.push(`Missing preview file: ${path.relative(gameDir, outPath)}`);
      } else {
        const existing = fs.readFileSync(outPath);
        if (!existing.equals(raw)) {
          errors.push(`Preview file content mismatch: ${path.relative(gameDir, outPath)}`);
        }
      }
    } else {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, raw);
    }
  }

  if (check && fs.existsSync(packPreviewRoot)) {
    const existingFiles = walkFiles(packPreviewRoot).map((fp) =>
      path.relative(packPreviewRoot, fp).split(path.sep).join('/'),
    );
    for (const rel of existingFiles) {
      if (!expectedRelPaths.has(rel)) {
        errors.push(`Unexpected stale preview file: previews/${packId}/${rel}`);
      }
    }
  }

  return errors;
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const results = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (dirent.isFile()) {
      results.push(full);
    }
  }
  return results.sort();
}

function buildHistory(previousPack, nextVersion, nextDigest, nextFileSha256, nowIso) {
  const existingHistory = Array.isArray(previousPack?.history) ? previousPack.history : [];
  if (!previousPack) {
    return existingHistory;
  }
  const prevVersion = previousPack.version ?? null;
  const prevDigest = previousPack.digest ?? null;
  const prevFileSha256 = previousPack.fileSha256 ?? null;
  const changed =
    prevVersion !== nextVersion ||
    prevDigest !== nextDigest ||
    prevFileSha256 !== nextFileSha256;

  if (!changed) {
    return existingHistory;
  }

  const archivedEntry = {
    version: previousPack.version,
    ...(previousPack.digest ? { digest: previousPack.digest } : {}),
    ...(previousPack.fileSha256 ? { fileSha256: previousPack.fileSha256 } : {}),
    ...(typeof previousPack.size === 'number' ? { size: previousPack.size } : {}),
    ...(previousPack.download ? { download: previousPack.download } : {}),
    archivedAt: nowIso,
  };

  return [archivedEntry, ...existingHistory].slice(0, 20);
}

function stripHistory(pack) {
  const { history: _history, ...rest } = pack;
  return rest;
}

function stripUpdatedAt(doc) {
  if (!doc || typeof doc !== 'object') {
    return null;
  }
  const { updatedAt: _updatedAt, ...rest } = doc;
  return rest;
}

function resolveDownloadUrl(packId, fileName, packSize, metaEntry, gameSlug) {
  const customDownload = metaEntry?.download;
  if (customDownload !== undefined && customDownload !== null && customDownload !== '') {
    return validateHttpsUrl(customDownload, `games/${gameSlug}/meta.json packs.${packId}.download`);
  }
  if (packSize > MAX_LOCAL_PACK_BYTES) {
    fail(
      `Local pack "${fileName}" in games/${gameSlug}/packs/ is ${packSize} bytes (> ${MAX_LOCAL_PACK_BYTES}). Host it externally and specify an https:// download URL in meta.json.`,
    );
  }
  return `packs/${fileName}`;
}

function buildArkhamPacks(game, gameDir, metaPacks, previousPacksById, check, nowIso, logic) {
  const packsDir = path.join(gameDir, 'packs');
  if (!fs.existsSync(packsDir)) {
    return { packs: [], errors: [] };
  }

  const fileNames = fs
    .readdirSync(packsDir)
    .filter((name) => name.toLowerCase().endsWith('.pack'))
    .sort((a, b) => a.localeCompare(b));

  const packs = [];
  const errors = [];
  const seenIds = new Set();
  const logicCovers = new Set();

  for (const fileName of fileNames) {
    const filePath = path.join(packsDir, fileName);
    const parsed = parseArkPack(filePath, fileName);
    const packId = parsed.manifest.id;
    const explicitCover = declaredCoverEntry(parsed, fileName);
    if (explicitCover && parsed.entries.length === 1) {
      const owners = logic.filter(
        (mod) =>
          mod?.id === packId &&
          typeof mod.version === 'string' &&
          mod.version.length > 0 &&
          mod.version === parsed.manifest.version,
      );
      if (owners.length !== 1 || logicCovers.has(packId)) {
        fail(`Cover-only pack ${fileName} must match exactly one logic MOD ID and version`);
      }
      logicCovers.add(packId);
      const previewDir = `@logic/${packId}`;
      errors.push(...syncPreviews(gameDir, previewDir, parsed, fileName, [explicitCover], check));
      owners[0].cover = `previews/${previewDir}/${explicitCover.rel}`;
      owners[0].coverArchive = { path: `packs/${fileName}`, sha256: parsed.fileSha256 };
      delete owners[0].coverPosition;
      continue;
    }
    if (seenIds.has(packId)) {
      fail(`Duplicate pack id "${packId}" in games/${game.slug}/packs/`);
    }
    seenIds.add(packId);

    const metaEntry = metaPacks[packId] ?? {};
    const download = resolveDownloadUrl(packId, fileName, parsed.size, metaEntry, game.slug);
    const { coverEntry, coverPosition, portraitEntries, previewEntries } = selectPreviewAssets(
      parsed.entries,
      explicitCover,
    );

    const previewErrors = syncPreviews(
      gameDir,
      packId,
      parsed,
      fileName,
      previewEntries,
      check,
    );
    errors.push(...previewErrors);

    const prefix = `previews/${packId}/`;
    const cover = coverEntry ? `${prefix}${coverEntry.rel}` : null;
    const portraits = portraitEntries.map((entry) => `${prefix}${entry.rel}`);
    const previews = previewEntries.map((entry) => `${prefix}${entry.rel}`);

    const previousPack = previousPacksById.get(packId);
    const version = parsed.manifest.version ?? '0.0.0';
    const digest = parsed.manifest.digest ?? parsed.fileSha256;
    const history = buildHistory(previousPack, version, digest, parsed.fileSha256, nowIso);

    const entry = {
      id: packId,
      title: metaEntry.title ?? { zh: packId, en: packId },
      ...(metaEntry.author ? { author: metaEntry.author } : {}),
      ...(metaEntry.description ? { description: metaEntry.description } : {}),
      kind: parsed.manifest.kind ?? 'pack',
      mount: parsed.manifest.mount ?? `homebrew/${packId}`,
      version,
      digest,
      fileSha256: parsed.fileSha256,
      size: parsed.size,
      fileCount: parsed.entries.length,
      download,
      ...(cover ? { cover } : {}),
      ...(coverPosition ? { coverPosition } : {}),
      portraits,
      previews,
      tags: Array.isArray(metaEntry.tags) ? metaEntry.tags : [],
      ...(history.length > 0 ? { history } : {}),
    };

    packs.push(entry);
  }

  if (check) {
    const previewsRoot = path.join(gameDir, 'previews');
    if (fs.existsSync(previewsRoot)) {
      for (const dirent of fs.readdirSync(previewsRoot, { withFileTypes: true })) {
        if (dirent.name === '@logic' && dirent.isDirectory()) {
          for (const logicPreview of fs.readdirSync(path.join(previewsRoot, '@logic'))) {
            if (!logicCovers.has(logicPreview)) {
              errors.push(
                `Unexpected stale logic preview directory: previews/@logic/${logicPreview}`,
              );
            }
          }
        } else if (dirent.isDirectory() && !seenIds.has(dirent.name)) {
          errors.push(`Unexpected stale preview directory: previews/${dirent.name}`);
        }
      }
    }
  }

  return { packs, errors };
}

function buildGenericPacks(game, gameDir, metaPacks, previousPacksById, nowIso) {
  const packsDir = path.join(gameDir, 'packs');
  if (!fs.existsSync(packsDir)) {
    return { packs: [], errors: [] };
  }

  const allowedExts = new Set(game.extensions);
  const fileNames = fs
    .readdirSync(packsDir)
    .filter((name) => allowedExts.has(path.extname(name).toLowerCase()))
    .sort((a, b) => a.localeCompare(b));

  const packs = [];
  const seenIds = new Set();

  for (const fileName of fileNames) {
    if (isOfficialIdentifier(fileName)) {
      fail(`Rejected prohibited official pack file: ${fileName}`);
    }
    const baseName = path.basename(fileName, path.extname(fileName));
    const packId = baseName;
    if (seenIds.has(packId)) {
      fail(`Duplicate pack id "${packId}" in games/${game.slug}/packs/`);
    }
    seenIds.add(packId);

    const filePath = path.join(packsDir, fileName);
    const buffer = fs.readFileSync(filePath);
    const fileSha256 = sha256Prefixed(buffer);
    const metaEntry = metaPacks[packId] ?? {};
    const download = resolveDownloadUrl(packId, fileName, buffer.length, metaEntry, game.slug);

    const packPreviewRoot = path.join(gameDir, 'previews', packId);
    const previewRelList = walkFiles(packPreviewRoot)
      .map((fp) => path.relative(packPreviewRoot, fp).split(path.sep).join('/'))
      .filter((rel) => isRasterPath(rel))
      .slice(0, 8)
      .map((rel) => `previews/${packId}/${rel}`);

    const cover = previewRelList[0] ?? null;
    const version = metaEntry.version ?? '0.1.0';
    const digest = fileSha256;
    const previousPack = previousPacksById.get(packId);
    const history = buildHistory(previousPack, version, digest, fileSha256, nowIso);

    packs.push({
      id: packId,
      title: metaEntry.title ?? { zh: packId, en: packId },
      ...(metaEntry.author ? { author: metaEntry.author } : {}),
      ...(metaEntry.description ? { description: metaEntry.description } : {}),
      kind: metaEntry.kind ?? 'pack',
      version,
      digest,
      fileSha256,
      size: buffer.length,
      download,
      ...(cover ? { cover } : {}),
      portraits: [],
      previews: previewRelList,
      tags: Array.isArray(metaEntry.tags) ? metaEntry.tags : [],
      ...(history.length > 0 ? { history } : {}),
    });
  }

  return { packs, errors: [] };
}

function buildAll({ root, check }) {
  const gamesRoot = path.join(root, 'games');
  if (!fs.existsSync(gamesRoot)) {
    fail(`Missing games directory: ${gamesRoot}`);
  }

  const nowIso = new Date().toISOString();
  const gameDirs = fs
    .readdirSync(gamesRoot, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name)
    .filter((name) => !name.startsWith('_') && !name.startsWith('.'))
    .sort((a, b) => a.localeCompare(b));

  const errors = [];
  const catalogGames = [];

  for (const dirName of gameDirs) {
    const gameDir = path.join(gamesRoot, dirName);
    const gameJsonPath = path.join(gameDir, 'game.json');
    if (!fs.existsSync(gameJsonPath)) {
      fail(`Missing games/${dirName}/game.json`);
    }

    const game = validateGameConfig(dirName, readJson(gameJsonPath));
    const meta = readJsonIfExists(path.join(gameDir, 'meta.json'), { packs: {} });
    const metaPacks = meta && typeof meta.packs === 'object' ? meta.packs : {};
    const logic = readJsonIfExists(path.join(gameDir, 'logic.json'), []);
    const logicList = Array.isArray(logic) ? logic : [];
    for (const mod of logicList) {
      if (mod?.coverArchive !== undefined) {
        fail('Logic coverArchive is generated from a matching cover pack');
      }
    }

    const workshopPath = path.join(gameDir, 'workshop.json');
    const previousWorkshop = readJsonIfExists(workshopPath, null);
    const previousPacksById = new Map();
    if (previousWorkshop && Array.isArray(previousWorkshop.packs)) {
      for (const prevPack of previousWorkshop.packs) {
        if (prevPack && typeof prevPack.id === 'string') {
          previousPacksById.set(prevPack.id, prevPack);
        }
      }
    }

    const result =
      game.adapter === 'arkham-pack-v1'
        ? buildArkhamPacks(game, gameDir, metaPacks, previousPacksById, check, nowIso, logicList)
        : buildGenericPacks(game, gameDir, metaPacks, previousPacksById, nowIso);

    errors.push(...result.errors);

    const comparableNext = {
      schema: 1,
      game: game.slug,
      source: game.source,
      mirrors: game.mirrors,
      packs: result.packs.map(stripHistory),
      logic: logicList,
    };

    const comparablePrev = previousWorkshop
      ? {
          schema: previousWorkshop.schema,
          game: previousWorkshop.game,
          source: previousWorkshop.source,
          mirrors: previousWorkshop.mirrors,
          packs: Array.isArray(previousWorkshop.packs)
            ? previousWorkshop.packs.map(stripHistory)
            : [],
          logic: Array.isArray(previousWorkshop.logic) ? previousWorkshop.logic : [],
        }
      : null;

    const unchanged =
      comparablePrev !== null && JSON.stringify(comparableNext) === JSON.stringify(comparablePrev);

    const updatedAt =
      unchanged && typeof previousWorkshop.updatedAt === 'string'
        ? previousWorkshop.updatedAt
        : nowIso;

    const workshop = {
      schema: 1,
      game: game.slug,
      source: game.source,
      updatedAt,
      mirrors: game.mirrors,
      packs: result.packs,
      logic: logicList,
    };

    const expectedWorkshopText = formatJson(workshop);
    if (check) {
      if (!fs.existsSync(workshopPath)) {
        errors.push(`Missing generated file: games/${game.slug}/workshop.json`);
      } else {
        const actualWorkshopText = fs.readFileSync(workshopPath, 'utf8');
        if (actualWorkshopText !== expectedWorkshopText) {
          errors.push(`Out-of-date generated file: games/${game.slug}/workshop.json`);
        }
      }
    } else {
      fs.writeFileSync(workshopPath, expectedWorkshopText, 'utf8');
    }

    const firstCover =
      result.packs.find((pack) => Boolean(pack.cover))?.cover ??
      logicList.find((mod) => mod?.coverArchive)?.cover ??
      null;
    catalogGames.push({
      slug: game.slug,
      title: game.title,
      description: game.description,
      adapter: game.adapter,
      feed: `games/${game.slug}/workshop.json`,
      mirrors: game.mirrors,
      packCount: result.packs.length,
      logicCount: logicList.length,
      cover: firstCover ? `games/${game.slug}/${firstCover}` : null,
      tags: game.tags,
      updatedAt,
    });
  }

  const catalogPath = path.join(root, 'catalog.json');
  const previousCatalog = readJsonIfExists(catalogPath, null);
  const nextCatalogComparable = {
    schema: 1,
    title: CATALOG_TITLE,
    games: catalogGames,
  };
  const catalogUnchanged =
    previousCatalog !== null &&
    JSON.stringify(nextCatalogComparable) === JSON.stringify(stripUpdatedAt(previousCatalog));

  const catalog = {
    schema: 1,
    title: CATALOG_TITLE,
    updatedAt:
      catalogUnchanged && typeof previousCatalog.updatedAt === 'string'
        ? previousCatalog.updatedAt
        : nowIso,
    games: catalogGames,
  };

  const expectedCatalogText = formatJson(catalog);
  if (check) {
    if (!fs.existsSync(catalogPath)) {
      errors.push('Missing generated file: catalog.json');
    } else {
      const actualCatalogText = fs.readFileSync(catalogPath, 'utf8');
      if (actualCatalogText !== expectedCatalogText) {
        errors.push('Out-of-date generated file: catalog.json');
      }
    }
  } else {
    fs.writeFileSync(catalogPath, expectedCatalogText, 'utf8');
  }

  if (errors.length > 0) {
    fail(`Workshop check failed:\n- ${errors.join('\n- ')}`);
  }

  return { gameCount: catalogGames.length, games: catalogGames };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = buildAll(args);
  const modeLabel = args.check ? 'Checked' : 'Built';
  const summary = result.games
    .map((game) => `${game.slug} (${game.packCount} packs, ${game.logicCount} logic)`)
    .join(', ');
  console.log(`${modeLabel} ${result.gameCount} game(s): ${summary || 'none'}`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

export { buildAll };
