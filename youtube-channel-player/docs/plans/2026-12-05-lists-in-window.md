# Lists in the window, playlists as lists — plan (v0.7.0)

Decided with the user (2026-12-05):
- Creating and editing lists moves into the Saved lists window.
- The channel page keeps one smart button.
- Any YouTube playlist can be a saved list. Playlists are not mixed with other sources.

## Model

**Saved list** (`localStorage` `ycp:lists`, keyed by `id`):

```
{ id, source: 'channel' | 'playlist',
  channelId?, playlistId?, name, owner?,            // owner: playlist author
  kinds?,                                           // channel lists only
  order: 'oldest' | 'newest' | 'forward' | 'reverse',
  lastId, lastTitle, position, total, createdAt, updatedAt }
```

- **Ids:** new lists get `l<time36><rand36>`. Old lists keep their ids (`UC…:kinds:order`).
- **Normalising old lists:** `source: 'channel'` and `name: channelName`.
- **The running queue** (`sessionStorage`) gains `listId`, `source`, `playlistId` and `name`. Progress is recorded into `lists[queue.listId]`.

## Core (TDD, `tests/core.test.js`)

| Function | Behaviour |
|---|---|
| `parseSourceUrl(text)` | Accepts a channel URL, path, `@handle` or `UC…` id → `{type:'channel', ref}`. Accepts a playlist URL (`list=`, including on `watch`) or a bare `PL…` / `OL…` id → `{type:'playlist', playlistId}`. Returns `{error}` for mixes (`RD…`) and private lists (`WL`, `LL`, `LM`), and `null` for anything else. |
| `newListId(now, random)` | Builds an id for a new list. |
| `normalizeLists(lists)` | Sets `source` and `name` on old entries. |
| `createList(draft, now, id)` | Makes a new entry with no position yet. |
| `editList(lists, id, {kinds, order}, now)` | Keeps `lastId`. Clears `position`/`total` until the next play. |
| `findDuplicate(lists, draft)` | Same source, same channel or playlist, same kinds and order. |
| `listsFor(lists, {channelId \| playlistId})` | That source's lists, most recent first. |
| `orderLabel(order)` | `Oldest first` / `Newest first` / `Playlist order` / `Reversed`. |
| `selectionLabel(list)` | `Videos + Shorts · Oldest first` or `Playlist · Reversed`. |
| `buildPlaylistQueue(items, order)` | Playable items only, deduplicated, reversed for `reverse`, `kind: null`. |
| `parsePlaylistInfo(json)` | Title from `metadata.playlistMetadataRenderer.title`. Owner from the header avatar text `by X`. |
| `channelNameFromUploads(title)` | Strips `Uploads from `. |
| `recordProgress` | Writes to `queue.listId` (legacy id as fallback). Carries `source`, `playlistId`, `name` and `owner`. |

## Data (TDD, `tests/data.test.js`)

| Function | Behaviour |
|---|---|
| `loadPlaylist(playlistId, order, onProgress)` | Loads a playlist in the given order. |
| `fetchSourceInfo(source)` | Reads the first page. For a channel it returns `{name}` (from "Uploads from X"); for a playlist, `{name: title, owner}`. A missing or private playlist throws with `userMessage`. |
| `loadSource(list, onProgress)` | Loads a channel list or a playlist. |
| `fetchSync(queue)` | Playlists are always `{mode:'full'}`, because they change anywhere, not just at the top. |

## Browser (live checks in Playwright)

- **`startList(list, opts)`** replaces `startQueue`. Play, Continue and "Save & play" all go through it.
- **Page bar on channel pages and playlist pages** (`/playlist?list=`):
  - no list yet → `≡▶ Save to lists`, which opens the window with a new-list draft for this source
  - lists exist → `▶ Continue · <selection>` (the most recent one) and `✎ Edit` (or `✎ N lists`), which opens the window with this source's rows highlighted
- **The window:**
  - `＋ New list`: a source field (prefilled from the page, or paste a link → look up its name), type toggles for channels, an order toggle, and Save / Save & play / Cancel. A duplicate shows "Already saved" and highlights the existing list.
  - Each row gets `✎ Edit`, which edits types and order inline.
  - Playlist rows link to `/playlist?list=` and show `by Owner`.
- **Queue panel:** shows `q.name`, and order labels come from `orderLabel`.
- The old channel-bar toggles and Play/Resume go away. `ycp:settings` stays as the default for new channel lists.

## Release

- Bump `@version` to 0.7.0 and sync the `.meta.js` file.
- README: rewrite "Using it" for the new flow and playlists; new screenshots.
