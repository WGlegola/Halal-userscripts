'use strict';
// Userscripts (Safari) updates a script by comparing @version with the header served at @updateURL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAW = 'https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/';
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const header = (src) => src.slice(src.indexOf('// ==UserScript=='), src.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length);

test('the script points Userscripts at its update and download URLs', () => {
  const h = header(read('tab-labels.user.js'));
  assert.match(h, /^\/\/ @version\s+\d+\.\d+\.\d+$/m);
  assert.match(h, new RegExp(`^// @updateURL\\s+${RAW}tab-labels\\.meta\\.js$`, 'm'));
  assert.match(h, new RegExp(`^// @downloadURL\\s+${RAW}tab-labels\\.user\\.js$`, 'm'));
});

test('the script runs only on Teams and Google Chat, in the content world (for GM storage)', () => {
  const h = header(read('tab-labels.user.js'));
  for (const m of ['https://teams.microsoft.com/*', 'https://teams.cloud.microsoft/*', 'https://teams.live.com/*', 'https://chat.google.com/*', 'https://mail.google.com/*']) {
    assert.match(h, new RegExp('^// @match\\s+' + m.replace(/[.*]/g, (c) => '\\' + c) + '$', 'm'));
  }
  assert.equal((h.match(/^\/\/ @match/gm) || []).length, 5);
  assert.match(h, /^\/\/ @inject-into\s+content$/m);
  assert.match(h, /^\/\/ @grant\s+GM\.getValue$/m);
  assert.match(h, /^\/\/ @grant\s+GM\.setValue$/m);
});

test('the .meta.js file is exactly the script header (same version)', () => {
  assert.equal(read('tab-labels.meta.js').trim(), header(read('tab-labels.user.js')));
});
