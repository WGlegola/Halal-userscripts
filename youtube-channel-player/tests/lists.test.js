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
