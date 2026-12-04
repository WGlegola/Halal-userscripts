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

  if (typeof window === 'undefined') {
    module.exports = {
      parseChannelPath,
      playlistIdFor,
      planFetch,
      buildQueue,
      progressKey,
      resumeIndex,
      decideOnWatch,
    };
    return;
  }

  // ───────────────────────── browser ─────────────────────────

  if (window.top !== window) return;
})();
