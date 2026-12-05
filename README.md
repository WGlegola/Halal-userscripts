# Halal userscripts

## YouTube Channel Player

`youtube-channel-player.user.js` adds a **Play channel** bar to every YouTube channel page:

- toggle **Videos**, **Shorts** and **Lives** in any combination
- choose **Oldest first ↑** or **Newest first ↓**
- press **▶ Play** — the script plays through everything you selected, in that order

While a queue is playing, a small panel at the bottom left of the watch page shows the
channel, the order and your position (`37 / 412`), with ◀ previous, ▶ next, ☰ list and ■ stop.

**☰ List** opens the whole queue above the panel — thumbnail, title, length and a
**Video** / **Short** / **Live** tag per item,
earlier ones dimmed, the current one highlighted and kept in view. Click a row to jump to it;
☰ again or Esc closes it. It stays open across videos until you close it.

### Install

- **Safari ([Userscripts](https://github.com/quoid/userscripts)):** in the Userscripts page click
  **+ → New Remote** and paste
  `https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player.user.js`.
  Userscripts then checks for new versions itself (shown in its popup) and the editor's
  update button pulls them.
- **Tampermonkey / Violentmonkey:** open the same URL; the manager offers to install it and
  keeps it updated.

### How it behaves

- **Resume** appears next to Play once you have watched something from that channel with the
  same selection and order; it starts at the last video you reached.
- Your type and order selection is remembered between visits.
- When a queued video ends, the next one starts. If YouTube's autoplay jumps to a different
  video, the script takes you back to the queue.
- Opening an unrelated video pauses the queue; the panel offers **Back to #N**.
- Shorts play in the regular player (the Shorts player loops and never ends).
- Upcoming and currently-live streams are skipped. Videos that YouTube reports as broken
  (removed, private, region-blocked) are skipped after 3 seconds — at most 3 in a row.
  Sign-in, age and bot checks are never skipped.
- The queue belongs to the browser tab and survives reloads of that tab. A queue saved by an
  older version fills in its titles and tags by itself when you open the list.
- The panels follow YouTube's light or dark theme.

### How the list is built

YouTube keeps hidden per-channel playlists, newest first: all uploads (`UU…`), videos
(`UULF…`) and lives (`UULV…`). The script reads them through YouTube's own web API without
your cookies. Videos-only and Lives-only read one list. Any other selection reads all uploads
(for the order) plus the videos and lives lists (to tag each item); whatever is in neither is a
Short — the Shorts playlist (`UUSH…`) itself stops at 100 items. Oldest first is the same list
reversed.

### Tests

```sh
node --test                                  # unit tests (Node 24, no dependencies)
YCP_LIVE=1 node --test tests/live.test.js    # also checks against live YouTube
```

Behind an HTTP proxy, add `NODE_USE_ENV_PROXY=1` to the live run.

### Releasing

Bump `@version` in the script header and copy the header into `youtube-channel-player.meta.js`
(the file Userscripts polls) — `node --test` fails if the two differ.
