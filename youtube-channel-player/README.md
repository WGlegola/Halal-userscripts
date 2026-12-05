# YouTube Channel Player

Play a YouTube channel from start to finish: pick **Videos**, **Shorts** and/or **Lives**,
choose **oldest** or **newest first**, press **Play**, and it plays through the channel
in that order, one video after another.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/queue-list-dark.png">
    <img src="screenshots/queue-list-light.png" width="460" alt="The queue list: thumbnails, titles, Video / Short / Live tags and lengths, with the current video highlighted">
  </picture>
</p>

**[⬇ Install](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js)** ·
version 0.6.0 · Safari ([Userscripts](https://github.com/quoid/userscripts)), Chrome / Firefox / Edge
([Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/))

## Features

- **Any mix of types** — videos, shorts and live streams, alone or together, in true upload order.
- **Oldest or newest first** — binge a channel from its first upload, or catch up from the latest.
- **Plays through by itself** — when a video ends the next one starts; YouTube's autoplay can't
  pull you off the queue.
- **Queue list** — every item with thumbnail, title, length and a **Video** / **Short** / **Live**
  tag; click any row to jump there.
- **Saved lists** — every channel + selection you play is kept with its position; continue,
  restart or remove them from one window, reachable from YouTube's top bar.
- **Stays in sync** — picks up new uploads by itself (or on **⟳**) while you watch.
- **Light and dark** — follows YouTube's theme.
- **Out of the way in fullscreen** — shows and hides together with YouTube's player controls.
- **Big channels** — thousands of uploads load in seconds, with a live count.
- **Private by design** — talks only to YouTube, without your cookies; nothing is sent anywhere else.

## Install

| Browser | Steps |
|---|---|
| **Safari** (macOS / iOS) | Install [Userscripts](https://apps.apple.com/app/userscripts/id1463298887). Open its page, click **+ → New Remote** and paste the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js). |
| **Chrome, Edge, Firefox** | Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/), then open the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js) — the manager offers to install it. |

**Updates are automatic.** The script carries its own update address; Userscripts lists new
versions in its popup (the editor's update button applies them), Tampermonkey and Violentmonkey
update on their usual schedule.

## Using it

### 1. On a channel page

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/channel-panel-dark.png">
  <img src="screenshots/channel-panel-light.png" width="680" alt="The Play channel bar under a channel's header">
</picture>

A **Play channel** bar appears under the header of any channel (`/@handle`, `/channel/…`,
`/c/…`, `/user/…`, on any of its tabs):

- toggle **Videos**, **Shorts**, **Lives** — any combination;
- switch **Oldest first ↑** / **Newest first ↓**;
- **▶ Play** starts from the first item; **Resume** (shown once you've watched something with the
  same selection) continues where you stopped.

While the list loads you see a running count (`Loading… 1200`). A channel with nothing of the
selected type says **Nothing to play**.

### 2. While watching

<img src="screenshots/queue-bar.png" width="353" alt="The queue bar: channel, order, position, previous, next, list and stop buttons">

A small bar sits at the bottom left of the video page:
**channel · order · position** (`10 / 6212`), then **◀** previous, **▶** next, **⟳** sync,
**☰** list and **■** stop.

**In fullscreen** it behaves like YouTube's own controls: it appears just above the progress bar
when you move the mouse and fades out with them, so nothing covers the video while you watch.
It stays put while the pointer is on it, and an open list closes when it fades.

### 3. The queue list

Click **☰** to open the whole queue above the bar (screenshot at the top). Earlier items are
dimmed, the current one is highlighted and kept in view, and clicking a row jumps to it.
**☰** again or **Esc** closes it; otherwise it stays open from video to video.

### 4. New uploads

A running queue keeps itself up to date: it checks for new uploads every 30 minutes, when you come
back to the tab, and before it finishes (so an oldest-first queue rolls straight on into anything
new). **⟳** checks right away and says `+3 new` or `Up to date`. New items are tagged **New** in
the list — at the end for oldest first, at the top for newest first (the playing video stays put).
A check reads only the 100 newest uploads; after a longer break it reloads the whole list.

### 5. Saved lists

<img src="screenshots/topbar-button.png" width="234" alt="The Saved lists icon in YouTube's top bar">

Every channel + selection you play becomes a **saved list** that remembers where you got to. The
icon in YouTube's top bar (on every page), **Saved lists** on the channel bar, or the same icon on
the queue bar opens them all, most recently watched first:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/saved-lists-dark.png">
    <img src="screenshots/saved-lists-light.png" width="680" alt="The Saved lists window: each list with channel, selection, last video, progress and Continue / Start over / Remove">
  </picture>
</p>

- **▶ Continue** — from any page: reloads that channel's list (new uploads included) and jumps to
  the saved video.
- **↺ Start over** — back to the first item.
- **🗑 Remove** — gone, with a few seconds to **Undo**. **Remove all** asks first.

The channel bar's **Resume** continues the saved list for the selection you have picked there.

### 6. Wandering off

<img src="screenshots/queue-paused.png" width="274" alt="Queue paused, with a Back to #10 button">

Open an unrelated video and the queue pauses instead of dragging you back. **Back to #N** returns
to it; **■** ends it.

## Good to know

- **Shorts play in the regular player**, not the Shorts swipe view — the Shorts player loops
  forever and would never move on.
- **Upcoming and currently live streams are skipped**; past streams play like videos.
- **Broken videos** (removed, private, blocked in your country) are skipped after 3 seconds, at
  most three in a row — then the bar says so and **▶** carries on. Sign-in, age and
  "confirm you're not a bot" checks are never skipped.
- **The queue belongs to the tab.** It survives reloads of that tab; another tab can run its own.
  The type and order you picked are remembered for next time.
- **YouTube's Shorts playlist stops at 100 items**, so the script works out Shorts itself (see below).

## How it works

Every channel has hidden, always-up-to-date playlists, newest first: all uploads (`UU…`), videos
(`UULF…`) and live streams (`UULV…`). The script reads them through YouTube's own web API,
page by page, without your cookies.

- **Videos only** or **Lives only** reads that one list.
- **Any other selection** reads all uploads (for the order) plus the videos and lives lists, in
  parallel. Each upload is tagged by which list it is in; whatever is in neither is a Short.
- **Oldest first** is the same list reversed.

Playback is the script's own queue: each item opens as a normal `/watch?v=…` page, and when the
video ends (ads excluded) the next one opens. Stored in the browser:

| Key | Where | What |
|---|---|---|
| `ycp:settings` | localStorage | the types and order you picked |
| `ycp:lists` | localStorage | saved lists: channel, selection, last video, position, when |
| `ycp:queue` | sessionStorage | the running queue (this tab only) |
| `ycp:list-open` | sessionStorage | whether the list is open |

## Development

```sh
node --test                                    # unit tests (Node 24, no dependencies)
YCP_LIVE=1 node --test tests/live.test.js      # also checks against live YouTube
```

Behind an HTTP proxy, add `NODE_USE_ENV_PROXY=1` to the live run. Tests run from this folder or
the repository root.

**Releasing:** bump `@version` in the header of `youtube-channel-player.user.js` and copy the header
into `youtube-channel-player.meta.js` — that is the file userscript managers poll for updates, and
`node --test` fails if the two differ.

Design notes: [docs/specs](docs/specs) · build plans: [docs/plans](docs/plans).
