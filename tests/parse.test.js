'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { extractPlaylistPage } = require('../youtube-channel-player.user.js');

const fixture = (name) => require(path.join(__dirname, 'fixtures', name));
const ids = (page) => page.items.map((it) => it.id);
const playable = (page) => page.items.map((it) => it.playable);

test('first playlist page yields videos and the continuation token', () => {
  const page = extractPlaylistPage(fixture('playlist-first-page.json'));
  assert.deepEqual(ids(page), ['Cg6ROOBmBOk', 'EAuscabJPAk', 't81DrYDi3As']);
  assert.deepEqual(playable(page), [true, true, true]);
  assert.equal(
    page.continuation,
    '4qmFsgJtEhpWTFVVSG55Zk1xaVJSRzF1LTJNc1NRTGJYQRo0Q0FGNkhsQlVPa05IVVdsRlJFRXpUMVJrUWsxcVRUQk9hMUY1VVZSTk1rOUVadyUzRCUzRJoCGFVVSG55Zk1xaVJSRzF1LTJNc1NRTGJYQQ%3D%3D',
  );
});

test('last continuation page yields its items and no token', () => {
  const page = extractPlaylistPage(fixture('playlist-continuation.json'));
  assert.deepEqual(ids(page), ['DxL2HoqLbyA', '6bgNm9l_3qU']);
  assert.equal(page.continuation, null);
});

test('shorts grid items are read from their reel endpoint', () => {
  const page = extractPlaylistPage(fixture('shorts-page.json'));
  assert.deepEqual(ids(page), ['Cg6ROOBmBOk', 'EAuscabJPAk']);
  assert.deepEqual(playable(page), [true, true]);
  assert.equal(page.continuation, null);
});

test('upcoming and live-now streams are unplayable; stations are skipped', () => {
  const page = extractPlaylistPage(fixture('lives-page.json'));
  assert.deepEqual(ids(page), ['sdqmf-ZuWJ4', 'ROboUHfPUrU', 'OcSLIfTf4uY']);
  assert.deepEqual(playable(page), [false, false, true]);
});

test('a missing playlist yields nothing', () => {
  assert.deepEqual(extractPlaylistPage(fixture('playlist-missing.json')), { items: [], continuation: null });
});

test('legacy playlistVideoRenderer shape is supported', () => {
  const page = extractPlaylistPage({
    contents: [
      { playlistVideoRenderer: { videoId: 'aaaaaaaaaaa', isPlayable: true } },
      { playlistVideoRenderer: { videoId: 'bbbbbbbbbbb', isPlayable: false } },
      { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'TOK' } } } },
    ],
  });
  assert.deepEqual(ids(page), ['aaaaaaaaaaa', 'bbbbbbbbbbb']);
  assert.deepEqual(playable(page), [true, false]);
  assert.equal(page.continuation, 'TOK');
});
