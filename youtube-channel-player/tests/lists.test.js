'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../youtube-channel-player.user.js');

test('parseSourceUrl reads channel links in every form', () => {
  const channel = (ref) => ({ type: 'channel', ref });
  assert.deepEqual(core.parseSourceUrl('https://www.youtube.com/@veritasium/videos'), channel({ by: 'path', path: '/@veritasium' }));
  assert.deepEqual(core.parseSourceUrl('youtube.com/@NASA'), channel({ by: 'path', path: '/@NASA' }));
  assert.deepEqual(core.parseSourceUrl('@NASA'), channel({ by: 'path', path: '/@NASA' }));
  assert.deepEqual(core.parseSourceUrl(' https://m.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA '), channel({ by: 'id', id: 'UCHnyfMqiRRG1u-2MsSQLbXA' }));
  assert.deepEqual(core.parseSourceUrl('UCHnyfMqiRRG1u-2MsSQLbXA'), channel({ by: 'id', id: 'UCHnyfMqiRRG1u-2MsSQLbXA' }));
  assert.deepEqual(core.parseSourceUrl('https://www.youtube.com/c/Veritasium'), channel({ by: 'path', path: '/c/Veritasium' }));
});

test('parseSourceUrl reads playlist links and ids', () => {
  const playlist = (playlistId) => ({ type: 'playlist', playlistId });
  assert.deepEqual(core.parseSourceUrl('https://www.youtube.com/playlist?list=PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE'), playlist('PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE'));
  assert.deepEqual(core.parseSourceUrl('https://www.youtube.com/watch?v=AaZ_RSt0KP8&list=PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE&index=2'), playlist('PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE'));
  assert.deepEqual(core.parseSourceUrl('PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE'), playlist('PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE'));
  assert.deepEqual(core.parseSourceUrl('https://music.youtube.com/playlist?list=OLAK5uy_abcdefghijklmnop'), playlist('OLAK5uy_abcdefghijklmnop'));
});

test('parseSourceUrl refuses mixes and private lists, ignores other text', () => {
  assert.ok(core.parseSourceUrl('https://www.youtube.com/watch?v=AaZ_RSt0KP8&list=RDAaZ_RSt0KP8').error);
  assert.ok(core.parseSourceUrl('https://www.youtube.com/playlist?list=WL').error);
  assert.ok(core.parseSourceUrl('https://www.youtube.com/playlist?list=LL').error);
  assert.equal(core.parseSourceUrl('hello'), null);
  assert.equal(core.parseSourceUrl('https://www.youtube.com/watch?v=AaZ_RSt0KP8'), null);
  assert.equal(core.parseSourceUrl(''), null);
});

test('newListId is unique-ish and stable for the same input', () => {
  assert.equal(core.newListId(1000, 0.5), core.newListId(1000, 0.5));
  assert.notEqual(core.newListId(1000, 0.5), core.newListId(1000, 0.6));
  assert.match(core.newListId(1000, 0.5), /^l[0-9a-z]+$/);
});

test('normalizeLists gives old entries a source and a name', () => {
  const lists = core.normalizeLists({ old: { id: 'old', channelId: 'UC1', channelName: 'Chan', kinds: ['videos'], order: 'oldest' } });
  assert.equal(lists.old.source, 'channel');
  assert.equal(lists.old.name, 'Chan');
});

const channelDraft = { source: 'channel', channelId: 'UC1', name: 'Chan', kinds: ['videos', 'shorts'], order: 'oldest' };
const playlistDraft = { source: 'playlist', playlistId: 'PL1', name: 'Computing', owner: 'Veritasium', order: 'forward' };

test('createList makes an entry that has not been played yet', () => {
  assert.deepEqual(core.createList(channelDraft, 5000, 'lx'), {
    id: 'lx', source: 'channel', channelId: 'UC1', name: 'Chan', kinds: ['videos', 'shorts'], order: 'oldest',
    lastId: null, lastTitle: '', position: null, total: null, createdAt: 5000, updatedAt: 5000,
  });
  const p = core.createList(playlistDraft, 5000, 'ly');
  assert.equal(p.playlistId, 'PL1');
  assert.equal(p.owner, 'Veritasium');
  assert.equal('kinds' in p, false);
});

test('editList changes types and order but keeps the last video', () => {
  const lists = { lx: { ...core.createList(channelDraft, 5000, 'lx'), lastId: 'v9', position: 9, total: 20 } };
  const edited = core.editList(lists, 'lx', { kinds: ['videos'], order: 'newest' }, 7000).lx;
  assert.deepEqual(edited.kinds, ['videos']);
  assert.equal(edited.order, 'newest');
  assert.equal(edited.lastId, 'v9');
  assert.equal(edited.position, null);
  assert.equal(edited.total, null);
  assert.equal(edited.updatedAt, 7000);
});

test('findDuplicate spots the same source and selection only', () => {
  const lists = { lx: core.createList(channelDraft, 1, 'lx'), ly: core.createList(playlistDraft, 1, 'ly') };
  assert.equal(core.findDuplicate(lists, { ...channelDraft, kinds: ['shorts', 'videos'] }).id, 'lx');
  assert.equal(core.findDuplicate(lists, { ...channelDraft, order: 'newest' }), null);
  assert.equal(core.findDuplicate(lists, { ...playlistDraft }).id, 'ly');
  assert.equal(core.findDuplicate(lists, { ...playlistDraft, order: 'reverse' }), null);
});

test('listsFor finds a source\'s lists, most recent first', () => {
  const lists = {
    a: { ...core.createList(channelDraft, 1, 'a'), updatedAt: 1 },
    b: { ...core.createList({ ...channelDraft, order: 'newest' }, 1, 'b'), updatedAt: 3 },
    c: { ...core.createList(playlistDraft, 1, 'c'), updatedAt: 2 },
  };
  assert.deepEqual(core.listsFor(lists, { channelId: 'UC1' }).map((l) => l.id), ['b', 'a']);
  assert.deepEqual(core.listsFor(lists, { playlistId: 'PL1' }).map((l) => l.id), ['c']);
});

test('order and selection labels', () => {
  assert.equal(core.orderLabel('oldest'), 'Oldest first');
  assert.equal(core.orderLabel('forward'), 'Playlist order');
  assert.equal(core.orderLabel('reverse'), 'Reversed');
  assert.equal(core.selectionLabel(core.createList(channelDraft, 1, 'x')), 'Videos + Shorts · Oldest first');
  assert.equal(core.selectionLabel(core.createList(playlistDraft, 1, 'y')), 'Playlist · Playlist order');
});

test('buildPlaylistQueue keeps playlist order, drops unplayable and repeats, reverses on request', () => {
  const it = (id, playable = true) => ({ id, playable, title: id, duration: '1:00' });
  const items = [it('a'), it('b', false), it('c'), it('a')];
  assert.deepEqual(core.buildPlaylistQueue(items, 'forward').map((x) => x.id), ['a', 'c']);
  assert.deepEqual(core.buildPlaylistQueue(items, 'reverse').map((x) => x.id), ['c', 'a']);
  assert.equal(core.buildPlaylistQueue(items, 'forward')[0].kind, null);
});

test('parsePlaylistInfo reads a playlist\'s title and owner', () => {
  assert.deepEqual(core.parsePlaylistInfo(require('./fixtures/playlist-info.json')), { title: 'Computing', owner: 'Veritasium' });
  assert.deepEqual(core.parsePlaylistInfo({}), { title: '', owner: '' });
});

test('channelNameFromUploads strips the uploads prefix', () => {
  assert.equal(core.channelNameFromUploads('Uploads from Veritasium'), 'Veritasium');
  assert.equal(core.channelNameFromUploads('Something else'), 'Something else');
});

test('recordProgress writes to the queue\'s own list and keeps playlist details', () => {
  const queue = { listId: 'ly', source: 'playlist', playlistId: 'PL1', name: 'Computing', owner: 'Veritasium', order: 'forward', ids: ['a', 'b'], titles: ['A', 'B'], index: 1 };
  const lists = core.recordProgress({ ly: core.createList(playlistDraft, 1, 'ly') }, queue, 9000);
  assert.equal(lists.ly.lastId, 'b');
  assert.equal(lists.ly.position, 2);
  assert.equal(lists.ly.total, 2);
  assert.equal(lists.ly.createdAt, 1);
  assert.equal(lists.ly.source, 'playlist');
  assert.equal(lists.ly.owner, 'Veritasium');
});

// ── new videos on finished lists ──

const q = (over) => ({ listId: 'l1', source: 'channel', channelId: 'UC1', kinds: ['videos'], order: 'oldest', ids: ['a', 'b', 'c'], titles: ['A', 'B', 'C'], index: 0, ...over });

test('recordProgress marks a list finished on its last item, leaving unplayed new ones unseen', () => {
  const l = core.recordProgress({}, q({ ids: ['n', 'a', 'b', 'c'], titles: [], newIds: ['n'], index: 3 }), 1).l1;
  assert.deepEqual(l.seenIds, ['a', 'b', 'c']);
  assert.equal(core.recordProgress({}, q({ index: 1 }), 1).l1.seenIds, undefined);
});

test('recordProgress adds each played video to a finished list and clears its new tag', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a'], newIds: ['b', 'c'], newMore: true } };
  const l = core.recordProgress(lists, q({ index: 1 }), 5).l1;
  assert.deepEqual(l.seenIds, ['a', 'b']);
  assert.deepEqual(l.newIds, []);
  assert.equal(l.newMore, false);
});

test('restartList and a type change forget what was seen; an order change keeps it', () => {
  const lists = { l1: { id: 'l1', source: 'channel', kinds: ['videos'], order: 'oldest', seenIds: ['a'], newIds: ['b'], newMore: false, checkedAt: 9 } };
  const restarted = core.restartList(lists, 'l1', 10).l1;
  assert.equal(restarted.seenIds, undefined);
  assert.equal(restarted.newIds, undefined);
  assert.equal(restarted.checkedAt, undefined);
  assert.equal(core.editList(lists, 'l1', { kinds: ['shorts'], order: 'oldest' }, 10).l1.seenIds, undefined);
  assert.deepEqual(core.editList(lists, 'l1', { kinds: ['videos'], order: 'newest' }, 10).l1.seenIds, ['a']);
});

test('isFinished and dueForCheck', () => {
  assert.equal(core.isFinished({ seenIds: [] }), true);
  assert.equal(core.isFinished({ position: 5, total: 5 }), true);
  assert.equal(core.isFinished({ position: 4, total: 5 }), false);
  assert.equal(core.isFinished({ position: null, total: null }), false);
  assert.equal(core.dueForCheck({ seenIds: [], checkedAt: 0 }, core.CHECK_MS), true);
  assert.equal(core.dueForCheck({ seenIds: [], checkedAt: 1 }, core.CHECK_MS), false);
  assert.equal(core.dueForCheck({ position: 1, total: 5 }, 1e13), false);
});

test('findNew keeps list order', () => {
  assert.deepEqual(core.findNew(['b'], ['a', 'b', 'c']), ['a', 'c']);
});

test('applyCheck records a baseline without flagging anything', () => {
  const lists = { l1: { id: 'l1', position: 3, total: 3 } };
  const l = core.applyCheck(lists, 'l1', { baseline: ['a', 'b', 'c'] }, 7).l1;
  assert.deepEqual(l.seenIds, ['a', 'b', 'c']);
  assert.deepEqual(l.newIds, []);
  assert.equal(l.checkedAt, 7);
});

test('applyCheck stores new ids, minus any seen meanwhile', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a', 'd'] } };
  const l = core.applyCheck(lists, 'l1', { newIds: ['d', 'e'], more: false }, 7).l1;
  assert.deepEqual(l.newIds, ['e']);
  assert.equal(l.newMore, false);
});

test('applyCheck drops results for a list removed or restarted meanwhile', () => {
  assert.deepEqual(core.applyCheck({}, 'l1', { newIds: ['x'], more: false }, 7), {});
  const restarted = { l1: { id: 'l1', position: 1, total: 3 } };
  assert.equal(core.applyCheck(restarted, 'l1', { newIds: ['x'], more: false }, 7).l1.newIds, undefined);
  assert.equal(core.applyCheck(restarted, 'l1', { baseline: ['x'] }, 7).l1.seenIds, undefined);
});

test('newSummary, badge and row labels', () => {
  const lists = { a: { newIds: ['1', '2'] }, b: { newIds: [] }, c: { newIds: ['3'], newMore: true }, d: {} };
  const s = core.newSummary(lists);
  assert.deepEqual(s, { videos: 3, lists: 2 });
  assert.equal(core.badgeText(s), '3');
  assert.equal(core.badgeText({ videos: 12, lists: 1 }), '9+');
  assert.equal(core.badgeText({ videos: 0, lists: 0 }), '');
  assert.equal(core.badgeTitle(s), 'Saved lists — 3 new videos in 2 lists');
  assert.equal(core.badgeTitle({ videos: 1, lists: 1 }), 'Saved lists — 1 new video in 1 list');
  assert.equal(core.badgeTitle({ videos: 0, lists: 0 }), 'Saved lists');
  assert.equal(core.newLabel(lists.a), '2 new');
  assert.equal(core.newLabel(lists.c), '1+ new');
  assert.equal(core.newLabel(lists.b), '');
});

test('resumePlan starts a finished list at its first new video', () => {
  assert.deepEqual(core.resumePlan(['n1', 'n2', 'a', 'b'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 0, newIds: ['n1', 'n2'], catchUp: true });
  assert.deepEqual(core.resumePlan(['a', 'b', 'n'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 2, newIds: ['n'], catchUp: true });
  assert.deepEqual(core.resumePlan(['a', 'b'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 1, newIds: [], catchUp: false });
  assert.deepEqual(core.resumePlan(['a', 'b'], { lastId: 'a' }), { index: 0, newIds: [], catchUp: false });
});

test('nextIndex: plain queues step on, catch-up visits only unplayed new videos', () => {
  assert.equal(core.nextIndex({ ids: ['a', 'b'], index: 0 }), 1);
  const up = { ids: ['n1', 'n2', 'a', 'b'], index: 0, newIds: ['n2'], catchUp: true };
  assert.equal(core.nextIndex(up), 1);
  assert.equal(core.nextIndex({ ...up, index: 1, newIds: [] }), 4);
  // a sync during catch-up can put new ones above (newest first)
  assert.equal(core.nextIndex({ ids: ['n0', 'n1', 'a'], index: 1, newIds: ['n0'], catchUp: true }), 0);
});

test('recordProgress keeps a catch-up list finished at its end', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a', 'b'] } };
  const queue = q({ ids: ['n1', 'n2', 'a', 'b'], titles: ['N1', 'N2', 'A', 'B'], index: 1, newIds: [], catchUp: true, order: 'newest' });
  const l = core.recordProgress(lists, queue, 5).l1;
  assert.equal(l.position, 4);
  assert.equal(l.total, 4);
  assert.equal(l.lastId, 'b');
  assert.equal(l.lastTitle, 'B');
  assert.deepEqual(l.seenIds, ['a', 'b', 'n2']);
  assert.deepEqual(core.resumePlan(queue.ids, { ...l, seenIds: [...l.seenIds, 'n1'] }), { index: 3, newIds: [], catchUp: false });
});

test('recordProgress puts off the next check of a finished list being played', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a'], checkedAt: 1 } };
  assert.equal(core.recordProgress(lists, q({ index: 1 }), 5000).l1.checkedAt, 5000);
  assert.equal(core.recordProgress({}, q({ index: 1 }), 5000).l1.checkedAt, undefined);
});

test('activeListId: only a running queue on a watch page keeps its list out of checks', () => {
  assert.equal(core.activeListId({ listId: 'l1', paused: false }, '/watch'), 'l1');
  assert.equal(core.activeListId({ listId: 'l1', paused: true }, '/watch'), null);
  assert.equal(core.activeListId({ listId: 'l1', paused: false }, '/@veritasium'), null);
  assert.equal(core.activeListId(null, '/watch'), null);
});

test('newTagsKey changes only when a list\'s new tag does', () => {
  const lists = { a: { id: 'a', newIds: ['1'], position: 3 }, b: { id: 'b' } };
  const key = core.newTagsKey(lists);
  assert.equal(core.newTagsKey({ ...lists, a: { ...lists.a, position: 4, checkedAt: 9 } }), key);
  assert.notEqual(core.newTagsKey({ ...lists, a: { ...lists.a, newIds: ['1', '2'] } }), key);
  assert.notEqual(core.newTagsKey({ ...lists, b: { id: 'b', newIds: ['x'] } }), key);
});

// ── export / import ──

const chan = (over) => ({ id: 'c1', source: 'channel', channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA', name: 'Veritasium', kinds: ['videos'], order: 'oldest', lastId: 'AaZ_RSt0KP8', lastTitle: 'T', position: 3, total: 9, createdAt: 10, updatedAt: 100, ...over });
const plist = (over) => ({ id: 'p1', source: 'playlist', playlistId: 'PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE', name: 'Computing', owner: 'Veritasium', order: 'forward', lastId: null, lastTitle: '', position: null, total: null, createdAt: 10, updatedAt: 100, ...over });
const V = (n) => `vid${String(n).padStart(8, '0')}`; // 11-character video ids

test('an export reads back as the same lists', () => {
  const lists = { c1: chan({ seenIds: [V(1), V(2)], newIds: [V(3)], newMore: false, checkedAt: 50 }), p1: plist() };
  const text = JSON.stringify(core.buildExport(lists, 777));
  assert.equal(JSON.parse(text).app, 'youtube-channel-player');
  assert.equal(JSON.parse(text).exportedAt, 777);
  assert.deepEqual(core.parseExport(text), { lists, skipped: 0 });
});

test('parseExport refuses what is not an export', () => {
  for (const text of ['', 'nope', '{}', '{"app":"other","lists":{}}', '{"app":"youtube-channel-player","lists":[]}']) {
    assert.throws(() => core.parseExport(text), (err) => /isn't a YouTube Channel Player export/.test(err.userMessage), text);
  }
});

test('parseExport skips malformed lists and drops unknown or bad fields', () => {
  const text = JSON.stringify({
    app: 'youtube-channel-player',
    version: 1,
    lists: {
      ok: chan({ id: 'ok', extra: 'x', lastId: 'javascript:alert(1)', seenIds: [V(1), 5, 'bad id'] }),
      old: { id: 'old', channelId: 'UCHnyfMqiRRG1u-2MsSQLbXA', channelName: 'Old', kinds: ['videos'], order: 'newest', lastId: null, position: null, total: null, createdAt: 0, updatedAt: 0 },
      badChannel: chan({ id: 'badChannel', channelId: '/evil' }),
      badKinds: chan({ id: 'badKinds', kinds: ['cats'] }),
      badOrder: plist({ id: 'badOrder', order: 'oldest' }),
      notObject: 'x',
    },
  });
  const { lists, skipped } = core.parseExport(text);
  assert.equal(skipped, 4);
  assert.deepEqual(Object.keys(lists).sort(), ['ok', 'old']);
  assert.equal('extra' in lists.ok, false);
  assert.equal(lists.ok.lastId, null);
  assert.deepEqual(lists.ok.seenIds, [V(1)]);
  assert.equal(lists.old.source, 'channel');
  assert.equal(lists.old.name, 'Old');
});

test('mergeLists adds lists it does not have and never removes any', () => {
  const { lists, added, updated } = core.mergeLists({ c1: chan() }, { p1: plist() });
  assert.deepEqual(Object.keys(lists).sort(), ['c1', 'p1']);
  assert.deepEqual(added, ['p1']);
  assert.deepEqual(updated, []);
});

test('mergeLists keeps the copy with the later activity', () => {
  const later = chan({ lastId: 'BBBBBBBBBBB', position: 7, updatedAt: 200, createdAt: 50 });
  const r1 = core.mergeLists({ c1: chan() }, { c1: later });
  assert.equal(r1.lists.c1.position, 7);
  assert.deepEqual(r1.updated, ['c1']);
  const r2 = core.mergeLists({ c1: later }, { c1: chan() });
  assert.equal(r2.lists.c1.position, 7);
  assert.deepEqual(r2.updated, []);
});

test('mergeLists combines what was seen on finished lists with the same selection', () => {
  const here = chan({ seenIds: [V(1), V(2)], newIds: [V(3), V(4)], updatedAt: 300 });
  const there = chan({ seenIds: [V(1), V(3)], updatedAt: 200 });
  const { lists, updated } = core.mergeLists({ c1: here }, { c1: there });
  assert.deepEqual(lists.c1.seenIds, [V(1), V(2), V(3)]);
  assert.deepEqual(lists.c1.newIds, [V(4)]);
  assert.deepEqual(updated, ['c1']);
  const restarted = chan({ updatedAt: 400 });
  assert.equal(core.mergeLists({ c1: here }, { c1: restarted }).lists.c1.seenIds, undefined);
});

test('mergeLists joins the same channel and selection saved separately in two browsers', () => {
  const { lists, added, updated } = core.mergeLists({ c1: chan() }, { lzz: chan({ id: 'lzz', position: 8, updatedAt: 500 }) });
  assert.deepEqual(Object.keys(lists), ['c1']);
  assert.equal(lists.c1.id, 'c1');
  assert.equal(lists.c1.position, 8);
  assert.deepEqual(added, []);
  assert.deepEqual(updated, ['c1']);
});

test('importSummary says what an import did', () => {
  assert.equal(core.importSummary({ added: ['a'], updated: ['b', 'c'] }, 0), 'Imported: 1 added, 2 updated');
  assert.equal(core.importSummary({ added: [], updated: [] }, 0), 'Already up to date');
  assert.equal(core.importSummary({ added: [], updated: [] }, 2), 'Already up to date (2 skipped)');
  assert.equal(core.importSummary({ added: ['a'], updated: [] }, 1), 'Imported: 1 added, 0 updated (1 skipped)');
});

test('importPrompt asks with what an import would do', () => {
  assert.equal(core.importPrompt({ added: ['a'], updated: ['b', 'c'] }, 0, 'lists.json'), 'Import lists.json? 1 to add, 2 to update');
  assert.equal(core.importPrompt({ added: [], updated: ['b'] }, 2, 'x.json'), 'Import x.json? 0 to add, 1 to update (2 skipped)');
});
