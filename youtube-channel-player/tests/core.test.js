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
