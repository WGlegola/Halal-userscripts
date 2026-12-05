'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ycp = require('../youtube-channel-player.user.js');

const page = (ids, token) => ({
  contents: [
    ...ids.map((videoId) => ({ playlistVideoRenderer: { videoId, isPlayable: true } })),
    ...(token ? [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } }] : []),
  ],
});
// Continuation responses carry their items in onResponseReceivedActions, like YouTube's.
const contPage = (ids, token) => ({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: page(ids, token).contents } }] });
const ids = (items) => items.map((it) => it.id);
const MISSING = { alerts: [{ alertRenderer: { type: 'ERROR', text: { runs: [{ text: 'The playlist does not exist.' }] } } }] };

const CHANNEL = {
  VLUUx: page(['a', 'b', 'c'], 'T1'),
  T1: contPage(['d', 'e']),
  VLUULFx: page(['a', 'c']),
  VLUULVx: MISSING,
};

// Installs a fake fetch; `respond(body, url)` returns the JSON for a request or throws.
function fakeFetch(respond) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const json = await respond(body, url);
    if (json && json.__status) return { ok: false, status: json.__status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => json };
  };
  return calls;
}
const serve = (table) => (body) => {
  const key = body.browseId || body.continuation;
  if (!(key in table)) throw new Error('unexpected request ' + key);
  return table[key];
};

test('fetchList follows continuations and reports progress', async () => {
  fakeFetch(serve(CHANNEL));
  const seen = [];
  const items = await ycp.fetchList('UUx', (n) => seen.push(n));
  assert.deepEqual(items.map((it) => it.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(seen, [3, 5]);
});

test('requests go to the InnerTube endpoint without cookies', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => page(['a']) };
  };
  await ycp.fetchList('UUx');
  assert.equal(calls[0].url, 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false');
  assert.equal(calls[0].init.credentials, 'omit');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.browseId, 'VLUUx');
  assert.equal(body.context.client.clientName, 'WEB');
  assert.equal(body.context.client.hl, 'en');
});

test('loadQueue derives shorts as uploads minus videos and lives', async () => {
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(ids(await ycp.loadQueue('UCx', ['shorts'], 'newest')), ['b', 'd', 'e']);
});

test('loadQueue reverses for oldest first', async () => {
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(ids(await ycp.loadQueue('UCx', ['shorts'], 'oldest')), ['e', 'd', 'b']);
});

test('loadQueue keeps videos and lives in upload order', async () => {
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(ids(await ycp.loadQueue('UCx', ['videos', 'lives'], 'newest')), ['a', 'c']);
});

test('loadQueue tags types', async () => {
  fakeFetch(serve(CHANNEL));
  const items = await ycp.loadQueue('UCx', ['videos', 'shorts'], 'newest');
  assert.deepEqual(items.map((it) => it.kind), ['video', 'short', 'video', 'short', 'short']);
});

test('loadQueue returns nothing for a channel without lives', async () => {
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(ids(await ycp.loadQueue('UCx', ['lives'], 'newest')), []);
});

test('loadQueue reports the summed count across lists', async () => {
  fakeFetch(serve(CHANNEL));
  const seen = [];
  await ycp.loadQueue('UCx', ['videos', 'shorts'], 'newest', (n) => seen.push(n));
  assert.equal(seen[seen.length - 1], 7);
});

test('fetchList rejects when a continuation token repeats', async () => {
  fakeFetch((body) => (body.continuation ? { onResponseReceivedActions: [page(['z'], 'SAME')] } : page(['z'], 'SAME')));
  await assert.rejects(ycp.fetchList('UUloop'));
});


test('fetchList retries an incomplete continuation page', async () => {
  let bad = 1;
  fakeFetch((body) => {
    if (!body.continuation) return page(['a'], 'T8');
    return bad-- > 0 ? { responseContext: {} } : contPage(['b']);
  });
  assert.deepEqual((await ycp.fetchList('UUflaky')).map((it) => it.id), ['a', 'b']);
});

// YouTube can hand out a continuation token whose page is empty (seen on a 5-video playlist):
// once a second request confirms it, that is the end of the list, not an error.
test('fetchList treats a continuation that stays empty as the end of the list', async () => {
  const calls = fakeFetch((body) => (body.continuation ? { responseContext: {} } : page(['a'], 'T9')));
  assert.deepEqual((await ycp.fetchList('UUend')).map((it) => it.id), ['a']);
  assert.equal(calls.length, 3);
});

test('fetchList rejects a first page with neither contents nor alerts', async () => {
  fakeFetch(() => ({ responseContext: {} }));
  await assert.rejects(ycp.fetchList('UUempty'));
});

test('fetchList rejects past the page cap with a readable message', async () => {
  let n = 0;
  fakeFetch((body) => (body.continuation ? contPage(['z'], 'T' + ++n) : page(['z'], 'T0')));
  await assert.rejects(ycp.fetchList('UUhuge'), (err) => /too large/i.test(err.userMessage));
});

test('innertube retries a failed request', async () => {
  let n = 0;
  fakeFetch(() => {
    if (n++ === 0) throw new Error('network');
    return page(['a']);
  });
  const json = await ycp.innertube('browse', { browseId: 'VLUUx' });
  assert.deepEqual(json, page(['a']));
});

test('innertube retries a non-OK response', async () => {
  let n = 0;
  fakeFetch(() => (n++ === 0 ? { __status: 500 } : page(['a'])));
  assert.deepEqual(await ycp.innertube('browse', { browseId: 'VLUUx' }), page(['a']));
});

test('innertube gives up after 3 attempts', async () => {
  const calls = fakeFetch(() => {
    throw new Error('network');
  });
  await assert.rejects(ycp.innertube('browse', { browseId: 'VLUUx' }));
  assert.equal(calls.length, 3);
});

test('resolveChannelId returns ids from /channel/ URLs without a request', async () => {
  const calls = fakeFetch(() => assert.fail('no request expected'));
  assert.equal(await ycp.resolveChannelId({ by: 'id', id: 'UCabc' }), 'UCabc');
  assert.equal(calls.length, 0);
});

test('resolveChannelId resolves a handle once and caches it', async () => {
  const calls = fakeFetch((body, url) => {
    assert.match(url, /navigation\/resolve_url/);
    assert.equal(body.url, 'https://www.youtube.com/@x');
    return { endpoint: { browseEndpoint: { browseId: 'UCx' } } };
  });
  assert.equal(await ycp.resolveChannelId({ by: 'path', path: '/@x' }), 'UCx');
  assert.equal(await ycp.resolveChannelId({ by: 'path', path: '/@x' }), 'UCx');
  assert.equal(calls.length, 1);
});

test('resolveChannelId rejects a non-channel result', async () => {
  fakeFetch(() => ({ endpoint: { browseEndpoint: { browseId: 'VLfoo' } } }));
  await assert.rejects(ycp.resolveChannelId({ by: 'path', path: '/@notachannel' }));
});

test('fetchSync reads only first pages when they reach back to the queue', async () => {
  const calls = fakeFetch(serve(CHANNEL));
  const queue = { channelId: 'UCx', kinds: ['videos', 'shorts'], order: 'oldest', ids: ['e', 'd', 'c'], index: 0 };
  const result = await ycp.fetchSync(queue);
  assert.equal(result.mode, 'incremental');
  assert.deepEqual(ids(result.items), ['a', 'b', 'c']);
  assert.equal(calls.some((c) => c.body.continuation), false);
});

test('fetchSync reloads the full list when the first page does not reach the queue', async () => {
  fakeFetch(serve(CHANNEL));
  const queue = { channelId: 'UCx', kinds: ['videos', 'shorts'], order: 'oldest', ids: ['zz'], index: 0 };
  const result = await ycp.fetchSync(queue);
  assert.equal(result.mode, 'full');
  assert.deepEqual(ids(result.items), ['e', 'd', 'c', 'b', 'a']);
});

test('fetchVideoInfo asks the next endpoint for one video', async () => {
  const calls = fakeFetch(() => require('./fixtures/next-video.json'));
  assert.deepEqual(await ycp.fetchVideoInfo('WbM7GP7QoEM'), { title: 'Scientists Said This Wave Was Impossible', channelName: 'Veritasium' });
  assert.match(calls[0].url, /\/next\?/);
  assert.equal(calls[0].body.videoId, 'WbM7GP7QoEM');
});

const PLAYLIST = { VLPLx: page(['a', 'b', 'c'], 'P1'), P1: contPage(['d']) };

test('loadPlaylist reads a playlist in its own order or reversed', async () => {
  fakeFetch(serve(PLAYLIST));
  assert.deepEqual(ids(await ycp.loadPlaylist('PLx', 'forward')), ['a', 'b', 'c', 'd']);
  fakeFetch(serve(PLAYLIST));
  const reversed = await ycp.loadPlaylist('PLx', 'reverse');
  assert.deepEqual(ids(reversed), ['d', 'c', 'b', 'a']);
  assert.equal(reversed[0].kind, null);
});

test('loadSource loads whichever source a saved list has', async () => {
  fakeFetch(serve(PLAYLIST));
  assert.deepEqual(ids(await ycp.loadSource({ source: 'playlist', playlistId: 'PLx', order: 'forward' })), ['a', 'b', 'c', 'd']);
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(ids(await ycp.loadSource({ source: 'channel', channelId: 'UCx', kinds: ['shorts'], order: 'newest' })), ['b', 'd', 'e']);
});

test('fetchSourceInfo names a playlist and its owner', async () => {
  fakeFetch(() => require('./fixtures/playlist-info.json'));
  assert.deepEqual(await ycp.fetchSourceInfo({ type: 'playlist', playlistId: 'PLkahZjV5wKe8w9GC_n2yyhx6Wj-NKzzeE' }), { name: 'Computing', owner: 'Veritasium' });
});

test('fetchSourceInfo names a channel from its uploads list', async () => {
  const calls = fakeFetch(() => ({ contents: {}, metadata: { playlistMetadataRenderer: { title: 'Uploads from Chan' } } }));
  assert.deepEqual(await ycp.fetchSourceInfo({ type: 'channel', channelId: 'UCx' }), { name: 'Chan', owner: '' });
  assert.equal(calls[0].body.browseId, 'VLUUx');
});

test('fetchSourceInfo explains a playlist that cannot be read', async () => {
  fakeFetch(() => MISSING);
  await assert.rejects(ycp.fetchSourceInfo({ type: 'playlist', playlistId: 'PLgone' }), (err) => /private|exist/i.test(err.userMessage));
});

test('fetchSync reloads a playlist in full', async () => {
  fakeFetch(serve(PLAYLIST));
  const result = await ycp.fetchSync({ source: 'playlist', playlistId: 'PLx', order: 'forward', ids: ['a'], index: 0 });
  assert.equal(result.mode, 'full');
  assert.deepEqual(ids(result.items), ['a', 'b', 'c', 'd']);
});

test('checkList takes a baseline of the whole list for a list finished before tracking', async () => {
  fakeFetch(serve(CHANNEL));
  assert.deepEqual(await ycp.checkList({ source: 'channel', channelId: 'UCx', kinds: ['shorts'], order: 'oldest', position: 3, total: 3 }), { baseline: ['e', 'd', 'b'] });
});

test('checkList reads a channel\'s first pages and reports unseen uploads', async () => {
  const calls = fakeFetch(serve(CHANNEL));
  const result = await ycp.checkList({ source: 'channel', channelId: 'UCx', kinds: ['videos'], order: 'oldest', seenIds: ['c'] });
  assert.deepEqual(result, { newIds: ['a'], more: false });
  assert.equal(calls.some((c) => c.body.continuation), false);
});

test('checkList flags more when no first-page upload was seen and the list goes on', async () => {
  fakeFetch(serve(CHANNEL));
  const result = await ycp.checkList({ source: 'channel', channelId: 'UCx', kinds: ['shorts'], order: 'oldest', seenIds: ['zz'] });
  assert.deepEqual(result, { newIds: ['b'], more: true });
});

test('checkList reloads a playlist in full and finds additions anywhere', async () => {
  fakeFetch(serve({ VLPLx: page(['p1', 'p2'], 'P2'), P2: contPage(['p3']) }));
  assert.deepEqual(await ycp.checkList({ source: 'playlist', playlistId: 'PLx', order: 'forward', seenIds: ['p1', 'p3'] }), { newIds: ['p2'], more: false });
});
