# YouTube Subscriptions Filter

YouTube's Subscriptions page is supposed to show what the channels you follow have posted. These
days it also mixes in a **Most relevant** shelf that YouTube picks for you and a row of **Shorts**,
and it shows only three huge thumbnails per row. This script takes the page back to what it's for:
your channels' uploads, as many per row as you like, with **saved filters** for when you only want
some channels or topics.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/feed-dark.png">
    <img src="screenshots/feed-light.png" width="820" alt="The Subscriptions page with five videos per row and filter buttons All, Science, Builds and Long watch above it">
  </picture>
</p>

**[⬇ Install](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/youtube-subscriptions-filter.user.js)** ·
version 0.1.0 · Safari ([Userscripts](https://github.com/quoid/userscripts)), Chrome / Firefox / Edge
([Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/))

Find it useful? Tips are welcome: [☕ Buy me a coffee](https://buymeacoffee.com/wojciechg).

## Features

- **No Shorts, no "Most relevant":** both are hidden by default. Each has a switch to bring it back.
- **More videos per row:** pick 2 to 8, or leave it to YouTube.
- **Saved filters:** one click above the feed shows only what you picked:
  - channels from your subscriptions,
  - words in the title, and words that hide a video,
  - length,
  - type: plain videos, live now, upcoming and premieres, members-only.
- **Hide watched:** videos you've finished stay out of the way.
- **Mute a channel:** hover a video and press **Mute**. You stay subscribed; its videos just stop
  showing here. **Undo** is a click away.
- **Keeps YouTube's own cards:** hover previews, the ⋮ menu and Watch later all still work.
- **Light and dark:** follows YouTube's theme.
- **Private by design:** reads the page and your subscriptions list from YouTube. Nothing is sent
  anywhere else.

## Install

| Browser | Steps |
|---|---|
| **Safari** (macOS / iOS) | Install [Userscripts](https://apps.apple.com/app/userscripts/id1463298887). Open its page, click **+ → New Remote** and paste the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/youtube-subscriptions-filter.user.js). |
| **Chrome, Edge, Firefox** | Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/), then open the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/youtube-subscriptions-filter/youtube-subscriptions-filter.user.js). The manager offers to install it. |

**Updates are automatic.** The script carries its own update address:
- **Userscripts** lists new versions in its popup, and the editor's update button applies them.
- **Tampermonkey and Violentmonkey** update on their usual schedule.

## Using it

### 1. The bar

Open **Subscriptions**. YouTube's "Latest" heading becomes a row of buttons:

```
[ All ] [ Science ] [ Builds ] [ Long watch ]                 ⚙   All subscriptions
```

- **All** shows every upload (minus Shorts, Most relevant, watched videos and muted channels,
  unless you've switched them back on).
- **A filter's button** shows only the videos that match it. The page remembers which one you used
  last.
- **⚙** opens the settings.

With a narrow filter, the page keeps loading older videos by itself until the screen fills. The bar
says **Looking further back…** while it does, and **No more videos match** when your feed has run
out.

### 2. Settings

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/window-dark.png">
    <img src="screenshots/window-light.png" width="460" alt="The settings window: filters, Show switches, videos per row and muted channels">
  </picture>
</p>

- **Filters:** each with a short summary. **✎ Edit** changes it, **🗑 Remove** asks first.
  **＋ New filter** makes another.
- **Show:** tick **Shorts**, **Most relevant** or **Watched videos** to see them again.
- **Videos per row:** **−** and **+** from YouTube's own number; **Auto** hands it back to YouTube.
- **Muted channels:** **Unmute** any of them, or **＋ Add** more from your subscriptions.

Esc closes the window (or a pending question first).

### 3. Making a filter

<p align="center">
  <img src="screenshots/editor.png" width="460" alt="The filter editor: name, channels ticked from your subscriptions, keywords">
</p>

- **Name:** what the button says.
- **Channels:** tick them in the list of your subscriptions (there's a search box). None ticked
  means every channel.
- **Keywords:** comma-separated; a video shows if its title has any of them. Empty means any title.
- **Excluded words:** a title with any of these is hidden.
- **Length:** a minimum and/or a maximum in minutes.
- **Types:** plain videos, live now, upcoming and premieres, members-only.

A video has to pass every part you set. Saving a new filter switches to it.

### 4. Muting a channel

Hover a video: a **🔇 Mute** button appears on its thumbnail. Click it and every video from that
channel disappears from this page; **Undo** in the corner brings them back for a few seconds. The
channel stays in **⚙ → Muted channels** until you unmute it.

## Good to know

- **You need to be signed in.** The Subscriptions page is empty without an account.
- **Words match at the start of a word,** ignoring capitals and accents: `ai` finds "AI" and "AIs"
  but not "said", and `wyjasni` finds "WYJAŚNIŁ".
- **Watched** means the red progress bar is at least 90% full. Half-watched videos stay, so you can
  finish them.
- **Collaboration videos** ("Channel A and Channel B") don't link to a single channel, so they're
  matched and muted by the names shown. "A and 2 more" only shows the first name, and these videos
  have no Mute button.
- **A filter that matches nothing** makes YouTube load your whole feed before the bar says **No
  more videos match**, which can take a minute on a big feed.
- **While a filter is active,** the Shorts and Most relevant shelves are hidden whatever the
  switches say. When the Shorts shelf is shown, muting doesn't apply to it: Shorts cards don't say
  which channel they're from.
- **Only the Subscriptions page is changed.**
- **Filters live in this browser only.** They're kept in YouTube's site storage, so another
  browser or device doesn't see them, and clearing YouTube's website data deletes them.

## How it works

YouTube draws its feed as usual. The script reads each video card (title, channel link, length,
badges, progress bar) and hides the ones that don't pass, before they're painted, so nothing
flickers. Every card stays in the page, which is why switching filters is instant. New cards are
handled as YouTube loads them. The shelves are recognized by YouTube's own markers, not their
(translated) titles.

The channel list in the filter editor comes from YouTube itself: the same signed-in request its
"All subscriptions" page makes.

Stored in the browser (localStorage):

| Key | What |
|---|---|
| `ysf:filters` | your filters: name, channels, keywords, excluded words, length, types |
| `ysf:muted` | muted channels |
| `ysf:settings` | the Show switches and videos per row |
| `ysf:active` | the filter in use (none = All) |

## Development

```sh
node --test      # unit tests (Node 24, no dependencies)
```

Tests run from this folder or the repository root. The page parts (reading cards, the bar, the
window) are checked by hand against the live page.

**Releasing:** bump `@version` in the header of `youtube-subscriptions-filter.user.js` and copy the
header into `youtube-subscriptions-filter.meta.js`. That's the file userscript managers poll for
updates, and `node --test` fails if the two differ.

Design notes: [docs/specs](docs/specs) · build plans: [docs/plans](docs/plans).
