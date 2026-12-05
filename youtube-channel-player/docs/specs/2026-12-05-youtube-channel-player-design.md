# YouTube Channel Player — design

## Intent
A userscript that adds a control panel to YouTube channel pages: toggle any mix of
**Videos / Shorts / Lives**, choose **Newest first** or **Oldest first**, press Play, and it
plays through the selected channel media in that order.

## Goals
- Any combination of the three types, in either order, behaves the same way.
- Plays through the whole channel unattended (auto-advance on video end).
- Works across YouTube's in-app (SPA) navigation, not only on full page loads.

## Non-goals
- No YouTube playlist sidebar, no saved YouTube playlists, no account writes.
- No members-only content, no build tooling, no external services.

## Anti-goals
- Hijacking playback when the user has wandered off to an unrelated video.
- Breaking YouTube's normal behavior when no queue is active.

## Approaches
1. **Script-run queue for every combination — picked.** One mechanism, consistent
   controls, least dependence on undocumented YouTube features.
2. Hybrid: native YouTube playlist when it fits (one type or all, newest first), own queue
   otherwise. Rejected: two behaviors to learn and maintain.
3. Temporary native playlists via the undocumented 50-video `watch_videos` endpoint.
   Rejected: chunk hops every 50 videos, can break without notice.

## Design
- **Single file** `youtube-channel-player.user.js`, `@match https://www.youtube.com/*`,
  `@grant none` (runs in page context to read `ytcfg`). Works in Tampermonkey/Violentmonkey.
- **Channel detection:** `/@handle`, `/channel/UC…`, `/c/…`, `/user/…` (any tab). Re-checked
  on YouTube's `yt-navigate-finish` event. Channel ID from the URL when it's `/channel/UC…`,
  otherwise resolved through YouTube's internal `navigation/resolve_url` endpoint.
- **Panel:** inserted under the channel header; floating fallback if the header can't be
  found. Three type toggles (default: Videos), order toggle, Play button. Last-used
  settings remembered.
- **Building the list:** YouTube keeps per-channel auto-playlists, newest first:
  `UU…` all uploads, `UULF…` videos, `UUSH…` shorts, `UULV…` lives (same channel-ID suffix).
  - Videos only → `UULF…`; Lives only → `UULV…`; all three → `UU…`
  - anything with Shorts → `UU…` minus the excluded types' playlists. `UUSH…` is never
    used: it stops at 100 items with no further pages (checked 2026-12-05), while
    `UU − UULF − UULV` matched its order exactly.
  - Videos + Lives → `UU…` filtered to items in `UULF…` or `UULV…` (keeps true upload order)
  - Oldest first → reverse.
  Fetched page by page through the internal `browse` endpoint (anonymous request).
  Skips unplayable items: private/deleted, upcoming, currently live.
- **Playback:** queue lives in `sessionStorage` (per tab, survives reloads). Each item
  opens as `/watch?v=ID` (so Shorts play in the normal player and fire "ended").
  On `ended` of the queued video (not during ads) → next item. If YouTube's own autoplay
  jumps away right after a queued video ends, the script redirects to the queued next.
  If the player shows an error, auto-skip after 3 s.
- **Watch-page mini panel** while a queue is active: channel name, order, position
  (e.g. `37 / 412`), ◀ prev, ▶ next, ■ stop. If the user opens an unrelated video, the
  queue pauses and the panel offers "Back to #37".

## Calls made without asking (correct any)
- **Resume:** last played item is remembered per channel + selection in `localStorage`;
  the channel panel then shows a Resume button next to Play.
- Defaults: Videos only, Oldest first.
- Shorts play in the regular player, not the Shorts UI.

## Left to the builder
- Exact DOM anchor for the panel, styling (match YouTube light/dark).
- Parsing details of the `browse` response (walk the JSON generically to survive layout
  changes), list caching between Play and Resume.

## Addendum — queue list (approved 2026-12-05)

**Intent:** see what's queued, where you are and what's next, and jump anywhere, without
leaving the watch page.

- **☰ List** button on the watch-page mini panel (both playing and paused states) opens a
  scrollable list *above* the panel; ☰ again or Esc closes it. Open/closed is remembered
  per tab, so it stays open across videos.
- Each row: number, thumbnail, title (up to two lines), length. Earlier items dimmed,
  current item highlighted and kept in view; clicking a row jumps there.
- Titles and lengths come from the playlist data already downloaded (no extra requests) and
  are stored with the queue. Queues saved before this change show "Video #N".
- Thumbnails load lazily (`i.ytimg.com/vi/<id>/mqdefault.jpg`); thousands of rows are fine.
- Placement rejected: YouTube's right-hand sidebar (more fragile DOM, not what was asked).

## Addendum — type tags, titles, theme (2026-12-05)

- Each list row carries a **Video / Short / Live** tag. Mixed selections read all uploads plus
  the videos and lives lists (in parallel) and tag by membership; the rest are Shorts.
- A stored queue missing titles or tags (older version, or storage full) is re-read once when
  the list renders and filled in.
- Panels use their own light/dark palette keyed on YouTube's `html[dark]`; YouTube's
  `--yt-spec-*` variables are no longer defined (checked 2026-12-05).

## Addendum — fullscreen (2026-12-05)

YouTube's fullscreen keeps the whole page fullscreen, so the fixed watch-page panel covered the
video. In fullscreen the panel now follows the player's controls: positioned 8 px above
`.ytp-chrome-bottom`, hidden (fade) while `#movie_player` has `ytp-autohide`, kept while hovered,
and an open list closes when it hides. If the control bar has no usable box (hidden behind an
error screen) the panel keeps its default bottom-left spot. Chosen over hiding it outright or
moving the controls into YouTube's player bar.

## Addendum — sync with new uploads (2026-12-05)

- **⟳** on the watch-page panel syncs the running queue now; the panel briefly shows
  `+N new` (`+N new at the top` for newest first) or `Up to date`.
- **Autosync:** before finishing the queue (new items keep it playing), and whenever the last sync
  is over 30 minutes old while a queue is open on a watch page (checked every minute, so returning
  to an idle tab syncs too).
- **Cheap check:** only the first page (100 newest) of each list the selection needs. If the base
  list has more pages and none of its first page is already in the queue, more than a page was
  uploaded since: reload the full list instead (which also drops deleted videos).
- **Placement:** oldest first appends new items at the end; newest first puts them at the top, by
  date, and shifts the current position so the playing video stays current (user's choice).
- New items carry a **New** tag in the list until played. Resume already reloads the full list.

## Addendum — saved lists manager (2026-12-05)

- A **saved list** = one channel + selection (types, order), created on Play/Resume and updated as
  you watch: channel name, last video (id, title), position / total, created and last-watched
  times. Stored together in `localStorage` `ycp:lists`; replaces the bare `ycp:progress:*` keys,
  which are migrated once (title and channel name looked up from the last video).
- **Saved lists window**, opened from an icon in YouTube's top bar (every page, user's choice),
  a "Saved lists" button on the channel bar and ≡ on the queue panel. Rows sorted by last watched:
  channel, selection, when, last video thumbnail + title, progress bar.
- Per list: **Continue** (works from any page: reloads that channel's list and jumps to the saved
  video), **Start over** (position back to the first item), **Remove** (with a few seconds of
  Undo). **Remove all** asks to confirm.

## Addendum — lists in the window, playlists (2026-12-05)

Creating and editing lists moved into the Saved lists window. Channel and playlist pages keep one
smart button: **Save to lists**, or **▶ Continue · <selection>** + **✎ Edit**. Any YouTube playlist
can be a saved list (its own order or reversed; no type filter; mixes and private lists refused).
Lists now have their own ids, so types and order can be edited in place. Plan:
`docs/plans/2026-12-05-lists-in-window.md`.

## Addendum — new videos on finished lists (2026-12-05)

**Why:** once a list is watched to the end, the user wants to know when it gets something new
without opening each channel or playlist.

- **Finished list:** one whose saved position is its last item (position = total).
- **Checks** run only while a YouTube tab is open (a userscript has no background; no system
  notifications): on page load and then every 30 minutes per finished list. The check time is
  stored with the list, so several tabs don't repeat each other's checks.
- **What's new:** any video not in the list when it was finished. The list keeps the ids it had at
  that point, so this works for both orders (newest first puts new uploads at the top, before the
  finish) and for playlists, where videos can be added anywhere. Channels: the first page of each
  needed list (1–3 requests). Playlists: the whole playlist.
- **Saved lists window:** the row shows a `N new` tag next to its position.
- **Top-bar icon:** a red badge with the number of new videos across lists (`9+` above nine),
  tooltip "N new videos in M lists"; other tabs follow through the `storage` event.
- **Continue** on a list with new videos starts at the first new one; they keep the queue list's
  **New** tag until played. The row tag and the badge clear once the list is started.

### Approaches

1. **Remember the ids at the finish (picked).** Exact for every order and source; costs some
   storage per finished list.
2. **Count what comes after the last video.** No extra storage, but misses everything for newest
   first and for playlists that add to the top.
3. **Compare totals.** Cheapest, but deletions hide additions and it can't say which are new.

Not included: system notifications, a marker on the channel/playlist page button.

## Addendum — export / import (2026-12-05)

**Why:** saved lists live in one browser's storage. Moving them to another browser (or device)
and keeping a backup (Safari may clear site storage) needs a way out and back in. Automatic sync
through a GitHub Gist was considered and set aside for now (token handling, merge on every write).

- **Export** (Saved lists footer) downloads `youtube-channel-player-lists-YYYY-MM-DD.json`:
  `{ app: 'youtube-channel-player', version: 1, exportedAt, lists }`.
- **Import** reads such a file and merges it; it never removes a list.
  - A list missing here is added. The same list (same id, or the same source + selection + order
    saved separately in two browsers) is merged: the copy with the later last activity wins;
    if both are finished with the same selection, what was seen is combined.
  - Anything malformed is skipped and counted; a file that isn't an export is refused.
  - The footer says what happened (`2 added, 1 updated`) and the changed lists are highlighted.

## Addendum — confirm risky actions (2026-12-05)

User's choice: **Start over**, **Remove** and **Import** ask first, inline (no browser pop-up).
- Row actions turn into `<question> [Cancel] [<action>]` in place; Remove keeps its Undo too.
- Import reads the file first and asks with what it would do (`Import <file>? 1 to add, 2 to
  update`); a file that changes nothing just says `Already up to date`.
- **Remove all** moves from the browser dialog to the same inline footer question (consistency).
- Esc cancels a pending question before it closes the window. One question at a time.
