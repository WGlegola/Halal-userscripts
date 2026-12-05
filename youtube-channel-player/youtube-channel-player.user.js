// ==UserScript==
// @name         YouTube Channel Player
// @namespace    halal-userscripts
// @version      0.5.0
// @description  Play a channel's videos, shorts and lives in order — newest or oldest first.
// @match        https://www.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.meta.js
// @downloadURL  https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js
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

  // Videos-only and lives-only read one list. Anything else reads all uploads plus the videos and
  // lives lists: uploads give the order, membership gives each item's type (shorts are the rest;
  // YouTube's own shorts list stops at 100 items).
  function planFetch(kinds) {
    const selected = KINDS.filter((k) => kinds.includes(k));
    if (!selected.length) return null;
    if (selected.length === 1 && selected[0] !== 'shorts') return [selected[0]];
    return ['all', 'videos', 'lives'];
  }

  const KIND_OF = { videos: 'video', shorts: 'short', lives: 'live' };

  function buildQueue(lists, kinds, order) {
    const base = lists.all || lists.videos || lists.lives || [];
    const videoIds = new Set((lists.videos || []).map((it) => it.id));
    const liveIds = new Set((lists.lives || []).map((it) => it.id));
    const kindOf = (id) => {
      if (!lists.all) return lists.videos ? 'video' : 'live';
      return videoIds.has(id) ? 'video' : liveIds.has(id) ? 'live' : 'short';
    };
    const wanted = new Set(kinds.map((k) => KIND_OF[k]));
    const seen = new Set();
    const queue = [];
    for (const it of base) {
      if (!it.playable || seen.has(it.id)) continue;
      const kind = kindOf(it.id);
      if (!wanted.has(kind)) continue;
      seen.add(it.id);
      queue.push({ ...it, kind });
    }
    return order === 'oldest' ? queue.reverse() : queue;
  }

  // Titles, durations and types for a stored queue's ids (missing ones stay empty).
  function metaFor(ids, items) {
    const byId = new Map(items.map((it) => [it.id, it]));
    return {
      titles: ids.map((id) => byId.get(id)?.title || ''),
      durations: ids.map((id) => byId.get(id)?.duration ?? null),
      types: ids.map((id) => byId.get(id)?.kind ?? null),
    };
  }

  // ── sync with new uploads ──

  // Adds uploads the queue hasn't seen (fresh: newest first, already filtered and tagged) where
  // their date puts them: the end for oldest first, the top for newest first (the playing video
  // stays current). Columns a queue doesn't have (older versions) are left for the backfill.
  function applyIncremental(queue, fresh) {
    const known = new Set(queue.ids);
    const found = fresh.filter((it) => !known.has(it.id));
    if (!found.length) return { queue, added: 0 };
    const ordered = queue.order === 'oldest' ? [...found].reverse() : found;
    const meta = { ids: ordered.map((it) => it.id), ...metaFor(ordered.map((it) => it.id), ordered) };
    const atEnd = queue.order === 'oldest';
    const join = (name) => (queue[name] ? (atEnd ? [...queue[name], ...meta[name]] : [...meta[name], ...queue[name]]) : undefined);
    return {
      queue: {
        ...queue,
        ids: join('ids'),
        titles: join('titles'),
        durations: join('durations'),
        types: join('types'),
        index: atEnd ? queue.index : queue.index + ordered.length,
        newIds: [...(queue.newIds || []), ...meta.ids],
      },
      added: ordered.length,
    };
  }

  // The first page reaches back to the queue unless it is full and none of it is queued yet.
  function needsFullSync(queue, fresh, baseHasMore) {
    const known = new Set(queue.ids);
    return baseHasMore && !fresh.some((it) => known.has(it.id));
  }

  // Swaps in a freshly loaded full list (in queue order), keeping the playing video current; if it
  // was deleted, the queue stays at the same position.
  function rebaseQueue(queue, items) {
    const ids = items.map((it) => it.id);
    let index = ids.indexOf(queue.ids[queue.index]);
    if (index < 0) index = Math.max(0, Math.min(queue.index, ids.length - 1));
    const old = new Set(queue.ids);
    const newcomers = ids.filter((id) => !old.has(id));
    const stillThere = new Set(ids);
    return {
      queue: {
        ...queue,
        ids,
        ...metaFor(ids, items),
        index,
        newIds: [...(queue.newIds || []).filter((id) => stillThere.has(id)), ...newcomers],
      },
      added: newcomers.length,
    };
  }

  const DURATION_RE = /^\d{1,2}(:\d{2}){1,2}$/;

  // The thumbnail's duration badge ("12:04"); upcoming and live-now items have none.
  function findDuration(node) {
    if (!node || typeof node !== 'object') return null;
    const text = node.thumbnailBadgeViewModel?.text;
    if (typeof text === 'string' && DURATION_RE.test(text)) return text;
    for (const v of Object.values(node)) {
      const found = findDuration(v);
      if (found) return found;
    }
    return null;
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
          const duration = findDuration(lv.contentImage);
          const title = lv.metadata?.lockupMetadataViewModel?.title?.content || '';
          items.push({ id: lv.contentId, playable: duration !== null, title, duration });
        }
        return;
      }
      if (node.shortsLockupViewModel) {
        const s = node.shortsLockupViewModel;
        const id = s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
        if (id) items.push({ id, playable: true, title: s.overlayMetadata?.primaryText?.content || '', duration: null });
        return;
      }
      if (node.playlistVideoRenderer) {
        const r = node.playlistVideoRenderer;
        if (r.videoId) {
          items.push({
            id: r.videoId,
            playable: r.isPlayable !== false && !r.upcomingEventData,
            title: r.title?.runs?.[0]?.text ?? r.title?.simpleText ?? '',
            duration: r.lengthText?.simpleText ?? null,
          });
        }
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

  // Broken videos (removed, private, region-blocked) are skipped. Sign-in, age and bot checks
  // (LOGIN_REQUIRED etc.) are not: skipping them would burn through the whole queue.
  function isSkippableStatus(status) {
    return status === 'ERROR' || status === 'UNPLAYABLE';
  }

  // A playable error belongs to the tracked video only when the player reports that video
  // (when it can't say, trust the status).
  function shouldCountError(status, playerVideoId, trackedId) {
    return isSkippableStatus(status) && (!playerVideoId || playerVideoId === trackedId);
  }

  function decideOnWatch(queue, videoId, endedAt, now) {
    if (!queue || !videoId) return { action: 'none' };
    if (videoId === queue.ids[queue.index]) return { action: 'track', index: queue.index };
    // The controller advances queue.index when a queued video ends, so any other video arriving
    // right after that (even one from the same channel) is YouTube's autoplay: go back.
    if (endedAt > 0 && now - endedAt <= REDIRECT_WINDOW_MS) {
      return { action: 'redirect', index: queue.index };
    }
    const at = queue.ids.indexOf(videoId);
    if (at >= 0) return { action: 'track', index: at };
    return { action: 'pause' };
  }

  // In fullscreen the panel behaves like YouTube's own controls: gone while they are hidden,
  // unless the pointer is on the panel (YouTube can't see the mouse there and would hide it).
  function miniHidden({ fullscreen, controlsHidden, hovered }) {
    return fullscreen && controlsHidden && !hovered;
  }

  const FULLSCREEN_GAP = 8;

  // Fixed-position offsets that sit the panel just above the player's control bar, or null when the
  // bar isn't laid out where a fullscreen bar would be (hidden, e.g. behind an error screen).
  function fullscreenPlacement(controlsRect, viewportHeight) {
    const { left, top, width, height } = controlsRect;
    if (!(width > 0 && height > 0) || top > viewportHeight || top < viewportHeight / 2) return null;
    return { left, bottom: viewportHeight - top + FULLSCREEN_GAP };
  }

  // Once the queue has landed (or been sent back), a later unrelated video is the user's choice.
  function nextEndedAt(decision, endedAt) {
    return decision.action === 'track' || decision.action === 'redirect' ? 0 : endedAt;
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

  async function innertube(endpoint, body, isComplete = () => true) {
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
        const json = await res.json();
        if (!isComplete(json)) throw new Error(`${endpoint}: incomplete response`);
        return json;
      } catch (err) {
        lastError = err;
        if (attempt < MAX_ATTEMPTS) await sleep(300 * attempt);
      }
    }
    throw lastError;
  }

  // A first page is complete with contents (or alerts, for a playlist that doesn't exist); a
  // continuation page only with its appended items. Anything else is a flake, not the end.
  const isFirstPage = (json) => !!(json && (json.contents || json.alerts));
  const isContinuationPage = (json) => Array.isArray(json?.onResponseReceivedActions);

  async function fetchList(playlistId, onProgress) {
    const items = [];
    const usedTokens = new Set();
    let request = { browseId: 'VL' + playlistId };
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const json = await innertube('browse', request, request.continuation ? isContinuationPage : isFirstPage);
      const { items: pageItems, continuation } = extractPlaylistPage(json);
      items.push(...pageItems);
      if (onProgress) onProgress(items.length);
      if (!continuation) return items;
      if (usedTokens.has(continuation)) throw new Error(`${playlistId}: continuation token repeated`);
      usedTokens.add(continuation);
      request = { continuation };
    }
    const err = new Error(`${playlistId}: more than ${MAX_PAGES} pages`);
    err.userMessage = `This channel is too large to queue (over ${MAX_PAGES * 100} items).`;
    throw err;
  }

  async function loadQueue(channelId, kinds, order, onProgress) {
    const lists = planFetch(kinds);
    if (!lists) return [];
    const counts = {};
    const report = (list) => (n) => {
      counts[list] = n;
      if (onProgress) onProgress(Object.values(counts).reduce((s, x) => s + x, 0));
    };
    const fetched = await Promise.all(lists.map((list) => fetchList(playlistIdFor(channelId, list), report(list))));
    return buildQueue(Object.fromEntries(lists.map((list, i) => [list, fetched[i]])), kinds, order);
  }

  // The 100 newest uploads of each list the selection needs, filtered and tagged, newest first.
  async function loadNewest(channelId, kinds) {
    const lists = planFetch(kinds);
    if (!lists) return { items: [], hasMore: false };
    const pages = await Promise.all(
      lists.map((list) =>
        innertube('browse', { browseId: 'VL' + playlistIdFor(channelId, list) }, isFirstPage).then(extractPlaylistPage),
      ),
    );
    const byList = Object.fromEntries(lists.map((list, i) => [list, pages[i].items]));
    return { items: buildQueue(byList, kinds, 'newest'), hasMore: !!pages[0].continuation };
  }

  // What a sync should apply: the first pages, or the whole list when they don't reach the queue.
  async function fetchSync(queue) {
    const { items, hasMore } = await loadNewest(queue.channelId, queue.kinds);
    if (needsFullSync(queue, items, hasMore)) {
      return { mode: 'full', items: await loadQueue(queue.channelId, queue.kinds, queue.order) };
    }
    return { mode: 'incremental', items };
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
      fetchSync,
      loadQueue,
      resolveChannelId,
      parseChannelPath,
      playlistIdFor,
      planFetch,
      buildQueue,
      metaFor,
      extractPlaylistPage,
      progressKey,
      resumeIndex,
      isSkippableStatus,
      shouldCountError,
      decideOnWatch,
      nextEndedAt,
      applyIncremental,
      needsFullSync,
      rebaseQueue,
      miniHidden,
      fullscreenPlacement,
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
      return true;
    } catch (err) {
      log('storage write failed', err);
      return false;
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

  let navTarget = null;

  function goToVideo(id) {
    const url = '/watch?v=' + id;
    navTarget = id;
    const app = document.querySelector('ytd-app');
    if (!app) return location.assign(url);
    // Fall back to a full load only if YouTube never started the in-app navigation;
    // a slow connection can take longer than the timeout to finish one.
    let started = false;
    const onStart = () => (started = true);
    document.addEventListener('yt-navigate-start', onStart, true);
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
      document.removeEventListener('yt-navigate-start', onStart, true);
      if (navTarget === id && !started && currentVideoId() !== id) location.assign(url);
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

  // YouTube no longer exposes usable --yt-spec-* colors, so the panels carry their own palette and
  // follow YouTube's theme through the `dark` attribute it sets on <html>.
  const STYLE = `
    #ycp-panel, #ycp-mini { --ycp-text: #0f0f0f; --ycp-text-2: #606060; --ycp-bg: #fff; --ycp-chip: rgba(0, 0, 0, .05);
      --ycp-hover: rgba(0, 0, 0, .1); --ycp-on-bg: #0f0f0f; --ycp-on-text: #fff; --ycp-shadow: rgba(0, 0, 0, .25);
      --ycp-short: #c00030; --ycp-short-bg: rgba(255, 0, 51, .1); --ycp-live: #fff; --ycp-live-bg: #cc0000;
      --ycp-new: #065fd4; --ycp-new-bg: rgba(6, 95, 212, .1); }
    html[dark] #ycp-panel, html[dark] #ycp-mini { --ycp-text: #f1f1f1; --ycp-text-2: #aaa; --ycp-bg: #212121;
      --ycp-chip: rgba(255, 255, 255, .1); --ycp-hover: rgba(255, 255, 255, .2); --ycp-on-bg: #f1f1f1;
      --ycp-on-text: #0f0f0f; --ycp-shadow: rgba(0, 0, 0, .6); --ycp-short: #ff6b86; --ycp-short-bg: rgba(255, 78, 106, .16);
      --ycp-new: #3ea6ff; --ycp-new-bg: rgba(62, 166, 255, .16); }
    #ycp-panel { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0 4px;
      font: 500 14px/20px Roboto, Arial, sans-serif; color: var(--ycp-text); }
    #ycp-panel.ycp-floating { position: fixed; right: 16px; bottom: 16px; z-index: 2100; margin: 0;
      padding: 10px 12px; border-radius: 12px; background: var(--ycp-bg); box-shadow: 0 4px 16px var(--ycp-shadow); }
    #ycp-panel .ycp-label { margin-right: 4px; }
    #ycp-panel .ycp-gap { width: 8px; }
    #ycp-panel button, #ycp-mini button { font: inherit; border: 0; border-radius: 8px; padding: 6px 12px;
      cursor: pointer; color: inherit; background: var(--ycp-chip); }
    #ycp-panel button:hover, #ycp-mini button:hover { background: var(--ycp-hover); }
    #ycp-panel button[aria-pressed="true"], #ycp-panel button.ycp-primary { background: var(--ycp-on-bg); color: var(--ycp-on-text); }
    #ycp-panel button:disabled, #ycp-mini button:disabled { opacity: .45; cursor: default; }
    #ycp-panel button[hidden] { display: none; }
    #ycp-panel .ycp-status { font-weight: 400; color: var(--ycp-text-2); }
    #ycp-mini { position: fixed; left: 16px; bottom: 16px; z-index: 2100; display: flex; flex-direction: column;
      gap: 8px; padding: 8px 10px; border-radius: 12px; font: 500 13px/18px Roboto, Arial, sans-serif;
      color: var(--ycp-text); background: var(--ycp-bg); box-shadow: 0 4px 16px var(--ycp-shadow); }
    #ycp-mini { transition: opacity .25s cubic-bezier(.4, 0, .2, 1); }
    #ycp-mini.ycp-hidden { opacity: 0; pointer-events: none; }
    #ycp-mini .ycp-info { margin-right: 4px; }
    #ycp-mini button { padding: 4px 10px; }
    #ycp-mini .ycp-note { font-weight: 400; color: var(--ycp-text-2); }
    #ycp-mini .ycp-controls { display: flex; align-items: center; gap: 6px; }
    #ycp-list { position: relative; display: flex; flex-direction: column; gap: 2px; width: min(440px, 90vw);
      max-height: min(60vh, 560px); overflow-y: auto; overscroll-behavior: contain; }
    #ycp-list[hidden] { display: none; }
    #ycp-mini .ycp-row { display: grid; grid-template-columns: 40px 96px 1fr auto; align-items: center; gap: 8px;
      padding: 4px 6px; text-align: left; font-weight: 400; background: transparent; }
    #ycp-mini .ycp-row:hover { background: var(--ycp-hover); }
    #ycp-mini .ycp-row.ycp-current { background: var(--ycp-chip); font-weight: 500; }
    #ycp-mini .ycp-row.ycp-done { opacity: .55; }
    #ycp-list .ycp-num { text-align: right; font-size: 12px; color: var(--ycp-text-2); }
    #ycp-list .ycp-current .ycp-num { color: var(--ycp-text); }
    #ycp-list .ycp-current .ycp-num::before { content: '▶ '; }
    #ycp-list img { width: 96px; height: 54px; object-fit: cover; border-radius: 6px; background: var(--ycp-hover); }
    #ycp-list .ycp-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    #ycp-list .ycp-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
    #ycp-list .ycp-dur { font-size: 12px; color: var(--ycp-text-2); }
    #ycp-list .ycp-kind { font-size: 11px; line-height: 16px; font-weight: 500; padding: 0 6px; border-radius: 4px;
      color: var(--ycp-text-2); background: var(--ycp-chip); }
    #ycp-list .ycp-kind-short { color: var(--ycp-short); background: var(--ycp-short-bg); }
    #ycp-list .ycp-kind-live { color: var(--ycp-live); background: var(--ycp-live-bg); }
    #ycp-list .ycp-kind-new { color: var(--ycp-new); background: var(--ycp-new-bg); }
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
        const items = await loadQueue(channelId, kinds, order, (n) => (status.textContent = `Loading… ${n}`));
        if (!panel.isConnected) return;
        if (!items.length) {
          status.textContent = 'Nothing to play';
          return;
        }
        const ids = items.map((it) => it.id);
        const index = resume ? resumeIndex(ids, savedProgress()) : 0;
        const queue = { channelId, channelName, kinds, order, ids, index, paused: false, syncedAt: Date.now() };
        // Titles make the list readable but are optional: drop them if storage is too full.
        const withTitles = { ...queue, ...metaFor(ids, items) };
        if (!writeQueue(withTitles)) writeQueue(queue);
        status.textContent = '';
        goToVideo(ids[index]);
      } catch (err) {
        log(err);
        status.textContent = err.userMessage || "Couldn't load the list. Try again.";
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

  // ── watch-page playback ──

  const ERROR_SKIP_MS = 3000;
  const MAX_ERROR_SKIPS = 3;
  const FINISHED_SHOW_MS = 5000;

  let lastEndedAt = 0;
  let errorSince = 0;
  let errorSkips = 0;
  let stalled = false;
  let finishedUntil = 0;
  let mini = null;

  function saveProgress(q) {
    try {
      localStorage.setItem(progressKey(q.channelId, q.kinds, q.order), q.ids[q.index]);
    } catch (err) {
      log('progress save failed', err);
    }
  }

  function isTracking(q) {
    return !!q && !q.paused && currentVideoId() === q.ids[q.index];
  }

  function moveTo(index) {
    const q = readQueue();
    if (!q || index < 0) return;
    if (index >= q.ids.length) {
      finishOrExtend();
      return;
    }
    q.index = index;
    q.paused = false;
    writeQueue(q);
    renderMini();
    goToVideo(q.ids[index]);
  }

  function finishQueue() {
    writeQueue(null);
    finishedUntil = Date.now() + FINISHED_SHOW_MS;
    setTimeout(renderMini, FINISHED_SHOW_MS + 100);
    renderMini();
  }

  // At the end, check for new uploads first: oldest first keeps playing them.
  async function finishOrExtend() {
    // There is no queued next video to send YouTube's autoplay back to: let it go (the queue
    // pauses) and pick up again below if new uploads arrived.
    lastEndedAt = 0;
    await syncNow('end');
    const q = readQueue();
    if (q && q.order === 'oldest' && q.index + 1 < q.ids.length) moveTo(q.index + 1);
    else if (q) finishQueue();
  }

  // ── sync with new uploads ──

  const AUTOSYNC_MS = 30 * 60 * 1000;
  const SYNC_NOTE_MS = 5000;
  let syncing = false;
  let syncNote = '';
  let syncNoteTimer = null;

  function showSyncNote(text) {
    syncNote = text;
    clearTimeout(syncNoteTimer);
    if (text) {
      syncNoteTimer = setTimeout(() => {
        syncNote = '';
        renderMini();
      }, SYNC_NOTE_MS);
    }
  }

  const sameQueue = (a, b) => a && b && a.channelId === b.channelId && a.order === b.order && a.kinds.join() === b.kinds.join();

  // Fetches what's new, then applies it to the queue as it is *now* (the user may have moved on
  // while the request ran). Returns how many items were added.
  async function syncNow(reason) {
    const q = readQueue();
    if (!q || syncing) return 0;
    syncing = true;
    renderMini();
    try {
      const result = await fetchSync(q);
      const current = readQueue();
      if (!sameQueue(q, current)) return 0;
      const { queue, added } = result.mode === 'full' ? rebaseQueue(current, result.items) : applyIncremental(current, result.items);
      queue.syncedAt = Date.now();
      if (!writeQueue(queue)) writeQueue({ ...queue, titles: undefined, durations: undefined, types: undefined });
      if (added) listKey = null;
      const where = queue.order === 'newest' ? ' at the top' : '';
      showSyncNote(added ? `+${added} new${where}` : reason === 'button' ? 'Up to date' : '');
      return added;
    } catch (err) {
      log('sync failed', err);
      if (reason === 'button') showSyncNote("Couldn't sync — try again");
      return 0;
    } finally {
      syncing = false;
      renderMini();
    }
  }

  function autoSync() {
    const q = readQueue();
    if (q && location.pathname === '/watch' && !document.hidden && Date.now() - (q.syncedAt || 0) > AUTOSYNC_MS) {
      syncNow('auto');
    }
  }

  function stopQueue() {
    writeQueue(null);
    lastEndedAt = 0;
    renderMini();
  }

  function syncWatch() {
    const q = readQueue();
    const decision = decideOnWatch(q, currentVideoId(), lastEndedAt, Date.now());
    lastEndedAt = nextEndedAt(decision, lastEndedAt);
    errorSince = 0;
    if (decision.action === 'track') {
      q.index = decision.index;
      q.paused = false;
      const playing = q.ids[q.index];
      if (q.newIds?.includes(playing)) {
        q.newIds = q.newIds.filter((id) => id !== playing);
        listRows[q.index]?.querySelector('.ycp-kind-new')?.remove();
      }
      writeQueue(q);
      saveProgress(q);
    } else if (decision.action === 'redirect') {
      moveTo(decision.index);
      return;
    } else if (decision.action === 'pause' && !q.paused) {
      q.paused = true;
      writeQueue(q);
    }
    renderMini();
  }

  function isMainVideoEvent(e) {
    const video = e.target;
    const player = video instanceof HTMLVideoElement && video.closest('#movie_player');
    if (!player || player.classList.contains('ad-showing')) return false;
    // An ad that slips past the class check has a different length than the video itself.
    const duration = typeof player.getDuration === 'function' ? player.getDuration() : NaN;
    return !(duration > 0 && Math.abs(duration - video.duration) > 2);
  }

  function onVideoEnded(e) {
    if (!isMainVideoEvent(e)) return;
    const q = readQueue();
    if (!isTracking(q)) return;
    lastEndedAt = Date.now();
    moveTo(q.index + 1);
  }

  function onVideoPlaying(e) {
    if (isMainVideoEvent(e)) errorSkips = 0;
  }

  function playabilityStatus() {
    const player = document.getElementById('movie_player');
    if (!player || typeof player.getPlayerResponse !== 'function') return undefined;
    return player.getPlayerResponse()?.playabilityStatus?.status;
  }

  function playerVideoId() {
    const player = document.getElementById('movie_player');
    return typeof player?.getVideoData === 'function' ? player.getVideoData()?.video_id : undefined;
  }

  function setStalled(value) {
    if (stalled === value) return;
    stalled = value;
    renderMini();
  }

  function checkPlayerError() {
    const q = readQueue();
    if (!isTracking(q) || !shouldCountError(playabilityStatus(), playerVideoId(), q.ids[q.index])) {
      errorSince = 0;
      setStalled(false);
      return;
    }
    if (errorSkips >= MAX_ERROR_SKIPS) return setStalled(true);
    if (!errorSince) errorSince = Date.now();
    else if (Date.now() - errorSince >= ERROR_SKIP_MS) {
      errorSince = 0;
      errorSkips++;
      moveTo(q.index + 1);
    }
  }

  // A move the user asks for re-arms the error skip.
  function userMove(index) {
    errorSkips = 0;
    moveTo(index);
  }

  // ── queue list ──

  const LIST_OPEN_KEY = 'ycp:list-open';
  let listEl = null;
  let listKey = null;
  let listRows = [];
  let listIndex = -1;

  const isListOpen = () => sessionStorage.getItem(LIST_OPEN_KEY) === '1';

  function setListOpen(open) {
    try {
      if (open) sessionStorage.setItem(LIST_OPEN_KEY, '1');
      else sessionStorage.removeItem(LIST_OPEN_KEY);
    } catch (err) {
      log(err);
    }
    renderMini();
  }

  const KIND_LABEL_ONE = { video: 'Video', short: 'Short', live: 'Live' };

  function buildListRows(q) {
    const fragment = document.createDocumentFragment();
    listRows = q.ids.map((id, i) => {
      const title = q.titles?.[i] || `Video #${i + 1}`;
      const kind = q.types?.[i];
      const row = el('button', { type: 'button', className: 'ycp-row', title, onclick: () => userMove(i) }, [
        el('span', { className: 'ycp-num', text: String(i + 1) }),
        // loading must be set before src, or the image starts loading at once.
        el('img', { loading: 'lazy', alt: '', width: '96', height: '54', src: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }),
        el('span', { className: 'ycp-title', text: title }),
        el('span', { className: 'ycp-meta' }, [
          ...(q.newIds?.includes(id) ? [el('span', { className: 'ycp-kind ycp-kind-new', text: 'New' })] : []),
          ...(kind ? [el('span', { className: `ycp-kind ycp-kind-${kind}`, text: KIND_LABEL_ONE[kind] })] : []),
          el('span', { className: 'ycp-dur', text: q.durations?.[i] || '' }),
        ]),
      ]);
      fragment.append(row);
      return row;
    });
    listEl.replaceChildren(fragment);
  }

  // A queue saved without titles or types (an older version, or storage too full) gets them
  // re-read once, so the list fills itself in instead of showing "Video #N".
  let backfillFor = null;

  function backfillMeta(q, key) {
    if (backfillFor === key) return;
    backfillFor = key;
    loadQueue(q.channelId, q.kinds, q.order)
      .then((items) => {
        const current = readQueue();
        if (!current || current.channelId !== q.channelId || current.ids.length !== q.ids.length) return;
        if (!writeQueue({ ...current, ...metaFor(current.ids, items) })) return;
        listKey = null;
        renderMini();
      })
      .catch(log);
  }

  function renderList(q) {
    if (!q || !isListOpen()) {
      if (listEl) listEl.hidden = true;
      return;
    }
    const key = [q.channelId, q.order, q.kinds.join('+'), q.ids.length, q.ids[0]].join('|');
    if (!q.titles || !q.types) backfillMeta(q, key);
    if (!listEl) listEl = el('div', { id: 'ycp-list', role: 'list', 'aria-label': 'Queue' });
    const opening = listEl.hidden || !listEl.isConnected;
    if (key !== listKey) {
      buildListRows(q);
      listKey = key;
      listIndex = -1;
    }
    if (listEl.parentNode !== mini) mini.prepend(listEl);
    listEl.hidden = false;
    if (q.index !== listIndex) {
      listRows.forEach((row, i) => {
        row.className = 'ycp-row' + (i < q.index ? ' ycp-done' : i === q.index ? ' ycp-current' : '');
        if (i === q.index) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      });
    }
    if (opening || q.index !== listIndex) {
      // Scroll only the list (never scrollIntoView, which can move the page).
      const row = listRows[q.index];
      if (row) listEl.scrollTop = row.offsetTop - listEl.clientHeight / 2 + row.offsetHeight / 2;
    }
    listIndex = q.index;
  }

  function onListKey(e) {
    if (e.key !== 'Escape' || !isListOpen() || !listEl || listEl.hidden) return;
    if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    e.stopPropagation();
    setListOpen(false);
  }

  function renderMini() {
    const q = readQueue();
    const finished = !q && Date.now() < finishedUntil;
    if (location.pathname !== '/watch' || (!q && !finished)) {
      mini?.remove();
      mini = null;
      miniHovered = false;
      return;
    }
    if (!mini) {
      mini = el('div', { id: 'ycp-mini', role: 'region', 'aria-label': 'Channel queue' }, [
        el('div', { className: 'ycp-controls' }),
      ]);
      mini.addEventListener('mouseenter', () => setMiniHovered(true));
      mini.addEventListener('mouseleave', () => setMiniHovered(false));
      document.body.append(mini);
    }
    const controls = mini.querySelector('.ycp-controls');
    const button = (text, title, onclick, disabled = false) => {
      const b = el('button', { type: 'button', text, title, 'aria-label': title, onclick });
      b.disabled = disabled;
      return b;
    };
    const stop = button('■', 'Stop queue', stopQueue);
    const open = isListOpen();
    const listButton = button('☰', open ? 'Hide list' : 'Show list', () => setListOpen(!open));
    listButton.setAttribute('aria-expanded', String(open));
    const syncButton = button(syncing ? '⟳…' : '⟳', 'Sync with new uploads', () => syncNow('button'), syncing);
    if (finished) {
      controls.replaceChildren(el('span', { className: 'ycp-info', text: 'Queue finished' }));
    } else if (q.paused) {
      controls.replaceChildren(
        el('span', { className: 'ycp-info', text: 'Queue paused' }),
        button(`Back to #${q.index + 1}`, `Back to #${q.index + 1}`, () => userMove(q.index)),
        syncButton,
        listButton,
        stop,
      );
    } else {
      controls.replaceChildren(
        el('span', {
          className: 'ycp-info',
          text: `${q.channelName} · ${ORDER_LABEL[q.order]} · ${q.index + 1} / ${q.ids.length}`,
        }),
        button('◀', 'Previous', () => userMove(q.index - 1), q.index === 0),
        button('▶', 'Next', () => userMove(q.index + 1)),
        syncButton,
        listButton,
        stop,
      );
      if (stalled) {
        controls.append(el('span', { className: 'ycp-note', text: `Stopped after ${MAX_ERROR_SKIPS} unplayable videos — ▶ to go on` }));
      }
    }
    if (syncNote && !finished) controls.append(el('span', { className: 'ycp-note', text: syncNote }));
    renderList(q);
    updateMiniVisibility();
  }

  // ── fullscreen ──

  let miniHovered = false;
  let observedPlayer = null;
  const playerObserver = new MutationObserver(() => updateMiniVisibility());

  const isFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

  function setMiniHovered(value) {
    miniHovered = value;
    updateMiniVisibility();
  }

  function updateMiniVisibility() {
    if (!mini) return;
    const player = document.getElementById('movie_player');
    if (player && player !== observedPlayer) {
      playerObserver.disconnect();
      playerObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
      observedPlayer = player;
    }
    const fullscreen = isFullscreen();
    const controls = player?.querySelector('.ytp-chrome-bottom');
    const placement = fullscreen && controls ? fullscreenPlacement(controls.getBoundingClientRect(), window.innerHeight) : null;
    if (placement) {
      mini.style.left = `${placement.left}px`;
      mini.style.bottom = `${placement.bottom}px`;
    } else {
      mini.style.left = '';
      mini.style.bottom = '';
    }
    const hide = miniHidden({ fullscreen, controlsHidden: !!player?.classList.contains('ytp-autohide'), hovered: miniHovered });
    if (hide === mini.classList.contains('ycp-hidden')) return;
    mini.classList.toggle('ycp-hidden', hide);
    // The list goes with the controls, so the next mouse move brings back only the bar.
    if (hide && isListOpen()) setListOpen(false);
  }

  document.addEventListener('fullscreenchange', updateMiniVisibility);
  document.addEventListener('webkitfullscreenchange', updateMiniVisibility);
  window.addEventListener('resize', updateMiniVisibility);

  onPage(syncWatch);
  document.addEventListener('ended', onVideoEnded, true);
  document.addEventListener('playing', onVideoPlaying, true);
  document.addEventListener('keydown', onListKey, true);
  setInterval(checkPlayerError, 1000);
  setInterval(autoSync, 60 * 1000);
  document.addEventListener('visibilitychange', autoSync);

  // ── start ──

  function boot() {
    injectStyles();
    document.addEventListener('yt-navigate-finish', runPageHandlers);
    runPageHandlers();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
