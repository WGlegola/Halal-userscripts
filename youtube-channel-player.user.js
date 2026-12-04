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
})();
