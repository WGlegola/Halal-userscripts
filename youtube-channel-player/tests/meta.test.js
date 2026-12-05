'use strict';
// Userscripts (Safari) updates a script by comparing @version with the header served at @updateURL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAW = 'https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/';
const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const header = (src) => src.slice(src.indexOf('// ==UserScript=='), src.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length);

test('the script points Userscripts at its update and download URLs', () => {
  const h = header(read('youtube-channel-player.user.js'));
  assert.match(h, /^\/\/ @version\s+\d+\.\d+\.\d+$/m);
  assert.match(h, new RegExp(`^// @updateURL\\s+${RAW}youtube-channel-player\\.meta\\.js$`, 'm'));
  assert.match(h, new RegExp(`^// @downloadURL\\s+${RAW}youtube-channel-player\\.user\\.js$`, 'm'));
});

test('the .meta.js file is exactly the script header (same version)', () => {
  assert.equal(read('youtube-channel-player.meta.js').trim(), header(read('youtube-channel-player.user.js')));
});

// Installs made before the script moved into its folder poll the repo root; the root copies carry
// them over once (their header points at the folder). Remove them after that migration.
test('the repo-root copies are identical to the current script and header', () => {
  const root = (name) => fs.readFileSync(path.join(__dirname, '..', '..', name), 'utf8');
  assert.equal(root('youtube-channel-player.user.js'), read('youtube-channel-player.user.js'));
  assert.equal(root('youtube-channel-player.meta.js'), read('youtube-channel-player.meta.js'));
});
