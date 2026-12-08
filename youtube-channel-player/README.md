# YouTube Channel Player

Keep up with the channels and playlists you choose, without digging through YouTube's
recommendations to find what they posted. Save a channel or a playlist as a list, and the script
plays it through in order, remembers where you got to, and lets you know when a list you've
finished has new videos. Then one click plays just those.

For each channel, pick **Videos**, **Shorts** and/or **Lives** and **oldest** or **newest first**.
Playlists play in their own order or reversed. YouTube's autoplay can't pull you off the list.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/queue-list-dark.png">
    <img src="screenshots/queue-list-light.png" width="460" alt="The queue list: thumbnails, titles, Video / Short / Live tags and lengths, with the current video highlighted">
  </picture>
</p>

**[⬇ Install](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js)** ·
version 0.9.3 · Safari ([Userscripts](https://github.com/quoid/userscripts)), Chrome / Firefox / Edge
([Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/))

Find it useful? Tips are welcome: [☕ Buy me a coffee](https://buymeacoffee.com/wojciechg).

## Features

- **Saved lists of channels and playlists:** each list remembers your position. Continue, edit,
  restart or remove any list from one window, reachable from YouTube's top bar.
- **New on finished lists:** lists you've watched to the end are checked for new videos. A badge
  on the top-bar icon and a `2 new` tag on the list show them, and Continue plays just those.
- **Any mix of types:** a channel's videos, Shorts and live streams, alone or together, in true
  upload order.
- **Oldest or newest first:** binge a channel from its first upload, or catch up from the latest.
  Playlists play in their own order or reversed.
- **Plays through by itself:** when a video ends, the next one starts, also when you skip to the
  end with the arrow keys or the progress bar. YouTube's autoplay can't pull you off the list.
- **Queue list:** every item with its thumbnail, title, length and a **Video** / **Short** /
  **Live** tag. Click any row to jump there.
- **Stays in sync:** picks up new uploads by itself, or when you press **⟳**, while you watch.
- **Export / import:** take your lists to another browser, or keep a backup. Importing merges
  instead of overwriting.
- **Light and dark:** follows YouTube's theme.
- **Out of the way in fullscreen:** shows and hides together with YouTube's player controls.
- **Big channels:** thousands of uploads load in seconds, with a live count.
- **Private by design:** talks only to YouTube, without your cookies. Nothing is sent anywhere
  else.

## Install

| Browser | Steps |
|---|---|
| **Safari** (macOS / iOS) | Install [Userscripts](https://apps.apple.com/app/userscripts/id1463298887). Open its page, click **+ → New Remote** and paste the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js). |
| **Chrome, Edge, Firefox** | Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/), then open the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-channel-player/youtube-channel-player.user.js). The manager offers to install it. |

**Updates are automatic.** The script carries its own update address:
- **Userscripts** lists new versions in its popup, and the editor's update button applies them.
- **Tampermonkey and Violentmonkey** update on their usual schedule.

## Using it

### 1. Save a channel or a playlist

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/channel-bar-dark.png">
  <img src="screenshots/channel-bar-light.png" width="680" alt="A channel's header with Continue and Edit buttons for its saved list">
</picture>

Every channel page (`/@handle`, `/channel/…`, `/c/…`, `/user/…`, any tab) and every playlist page
(`/playlist?list=…`) gets one button under its header:

- **≡▶ Save to lists:** opens the Saved lists window with this channel or playlist filled in.
  - For a channel, pick **Videos / Shorts / Lives** and **Oldest first ↑ / Newest first ↓**.
  - For a playlist, pick **Playlist order** or **Reversed**.
  - Then **Save**, or **Save & play**.
- **▶ Continue · <selection>** and **✎ Edit:** shown once the channel or playlist has a list.
  - **Continue** carries on where you stopped.
  - **Edit** opens the window with this source's lists highlighted. With several lists it reads
    **✎ 2 lists**.

<img src="screenshots/playlist-bar.png" width="240" alt="A playlist page's header with Continue and Edit buttons">

### 2. The Saved lists window

<img src="screenshots/topbar-button.png" width="234" alt="The Saved lists icon in YouTube's top bar">

Three things open the window:
- the icon in YouTube's top bar, on every page. It shows a red count when finished lists have
  new videos (see [6](#6-new-videos-on-finished-lists)).
- **✎ Edit** under a channel or playlist,
- the same icon on the queue bar.

Lists are shown most recently watched first:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/saved-lists-dark.png">
    <img src="screenshots/saved-lists-light.png" width="680" alt="The Saved lists window: a new playlist being added from a pasted link, three saved lists with progress and Continue / Edit / Start over / Remove, and Export / Import / Remove all at the bottom">
  </picture>
</p>

- **＋ New list:** paste a channel or playlist link (or an `@handle`). The window looks up its name,
  then you pick types and order as above. Adding a channel and selection that's already saved
  points you to the existing list instead.
- **▶ Continue:** works from any page. It reloads the list, new uploads included, and jumps to the
  saved video. On a finished list tagged `2 new`, it plays just the new videos.
- **✎ Edit:** changes types and order in place. If the saved video is still in the new
  selection, Continue finds it there.
- **↺ Start over:** goes back to the first item, and forgets which videos you've seen.
- **🗑 Remove:** the list goes away, with a few seconds to **Undo**.
- **⤓ Export:** saves all your lists to a file (`youtube-channel-player-lists-<date>.json`).
- **⤒ Import:** reads such a file, for example in another browser or after Safari cleared site
  data. It adds and merges, and never removes anything:
  - lists you don't have here are added,
  - for a list you have in both places, the copy you used last wins,
  - the same channel and selection saved separately in two browsers becomes one list,
  - videos you've seen on finished lists are combined, so nothing old shows up as new.

  The window then says what happened (`Imported: 2 added, 1 updated`) and highlights those lists.

**Start over**, **Remove**, **Remove all** and **Import** ask first, right where you clicked:
`Start over? Back to #1, and seen videos are forgotten.  [Cancel] [↺ Start over]`. Import reads
the file before asking, so the question says what it would do (`Import lists.json? 2 to add, 1 to
update`); a file that changes nothing just says `Already up to date`. **Cancel** is selected, so
Enter never does the risky thing by accident, and **Esc** dismisses the question.

### 3. While watching

<img src="screenshots/queue-bar.png" width="430" alt="The queue bar: list name, order, position, then previous, next, sync, list, saved lists and stop buttons">

A small bar sits at the bottom left of the video page. It shows **list · order · position**
(`10 / 6212`), then:
- **◀** previous and **▶** next
- **⟳** sync
- **☰** the queue list
- the saved-lists icon
- **■** stop

**In fullscreen** it behaves like YouTube's own controls. It appears just above the progress bar
when you move the mouse and fades out with them, so nothing covers the video while you watch.
It stays put while the pointer is on it, and an open list closes when it fades.

### 4. The queue list

Click **☰** to open the whole queue above the bar (screenshot at the top).
- Earlier items are dimmed.
- The current one is highlighted and kept in view.
- Clicking a row jumps to it.

**☰** again or **Esc** closes it. Otherwise it stays open from video to video.

### 5. New uploads

A running list keeps itself up to date. It checks for new uploads:
- every 30 minutes,
- when you come back to the tab,
- before it finishes, so it rolls straight on into anything new.

**⟳** checks right away and says `+3 new` or `Up to date`. New items are tagged **New** in the
list, where their date puts them: at the end for oldest first, at the top for newest first. The
playing video stays put.

For channels a check reads only the 100 newest uploads, and after a longer break it reloads the
whole list. Playlists are always reloaded in full, since items can be added anywhere in them.

### 6. New videos on finished lists

<img src="screenshots/topbar-badge.png" width="225" alt="The Saved lists icon in YouTube's top bar with a red badge: 2">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="screenshots/new-videos-dark.png">
  <img src="screenshots/new-videos-light.png" width="680" alt="A finished playlist in the Saved lists window, 3 / 3, tagged 2 new">
</picture>

Once you reach the end of a list, the script keeps an eye on it. Every 30 minutes it looks for
videos the list didn't have when you finished it: new uploads on a channel, or videos added
anywhere in a playlist. When it finds some:
- the top-bar icon gets a red badge with the number of new videos (`9+` above nine),
- the list's row in Saved lists says `2 new`.

**Continue** then plays just the new videos, in the list's order, and stops: it doesn't go on into
ones you've seen. Clicking an older video in the queue list switches back to playing straight on.
The tag and badge clear as soon as the list plays.

Checks run only while a YouTube tab is open; a userscript can't watch in the background.
**Start over** or changing a list's types forgets what was seen.

### 7. Wandering off

<img src="screenshots/queue-paused.png" width="351" alt="Queue paused, with Back to #10, sync, list, saved lists and stop buttons">

Open an unrelated video and the list pauses instead of dragging you back. **Back to #N** returns
to it, and **■** ends it.

## Good to know

- **Shorts play in the regular player**, not the Shorts swipe view. The Shorts player loops
  forever and would never move on.
- **Upcoming and currently live streams are skipped.** Past streams play like videos.
- **Broken videos** (removed, private, blocked in your country) are skipped after 3 seconds, at
  most three in a row. After that the bar says so, and **▶** carries on. Sign-in, age and
  "confirm you're not a bot" checks are never skipped.
- **Playlists** play in their owner's order or reversed. They can't be filtered by type, since
  YouTube doesn't say which items are Shorts. Mixes (`RD…`) and private lists such as Watch later
  and Liked videos can't be read without your account, so they can't be saved.
- **The running list belongs to the tab.** It survives reloads of that tab, and another tab can
  run its own. Saved lists are shared by all tabs.
- **Saved lists live in this browser only.** They're kept in YouTube's site storage, so another
  browser or device doesn't see them, and clearing YouTube's website data deletes them. Safari can
  also clear a site's storage after a while without visits. **⤓ Export** now and then keeps a
  backup; **⤒ Import** brings lists into another browser.
- **YouTube's Shorts playlist stops at 100 items**, so the script works out Shorts itself (see
  below).
- **New-video checks need an open YouTube tab.** A userscript has no background process, so a list
  that got new videos overnight shows its badge a few seconds after you next open YouTube.
- **Lists finished before 0.8.0** start tracking at their first check: what they hold then counts
  as seen, so no badge appears for them until something new is added.

## How it works

Every channel has hidden, always-up-to-date playlists, newest first: all uploads (`UU…`), videos
(`UULF…`) and live streams (`UULV…`). The script reads them through YouTube's own web API,
page by page, without your cookies.

- **Videos only** or **Lives only** reads that one list.
- **Any other selection** reads all uploads (for the order) plus the videos and lives lists, in
  parallel. Each upload is tagged by which list it is in, and whatever is in neither is a Short.
- **Oldest first** is the same list reversed.
- **A saved playlist** is read the same way, page by page, in its own order.

Playback is the script's own queue: each item opens as a normal `/watch?v=…` page, and when the
video ends (ads excluded) the next one opens. Jumping to the end (arrow keys, End, a click at the
end of the progress bar) counts too: YouTube then stops the video short of its end and shows its
ended state without the video's usual end event, so the script watches for both.

**New videos on finished lists.** When a list reaches its end, the ids it holds are saved with it,
and every video played afterwards is added. Each visible YouTube tab checks finished lists every 30
minutes, one at a time: for a channel, the first page of each list its selection needs; for a
playlist, the whole playlist. Anything not among the saved ids is new. The check time is saved
before the request, so other tabs skip that list, and a list that's playing is left to its own
sync. Continue on a list with new videos runs a catch-up queue that moves only through the new
ones, then stops.

Stored in the browser:

| Key | Where | What |
|---|---|---|
| `ycp:lists` | localStorage | saved lists: channel or playlist, selection, last video, position, when; for finished lists also what was seen and what's new |
| `ycp:settings` | localStorage | default types and order for new channel lists |
| `ycp:queue` | sessionStorage | the running list (this tab only) |
| `ycp:list-open` | sessionStorage | whether the queue list is open |

## Development

```sh
node --test                                    # unit tests (Node 24, no dependencies)
YCP_LIVE=1 node --test tests/live.test.js      # also checks against live YouTube
```

Behind an HTTP proxy, add `NODE_USE_ENV_PROXY=1` to the live run. Tests run from this folder or
the repository root.

**Releasing:** bump `@version` in the header of `youtube-channel-player.user.js` and copy the header
into `youtube-channel-player.meta.js`. That's the file userscript managers poll for updates, and
`node --test` fails if the two differ.

Design notes: [docs/specs](docs/specs) · build plans: [docs/plans](docs/plans).
