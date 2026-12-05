// ==UserScript==
// @name         YouTube Subscriptions Filter
// @namespace    halal-userscripts
// @version      0.1.0
// @description  Tidy YouTube's Subscriptions feed: hide Shorts and suggestions, saved filters, more videos per row.
// @match        https://www.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/youtube-subscriptions-filter.meta.js
// @downloadURL  https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/youtube-subscriptions-filter.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ───────────────────────── core (pure) ─────────────────────────

  // ── text ──

  // Letters that Unicode doesn't decompose into a base letter plus an accent.
  const LETTER_FOLD = { ł: 'l', đ: 'd', ø: 'o', ı: 'i', ß: 'ss' };

  // Compare text ignoring capitals and accents, so "wyjasnil" finds "WYJAŚNIŁ".
  function normalize(text) {
    return String(text ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[łđøıß]/g, (c) => LETTER_FOLD[c])
      .replace(/\s+/g, ' ')
      .trim();
  }

  const WORD_CHAR = /[\p{L}\p{N}]/u;

  // Both arguments normalized. True when needle starts a word in haystack: "ai" finds "AI news" and
  // "the AIs", but not "said"; "wyjasni" still finds "wyjasnil" (Polish word endings).
  function hasWordStart(haystack, needle) {
    if (!needle) return false;
    for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) {
      if (i === 0 || !WORD_CHAR.test(haystack[i - 1])) return true;
    }
    return false;
  }

  // "AI, bad rep ,,ai" → ['AI', 'bad rep']: the first spelling of each term wins.
  function termsFrom(text) {
    const seen = new Set();
    const terms = [];
    for (const raw of String(text ?? '').split(',')) {
      const term = raw.trim();
      const key = normalize(term);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      terms.push(term);
    }
    return terms;
  }

  // "31:23" → 1883, "1:03:21" → 3801; anything else (LIVE, empty) → null.
  function parseDuration(text) {
    const m = String(text ?? '').trim().match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    return m[3] === undefined ? Number(m[1]) * 60 + Number(m[2]) : Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }

  // "/@Kana%C5%82Testowy/videos" → "@kanałtestowy". Card links are percent-encoded while YouTube's
  // channel list isn't, so both go through here before they're compared.
  function handleFromHref(href) {
    const m = String(href ?? '').match(/(?:^|\/)(@[^/?#]+)/);
    if (!m) return null;
    let handle = m[1];
    try {
      handle = decodeURIComponent(handle);
    } catch {
      // A malformed escape: keep it as written.
    }
    return handle.toLowerCase();
  }

  // ── matching ──
  // A card, as read from the feed: { id, title, handle, byline, seconds, live, upcoming, members,
  // watched }; any field may be null when it couldn't be read. A channel: { id, handle, name }.

  const WATCHED_PCT = 90;

  const cardType = (card) => (card.live ? 'live' : card.upcoming ? 'upcoming' : card.members ? 'members' : 'videos');

  // Upcoming streams and premieres have no class of their own; their thumbnail label ("Upcoming",
  // "PREMIERE", in any language) has no digits, unlike a length. Anything unrecognized stays a
  // plain video, so an unticked "Upcoming" can't hide the whole feed after a markup change.
  const isUpcoming = (thumbBadges, live) => !live && thumbBadges.some((t) => t && !/\p{Nd}/u.test(t));

  const namedIn = (byline, name) => !!name && hasWordStart(normalize(byline), normalize(name));

  // A card with a channel link is matched by handle. A collaboration ("A and B") has no link, so
  // its byline is searched for the channel names instead. A card with neither stays (fail open).
  function channelMatches(card, channels) {
    if (!channels.length) return true;
    if (card.handle) return channels.some((c) => (c.handle ? c.handle === card.handle : card.byline != null && namedIn(card.byline, c.name)));
    if (card.byline != null) return channels.some((c) => namedIn(card.byline, c.name));
    return true;
  }

  // Every part the filter sets must hold; an empty part allows anything. Data the card lacks never
  // rules it out (unreadable title, no length for a live stream).
  function cardMatches(card, filter) {
    if (filter.channels.length && !channelMatches(card, filter.channels)) return false;
    if (card.title != null) {
      const title = normalize(card.title);
      const has = (term) => hasWordStart(title, normalize(term));
      if (filter.keywords.length && !filter.keywords.some(has)) return false;
      if (filter.exclude.some(has)) return false;
    }
    if (card.seconds != null) {
      if (filter.minMinutes != null && card.seconds < filter.minMinutes * 60) return false;
      if (filter.maxMinutes != null && card.seconds > filter.maxMinutes * 60) return false;
    }
    return filter.types?.[cardType(card)] !== false;
  }

  function isMuted(card, muted) {
    if (!muted.length) return false;
    if (card.handle) return muted.some((m) => m.handle === card.handle);
    if (card.byline != null) return muted.some((m) => namedIn(card.byline, m.name));
    return false;
  }

  function cardHidden(card, { filter, muted, hideWatched }) {
    if (isMuted(card, muted)) return true;
    if (hideWatched && card.watched != null && card.watched >= WATCHED_PCT) return true;
    return !!filter && !cardMatches(card, filter);
  }

  // ── storage and editor ──
  // Everything read from storage goes through clean*: bad entries are dropped, bad fields fall
  // back to defaults, so a hand-edited or older value can't break the page.

  const DEFAULT_SETTINGS = Object.freeze({ showShorts: false, showRelevant: false, showWatched: false, perRow: null });
  const ALL_TYPES = Object.freeze({ videos: true, live: true, upcoming: true, members: true });
  const TYPE_NAMES = { videos: 'plain videos', live: 'live', upcoming: 'upcoming', members: 'members-only' };
  const PER_ROW_MIN = 2;
  const PER_ROW_MAX = 8;
  const MAX = { name: 60, text: 100, terms: 50, channels: 500, filters: 100 };
  const CHANNEL_ID = /^UC[\w-]{22}$/;
  const FILTER_ID = /^[\w-]{1,40}$/;

  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const cleanText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const cleanMinutes = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const clampPerRow = (n) => Math.min(PER_ROW_MAX, Math.max(PER_ROW_MIN, n));
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function cleanSettings(raw) {
    const s = isObject(raw) ? raw : {};
    const flag = (key) => (typeof s[key] === 'boolean' ? s[key] : DEFAULT_SETTINGS[key]);
    const perRow = Number.isInteger(s.perRow) && s.perRow === clampPerRow(s.perRow) ? s.perRow : null;
    return { showShorts: flag('showShorts'), showRelevant: flag('showRelevant'), showWatched: flag('showWatched'), perRow };
  }

  function cleanChannel(raw) {
    if (!isObject(raw)) return null;
    const rawHandle = cleanText(raw.handle, MAX.text);
    const handle = /^@\S+$/.test(rawHandle) ? rawHandle.toLowerCase() : null;
    const name = cleanText(raw.name, MAX.text);
    if (!handle && !name) return null;
    return { id: typeof raw.id === 'string' && CHANNEL_ID.test(raw.id) ? raw.id : null, handle, name };
  }

  function cleanChannels(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const c of raw.map(cleanChannel)) {
      const key = c && (c.handle || `name:${normalize(c.name)}`);
      if (!c || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out.slice(0, MAX.channels);
  }

  function cleanTerms(raw) {
    if (!Array.isArray(raw)) return [];
    const terms = raw.filter((t) => typeof t === 'string').map((t) => t.replace(/,/g, ' ').slice(0, MAX.text));
    return termsFrom(terms.join(',')).slice(0, MAX.terms);
  }

  function cleanTypes(raw) {
    const t = isObject(raw) ? raw : {};
    const types = Object.fromEntries(Object.keys(ALL_TYPES).map((k) => [k, typeof t[k] === 'boolean' ? t[k] : true]));
    return Object.values(types).some(Boolean) ? types : { ...ALL_TYPES };
  }

  function cleanFilter(raw) {
    if (!isObject(raw) || typeof raw.id !== 'string' || !FILTER_ID.test(raw.id)) return null;
    return {
      id: raw.id,
      name: cleanText(raw.name, MAX.name) || 'Untitled filter',
      channels: cleanChannels(raw.channels),
      keywords: cleanTerms(raw.keywords),
      exclude: cleanTerms(raw.exclude),
      minMinutes: cleanMinutes(raw.minMinutes),
      maxMinutes: cleanMinutes(raw.maxMinutes),
      types: cleanTypes(raw.types),
      createdAt: cleanMinutes(raw.createdAt) ?? 0,
      updatedAt: cleanMinutes(raw.updatedAt) ?? 0,
    };
  }

  function cleanFilters(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const f of raw.map(cleanFilter)) {
      if (!f || seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
    }
    return out.slice(0, MAX.filters);
  }

  const cleanMuted = cleanChannels;
  const cleanActive = (raw, filters) => (typeof raw === 'string' && filters.some((f) => f.id === raw) ? raw : null);
  const newFilterId = (now, random) => `f${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36)}`;

  // The editor works on text fields; a draft keeps createdAt so an edit doesn't reset it.
  function draftFrom(filter) {
    if (!filter) return { name: '', channels: [], keywordsText: '', excludeText: '', minText: '', maxText: '', types: { ...ALL_TYPES }, createdAt: null };
    return {
      name: filter.name,
      channels: filter.channels.map((c) => ({ ...c })),
      keywordsText: filter.keywords.join(', '),
      excludeText: filter.exclude.join(', '),
      minText: filter.minMinutes == null ? '' : String(filter.minMinutes),
      maxText: filter.maxMinutes == null ? '' : String(filter.maxMinutes),
      types: { ...filter.types },
      createdAt: filter.createdAt,
    };
  }

  function filterFromDraft(draft, now, id) {
    const name = cleanText(draft.name, MAX.name);
    if (!name) return { error: 'Give the filter a name.' };
    const minutes = (text) => (String(text ?? '').trim() === '' ? null : Number(String(text).trim()));
    const min = minutes(draft.minText);
    const max = minutes(draft.maxText);
    if ([min, max].some((m) => m !== null && !(Number.isFinite(m) && m >= 0))) return { error: 'Length must be a number of minutes.' };
    if (min !== null && max !== null && min > max) return { error: 'The minimum length is longer than the maximum.' };
    if (!Object.keys(ALL_TYPES).some((k) => draft.types?.[k])) return { error: 'Tick at least one type.' };
    return {
      filter: {
        id,
        name,
        channels: cleanChannels(draft.channels),
        keywords: cleanTerms(termsFrom(draft.keywordsText)),
        exclude: cleanTerms(termsFrom(draft.excludeText)),
        minMinutes: min,
        maxMinutes: max,
        types: cleanTypes(draft.types),
        createdAt: draft.createdAt ?? now,
        updatedAt: now,
      },
    };
  }

  // "2 channels · 1 keyword · 2 excluded · 5–20 min · no live", or "Everything".
  function filterSummary(f) {
    const parts = [];
    if (f.channels.length) parts.push(plural(f.channels.length, 'channel'));
    if (f.keywords.length) parts.push(plural(f.keywords.length, 'keyword'));
    if (f.exclude.length) parts.push(`${f.exclude.length} excluded`);
    if (f.minMinutes != null && f.maxMinutes != null) parts.push(`${f.minMinutes}–${f.maxMinutes} min`);
    else if (f.maxMinutes != null) parts.push(`≤ ${f.maxMinutes} min`);
    else if (f.minMinutes != null) parts.push(`≥ ${f.minMinutes} min`);
    for (const k of Object.keys(ALL_TYPES)) if (f.types[k] === false) parts.push(`no ${TYPE_NAMES[k]}`);
    return parts.join(' · ') || 'Everything';
  }

  // The bar's status while a filter is on. YouTube keeps loading older videos while its loader is
  // in view: "Looking further back…" turns on when the loader is within two screens and only turns
  // off past a 100 px buffer, so a small layout shift can't flip it back and forth.
  const LOOKING = 'Looking further back…';
  const NO_MORE = 'No more videos match';

  function statusFor({ filtering, loaderTop, viewport, anyVisible, previous }) {
    if (!filtering) return '';
    if (loaderTop == null) return anyVisible ? '' : NO_MORE;
    const limit = viewport * 2 + (previous === LOOKING ? 100 : 0);
    return loaderTop < limit ? LOOKING : '';
  }

  // − / + on "Videos per row": the first press starts from what YouTube shows now.
  const stepPerRow = (perRow, delta, youtubeCount) => clampPerRow((perRow ?? (youtubeCount || 3)) + delta);

  // ── subscriptions list ──
  // The channel picker lists your subscriptions from YouTube's own signed-in data (the same as
  // its "All subscriptions" page). The request itself lives in the browser part (loadChannels).

  const MAX_CHANNEL_PAGES = 50;

  function collectChannels(json) {
    const channels = [];
    let continuation = null;
    const stack = [json];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      const c = node.channelRenderer;
      if (c && typeof c.channelId === 'string') {
        channels.push({ id: c.channelId, handle: handleFromHref(c.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl), name: c.title?.simpleText ?? '' });
        continue;
      }
      const token = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
      if (typeof token === 'string' && !continuation) continuation = token;
      // Reversed, so the stack visits children in document order.
      const children = Array.isArray(node) ? node : Object.values(node);
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
    return { channels, continuation };
  }

  // post(body) sends one signed-in browse request and resolves with its JSON; errors reach the caller.
  async function loadSubscriptions(post) {
    const byId = new Map();
    const usedTokens = new Set();
    let body = { browseId: 'FEchannels' };
    for (let page = 0; page < MAX_CHANNEL_PAGES && body; page++) {
      const { channels, continuation } = collectChannels(await post(body));
      for (const c of channels) if (!byId.has(c.id)) byId.set(c.id, c);
      body = continuation && !usedTokens.has(continuation) ? { continuation } : null;
      if (continuation) usedTokens.add(continuation);
    }
    return [...byId.values()].sort((a, b) => normalize(a.name).localeCompare(normalize(b.name)));
  }

  // YouTube's signed-in requests carry "SAPISIDHASH <ts>_<sha1 of 'ts SAPISID origin'>".
  async function sapisidHash(sapisid, ts, origin, sha1Hex) {
    return `SAPISIDHASH ${ts}_${await sha1Hex(`${ts} ${sapisid} ${origin}`)}`;
  }

  if (typeof window === 'undefined') {
    module.exports = {
      collectChannels,
      loadSubscriptions,
      sapisidHash,
      DEFAULT_SETTINGS,
      ALL_TYPES,
      PER_ROW_MIN,
      PER_ROW_MAX,
      cleanSettings,
      cleanChannel,
      cleanFilters,
      cleanMuted,
      cleanActive,
      newFilterId,
      draftFrom,
      filterFromDraft,
      filterSummary,
      statusFor,
      stepPerRow,
      normalize,
      hasWordStart,
      termsFrom,
      parseDuration,
      handleFromHref,
      WATCHED_PCT,
      cardType,
      isUpcoming,
      channelMatches,
      cardMatches,
      isMuted,
      cardHidden,
    };
    return;
  }

  // ───────────────────────── browser ─────────────────────────

  if (window.top !== window) return;

  const KEYS = { settings: 'ysf:settings', filters: 'ysf:filters', muted: 'ysf:muted', active: 'ysf:active' };
  const SUBS = 'ytd-browse[page-subtype="subscriptions"]';
  const GRID_WAIT_MS = 10000;
  const log = (...args) => console.warn('[ysf]', ...args);

  // ── storage ──

  function readJSON(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  }

  function writeJSON(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      log('storage write failed', err);
      return false;
    }
  }

  const state = { settings: { ...DEFAULT_SETTINGS }, filters: [], muted: [], active: null };

  function loadState() {
    state.settings = cleanSettings(readJSON(KEYS.settings));
    state.filters = cleanFilters(readJSON(KEYS.filters));
    state.muted = cleanMuted(readJSON(KEYS.muted));
    state.active = cleanActive(readJSON(KEYS.active), state.filters);
  }

  // part: 'settings' | 'filters' | 'muted' | 'active'. Saves it and shows the result at once.
  function saveState(part) {
    if (part === 'filters') {
      state.active = cleanActive(state.active, state.filters);
      writeJSON(KEYS.active, state.active);
    }
    writeJSON(KEYS[part], state[part]);
    applyAll();
    for (const fn of changeHandlers) fn();
  }

  // Other parts (the bar, the window) redraw themselves through these after any change.
  const changeHandlers = [];
  const onChange = (fn) => changeHandlers.push(fn);

  const activeFilter = () => state.filters.find((f) => f.id === state.active) || null;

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

  // Everything that touches YouTube's own elements is scoped to the Subscriptions page. The shelves
  // are told apart by YouTube's is-shorts attribute, not by their (translated) titles.
  const SHORTS_SHELF = `${SUBS} ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])`;
  const RELEVANT_SHELF = `${SUBS} ytd-rich-section-renderer:has(ytd-rich-shelf-renderer:not([is-shorts]))`;
  // YouTube no longer exposes usable --yt-spec-* colors, so the script carries its own palette and
  // follows YouTube's theme through the `dark` attribute it sets on <html> (as the Channel Player does).
  const OWN = '#ysf-bar, #ysf-window, #ysf-toast, #ysf-mute';
  const STYLE = `
    html.ysf-hide-shorts ${SHORTS_SHELF}, html.ysf-filtering ${SHORTS_SHELF},
    html.ysf-hide-relevant ${RELEVANT_SHELF}, html.ysf-filtering ${RELEVANT_SHELF},
    ${SUBS} ytd-rich-item-renderer.ysf-hidden { display: none !important; }
    ${SUBS} #title-container.ysf-has-bar > h2, ${SUBS} #title-container.ysf-has-bar > #spacer { display: none !important; }
    ${OWN} { --ysf-text: #0f0f0f; --ysf-text-2: #606060; --ysf-bg: #fff; --ysf-chip: rgba(0, 0, 0, .05);
      --ysf-hover: rgba(0, 0, 0, .1); --ysf-on-bg: #0f0f0f; --ysf-on-text: #fff; --ysf-shadow: rgba(0, 0, 0, .25);
      --ysf-accent: #065fd4; --ysf-error: #cc0000; }
    ${OWN.split(', ').map((s) => `html[dark] ${s}`).join(', ')} { --ysf-text: #f1f1f1; --ysf-text-2: #aaa; --ysf-bg: #212121;
      --ysf-chip: rgba(255, 255, 255, .1); --ysf-hover: rgba(255, 255, 255, .2); --ysf-on-bg: #f1f1f1; --ysf-on-text: #0f0f0f;
      --ysf-shadow: rgba(0, 0, 0, .6); --ysf-accent: #3ea6ff; --ysf-error: #ff6b6b; }
    #ysf-bar { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
      font: 500 14px/20px Roboto, Arial, sans-serif; color: var(--ysf-text); }
    #ysf-bar button { border: 0; border-radius: 8px; padding: 6px 12px; font: inherit; cursor: pointer;
      color: var(--ysf-text); background: var(--ysf-chip); }
    #ysf-bar button:hover { background: var(--ysf-hover); }
    #ysf-bar button[aria-pressed="true"] { background: var(--ysf-on-bg); color: var(--ysf-on-text); }
    /* Fixed width: the status text can't change the bar's wrapping, so it can't move the feed. */
    #ysf-bar .ysf-status { flex: none; width: 12em; white-space: nowrap; overflow: hidden; font-weight: 400; color: var(--ysf-text-2); }
    #ysf-bar .ysf-gear { margin-left: auto; margin-right: 8px; font-size: 16px; padding: 6px 10px; }
    #ysf-window { position: fixed; inset: 0; z-index: 2300; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, .5); font: 400 14px/20px Roboto, Arial, sans-serif; color: var(--ysf-text); }
    #ysf-window .ysf-dialog { width: min(640px, 92vw); max-height: 82vh; display: flex; flex-direction: column;
      border-radius: 12px; background: var(--ysf-bg); box-shadow: 0 8px 32px var(--ysf-shadow); }
    #ysf-window header { display: flex; align-items: center; gap: 8px; padding: 16px 16px 8px 20px; }
    #ysf-window h2 { flex: 1; margin: 0; font-size: 20px; line-height: 28px; font-weight: 500; }
    #ysf-window .ysf-body { overflow-y: auto; overscroll-behavior: contain; padding: 0 20px 16px; }
    #ysf-window section { padding: 12px 0; border-top: 1px solid var(--ysf-chip); }
    #ysf-window section:first-child { border-top: 0; }
    #ysf-window h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 8px; font-size: 16px; line-height: 24px; font-weight: 500; }
    #ysf-window h3 button { margin-left: auto; }
    #ysf-window button { border: 0; border-radius: 18px; padding: 6px 14px; font: 500 14px/20px Roboto, Arial, sans-serif;
      cursor: pointer; color: var(--ysf-text); background: var(--ysf-chip); }
    #ysf-window button:hover { background: var(--ysf-hover); }
    #ysf-window button:disabled { opacity: .4; cursor: default; }
    #ysf-window button.ysf-primary { background: var(--ysf-on-bg); color: var(--ysf-on-text); }
    #ysf-window button.ysf-close { width: 36px; height: 36px; padding: 0; border-radius: 50%; background: transparent; }
    #ysf-window button.ysf-close:hover { background: var(--ysf-hover); }
    #ysf-window .ysf-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
    #ysf-window .ysf-row-main { flex: 1; min-width: 0; }
    #ysf-window .ysf-row-name { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #ysf-window .ysf-sub, #ysf-window .ysf-empty, #ysf-window .ysf-hint { color: var(--ysf-text-2); font-size: 13px; }
    #ysf-window .ysf-empty { margin: 0; }
    #ysf-window .ysf-question { flex: 1; font-weight: 500; }
    #ysf-window label.ysf-check { display: flex; align-items: center; gap: 8px; padding: 3px 0; cursor: pointer; }
    #ysf-window input[type="checkbox"] { width: 16px; height: 16px; margin: 0; accent-color: var(--ysf-accent); }
    #ysf-window .ysf-perrow { display: flex; align-items: center; gap: 8px; }
    #ysf-window .ysf-perrow output { min-width: 72px; text-align: center; font-weight: 500; }
    #ysf-window .ysf-editor { display: flex; flex-direction: column; gap: 14px; }
    #ysf-window .ysf-field { display: flex; flex-direction: column; gap: 6px; }
    #ysf-window .ysf-field > span:first-child { font-weight: 500; }
    #ysf-window input[type="text"], #ysf-window input[type="search"] { font: inherit; padding: 8px 12px; border-radius: 8px;
      border: 1px solid var(--ysf-hover); background: var(--ysf-bg); color: var(--ysf-text); }
    #ysf-window .ysf-picker { max-height: 240px; overflow-y: auto; overscroll-behavior: contain; padding: 4px 8px;
      border: 1px solid var(--ysf-chip); border-radius: 8px; }
    #ysf-window .ysf-picker label { display: flex; align-items: center; gap: 8px; padding: 4px 0; cursor: pointer; }
    #ysf-window .ysf-picker .ysf-sub { margin-left: auto; }
    #ysf-window .ysf-picker .ysf-empty { padding: 8px 0; }
    #ysf-window .ysf-length { display: flex; align-items: center; gap: 8px; }
    #ysf-window .ysf-length input { width: 72px; }
    #ysf-window .ysf-types { display: flex; flex-wrap: wrap; gap: 4px 20px; }
    #ysf-window .ysf-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
    #ysf-window .ysf-actions .ysf-error { margin-right: auto; color: var(--ysf-error); font-weight: 500; }
    #ysf-mute { position: fixed; z-index: 2200; display: none; border: 0; border-radius: 14px; padding: 4px 10px;
      font: 500 12px/16px Roboto, Arial, sans-serif; cursor: pointer; color: #fff; background: rgba(0, 0, 0, .78); }
    #ysf-mute.ysf-shown { display: block; }
    #ysf-mute:hover { background: rgba(0, 0, 0, .92); }
    #ysf-toast { position: fixed; left: 24px; bottom: 24px; z-index: 2400; display: flex; align-items: center; gap: 16px;
      padding: 12px 16px; border-radius: 8px; font: 400 14px/20px Roboto, Arial, sans-serif;
      color: var(--ysf-on-text); background: var(--ysf-on-bg); box-shadow: 0 4px 16px var(--ysf-shadow); }
    #ysf-toast button { border: 0; padding: 0; background: transparent; cursor: pointer; font: 500 14px/20px Roboto, Arial, sans-serif; color: #3ea6ff; }
    html[dark] #ysf-toast button { color: #065fd4; }
  `;

  // Runs at document-start, before <head> exists: the root element takes the styles.
  function injectStyles() {
    if (document.getElementById('ysf-style')) return;
    document.documentElement.append(el('style', { id: 'ysf-style', text: STYLE }), el('style', { id: 'ysf-grid-style' }));
  }

  // ── reading the feed ──

  const DURATION_TEXT = /^\d+(?::\d{2}){1,2}$/;

  const gridEl = () => document.querySelector(`${SUBS} ytd-rich-grid-renderer`);
  const youtubeCount = () => Number(gridEl()?.getAttribute('elements-per-row')) || 3;
  const onSubscriptionsPage = () => location.pathname === '/feed/subscriptions';

  // Shorts lockups and anything unexpected → null, and the card stays visible.
  function readCard(item) {
    if (!item.querySelector('yt-lockup-view-model')) return null;
    const idClass = [...(item.querySelector('[class*="content-id-"]')?.classList || [])].find((c) => c.startsWith('content-id-'));
    const id = idClass ? idClass.slice('content-id-'.length) : item.querySelector('a[href*="/watch?v="]')?.getAttribute('href').match(/v=([\w-]{11})/)?.[1] || null;
    const title = item.querySelector('h3')?.textContent.trim() || null;
    if (!id && !title) return null;
    const meta = item.querySelector('yt-content-metadata-view-model');
    // The first part of the first metadata row is the channel: a link to /@handle, or for a
    // collaboration plain text ("A and B").
    const firstPart = meta?.querySelector('.ytContentMetadataViewModelMetadataRow > .ytAttributedStringHost');
    const thumbBadges = [...item.querySelectorAll('yt-thumbnail-view-model badge-shape')].map((b) => b.textContent.trim()).filter(Boolean);
    const duration = thumbBadges.find((t) => DURATION_TEXT.test(t));
    const live = !!item.querySelector('.ytBadgeShapeThumbnailLive');
    const upcoming = isUpcoming(thumbBadges, live);
    const segment = item.querySelector('[class*="WatchedProgressBarSegment"]');
    const watched = segment ? parseFloat(segment.style.width) : null;
    return {
      id,
      title,
      handle: handleFromHref(meta?.querySelector('a[href^="/@"]')?.getAttribute('href')),
      byline: firstPart?.textContent.trim() || null,
      seconds: duration ? parseDuration(duration) : null,
      live,
      upcoming,
      members: !!item.querySelector('.ytBadgeShapeCommerce'),
      watched: Number.isFinite(watched) ? watched : null,
    };
  }

  // ── applying ──

  function applyCard(item) {
    const card = readCard(item);
    const inShelf = !!item.closest('ytd-rich-shelf-renderer');
    const hidden = !!card && cardHidden(card, { filter: inShelf ? null : activeFilter(), muted: state.muted, hideWatched: !state.settings.showWatched });
    item.classList.toggle('ysf-hidden', hidden);
  }

  function applyRoot() {
    const root = document.documentElement.classList;
    root.toggle('ysf-hide-shorts', !state.settings.showShorts);
    root.toggle('ysf-hide-relevant', !state.settings.showRelevant);
    root.toggle('ysf-filtering', !!activeFilter());
    const n = state.settings.perRow;
    const gridStyle = document.getElementById('ysf-grid-style');
    if (gridStyle) {
      gridStyle.textContent = n
        ? `${SUBS} ytd-rich-grid-renderer { --ytd-rich-grid-items-per-row: ${n} !important; --ytd-rich-grid-item-min-width: 0px !important; }`
        : '';
    }
  }

  function applyAll() {
    applyRoot();
    const grid = gridEl();
    if (grid) for (const item of grid.querySelectorAll('ytd-rich-item-renderer')) applyCard(item);
  }

  // ── following the page ──
  // YouTube appends cards in batches as you scroll and may reuse a card for another video, so the
  // grid is watched. MutationObserver callbacks run before the browser paints: a card that should
  // be hidden is never seen.

  let observer = null;
  let observed = null;
  const enterHandlers = [];
  const onSubscriptions = (fn) => enterHandlers.push(fn);

  function watchGrid(contents) {
    if (observed === contents) return;
    stopWatching();
    observed = contents;
    observer = new MutationObserver((records) => {
      const items = new Set();
      for (const r of records) {
        if (r.type === 'attributes' && r.target.localName === 'ytd-rich-item-renderer') continue; // our own class
        const nodes = r.type === 'childList' ? [...r.addedNodes] : [r.target];
        for (const n of nodes) {
          if (n.nodeType !== 1) continue;
          const item = n.localName === 'ytd-rich-item-renderer' ? n : n.closest('ytd-rich-item-renderer');
          if (item) items.add(item);
          else for (const inner of n.querySelectorAll?.('ytd-rich-item-renderer') || []) items.add(inner);
        }
      }
      for (const item of items) applyCard(item);
      for (const fn of changeHandlers) fn();
    });
    observer.observe(contents, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    document.documentElement.dataset.ysfObservers = '1';
  }

  function stopWatching() {
    observer?.disconnect();
    observer = null;
    observed = null;
    document.documentElement.dataset.ysfObservers = '0';
  }

  let enterTimer = null;

  function onNavigate() {
    clearInterval(enterTimer);
    if (!onSubscriptionsPage()) {
      stopWatching();
      return;
    }
    const started = Date.now();
    const tryEnter = () => {
      const contents = gridEl()?.querySelector('#contents');
      if (!contents) return Date.now() - started > GRID_WAIT_MS;
      watchGrid(contents);
      applyAll();
      for (const fn of enterHandlers) {
        try {
          fn();
        } catch (err) {
          log(err);
        }
      }
      return true;
    };
    if (!tryEnter()) enterTimer = setInterval(() => tryEnter() && clearInterval(enterTimer), 200);
  }

  // ── the bar ──
  // [All] [filter] [filter] … status ⚙ — on the "Latest" header line, next to YouTube's own
  // "All subscriptions" button; above the grid if that header isn't there.

  function setActive(id) {
    state.active = id;
    saveState('active');
  }

  function barHost() {
    const grid = gridEl();
    if (!grid) return null;
    const header = grid.querySelector(':scope > #contents > ytd-rich-section-renderer ytd-shelf-renderer #title-container');
    const spacer = header?.querySelector(':scope > #spacer');
    if (header && spacer) return { parent: header, before: spacer };
    const contents = grid.querySelector(':scope > #contents');
    return contents ? { parent: grid, before: contents } : null;
  }

  function fillBar(bar) {
    const chip = (label, id) =>
      el('button', { type: 'button', 'data-filter': id ?? '', 'aria-pressed': String(state.active === id), text: label, onclick: () => setActive(id) });
    bar.replaceChildren(
      chip('All', null),
      ...state.filters.map((f) => chip(f.name, f.id)),
      el('span', { className: 'ysf-status', role: 'status' }),
      el('button', { type: 'button', className: 'ysf-gear', title: 'Settings', 'aria-label': 'Settings', text: '⚙', onclick: () => openWindow() }),
    );
    bar.dataset.key = barKey();
  }

  const barKey = () => JSON.stringify([state.active, state.filters.map((f) => [f.id, f.name])]);

  // While a filter hides most cards, YouTube keeps loading older ones (its loader stays in view);
  // the status says so, and says when the feed has run out.
  // Measured once per frame, outside the observer callback: the status never feeds back into the
  // batch that triggered it.
  let statusFrame = 0;

  function scheduleStatus() {
    if (statusFrame) return;
    statusFrame = requestAnimationFrame(() => {
      statusFrame = 0;
      if (!onSubscriptionsPage()) return;
      const status = document.querySelector('#ysf-bar .ysf-status');
      const contents = gridEl()?.querySelector(':scope > #contents');
      if (!status || !contents) return;
      const loader = contents.querySelector(':scope > ytd-continuation-item-renderer');
      const text = statusFor({
        filtering: !!activeFilter(),
        loaderTop: loader ? loader.getBoundingClientRect().top : null,
        viewport: window.innerHeight,
        anyVisible: !!contents.querySelector(':scope > ytd-rich-item-renderer:not(.ysf-hidden)'),
        previous: status.textContent,
      });
      if (status.textContent !== text) status.textContent = text;
    });
  }

  // Cheap, so it runs after every batch of cards: puts the bar back if YouTube redrew the header,
  // refills it only when the filters changed, and updates the status line.
  function ensureBar() {
    if (!onSubscriptionsPage()) return;
    const host = barHost();
    if (!host) return;
    let bar = document.getElementById('ysf-bar');
    if (!bar || bar.parentElement !== host.parent) {
      bar?.remove();
      bar = el('div', { id: 'ysf-bar', role: 'toolbar', 'aria-label': 'Subscription filters' });
      host.parent.insertBefore(bar, host.before);
      host.parent.classList.add('ysf-has-bar');
      fillBar(bar);
    } else if (bar.dataset.key !== barKey()) {
      fillBar(bar);
    }
    scheduleStatus();
  }

  onSubscriptions(ensureBar);
  onChange(ensureBar);

  // ── settings window ──
  // Opened from ⚙. Filters, what to show, videos per row and muted channels; every change applies
  // at once. The filter editor and the channel picker open inside it (editor below).

  let windowEl = null;
  const windowState = { editor: null, confirming: null, renderedKey: '' };

  const windowKey = () => JSON.stringify([state.settings, state.filters, state.muted, youtubeCount()]);

  function openWindow() {
    if (!windowEl) {
      const close = el('button', { type: 'button', className: 'ysf-close', title: 'Close', 'aria-label': 'Close', text: '✕', onclick: closeWindow });
      const dialog = el('div', { className: 'ysf-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ysf-window-title' }, [
        el('header', {}, [el('h2', { id: 'ysf-window-title', text: 'Subscriptions filter' }), close]),
        el('div', { className: 'ysf-body' }),
      ]);
      // Keep typing in the window away from YouTube's keyboard shortcuts.
      dialog.addEventListener('keydown', (e) => e.key !== 'Escape' && e.stopPropagation());
      windowEl = el('div', { id: 'ysf-window' }, [dialog]);
      windowEl.addEventListener('click', (e) => e.target === windowEl && closeWindow());
      document.addEventListener('keydown', onWindowKey, true);
      document.body.append(windowEl);
      renderWindow();
      close.focus();
      return;
    }
    renderWindow();
  }

  function closeWindow() {
    if (!windowEl) return;
    windowEl.remove();
    windowEl = null;
    windowState.editor = null;
    windowState.confirming = null;
    document.removeEventListener('keydown', onWindowKey, true);
    document.querySelector('#ysf-bar .ysf-gear')?.focus();
  }

  function onWindowKey(e) {
    if (e.key !== 'Escape' || !windowEl) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (windowState.confirming) {
      windowState.confirming = null;
      renderWindow();
    } else if (windowState.editor) {
      closeEditor();
    } else {
      closeWindow();
    }
  }

  // Redraws keep focus on the control that had it (matched by data-key).
  function renderWindow() {
    if (!windowEl) return;
    const focused = document.activeElement?.closest?.('#ysf-window') ? document.activeElement.dataset.key : null;
    const body = windowEl.querySelector('.ysf-body');
    body.replaceChildren(...(windowState.editor ? editorView() : mainView()));
    windowState.renderedKey = windowKey();
    const target = (focused && body.querySelector(`[data-key="${CSS.escape(focused)}"]`)) || body.querySelector('.ysf-confirm-cancel');
    target?.focus();
  }

  // After the feed or another tab changed something; the editor is never redrawn under the user.
  onChange(() => {
    if (windowEl && !windowState.editor && windowState.renderedKey !== windowKey()) renderWindow();
  });

  const button = (text, onclick, props = {}) => el('button', { type: 'button', text, onclick, ...props });

  function confirmControls(question, label, onYes) {
    return [
      el('span', { className: 'ysf-question', role: 'alert', text: question }),
      button('Cancel', () => {
        windowState.confirming = null;
        renderWindow();
      }, { className: 'ysf-confirm-cancel' }),
      button(label, () => {
        windowState.confirming = null;
        onYes();
      }, { className: 'ysf-primary' }),
    ];
  }

  function mainView() {
    return [filtersSection(), showSection(), perRowSection(), mutedSection()];
  }

  function filtersSection() {
    const rows = state.filters.map((f) => {
      if (windowState.confirming?.kind === 'remove' && windowState.confirming.id === f.id) {
        return el('div', { className: 'ysf-row' }, confirmControls(`Remove filter "${f.name}"?`, 'Remove', () => removeFilter(f.id)));
      }
      return el('div', { className: 'ysf-row' }, [
        el('div', { className: 'ysf-row-main' }, [el('div', { className: 'ysf-row-name', text: f.name }), el('div', { className: 'ysf-sub', text: filterSummary(f) })]),
        button('✎ Edit', () => openEditor(f.id), { 'data-key': `edit:${f.id}` }),
        button('🗑 Remove', () => {
          windowState.confirming = { kind: 'remove', id: f.id };
          renderWindow();
        }, { 'data-key': `remove:${f.id}` }),
      ]);
    });
    const empty = el('p', { className: 'ysf-empty', text: 'No filters yet. A filter shows only the videos you pick: by channel, words in the title, length or type.' });
    return el('section', {}, [
      el('h3', {}, [document.createTextNode('Filters'), button('＋ New filter', () => openEditor(null), { 'data-key': 'new-filter' })]),
      ...(rows.length ? rows : [empty]),
    ]);
  }

  function removeFilter(id) {
    state.filters = state.filters.filter((f) => f.id !== id);
    saveState('filters');
    renderWindow();
  }

  function showSection() {
    const check = (key, label) => {
      const box = el('input', { type: 'checkbox', 'data-key': `show:${key}` });
      box.checked = state.settings[key];
      box.addEventListener('change', () => {
        state.settings = { ...state.settings, [key]: box.checked };
        saveState('settings');
        renderWindow();
      });
      return el('label', { className: 'ysf-check' }, [box, document.createTextNode(label)]);
    };
    return el('section', {}, [
      el('h3', { text: 'Show' }),
      check('showShorts', 'Shorts'),
      check('showRelevant', 'Most relevant (YouTube’s picks)'),
      check('showWatched', 'Watched videos'),
    ]);
  }

  function perRowSection() {
    const n = state.settings.perRow;
    const setPerRow = (value) => {
      state.settings = { ...state.settings, perRow: value };
      saveState('settings');
      renderWindow();
    };
    return el('section', {}, [
      el('h3', { text: 'Videos per row' }),
      el('div', { className: 'ysf-perrow' }, [
        button('−', () => setPerRow(stepPerRow(n, -1, youtubeCount())), { 'aria-label': 'Fewer per row', 'data-key': 'perrow-minus', ...(n === PER_ROW_MIN ? { disabled: '' } : {}) }),
        el('output', { text: n ? String(n) : `Auto (${youtubeCount()})` }),
        button('+', () => setPerRow(stepPerRow(n, 1, youtubeCount())), { 'aria-label': 'More per row', 'data-key': 'perrow-plus', ...(n === PER_ROW_MAX ? { disabled: '' } : {}) }),
        ...(n ? [button('Auto', () => setPerRow(null), { 'data-key': 'perrow-auto' })] : []),
      ]),
    ]);
  }

  function mutedSection() {
    const rows = state.muted.map((m, i) =>
      el('div', { className: 'ysf-row' }, [
        el('div', { className: 'ysf-row-main' }, [el('div', { className: 'ysf-row-name', text: m.name || m.handle }), el('div', { className: 'ysf-sub', text: m.handle || '' })]),
        button('Unmute', () => {
          state.muted = state.muted.filter((_, j) => j !== i);
          saveState('muted');
          renderWindow();
        }, { 'data-key': `unmute:${m.handle || m.name}` }),
      ]),
    );
    const empty = el('p', { className: 'ysf-empty', text: 'No muted channels. Hover a video and press Mute, or add one here.' });
    return el('section', {}, [
      el('h3', {}, [document.createTextNode('Muted channels'), button('＋ Add', () => openMutePicker(), { 'data-key': 'add-muted' })]),
      ...(rows.length ? rows : [empty]),
    ]);
  }

  // ── your subscriptions (for the channel picker) ──
  // YouTube's own signed-in request, as its "All subscriptions" page makes it; loaded once per page.

  const FALLBACK_CLIENT_VERSION = '2.20261203.03.00';
  let subscriptionsCache = null;

  function clientContext() {
    const version = globalThis.ytcfg?.get?.('INNERTUBE_CLIENT_VERSION') || FALLBACK_CLIENT_VERSION;
    return { client: { clientName: 'WEB', clientVersion: version, hl: 'en', gl: 'US' } };
  }

  async function sha1Hex(text) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function browsePost(body) {
    const sapisid = document.cookie.split('; ').find((c) => c.startsWith('SAPISID='))?.slice('SAPISID='.length);
    if (!sapisid) throw Object.assign(new Error('no SAPISID'), { userMessage: 'Sign in to YouTube to pick channels.' });
    const origin = 'https://www.youtube.com';
    const res = await fetch('/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Authorization: await sapisidHash(sapisid, Math.floor(Date.now() / 1000), origin, sha1Hex),
        'X-Origin': origin,
        'X-Goog-AuthUser': '0',
      },
      body: JSON.stringify({ context: clientContext(), ...body }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function subscriptions() {
    subscriptionsCache ||= loadSubscriptions(browsePost).catch((err) => {
      subscriptionsCache = null;
      throw err;
    });
    return subscriptionsCache;
  }

  // ── filter editor and channel picker (inside the window) ──
  // editor: { mode: 'filter' | 'mute', id, draft, search, error, channels, order, loadError }

  const TYPE_LABELS = { videos: 'Plain videos', live: 'Live now', upcoming: 'Upcoming & premieres', members: 'Members-only' };
  const sameChannel = (a, b) => (a.id && b.id ? a.id === b.id : !!a.handle && a.handle === b.handle);

  function openEditor(id) {
    const filter = state.filters.find((f) => f.id === id) || null;
    startEditor({ mode: 'filter', id: filter?.id || null, draft: draftFrom(filter) });
    windowEl?.querySelector('[data-key="name"]')?.focus();
  }

  function openMutePicker() {
    startEditor({ mode: 'mute', id: null, draft: { channels: [] } });
    windowEl?.querySelector('[data-key="search"]')?.focus();
  }

  function startEditor(fields) {
    const editor = { ...fields, search: '', error: '', channels: null, order: null, loadError: '' };
    windowState.editor = editor;
    windowState.confirming = null;
    renderWindow();
    subscriptions().then(
      (list) => {
        editor.channels = list;
        if (windowState.editor === editor) renderPicker();
      },
      (err) => {
        log('subscriptions', err);
        editor.loadError = err.userMessage || `Couldn't load your subscriptions (${err.message}).`;
        if (windowState.editor === editor) renderPicker();
      },
    );
  }

  function closeEditor() {
    windowState.editor = null;
    renderWindow();
  }

  function editorView() {
    const ed = windowState.editor;
    const text = (key, value, onInput, props = {}) => {
      const input = el('input', { type: 'text', 'data-key': key, ...props });
      input.value = value;
      input.addEventListener('input', () => onInput(input.value));
      input.addEventListener('keydown', (e) => e.key === 'Enter' && saveEditor());
      return input;
    };
    const field = (label, control, hint) =>
      el('label', { className: 'ysf-field' }, [el('span', { text: label }), control, ...(hint ? [el('span', { className: 'ysf-hint', text: hint })] : [])]);
    const search = el('input', { type: 'search', 'data-key': 'search', placeholder: 'Search your subscriptions', 'aria-label': 'Search your subscriptions' });
    search.value = ed.search;
    search.addEventListener('input', () => {
      ed.search = search.value;
      renderPicker();
    });
    const picker = [search, el('div', { className: 'ysf-picker', role: 'group', 'aria-label': 'Your subscriptions' })];
    const actions = el('div', { className: 'ysf-actions' }, [
      el('span', { className: 'ysf-error', role: 'alert', text: ed.error }),
      button('Cancel', closeEditor, { 'data-key': 'cancel' }),
      button(ed.mode === 'mute' ? 'Add to muted' : 'Save', saveEditor, { className: 'ysf-primary', 'data-key': 'save' }),
    ]);
    setTimeout(renderPicker);

    if (ed.mode === 'mute') {
      return [el('section', { className: 'ysf-editor' }, [el('h3', { text: 'Mute channels' }), ...picker, actions])];
    }
    const d = ed.draft;
    const types = Object.keys(ALL_TYPES).map((k) => {
      const box = el('input', { type: 'checkbox', 'data-key': `type:${k}` });
      box.checked = !!d.types[k];
      box.addEventListener('change', () => (d.types = { ...d.types, [k]: box.checked }));
      return el('label', { className: 'ysf-check' }, [box, document.createTextNode(TYPE_LABELS[k])]);
    });
    return [
      el('section', { className: 'ysf-editor' }, [
        el('h3', { text: ed.id ? 'Edit filter' : 'New filter' }),
        field('Name', text('name', d.name, (v) => (d.name = v), { maxlength: '60' })),
        el('div', { className: 'ysf-field' }, [
          el('span', { text: 'Channels' }),
          el('span', { className: 'ysf-hint', text: 'None ticked: every channel.' }),
          ...picker,
        ]),
        field('Keywords', text('keywords', d.keywordsText, (v) => (d.keywordsText = v)), 'Comma-separated. Matches the start of a word. None: any title.'),
        field('Excluded words', text('exclude', d.excludeText, (v) => (d.excludeText = v)), 'Comma-separated. A title with any of these is hidden.'),
        el('div', { className: 'ysf-field' }, [
          el('span', { text: 'Length' }),
          el('div', { className: 'ysf-length' }, [
            text('min', d.minText, (v) => (d.minText = v), { inputmode: 'decimal', 'aria-label': 'Minimum minutes', placeholder: 'min' }),
            document.createTextNode('–'),
            text('max', d.maxText, (v) => (d.maxText = v), { inputmode: 'decimal', 'aria-label': 'Maximum minutes', placeholder: 'max' }),
            document.createTextNode('minutes'),
          ]),
        ]),
        el('div', { className: 'ysf-field' }, [el('span', { text: 'Types' }), el('div', { className: 'ysf-types' }, types)]),
        actions,
      ]),
    ];
  }

  // The channel list redraws on its own (search, loading), leaving the other fields alone.
  function renderPicker() {
    const ed = windowState.editor;
    const box = windowEl?.querySelector('.ysf-picker');
    if (!ed || !box) return;
    const note = (t, extra = []) => box.replaceChildren(el('p', { className: 'ysf-empty', text: t }), ...extra);
    if (ed.loadError) {
      return note(ed.loadError, [
        button('Retry', () => {
          ed.loadError = '';
          startEditor({ mode: ed.mode, id: ed.id, draft: ed.draft });
        }, { 'data-key': 'retry' }),
      ]);
    }
    if (!ed.channels) return note('Loading your subscriptions…');
    const picked = ed.draft.channels;
    // Order is fixed when the list first shows: ticked channels on top, including ones you've
    // since unsubscribed from. It doesn't jump around while you tick.
    if (!ed.order) {
      const others = ed.channels.filter((c) => !picked.some((p) => sameChannel(p, c)));
      const skip = ed.mode === 'mute' ? (c) => state.muted.some((m) => sameChannel(m, c)) : () => false;
      ed.order = [...picked, ...others].filter((c) => !skip(c));
    }
    const q = normalize(ed.search);
    const shown = ed.order.filter((c) => !q || hasWordStart(normalize(c.name), q) || hasWordStart(normalize((c.handle || '').slice(1)), q));
    if (!shown.length) return note(q ? 'No channel matches.' : 'No channels to show.');
    box.replaceChildren(
      ...shown.map((c) => {
        const tick = el('input', { type: 'checkbox', 'data-key': `ch:${c.id || c.handle}` });
        tick.checked = picked.some((p) => sameChannel(p, c));
        tick.addEventListener('change', () => {
          ed.draft.channels = tick.checked ? [...ed.draft.channels, c] : ed.draft.channels.filter((p) => !sameChannel(p, c));
        });
        return el('label', {}, [tick, el('span', { text: c.name || c.handle }), el('span', { className: 'ysf-sub', text: c.handle || '' })]);
      }),
    );
  }

  function saveEditor() {
    const ed = windowState.editor;
    if (!ed) return;
    if (ed.mode === 'mute') {
      state.muted = cleanMuted([...state.muted, ...ed.draft.channels]);
      saveState('muted');
      closeEditor();
      return;
    }
    const id = ed.id || newFilterId(Date.now(), Math.random());
    const result = filterFromDraft(ed.draft, Date.now(), id);
    if (result.error) {
      ed.error = result.error;
      const msg = windowEl.querySelector('.ysf-actions .ysf-error');
      if (msg) msg.textContent = result.error;
      return;
    }
    state.filters = ed.id ? state.filters.map((f) => (f.id === id ? result.filter : f)) : [...state.filters, result.filter];
    if (!ed.id) state.active = id;
    saveState('filters');
    closeEditor();
  }

  // ── mute from the feed ──
  // One floating button for the whole grid, placed over the hovered card's thumbnail (nothing is
  // added inside YouTube's cards). Collaborations have no channel link, so they get no button.

  const UNDO_MS = 6000;
  let muteButton = null;
  let muteTarget = null;
  let toast = null;

  function hideMute() {
    muteButton?.classList.remove('ysf-shown');
    muteTarget = null;
  }

  function onFeedHover(e) {
    // YouTube's inline preview opens over the hovered card's thumbnail: hovering it (or the button
    // itself) is still hovering that card.
    if (!onSubscriptionsPage() || e.target.closest?.('#ysf-mute, #video-preview, ytd-video-preview')) return;
    const item = e.target.closest?.(`${SUBS} ytd-rich-item-renderer`);
    const card = item && readCard(item);
    const thumb = item?.querySelector('yt-thumbnail-view-model');
    if (!card?.handle || !thumb) return hideMute();
    if (!muteButton) {
      muteButton = el('button', { type: 'button', id: 'ysf-mute', text: '🔇 Mute', title: 'Hide this channel here' });
      muteButton.addEventListener('click', () => muteTarget && muteChannel(muteTarget));
      document.body.append(muteButton);
    }
    const r = thumb.getBoundingClientRect();
    muteButton.style.left = `${Math.round(r.left + 8)}px`;
    muteButton.style.top = `${Math.round(r.top + 8)}px`;
    muteButton.classList.add('ysf-shown');
    muteTarget = { id: null, handle: card.handle, name: card.byline || card.handle };
  }

  function muteChannel(channel) {
    hideMute();
    if (state.muted.some((m) => m.handle === channel.handle)) return;
    state.muted = cleanMuted([...state.muted, channel]);
    saveState('muted');
    showToast(`Muted ${channel.name}`, () => {
      state.muted = state.muted.filter((m) => m.handle !== channel.handle);
      saveState('muted');
    });
  }

  // A newer mute replaces the toast; the earlier mute stays.
  function showToast(text, undo) {
    toast?.remove();
    clearTimeout(toast?.timer);
    const node = el('div', { id: 'ysf-toast', role: 'status' }, [
      el('span', { text }),
      el('button', {
        type: 'button',
        text: 'Undo',
        onclick: () => {
          undo();
          clearTimeout(node.timer);
          node.remove();
          if (toast === node) toast = null;
        },
      }),
    ]);
    node.timer = setTimeout(() => {
      node.remove();
      if (toast === node) toast = null;
    }, UNDO_MS);
    toast = node;
    document.body.append(node);
  }

  document.addEventListener('mouseover', onFeedHover, { passive: true });
  window.addEventListener('scroll', hideMute, { passive: true });
  window.addEventListener('scroll', scheduleStatus, { passive: true });
  document.addEventListener('yt-navigate-start', hideMute);

  // ── start ──

  // At document-start even <html> may not exist yet.
  function whenRoot(fn) {
    if (document.documentElement) return fn();
    new MutationObserver((_, obs) => {
      if (!document.documentElement) return;
      obs.disconnect();
      fn();
    }).observe(document, { childList: true });
  }

  loadState();
  whenRoot(() => {
    injectStyles();
    applyRoot();
  });
  // For live checks only: with ysf:debug set, the page can call the script's own card reader.
  if (readJSON('ysf:debug')) window.__ysf = { readCard, state, applyAll };
  document.addEventListener('yt-navigate-finish', onNavigate);
  window.addEventListener('storage', (e) => {
    if (!Object.values(KEYS).includes(e.key)) return;
    loadState();
    applyAll();
    for (const fn of changeHandlers) fn();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onNavigate, { once: true });
  else onNavigate();
})();
