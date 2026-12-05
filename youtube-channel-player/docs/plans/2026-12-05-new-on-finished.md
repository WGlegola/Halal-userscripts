# New videos on finished lists — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finished saved lists are checked for new videos while YouTube is open; new ones show as a
`N new` tag on the list's row and a red count badge on the top-bar icon, and Continue plays them.

**Architecture:** A saved list that reaches its end keeps `seenIds` (the ids it had then, plus every
video played afterwards). A checker in each tab reloads finished lists every 30 minutes, stores
`newIds` (in the list, not in `seenIds`) and the badge sums them. Continue starts a **catch-up**
queue: it begins at the first new video and auto-advances only through the new ones.

**Tech Stack:** plain JS userscript (`@grant none`), YouTube InnerTube, `localStorage`, `node:test`.

**Spec:** `docs/specs/2026-12-05-youtube-channel-player-design.md`, section "Addendum — new videos
on finished lists".

## Global Constraints

- Check interval: `CHECK_MS = 30 * 60 * 1000` per list; only while the tab is visible.
- Badge: red, number of new videos across lists, `9+` above nine; tooltip
  `Saved lists — N new video(s) in M list(s)`.
- Row tag text: `N new` (`N+ new` when a channel got more than its first page since the check).
- The row tag and badge for a list clear as soon as that list plays.
- Trusted Types: build DOM with `el()` / `textContent`, never `innerHTML`.
- Release: bump `@version` to `0.8.0` in the script and `.meta.js` (`tests/meta.test.js` enforces
  equality). Commit locally; push only after the user confirms.

## Review Focus

1. **Storage full** (a big channel's `seenIds` doesn't fit): writes fail, so a check's claim
   (`checkedAt`) is never stored. The checker must not loop on the same list; it skips ids it
   already tried in this run.
2. **Two YouTube tabs:** the check time is written before the request, so the second tab skips it.
   The badge follows in the other tab through the `storage` event.
3. **A list removed, restarted or played while its check runs:** the result is dropped or
   filtered against the current `seenIds` (tests in Task 1).
4. **Lists finished before this version** (no `seenIds`): the first check only records a baseline
   and flags nothing (tests in Tasks 1 and 2).
5. **The list playing in this tab** isn't checked; its queue's own sync covers it.

---

### Task 1: List model — seen, new, catch-up (pure)

**Files:**
- Modify: `youtube-channel-player.user.js`: list-model section near `recordProgress` / `restartList`
  / `editList` / `resumeIndex`, and the `module.exports` block.
- Test: `tests/lists.test.js`

**Interfaces:**
- Produces:
  - `CHECK_MS` (exported)
  - `findNew(seenIds: string[], ids: string[]) -> string[]`: ids not seen, in `ids` order
  - `isFinished(l) -> boolean`: has `seenIds`, or `total > 0 && position === total`
  - `dueForCheck(l, now) -> boolean`: finished and `now - (checkedAt || 0) >= CHECK_MS`
  - `applyCheck(lists, id, result, now) -> lists`, where `result` is
    `{ baseline: string[] } | { newIds: string[], more: boolean }`
  - `newSummary(lists) -> { videos: number, lists: number }`
  - `badgeText(summary) -> string`
  - `badgeTitle(summary) -> string`
  - `newLabel(l) -> string`: `'3 new'`, `'100+ new'` or `''`
  - `resumePlan(ids, saved) -> { index, newIds, catchUp }`
  - `nextIndex(queue) -> number`: `queue.ids.length` means "past the end"
  - `recordProgress`, `restartList` and `editList` gain the fields `seenIds`, `newIds`, `newMore`
    and `checkedAt`

- [ ] **Step 1: Write the failing tests**

```js
const q = (over) => ({ listId: 'l1', source: 'channel', channelId: 'UC1', kinds: ['videos'], order: 'oldest', ids: ['a', 'b', 'c'], titles: ['A', 'B', 'C'], index: 0, ...over });

test('recordProgress marks a list finished on its last item, leaving unplayed new ones unseen', () => {
  const l = core.recordProgress({}, q({ ids: ['n', 'a', 'b', 'c'], titles: [], newIds: ['n'], index: 3 }), 1).l1;
  assert.deepEqual(l.seenIds, ['a', 'b', 'c']);
  assert.equal(core.recordProgress({}, q({ index: 1 }), 1).l1.seenIds, undefined);
});

test('recordProgress adds each played video to a finished list and clears its new tag', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a'], newIds: ['b', 'c'], newMore: true } };
  const l = core.recordProgress(lists, q({ index: 1 }), 5).l1;
  assert.deepEqual(l.seenIds, ['a', 'b']);
  assert.deepEqual(l.newIds, []);
  assert.equal(l.newMore, false);
});

test('restartList and a type change forget what was seen; an order change keeps it', () => {
  const lists = { l1: { id: 'l1', source: 'channel', kinds: ['videos'], order: 'oldest', seenIds: ['a'], newIds: ['b'], newMore: false, checkedAt: 9 } };
  const restarted = core.restartList(lists, 'l1', 10).l1;
  assert.equal(restarted.seenIds, undefined);
  assert.equal(restarted.newIds, undefined);
  assert.equal(restarted.checkedAt, undefined);
  assert.equal(core.editList(lists, 'l1', { kinds: ['shorts'], order: 'oldest' }, 10).l1.seenIds, undefined);
  assert.deepEqual(core.editList(lists, 'l1', { kinds: ['videos'], order: 'newest' }, 10).l1.seenIds, ['a']);
});

test('isFinished and dueForCheck', () => {
  assert.equal(core.isFinished({ seenIds: [] }), true);
  assert.equal(core.isFinished({ position: 5, total: 5 }), true);
  assert.equal(core.isFinished({ position: 4, total: 5 }), false);
  assert.equal(core.isFinished({ position: null, total: null }), false);
  assert.equal(core.dueForCheck({ seenIds: [], checkedAt: 0 }, core.CHECK_MS), true);
  assert.equal(core.dueForCheck({ seenIds: [], checkedAt: 1 }, core.CHECK_MS), false);
  assert.equal(core.dueForCheck({ position: 1, total: 5 }, 1e13), false);
});

test('findNew keeps list order', () => {
  assert.deepEqual(core.findNew(['b'], ['a', 'b', 'c']), ['a', 'c']);
});

test('applyCheck records a baseline without flagging anything', () => {
  const lists = { l1: { id: 'l1', position: 3, total: 3 } };
  const l = core.applyCheck(lists, 'l1', { baseline: ['a', 'b', 'c'] }, 7).l1;
  assert.deepEqual(l.seenIds, ['a', 'b', 'c']);
  assert.deepEqual(l.newIds, []);
  assert.equal(l.checkedAt, 7);
});

test('applyCheck stores new ids, minus any seen meanwhile', () => {
  const lists = { l1: { id: 'l1', seenIds: ['a', 'd'] } };
  const l = core.applyCheck(lists, 'l1', { newIds: ['d', 'e'], more: false }, 7).l1;
  assert.deepEqual(l.newIds, ['e']);
  assert.equal(l.newMore, false);
});

test('applyCheck drops results for a list removed or restarted meanwhile', () => {
  assert.deepEqual(core.applyCheck({}, 'l1', { newIds: ['x'], more: false }, 7), {});
  const restarted = { l1: { id: 'l1', position: 1, total: 3 } };
  assert.equal(core.applyCheck(restarted, 'l1', { newIds: ['x'], more: false }, 7).l1.newIds, undefined);
  assert.equal(core.applyCheck(restarted, 'l1', { baseline: ['x'] }, 7).l1.seenIds, undefined);
});

test('newSummary, badge and row labels', () => {
  const lists = { a: { newIds: ['1', '2'] }, b: { newIds: [] }, c: { newIds: ['3'], newMore: true }, d: {} };
  const s = core.newSummary(lists);
  assert.deepEqual(s, { videos: 3, lists: 2 });
  assert.equal(core.badgeText(s), '3');
  assert.equal(core.badgeText({ videos: 12, lists: 1 }), '9+');
  assert.equal(core.badgeText({ videos: 0, lists: 0 }), '');
  assert.equal(core.badgeTitle(s), 'Saved lists — 3 new videos in 2 lists');
  assert.equal(core.badgeTitle({ videos: 1, lists: 1 }), 'Saved lists — 1 new video in 1 list');
  assert.equal(core.badgeTitle({ videos: 0, lists: 0 }), 'Saved lists');
  assert.equal(core.newLabel(lists.a), '2 new');
  assert.equal(core.newLabel(lists.c), '1+ new');
  assert.equal(core.newLabel(lists.b), '');
});

test('resumePlan starts a finished list at its first new video', () => {
  assert.deepEqual(core.resumePlan(['n1', 'n2', 'a', 'b'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 0, newIds: ['n1', 'n2'], catchUp: true });
  assert.deepEqual(core.resumePlan(['a', 'b', 'n'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 2, newIds: ['n'], catchUp: true });
  assert.deepEqual(core.resumePlan(['a', 'b'], { seenIds: ['a', 'b'], lastId: 'b' }), { index: 1, newIds: [], catchUp: false });
  assert.deepEqual(core.resumePlan(['a', 'b'], { lastId: 'a' }), { index: 0, newIds: [], catchUp: false });
});

test('nextIndex: plain queues step on, catch-up visits only unplayed new videos', () => {
  assert.equal(core.nextIndex({ ids: ['a', 'b'], index: 0 }), 1);
  const up = { ids: ['n1', 'n2', 'a', 'b'], index: 0, newIds: ['n2'], catchUp: true };
  assert.equal(core.nextIndex(up), 1);
  assert.equal(core.nextIndex({ ...up, index: 1, newIds: [] }), 4);
  // a sync during catch-up can put new ones above (newest first)
  assert.equal(core.nextIndex({ ids: ['n0', 'n1', 'a'], index: 1, newIds: ['n0'], catchUp: true }), 0);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test tests/lists.test.js`
Expected: FAIL with `core.findNew is not a function` (and similar).

- [ ] **Step 3: Implement the functions and export them**

- **`recordProgress`:** let `pending` be `queue.newIds` minus `lastId`.
  - If `prev.seenIds` exists, append `lastId` when it is missing.
  - On the last index, set `seenIds` to the union of the current seen ids and `queue.ids` minus `pending`.
  - Always set `newIds: []` and `newMore: false`. Lists that are neither finished nor playing get no `seenIds`.
- **`applyCheck`:** keep `checkedAt` as `now` either way.
  - A `baseline` applies only if the list is still finished and has no `seenIds`.
  - A `newIds` result applies only if the list has `seenIds`; filter it by them first.
  - Otherwise touch only `checkedAt`. A missing list returns `lists` unchanged.
- **`restartList`:** delete `seenIds`, `newIds`, `newMore` and `checkedAt`.
- **`editList`:** delete the same fields when `sameKinds` is false.
- **`newLabel`:** the plus sign follows the count when `newMore` is set.

- [ ] **Step 4: Run all tests**

Run: `node --test`
Expected: all pass, including the existing `recordProgress` / `restartList` / `editList` tests in
`tests/core.test.js` and `tests/lists.test.js`.

- [ ] **Step 5: Commit**

```bash
git add youtube-channel-player.user.js tests/lists.test.js
git commit -m "track seen videos on finished lists"
```

### Task 2: `checkList` — what's new in one finished list

**Files:**
- Modify: `youtube-channel-player.user.js`: data section after `fetchSync`, and `module.exports`.
- Test: `tests/data.test.js`

**Interfaces:**
- Consumes: `findNew` (Task 1), plus the existing `loadSource`, `loadPlaylist` and `loadNewest`.
- Produces: `checkList(list) -> Promise<{ baseline: string[] } | { newIds: string[], more: boolean }>`

- [ ] **Step 1: Write the failing tests** (reuse `CHANNEL`, `serve`, `fakeFetch`, `page`)

```js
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
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test tests/data.test.js`
Expected: FAIL with `ycp.checkList is not a function`.

- [ ] **Step 3: Implement `checkList`**

- No `seenIds`: `{ baseline }` from `loadSource(list)` ids.
- Playlist: `findNew` over the `loadPlaylist(playlistId, order)` ids.
- Channel: `loadNewest(channelId, kinds)`. `more` is `hasMore && ids.length > 0 && newIds.length === ids.length`.

- [ ] **Step 4: Run all tests**

Run: `node --test`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add youtube-channel-player.user.js tests/data.test.js
git commit -m "check finished lists for new videos"
```

### Task 3: Browser wiring — checker, badge, row tag, catch-up playback

**Files:**
- Modify: `youtube-channel-player.user.js`: the browser half (`startList`, `moveTo` callers,
  `finishOrExtend`, `userMove`, `writeLists`, `ensureMastheadButton`, `savedRow`, `boot`, `STYLE`).
- Live check: a new `.playwright-mcp/newcheck.js` helper (git-ignored).

**Interfaces:**
- Consumes: everything Task 1 and Task 2 produce.
- Produces: `renderBadge()` and `checkFinishedLists()` (browser-only).

- [ ] **Step 1: Catch-up playback**
  - **`startList`:** with `resume`, take `{ index, newIds, catchUp }` from
    `resumePlan(ids, saved)`. Put `newIds` and `catchUp` on the queue it writes.
  - **Auto-advance:** `onVideoEnded`, the error skip, the ▶ Next button and `finishOrExtend` all
    use `nextIndex(q)`. In `finishOrExtend`, after the sync, a next index below `q.ids.length`
    plays on; otherwise call `finishQueue()`.
  - **`userMove(index)`:** if the queue is in catch-up and `ids[index]` isn't in `q.newIds`, write
    it with `catchUp: false` before moving.
- [ ] **Step 2: Badge**
  - **`ensureMastheadButton`:** appends `span.ycp-badge` (hidden when empty) to
    `#ycp-lists-button`.
  - **`renderBadge()`:** sets its text, `title` and `aria-label` from `newSummary(readLists())`.
  - **`writeLists`:** calls `renderBadge()` after a successful write. A `storage` listener for
    `ycp:lists` calls `renderBadge()` and `renderManager()`.
  - **CSS:** `#ycp-lists-button { position: relative }`. The badge sits top-right: 16px tall, at
    least 16px wide, 8px radius, `#cc0000` background, white 11px/16px Roboto 500,
    `pointer-events: none`.
- [ ] **Step 3: Row tag.** In `savedRow`, the `.ycp-saved-pos` line gets a
  `span.ycp-new-tag` with `newLabel(l)` when it isn't empty. Style it like `#ycp-list .ycp-kind-new`
  (`--ycp-new` / `--ycp-new-bg`, 2px 6px padding, 4px radius, 12px, margin-left 8px).
- [ ] **Step 4: Checker.** `checkFinishedLists()` returns at once when already running or when
  `document.hidden` is set. Otherwise it loops:
  - pick the first list (in `sortLists` order) for which `dueForCheck(l, Date.now())` holds, that
    isn't `readQueue()?.listId` and wasn't tried in this run
  - write its `checkedAt = now` (the claim)
  - `await checkList(l)`, then `writeLists(applyCheck(readLists(), l.id, result, Date.now()))`
  - log errors and keep going

  Schedule it 5 s after `boot`, every 60 s, and on `visibilitychange` to visible. Call
  `renderBadge()` once in `boot` after the masthead button exists (and inside
  `ensureMastheadButton`).
- [ ] **Step 5: Run unit tests**

Run: `node --test`
Expected: all pass.

- [ ] **Step 6: Live check in the Playwright browser.** Restart it first, because the init script
  is cached. Then:
  1. Save a small playlist and finish it: set `position = total` in `ycp:lists`, then reload.
     Within ~5 s the list gets `seenIds` (baseline) and no badge.
  2. Remove two ids from `seenIds` and clear `checkedAt`, then reload. The badge shows `2`, the
     tooltip reads `Saved lists — 2 new videos in 1 list`, and the row shows `2 new`.
  3. Click Continue: it lands on the first removed id, the queue list tags both **New**, and the
     row tag and badge clear.
  4. Dispatch `ended` on the video: it moves to the second new one. Dispatch `ended` again: the
     queue finishes.
  5. Repeat with the list reversed: Continue starts at the top and the queue finishes after the
     new ones, without going on into seen videos.
  6. Screenshot the badge in light and dark, and the row tag.
- [ ] **Step 7: Commit**

```bash
git add youtube-channel-player.user.js
git commit -m "badge and tag new videos on finished lists"
```

### Task 4: README, version, release

**Files:**
- Modify: `README.md`: a "New videos" part under "5 New uploads", with a badge screenshot in
  `screenshots/` (light/dark `<picture>`, like the others).
- Modify: `youtube-channel-player.user.js` and `youtube-channel-player.meta.js`: `@version 0.8.0`.

- [ ] **Step 1:** Write the README text. Say that checks run only while a YouTube tab is open.
- [ ] **Step 2:** Bump the version in both files. Run `node --test`; expect all to pass, including `meta.test.js`.
- [ ] **Step 3:** Commit (`git commit -m "new videos on finished lists"`), then ask the user whether to push.
