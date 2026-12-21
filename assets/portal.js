const els = {
  siteTitle: document.getElementById('site-title'),
  siteSubtitle: document.getElementById('site-subtitle'),
  metaGames: document.getElementById('meta-games'),
  metaPacks: document.getElementById('meta-packs'),
  metaUpdated: document.getElementById('meta-updated'),
  gameTabs: document.getElementById('game-tabs'),
  channelHeader: document.getElementById('channel-header'),
  channelTitle: document.getElementById('channel-title'),
  channelDesc: document.getElementById('channel-desc'),
  channelTags: document.getElementById('channel-tags'),
  mirrorList: document.getElementById('mirror-list'),
  packGrid: document.getElementById('pack-grid'),
  toast: document.getElementById('toast'),
};

let toastTimer = null;
let activeSlug = null;
let catalogData = null;

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 2200);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(`已复制 ${label}`);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast(`已复制 ${label}`);
  }
}

function localized(value, lang = 'zh') {
  if (!value) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  return value[lang] || value.zh || value.en || '';
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatDate(iso) {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toISOString().slice(0, 10);
}

function mirrorLabel(url) {
  if (url.includes('raw.githubusercontent.com')) {
    return 'GitHub Raw';
  }
  if (url.includes('github.io')) {
    return 'GitHub Pages';
  }
  return 'Mirror';
}

function shortHash(hash) {
  if (!hash) {
    return '—';
  }
  const clean = hash.replace(/^sha256:/, '');
  return `sha256:${clean.slice(0, 12)}…${clean.slice(-6)}`;
}

function createEl(tag, className, textContent) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (textContent !== undefined) {
    node.textContent = textContent;
  }
  return node;
}

function resolveGameAsset(gameSlug, relativeOrAbsolute) {
  if (!relativeOrAbsolute) {
    return null;
  }
  if (/^https:\/\//i.test(relativeOrAbsolute)) {
    return relativeOrAbsolute;
  }
  return `./games/${encodeURIComponent(gameSlug)}/${relativeOrAbsolute}`;
}

function renderTabs(games) {
  els.gameTabs.innerHTML = '';
  for (const game of games) {
    const btn = createEl('button', 'game-tab');
    btn.type = 'button';
    btn.dataset.slug = game.slug;
    if (game.slug === activeSlug) {
      btn.classList.add('is-active');
    }
    const label = createEl('span', '', localized(game.title, 'zh'));
    const count = createEl(
      'span',
      'game-tab__count',
      String((game.packCount ?? 0) + (game.logicCount ?? 0)),
    );
    btn.append(label, count);
    btn.addEventListener('click', () => {
      if (activeSlug !== game.slug) {
        selectGame(game.slug);
      }
    });
    els.gameTabs.appendChild(btn);
  }
}

function renderChannelHeader(game, workshop) {
  els.channelHeader.hidden = false;
  els.channelTitle.textContent = `${localized(game.title, 'zh')} · ${localized(game.title, 'en')}`;
  els.channelDesc.textContent = localized(game.description, 'zh');

  els.channelTags.innerHTML = '';
  for (const tag of game.tags ?? []) {
    els.channelTags.appendChild(createEl('span', 'tag', tag));
  }

  els.mirrorList.innerHTML = '';
  const mirrors = workshop.mirrors ?? game.mirrors ?? [];
  for (const mirror of mirrors) {
    const feedUrl = new URL('workshop.json', mirror).href;
    const label = mirrorLabel(mirror);

    const row = createEl('div', 'mirror-row');
    const badge = createEl('span', 'mirror-badge', label);
    const urlText = createEl('code', 'mirror-url', feedUrl);
    urlText.title = feedUrl;
    const copyBtn = createEl('button', 'copy-btn', '复制订阅');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => copyText(feedUrl, `${label} 订阅地址`));

    row.append(badge, urlText, copyBtn);
    els.mirrorList.appendChild(row);
  }
}

function renderPackCard(gameSlug, pack) {
  const card = createEl('article', 'pack-card');

  const coverWrap = createEl('div', 'pack-cover');
  const coverSrc = resolveGameAsset(gameSlug, pack.cover);
  if (coverSrc) {
    const backdrop = createEl('img', 'pack-cover__backdrop');
    backdrop.src = coverSrc;
    backdrop.alt = '';
    backdrop.loading = 'lazy';
    backdrop.setAttribute('aria-hidden', 'true');

    const img = createEl('img', 'pack-cover__image');
    img.src = coverSrc;
    img.alt = localized(pack.title, 'zh') || pack.id;
    img.loading = 'lazy';
    if (pack.coverPosition) {
      img.style.objectPosition = pack.coverPosition;
    }

    coverWrap.append(backdrop, img);
  } else {
    coverWrap.appendChild(createEl('div', 'pack-cover__placeholder', '暂无封面预览 / No Preview'));
  }
  card.appendChild(coverWrap);

  if (Array.isArray(pack.portraits) && pack.portraits.length > 0) {
    const strip = createEl('div', 'pack-portraits');
    for (const rel of pack.portraits.slice(0, 6)) {
      const avatar = createEl('img', 'portrait-avatar');
      avatar.src = resolveGameAsset(gameSlug, rel);
      avatar.alt = '';
      avatar.loading = 'lazy';
      strip.appendChild(avatar);
    }
    card.appendChild(strip);
  }

  const body = createEl('div', 'pack-body');
  const head = createEl('div', 'pack-head');
  const titleWrap = createEl('div');
  titleWrap.appendChild(createEl('h3', 'pack-title', localized(pack.title, 'zh') || pack.id));
  const enTitle = localized(pack.title, 'en');
  if (enTitle && enTitle !== localized(pack.title, 'zh')) {
    titleWrap.appendChild(createEl('p', 'pack-subtitle', enTitle));
  }
  head.append(titleWrap, createEl('span', 'version-badge', `v${pack.version || '0.0.0'}`));
  body.appendChild(head);

  const desc = localized(pack.description, 'zh');
  if (desc) {
    body.appendChild(createEl('p', 'pack-desc', desc));
  }

  const stats = createEl('div', 'pack-stats');
  if (Number.isInteger(pack.fileCount)) {
    stats.appendChild(createEl('span', '', `${pack.fileCount} 文件`));
  }
  if (Number.isFinite(pack.size)) {
    stats.appendChild(createEl('span', '', formatBytes(pack.size)));
  }
  if (pack.kind) {
    stats.appendChild(createEl('span', '', pack.kind));
  }
  body.appendChild(stats);

  if (Array.isArray(pack.tags) && pack.tags.length > 0) {
    const tags = createEl('div', 'tag-row');
    for (const tag of pack.tags.slice(0, 5)) {
      tags.appendChild(createEl('span', 'tag', tag));
    }
    body.appendChild(tags);
  }

  const hashValue = pack.fileSha256 || pack.artifactSha256 || pack.digest || '';
  const shaRow = createEl('div', 'pack-sha');
  const shaText = createEl('span', '', shortHash(hashValue));
  shaText.title = hashValue;
  const copyShaBtn = createEl('button', 'copy-btn', '复制 SHA');
  copyShaBtn.type = 'button';
  copyShaBtn.addEventListener('click', () => copyText(hashValue, `${pack.id} SHA-256`));
  shaRow.append(shaText, copyShaBtn);
  body.appendChild(shaRow);

  const downloadHref = resolveGameAsset(gameSlug, pack.download);
  if (downloadHref) {
    const actions = createEl('div', 'pack-actions');
    const link = createEl('a', 'download-link', '下载资源包 / Download');
    link.href = downloadHref;
    link.rel = 'noreferrer';
    actions.appendChild(link);
    body.appendChild(actions);
  }

  card.appendChild(body);
  return card;
}

async function selectGame(slug) {
  if (!catalogData) {
    return;
  }
  const game = catalogData.games.find((item) => item.slug === slug);
  if (!game) {
    return;
  }
  activeSlug = slug;
  renderTabs(catalogData.games);
  els.packGrid.innerHTML = '';
  els.packGrid.appendChild(createEl('div', 'empty-state', '正在加载频道索引…'));

  try {
    const res = await fetch(`./${game.feed}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const workshop = await res.json();
    renderChannelHeader(game, workshop);
    els.packGrid.innerHTML = '';
    const packs = Array.isArray(workshop.packs) ? workshop.packs : [];
    const logic = Array.isArray(workshop.logic) ? workshop.logic : [];
    if (packs.length + logic.length === 0) {
      els.packGrid.appendChild(createEl('div', 'empty-state', '该频道暂未收录资源包。'));
      return;
    }
    for (const pack of [...packs, ...logic]) {
      els.packGrid.appendChild(renderPackCard(game.slug, pack));
    }
  } catch (err) {
    els.packGrid.innerHTML = '';
    els.packGrid.appendChild(
      createEl('div', 'empty-state', `加载 ${game.feed} 失败：${err.message}`),
    );
  }
}

async function init() {
  try {
    const res = await fetch('./catalog.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    catalogData = await res.json();

    els.siteTitle.textContent = localized(catalogData.title, 'zh') || 'LCG 社区创意工坊';
    const games = Array.isArray(catalogData.games) ? catalogData.games : [];
    const totalPacks = games.reduce(
      (sum, game) => sum + (game.packCount || 0) + (game.logicCount || 0),
      0,
    );

    els.metaGames.textContent = `${games.length} Games`;
    els.metaPacks.textContent = `${totalPacks} Packs`;
    els.metaUpdated.textContent = `Updated ${formatDate(catalogData.updatedAt)}`;

    if (games.length === 0) {
      els.packGrid.appendChild(createEl('div', 'empty-state', '暂无已发布的游戏频道。'));
      return;
    }

    await selectGame(games[0].slug);
  } catch (err) {
    els.packGrid.appendChild(
      createEl('div', 'empty-state', `无法读取 catalog.json：${err.message}`),
    );
  }
}

init();
