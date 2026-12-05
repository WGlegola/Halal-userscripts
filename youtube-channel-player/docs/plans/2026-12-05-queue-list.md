# Queue List Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking. Execute task by task, in order.

**Goal:** An expandable list of the queue (thumbnail, title, length; click to jump) opened from the watch-page mini panel.

**Architecture:** Same single file. Titles and durations travel from `extractPlaylistPage` through `buildQueue` and `loadQueueIds` into the stored queue as arrays that run alongside `ids`. The list is rendered inside `#ycp-mini`, which becomes a column. Rows are built once per queue and only re-classed when the index changes.

**Tech Stack:** As before: plain JS, `node:test`, live checks through Playwright on real YouTube.

**Spec:** `docs/specs/2026-12-05-youtube-channel-player-design.md` (Addendum — queue list)

## Global Constraints

- **Queue shape:**
  - `Queue` gains `titles: string[]` and `durations: (string|null)[]`, the same length as `ids`.
  - Both are optional when reading, because old queues lack them.
  - If saving with titles fails (storage quota), save without them.
- **Rows:** a row with no title shows `Video #<n>`.
- **Storage key:** `ycp:list-open` in `sessionStorage` (`'1'` = open).
- **Safe DOM:** no `innerHTML` (Trusted Types); text goes through `textContent`.

## Review Focus

1. **Huge queues (5,000+ rows).** Opening the list and moving to the next item must stay instant. Rows are built once per queue, and only their classes change after that.
2. **A queue started before this change** (no `titles`). It must render `Video #N` rows without throwing.
3. **Scrolling the current row into view** must scroll only the list, never the page.
4. **Esc.** It closes the list only when the list is open, and otherwise leaves YouTube's own Esc handling alone.

---

### Task 1: Titles and durations in the data

**Files:**
- Modify: `youtube-channel-player.user.js`
- Modify tests: `tests/parse.test.js`, `tests/core.test.js`, `tests/data.test.js`

**Interfaces:**
- `Item` becomes `{ id, playable, title: string, duration: string|null }`.
- `buildQueue(...)` returns `Item[]` (it was `string[]`). It applies the same filtering, order and dedupe.
- `loadQueueIds` is renamed to `loadQueue(channelId, kinds, order, onProgress?) → Promise<Item[]>`.

- [ ] **Step 1: Write the failing tests:**
  - **First-page fixture:**
    - titles `['This Rock is Made of Asbestos…', 'Why do astronauts on the International Space Station float?', 'Can a roll of tape really make X-rays?']`
    - durations `['1:16','1:09','1:35']`
  - **Continuation fixture:** titles `['The Most Misunderstood Concept in Physics', "I Vacuum Venom from the World's Deadliest Spider"]`, durations `['27:15','9:01']`.
  - **Lives fixture:** durations `[null, null, '1:51:18']`.
  - **Shorts fixture:** titles from `overlayMetadata.primaryText.content` (`'This Rock is Made of Asbestos…'`, …), durations `[null, null]`.
  - **Legacy shape:** `title.runs[0].text` / `title.simpleText`, and `lengthText.simpleText`.
  - **`buildQueue`:** returns item objects. The existing cases are asserted via `.map(it => it.id)`, plus one case asserting that a returned item keeps its `title`.
  - **`loadQueue`:** the existing data tests are asserted via ids.
- [ ] **Step 2:** `node --test`. Expected: the new title and duration assertions FAIL.
- [ ] **Step 3: Implement.**
  - The lockup title comes from `metadata.lockupMetadataViewModel.title.content`.
  - The duration is the badge text that matches the duration regex.
  - Update the panel's `start` to write `ids`, `titles` and `durations`. If `writeQueue` returns `false`, retry without `titles` and `durations`. (`writeJSON` returns a boolean.)
- [ ] **Step 4:** `node --test`, then `NODE_USE_ENV_PROXY=1 YCP_LIVE=1 node --test tests/live.test.js`. Expected: all pass. Update the live test for the `loadQueue` rename.
- [ ] **Step 5: Commit.** `git commit -m "keep titles and durations in the queue"`

### Task 2: List UI

**Files:**
- Modify: `youtube-channel-player.user.js` (browser section), `README.md`

- [ ] **Step 1: Implement.**
  - **Layout:** `#ycp-mini` becomes `flex-direction: column`, with the list on top (when open) and the controls row below.
  - **☰ button:** placed before ■ in both the playing and paused rows. It carries `title`/`aria-label` "Show list"/"Hide list" and `aria-expanded`.
  - **List** `#ycp-list`:
    - width `min(420px, 90vw)`, `max-height: min(60vh, 560px)`, `overflow-y: auto`
    - rows are `button.ycp-row` holding a number, `img` (96×54, `loading="lazy"`), title (2-line clamp) and duration
    - classes `ycp-done` (index < current) and `ycp-current`, plus `aria-current="true"` on the current row
  - **Row cache:** rows are cached against the key `channelId|order|kinds|ids.length|ids[0]`. Rows are rebuilt only when the key changes; otherwise only their classes are updated.
  - **Keeping the current row in view:** set `list.scrollTop` so the current row is centred. Do this on open and whenever the index changes. Never use `scrollIntoView`.
  - **Clicks:** a row click calls `userMove(index)`.
  - **Esc:** a `keydown` listener on `document` closes the list only when it is open.
- [ ] **Step 2: Live check on real YouTube.** Use Veritasium videos, oldest first. Expected:
  - ☰ opens the list. 455 rows, row 1 highlighted, thumbnails loading, titles visible.
  - Click row 5: it navigates to `ids[4]`. The list stays open, row 5 is highlighted, rows 1–4 are dimmed, and the page's `scrollY` doesn't change.
  - An `ended` event advances, and the highlight moves without the rows being rebuilt (the same element instance for row 1).
  - Esc closes the list. Esc again does nothing to the list.
  - An old-format queue (titles removed from storage) shows `Video #N`.
  - NASA lives (605) opens instantly.
- [ ] **Step 3:** Add a README paragraph about ☰ List, run `node --test`, then commit: `git commit -m "add queue list"`.
