'use strict';
// Network check against real YouTube. Run with: YCP_LIVE=1 node --test tests/live.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const ycp = require('../youtube-channel-player.user.js');

const skip = !process.env.YCP_LIVE;
const idsOf = (items) => items.map((it) => it.id);
const VERITASIUM = 'UCHnyfMqiRRG1u-2MsSQLbXA';

test('resolves a handle to its channel id', { skip }, async () => {
  assert.equal(await ycp.resolveChannelId({ by: 'path', path: '/@veritasium' }), VERITASIUM);
});

test('builds full videos and shorts lists in both orders', { skip, timeout: 240000 }, async () => {
  const videos = idsOf(await ycp.loadQueue(VERITASIUM, ['videos'], 'newest'));
  assert.ok(videos.length >= 455, `videos: ${videos.length}`);

  const shorts = idsOf(await ycp.loadQueue(VERITASIUM, ['shorts'], 'newest'));
  assert.ok(shorts.length >= 100, `shorts: ${shorts.length}`);
  const videoSet = new Set(videos);
  assert.equal(shorts.filter((id) => videoSet.has(id)).length, 0);

  const oldest = idsOf(await ycp.loadQueue(VERITASIUM, ['videos'], 'oldest'));
  assert.deepEqual(oldest, [...videos].reverse());
});
