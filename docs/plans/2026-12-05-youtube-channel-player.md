# YouTube Channel Player Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking. Execute task by task, in order.

**Goal:** A userscript that adds a "play this channel" panel to YouTube channel pages: any mix of Videos / Shorts / Lives, newest or oldest first, played through by a script-run queue.

**Architecture:** One userscript file in three layers: **core** (pure functions), **data** (InnerTube requests through `fetch`, no DOM), and **ui** (channel panel and watch-page controller). Core and data run under Node for tests: the file exports them and returns early when `window` is undefined.

**Tech Stack:** Plain JavaScript (ES2020) and the userscript metadata block. Tests use `node:test` and `node:assert/strict` (Node 24; no package.json, no dependencies). Manual checks run on live YouTube in a browser driven by the Playwright tools.

**Spec:** `docs/specs/2026-12-05-youtube-channel-player-design.md`

## Global Constraints

- One file: `youtube-channel-player.user.js`, with `@match https://www.youtube.com/*`, `@grant none`, `@noframes` and `@run-at document-idle`.
- Requests go to `https://www.youtube.com/youtubei/v1/<endpoint>?prettyPrint=false` with `credentials: 'omit'` and context `{ client: { clientName: 'WEB', clientVersion: <ytcfg INNERTUBE_CLIENT_VERSION or '2.20261203.03.00'>, hl: 'en', gl: 'US' } }`.
- Auto-playlists: `UU` + `channelId.slice(2)` is all uploads, `UULF` is videos and `UULV` is lives. **`UUSH` (Shorts) is never fetched:** it returns at most 100 items and no continuation (checked live on 2026-12-05). Shorts are always derived as `UU − UULF − UULV`, which matched UUSH's order exactly.
- Storage keys use the `ycp:` prefix. Settings and progress go in `localStorage`; the active queue goes in `sessionStorage` under `ycp:queue`.
- Defaults: kinds `['videos']`, order `'oldest'`.
- Each item opens as `/watch?v=ID`.
- Commit messages are short and lowercase. No trailers.

## Review Focus

1. **YouTube autoplay or the end screen jumps to an unrelated video as a queued one ends.** The script must land on the queued next item, not pause. Covered by `decideOnWatch` tests (Task 1) and the Task 5 live check.
2. **An ad finishes playing.** The ad's `ended` must not advance the queue. Task 5 live check: the guard on `#movie_player.ad-showing`.
3. **A channel has no lives or no shorts.** A missing playlist comes back as `alerts` only. The script must show "Nothing to play" without throwing. Covered by parse test (Task 2), data test (Task 3) and panel status (Task 4).
4. **In-app navigation between channels.** The panel must re-target the new channel, never duplicate itself, and disappear on non-channel pages. Task 4 live check.
5. **Very large channels (thousands of uploads).** Show progress counts while loading, guard against a repeated continuation token, and retry transient network failures. Covered by data tests (Task 3) and the Task 4 live check on NASA.

---

### Task 1: Script skeleton and pure core

**Files:**
- Create: `youtube-channel-player.user.js`
- Test: `tests/core.test.js`

**Interfaces:**
- Produces (exported via `module.exports` under Node):
  - `Kind = 'videos'|'shorts'|'lives'`, `Order = 'newest'|'oldest'`, `Item = { id: string, playable: boolean }`
  - `Queue = { channelId: string, channelName: string, kinds: Kind[], order: Order, ids: string[], index: number, paused: boolean }`
  - `parseChannelPath(pathname: string) → { by: 'id', id: string } | { by: 'path', path: string } | null`
  - `playlistIdFor(channelId: string, list: 'all'|'videos'|'lives') → string`
  - `planFetch(kinds: Kind[]) → { base: 'all'|'videos'|'lives', subtract: ('videos'|'lives')[], keep: ('videos'|'lives')[] } | null`
  - `buildQueue(base: Item[], subtract: Item[][], keep: Item[][], order: Order) → string[]`
  - `progressKey(channelId: string, kinds: Kind[], order: Order) → string`
  - `resumeIndex(ids: string[], lastId: string|null) → number`
  - `decideOnWatch(queue: Queue|null, videoId: string|null, endedAt: number, now: number) → { action: 'none'|'track'|'redirect'|'pause', index?: number }`

- [ ] **Step 1: Write the failing tests** in `tests/core.test.js` (`const core = require('../youtube-channel-player.user.js')`):
  - `parseChannelPath`:
    - `'/@veritasium'` and `'/@veritasium/videos'` → `{by:'path', path:'/@veritasium'}`
    - `'/channel/UCHnyfMqiRRG1u-2MsSQLbXA/streams'` → `{by:'id', id:'UCHnyfMqiRRG1u-2MsSQLbXA'}`
    - `'/c/Veritasium'` → `{by:'path', path:'/c/Veritasium'}`; `'/user/1veritasium/videos'` → `{by:'path', path:'/user/1veritasium'}`
    - `'/@%D0%9C%D0%B8'` → path kept as is
    - `'/watch'`, `'/shorts/abc'`, `'/feed/subscriptions'`, `'/'`, `'/@'` → `null`
  - `playlistIdFor('UCHnyfMqiRRG1u-2MsSQLbXA', 'videos') === 'UULFHnyfMqiRRG1u-2MsSQLbXA'`; for `'all'` → `'UUHnyfMqiRRG1u-2MsSQLbXA'`; for `'lives'` → `'UULVHnyfMqiRRG1u-2MsSQLbXA'`
  - `planFetch` (order of the input doesn't matter):

    | kinds | result |
    |---|---|
    | `['videos']` | `{base:'videos', subtract:[], keep:[]}` |
    | `['lives']` | `{base:'lives', subtract:[], keep:[]}` |
    | all three | `{base:'all', subtract:[], keep:[]}` |
    | `['shorts']` | `{base:'all', subtract:['videos','lives'], keep:[]}` |
    | `['videos','shorts']` | `{base:'all', subtract:['lives'], keep:[]}` |
    | `['lives','shorts']` | `{base:'all', subtract:['videos'], keep:[]}` |
    | `['videos','lives']` | `{base:'all', subtract:[], keep:['videos','lives']}` |
    | `[]` | `null` |

  - `buildQueue`, with `a…e` as Items and `b` not playable:
    - `buildQueue([a,b,c,d,e], [[c]], [], 'newest')` → `['a','d','e']`
    - the same with `'oldest'` → `['e','d','a']`
    - `buildQueue([a,c,d,e], [], [[a],[e]], 'newest')` → `['a','e']`
    - `buildQueue([a,a,c], [], [], 'newest')` → `['a','c']`
  - `progressKey('UC1', ['videos','lives'], 'oldest') === 'ycp:progress:UC1:lives+videos:oldest'`
  - `resumeIndex(['a','b','c'], 'b') === 1`; with `'zz'` → `0`; with `null` → `0`
  - `decideOnWatch`, with `q = {ids:['a','b','c'], index:1, paused:false, …}`:
    - `(null,'a',0,1000)` → `{action:'none'}`
    - `(q,'b',0,1000)` → `{action:'track', index:1}`
    - `(q,'a',0,1000)` → `{action:'track', index:0}`
    - `(q,'x',5000,9000)` → `{action:'redirect', index:2}`
    - `(q,'x',5000,14000)` → `{action:'pause'}` (the window is 8000 ms)
    - `(q,'x',0,1000)` → `{action:'pause'}`
    - `({...q, index:2},'x',5000,6000)` → `{action:'pause'}` (nothing left to redirect to)
    - `(q, null, 0, 1000)` → `{action:'none'}`

- [ ] **Step 2: Run the tests and check they fail.** Run `node --test tests/`. Expected: FAIL, cannot find module.

- [ ] **Step 3: Implement.** Create the file:
  - the metadata block: `@name YouTube Channel Player`, `@namespace halal-userscripts`, `@version 0.1.0`, a one-line `@description`, plus the Global Constraints headers
  - an IIFE with `'use strict'`, then the core functions
  - `if (typeof window === 'undefined') { module.exports = {...}; return; }`
  - after that: `if (window.top !== window) return;` and an empty browser section
  - `parseChannelPath`: path regexes for `/channel/(UC[\w-]{22})`, `/(@[^/]+)`, `/(c|user)/([^/]+)`

- [ ] **Step 4: Run the tests and check they pass.** Run `node --test tests/`. Expected: all pass.

- [ ] **Step 5: Commit.** `git add youtube-channel-player.user.js tests/core.test.js docs/specs && git commit -m "add core queue logic"`

### Task 2: Playlist response parsing

**Files:**
- Modify: `youtube-channel-player.user.js` (core section and exports)
- Test: `tests/parse.test.js`, using the fixtures in `tests/fixtures/`. These were captured live on 2026-12-05 and trimmed, with tracking data stripped.

**Interfaces:**
- Produces: `extractPlaylistPage(json: object) → { items: Item[], continuation: string|null }`

- [ ] **Step 1: Write the failing tests:**
  - `playlist-first-page.json`:
    - ids `['Cg6ROOBmBOk','EAuscabJPAk','t81DrYDi3As']`, all playable
    - continuation `'4qmFsgJtEhpWTFVVSG55Zk1xaVJSRzF1LTJNc1NRTGJYQRo0Q0FGNkhsQlVPa05IVVdsRlJFRXpUMVJrUWsxcVRUQk9hMUY1VVZSTk1rOUVadyUzRCUzRJoCGFVVSG55Zk1xaVJSRzF1LTJNc1NRTGJYQQ%3D%3D'`
  - `playlist-continuation.json`: ids `['DxL2HoqLbyA','6bgNm9l_3qU']`, continuation `null`
  - `shorts-page.json`: ids `['Cg6ROOBmBOk','EAuscabJPAk']`, all playable, continuation `null`
  - `lives-page.json`:
    - ids `['sdqmf-ZuWJ4','ROboUHfPUrU','OcSLIfTf4uY']`; the station lockup `SzXRVyrazYs` is excluded
    - playable `[false, false, true]` (upcoming, live now, past stream)
  - `playlist-missing.json` → `{items:[], continuation:null}`
  - A legacy shape built inline:
    - input `{contents:[{playlistVideoRenderer:{videoId:'aaaaaaaaaaa', isPlayable:true}}, {playlistVideoRenderer:{videoId:'bbbbbbbbbbb', isPlayable:false}}, {continuationItemRenderer:{continuationEndpoint:{continuationCommand:{token:'TOK'}}}}]}`
    - expected ids `['aaaaaaaaaaa','bbbbbbbbbbb']`, playable `[true,false]`, continuation `'TOK'`

- [ ] **Step 2: Run `node --test tests/` and check the new tests fail.** Expected: `extractPlaylistPage is not a function`.

- [ ] **Step 3: Implement `extractPlaylistPage`.** It walks only `json.contents` and `json.onResponseReceivedActions`, depth-first in document order, and never recurses into a matched item:
  - `lockupViewModel`: kept only when `contentType === 'LOCKUP_CONTENT_TYPE_VIDEO'`. The id is `contentId`. `playable` is true when some `thumbnailBadgeViewModel.text` matches `/^\d{1,2}(:\d{2}){1,2}$/`. Durations are language-independent; upcoming and live items have none.
  - `shortsLockupViewModel`: the id is `onTap.innertubeCommand.reelWatchEndpoint.videoId`, playable.
  - `playlistVideoRenderer`: the id is `videoId`. `playable` is `isPlayable !== false && !upcomingEventData`.
  - `continuationItemViewModel` / `continuationItemRenderer`: the first nested `continuationCommand.token` becomes the continuation.

- [ ] **Step 4: Run `node --test tests/`.** Expected: all pass.

- [ ] **Step 5: Commit.** `git add youtube-channel-player.user.js tests/parse.test.js tests/fixtures && git commit -m "parse playlist responses"`

### Task 3: Data layer (requests, pagination, channel resolution)

**Files:**
- Modify: `youtube-channel-player.user.js`. The data section goes above the Node export and is exported too.
- Test: `tests/data.test.js` (offline, using a fake `globalThis.fetch`) and `tests/live.test.js` (skipped unless `YCP_LIVE=1`)

**Interfaces:**
- Consumes: `extractPlaylistPage`, `planFetch`, `playlistIdFor`, `buildQueue` (Tasks 1–2)
- Produces:
  - `innertube(endpoint: 'browse'|'navigation/resolve_url', body: object) → Promise<object>`. Up to 3 attempts, with a 300 ms × attempt delay on a thrown fetch or a non-OK status.
  - `fetchList(playlistId: string, onProgress?: (count: number) => void) → Promise<Item[]>`. The first request is `{browseId: 'VL' + playlistId}`, then `{continuation}` until it is `null`. Stops if a token repeats or after 500 pages.
  - `loadQueueIds(channelId: string, kinds: Kind[], order: Order, onProgress?: (count: number) => void) → Promise<string[]>`. Fetches base, subtract and keep lists in parallel. `onProgress` gets the summed count.
  - `resolveChannelId(ref) → Promise<string>`. `{by:'id'}` returns the id. `{by:'path'}` calls `navigation/resolve_url` with `url: 'https://www.youtube.com' + path` and returns `endpoint.browseEndpoint.browseId`. It must start with `UC`, or it throws. Results are cached in a `Map`.

- [ ] **Step 1: Write the failing offline tests** in `tests/data.test.js`. The fake fetch reads the request body and serves synthetic pages in the legacy `playlistVideoRenderer` shape (all playable):
  - Lists: `UUx` → `[a,b,c,d,e]` split over two pages, `UULFx` → `[a,c]`, `UULVx` → `{alerts:[…]}` (missing), channel `UCx`.
  - `fetchList('UUx')` → ids `a…e` in order; `onProgress` was called with `3` then `5`.
  - `loadQueueIds('UCx', ['shorts'], 'newest')` → `['b','d','e']`.
  - The same with `'oldest'` → `['e','d','b']`.
  - `loadQueueIds('UCx', ['videos','lives'], 'newest')` → `['a','c']`.
  - `loadQueueIds('UCx', ['lives'], 'newest')` → `[]`.
  - A fake that returns the same continuation token forever: `fetchList` resolves after 2 pages.
  - A fake that throws once and then succeeds: it resolves. A fake that always throws: it rejects.
  - `resolveChannelId({by:'path', path:'/@x'})` with the fake returning `{endpoint:{browseEndpoint:{browseId:'UCx'}}}` → `'UCx'`. A second call makes no request. A browseId of `'VLfoo'` rejects.

- [ ] **Step 2: Write `tests/live.test.js`.** Use `{ skip: !process.env.YCP_LIVE }`:
  - `resolveChannelId({by:'path', path:'/@veritasium'}) === 'UCHnyfMqiRRG1u-2MsSQLbXA'`
  - `videos/newest` length ≥ 455
  - `shorts/newest` length ≥ 100, and none of its ids appear in `videos/newest`
  - `videos/oldest` deep-equals the reverse of `videos/newest`

- [ ] **Step 3: Run `node --test tests/`.** Expected: the data tests FAIL (not a function), and the live test is skipped.

- [ ] **Step 4: Implement** `innertube`, `fetchList`, `loadQueueIds` and `resolveChannelId`. The client version is read lazily through `globalThis.ytcfg?.get?.('INNERTUBE_CLIENT_VERSION')`.

- [ ] **Step 5: Run `node --test tests/`, then `YCP_LIVE=1 node --test tests/live.test.js`.** Expected: all pass. Allow the live run network access to `www.youtube.com`.

- [ ] **Step 6: Commit.** `git add youtube-channel-player.user.js tests/data.test.js tests/live.test.js && git commit -m "fetch channel lists"`

### Task 4: Channel-page panel

**Files:**
- Modify: `youtube-channel-player.user.js` (browser section)

**Interfaces:**
- Consumes: `parseChannelPath`, `resolveChannelId`, `loadQueueIds`, `progressKey`, `resumeIndex`
- Produces (later tasks use these):
  - `loadSettings() → {kinds, order}` / `saveSettings(s)`, stored at `ycp:settings`
  - `readQueue() → Queue|null` / `writeQueue(q|null)`, stored at `ycp:queue`
  - `goToVideo(id: string)`. It dispatches a bubbling, composed `yt-navigate` CustomEvent on `ytd-app` with `detail.endpoint = { commandMetadata: { webCommandMetadata: { url: '/watch?v=' + id, webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } }, watchEndpoint: { videoId: id } }`. If `v` in the URL isn't `id` after 3 s, it falls back to `location.assign('/watch?v=' + id)`.
  - `onPage(fn)`: runs `fn` on start (after DOM ready) and on every `yt-navigate-finish`.

- [ ] **Step 1: Implement the panel:**
  - **Mounting:**
    - It mounts on channel pages, one `#ycp-panel` only.
    - It is re-targeted when the channel changes and removed on other pages.
    - It is inserted after `ytd-browse[page-subtype="channels"] #page-header`. It waits up to 10 s with a `MutationObserver`; if the header never appears, it floats fixed at the bottom right.
  - **Controls:**
    - Toggle buttons `Videos`, `Shorts` and `Lives`, using `aria-pressed`.
    - An order toggle that reads `Oldest first ↑` or `Newest first ↓`.
    - `Play`, disabled when nothing is selected.
    - `Resume`, shown only when `localStorage[progressKey(...)]` exists.
    - A status line.
  - **Status texts:** `Loading… N`, `Nothing to play`, `Couldn't load the list. Try again.`
  - **Play and Resume:**
    - Resolve the channel id, then call `loadQueueIds`.
    - Resume starts at `resumeIndex(ids, savedId)`; Play starts at 0.
    - Write the queue, with `channelName` taken from `document.title` minus the `(N) ` prefix and the ` - YouTube` suffix.
    - Then `goToVideo`.
  - **Style:** use YouTube CSS variables (`--yt-spec-text-primary`, `--yt-spec-badge-chip-background`, `--yt-spec-10-percent-layer`) so light and dark themes both work.

- [ ] **Step 2: Live check in the browser.**
  - Install the script with Playwright: `page.context().addInitScript({ path: '<abs path>' })`, then open `https://www.youtube.com/@veritasium` and accept any consent screen.
  - Expected:
    - The panel appears under the header.
    - Shorts-only Newest first reaches a count ≥ 100 and opens the newest short at `/watch?v=…`.
    - In-app navigation from `/@veritasium` to `/@NASA` (through search or a link) re-targets the panel. NASA lives Oldest first reaches several thousand items with a visible count. There is never more than one `#ycp-panel`.
    - Opening `/feed/subscriptions` or a watch page removes the panel.
    - A channel without lives (Veritasium, Lives only) shows `Nothing to play`.

- [ ] **Step 3: Commit.** `git add youtube-channel-player.user.js && git commit -m "add channel panel"`

### Task 5: Watch-page playback, mini panel, README

**Files:**
- Modify: `youtube-channel-player.user.js` (browser section)
- Create: `README.md`

**Interfaces:**
- Consumes: `decideOnWatch`, `readQueue`, `writeQueue`, `goToVideo`, `onPage`, `progressKey` (Tasks 1, 4)

- [ ] **Step 1: Implement the controller.**
  - **On every page change to `/watch`:** apply `decideOnWatch(readQueue(), v, lastEndedAt, Date.now())`.
    - `track`: set `index`, `paused = false`, and save `localStorage[progressKey] = ids[index]`.
    - `redirect`: set `index`, then `goToVideo(ids[index])`.
    - `pause`: set `paused = true`.
  - **On `ended`:** a capture-phase listener on `document` for an `ended` event from a `video` inside `#movie_player`. It acts only when:
    - a queue is active and not paused
    - `v === ids[index]`
    - `#movie_player` doesn't have the class `ad-showing`

    Then it sets `lastEndedAt` and moves to the next item. After the last item it clears the queue and shows `Finished` for 5 s.
  - **Error skip:** every 1 s, if `#movie_player .ytp-error` has been visible on the tracked item for 3 s, skip to the next item.
  - **Mini panel** `#ycp-mini`, fixed at the bottom left and only on `/watch` while a queue exists:
    - Tracking: `<channelName> · <Oldest first|Newest first> · <index+1> / <total>` with buttons ◀ (disabled at 0), ▶ and ■ (Stop clears the queue).
    - Paused: `Queue paused · Back to #<index+1>` and ■.

- [ ] **Step 2: Write `README.md`.** Cover what the script does, installing it in Tampermonkey or Violentmonkey, usage, and limits: Shorts play in the normal player, upcoming and live streams are skipped, and resume is per channel and selection. Running the tests: `node --test tests/`, and `YCP_LIVE=1` for the network check.

- [ ] **Step 3: Live check in the browser.** Expected:
  - Play Veritasium videos Oldest first: the mini panel shows `1 / N`.
  - Seek the `video` to `duration - 2` with evaluate: it moves to item 2 and the panel shows `2 / N`.
  - ◀ goes back to 1. ▶ skips.
  - Open an unrelated video from the sidebar: `Queue paused · Back to #…`. Clicking it resumes.
  - If an ad shows (`ad-showing`), the queue doesn't move when the ad ends.
  - Stop removes the panel.
  - Back on the channel page, `Resume` appears and starts at the last tracked item.
  - Run `node --test tests/` again: all pass.

- [ ] **Step 4: Commit.** `git add youtube-channel-player.user.js README.md docs/plans && git commit -m "add queue playback"`
