'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../youtube-subscriptions-filter.user.js');

// ── text ──

test('normalize drops case, accents and Polish ł, and squeezes spaces', () => {
  assert.equal(core.normalize('WYJAŚNIŁ'), 'wyjasnil');
  assert.equal(core.normalize('  Ça   Va '), 'ca va');
  assert.equal(core.normalize(''), '');
});

test('hasWordStart matches only at the start of a word', () => {
  assert.equal(core.hasWordStart('ai news', 'ai'), true);
  assert.equal(core.hasWordStart('the ais are here', 'ai'), true);
  assert.equal(core.hasWordStart('x (ai) y', 'ai'), true);
  assert.equal(core.hasWordStart('he said again', 'ai'), false);
  assert.equal(core.hasWordStart('made', 'ad'), false);
  assert.equal(core.hasWordStart('nikt ci nie wyjasnil', 'wyjasni'), true);
  assert.equal(core.hasWordStart('bad reputation // s3', 'bad rep'), true);
  assert.equal(core.hasWordStart('anything', ''), false);
});

test('termsFrom splits on commas, trims, drops empties and duplicates', () => {
  assert.deepEqual(core.termsFrom(' AI, bad rep ,,ai , Ąb '), ['AI', 'bad rep', 'Ąb']);
  assert.deepEqual(core.termsFrom(''), []);
});

test('parseDuration reads m:ss and h:mm:ss, else null', () => {
  assert.equal(core.parseDuration('31:23'), 1883);
  assert.equal(core.parseDuration('1:03:21'), 3801);
  assert.equal(core.parseDuration('0:59'), 59);
  assert.equal(core.parseDuration('LIVE'), null);
  assert.equal(core.parseDuration(''), null);
  assert.equal(core.parseDuration(null), null);
});

test('handleFromHref decodes and lower-cases the handle', () => {
  assert.equal(core.handleFromHref('/@Kana%C5%82Testowy'), '@kanałtestowy');
  assert.equal(core.handleFromHref('/@SomeCreator/videos'), '@somecreator');
  assert.equal(core.handleFromHref('https://www.youtube.com/@Some_One'), '@some_one');
  assert.equal(core.handleFromHref('/channel/UCHnyfMqiRRG1u-2MsSQLbXA'), null);
  assert.equal(core.handleFromHref('/@bad%E0%A4'), '@bad%e0%a4');
  assert.equal(core.handleFromHref(null), null);
});

// ── matching ──

const card = (o) => ({ id: 'v', title: 'A title', handle: '@a', byline: 'Alpha', seconds: 600, live: false, upcoming: false, members: false, watched: null, ...o });
const f = (o) => ({ channels: [], keywords: [], exclude: [], minMinutes: null, maxMinutes: null, types: { videos: true, live: true, upcoming: true, members: true }, ...o });

test('cardType: live, then upcoming, then members, else a plain video', () => {
  assert.equal(core.cardType(card()), 'videos');
  assert.equal(core.cardType(card({ members: true })), 'members');
  assert.equal(core.cardType(card({ upcoming: true, members: true })), 'upcoming');
  assert.equal(core.cardType(card({ live: true, upcoming: true })), 'live');
});

test('channels: by handle, else collaboration byline by name, else fail open', () => {
  const chans = [{ id: 'UC1', handle: '@alphachannel', name: 'Alpha Channel' }];
  assert.equal(core.channelMatches(card({ handle: '@alphachannel' }), chans), true);
  assert.equal(core.channelMatches(card({ handle: '@other' }), chans), false);
  assert.equal(core.channelMatches(card({ handle: null, byline: 'Beta Channel and Alpha Channel' }), chans), true);
  assert.equal(core.channelMatches(card({ handle: null, byline: 'Alpha Channels and Co' }), chans), true); // word-start: known looseness
  assert.equal(core.channelMatches(card({ handle: null, byline: 'Someone Else' }), chans), false);
  assert.equal(core.channelMatches(card({ handle: null, byline: null }), chans), true);
});

test('cardMatches: every set part must hold; empty parts allow anything', () => {
  assert.equal(core.cardMatches(card(), f()), true);
  assert.equal(core.cardMatches(card({ title: 'New AI tools' }), f({ keywords: ['ai', 'robots'] })), true);
  assert.equal(core.cardMatches(card({ title: 'He said so' }), f({ keywords: ['ai'] })), false);
  assert.equal(core.cardMatches(card({ title: 'Podcast #12' }), f({ exclude: ['podcast'] })), false);
  assert.equal(core.cardMatches(card({ title: 'WYJAŚNIŁ' }), f({ keywords: ['wyjasni'] })), true);
  assert.equal(core.cardMatches(card({ title: null }), f({ keywords: ['ai'] })), true); // unreadable title: fail open
  assert.equal(core.cardMatches(card({ seconds: 100 }), f({ minMinutes: 2 })), false);
  assert.equal(core.cardMatches(card({ seconds: 120 }), f({ minMinutes: 2, maxMinutes: 2 })), true);
  assert.equal(core.cardMatches(card({ seconds: 3600 }), f({ maxMinutes: 20 })), false);
  assert.equal(core.cardMatches(card({ seconds: null, live: true }), f({ maxMinutes: 20 })), true);
  assert.equal(core.cardMatches(card({ live: true }), f({ types: { videos: true, live: false, upcoming: true, members: true } })), false);
  assert.equal(core.cardMatches(card(), f({ types: { videos: false, live: true, upcoming: true, members: true } })), false);
  assert.equal(core.cardMatches(card({ handle: '@b' }), f({ channels: [{ id: 'x', handle: '@a', name: 'A' }], keywords: ['title'] })), false);
});

test('isMuted: by handle, collaboration by name', () => {
  const muted = [{ id: 'UC2', handle: '@betachannel', name: 'Beta Channel' }];
  assert.equal(core.isMuted(card({ handle: '@betachannel' }), muted), true);
  assert.equal(core.isMuted(card({ handle: null, byline: 'Alpha Channel and Beta Channel' }), muted), true);
  assert.equal(core.isMuted(card({ handle: '@alphachannel', byline: 'Beta Channel fan' }), muted), false); // has handle: name ignored
  assert.equal(core.isMuted(card({ handle: null, byline: null }), muted), false);
});

test('cardHidden combines muted, watched and the active filter', () => {
  assert.equal(core.cardHidden(card({ watched: 90 }), { filter: null, muted: [], hideWatched: true }), true);
  assert.equal(core.cardHidden(card({ watched: 89 }), { filter: null, muted: [], hideWatched: true }), false);
  assert.equal(core.cardHidden(card({ watched: 100 }), { filter: null, muted: [], hideWatched: false }), false);
  assert.equal(core.cardHidden(card({ handle: '@m' }), { filter: null, muted: [{ id: null, handle: '@m', name: 'M' }], hideWatched: false }), true);
  assert.equal(core.cardHidden(card({ title: 'x' }), { filter: f({ keywords: ['y'] }), muted: [], hideWatched: false }), true);
  assert.equal(core.cardHidden(card(), { filter: null, muted: [], hideWatched: true }), false);
});

// ── storage and editor ──

test('cleanSettings keeps valid fields, defaults the rest', () => {
  assert.deepEqual(core.cleanSettings(null), core.DEFAULT_SETTINGS);
  assert.deepEqual(core.cleanSettings({ showShorts: true, perRow: 5, junk: 1 }), { ...core.DEFAULT_SETTINGS, showShorts: true, perRow: 5 });
  assert.equal(core.cleanSettings({ perRow: 99 }).perRow, null);
  assert.equal(core.cleanSettings({ showWatched: 'yes' }).showWatched, false);
});

test('cleanChannel needs a handle or a name; ids must look like UC ids', () => {
  assert.deepEqual(core.cleanChannel({ id: 'UC' + 'a'.repeat(22), handle: '@A', name: ' Alpha ' }), { id: 'UC' + 'a'.repeat(22), handle: '@a', name: 'Alpha' });
  assert.deepEqual(core.cleanChannel({ id: 'nope', handle: '@a' }), { id: null, handle: '@a', name: '' });
  assert.equal(core.cleanChannel({ id: 'UC' + 'a'.repeat(22) }), null);
  assert.equal(core.cleanChannel('x'), null);
});

test('cleanFilters drops malformed entries and duplicate ids, repairs types and lengths', () => {
  const good = { id: 'f1', name: 'Tech', channels: [{ handle: '@a', name: 'A' }, 7], keywords: ['ai', 3, ''], exclude: [], minMinutes: 5, maxMinutes: -1, types: { live: false }, createdAt: 1, updatedAt: 2 };
  const out = core.cleanFilters([good, { id: 'f1', name: 'Dup' }, { name: 'No id' }, null]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].channels, [{ id: null, handle: '@a', name: 'A' }]);
  assert.deepEqual(out[0].keywords, ['ai']);
  assert.equal(out[0].maxMinutes, null);
  assert.deepEqual(out[0].types, { videos: true, live: false, upcoming: true, members: true });
  assert.deepEqual(core.cleanFilters('garbage'), []);
});

test('cleanMuted keeps valid channels only', () => {
  assert.deepEqual(core.cleanMuted([{ handle: '@A', name: 'A' }, { id: 'x' }, 'y']), [{ id: null, handle: '@a', name: 'A' }]);
  assert.deepEqual(core.cleanMuted(null), []);
});

test('cleanActive falls back to All when the filter is gone', () => {
  assert.equal(core.cleanActive('f1', [{ id: 'f1' }]), 'f1');
  assert.equal(core.cleanActive('f9', [{ id: 'f1' }]), null);
  assert.equal(core.cleanActive(5, []), null);
});

test('newFilterId is short and prefixed', () => {
  assert.match(core.newFilterId(1700000000000, 0.5), /^f[0-9a-z]+$/);
  assert.notEqual(core.newFilterId(1, 0.1), core.newFilterId(1, 0.9));
});

test('filterFromDraft validates and builds; draftFrom round-trips', () => {
  const draft = { ...core.draftFrom(null), name: ' Tech ', keywordsText: 'ai, robots', minText: '5', maxText: '20' };
  const { filter } = core.filterFromDraft(draft, 100, 'f1');
  assert.deepEqual([filter.name, filter.keywords, filter.minMinutes, filter.maxMinutes, filter.createdAt], ['Tech', ['ai', 'robots'], 5, 20, 100]);
  assert.deepEqual(core.draftFrom(filter).keywordsText, 'ai, robots');
  assert.deepEqual(core.filterFromDraft({ ...draft, name: ' ' }, 1, 'f'), { error: 'Give the filter a name.' });
  assert.deepEqual(core.filterFromDraft({ ...draft, minText: '30' }, 1, 'f'), { error: 'The minimum length is longer than the maximum.' });
  assert.deepEqual(core.filterFromDraft({ ...draft, minText: 'abc' }, 1, 'f'), { error: 'Length must be a number of minutes.' });
  assert.deepEqual(core.filterFromDraft({ ...draft, types: { videos: false, live: false, upcoming: false, members: false } }, 1, 'f'), { error: 'Tick at least one type.' });
});

test('filterFromDraft keeps createdAt when editing', () => {
  const first = core.filterFromDraft({ ...core.draftFrom(null), name: 'A' }, 100, 'f1').filter;
  const edited = core.filterFromDraft({ ...core.draftFrom(first), name: 'B' }, 200, 'f1').filter;
  assert.deepEqual([edited.id, edited.name, edited.createdAt, edited.updatedAt], ['f1', 'B', 100, 200]);
});

test('filterSummary lists what the filter narrows', () => {
  const base = core.filterFromDraft({ ...core.draftFrom(null), name: 'X' }, 1, 'f').filter;
  assert.equal(core.filterSummary(base), 'Everything');
  assert.equal(core.filterSummary({ ...base, channels: [{}, {}], keywords: ['a'], exclude: ['b', 'c'], minMinutes: 5, maxMinutes: 20 }), '2 channels · 1 keyword · 2 excluded · 5–20 min');
  assert.equal(core.filterSummary({ ...base, channels: [{}], maxMinutes: 20, types: { videos: true, live: false, upcoming: false, members: true } }), '1 channel · ≤ 20 min · no live · no upcoming');
  assert.equal(core.filterSummary({ ...base, minMinutes: 5 }), '≥ 5 min');
});

test('stepPerRow starts from YouTube’s count and stays in 2–8', () => {
  assert.equal(core.stepPerRow(null, 1, 3), 4);
  assert.equal(core.stepPerRow(null, -1, 3), 2);
  assert.equal(core.stepPerRow(8, 1, 3), 8);
  assert.equal(core.stepPerRow(2, -1, 3), 2);
});

// ── review fixes ──

test('isUpcoming: only a thumbnail label without digits, never by elimination', () => {
  assert.equal(core.isUpcoming(['Upcoming'], false), true);
  assert.equal(core.isUpcoming(['PREMIERE'], false), true);
  assert.equal(core.isUpcoming(['31:23'], false), false);
  assert.equal(core.isUpcoming(['٣١:٢٣'], false), false); // a length in other digits: a plain video
  assert.equal(core.isUpcoming(['1.03.21'], false), false); // an odd length format: a plain video
  assert.equal(core.isUpcoming([], false), false);
  assert.equal(core.isUpcoming(['Upcoming'], true), false); // live wins
});

test('statusFor: shows progress with a buffer so it cannot flip back and forth', () => {
  const LOOK = 'Looking further back…';
  const s = (o) => core.statusFor({ filtering: true, loaderTop: null, viewport: 1000, anyVisible: true, previous: '', ...o });
  assert.equal(s({ filtering: false, loaderTop: 500 }), '');
  assert.equal(s({ loaderTop: 1500 }), LOOK);
  assert.equal(s({ loaderTop: 2050, previous: LOOK }), LOOK); // stays on inside the buffer
  assert.equal(s({ loaderTop: 2050, previous: '' }), ''); // doesn't turn on there
  assert.equal(s({ loaderTop: 2150, previous: LOOK }), '');
  assert.equal(s({ anyVisible: false }), 'No more videos match');
  assert.equal(s({ anyVisible: true }), '');
});
