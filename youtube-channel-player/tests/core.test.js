'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../youtube-channel-player.user.js');

test('parseChannelPath recognizes handle pages and their tabs', () => {
  assert.deepEqual(core.parseChannelPath('/@veritasium'), { by: 'path', path: '/@veritasium' });
  assert.deepEqual(core.parseChannelPath('/@veritasium/videos'), { by: 'path', path: '/@veritasium' });
  assert.deepEqual(core.parseChannelPath('/@%D0%9C%D0%B8'), { by: 'path', path: '/@%D0%9C%D0%B8' });
});

test('parseChannelPath reads the id from /channel/ URLs', () => {
  assert.deepEqual(core.parseChannelPath('/channel/UCHnyfMqiRRG1u-2MsSQLbXA/streams'), {
    by: 'id',
    id: 'UCHnyfMqiRRG1u-2MsSQLbXA',
  });
});

test('parseChannelPath recognizes legacy /c/ and /user/ URLs', () => {
  assert.deepEqual(core.parseChannelPath('/c/Veritasium'), { by: 'path', path: '/c/Veritasium' });
  assert.deepEqual(core.parseChannelPath('/user/1veritasium/videos'), { by: 'path', path: '/user/1veritasium' });
});

test('parseChannelPath rejects non-channel pages', () => {
  for (const p of ['/watch', '/shorts/abc', '/feed/subscriptions', '/', '/@']) {
    assert.equal(core.parseChannelPath(p), null, p);
  }
});

test('playlistIdFor builds auto-playlist ids from the channel id', () => {
  const id = 'UCHnyfMqiRRG1u-2MsSQLbXA';
  assert.equal(core.playlistIdFor(id, 'videos'), 'UULFHnyfMqiRRG1u-2MsSQLbXA');
  assert.equal(core.playlistIdFor(id, 'all'), 'UUHnyfMqiRRG1u-2MsSQLbXA');
  assert.equal(core.playlistIdFor(id, 'lives'), 'UULVHnyfMqiRRG1u-2MsSQLbXA');
});

test('planFetch fetches one list for videos-only or lives-only, else all three to tell types apart', () => {
  const cases = [
    [['videos'], ['videos']],
    [['lives'], ['lives']],
    [['shorts'], ['all', 'videos', 'lives']],
    [['videos', 'shorts'], ['all', 'videos', 'lives']],
    [['lives', 'shorts'], ['all', 'videos', 'lives']],
    [['videos', 'lives'], ['all', 'videos', 'lives']],
    [['videos', 'shorts', 'lives'], ['all', 'videos', 'lives']],
  ];
  for (const [kinds, expected] of cases) {
    assert.deepEqual(core.planFetch(kinds), expected, kinds.join('+'));
    assert.deepEqual(core.planFetch([...kinds].reverse()), expected, 'reversed ' + kinds.join('+'));
  }
});

test('planFetch returns null when nothing is selected', () => {
  assert.equal(core.planFetch([]), null);
});

const item = (id, playable = true) => ({ id, playable, title: 'T' + id, duration: null });
const idsOf = (items) => items.map((it) => it.id);
// Uploads a…f: a, c videos; d a past stream; b, e shorts; f an unplayable short.
const [a, b, c, d, e, f] = [item('a'), item('b'), item('c'), item('d'), item('e'), item('f', false)];
const channel = { all: [a, b, c, d, e, f], videos: [a, c], lives: [d] };

test('buildQueue keeps only the selected types, in upload order', () => {
  assert.deepEqual(idsOf(core.buildQueue(channel, ['shorts'], 'newest')), ['b', 'e']);
  assert.deepEqual(idsOf(core.buildQueue(channel, ['videos', 'lives'], 'newest')), ['a', 'c', 'd']);
  assert.deepEqual(idsOf(core.buildQueue(channel, ['videos', 'shorts', 'lives'], 'newest')), ['a', 'b', 'c', 'd', 'e']);
});

test('buildQueue reverses for oldest first', () => {
  assert.deepEqual(idsOf(core.buildQueue(channel, ['shorts'], 'oldest')), ['e', 'b']);
});

test('buildQueue tags each item as video, short or live', () => {
  const kinds = core.buildQueue(channel, ['videos', 'shorts', 'lives'], 'newest').map((it) => it.kind);
  assert.deepEqual(kinds, ['video', 'short', 'video', 'live', 'short']);
  assert.deepEqual(core.buildQueue({ videos: [a, c] }, ['videos'], 'newest').map((it) => it.kind), ['video', 'video']);
  assert.deepEqual(core.buildQueue({ lives: [d] }, ['lives'], 'newest').map((it) => it.kind), ['live']);
});

test('buildQueue keeps titles and drops duplicates', () => {
  const queue = core.buildQueue({ videos: [a, a, c] }, ['videos'], 'newest');
  assert.deepEqual(idsOf(queue), ['a', 'c']);
  assert.deepEqual(queue[0], { id: 'a', playable: true, title: 'Ta', duration: null, kind: 'video' });
});

test('metaFor lines titles, durations and types up with queue ids', () => {
  const items = [{ id: 'a', title: 'A', duration: '1:00', kind: 'video' }, { id: 'b', title: 'B', duration: null, kind: 'short' }];
  assert.deepEqual(core.metaFor(['b', 'zz', 'a'], items), {
    titles: ['B', '', 'A'],
    durations: [null, null, '1:00'],
    types: ['short', null, 'video'],
  });
});

test('progressKey is stable regardless of kind order', () => {
  assert.equal(core.progressKey('UC1', ['videos', 'lives'], 'oldest'), 'ycp:progress:UC1:lives+videos:oldest');
});

test('resumeIndex finds the last played id or starts at 0', () => {
  assert.equal(core.resumeIndex(['a', 'b', 'c'], 'b'), 1);
  assert.equal(core.resumeIndex(['a', 'b', 'c'], 'zz'), 0);
  assert.equal(core.resumeIndex(['a', 'b', 'c'], null), 0);
});

test('isSkippableStatus skips broken videos but never sign-in or bot checks', () => {
  assert.equal(core.isSkippableStatus('ERROR'), true);
  assert.equal(core.isSkippableStatus('UNPLAYABLE'), true);
  for (const s of ['OK', 'LOGIN_REQUIRED', 'AGE_CHECK_REQUIRED', 'CONTENT_CHECK_REQUIRED', 'LIVE_STREAM_OFFLINE', undefined]) {
    assert.equal(core.isSkippableStatus(s), false, String(s));
  }
});

test('nextEndedAt closes the hijack window once the queue has landed or redirected', () => {
  assert.equal(core.nextEndedAt({ action: 'track', index: 1 }, 5000), 0);
  assert.equal(core.nextEndedAt({ action: 'redirect', index: 1 }, 5000), 0);
  assert.equal(core.nextEndedAt({ action: 'pause' }, 5000), 5000);
  assert.equal(core.nextEndedAt({ action: 'none' }, 5000), 5000);
});

test("isPlayerEnded reads YouTube's ended state from the player's classes, never during an ad", () => {
  assert.equal(core.isPlayerEnded('html5-video-player ytp-large-width-mode ended-mode'), true);
  assert.equal(core.isPlayerEnded('ended-mode'), true);
  assert.equal(core.isPlayerEnded('html5-video-player playing-mode'), false);
  assert.equal(core.isPlayerEnded('html5-video-player paused-mode'), false);
  assert.equal(core.isPlayerEnded('html5-video-player ended-mode ad-showing'), false);
  assert.equal(core.isPlayerEnded('html5-video-player not-ended-modes'), false);
  assert.equal(core.isPlayerEnded(''), false);
});

test("isPlayerEnded leaves a looping video alone: jumping to its end doesn't move the queue on", () => {
  assert.equal(core.isPlayerEnded('html5-video-player ended-mode', true), false);
  assert.equal(core.isPlayerEnded('html5-video-player ended-mode', false), true);
});

test('endSignal moves on at the first sign of an end and ignores the rest until the player starts over', () => {
  // Playing to the end: the player switches to ended-mode, then the video fires 'ended'.
  let s = core.endSignal(false, 'end');
  assert.deepEqual(s, { handled: true, advance: true });
  s = core.endSignal(s.handled, 'end');
  assert.deepEqual(s, { handled: true, advance: false });
  // The next video starting over clears it, so its own end counts.
  s = core.endSignal(s.handled, 'restart');
  assert.deepEqual(s, { handled: false, advance: false });
  assert.deepEqual(core.endSignal(s.handled, 'end'), { handled: true, advance: true });
});

test('heldByPlayer trusts the player about which video it holds, when it can say', () => {
  assert.equal(core.heldByPlayer('a', 'a'), true);
  // The old video ending again after the queue moved on (the address already shows the next one).
  assert.equal(core.heldByPlayer('a', 'b'), false);
  // Safari's isolated world can't ask the player.
  assert.equal(core.heldByPlayer(undefined, 'b'), true);
  assert.equal(core.heldByPlayer('', 'b'), true);
});

test('shouldCountError ignores a stale error from the previous video', () => {
  assert.equal(core.shouldCountError('ERROR', 'old', 'new'), false);
  assert.equal(core.shouldCountError('ERROR', 'new', 'new'), true);
  assert.equal(core.shouldCountError('UNPLAYABLE', undefined, 'new'), true);
  assert.equal(core.shouldCountError('LOGIN_REQUIRED', 'new', 'new'), false);
});

test('decideOnWatch', async (t) => {
  const q = { channelId: 'UC1', channelName: 'X', kinds: ['videos'], order: 'oldest', ids: ['a', 'b', 'c'], index: 1, paused: false };
  await t.test('no queue → none', () => assert.deepEqual(core.decideOnWatch(null, 'a', 0, 1000), { action: 'none' }));
  await t.test('queued video → track', () => assert.deepEqual(core.decideOnWatch(q, 'b', 0, 1000), { action: 'track', index: 1 }));
  await t.test('other queue item → track at its index', () =>
    assert.deepEqual(core.decideOnWatch(q, 'a', 0, 1000), { action: 'track', index: 0 }));
  // On "ended" the controller has already advanced queue.index, so a hijack goes back to queue.index.
  await t.test('foreign video right after end → redirect to the current queue item', () =>
    assert.deepEqual(core.decideOnWatch(q, 'x', 5000, 9000), { action: 'redirect', index: 1 }));
  await t.test('another queue item right after an end is a hijack too → redirect', () =>
    assert.deepEqual(core.decideOnWatch(q, 'c', 5000, 6000), { action: 'redirect', index: 1 }));
  await t.test('the expected item right after an end → track', () =>
    assert.deepEqual(core.decideOnWatch(q, 'b', 5000, 6000), { action: 'track', index: 1 }));
  await t.test('redirect works for the last item too', () =>
    assert.deepEqual(core.decideOnWatch({ ...q, index: 2 }, 'x', 5000, 6000), { action: 'redirect', index: 2 }));
  await t.test('foreign video after the 8 s window → pause', () =>
    assert.deepEqual(core.decideOnWatch(q, 'x', 5000, 14000), { action: 'pause' }));
  await t.test('foreign video with no recent end → pause', () =>
    assert.deepEqual(core.decideOnWatch(q, 'x', 0, 1000), { action: 'pause' }));
  await t.test('no video id → none', () => assert.deepEqual(core.decideOnWatch(q, null, 0, 1000), { action: 'none' }));
});

test('miniHidden hides the panel only in fullscreen while YouTube hides its controls', () => {
  assert.equal(core.miniHidden({ fullscreen: true, controlsHidden: true, hovered: false }), true);
  assert.equal(core.miniHidden({ fullscreen: true, controlsHidden: false, hovered: false }), false);
  assert.equal(core.miniHidden({ fullscreen: true, controlsHidden: true, hovered: true }), false);
  assert.equal(core.miniHidden({ fullscreen: false, controlsHidden: true, hovered: false }), false);
});

test('fullscreenPlacement puts the panel just above the player controls', () => {
  assert.deepEqual(core.fullscreenPlacement({ left: 12, top: 1000, width: 1900, height: 60 }, 1080), { left: 12, bottom: 88 });
});

test('fullscreenPlacement gives up on a control bar it cannot place against', () => {
  // Hidden (zero-size) or off-screen bars would push the panel off-screen: keep the default spot.
  assert.equal(core.fullscreenPlacement({ left: 0, top: 0, width: 0, height: 0 }, 1080), null);
  assert.equal(core.fullscreenPlacement({ left: 12, top: 1200, width: 1900, height: 60 }, 1080), null);
  assert.equal(core.fullscreenPlacement({ left: 12, top: 40, width: 1900, height: 60 }, 1080), null);
});

const mk = (ids, index, order) => ({
  channelId: 'UC1', channelName: 'C', kinds: ['videos', 'shorts'], order, index, paused: false,
  ids, titles: ids.map((id) => 'T' + id), durations: ids.map(() => '1:00'), types: ids.map(() => 'video'),
});
const fresh = (ids) => ids.map((id) => ({ id, playable: true, title: 'T' + id, duration: '2:00', kind: 'short' }));

test('applyIncremental appends new uploads at the end for oldest first', () => {
  const { queue, added } = core.applyIncremental(mk(['a', 'b', 'c'], 1, 'oldest'), fresh(['e', 'd', 'c', 'b']));
  assert.equal(added, 2);
  assert.deepEqual(queue.ids, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(queue.index, 1);
  assert.deepEqual(queue.titles.slice(3), ['Td', 'Te']);
  assert.deepEqual(queue.types.slice(3), ['short', 'short']);
  assert.deepEqual(queue.newIds, ['d', 'e']);
});

test('applyIncremental puts new uploads at the top for newest first and keeps the current video', () => {
  const { queue, added } = core.applyIncremental(mk(['c', 'b', 'a'], 1, 'newest'), fresh(['e', 'd', 'c']));
  assert.equal(added, 2);
  assert.deepEqual(queue.ids, ['e', 'd', 'c', 'b', 'a']);
  assert.equal(queue.ids[queue.index], 'b');
});

test('applyIncremental with nothing new leaves the queue as it was', () => {
  const before = mk(['a', 'b'], 0, 'oldest');
  const { queue, added } = core.applyIncremental(before, fresh(['b', 'a']));
  assert.equal(added, 0);
  assert.deepEqual(queue.ids, before.ids);
});

test('needsFullSync only when the first page may not reach back to the queue', () => {
  const q = mk(['a', 'b'], 0, 'oldest');
  assert.equal(core.needsFullSync(q, fresh(['x', 'y']), true), true);
  assert.equal(core.needsFullSync(q, fresh(['x', 'b']), true), false);
  assert.equal(core.needsFullSync(q, fresh(['x', 'y']), false), false);
});

test('rebaseQueue swaps in a full list and keeps the current video', () => {
  const { queue, added } = core.rebaseQueue(mk(['a', 'b', 'c'], 1, 'oldest'), fresh(['a', 'b', 'c', 'd']));
  assert.equal(added, 1);
  assert.deepEqual(queue.ids, ['a', 'b', 'c', 'd']);
  assert.equal(queue.index, 1);
  assert.deepEqual(queue.newIds, ['d']);
  assert.deepEqual(queue.titles, ['Ta', 'Tb', 'Tc', 'Td']);
});

test('rebaseQueue stays at the same position when the current video was deleted', () => {
  const { queue } = core.rebaseQueue(mk(['a', 'b', 'c'], 1, 'oldest'), fresh(['a', 'c', 'd']));
  assert.equal(queue.ids[queue.index], 'c');
});

test('listId identifies a channel + selection regardless of kind order', () => {
  assert.equal(core.listId('UC1', ['videos', 'lives'], 'oldest'), 'UC1:lives+videos:oldest');
});

const playing = { channelId: 'UC1', channelName: 'Chan', kinds: ['videos'], order: 'oldest', ids: ['a', 'b', 'c'], titles: ['A', 'B', 'C'], index: 1 };

test('recordProgress creates a saved list from the playing queue', () => {
  const lists = core.recordProgress({}, playing, 1000);
  assert.deepEqual(lists['UC1:videos:oldest'], {
    id: 'UC1:videos:oldest', source: 'channel', name: 'Chan', channelId: 'UC1', kinds: ['videos'], order: 'oldest',
    lastId: 'b', lastTitle: 'B', position: 2, total: 3, createdAt: 1000, updatedAt: 1000,
  });
});

test('recordProgress keeps the creation time and other lists', () => {
  const first = core.recordProgress({ other: { id: 'other' } }, playing, 1000);
  const later = core.recordProgress(first, { ...playing, index: 2 }, 5000);
  assert.equal(later['UC1:videos:oldest'].createdAt, 1000);
  assert.equal(later['UC1:videos:oldest'].updatedAt, 5000);
  assert.equal(later['UC1:videos:oldest'].lastId, 'c');
  assert.deepEqual(later.other, { id: 'other' });
});

test('migrateProgress turns old progress keys into saved lists without overwriting', () => {
  const { lists, migrated } = core.migrateProgress({ 'UC2:videos:newest': { id: 'UC2:videos:newest', lastId: 'keep' } }, [
    ['ycp:progress:UC1:lives+videos:oldest', 'v1'],
    ['ycp:progress:UC2:videos:newest', 'v2'],
    ['ycp:settings', '{}'],
  ]);
  assert.deepEqual(migrated, ['ycp:progress:UC1:lives+videos:oldest', 'ycp:progress:UC2:videos:newest']);
  assert.deepEqual(lists['UC1:lives+videos:oldest'], {
    id: 'UC1:lives+videos:oldest', channelId: 'UC1', channelName: '', kinds: ['lives', 'videos'], order: 'oldest',
    lastId: 'v1', lastTitle: '', position: null, total: null, createdAt: 0, updatedAt: 0,
  });
  assert.equal(lists['UC2:videos:newest'].lastId, 'keep');
});

test('sortLists puts the most recently watched first', () => {
  const sorted = core.sortLists({ a: { id: 'a', updatedAt: 1 }, b: { id: 'b', updatedAt: 3 }, c: { id: 'c', updatedAt: 2 } });
  assert.deepEqual(sorted.map((l) => l.id), ['b', 'c', 'a']);
});

test('restartList moves a saved list back to its first item', () => {
  const lists = core.restartList(core.recordProgress({}, playing, 1000), 'UC1:videos:oldest', 2000);
  assert.equal(lists['UC1:videos:oldest'].lastId, null);
  assert.equal(lists['UC1:videos:oldest'].position, 1);
  assert.equal(lists['UC1:videos:oldest'].updatedAt, 2000);
});

test('kindsLabel names a selection', () => {
  assert.equal(core.kindsLabel(['lives', 'videos']), 'Videos + Lives');
  assert.equal(core.kindsLabel(['shorts']), 'Shorts');
});

test('relativeTime says how long ago, roughly', () => {
  const now = Date.UTC(2026, 11, 5);
  const ago = (ms) => core.relativeTime(now - ms, now);
  assert.equal(ago(20 * 1000), 'just now');
  assert.equal(ago(5 * 60 * 1000), '5 min ago');
  assert.equal(ago(2 * 3600 * 1000), '2 h ago');
  assert.equal(ago(3 * 86400 * 1000), '3 days ago');
  assert.equal(ago(1 * 86400 * 1000), '1 day ago');
  assert.equal(ago(21 * 86400 * 1000), '3 weeks ago');
  assert.equal(ago(70 * 86400 * 1000), '2 months ago');
  assert.equal(ago(800 * 86400 * 1000), '2 years ago');
  assert.equal(core.relativeTime(0, now), '');
});

test('parseVideoInfo reads title and channel name from a video details response', () => {
  assert.deepEqual(core.parseVideoInfo(require('./fixtures/next-video.json')), {
    title: 'Scientists Said This Wave Was Impossible',
    channelName: 'Veritasium',
  });
  assert.deepEqual(core.parseVideoInfo({}), { title: '', channelName: '' });
});

test('removeList drops one saved list and keeps the rest', () => {
  assert.deepEqual(core.removeList({ a: { id: 'a' }, b: { id: 'b' } }, 'a'), { b: { id: 'b' } });
});
