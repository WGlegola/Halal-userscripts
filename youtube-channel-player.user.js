// ==UserScript==
// @name         YouTube Channel Player
// @namespace    halal-userscripts
// @version      0.1.0
// @description  Play a channel's videos, shorts and lives in order — newest or oldest first.
// @match        https://www.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ───────────────────────── core (pure) ─────────────────────────

  const LIST_PREFIX = { all: 'UU', videos: 'UULF', lives: 'UULV' };
  const KINDS = ['videos', 'shorts', 'lives'];
  const REDIRECT_WINDOW_MS = 8000;

  function parseChannelPath(pathname) {
    let m = pathname.match(/^\/channel\/(UC[\w-]{22})(?:\/|$)/);
    if (m) return { by: 'id', id: m[1] };
    m = pathname.match(/^\/(@[^/]+)(?:\/|$)/);
    if (m) return { by: 'path', path: '/' + m[1] };
    m = pathname.match(/^\/(c|user)\/([^/]+)(?:\/|$)/);
    if (m) return { by: 'path', path: `/${m[1]}/${m[2]}` };
    return null;
  }

  function playlistIdFor(channelId, list) {
    return LIST_PREFIX[list] + channelId.slice(2);
  }

  function planFetch(kinds) {
    const has = (k) => kinds.includes(k);
    const count = KINDS.filter(has).length;
    if (count === 0) return null;
    if (count === 3) return { base: 'all', subtract: [], keep: [] };
    if (count === 1 && has('videos')) return { base: 'videos', subtract: [], keep: [] };
    if (count === 1 && has('lives')) return { base: 'lives', subtract: [], keep: [] };
    if (!has('shorts')) return { base: 'all', subtract: [], keep: ['videos', 'lives'] };
    return { base: 'all', subtract: ['videos', 'lives'].filter((k) => !has(k)), keep: [] };
  }

  function buildQueue(base, subtract, keep, order) {
    const drop = new Set(subtract.flat().map((it) => it.id));
    const only = keep.length ? new Set(keep.flat().map((it) => it.id)) : null;
    const seen = new Set();
    const ids = [];
    for (const it of base) {
      if (!it.playable || drop.has(it.id) || (only && !only.has(it.id)) || seen.has(it.id)) continue;
      seen.add(it.id);
      ids.push(it.id);
    }
    return order === 'oldest' ? ids.reverse() : ids;
  }

  const DURATION_RE = /^\d{1,2}(:\d{2}){1,2}$/;

  function hasDurationBadge(node) {
    if (!node || typeof node !== 'object') return false;
    if (node.thumbnailBadgeViewModel && DURATION_RE.test(node.thumbnailBadgeViewModel.text || '')) return true;
    return Object.values(node).some(hasDurationBadge);
  }

  function findToken(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.continuationCommand && typeof node.continuationCommand.token === 'string') {
      return node.continuationCommand.token;
    }
    for (const v of Object.values(node)) {
      const t = findToken(v);
      if (t) return t;
    }
    return null;
  }

  function extractPlaylistPage(json) {
    const items = [];
    let continuation = null;
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (node.lockupViewModel) {
        const lv = node.lockupViewModel;
        if (lv.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' && lv.contentId) {
          items.push({ id: lv.contentId, playable: hasDurationBadge(lv.contentImage) });
        }
        return;
      }
      if (node.shortsLockupViewModel) {
        const id = node.shortsLockupViewModel.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
        if (id) items.push({ id, playable: true });
        return;
      }
      if (node.playlistVideoRenderer) {
        const r = node.playlistVideoRenderer;
        if (r.videoId) items.push({ id: r.videoId, playable: r.isPlayable !== false && !r.upcomingEventData });
        return;
      }
      const cont = node.continuationItemViewModel || node.continuationItemRenderer;
      if (cont) {
        continuation = continuation || findToken(cont);
        return;
      }
      Object.values(node).forEach(walk);
    };
    walk(json.contents);
    walk(json.onResponseReceivedActions);
    return { items, continuation };
  }

  function progressKey(channelId, kinds, order) {
    return `ycp:progress:${channelId}:${[...kinds].sort().join('+')}:${order}`;
  }

  function resumeIndex(ids, lastId) {
    return Math.max(0, ids.indexOf(lastId));
  }

  function decideOnWatch(queue, videoId, endedAt, now) {
    if (!queue || !videoId) return { action: 'none' };
    const at = queue.ids.indexOf(videoId);
    if (at >= 0) return { action: 'track', index: at };
    const next = queue.index + 1;
    if (endedAt > 0 && now - endedAt <= REDIRECT_WINDOW_MS && next < queue.ids.length) {
      return { action: 'redirect', index: next };
    }
    return { action: 'pause' };
  }

  // ───────────────────────── data (InnerTube, no DOM) ─────────────────────────

  const API = 'https://www.youtube.com/youtubei/v1/';
  const FALLBACK_CLIENT_VERSION = '2.20261203.03.00';
  const MAX_ATTEMPTS = 3;
  const MAX_PAGES = 500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function clientContext() {
    const version = globalThis.ytcfg?.get?.('INNERTUBE_CLIENT_VERSION') || FALLBACK_CLIENT_VERSION;
    return { client: { clientName: 'WEB', clientVersion: version, hl: 'en', gl: 'US' } };
  }

  async function innertube(endpoint, body) {
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch(`${API}${endpoint}?prettyPrint=false`, {
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ context: clientContext(), ...body }),
        });
        if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastError = err;
        if (attempt < MAX_ATTEMPTS) await sleep(300 * attempt);
      }
    }
    throw lastError;
  }

  async function fetchList(playlistId, onProgress) {
    const items = [];
    const usedTokens = new Set();
    let request = { browseId: 'VL' + playlistId };
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const { items: pageItems, continuation } = extractPlaylistPage(await innertube('browse', request));
      items.push(...pageItems);
      if (onProgress) onProgress(items.length);
      if (!continuation || usedTokens.has(continuation)) break;
      usedTokens.add(continuation);
      request = { continuation };
    }
    return items;
  }

  async function loadQueueIds(channelId, kinds, order, onProgress) {
    const plan = planFetch(kinds);
    if (!plan) return [];
    const lists = [...new Set([plan.base, ...plan.subtract, ...plan.keep])];
    const counts = {};
    const report = (list) => (n) => {
      counts[list] = n;
      if (onProgress) onProgress(Object.values(counts).reduce((s, x) => s + x, 0));
    };
    const fetched = await Promise.all(lists.map((list) => fetchList(playlistIdFor(channelId, list), report(list))));
    const byList = Object.fromEntries(lists.map((list, i) => [list, fetched[i]]));
    return buildQueue(
      byList[plan.base],
      plan.subtract.map((l) => byList[l]),
      plan.keep.map((l) => byList[l]),
      order,
    );
  }

  const channelIdCache = new Map();

  async function resolveChannelId(ref) {
    if (ref.by === 'id') return ref.id;
    if (channelIdCache.has(ref.path)) return channelIdCache.get(ref.path);
    const json = await innertube('navigation/resolve_url', { url: 'https://www.youtube.com' + ref.path });
    const id = json?.endpoint?.browseEndpoint?.browseId;
    if (typeof id !== 'string' || !id.startsWith('UC')) throw new Error(`Not a channel: ${ref.path}`);
    channelIdCache.set(ref.path, id);
    return id;
  }

  if (typeof window === 'undefined') {
    module.exports = {
      innertube,
      fetchList,
      loadQueueIds,
      resolveChannelId,
      parseChannelPath,
      playlistIdFor,
      planFetch,
      buildQueue,
      extractPlaylistPage,
      progressKey,
      resumeIndex,
      decideOnWatch,
    };
    return;
  }

  // ───────────────────────── browser ─────────────────────────

  if (window.top !== window) return;

  const SETTINGS_KEY = 'ycp:settings';
  const QUEUE_KEY = 'ycp:queue';
  const DEFAULT_SETTINGS = { kinds: ['videos'], order: 'oldest' };
  const ORDER_LABEL = { oldest: 'Oldest first', newest: 'Newest first' };
  const KIND_LABEL = { videos: 'Videos', shorts: 'Shorts', lives: 'Lives' };
  const log = (...args) => console.warn('[ycp]', ...args);

  // ── storage ──

  function readJSON(storage, key) {
    try {
      return JSON.parse(storage.getItem(key));
    } catch {
      return null;
    }
  }

  function writeJSON(storage, key, value) {
    try {
      if (value == null) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(value));
    } catch (err) {
      log('storage write failed', err);
    }
  }

  function loadSettings() {
    const s = readJSON(localStorage, SETTINGS_KEY) || {};
    return {
      kinds: Array.isArray(s.kinds) ? KINDS.filter((k) => s.kinds.includes(k)) : DEFAULT_SETTINGS.kinds,
      order: s.order === 'newest' || s.order === 'oldest' ? s.order : DEFAULT_SETTINGS.order,
    };
  }

  const saveSettings = (s) => writeJSON(localStorage, SETTINGS_KEY, s);
  const readQueue = () => readJSON(sessionStorage, QUEUE_KEY);
  const writeQueue = (q) => writeJSON(sessionStorage, QUEUE_KEY, q);

  // ── navigation ──

  function currentVideoId() {
    return location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : null;
  }

  function goToVideo(id) {
    const url = '/watch?v=' + id;
    const app = document.querySelector('ytd-app');
    if (!app) return location.assign(url);
    app.dispatchEvent(
      new CustomEvent('yt-navigate', {
        bubbles: true,
        composed: true,
        detail: {
          endpoint: {
            commandMetadata: { webCommandMetadata: { url, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
            watchEndpoint: { videoId: id },
          },
        },
      }),
    );
    setTimeout(() => {
      if (currentVideoId() !== id) location.assign(url);
    }, 3000);
  }

  const pageHandlers = [];
  const onPage = (fn) => pageHandlers.push(fn);

  function runPageHandlers() {
    for (const fn of pageHandlers) {
      try {
        fn();
      } catch (err) {
        log(err);
      }
    }
  }

  // ── ui helpers ──

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const child of children) node.append(child);
    return node;
  }

  function channelTitle() {
    return document.title.replace(/^\(\d+\)\s*/, '').replace(/\s+-\s+YouTube$/, '');
  }

  const STYLE = `
    #ycp-panel { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0 4px;
      font: 500 14px/20px Roboto, Arial, sans-serif; color: var(--yt-spec-text-primary, #0f0f0f); }
    #ycp-panel.ycp-floating { position: fixed; right: 16px; bottom: 16px; z-index: 2100; margin: 0;
      padding: 10px 12px; border-radius: 12px; background: var(--yt-spec-base-background, #fff);
      box-shadow: 0 4px 16px rgba(0, 0, 0, .25); }
    #ycp-panel .ycp-label { margin-right: 4px; }
    #ycp-panel .ycp-gap { width: 8px; }
    #ycp-panel button, #ycp-mini button { font: inherit; border: 0; border-radius: 8px; padding: 6px 12px;
      cursor: pointer; color: inherit; background: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, .05)); }
    #ycp-panel button:hover, #ycp-mini button:hover { background: var(--yt-spec-10-percent-layer, rgba(0, 0, 0, .1)); }
    #ycp-panel button[aria-pressed="true"], #ycp-panel button.ycp-primary {
      background: var(--yt-spec-text-primary, #0f0f0f); color: var(--yt-spec-base-background, #fff); }
    #ycp-panel button:disabled, #ycp-mini button:disabled { opacity: .45; cursor: default; }
    #ycp-panel button[hidden] { display: none; }
    #ycp-panel .ycp-status { font-weight: 400; color: var(--yt-spec-text-secondary, #606060); }
  `;

  function injectStyles() {
    if (document.getElementById('ycp-style')) return;
    document.head.append(el('style', { id: 'ycp-style', text: STYLE }));
  }

  // ── channel panel ──

  const HEADER_SELECTOR = 'ytd-browse[page-subtype="channels"]:not([hidden]) #page-header';
  const HEADER_WAIT_MS = 10000;

  function createChannelPanel(ref) {
    let settings = loadSettings();
    let channelId = null;
    let busy = false;

    const kindButtons = KINDS.map((kind) =>
      el('button', { type: 'button', 'data-kind': kind, text: KIND_LABEL[kind], onclick: () => toggleKind(kind) }),
    );
    const orderButton = el('button', { type: 'button', className: 'ycp-order', onclick: toggleOrder });
    const playButton = el('button', { type: 'button', className: 'ycp-primary ycp-play', text: '▶ Play', onclick: () => start(false) });
    const resumeButton = el('button', { type: 'button', className: 'ycp-resume', text: 'Resume', onclick: () => start(true) });
    const status = el('span', { className: 'ycp-status', role: 'status' });

    const panel = el('div', { id: 'ycp-panel' }, [
      el('span', { className: 'ycp-label', text: 'Play channel:' }),
      ...kindButtons,
      el('span', { className: 'ycp-gap' }),
      orderButton,
      playButton,
      resumeButton,
      status,
    ]);

    function savedProgress() {
      return channelId ? localStorage.getItem(progressKey(channelId, settings.kinds, settings.order)) : null;
    }

    function render() {
      for (const b of kindButtons) b.setAttribute('aria-pressed', String(settings.kinds.includes(b.dataset.kind)));
      orderButton.textContent = settings.order === 'oldest' ? `${ORDER_LABEL.oldest} ↑` : `${ORDER_LABEL.newest} ↓`;
      const none = settings.kinds.length === 0;
      for (const b of [...kindButtons, orderButton]) b.disabled = busy;
      playButton.disabled = busy || none;
      resumeButton.disabled = busy || none;
      resumeButton.hidden = !savedProgress();
    }

    function update(next) {
      settings = next;
      saveSettings(settings);
      status.textContent = '';
      render();
    }

    function toggleKind(kind) {
      const kinds = settings.kinds.includes(kind) ? settings.kinds.filter((k) => k !== kind) : [...settings.kinds, kind];
      update({ ...settings, kinds: KINDS.filter((k) => kinds.includes(k)) });
    }

    function toggleOrder() {
      update({ ...settings, order: settings.order === 'oldest' ? 'newest' : 'oldest' });
    }

    async function start(resume) {
      const { kinds, order } = settings;
      const channelName = channelTitle();
      busy = true;
      status.textContent = 'Loading…';
      render();
      try {
        channelId = await resolveChannelId(ref);
        const ids = await loadQueueIds(channelId, kinds, order, (n) => (status.textContent = `Loading… ${n}`));
        if (!panel.isConnected) return;
        if (!ids.length) {
          status.textContent = 'Nothing to play';
          return;
        }
        const index = resume ? resumeIndex(ids, savedProgress()) : 0;
        writeQueue({ channelId, channelName, kinds, order, ids, index, paused: false });
        status.textContent = '';
        goToVideo(ids[index]);
      } catch (err) {
        log(err);
        status.textContent = "Couldn't load the list. Try again.";
      } finally {
        busy = false;
        render();
      }
    }

    render();
    resolveChannelId(ref)
      .then((id) => {
        channelId = id;
        render();
      })
      .catch(log);
    return panel;
  }

  let currentPanel = null;
  let headerObserver = null;

  function placeChannelPanel(panel) {
    headerObserver?.disconnect();
    const tryPlace = () => {
      const header = document.querySelector(HEADER_SELECTOR);
      if (!header || panel !== currentPanel) return false;
      panel.classList.remove('ycp-floating');
      header.append(panel);
      return true;
    };
    if (tryPlace()) return;
    const observer = new MutationObserver(() => {
      if (tryPlace()) observer.disconnect();
    });
    headerObserver = observer;
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      observer.disconnect();
      if (!panel.isConnected && panel === currentPanel) {
        panel.classList.add('ycp-floating');
        document.body.append(panel);
      }
    }, HEADER_WAIT_MS);
  }

  function syncChannelPanel() {
    const ref = parseChannelPath(location.pathname);
    const key = ref ? JSON.stringify(ref) : null;
    if (currentPanel && currentPanel.dataset.ref === key) {
      if (!currentPanel.isConnected) placeChannelPanel(currentPanel);
      return;
    }
    headerObserver?.disconnect();
    currentPanel?.remove();
    currentPanel = null;
    if (!ref) return;
    currentPanel = createChannelPanel(ref);
    currentPanel.dataset.ref = key;
    placeChannelPanel(currentPanel);
  }

  onPage(syncChannelPanel);

  // ── start ──

  function boot() {
    injectStyles();
    document.addEventListener('yt-navigate-finish', runPageHandlers);
    runPageHandlers();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
