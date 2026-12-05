# YouTube Subscriptions Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a second userscript that tidies YouTube's Subscriptions feed:
- hides Shorts and Most relevant,
- sets how many videos go in a row,
- adds saved filters,
- hides watched videos and muted channels.

**Architecture:** one file, laid out like `youtube-channel-player.user.js`:
- **Pure core:** text matching, filter rules, storage validation and the subscriptions parser.
  Node loads it through `module.exports` when `typeof window === 'undefined'`.
- **Browser part:** reads the feed's cards from the DOM and hides the ones that don't pass, using
  CSS classes and a `MutationObserver`. It also adds the bar, the settings window and the Mute
  button.

**Tech Stack:** plain JavaScript userscript (Safari Userscripts, Tampermonkey, Violentmonkey),
`node:test` on Node 24, Playwright MCP for live checks. No dependencies, no build.

**Spec:** `youtube-subscriptions-filter/docs/specs/2026-12-05-youtube-subscriptions-filter-design.md`

## Global Constraints

- **Folder:** `youtube-subscriptions-filter/`. Script `youtube-subscriptions-filter.user.js`, with
  `youtube-subscriptions-filter.meta.js` holding exactly its header.
- **Header:**
  - `@name YouTube Subscriptions Filter`, `@namespace halal-userscripts`, `@version 0.1.0`
  - `@match https://www.youtube.com/*`, `@grant none`, `@noframes`, `@run-at document-start`
  - `@updateURL` / `@downloadURL` =
    `https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/…meta.js|…user.js`
- **No `package.json`, no dependencies.** Tests run with `cd youtube-subscriptions-filter && node --test`.
- **DOM:** built only with an `el(tag, props, children)` helper like the Channel Player's. Never
  `innerHTML` (YouTube enforces Trusted Types).
- **Read only the DOM and same-origin requests.** Never Polymer element properties (`.data`).
- **Storage:**
  - Keys `ysf:filters`, `ysf:muted`, `ysf:settings`, `ysf:active`, all in `localStorage`.
  - Everything read goes through the `clean*` functions.
- **CSS scope:** every rule that touches YouTube's elements is scoped to
  `ytd-browse[page-subtype="subscriptions"]`. The script's own elements use `#ysf-…` ids and
  `.ysf-…` classes.
- **Fail open:** a card the script can't read stays visible. Missing data never hides a card,
  except when the user's own rule asks for something the card provably lacks.
- **Copy, exactly as the spec words it:**
  - `Looking further back…`
  - `No more videos match`
  - `Muted <channel> · Undo`
  - the section names `Filters`, `Show`, `Videos per row`, `Muted channels`
- **Privacy:** the repo is public. No committed file (tests, fixtures, screenshots, docs) may hold
  the user's channel names, handles, video titles or watch history.
  - Live-check helpers print counts and booleans only.
  - The cookie file `.playwright-mcp/yt-cookies.json` is git-ignored and gets deleted at the end.
- **Commits:** minimal messages, no attribution lines, email `wglegola@gmail.com` (already set).
  - Commit locally after each task. Push only after the user answers "y" to "push?".
  - `git commit` needs `dangerouslyDisableSandbox` here.

## Live-check setup (used by Tasks 5–10)

Each helper in `.playwright-mcp/ysf-*.js` (git-ignored) is an `async (page) => {…}` file run with
`browser_run_code_unsafe` and `filename`. Each one starts with the same lines:
1. Load cookies from `.playwright-mcp/yt-cookies.json`:
   - open a blank page and `setContent('<input type="file" id="f">')`,
   - `setInputFiles('#f', path)`,
   - read it with `files[0].text()`,
   - `context().addCookies(JSON.parse(text))`, then close the blank page.
2. `page.context().addInitScript({ path: '<abs>/youtube-subscriptions-filter/youtube-subscriptions-filter.user.js' })`.
3. Viewport 1440×900. `page.goto('https://www.youtube.com/feed/subscriptions')`. Click
   "Reject all" if the consent page shows.

Init scripts are cached, so call `browser_close` before every run after a code change. Helpers
return counts and booleans, never titles or channel names. If the cookies have expired (the page
shows "Sign in to see updates"), stop and ask the user. They'd need to rerun the cookie
extraction, which needs a Keychain Allow.

## Review Focus

1. **Misaligned grid after hiding cards.** YouTube marks first-column cards (`is-in-first-column`)
   assuming every card is visible. Once cards are hidden, at Auto or a custom number per row,
   every visible row must start at the same x. Pinned in Task 5, step 4.
2. **A filter that matches nothing.** The feed must end with `No more videos match`: no endless
   spinner, and the page must not scroll by itself. Pinned in Task 6, step 4.
3. **In-app navigation away and back** (Home, then Subscriptions, twice). There must be exactly one
   bar, one observer, and the filters still applied to newly loaded cards. Pinned in Task 6,
   step 4.
4. **Malformed or older storage.** Defaults apply, nothing crashes, bad entries are dropped. Pinned
   in Task 3's `clean*` tests.
5. **Percent-encoded and non-Latin handles.** A card link like `/@Kana%C5%82Testowy` must equal the
   picker's handle for the same channel. Pinned in Task 1 (`handleFromHref`) and Task 8, step 4
   (every ticked channel matches its own cards).

---

### Task 1: Scaffold, header, text core

**Files:**
- Create: `youtube-subscriptions-filter/youtube-subscriptions-filter.user.js`
- Create: `youtube-subscriptions-filter/youtube-subscriptions-filter.meta.js`
- Create: `youtube-subscriptions-filter/tests/meta.test.js`
- Create: `youtube-subscriptions-filter/tests/core.test.js`

**Interfaces:**
- Produces: `normalize(text: string): string`, `hasWordStart(haystack: string, needle: string): boolean` (both arguments already normalized), `termsFrom(text: string): string[]`, `parseDuration(text: string|null): number|null`, `handleFromHref(href: string|null): string|null`.
- The file's shape is the same as the Channel Player's: an IIFE, the pure core, then
  `if (typeof window === 'undefined') { module.exports = {…}; return; }`, then
  `if (window.top !== window) return;` and the browser part (empty for now).

- [ ] **Step 1: Write the failing tests**

`tests/meta.test.js` is the Channel Player's `tests/meta.test.js` with `youtube-channel-player`
replaced by `youtube-subscriptions-filter`. Also assert `^// @run-at\s+document-start$`.

`tests/core.test.js`:
```js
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
```

- [ ] **Step 2: Run, expect failure**

Run: `cd youtube-subscriptions-filter && node --test`
Expected: FAIL, with the script file not found or the functions not exported.

- [ ] **Step 3: Implement**
- **Header:** write it per Global Constraints, `@description Tidy YouTube's Subscriptions feed:
  hide Shorts and suggestions, saved filters, more videos per row.`
- **`.meta.js`:** the header verbatim.
- **`normalize`:**
  - NFD, then strip `\p{M}`,
  - map `ł→l`, `đ→d`, `ø→o`, `ı→i`, `ß→ss`,
  - lower-case, collapse whitespace to one space, trim.
- **`hasWordStart`:** looks at every occurrence. A match counts when it's at index 0 or the
  character before it isn't `[\p{L}\p{N}]`.
- **`termsFrom`:** keeps the first spelling of each term, deduplicated by `normalize`.

- [ ] **Step 4: Run, expect pass**

Run: `cd youtube-subscriptions-filter && node --test`
Expected: all tests pass.

- [ ] **Step 5: Commit**
```bash
git add youtube-subscriptions-filter && git commit -m "subscriptions filter: scaffold, text matching"
```

### Task 2: Matching and visibility core

**Files:** Modify `youtube-subscriptions-filter.user.js` (core); Test `tests/core.test.js`

**Interfaces:**
- Consumes: Task 1's `normalize`, `hasWordStart`.
- Produces:
  - `WATCHED_PCT = 90`
  - `cardType(card): 'videos'|'live'|'upcoming'|'members'`, with priority live > upcoming >
    members > videos
  - `channelMatches(card, channels): boolean`
  - `cardMatches(card, filter): boolean`
  - `isMuted(card, muted): boolean`
  - `cardHidden(card, { filter, muted, hideWatched }): boolean`
- Card: `{ id, title, handle, byline, seconds, live, upcoming, members, watched }`. Any field may
  be `null`.
- Channel: `{ id, handle, name }`.
- Filter: `{ id, name, channels, keywords, exclude, minMinutes, maxMinutes, types: { videos, live, upcoming, members }, createdAt, updatedAt }`.

- [ ] **Step 1: Write the failing tests** (`const card = (o) => ({ id: 'v', title: 'A title', handle: '@a', byline: 'Alpha', seconds: 600, live: false, upcoming: false, members: false, watched: null, ...o })`; `const f = (o) => ({ channels: [], keywords: [], exclude: [], minMinutes: null, maxMinutes: null, types: { videos: true, live: true, upcoming: true, members: true }, ...o })`)
```js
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
```

- [ ] **Step 2: Run, expect failure.** `node --test` → FAIL (functions not exported).
- [ ] **Step 3: Implement** the functions in the Interfaces block. Normalize both the card's text and
  the rule's text before calling `hasWordStart`. A muted entry matches by handle when the card has
  one; otherwise it matches by name against the byline.
- [ ] **Step 4: Run, expect pass.** `node --test` → all pass.
- [ ] **Step 5: Commit** `git commit -am "subscriptions filter: matching rules"`

### Task 3: Storage and editor core

**Files:** Modify `youtube-subscriptions-filter.user.js` (core); Test `tests/core.test.js`

**Interfaces:**
- Consumes: Task 1's `termsFrom`, Task 2's filter shape.
- Produces:
  - `DEFAULT_SETTINGS = { showShorts: false, showRelevant: false, showWatched: false, perRow: null }`
  - `ALL_TYPES = { videos: true, live: true, upcoming: true, members: true }`
  - `PER_ROW_MIN = 2`, `PER_ROW_MAX = 8`
  - `cleanChannel(raw): Channel|null`
  - `cleanFilters(raw): Filter[]`
  - `cleanMuted(raw): Channel[]`
  - `cleanSettings(raw): Settings`
  - `cleanActive(raw, filters): string|null`
  - `newFilterId(now: number, random: number): string`
  - `draftFrom(filter|null): Draft`
  - `filterFromDraft(draft, now, id): { filter } | { error }`
  - `filterSummary(filter): string`
  - `stepPerRow(perRow: number|null, delta: number, youtubeCount: number): number`
- Draft: `{ name, channels, keywordsText, excludeText, minText, maxText, types }`.

- [ ] **Step 1: Write the failing tests**
```js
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
test('cleanActive falls back to All when the filter is gone', () => {
  assert.equal(core.cleanActive('f1', [{ id: 'f1' }]), 'f1');
  assert.equal(core.cleanActive('f9', [{ id: 'f1' }]), null);
  assert.equal(core.cleanActive(5, []), null);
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
```

- [ ] **Step 2: Run, expect failure.**
- [ ] **Step 3: Implement.** Limits applied on clean and on build:
  - `name` ≤ 60 characters,
  - ≤ 50 terms of ≤ 100 characters each,
  - ≤ 500 channels per filter or muted list.

  `newFilterId` uses the same scheme as the Channel Player's `newListId`, but with an `f` prefix.
- [ ] **Step 4: Run, expect pass.**
- [ ] **Step 5: Commit** `git commit -am "subscriptions filter: storage and editor rules"`

### Task 4: Subscriptions list (core and data)

**Files:**
- Modify: `youtube-subscriptions-filter.user.js` (core, plus a data section with no DOM)
- Create: `tests/fixtures/channels-first.json`, `tests/fixtures/channels-next.json` (hand-made, fake channels only)
- Test: `tests/data.test.js`

**Interfaces:**
- Produces:
  - `collectChannels(json): { channels: Channel[], continuation: string|null }`
    - Each `channelRenderer` becomes `{ id: channelId, handle: handleFromHref(navigationEndpoint.browseEndpoint.canonicalBaseUrl), name: title.simpleText }`.
    - The token comes from `continuationItemRenderer.continuationEndpoint.continuationCommand.token`.
  - `sapisidHash(sapisid, ts, origin, sha1Hex: (s) => Promise<string>): Promise<string>`, which
    resolves to `SAPISIDHASH ${ts}_${hex}`.
  - `loadSubscriptions(post: (body) => Promise<json>): Promise<Channel[]>`
    - The first call gets `{ browseId: 'FEchannels' }`, later calls `{ continuation }`.
    - It stops when there's no token, when a token repeats, or after 50 pages.
    - Deduplicated by `id`, then sorted by `normalize(name)`.
- Browser side, wired in Task 8: `post` = fetch
  `/youtubei/v1/browse?prettyPrint=false`, with method POST and credentials `same-origin`.
  - Headers: `Content-Type: application/json`, `Authorization: await sapisidHash(SAPISID cookie, ts, 'https://www.youtube.com', crypto.subtle SHA-1 hex)`, `X-Origin: https://www.youtube.com`, `X-Goog-AuthUser: 0`.
  - Body: `{ context: clientContext(), ...body }`. `clientContext` is copied from the Channel
    Player, falling back to `ytcfg` client version `2.20261203.03.00`.
  - Verified live on 2026-12-05: it returns all 92 channels.

- [ ] **Step 1: Write the failing tests.** The fixtures nest two fake channels (`Beta Channel` / `/@Beta`,
  `alpha channel` / `/@Alpha%C5%81`) and a continuation token `TOKEN1` under arbitrary keys in
  `channels-first.json`. `channels-next.json` has one new channel (`Gamma` / `/@gamma`), a duplicate
  of Beta, and no token.
```js
test('collectChannels finds channels and the continuation anywhere in the tree', () => {
  const r = core.collectChannels(load('channels-first.json'));
  assert.deepEqual(r.channels.map((c) => c.handle), ['@beta', '@alphał']);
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
test('sapisidHash formats YouTube’s auth header', async () => {
  const sha1 = async (s) => require('node:crypto').createHash('sha1').update(s).digest('hex');
  assert.equal(await core.sapisidHash('abc', 1700000000, 'https://www.youtube.com', sha1),
    'SAPISIDHASH 1700000000_' + require('node:crypto').createHash('sha1').update('1700000000 abc https://www.youtube.com').digest('hex'));
});
```
- [ ] **Step 2: Run, expect failure.**
- [ ] **Step 3: Implement.** `loadSubscriptions` lets errors from `post` reach the caller; Task 8
  shows them. The walk is iterative or recursive over plain JSON.
- [ ] **Step 4: Run, expect pass.**
- [ ] **Step 5: Commit** `git add youtube-subscriptions-filter && git commit -m "subscriptions filter: subscriptions list"`

### Task 5: Browser: styles, card reading, visibility, videos per row

**Files:**
- Modify: `youtube-subscriptions-filter.user.js` (browser part)
- Create (git-ignored): `.playwright-mcp/ysf-markers.js`, `.playwright-mcp/ysf-cards.js`

**Interfaces:**
- Consumes: `cardHidden`, `parseDuration`, `handleFromHref`, `clean*`, `DEFAULT_SETTINGS`.
- Produces, for later tasks:
  - `el()`
  - `state = { settings, filters, muted, active }`, filled from storage by `loadState()`
  - `saveState(part)`, which writes one key and calls `applyAll()`
  - `readCard(item): Card|null`
  - `applyAll()`
  - `gridEl()`, which returns the subscriptions `ytd-rich-grid-renderer` or `null`
  - `youtubeCount()`, from the grid's `elements-per-row`
  - `onSubscriptions(fn)`, which registers page-enter handlers run after `yt-navigate-finish` and
    on first load when the path is `/feed/subscriptions`

- [ ] **Step 1: Find the upcoming and members-only markers.**
  - Write `ysf-markers.js`. It needs no cookies. It opens public channel pages, looking for a
    scheduled premiere or stream (a channel's `/streams` tab) and members-only videos (a channel's
    `/videos` tab, for a channel that has them).
  - In those cards it lists the `badge-shape` classes, the metadata text and the `aria-label`s.
  - Expected: a class or attribute for each that doesn't depend on the display language, recorded
    in a code comment next to `readCard`.
  - If one can't be found, write a ruling in the ledger and fall back to badge text in English,
    which costs only non-English UIs.
- [ ] **Step 2: Implement `readCard(item)`** on `ytd-rich-item-renderer`. The selectors are from the
  spec's "page as it is" section:
  - id from the `content-id-…` class, title from `h3`,
  - `handle` via `handleFromHref` on `yt-content-metadata-view-model a[href^="/@"]`,
  - `byline` from the first text part of the first metadata row (the whole row's text if the parts
    can't be told apart),
  - `seconds` from the first `badge-shape` whose text looks like a duration,
  - `live` from `.ytBadgeShapeThumbnailLive`,
  - `upcoming` and `members` from Step 1,
  - `watched` from the `width: N%` of the progress-bar segment.

  It returns `null` when there's neither an id nor a title. That card stays visible.
- [ ] **Step 3: Implement visibility and grid size.**
  - **Stylesheet:** injected at document-start into `document.documentElement` (no `head` yet).
  - **Root classes on `<html>`:**
    - `ysf-hide-shorts`, which hides
      `ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts])`,
    - `ysf-hide-relevant`, which hides
      `ytd-rich-section-renderer:has(ytd-rich-shelf-renderer:not([is-shorts]))`,
    - `ysf-filtering`, which hides both,
    - all scoped to the subscriptions `ytd-browse`.
  - **Hiding cards:** `.ysf-hidden { display: none !important }`.
  - **`applyAll()`:**
    - re-reads every card and sets `.ysf-hidden` from `cardHidden`, with
      `hideWatched = !settings.showWatched`;
    - cards in the main grid get the active filter;
    - cards inside a shelf get `filter: null`, so only muted and watched apply;
    - updates the root classes.
  - **New cards:** a `MutationObserver` (childList, subtree) on the grid's `#contents` handles
    added cards and cards whose `content-id-…` changes. Reconnect it when entering the page and
    disconnect when leaving.
  - **Videos per row:** a `#ysf-grid-style` element holds
    `--ytd-rich-grid-items-per-row: N !important` and
    `--ytd-rich-grid-item-min-width: 0px !important` on the subscriptions grid when
    `settings.perRow` is set, and is empty at Auto.
  - **Margins:** always even out the card margins that YouTube varies by `is-in-first-column`, so
    rows line up once cards are hidden (Review Focus 1).
  - **Waiting:** wait at most 10 s for the grid when entering the page, then give up quietly.
- [ ] **Step 4: Live-check with `ysf-cards.js`.**
  - Setup as above. Seed `localStorage` with `ysf:settings = { perRow: 5 }`, then reload.
  - Scroll 3 times.
  - Expected result (counts only):
    - `cardsRead / cardsTotal` ≥ 0.99
    - `withHandle / cardsRead` ≥ 0.9
    - `collabWithByline` ≥ 1
    - `shortsShelfShown === false`, `relevantShown === false`
    - `hiddenWatched` equals the number of cards with progress ≥ 90
    - visible main-grid cards: every row has 5 cards except the last, and every row's first card
      has the same `left` (±1 px)
    - after `localStorage` `showShorts: true` and a reload, `shortsShelfShown === true`
- [ ] **Step 5: Commit** `git commit -am "subscriptions filter: hide shelves, watched and muted cards, videos per row"`

### Task 6: Browser: the bar, switching filters, loading more

**Files:** Modify `youtube-subscriptions-filter.user.js`; Create (git-ignored) `.playwright-mcp/ysf-bar.js`

**Interfaces:**
- Consumes: Task 5's `state`, `saveState`, `applyAll`, `gridEl`, `onSubscriptions`.
- Produces: `renderBar()` and `setActive(id|null)`. `openWindow()` is defined in Task 7; until then
  ⚙ calls a stub that logs.

- [ ] **Step 1: Implement the bar** `#ysf-bar`.
  - **Placement:** inside the "Latest" section's header, replacing its title text. Fallback: just
    before the grid's `#contents`.
  - **Contents:** buttons `All` + one per filter, with `aria-pressed` on the active one; a status
    span `.ysf-status` with `role=status`; a ⚙ button (`title="Settings"`).
  - **Single instance:** inserted once per page entry, never twice. If YouTube re-renders the
    section, re-insert it.
  - **Clicking a button:** `setActive(id)` saves `ysf:active`, sets the `ysf-filtering` class
    when the id isn't null, and calls `applyAll()` and `renderBar()`.
- [ ] **Step 2: Implement the status line and loading more.**
  - **"Looking further back…"** shows when a filter is active, a `ytd-continuation-item-renderer`
    exists, and fewer than 2 screens of cards are visible.
  - **"No more videos match"** shows when a filter is active, there's no continuation and no card
    is visible.
  - Otherwise the status line is empty.
  - Re-check after each `applyAll` and each batch of added cards.
  - First observe whether YouTube keeps loading on its own with most cards hidden. If it doesn't,
    nudge it without scrolling the page:
    - dispatch `scroll` on `window`, or
    - re-attach the continuation element.

    Record the method that works as a ruling.
- [ ] **Step 3: Self-check the code** for duplicate listeners. Use a single
  `yt-navigate-finish` listener and a single observer.
- [ ] **Step 4: Live-check with `ysf-bar.js`.**
  - Seed two filters:
    - `Kw`: keywords = the first word of the 2nd visible card's title, read at run time and not
      returned,
    - `None`: keywords `['zzqqxx']`.
  - Expected:
    - `bars === 1`
    - buttons `['All','Kw','None']`
    - clicking `Kw`: `visible ≥ 1`, every visible title matches, both shelves hidden
    - clicking `None`: within 90 s the status is `No more videos match`, `scrollY` unchanged,
      `visible === 0`
    - clicking `All`: the visible count is back to what it was before
    - after a reload the active filter is still the one picked
    - after Home, then Subscriptions, twice by clicking the sidebar links: `bars === 1`, the
      filter still applies to cards loaded after the return, and the observer count is 1 (expose
      `window.__ysfObservers` only in debug)
- [ ] **Step 5: Commit** `git commit -am "subscriptions filter: filter bar"`

### Task 7: Browser: settings window (Show, videos per row, muted, filter list)

**Files:** Modify `youtube-subscriptions-filter.user.js`; Create (git-ignored) `.playwright-mcp/ysf-window.js`

**Interfaces:**
- Consumes: `state`, `saveState`, `renderBar`, `youtubeCount`, `stepPerRow`, `filterSummary`.
- Produces: `openWindow()`, `closeWindow()`, `renderWindow()`, and the editor slot used by Task 8
  (`windowState.editor`).

- [ ] **Step 1: Implement `#ysf-window`.**
  - **Base:** the Channel Player's `#ycp-manager`, with styles, the palette following
    `html[dark]` (renamed `--ysf-…`), `.ysf-dialog` with `role=dialog` and `aria-modal`, ✕ Close
    with focus on open, click outside to close, and an Esc handler (capture phase).
  - **Esc:** cancels a pending question first.
  - **Sections, in order:**
    1. **Filters:** one row per filter with name, `filterSummary`, ✎ Edit and 🗑 Remove, plus a
       `＋ New filter` button. Edit and New open Task 8's editor.
    2. **Show:** three checkboxes (Shorts / Most relevant / Watched videos), bound to
       `settings.show*`.
    3. **Videos per row:** `−` `N` `+` `Auto`. N shows `Auto (3)` when unset, using
       `youtubeCount()`.
    4. **Muted channels:** rows with name, handle and Unmute; an `Add` button opens the picker in
       Task 8.
  - **Inline questions:** Remove asks inline, using the Channel Player's
    `ask` / `cancelQuestion` / `confirmControls`, with Cancel focused. The question is
    `Remove filter "<name>"?`.
  - **Every change** saves and applies at once: `applyAll`, `renderBar`.
  - **Wire ⚙** to `openWindow`.
- [ ] **Step 2: Live-check with `ysf-window.js`.** Seed one filter and one muted channel (the
  handle of the 3rd card, read at run time). Expected:
  - the window opens from ⚙, and focus is on ✕
  - ticking Shorts makes the shelf visible; unticking hides it
  - `+` from Auto(3) gives 4 per row (rows line up); `Auto` resets
  - Unmute brings that channel's cards back
  - Remove → Cancel keeps the filter; Remove → Remove deletes it, and the bar loses its button
  - Esc with a question pending closes the question, not the window; Esc again closes the window
  - screenshots of the window, light and dark, saved to `.playwright-mcp/` and viewed with Read
    for layout
- [ ] **Step 3: Commit** `git commit -am "subscriptions filter: settings window"`

### Task 8: Browser: filter editor and channel picker

**Files:** Modify `youtube-subscriptions-filter.user.js`; Create (git-ignored) `.playwright-mcp/ysf-editor.js`

**Interfaces:**
- Consumes: `loadSubscriptions`, `sapisidHash`, `draftFrom`, `filterFromDraft`, `newFilterId`,
  `cleanChannel`, `windowState.editor`.
- Produces: `openEditor(filterId|null)`, `openMutePicker()`, `subscriptionsCache` (a promise per
  page session).

- [ ] **Step 1: Implement the browser `post` for `loadSubscriptions`** (see Task 4's Interfaces).
  Read `SAPISID` from `document.cookie`; if it's missing, the error says `Sign in to YouTube to
  pick channels.`
- [ ] **Step 2: Implement the editor**, inside the window in place of the lists.
  - **Fields:**
    - Name
    - Channels: a search box (normalize plus `hasWordStart` on name and handle) and a list of
      checkboxes, ticked ones first; channels saved in the filter but no longer subscribed are
      still listed
    - Keywords, and Excluded words (with the hint `Comma-separated. Matches the start of a
      word.`)
    - Min / Max minutes
    - four Type checkboxes
    - Save / Cancel
  - **While loading:** `Loading your subscriptions…`. On failure: the error and a `Retry` button.
  - **Save** runs `filterFromDraft`. An error shows inline. Success saves, closes the editor and
    re-renders the bar.
  - **The mute picker** is the same channel list with an `Add to muted` button.
- [ ] **Step 3: Self-check** that the search keeps ticked state and that Cancel discards the
  draft.
- [ ] **Step 4: Live-check with `ysf-editor.js`.** Expected:
  - the picker lists as many channels as `/feed/channels` has (the count only)
  - typing the first 3 letters of the 5th channel's name narrows the list to ≤ 10 rows
  - tick 2 channels, leave keywords empty, Save: a new button in the bar becomes active, and every
    visible card's handle is one of the 2 ticked handles. This also checks Review Focus 5. If
    fewer than 2 of those channels have cards loaded, pick ones that do.
  - edit it to `min 999`, Save: `visible === 0`, status `No more videos match`
  - `min 30, max 5`: the inline error `The minimum length is longer than the maximum.`
  - the mute picker adds a channel to Muted
- [ ] **Step 5: Commit** `git commit -am "subscriptions filter: filter editor and channel picker"`

### Task 9: Browser: Mute on hover and Undo

**Files:** Modify `youtube-subscriptions-filter.user.js`; Create (git-ignored) `.playwright-mcp/ysf-mute.js`

**Interfaces:**
- Consumes: `readCard`, `state.muted`, `saveState`, `renderWindow`.
- Produces: `#ysf-mute` (one floating button) and `#ysf-toast`.

- [ ] **Step 1: Implement.**
  - **One button for the whole grid:** a single absolutely positioned `#ysf-mute` button (`Mute`)
    that `mouseover` on the grid places over the hovered card's thumbnail, top-left. It shows
    only for cards with a `handle`, and hides on `mouseleave` of the grid and on scroll.
  - **Clicking it:** adds `{ id: null, handle, name: <channel link text> }` to muted, saves and
    applies.
  - **Toast:** `#ysf-toast` reads `Muted <name> · Undo` and goes away after 6 s. Undo removes the
    entry. A newer mute replaces the toast; the older mute stays.
  - **Window:** re-render it if it's open.
- [ ] **Step 2: Live-check with `ysf-mute.js`.** Expected:
  - hovering card 1 shows the button inside card 1's thumbnail rectangle
  - clicking it hides every loaded card with that handle (count > 0); the toast is visible
  - Undo brings them back
  - mute again, wait 7 s: the toast is gone, the cards stay hidden, and the window's Muted list
    has the entry
  - collaboration cards show no button
- [ ] **Step 3: Commit** `git commit -am "subscriptions filter: mute from the feed"`

### Task 10: README, screenshots, root README

**Files:**
- Create: `youtube-subscriptions-filter/README.md`, `youtube-subscriptions-filter/screenshots/*.png`
- Modify: root `README.md`
- Create (git-ignored): `.playwright-mcp/ysf-shots.js`

- [ ] **Step 1: Write the README.**
  - **Structure:** like the Channel Player's.
  - **Intro:** the Subscriptions feed only, without YouTube's suggestions.
  - **Install link and version 0.1.0,** the supported managers, and the tip line.
  - **Features:** filters, Shorts / Most relevant, videos per row, hide watched, mute.
  - **How to use it:** the bar, ⚙, creating a filter, muting.
  - **Good to know:**
    - needs you signed in,
    - stored in this browser,
    - collaboration videos are matched by name,
    - keywords match the start of a word.
  - **How it works:** a short paragraph on hiding cards, plus the storage table.
- [ ] **Step 2: Take the screenshots with `ysf-shots.js`, using no personal data.**
  - Use `page.route` on `**/youtubei/v1/browse*` to answer `FEchannels` with a hand-made list of
    public channels (Veritasium, Kurzgesagt, Veritasium-like science channels).
  - Before each shot, replace every visible card's title, byline, avatar and thumbnail with public
    Veritasium videos, taken from a public `/@veritasium/videos` load in the same helper.
  - Collapse the sidebar guide.
  - Crop to the feed or the window.
  - Shots: `feed-light.png`, `feed-dark.png` (bar + 5 per row), `window-light.png`,
    `window-dark.png`, `editor.png`.
- [ ] **Step 3: Privacy gate.**
  - **Load the real handles:** the helper writes every subscription handle and name from the live
    list to `$TMPDIR/ysf-private.txt`, outside the repo.
  - **Search the repo:**
    `git grep -i -F -f "$TMPDIR/ysf-private.txt" -- youtube-subscriptions-filter README.md`
    should print nothing.
  - **Check the images:** view every PNG with Read and confirm only public videos and channels
    appear.
  - Then delete `$TMPDIR/ysf-private.txt`.
- [ ] **Step 4: Root README:** add a bullet after the Channel Player's, keeping its style.
- [ ] **Step 5: Run all tests and commit.** `cd youtube-subscriptions-filter && node --test` passes. Then
  `git add youtube-subscriptions-filter README.md && git commit -m "subscriptions filter: readme, screenshots"`

### Finish
- [ ] **Final review:** a fresh reviewer on the most capable model reviews the whole branch
  diff from `8b39dc4` (see the executing skill). Fix Critical and Important findings with TDD;
  minor ones go to the ledger.
- [ ] **Cleanup:** delete `.playwright-mcp/yt-cookies.json` and close the browser.
- [ ] **Push:** ask the user "push?" and push only after "y". Then check that the raw `.meta.js`
  shows 0.1.0; the CDN may lag up to 5 minutes.
