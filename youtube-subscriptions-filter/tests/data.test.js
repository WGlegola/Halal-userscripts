'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('../youtube-subscriptions-filter.user.js');

// Hand-made fixtures with fake channels: nothing here comes from a real account.
const load = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));

test('collectChannels finds channels and the continuation anywhere in the tree', () => {
  const r = core.collectChannels(load('channels-first.json'));
  assert.deepEqual(r.channels.map((c) => c.handle), ['@beta', '@alphał']);
  assert.deepEqual(r.channels[0], { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', handle: '@beta', name: 'Beta Channel' });
  assert.equal(r.continuation, 'TOKEN1');
  assert.deepEqual(core.collectChannels({}), { channels: [], continuation: null });
});

test('loadSubscriptions follows continuations, dedupes and sorts by name', async () => {
  const bodies = [];
  const pages = [load('channels-first.json'), load('channels-next.json')];
  const list = await core.loadSubscriptions(async (b) => (bodies.push(b), pages.shift()));
  assert.deepEqual(bodies, [{ browseId: 'FEchannels' }, { continuation: 'TOKEN1' }]);
  assert.deepEqual(list.map((c) => c.name), ['alpha channel', 'Beta Channel', 'Gamma']);
});

test('loadSubscriptions stops when a continuation token repeats', async () => {
  let calls = 0;
  await core.loadSubscriptions(async () => (calls++, load('channels-first.json')));
  assert.equal(calls, 2);
});

test('loadSubscriptions passes request errors to the caller', async () => {
  await assert.rejects(core.loadSubscriptions(async () => { throw new Error('HTTP 401'); }), /HTTP 401/);
});

test('sapisidHash formats YouTube’s auth header', async () => {
  const sha1 = async (s) => crypto.createHash('sha1').update(s).digest('hex');
  const expected = crypto.createHash('sha1').update('1700000000 abc https://www.youtube.com').digest('hex');
  assert.equal(await core.sapisidHash('abc', 1700000000, 'https://www.youtube.com', sha1), `SAPISIDHASH 1700000000_${expected}`);
});
