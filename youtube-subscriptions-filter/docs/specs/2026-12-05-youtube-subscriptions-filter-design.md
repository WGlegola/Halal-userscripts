# YouTube Subscriptions Filter — design

## Intent
YouTube's Subscriptions feed is meant to show only the channels you chose. It no longer does that
well:
- it mixes in a **Most relevant** shelf, which is YouTube's algorithm,
- it adds a **Shorts** shelf,
- it shows only 3 huge thumbnails per row (it used to show many more),
- there's no way to narrow it down.

This userscript turns the feed into a dense list of what your channels uploaded, with filters you
can switch between instantly. It's a sibling of the YouTube Channel Player in this repo, with the
same aim: keep up with the channels you chose, without YouTube's suggestions.

## Goals
- Hide **Shorts** and **Most relevant**. Each has a switch and is hidden by default.
- Choose how many **videos per row**.
- **Saved filters**, switched with one click from a minimal bar above the feed. Each filter holds:
  - channels
  - keywords
  - excluded words
  - length
  - video types
- **Hide watched** videos (a switch, on by default).
- **Muted channels**: never shown, whatever filter is active. The one exception is the Shorts
  shelf, when it's switched on: its cards have no channel to recognize.
- Keeps working after YouTube's in-app navigation and as the feed loads more videos.

## Non-goals
- Nothing outside `/feed/subscriptions` for now. That includes grid size on Home and channel pages.
- No writes to the account: it never unsubscribes and never uses YouTube's "Not interested".
- Not in v1:
  - Export / Import
  - an age filter
  - a quick-search box
  - dismissing single videos
  - reordering filters
- No build tooling, no external services.

## Anti-goals
- **Failing closed.** When the script can't read a card, the card stays visible. It must never
  blank the feed.
- **Flicker.** Hidden cards must never appear, even briefly.
- **A busy bar.** The bar above the feed holds the filter buttons and a ⚙, nothing else.
  Settings live in a window.

## Approaches
1. **Hide cards on the page (picked).**
   - YouTube renders its feed as usual. The script reads each card and hides the ones that don't
     pass.
   - Switching filters is instant because every card stays in the page.
   - All of YouTube's card features keep working: hover preview, ⋮ menu, Watch later.
   - Risk: YouTube changes its card markup. The Channel Player lives with the same risk.
2. **Filter YouTube's data before it renders.**
   - Rejected: switching filters would need the feed reloaded, because dropped items are gone.
   - Wrapping YouTube's requests can also break page loading, not just the filters.
3. **Build its own feed from the channels' uploads.**
   - Rejected: several times the work (cards, watched state, menus) and hundreds of requests.

## The page as it is (checked 2026-12-05: signed in, 1440 px wide, 92 subscriptions)
- **Grid:** `ytd-browse[page-subtype="subscriptions"] ytd-rich-grid-renderer`.
  - It has `elements-per-row=3` and inline CSS variables `--ytd-rich-grid-items-per-row: 3`,
    `--ytd-rich-grid-item-min-width: 331.6px` and `--ytd-rich-grid-item-max-width: 700px`.
  - Its `#contents` is a flex container.
- **Children of `#contents`, in order:**
  1. a `ytd-rich-section-renderer` holding the "Latest" header (`ytd-shelf-renderer` with an
     "All subscriptions" button),
  2. the first row of 3 latest cards,
  3. a section holding the **Most relevant** shelf: a `ytd-rich-shelf-renderer` **without**
     `is-shorts`, 3 cards, Show more,
  4. a section holding the **Shorts** shelf: a `ytd-rich-shelf-renderer[is-shorts]` with 5 cards,
  5. the rest of the latest cards (`ytd-rich-item-renderer`),
  6. one `ytd-continuation-item-renderer`.

  Each batch loads about 100 cards. After 4 scrolls the feed held about 500.
- **Shorts** appeared only in the Shorts shelf. None of the first ~500 grid cards was a Short.
- **A card:**
  - Structure: `ytd-rich-item-renderer > #content > yt-lockup-view-model`. The inner div carries
    the class `content-id-<videoId>`.
  - Title: in `h3`.
  - Metadata: `yt-content-metadata-view-model`, for example "Some Creator · 164K · 2h ago". The
    channel name there is an `a[href^="/@handle"]`.
  - Duration: in a `badge-shape`, for example `31:23` or `1:03:21`.
- **Live now:** `badge-shape.ytBadgeShapeThumbnailLive` (text "LIVE"). A finished stream says
  "Streamed 3w ago" and counts as a normal video.
- **Collaboration videos** (12 of about 500) have no channel link. The byline is plain text such as
  "Alpha Channel and Beta Channel" or "Gamma Channel and 2 more".
- **Watched progress:** `yt-thumbnail-overlay-progress-bar-view-model`, whose segment element has
  `style="width: N%"`.
- **Upcoming / premieres and members-only:** none appeared in the checked feed, so their markers
  are unknown.
- **Subscriptions list:**
  - `fetch('/feed/channels')` (same origin, the cookies go with it) returns `ytInitialData` with
    one `channelRenderer` per channel.
  - Each has `channelId`, `title.simpleText` and
    `navigationEndpoint.browseEndpoint.canonicalBaseUrl` (`/@handle`).
  - All 92 came in one page, with no continuation.
- **Grid size:** a stylesheet rule
  `--ytd-rich-grid-items-per-row: 5 !important; --ytd-rich-grid-item-min-width: 160px !important`
  gave 5 per row. The second row then started a few pixels to the right (first-column margin),
  which needs a fix.

## Design

### Files and header
- New folder `youtube-subscriptions-filter/`. Same layout as the Channel Player:
  - `youtube-subscriptions-filter.user.js` and `youtube-subscriptions-filter.meta.js` (the header
    only, enforced by a meta test)
  - `README.md` and `screenshots/`
  - `tests/` (node:test) and `docs/`
- A line about it in the root `README.md`, with the same tip link.
- Header:
  - `@match https://www.youtube.com/*`, so it's present when YouTube navigates to the feed in-app
  - `@grant none`, `@noframes`, `@namespace halal-userscripts`
  - `@version 0.1.0`
  - `@updateURL` / `@downloadURL` on raw GitHub, like the Channel Player
  - `@run-at document-start`, so the stylesheet is in place before the feed first paints.
    Everything else waits for the DOM.
- **Read the page, not YouTube's internals.** The script reads only the DOM and same-origin
  fetches, never element properties such as Polymer's `.data`. Safari's Userscripts may run it in
  an isolated world where those properties aren't visible.

### Scope and navigation
- All CSS is scoped to `ytd-browse[page-subtype="subscriptions"]`, so it has no effect on other
  pages.
- On `yt-navigate-finish` and on first load: if the path is `/feed/subscriptions`, insert the bar
  and start watching the grid. Otherwise disconnect.
- If the grid never appears (10 s), do nothing. No floating fallback panel.

### Reading a card
- `readCard(el)` returns these fields; any field it can't read is `null`:
  - `id`, `title`
  - `handle`: lowercased `@handle` from the channel link
  - `byline`: the channel text of the metadata row
  - `seconds`: the duration
  - `live`, `upcoming`, `members`: booleans
  - `watched`: the progress percentage
- A card with no title and no id is left visible and skipped.
- Cards are processed by a `MutationObserver` on the grid's `#contents`. Its callbacks run before
  the browser paints, so newly appended cards are hidden before they are ever seen.
- A card is read again when its `content-id-…` changes, in case YouTube reuses the element.

### Visibility
A card in the main grid is hidden (a class with `display: none`) when any of these is true:
1. its channel is muted,
2. Hide watched is on and `watched ≥ 90`,
3. a filter is active and the card doesn't match it.

The two shelves are hidden whole, by classes on the grid: Shorts (`[is-shorts]`) and Most relevant
(the other `ytd-rich-shelf-renderer`). Recognizing them doesn't depend on YouTube's display
language.

**The shelves and filters:**
- **A filter is active:** both shelves are hidden, whatever their switches say. A filter view
  shows only matching videos from the main list.
- **All is active:** each shelf follows its switch. When Most relevant is shown, muted channels and
  Hide watched apply to its cards too, including cards that Show more adds. Its cards use the same
  markup as the main grid.
- **Shorts shelf cards:** left alone. They have no channel link to mute by.

**Muted collaborations:** a collaboration card (no channel link) is hidden when its byline contains
a muted channel's name. This is the same rule filters use to match collaborations.

Changing a filter, a switch or the muted list re-evaluates every card already loaded, at once.

### Filter matching
- **Text:** keywords, excluded words and names are compared ignoring capitals and accents
  (NFD, strip combining marks, lower-case), so "wyjasnil" matches "WYJAŚNIŁ".
- **Keywords match at the start of a word**, not anywhere in the title. "ai" matches "AI" and
  "AIs" but not "said". Excluding "ad" doesn't hide "made". "wyjaśni" still matches "wyjaśnił", so
  Polish word endings work.
  - A word starts at the beginning of the title or after any character that isn't a letter or a
    digit.
  - Phrases match the same way: "bad rep" matches "BAD REPUTATION".
- **Channel names** (collaboration bylines) match the same way.
- **Channels:** a filter keeps a list of `{ id, handle, name }`. A card matches when:
  - its `handle` equals one of them, or
  - it has no channel link (a collaboration) and its byline contains one of the names.

  An empty list means any channel.
- **Keywords:** the title contains at least one. Phrases are allowed; in the editor they're
  separated by commas. An empty list means any title.
- **Excluded words:** the title contains none of them.
- **Length:** minimum and/or maximum in minutes. A card with no length (live now, upcoming)
  passes.
- **Types:** tick boxes for plain videos, live now, upcoming / premieres and members-only. All are
  ticked by default. A card whose type can't be determined counts as a plain video.
- All the parts above must hold (AND).

### Running out of matches
YouTube loads the next batch when its continuation spinner scrolls into view. With a narrow filter
most cards are hidden, so the spinner stays in view and YouTube keeps loading until the feed ends.
- If YouTube doesn't keep loading in that case, the script triggers the next batch itself while
  fewer than about two screens of matches are visible.
- While it loads, the bar says "Looking further back…". When the feed ends it says
  "No more videos match".

### The bar
```
[ All ] [ Tech ] [ Fitness ]                                         ⚙
```
- **Placement:** inserted above the grid's contents, in place of the "Latest" header row. Keep
  YouTube's "All subscriptions" button, so the bar sits on that line.
- **Buttons:** "All", then one per saved filter in creation order. The active one is highlighted.
  The active filter is remembered between visits.
- **⚙** opens the settings window.

### Mute button
- **Where it shows:** a small **Mute** button appears on the thumbnail when you hover over a card,
  only on cards with a channel link.
- **What it does:** clicking it mutes the channel, so its cards disappear. A toast reads
  "Muted <channel> · Undo" for 6 s.

### Settings window (⚙)
The same look and behaviour as the Channel Player's Saved lists window:
- a dialog that follows YouTube's light/dark theme through `html[dark]`, with the same colour set
  and button style,
- Esc closes it, and focus moves into it.
- Sections:
  1. **Filters:**
     - **Rows:** one per filter, with its name, a short summary ("5 channels · 2 keywords ·
       ≤ 20 min"), ✎ Edit and 🗑 Remove. Remove asks inline, like the Channel Player 0.9.1.
     - **+ New filter** opens the editor in the same window. The editor has:
       - Name
       - Channels: a search box plus your subscriptions as tick boxes, with the ticked ones on top
       - Keywords and Excluded words (comma-separated)
       - Length min / max (minutes)
       - Types (4 tick boxes)
       - Save / Cancel
  2. **Show:** ☐ Shorts ☐ Most relevant ☐ Watched videos. All three are off by default, meaning
     hidden.
  3. **Videos per row:** − N +. "Auto" (YouTube's own) is the default; the range is 2–8.
  4. **Muted channels:** a list with Unmute buttons, plus Add, which uses the same channel picker.
- **Channel list:**
  - Loaded the first time the picker opens, then kept for the page session.
  - Source: YouTube's signed-in `browse` endpoint (`browseId: 'FEchannels'`, `SAPISIDHASH`
    authorization built from the `SAPISID` cookie). It returns the same data as the
    `/feed/channels` page, and continuations use the same path. Checked 2026-12-05: 92 of 92
    channels.
  - If loading fails, the window shows the error and a Retry button.
  - Channels saved in a filter stay listed even after you unsubscribe from them.
  - If `/feed/channels` ever paginates (more subscriptions), follow its continuation.

### Videos per row
- A stylesheet rule on the subscriptions grid sets `--ytd-rich-grid-items-per-row` and lowers
  `--ytd-rich-grid-item-min-width`, both `!important`.
- It also fixes the first-column offset.
- The shelves are left at YouTube's own sizing.

### Storage
In `localStorage`, validated on read. Anything malformed falls back to defaults and is dropped.

| Key | Holds |
|---|---|
| `ysf:filters` | `[{ id, name, channels: [{ id, handle, name }], keywords: [], exclude: [], minMinutes, maxMinutes, types: { videos, live, upcoming, members }, createdAt, updatedAt }]` |
| `ysf:muted` | `[{ id, handle, name }]` |
| `ysf:settings` | `{ showShorts: false, showRelevant: false, showWatched: false, perRow: null }` (`null` = Auto) |
| `ysf:active` | the active filter id, or `null` for All |

### Testing
- **Unit tests (`node --test`) for the pure core:**
  - text normalization
  - duration parsing
  - filter matching, including collaboration bylines and unknown length or type
  - visibility rules
  - storage validation
  - per-row clamping
- **The repo stays free of dependencies.** There's no `package.json` and no DOM library, like the
  Channel Player.
  - Node has no DOM, so `readCard` and the bar, window and grid code are checked in the Playwright
    browser instead of by `node --test`.
  - Cover a regular video, a collaboration, live now, watched, a Short and both shelves.
  - Fixtures in Node would go out of date when YouTube's markup changes anyway, so only a live
    check proves card reading works.
- **Live checks** in the Playwright browser, signed in with the user's Brave YouTube cookies. The
  cookie file is git-ignored and deleted when the work is done.
- **Privacy:** the repo is public, so nothing committed may show the user's subscriptions or watch
  history. That covers test data, fixtures and README screenshots.
  - Screenshots are taken after swapping the cards' titles, channels and thumbnails for public
    ones from a channel page (for example Veritasium), or from a channel page set up the same way.
  - The user can say they're happy to show their real feed instead.

## Calls made without asking (correct any)
- **Name:** "YouTube Subscriptions Filter", in folder `youtube-subscriptions-filter`, key prefix
  `ysf:`.
- **Defaults:**
  - Shorts, Most relevant and watched videos are hidden.
  - Videos per row is Auto.
  - The active filter is remembered.
- **Watched** means at least 90% of the progress bar. Half-watched videos stay visible.
- **Matching:**
  - ignores capitals and accents,
  - matches at the start of a word,
  - comma-separated phrases,
  - all filter parts must hold,
  - unknown length passes the length check,
  - an unknown type counts as a plain video.
- **Collaboration videos** match a filter, and are muted, by channel name. They get no Mute button.
- **Shelves:** both are hidden while a filter is active. In All, a shown Most relevant shelf still
  follows Muted and Hide watched.
- **Testing:** no dependencies. Card reading is checked live in the browser.
- **Privacy:** README screenshots don't show the real feed.
- **Mute** has a 6 s Undo toast.
- **Filters** appear in creation order. Reordering isn't in v1.
- **Run timing:** `document-start`, so the stylesheet goes in before the feed paints.

## To change later (user, 2026-12-05)
- **Collaboration videos:** matching them by the visible byline text is a stopgap.
  - The weaknesses: with "X and 2 more" only the first name is visible, names are looser than
    handles, and there's no Mute button on these cards.
  - Revisit to read the full channel list behind the byline, which YouTube shows when you click
    it, and match by handle.

## Left to the builder
- **Selectors:** check them again before coding. YouTube changes card markup often.
- **Upcoming / premiere and members-only markers:** find them on public pages. A channel with a
  scheduled premiere or stream, and a channel's members-only videos, should show them.
- **First-column offset:** the exact fix with a custom number of videos per row.
- **Loading more:** whether YouTube keeps loading with most cards hidden. If not, how the script
  triggers it.
- **Recycled cards:** handling YouTube reusing card elements.
