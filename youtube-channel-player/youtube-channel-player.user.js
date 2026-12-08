// ==UserScript==
// @name         YouTube Channel Player
// @namespace    halal-userscripts
// @version      0.9.3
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

  // ── saved lists ──

  const KIND_LABEL = { videos: 'Videos', shorts: 'Shorts', lives: 'Lives' };

  function listId(channelId, kinds, order) {
    return `${channelId}:${[...kinds].sort().join('+')}:${order}`;
  }

  function progressKey(channelId, kinds, order) {
    return `ycp:progress:${listId(channelId, kinds, order)}`;
  }

  // The saved list for the playing queue, updated to where it is now.
  function recordProgress(lists, queue, now) {
    const id = queue.listId || listId(queue.channelId, queue.kinds, queue.order);
    const prev = lists[id] || {};
    // Catching up on new videos doesn't move a finished list: it stays at its end, so Continue
    // afterwards doesn't replay seen videos (newest first and playlists get new ones mid-list).
    const at = queue.catchUp ? queue.ids.length - 1 : queue.index;
    const lastId = queue.ids[at];
    const source = queue.source || prev.source || 'channel';
    const entry = {
      ...prev,
      id,
      source,
      name: queue.name || queue.channelName || prev.name || prev.channelName || '',
      order: queue.order,
      lastId,
      lastTitle: queue.titles?.[at] || (prev.lastId === lastId ? prev.lastTitle : '') || '',
      position: at + 1,
      total: queue.ids.length,
      createdAt: prev.createdAt || now,
      updatedAt: now,
    };
    if (source === 'channel') Object.assign(entry, { channelId: queue.channelId, kinds: [...queue.kinds] });
    else Object.assign(entry, { playlistId: queue.playlistId, owner: queue.owner || prev.owner || '' });
    const seenIds = seenAfter(prev.seenIds, queue, queue.ids[queue.index]);
    // While it plays, its queue's own sync looks for new videos: the list's check can wait.
    if (seenIds) Object.assign(entry, { seenIds, checkedAt: now });
    // Playing the list is looking at its new videos: the queue's own New tags take over.
    if (prev.newIds || prev.newMore) Object.assign(entry, { newIds: [], newMore: false });
    return { ...lists, [id]: entry };
  }

  // ── new videos on finished lists ──

  const CHECK_MS = 30 * 60 * 1000;

  // A list reached its end once keeps what it had then (seenIds), plus every video played since.
  // Videos still tagged New in the queue (synced in, not played yet) don't count as seen.
  function seenAfter(seenIds, queue, lastId) {
    const atEnd = queue.index === queue.ids.length - 1;
    if (!seenIds && !atEnd) return undefined;
    const seen = new Set(seenIds || []);
    if (atEnd) {
      const pending = new Set((queue.newIds || []).filter((id) => id !== lastId));
      for (const id of queue.ids) if (!pending.has(id)) seen.add(id);
    }
    seen.add(lastId);
    return [...seen];
  }

  const isFinished = (l) => !!l.seenIds || (l.total > 0 && l.position === l.total);
  const dueForCheck = (l, now) => isFinished(l) && now - (l.checkedAt || 0) >= CHECK_MS;

  function findNew(seenIds, ids) {
    const seen = new Set(seenIds);
    return ids.filter((id) => !seen.has(id));
  }

  const forgetSeen = ({ seenIds, newIds, newMore, checkedAt, ...rest }) => rest;

  // Stores what a check found, unless the list changed meanwhile: removed, started over (no longer
  // finished), or played (what was played since doesn't count as new).
  function applyCheck(lists, id, result, now) {
    const l = lists[id];
    if (!l) return lists;
    let entry = { ...l, checkedAt: now };
    if (result.baseline && !l.seenIds && isFinished(l)) {
      entry = { ...entry, seenIds: [...result.baseline], newIds: [], newMore: false };
    } else if (result.newIds && l.seenIds) {
      entry = { ...entry, newIds: findNew(l.seenIds, result.newIds), newMore: !!result.more };
    }
    return { ...lists, [id]: entry };
  }

  function newSummary(lists) {
    const counts = Object.values(lists).map((l) => (l.newIds || []).length);
    return { videos: counts.reduce((a, b) => a + b, 0), lists: counts.filter(Boolean).length };
  }

  const badgeText = ({ videos }) => (videos > 9 ? '9+' : videos > 0 ? String(videos) : '');

  function badgeTitle({ videos, lists }) {
    if (!videos) return 'Saved lists';
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    return `Saved lists — ${plural(videos, 'new video')} in ${plural(lists, 'list')}`;
  }

  // A running queue on a watch page syncs its own list; a paused one doesn't.
  const activeListId = (queue, pathname) => (queue && !queue.paused && pathname === '/watch' ? queue.listId || null : null);

  // Changes only when some list's new tag does (the Saved lists window redraws on that alone).
  const newTagsKey = (lists) => Object.values(lists).map((l) => `${l.id}:${newLabel(l)}`).join('|');

  function newLabel(l) {
    const n = (l.newIds || []).length;
    return n ? `${n}${l.newMore ? '+' : ''} new` : '';
  }

  // Where Continue starts: a finished list with new videos plays just those (catch-up), from the
  // first one in list order; anything else resumes at its last video.
  function resumePlan(ids, saved) {
    const newIds = saved.seenIds ? findNew(saved.seenIds, ids) : [];
    if (newIds.length) return { index: ids.indexOf(newIds[0]), newIds, catchUp: true };
    return { index: resumeIndex(ids, saved.lastId), newIds: [], catchUp: false };
  }

  // The index to play after the current one; ids.length means past the end. Catch-up goes to the
  // next unplayed new video, or one a sync put above (newest first), never into seen ones.
  function nextIndex(queue) {
    if (!queue.catchUp) return queue.index + 1;
    const pending = new Set(queue.newIds || []);
    for (let i = queue.index + 1; i < queue.ids.length; i++) if (pending.has(queue.ids[i])) return i;
    for (let i = 0; i < queue.index; i++) if (pending.has(queue.ids[i])) return i;
    return queue.ids.length;
  }

  // ── export / import ──

  const EXPORT_APP = 'youtube-channel-player';
  const VIDEO_ID = /^[\w-]{11}$/;
  const SOURCE_ORDERS = { channel: ['oldest', 'newest'], playlist: ['forward', 'reverse'] };

  const buildExport = (lists, now) => ({ app: EXPORT_APP, version: 1, exportedAt: now, lists });

  // One list from a file, keeping only known fields with sane values; null if it can't be used.
  function cleanList(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const source = raw.source || 'channel';
    if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 100) return null;
    if (!SOURCE_ORDERS[source]?.includes(raw.order)) return null;
    const text = (v) => (typeof v === 'string' ? v.slice(0, 300) : '');
    const count = (v) => (Number.isInteger(v) && v > 0 ? v : null);
    const time = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
    const videoIds = (v) => v.filter((id) => typeof id === 'string' && VIDEO_ID.test(id));
    const l = { id: raw.id, source, name: text(raw.name || raw.channelName) };
    if (source === 'channel') {
      const kinds = Array.isArray(raw.kinds) ? KINDS.filter((k) => raw.kinds.includes(k)) : [];
      if (typeof raw.channelId !== 'string' || !/^UC[\w-]{22}$/.test(raw.channelId) || !kinds.length) return null;
      Object.assign(l, { channelId: raw.channelId, kinds });
    } else {
      if (typeof raw.playlistId !== 'string' || !/^[\w-]{2,64}$/.test(raw.playlistId)) return null;
      Object.assign(l, { playlistId: raw.playlistId, owner: text(raw.owner) });
    }
    Object.assign(l, {
      order: raw.order,
      lastId: typeof raw.lastId === 'string' && VIDEO_ID.test(raw.lastId) ? raw.lastId : null,
      lastTitle: text(raw.lastTitle),
      position: count(raw.position),
      total: count(raw.total),
      createdAt: time(raw.createdAt),
      updatedAt: time(raw.updatedAt),
    });
    if (Array.isArray(raw.seenIds)) l.seenIds = videoIds(raw.seenIds);
    if (Array.isArray(raw.newIds)) l.newIds = videoIds(raw.newIds);
    if (typeof raw.newMore === 'boolean') l.newMore = raw.newMore;
    if (Number.isFinite(raw.checkedAt)) l.checkedAt = raw.checkedAt;
    return l;
  }

  function parseExport(text) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // handled below
    }
    if (!data || data.app !== EXPORT_APP || !data.lists || typeof data.lists !== 'object' || Array.isArray(data.lists)) {
      const err = new Error('not an export');
      err.userMessage = "This file isn't a YouTube Channel Player export.";
      throw err;
    }
    const lists = {};
    let skipped = 0;
    for (const raw of Object.values(data.lists)) {
      const l = cleanList(raw);
      if (l) lists[l.id] = l;
      else skipped++;
    }
    return { lists, skipped };
  }

  const sameSelection = (a, b) =>
    a.source === b.source && (a.source === 'playlist' ? a.playlistId === b.playlistId : a.channelId === b.channelId && sameKinds(a.kinds, b.kinds));

  // Two copies of one list: the later activity wins; finished copies of the same selection pool
  // what was seen.
  function mergeList(a, b) {
    const [win, lose] = (b.updatedAt || 0) > (a.updatedAt || 0) ? [b, a] : [a, b];
    const out = { ...win };
    if (win.seenIds && lose.seenIds && sameSelection(win, lose)) {
      out.seenIds = [...new Set([...win.seenIds, ...lose.seenIds])];
      if (win.newIds) out.newIds = findNew(out.seenIds, win.newIds);
    }
    return out;
  }

  // Imported lists into the saved ones. Nothing is removed; a list saved separately in two browsers
  // (same source, selection and order) becomes one, under the id it has here.
  function mergeLists(local, incoming) {
    const lists = { ...local };
    const added = [];
    const updated = [];
    for (const inc of Object.values(incoming)) {
      const target = lists[inc.id] || findDuplicate(lists, inc);
      if (!target) {
        lists[inc.id] = inc;
        added.push(inc.id);
        continue;
      }
      const merged = mergeList(target, { ...inc, id: target.id });
      if (JSON.stringify(merged) !== JSON.stringify(target)) {
        lists[target.id] = merged;
        updated.push(target.id);
      }
    }
    return { lists, added, updated };
  }

  function importSummary({ added, updated }, skipped) {
    const extra = skipped ? ` (${skipped} skipped)` : '';
    if (!added.length && !updated.length) return `Already up to date${extra}`;
    return `Imported: ${added.length} added, ${updated.length} updated${extra}`;
  }

  function importPrompt({ added, updated }, skipped, name) {
    return `Import ${name}? ${added.length} to add, ${updated.length} to update${skipped ? ` (${skipped} skipped)` : ''}`;
  }

  // ── lists of any source (channels, playlists) ──

  const UNPLAYABLE_LIST = "Mixes and private playlists (Watch later, Liked videos) can't be played as lists.";

  // A pasted channel or playlist link (or handle / id) → what to make a list of.
  function parseSourceUrl(text) {
    const raw = (text || '').trim();
    if (!raw) return null;
    if (/^UC[\w-]{22}$/.test(raw)) return { type: 'channel', ref: { by: 'id', id: raw } };
    if (/^@[^\s/?#]+$/.test(raw)) return { type: 'channel', ref: { by: 'path', path: '/' + raw } };
    if (/^(PL|OL)[\w-]{10,}$/.test(raw)) return { type: 'playlist', playlistId: raw };
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
    } catch {
      return null;
    }
    if (!/(^|\.)youtube\.com$|^youtu\.be$/i.test(url.hostname)) return null;
    const list = url.searchParams.get('list');
    if (list) return /^(RD|WL$|LL$|LM$)/.test(list) ? { error: UNPLAYABLE_LIST } : { type: 'playlist', playlistId: list };
    const ref = parseChannelPath(url.pathname);
    return ref ? { type: 'channel', ref } : null;
  }

  const newListId = (now, random) => `l${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36)}`;

  // Lists saved before playlists existed are channel lists named after their channel.
  function normalizeLists(lists) {
    return Object.fromEntries(
      Object.entries(lists).map(([id, l]) => [id, { ...l, source: l.source || 'channel', name: l.name || l.channelName || '' }]),
    );
  }

  function createList(draft, now, id) {
    const base = { id, source: draft.source, name: draft.name || '' };
    const what = draft.source === 'channel'
      ? { channelId: draft.channelId, kinds: [...draft.kinds] }
      : { playlistId: draft.playlistId, owner: draft.owner || '' };
    return { ...base, ...what, order: draft.order, lastId: null, lastTitle: '', position: null, total: null, createdAt: now, updatedAt: now };
  }

  // New types or order keep the saved video (Continue finds it if it's still in the list); the
  // position is unknown until the list is loaded again.
  function editList(lists, id, { kinds, order }, now) {
    const l = lists[id];
    const types = kinds && l.source !== 'playlist' ? { kinds: [...kinds] } : {};
    // Other types are other videos: what was seen no longer says what's new.
    const base = types.kinds && !sameKinds(types.kinds, l.kinds) ? forgetSeen(l) : l;
    return { ...lists, [id]: { ...base, ...types, order, position: null, total: null, updatedAt: now } };
  }

  const sameKinds = (a = [], b = []) => [...a].sort().join() === [...b].sort().join();

  function findDuplicate(lists, draft) {
    return (
      Object.values(lists).find((l) => {
        if ((l.source || 'channel') !== draft.source || l.order !== draft.order) return false;
        return draft.source === 'channel'
          ? l.channelId === draft.channelId && sameKinds(l.kinds, draft.kinds)
          : l.playlistId === draft.playlistId;
      }) || null
    );
  }

  function listsFor(lists, { channelId, playlistId }) {
    return sortLists(
      Object.fromEntries(
        Object.entries(lists).filter(([, l]) => (channelId ? l.channelId === channelId && l.source !== 'playlist' : l.playlistId === playlistId)),
      ),
    );
  }

  const ORDER_NAMES = { oldest: 'Oldest first', newest: 'Newest first', forward: 'Playlist order', reverse: 'Reversed' };
  const orderLabel = (order) => ORDER_NAMES[order] || '';

  function selectionLabel(l) {
    return `${l.source === 'playlist' ? 'Playlist' : kindsLabel(l.kinds || [])} · ${orderLabel(l.order)}`;
  }

  function buildPlaylistQueue(items, order) {
    const seen = new Set();
    const queue = [];
    for (const it of items) {
      if (!it.playable || seen.has(it.id)) continue;
      seen.add(it.id);
      queue.push({ ...it, kind: null });
    }
    return order === 'reverse' ? queue.reverse() : queue;
  }

  function parsePlaylistInfo(json) {
    const owner = findKey(json?.header, 'avatarStackViewModel')?.text?.content || '';
    return { title: json?.metadata?.playlistMetadataRenderer?.title || '', owner: owner.replace(/^by\s+/i, '') };
  }

  const channelNameFromUploads = (title) => title.replace(/^Uploads from\s+/i, '');

  // Older versions kept only `ycp:progress:<list id>` = last video id. Lists already saved win.
  function migrateProgress(lists, entries) {
    const out = { ...lists };
    const migrated = [];
    for (const [key, value] of entries) {
      const m = /^ycp:progress:(UC[^:]+):([a-z+]+):(oldest|newest)$/.exec(key);
      if (!m) continue;
      migrated.push(key);
      const id = `${m[1]}:${m[2]}:${m[3]}`;
      if (out[id]) continue;
      out[id] = {
        id, channelId: m[1], channelName: '', kinds: m[2].split('+'), order: m[3],
        lastId: value, lastTitle: '', position: null, total: null, createdAt: 0, updatedAt: 0,
      };
    }
    return { lists: out, migrated };
  }

  const sortLists = (lists) => Object.values(lists).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  function removeList(lists, id) {
    const { [id]: _removed, ...rest } = lists;
    return rest;
  }

  function restartList(lists, id, now) {
    return { ...lists, [id]: { ...forgetSeen(lists[id]), lastId: null, lastTitle: '', position: 1, updatedAt: now } };
  }

  const kindsLabel = (kinds) => KINDS.filter((k) => kinds.includes(k)).map((k) => KIND_LABEL[k]).join(' + ');

  function relativeTime(then, now) {
    if (!then) return '';
    const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    const minutes = (now - then) / 60000;
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${Math.floor(minutes)} min ago`;
    const hours = minutes / 60;
    if (hours < 24) return `${Math.floor(hours)} h ago`;
    const days = hours / 24;
    if (days < 7) return plural(Math.floor(days), 'day');
    if (days < 30) return plural(Math.floor(days / 7), 'week');
    if (days < 365) return plural(Math.floor(days / 30), 'month');
    return plural(Math.floor(days / 365), 'year');
  }

  // First value stored under `key` anywhere in a response (depth-first).
  function findKey(node, key) {
    if (!node || typeof node !== 'object') return undefined;
    if (key in node) return node[key];
    for (const v of Object.values(node)) {
      const found = findKey(v, key);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  const runsText = (t) => t?.simpleText ?? (t?.runs || []).map((r) => r.text).join('');

  function parseVideoInfo(json) {
    return {
      title: runsText(findKey(json, 'videoPrimaryInfoRenderer')?.title) || '',
      channelName: runsText(findKey(json, 'videoOwnerRenderer')?.title) || '',
    };
  }

  function resumeIndex(ids, lastId) {
    return Math.max(0, ids.indexOf(lastId));
  }

  // Broken videos (removed, private, region-blocked) are skipped. Sign-in, age and bot checks
  // (LOGIN_REQUIRED etc.) are not: skipping them would burn through the whole queue.
  function isSkippableStatus(status) {
    return status === 'ERROR' || status === 'UNPLAYABLE';
  }

  // Whether the player still holds the tracked video. The address switches to the next video
  // before the player does; when the player can't say (the script runs in an isolated world),
  // assume it does.
  function heldByPlayer(playerVideoId, trackedId) {
    return !playerVideoId || playerVideoId === trackedId;
  }

  // A playable error belongs to the tracked video only when the player reports that video.
  function shouldCountError(status, playerVideoId, trackedId) {
    return isSkippableStatus(status) && heldByPlayer(playerVideoId, trackedId);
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

  // YouTube's player shows its ended state as a class. Jumping to or past the end (arrow keys,
  // End, a click at the end of the progress bar) ends the video this way only: the player pauses
  // it short of the end, so the video element never fires 'ended'. With YouTube's Loop on, the
  // video is meant to stay, as it does when it plays to the end.
  function isPlayerEnded(className, looping = false) {
    const classes = ` ${className} `;
    return !looping && classes.includes(' ended-mode ') && !classes.includes(' ad-showing ');
  }

  // One end can arrive as both signals (playing to the end gives ended-mode and then 'ended'):
  // the first one moves the queue on, the rest is ignored until the player starts over.
  function endSignal(handled, signal) {
    if (signal === 'restart') return { handled: false, advance: false };
    return { handled: true, advance: !handled };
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
      let json = await innertube('browse', request, request.continuation ? undefined : isFirstPage);
      // An empty continuation page can be a glitch or YouTube's way of ending a list (it hands out
      // a token even for a 5-video playlist): ask once more, and if it's still empty, it's the end.
      if (request.continuation && !isContinuationPage(json)) {
        json = await innertube('browse', request);
        if (!isContinuationPage(json)) return items;
      }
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

  async function loadPlaylist(playlistId, order, onProgress) {
    return buildPlaylistQueue(await fetchList(playlistId, onProgress), order);
  }

  // A saved list's items, in its order: a channel's uploads or a playlist.
  function loadSource(list, onProgress) {
    return list.source === 'playlist'
      ? loadPlaylist(list.playlistId, list.order, onProgress)
      : loadQueue(list.channelId, list.kinds, list.order, onProgress);
  }

  // The name to show for a new list: a playlist's title and owner, or a channel's name (from the
  // title of its uploads list, "Uploads from X" — one small request either way).
  async function fetchSourceInfo(source) {
    const playlistId = source.type === 'playlist' ? source.playlistId : playlistIdFor(source.channelId, 'all');
    const json = await innertube('browse', { browseId: 'VL' + playlistId }, isFirstPage);
    if (json.alerts && !json.metadata) {
      const err = new Error(`${playlistId}: not readable`);
      err.userMessage = "This playlist doesn't exist or is private.";
      throw err;
    }
    const { title, owner } = parsePlaylistInfo(json);
    return source.type === 'playlist' ? { name: title, owner } : { name: channelNameFromUploads(title), owner: '' };
  }

  // What a sync should apply: the first pages, or the whole list when they don't reach the queue.
  // Playlists change anywhere (not just at the top), so they are always reloaded in full.
  async function fetchSync(queue) {
    if (queue.source === 'playlist') {
      return { mode: 'full', items: await loadPlaylist(queue.playlistId, queue.order) };
    }
    const { items, hasMore } = await loadNewest(queue.channelId, queue.kinds);
    if (needsFullSync(queue, items, hasMore)) {
      return { mode: 'full', items: await loadQueue(queue.channelId, queue.kinds, queue.order) };
    }
    return { mode: 'incremental', items };
  }

  // What's new in a finished list. A list finished before tracking first records what it has now.
  // Channels add at the top (first pages are enough); playlists anywhere (read in full).
  async function checkList(list) {
    if (!list.seenIds) return { baseline: (await loadSource(list)).map((it) => it.id) };
    if (list.source === 'playlist') {
      const items = await loadPlaylist(list.playlistId, list.order);
      return { newIds: findNew(list.seenIds, items.map((it) => it.id)), more: false };
    }
    const { items, hasMore } = await loadNewest(list.channelId, list.kinds);
    const ids = items.map((it) => it.id);
    const newIds = findNew(list.seenIds, ids);
    return { newIds, more: hasMore && ids.length > 0 && newIds.length === ids.length };
  }

  // Title and channel name of one video (for saved lists carried over from older versions).
  async function fetchVideoInfo(videoId) {
    return parseVideoInfo(await innertube('next', { videoId }));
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
      checkList,
      fetchVideoInfo,
      loadPlaylist,
      loadSource,
      fetchSourceInfo,
      loadQueue,
      resolveChannelId,
      parseChannelPath,
      playlistIdFor,
      planFetch,
      buildQueue,
      metaFor,
      extractPlaylistPage,
      progressKey,
      listId,
      recordProgress,
      migrateProgress,
      sortLists,
      removeList,
      restartList,
      kindsLabel,
      relativeTime,
      parseVideoInfo,
      parseSourceUrl,
      newListId,
      normalizeLists,
      createList,
      editList,
      findDuplicate,
      listsFor,
      orderLabel,
      selectionLabel,
      buildPlaylistQueue,
      parsePlaylistInfo,
      channelNameFromUploads,
      resumeIndex,
      CHECK_MS,
      findNew,
      isFinished,
      dueForCheck,
      applyCheck,
      newSummary,
      badgeText,
      badgeTitle,
      newLabel,
      activeListId,
      newTagsKey,
      buildExport,
      parseExport,
      mergeLists,
      importSummary,
      importPrompt,
      resumePlan,
      nextIndex,
      isSkippableStatus,
      shouldCountError,
      decideOnWatch,
      nextEndedAt,
      isPlayerEnded,
      endSignal,
      heldByPlayer,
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

  const LISTS_KEY = 'ycp:lists';
  const readLists = () => readJSON(localStorage, LISTS_KEY) || {};
  function writeLists(lists) {
    const ok = writeJSON(localStorage, LISTS_KEY, lists);
    if (ok) renderBadge();
    return ok;
  }

  function migrateOldProgress() {
    let entries;
    try {
      entries = Object.keys(localStorage)
        .filter((k) => k.startsWith('ycp:progress:'))
        .map((k) => [k, localStorage.getItem(k)]);
    } catch {
      return;
    }
    if (entries.length) {
      const { lists, migrated } = migrateProgress(readLists(), entries);
      if (writeLists(lists)) migrated.forEach((k) => localStorage.removeItem(k));
    }
    const lists = readLists();
    if (Object.values(lists).some((l) => !l.source)) writeLists(normalizeLists(lists));
  }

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

  // Loads a saved list (channel or playlist) and starts playing it: from the first item, or (resume)
  // from its last video. Returns how many items it found (0: nothing to play).
  async function startList(list, { resume, onProgress, stillWanted = () => true }) {
    const items = await loadSource(list, onProgress);
    if (!items.length || !stillWanted()) return items.length;
    const ids = items.map((it) => it.id);
    const saved = readLists()[list.id] || list;
    const plan = resume ? resumePlan(ids, saved) : { index: 0, newIds: [], catchUp: false };
    const index = plan.index;
    const queue = {
      listId: list.id,
      source: list.source,
      channelId: list.channelId,
      playlistId: list.playlistId,
      name: list.name || list.channelName || '',
      owner: list.owner,
      kinds: list.kinds || [],
      order: list.order,
      ids,
      index,
      paused: false,
      syncedAt: Date.now(),
      ...(plan.catchUp ? { newIds: plan.newIds, catchUp: true } : {}),
    };
    // Titles make the list readable but are optional: drop them if storage is too full.
    const withTitles = { ...queue, ...metaFor(ids, items) };
    if (!writeQueue(withTitles)) writeQueue(queue);
    saveProgress(withTitles);
    // Resuming on the video that's already playing: YouTube may ignore a navigation to it, which
    // would leave the panel showing the old queue (e.g. without newly added lives). Redraw it here.
    if (currentVideoId() === ids[index]) renderMini();
    else goToVideo(ids[index]);
    return items.length;
  }

  const thumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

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

  function pageName() {
    return document.title.replace(/^\(\d+\)\s*/, '').replace(/\s+-\s+YouTube$/, '');
  }

  // YouTube no longer exposes usable --yt-spec-* colors, so the panels carry their own palette and
  // follow YouTube's theme through the `dark` attribute it sets on <html>.
  const STYLE = `
    #ycp-panel, #ycp-mini, #ycp-manager, #ycp-lists-button { --ycp-text: #0f0f0f; --ycp-text-2: #606060; --ycp-bg: #fff; --ycp-chip: rgba(0, 0, 0, .05);
      --ycp-hover: rgba(0, 0, 0, .1); --ycp-on-bg: #0f0f0f; --ycp-on-text: #fff; --ycp-shadow: rgba(0, 0, 0, .25);
      --ycp-short: #c00030; --ycp-short-bg: rgba(255, 0, 51, .1); --ycp-live: #fff; --ycp-live-bg: #cc0000;
      --ycp-new: #065fd4; --ycp-new-bg: rgba(6, 95, 212, .1); }
    html[dark] #ycp-panel, html[dark] #ycp-mini, html[dark] #ycp-manager, html[dark] #ycp-lists-button { --ycp-text: #f1f1f1; --ycp-text-2: #aaa; --ycp-bg: #212121;
      --ycp-chip: rgba(255, 255, 255, .1); --ycp-hover: rgba(255, 255, 255, .2); --ycp-on-bg: #f1f1f1;
      --ycp-on-text: #0f0f0f; --ycp-shadow: rgba(0, 0, 0, .6); --ycp-short: #ff6b86; --ycp-short-bg: rgba(255, 78, 106, .16);
      --ycp-new: #3ea6ff; --ycp-new-bg: rgba(62, 166, 255, .16); }
    /* A playlist page's header is always dark (blurred from the playlist art) whatever the theme. */
    ytd-browse[page-subtype="playlist"] #ycp-panel { --ycp-text: #f1f1f1; --ycp-text-2: #ddd;
      --ycp-chip: rgba(255, 255, 255, .15); --ycp-hover: rgba(255, 255, 255, .25); --ycp-on-bg: #fff; --ycp-on-text: #0f0f0f; }
    #ycp-panel { position: relative; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0 4px;
      font: 500 14px/20px Roboto, Arial, sans-serif; color: var(--ycp-text); }
    #ycp-panel.ycp-floating { position: fixed; right: 16px; bottom: 16px; z-index: 2100; margin: 0;
      padding: 10px 12px; border-radius: 12px; background: var(--ycp-bg); box-shadow: 0 4px 16px var(--ycp-shadow); }
    #ycp-panel .ycp-label { margin-right: 4px; }
    #ycp-panel .ycp-gap { width: 8px; }
    #ycp-panel button, #ycp-mini button, #ycp-manager button { font: inherit; border: 0; border-radius: 8px; padding: 6px 12px;
      cursor: pointer; color: inherit; background: var(--ycp-chip); }
    #ycp-panel button:hover, #ycp-mini button:hover, #ycp-manager button:hover { background: var(--ycp-hover); }
    #ycp-panel button[aria-pressed="true"], #ycp-panel button.ycp-primary, #ycp-manager button[aria-pressed="true"] { background: var(--ycp-on-bg); color: var(--ycp-on-text); }
    #ycp-panel button:disabled, #ycp-mini button:disabled, #ycp-manager button:disabled { opacity: .45; cursor: default; }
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
    #ycp-mini button svg { width: 16px; height: 16px; fill: currentColor; vertical-align: -3px; }
    #ycp-lists-button { width: 40px; height: 40px; margin-right: 8px; border: 0; border-radius: 50%; padding: 0;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: var(--ycp-text);
      background: transparent; }
    #ycp-lists-button:hover { background: var(--ycp-hover); }
    #ycp-lists-button svg { width: 24px; height: 24px; fill: currentColor; }
    #ycp-lists-button { position: relative; }
    #ycp-lists-button .ycp-badge { position: absolute; top: 2px; right: 0; min-width: 16px; height: 16px; padding: 0 4px;
      box-sizing: border-box; border-radius: 8px; background: #cc0000; color: #fff; font: 500 11px/16px Roboto, Arial, sans-serif;
      text-align: center; pointer-events: none; }
    #ycp-lists-button .ycp-badge[hidden] { display: none; }
    #ycp-manager { position: fixed; inset: 0; z-index: 2300; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, .5); font: 400 14px/20px Roboto, Arial, sans-serif; color: var(--ycp-text); }
    #ycp-manager .ycp-dialog { width: min(680px, 92vw); max-height: 82vh; display: flex; flex-direction: column;
      border-radius: 12px; background: var(--ycp-bg); box-shadow: 0 8px 32px var(--ycp-shadow); }
    #ycp-manager header { display: flex; align-items: center; gap: 8px; padding: 16px 16px 8px 20px; }
    #ycp-manager header h2 { flex: 1; }
    #ycp-panel button svg { width: 18px; height: 18px; fill: currentColor; vertical-align: -4px; }
    #ycp-panel .ycp-actions { display: contents; }
    #ycp-manager .ycp-lists { position: relative; }
    #ycp-manager .ycp-highlight { border-radius: 8px; box-shadow: inset 0 0 0 2px var(--ycp-new); }
    #ycp-manager .ycp-editor { display: flex; flex-direction: column; gap: 10px; border-radius: 8px; background: var(--ycp-chip); }
    #ycp-manager .ycp-editor-title { font-size: 16px; font-weight: 500; }
    #ycp-manager .ycp-editor-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    #ycp-manager .ycp-editor-row .ycp-gap { width: 8px; }
    #ycp-manager .ycp-editor-source { display: flex; align-items: baseline; gap: 10px; }
    #ycp-manager .ycp-editor-source strong { font-size: 16px; font-weight: 500; }
    #ycp-manager .ycp-editor input { flex: 1; min-width: 220px; font: inherit; padding: 8px 12px; border-radius: 8px;
      border: 1px solid var(--ycp-hover); background: var(--ycp-bg); color: var(--ycp-text); }
    #ycp-manager button.ycp-link { background: transparent; padding: 0; color: var(--ycp-new); }
    #ycp-manager h2 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 500; }
    #ycp-manager .ycp-close { background: transparent; border-radius: 50%; width: 36px; height: 36px; padding: 0; }
    #ycp-manager .ycp-lists { overflow-y: auto; overscroll-behavior: contain; padding: 0 12px; }
    #ycp-manager .ycp-saved { padding: 12px 8px; border-top: 1px solid var(--ycp-chip); }
    #ycp-manager .ycp-saved:first-child { border-top: 0; }
    #ycp-manager .ycp-saved-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
    #ycp-manager .ycp-saved-channel { font-size: 16px; font-weight: 500; color: inherit; text-decoration: none; }
    #ycp-manager .ycp-saved-channel:hover { text-decoration: underline; }
    #ycp-manager .ycp-saved-sel, #ycp-manager .ycp-saved-when, #ycp-manager .ycp-saved-pos,
    #ycp-manager .ycp-saved-status, #ycp-manager .ycp-empty { color: var(--ycp-text-2); font-size: 13px; }
    #ycp-manager .ycp-saved-when { margin-left: auto; }
    #ycp-manager .ycp-saved-body { display: grid; grid-template-columns: 120px 1fr; gap: 12px; align-items: center; margin: 8px 0; }
    #ycp-manager .ycp-saved-body img, #ycp-manager .ycp-saved-noimg { width: 120px; height: 68px; border-radius: 8px;
      object-fit: cover; background: var(--ycp-hover); }
    #ycp-manager .ycp-saved-title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    #ycp-manager .ycp-bar { height: 4px; margin: 8px 0 4px; border-radius: 2px; overflow: hidden; background: var(--ycp-hover); }
    #ycp-manager .ycp-bar > div { height: 100%; background: #f00; }
    #ycp-manager .ycp-saved-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
    #ycp-manager .ycp-saved-status { margin-right: auto; }
    #ycp-manager button.ycp-primary { background: var(--ycp-on-bg); color: var(--ycp-on-text); }
    #ycp-manager .ycp-removed { display: flex; align-items: center; justify-content: space-between; color: var(--ycp-text-2); }
    #ycp-manager .ycp-empty { padding: 24px 8px; margin: 0; }
    #ycp-manager footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px 16px; }
    #ycp-manager footer .ycp-saved-status { margin-right: auto; }
    #ycp-manager .ycp-question { color: var(--ycp-text); font-weight: 500; }
    #ycp-list .ycp-kind-new { color: var(--ycp-new); background: var(--ycp-new-bg); }
    #ycp-manager .ycp-new-tag { margin-left: 8px; padding: 2px 6px; border-radius: 4px; font-size: 12px; font-weight: 500;
      color: var(--ycp-new); background: var(--ycp-new-bg); }
  `;

  function injectStyles() {
    if (document.getElementById('ycp-style')) return;
    document.head.append(el('style', { id: 'ycp-style', text: STYLE }));
  }

  // ── page bar (channel and playlist pages) ──

  const BROWSE_SELECTOR = ['channels', 'playlist'].map((type) => `ytd-browse[page-subtype="${type}"]:not([hidden])`).join(', ');
  const HEADER_WAIT_MS = 10000;
  const isShown = (node) => !!node && node.getClientRects().length > 0;

  // Where the bar goes: at the end of the page header, or, in the wide playlist layout (which hides
  // that header and shows a side column instead), right under the side column's buttons.
  function barSpot() {
    const browse = document.querySelector(BROWSE_SELECTOR);
    if (!browse) return null;
    const header = browse.querySelector('#page-header');
    if (isShown(header)) return { parent: header };
    const actions = [...browse.querySelectorAll('yt-page-header-renderer yt-flexible-actions-view-model')].find(isShown);
    return actions ? { after: actions } : null;
  }

  // What the current page is a source of: a channel (any of its tabs) or a playlist.
  function pageSource() {
    if (location.pathname === '/playlist') {
      const source = parseSourceUrl(location.href);
      return source?.type === 'playlist' ? source : null;
    }
    const ref = parseChannelPath(location.pathname);
    return ref ? { type: 'channel', ref } : null;
  }

  // One smart button: "Save to lists" for a new source, else "Continue" + "Edit" for its lists.
  function createSourceBar(source) {
    let channelId = source.type === 'channel' && source.ref.by === 'id' ? source.ref.id : null;
    let busy = false;
    const actions = el('span', { className: 'ycp-actions' });
    const status = el('span', { className: 'ycp-status', role: 'status' });
    const bar = el('div', { id: 'ycp-panel' }, [actions, status]);

    const key = () => (source.type === 'playlist' ? { playlistId: source.playlistId } : channelId ? { channelId } : null);

    function draft() {
      const settings = loadSettings();
      return source.type === 'playlist'
        ? { source: 'playlist', playlistId: source.playlistId, name: pageName(), owner: '', order: 'forward' }
        : { source: 'channel', channelId, name: pageName(), kinds: settings.kinds.length ? settings.kinds : ['videos'], order: settings.order };
    }

    function render() {
      const k = key();
      if (!k) return actions.replaceChildren();
      const mine = listsFor(readLists(), k);
      if (!mine.length) {
        const save = el('button', { type: 'button', className: 'ycp-primary', onclick: () => openManager({ draft: draft() }) }, [
          listsIcon(),
          document.createTextNode(' Save to lists'),
        ]);
        return actions.replaceChildren(save);
      }
      const latest = mine[0];
      const cont = el('button', { type: 'button', className: 'ycp-primary', text: `▶ Continue · ${selectionLabel(latest)}` });
      cont.addEventListener('click', () => continueLatest(latest));
      cont.disabled = busy;
      const edit = el('button', {
        type: 'button',
        text: mine.length > 1 ? `✎ ${mine.length} lists` : '✎ Edit',
        onclick: () => openManager({ highlight: mine.map((l) => l.id) }),
      });
      actions.replaceChildren(cont, edit);
    }

    async function continueLatest(list) {
      busy = true;
      status.textContent = 'Loading…';
      render();
      try {
        const found = await startList(list, {
          resume: true,
          onProgress: (n) => (status.textContent = `Loading… ${n}`),
          stillWanted: () => bar.isConnected,
        });
        if (!bar.isConnected) return;
        status.textContent = found ? '' : 'Nothing to play';
      } catch (err) {
        log(err);
        status.textContent = err.userMessage || "Couldn't load the list. Try again.";
      } finally {
        busy = false;
        render();
      }
    }

    bar.refresh = render;
    render();
    if (!channelId && source.type === 'channel') {
      resolveChannelId(source.ref)
        .then((id) => {
          channelId = id;
          render();
        })
        .catch(log);
    }
    return bar;
  }

  let currentPanel = null;
  let headerObserver = null;

  function placeBar(panel) {
    headerObserver?.disconnect();
    const tryPlace = () => {
      const spot = barSpot();
      if (!spot || panel !== currentPanel) return false;
      panel.classList.remove('ycp-floating');
      if (spot.parent) spot.parent.append(panel);
      else spot.after.after(panel);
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

  function syncPageBar() {
    const source = pageSource();
    const key = source ? JSON.stringify(source) : null;
    if (currentPanel && currentPanel.dataset.ref === key) {
      if (!currentPanel.isConnected) placeBar(currentPanel);
      else currentPanel.refresh();
      return;
    }
    headerObserver?.disconnect();
    currentPanel?.remove();
    currentPanel = null;
    if (!source) return;
    currentPanel = createSourceBar(source);
    currentPanel.dataset.ref = key;
    placeBar(currentPanel);
  }

  onPage(syncPageBar);

  // Crossing YouTube's wide/narrow layout switch can hide the header the bar sits in.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (currentPanel && currentPanel.isConnected && !isShown(currentPanel)) placeBar(currentPanel);
    }, 300);
  });

  // ── watch-page playback ──

  const ERROR_SKIP_MS = 3000;
  const MAX_ERROR_SKIPS = 3;
  const FINISHED_SHOW_MS = 5000;

  let lastEndedAt = 0;
  let endHandled = false;
  let watchedPlayer = null;
  let playerEnded = false;
  let errorSince = 0;
  let errorSkips = 0;
  let stalled = false;
  let finishedUntil = 0;
  let mini = null;

  function saveProgress(q) {
    writeLists(recordProgress(readLists(), q, Date.now()));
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

  // At the end, check for new uploads first; anything the sync put after the current item plays on.
  async function finishOrExtend() {
    // There is no queued next video to send YouTube's autoplay back to: let it go (the queue
    // pauses) and pick up again below if new uploads arrived.
    lastEndedAt = 0;
    await syncNow('end');
    const q = readQueue();
    if (!q) return;
    const next = nextIndex(q);
    if (next < q.ids.length) moveTo(next);
    else finishQueue();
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

  const sameQueue = (a, b) =>
    !!a && !!b && (a.listId || b.listId
      ? a.listId === b.listId
      : a.channelId === b.channelId && a.order === b.order && a.kinds.join() === b.kinds.join());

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

  // Both ways a video ends land here: the video's 'ended' event and the player switching to its
  // ended state (the only sign when the user jumps to the end, see isPlayerEnded).
  function onEnd() {
    const q = readQueue();
    if (!isTracking(q) || !heldByPlayer(playerVideoId(), q.ids[q.index])) return;
    const signal = endSignal(endHandled, 'end');
    endHandled = signal.handled;
    if (!signal.advance) return;
    lastEndedAt = Date.now();
    moveTo(nextIndex(q));
  }

  const restartEnd = () => (endHandled = endSignal(endHandled, 'restart').handled);

  function onVideoEnded(e) {
    if (isMainVideoEvent(e)) onEnd();
  }

  function onVideoPlaying(e) {
    if (!isMainVideoEvent(e)) return;
    errorSkips = 0;
    restartEnd();
    watchPlayer();
  }

  const isLooping = (player) => !!player.querySelector('video')?.loop;

  function onPlayerClass() {
    const ended = isPlayerEnded(watchedPlayer.className, isLooping(watchedPlayer));
    if (ended === playerEnded) return;
    playerEnded = ended;
    if (ended) onEnd();
    else restartEnd();
  }

  // The main player (#movie_player; hover previews have their own id) lives across in-app
  // navigation, but YouTube may create it late or replace it: re-check on every page and play.
  const endObserver = new MutationObserver(onPlayerClass);
  function watchPlayer() {
    const player = document.getElementById('movie_player');
    if (!player || player === watchedPlayer) return;
    endObserver.disconnect();
    watchedPlayer = player;
    playerEnded = isPlayerEnded(player.className, isLooping(player));
    endObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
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
      moveTo(nextIndex(q));
    }
  }

  // A move the user asks for re-arms the error skip.
  // Picking a video that isn't new ends catch-up: from there the list plays straight on.
  function userMove(index) {
    errorSkips = 0;
    const q = readQueue();
    const other = q && index !== q.index && index < q.ids.length;
    if (q?.catchUp && other && !q.newIds?.includes(q.ids[index])) writeQueue({ ...q, catchUp: false });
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
        el('img', { loading: 'lazy', alt: '', width: '96', height: '54', src: thumb(id) }),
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
    loadSource({ source: q.source || 'channel', channelId: q.channelId, playlistId: q.playlistId, kinds: q.kinds, order: q.order })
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
    const key = [q.listId || q.channelId, q.order, (q.kinds || []).join('+'), q.ids.length, q.ids[0]].join('|');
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
    const savedButton = button('', 'Saved lists', openManager);
    savedButton.append(listsIcon());
    if (finished) {
      controls.replaceChildren(el('span', { className: 'ycp-info', text: 'Queue finished' }));
    } else if (q.paused) {
      controls.replaceChildren(
        el('span', { className: 'ycp-info', text: 'Queue paused' }),
        button(`Back to #${q.index + 1}`, `Back to #${q.index + 1}`, () => userMove(q.index)),
        syncButton,
        listButton,
        savedButton,
        stop,
      );
    } else {
      controls.replaceChildren(
        el('span', {
          className: 'ycp-info',
          text: `${q.name || q.channelName} · ${orderLabel(q.order)} · ${q.index + 1} / ${q.ids.length}`,
        }),
        button('◀', 'Previous', () => userMove(q.index - 1), q.index === 0),
        button('▶', 'Next', () => userMove(nextIndex(q))),
        syncButton,
        listButton,
        savedButton,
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
  onPage(watchPlayer);
  document.addEventListener('ended', onVideoEnded, true);
  document.addEventListener('playing', onVideoPlaying, true);
  document.addEventListener('keydown', onListKey, true);
  setInterval(checkPlayerError, 1000);
  setInterval(autoSync, 60 * 1000);
  document.addEventListener('visibilitychange', autoSync);

  // ── saved lists window ──

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const UNDO_MS = 6000;
  let managerEl = null;
  let undo = null;
  let editor = null; // { mode: 'new' | 'edit', id?, draft, text, status, busy }
  // The one question waiting for an answer: { kind: 'restart' | 'remove', id } in a row, or
  // { kind: 'import', lists, skipped, prompt } | { kind: 'removeAll' } in the footer.
  let confirming = null;
  let highlight = new Set();
  const lookedUp = new Set();

  function listsIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M3 10h11v2H3zm0-4h11v2H3zm0 8h7v2H3zm13-1v8l6-4z');
    svg.append(path);
    return svg;
  }

  // opts.draft: start a new list for this source; opts.highlight: list ids to point out.
  function openManager(opts = {}) {
    highlight = new Set(opts.highlight || []);
    editor = opts.draft ? { mode: 'new', draft: { ...opts.draft }, text: '', status: '', busy: false } : null;
    if (!managerEl) {
      const close = el('button', { type: 'button', className: 'ycp-close', title: 'Close', 'aria-label': 'Close', text: '✕', onclick: closeManager });
      const create = el('button', { type: 'button', className: 'ycp-new', text: '＋ New list', onclick: startNewList });
      managerEl = el('div', { id: 'ycp-manager' }, [
        el('div', { className: 'ycp-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ycp-manager-title' }, [
          el('header', {}, [el('h2', { id: 'ycp-manager-title', text: 'Saved lists' }), create, close]),
          el('div', { className: 'ycp-lists' }),
          el('footer'),
        ]),
      ]);
      managerEl.addEventListener('click', (e) => {
        if (e.target === managerEl) closeManager();
      });
      document.body.append(managerEl);
      close.focus();
      fillMissingInfo();
    }
    renderManager();
    if (editor?.draft?.source === 'playlist' && !editor.draft.owner) fillDraftInfo(editor);
    const first = managerEl.querySelector('.ycp-highlight, .ycp-editor');
    if (first) managerEl.querySelector('.ycp-lists').scrollTop = first.offsetTop - 8;
  }

  function closeManager() {
    finishUndo();
    importNote = '';
    confirming = null;
    editor = null;
    highlight = new Set();
    managerEl?.remove();
    managerEl = null;
    currentPanel?.refresh?.();
  }

  function finishUndo() {
    if (!undo) return;
    clearTimeout(undo.timer);
    undo = null;
  }

  function startNewList() {
    editor = { mode: 'new', draft: null, text: '', status: '', busy: false };
    renderManager();
    managerEl.querySelector('.ycp-lists').scrollTop = 0;
    managerEl.querySelector('.ycp-editor input')?.focus();
  }

  function renderManager() {
    if (!managerEl) return;
    const lists = sortLists(readLists());
    const now = Date.now();
    const rows = lists.map((l) => (editor?.mode === 'edit' && editor.id === l.id ? editRow(l, now) : savedRow(l, now)));
    if (undo) rows.unshift(removedRow());
    if (editor?.mode === 'new') rows.unshift(newListForm());
    const empty = el('p', { className: 'ycp-empty', text: 'No saved lists yet. Use ＋ New list, or "Save to lists" on a channel or playlist page.' });
    managerEl.querySelector('.ycp-lists').replaceChildren(...(rows.length ? rows : [empty]));
    managerEl.querySelector('h2').textContent = lists.length ? `Saved lists (${lists.length})` : 'Saved lists';
    const footer = managerEl.querySelector('footer');
    if (confirming?.kind === 'import') {
      const pending = confirming;
      footer.replaceChildren(...confirmControls(pending.prompt, '⤒ Import', () => applyImport(pending)));
    } else if (confirming?.kind === 'removeAll') {
      footer.replaceChildren(...confirmControls(`Remove all ${lists.length} lists? This can't be undone.`, 'Remove all', removeAll));
    } else {
      footer.replaceChildren(
        el('span', { className: 'ycp-saved-status', role: 'status', text: importNote }),
        ...(lists.length ? [el('button', { type: 'button', text: '⤓ Export', title: 'Save all lists to a file', onclick: exportLists })] : []),
        el('button', { type: 'button', text: '⤒ Import', title: 'Add lists from an exported file', onclick: chooseImport }),
        ...(lists.length > 1 ? [el('button', { type: 'button', text: 'Remove all', onclick: () => ask({ kind: 'removeAll' }) })] : []),
      );
    }
    managerEl.querySelector('.ycp-confirm-cancel')?.focus();
  }

  // ── asking before risky actions ──

  function ask(question) {
    confirming = question;
    renderManager();
  }

  function cancelQuestion() {
    confirming = null;
    renderManager();
  }

  // The question, Cancel (focused, so Enter doesn't do the risky thing) and the action.
  function confirmControls(text, label, onYes) {
    return [
      el('span', { className: 'ycp-saved-status ycp-question', role: 'alert', text }),
      el('button', { type: 'button', className: 'ycp-confirm-cancel', text: 'Cancel', onclick: cancelQuestion }),
      el('button', {
        type: 'button',
        className: 'ycp-primary',
        text: label,
        onclick: () => {
          confirming = null;
          onYes();
        },
      }),
    ];
  }

  // ── export / import ──

  let importNote = '';

  function exportLists() {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const blob = new Blob([JSON.stringify(buildExport(readLists(), now.getTime()))], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `youtube-channel-player-lists-${day}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  let importInput = null;

  // One hidden file input kept in the page (Safari won't always open a detached one).
  function chooseImport() {
    if (!importInput) {
      importInput = el('input', { type: 'file', accept: '.json,application/json', hidden: '' });
      importInput.addEventListener('change', () => {
        const file = importInput.files[0];
        importInput.value = '';
        if (file) importFile(file);
      });
      document.body.append(importInput);
    }
    importInput.click();
  }

  // Reads the file, then asks with what it would change (nothing to change: just says so).
  async function importFile(file) {
    importNote = '';
    try {
      const { lists, skipped } = parseExport(await file.text());
      const result = mergeLists(readLists(), lists);
      if (result.added.length || result.updated.length) {
        confirming = { kind: 'import', lists, skipped, prompt: importPrompt(result, skipped, file.name) };
      } else {
        importNote = importSummary(result, skipped);
      }
    } catch (err) {
      log(err);
      importNote = err.userMessage || "Couldn't read that file.";
    }
    if (managerEl) renderManager();
  }

  // Merged again at the moment of the yes: lists may have changed while the question was open.
  function applyImport(pending) {
    const result = mergeLists(readLists(), pending.lists);
    if (writeLists(result.lists)) {
      importNote = importSummary(result, pending.skipped);
      highlight = new Set([...result.added, ...result.updated]);
    } else {
      importNote = "Couldn't save: browser storage is full.";
    }
    renderManager();
  }

  const statusOf = (text) => el('span', { className: 'ycp-saved-status', role: 'status', text: text || '' });

  // Type toggles (channels) and an order toggle, editing `target` in place.
  function selectionControls(target) {
    const row = el('div', { className: 'ycp-editor-row' });
    if (target.source !== 'playlist') {
      for (const kind of KINDS) {
        const b = el('button', { type: 'button', text: KIND_LABEL[kind] });
        b.setAttribute('aria-pressed', String(target.kinds.includes(kind)));
        b.addEventListener('click', () => {
          const on = target.kinds.includes(kind) ? target.kinds.filter((k) => k !== kind) : [...target.kinds, kind];
          target.kinds = KINDS.filter((k) => on.includes(k));
          renderManager();
        });
        row.append(b);
      }
      row.append(el('span', { className: 'ycp-gap' }));
    }
    const flip = { oldest: 'newest', newest: 'oldest', forward: 'reverse', reverse: 'forward' };
    const arrow = { oldest: ' ↑', newest: ' ↓', forward: '', reverse: ' ⇅' };
    const order = el('button', { type: 'button', className: 'ycp-order', text: orderLabel(target.order) + arrow[target.order] });
    order.addEventListener('click', () => {
      target.order = flip[target.order];
      renderManager();
    });
    row.append(order);
    return row;
  }

  const selectionReady = (d) => !!d && (d.source === 'playlist' || d.kinds.length > 0);

  function newListForm() {
    const e = editor;
    const parts = [el('div', { className: 'ycp-editor-title', text: 'New list' })];
    if (!e.draft) {
      const input = el('input', { type: 'text', placeholder: 'Paste a channel or playlist link', 'aria-label': 'Channel or playlist link' });
      input.value = e.text;
      input.addEventListener('input', () => (e.text = input.value));
      input.addEventListener('keydown', (ev) => ev.key === 'Enter' && lookUp());
      input.addEventListener('paste', () => setTimeout(() => {
        e.text = input.value;
        lookUp();
      }, 0));
      const look = el('button', { type: 'button', text: e.busy ? 'Looking up…' : 'Look up', onclick: lookUp });
      look.disabled = e.busy;
      parts.push(el('div', { className: 'ycp-editor-row' }, [input, look]));
    } else {
      const what = e.draft.source === 'playlist' ? `Playlist${e.draft.owner ? ` · by ${e.draft.owner}` : ''}` : 'Channel';
      parts.push(
        el('div', { className: 'ycp-editor-source' }, [
          el('strong', { text: e.draft.name || '…' }),
          el('span', { className: 'ycp-saved-sel', text: what }),
          el('button', {
            type: 'button',
            className: 'ycp-link',
            text: 'Change',
            onclick: () => {
              e.draft = null;
              e.status = '';
              renderManager();
            },
          }),
        ]),
        selectionControls(e.draft),
      );
    }
    const save = el('button', { type: 'button', text: 'Save', onclick: () => saveNew(false) });
    const play = el('button', { type: 'button', className: 'ycp-primary', text: 'Save & play', onclick: () => saveNew(true) });
    save.disabled = play.disabled = !selectionReady(e.draft) || e.busy;
    const cancel = el('button', {
      type: 'button',
      text: 'Cancel',
      onclick: () => {
        editor = null;
        renderManager();
      },
    });
    parts.push(el('div', { className: 'ycp-saved-actions' }, [statusOf(e.status), cancel, save, play]));
    return el('div', { className: 'ycp-saved ycp-editor' }, parts);
  }

  async function lookUp() {
    const e = editor;
    if (!e || e.busy) return;
    const parsed = parseSourceUrl(e.text);
    if (!parsed || parsed.error) {
      e.status = parsed?.error || 'Paste a link to a YouTube channel or playlist.';
      return renderManager();
    }
    e.busy = true;
    e.status = 'Looking up…';
    renderManager();
    try {
      if (parsed.type === 'channel') {
        const channelId = await resolveChannelId(parsed.ref);
        const { name } = await fetchSourceInfo({ type: 'channel', channelId });
        const settings = loadSettings();
        e.draft = { source: 'channel', channelId, name, kinds: settings.kinds.length ? settings.kinds : ['videos'], order: settings.order };
      } else {
        const { name, owner } = await fetchSourceInfo(parsed);
        e.draft = { source: 'playlist', playlistId: parsed.playlistId, name, owner, order: 'forward' };
      }
      e.status = '';
    } catch (err) {
      log(err);
      e.status = err.userMessage || "Couldn't find that channel or playlist.";
    } finally {
      e.busy = false;
      if (editor === e) renderManager();
    }
  }

  // A playlist opened from its page knows its title; fetch the owner (and the proper title).
  async function fillDraftInfo(e) {
    try {
      const { name, owner } = await fetchSourceInfo({ type: 'playlist', playlistId: e.draft.playlistId });
      if (editor !== e || !e.draft) return;
      e.draft = { ...e.draft, name: name || e.draft.name, owner };
      renderManager();
    } catch (err) {
      log(err);
    }
  }

  async function saveNew(play) {
    const e = editor;
    if (!selectionReady(e?.draft)) return;
    const lists = readLists();
    const duplicate = findDuplicate(lists, e.draft);
    if (duplicate) {
      highlight = new Set([duplicate.id]);
      e.status = 'Already saved, highlighted below.';
      return renderManager();
    }
    if (e.draft.source === 'channel') saveSettings({ kinds: e.draft.kinds, order: e.draft.order });
    const now = Date.now();
    const list = createList(e.draft, now, newListId(now, Math.random()));
    writeLists({ ...lists, [list.id]: list });
    highlight = new Set([list.id]);
    if (!play) {
      editor = null;
      return renderManager();
    }
    e.busy = true;
    e.status = 'Loading…';
    renderManager();
    try {
      const found = await startList(list, {
        resume: false,
        onProgress: (n) => {
          const status = managerEl?.querySelector('.ycp-editor .ycp-saved-status');
          if (status) status.textContent = `Loading… ${n}`;
        },
        stillWanted: () => !!managerEl,
      });
      if (found) return closeManager();
      e.status = 'Saved, but there is nothing to play yet.';
    } catch (err) {
      log(err);
      e.status = err.userMessage || "Saved, but couldn't load it. Try Continue.";
    }
    e.busy = false;
    if (editor === e) renderManager();
  }

  function rowHead(l, now) {
    const href = l.source === 'playlist' ? `/playlist?list=${l.playlistId}` : `/channel/${l.channelId}`;
    const by = l.source === 'playlist' && l.owner ? ` · by ${l.owner}` : '';
    return el('div', { className: 'ycp-saved-head' }, [
      el('a', { className: 'ycp-saved-channel', href, text: l.name || l.channelName || l.channelId || l.playlistId, onclick: closeManager }),
      el('span', { className: 'ycp-saved-sel', text: selectionLabel(l) + by }),
      el('span', { className: 'ycp-saved-when', text: relativeTime(l.updatedAt, now) }),
    ]);
  }

  function savedRow(l, now) {
    const status = statusOf('');
    const cont = el('button', { type: 'button', className: 'ycp-primary', text: '▶ Continue' });
    cont.addEventListener('click', () => continueList(l, cont, status));
    const fill = el('div');
    fill.style.width = `${l.total ? Math.round(((l.position || 0) / l.total) * 100) : 0}%`;
    const edit = () => {
      editor = { mode: 'edit', id: l.id, draft: { source: l.source, kinds: [...(l.kinds || [])], order: l.order }, status: '' };
      renderManager();
    };
    return el('div', { className: `ycp-saved${highlight.has(l.id) ? ' ycp-highlight' : ''}` }, [
      rowHead(l, now),
      el('div', { className: 'ycp-saved-body' }, [
        l.lastId
          ? el('img', { loading: 'lazy', alt: '', width: '120', height: '68', src: thumb(l.lastId) })
          : el('div', { className: 'ycp-saved-noimg' }),
        el('div', {}, [
          el('div', { className: 'ycp-saved-title', text: l.lastId ? l.lastTitle || '…' : 'Starts from the beginning' }),
          el('div', { className: 'ycp-bar' }, [fill]),
          el('div', { className: 'ycp-saved-pos', text: l.total ? `${l.position} / ${l.total}` : '' }, [
            ...(newLabel(l) ? [el('span', { className: 'ycp-new-tag', text: newLabel(l) })] : []),
          ]),
        ]),
      ]),
      el('div', { className: 'ycp-saved-actions' }, rowActions(l, status, cont, edit)),
    ]);
  }

  function rowActions(l, status, cont, edit) {
    if (confirming?.id === l.id && confirming.kind === 'restart') {
      return confirmControls('Start over? Back to #1, and seen videos are forgotten.', '↺ Start over', () => {
        writeLists(restartList(readLists(), l.id, Date.now()));
        renderManager();
      });
    }
    if (confirming?.id === l.id && confirming.kind === 'remove') {
      return confirmControls('Remove this list?', '🗑 Remove', () => removeOne(l));
    }
    return [
      status,
      cont,
      el('button', { type: 'button', text: '✎ Edit', onclick: edit }),
      el('button', { type: 'button', text: '↺ Start over', onclick: () => ask({ kind: 'restart', id: l.id }) }),
      el('button', { type: 'button', text: '🗑 Remove', onclick: () => ask({ kind: 'remove', id: l.id }) }),
    ];
  }

  function editRow(l, now) {
    const e = editor;
    const save = el('button', {
      type: 'button',
      className: 'ycp-primary',
      text: 'Save',
      onclick: () => {
        const lists = readLists();
        const clash = findDuplicate(removeList(lists, l.id), { ...l, ...e.draft });
        if (clash) {
          e.status = 'Another saved list already has this selection.';
          highlight = new Set([clash.id]);
          return renderManager();
        }
        if (l.source !== 'playlist') saveSettings({ kinds: e.draft.kinds, order: e.draft.order });
        writeLists(editList(lists, l.id, { kinds: e.draft.kinds, order: e.draft.order }, Date.now()));
        editor = null;
        highlight = new Set([l.id]);
        renderManager();
      },
    });
    save.disabled = !selectionReady(e.draft);
    const cancel = el('button', {
      type: 'button',
      text: 'Cancel',
      onclick: () => {
        editor = null;
        renderManager();
      },
    });
    return el('div', { className: 'ycp-saved ycp-editor' }, [
      rowHead(l, now),
      selectionControls(e.draft),
      el('div', { className: 'ycp-saved-actions' }, [statusOf(e.status), cancel, save]),
    ]);
  }

  async function continueList(l, button, status) {
    button.disabled = true;
    status.textContent = 'Loading…';
    try {
      const found = await startList(l, {
        resume: true,
        onProgress: (n) => (status.textContent = `Loading… ${n}`),
        stillWanted: () => !!managerEl,
      });
      if (found) closeManager();
      else status.textContent = 'Nothing to play';
    } catch (err) {
      log(err);
      status.textContent = err.userMessage || "Couldn't load. Try again.";
    } finally {
      button.disabled = false;
    }
  }

  function removeOne(l) {
    finishUndo();
    const lists = readLists();
    writeLists(removeList(lists, l.id));
    undo = {
      entry: lists[l.id],
      timer: setTimeout(() => {
        undo = null;
        renderManager();
      }, UNDO_MS),
    };
    renderManager();
  }

  function removedRow() {
    const { entry } = undo;
    return el('div', { className: 'ycp-saved ycp-removed' }, [
      el('span', { text: `Removed ${entry.name || entry.channelName || 'list'} · ${selectionLabel(entry)}` }),
      el('button', {
        type: 'button',
        text: 'Undo',
        onclick: () => {
          finishUndo();
          writeLists({ ...readLists(), [entry.id]: entry });
          renderManager();
        },
      }),
    ]);
  }

  function removeAll() {
    finishUndo();
    writeLists({});
    renderManager();
  }

  // Lists carried over from older versions know only the last video: look up its title and channel.
  async function fillMissingInfo() {
    for (const l of sortLists(readLists())) {
      if (!l.lastId || ((l.name || l.channelName) && l.lastTitle) || lookedUp.has(l.id)) continue;
      lookedUp.add(l.id);
      try {
        const info = await fetchVideoInfo(l.lastId);
        const lists = readLists();
        if (!lists[l.id]) continue;
        lists[l.id] = {
          ...lists[l.id],
          name: lists[l.id].name || lists[l.id].channelName || info.channelName,
          lastTitle: lists[l.id].lastTitle || info.title,
        };
        writeLists(lists);
        renderManager();
      } catch (err) {
        log(err);
      }
    }
  }

  function onManagerKey(e) {
    if (e.key !== 'Escape' || !managerEl) return;
    e.stopImmediatePropagation();
    if (confirming) cancelQuestion();
    else closeManager();
  }

  // An icon in YouTube's top bar, next to its own buttons, on every page. YouTube redraws those
  // buttons now and then (dropping ours), so the bar is watched and the icon put back.
  let mastheadObserver = null;

  function ensureMastheadButton() {
    const end = document.querySelector('ytd-masthead #end');
    const host = end?.querySelector('#buttons');
    if (!host) return false;
    if (!host.querySelector('#ycp-lists-button')) {
      const b = el('button', { type: 'button', id: 'ycp-lists-button', title: 'Saved lists', 'aria-label': 'Saved lists', onclick: openManager });
      b.append(listsIcon(), el('span', { className: 'ycp-badge', 'aria-hidden': 'true' }));
      host.prepend(b);
      renderBadge();
    }
    if (!mastheadObserver) {
      mastheadObserver = new MutationObserver(() => {
        if (!document.getElementById('ycp-lists-button')) ensureMastheadButton();
      });
      mastheadObserver.observe(end, { childList: true, subtree: true });
    }
    return true;
  }

  onPage(ensureMastheadButton);
  document.addEventListener('keydown', onManagerKey, true);

  // ── new videos on finished lists ──

  let shownTags = '';

  function renderBadge() {
    const lists = readLists();
    const tags = newTagsKey(lists);
    if (tags !== shownTags) {
      shownTags = tags;
      // Redraw the open window only for a changed tag: a redraw drops a Continue that's loading.
      if (!editor) renderManager();
    }
    const b = document.getElementById('ycp-lists-button');
    if (!b) return;
    const summary = newSummary(lists);
    const badge = b.querySelector('.ycp-badge');
    badge.textContent = badgeText(summary);
    badge.hidden = !badge.textContent;
    b.title = badgeTitle(summary);
    b.setAttribute('aria-label', b.title);
  }

  // Checks finished lists one at a time while the tab is in view. The check time is stored before
  // the request, so other tabs skip that list; a list this tab is playing syncs itself instead.
  let checkingLists = false;

  async function checkFinishedLists() {
    if (checkingLists || document.hidden) return;
    checkingLists = true;
    const tried = new Set(); // storage may refuse the claim: never loop on one list
    try {
      for (;;) {
        const playing = activeListId(readQueue(), location.pathname);
        const l = sortLists(readLists()).find((x) => !tried.has(x.id) && x.id !== playing && dueForCheck(x, Date.now()));
        if (!l || document.hidden) break;
        tried.add(l.id);
        const lists = readLists();
        writeLists({ ...lists, [l.id]: { ...lists[l.id], checkedAt: Date.now() } });
        try {
          const result = await checkList(l);
          writeLists(applyCheck(readLists(), l.id, result, Date.now()));
        } catch (err) {
          log('check failed', l.id, err);
        }
      }
    } finally {
      checkingLists = false;
    }
  }

  window.addEventListener('storage', (e) => {
    if (e.key === LISTS_KEY) renderBadge();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkFinishedLists();
  });

  // ── start ──

  function boot() {
    migrateOldProgress();
    injectStyles();
    let tries = 0;
    const mastheadTimer = setInterval(() => {
      if (ensureMastheadButton() || ++tries > 30) clearInterval(mastheadTimer);
    }, 500);
    document.addEventListener('yt-navigate-finish', runPageHandlers);
    runPageHandlers();
    setTimeout(checkFinishedLists, 5000);
    setInterval(checkFinishedLists, 60 * 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
