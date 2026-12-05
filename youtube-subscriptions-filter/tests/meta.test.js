'use strict';
// Userscripts (Safari) updates a script by comparing @version with the header served at @updateURL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAW = 'https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/';
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const header = (src) => src.slice(src.indexOf('// ==UserScript=='), src.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length);

test('the script points Userscripts at its update and download URLs', () => {
  const h = header(read('youtube-subscriptions-filter.user.js'));
  assert.match(h, /^\/\/ @version\s+\d+\.\d+\.\d+$/m);
  assert.match(h, new RegExp(`^// @updateURL\\s+${RAW}youtube-subscriptions-filter\\.meta\\.js$`, 'm'));
  assert.match(h, new RegExp(`^// @downloadURL\\s+${RAW}youtube-subscriptions-filter\\.user\\.js$`, 'm'));
});

test('the script runs at document-start, so its styles are in before the feed paints', () => {
  assert.match(header(read('youtube-subscriptions-filter.user.js')), /^\/\/ @run-at\s+document-start$/m);
});

test('the .meta.js file is exactly the script header (same version)', () => {
  assert.equal(read('youtube-subscriptions-filter.meta.js').trim(), header(read('youtube-subscriptions-filter.user.js')));
});
