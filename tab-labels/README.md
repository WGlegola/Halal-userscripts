# Tab Labels

Working for several companies at once means a row of tabs that all say "Chat | Microsoft Teams"
or "Google Chat". This script puts the company in front of the title, `[Acme] Chat | Microsoft
Teams`, using rules you write: a regular expression for the address, and the name to show.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/editor-dark.png">
    <img src="screenshots/editor-light.png" width="560" alt="The Tab labels editor: three rules, each an address regex and a company name">
  </picture>
</p>

**[⬇ Install](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/tab-labels.user.js)** ·
version 0.1.0 · Safari ([Userscripts](https://github.com/quoid/userscripts)), Chrome / Firefox / Edge
([Tampermonkey](https://www.tampermonkey.net/), [Violentmonkey](https://violentmonkey.github.io/))

Find it useful? Tips are welcome: [☕ Buy me a coffee](https://buymeacoffee.com/wojciechg).

## Features

- **Your rules:** an address regex and a name. The first rule that matches labels the tab.
- **Stays put:** Teams and Chat retitle their tabs all the time (unread counts, another
  conversation). The label is put back every time, and never doubled.
- **Nothing on the page:** the editor appears only when you ask for it, through the address.
- **Only where it's needed:** runs on Teams and Google Chat (also Chat inside Gmail), nowhere
  else.
- **Kept across updates:** the rules live in the script's own storage, shared by all those sites.

## Install

| Browser | Steps |
|---|---|
| **Safari** (macOS / iOS) | Install [Userscripts](https://apps.apple.com/app/userscripts/id1463298887). Open its page, click **+ → New Remote** and paste the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/tab-labels.user.js). |
| **Chrome, Edge, Firefox** | Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/), then open the [install link](https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/tab-labels.user.js). The manager offers to install it. |

**Updates are automatic.** The script carries its own update address, and your rules aren't
touched by updates.

## Using it

### 1. Open the editor

In a Teams or Google Chat tab, add `#tab-labels` to the end of the address and press Enter. The
page doesn't reload; the editor opens on top and the marker disappears from the address again.

In **Gmail**, which already has its own part after `#`, add the marker after it:
`…/mail/u/0/#inbox#tab-labels`.

### 2. Add a rule

- **Use this tab** adds a rule with this tab's whole address (escaped). Trim it down to the part
  that tells the company apart, and type the name.
- **＋ Add rule** adds an empty one.
- The line at the top says which rule matches the tab you're on.
- A regex with a mistake is marked red and skipped until you fix it.
- **✕** removes a rule. Changes save as you type; Esc or ✕ closes the editor.

### Example rules

| What tells the company apart | Regex | Name |
|---|---|---|
| Google account #2 in Chat (`/u/1/` is the second account) | `chat\.google\.com/u/1/` | `Globex` |
| The same account's Chat inside Gmail | `mail\.google\.com/mail/u/1/` | `Globex` |
| A Teams organization (when the address shows its tenant) | `tenantId=1f0c2a7e` | `Acme` |
| Personal Teams | `teams\.live\.com` | `Home` |

## Good to know

- **It runs only on these sites:** `teams.microsoft.com`, `teams.cloud.microsoft`,
  `teams.live.com`, `chat.google.com` and `mail.google.com`. A rule for any other site does
  nothing.
- **Matching** ignores capitals and uses the whole address, including everything after `?` and `#`.
  The first rule with a name that matches wins, so put specific rules above general ones.
- **Other tabs** pick up changed rules when you switch to them.
- **Google account numbers** (`/u/0/`, `/u/1/`, …) follow the order you signed in. If you sign
  out and back in, they can change, and so must the rules.

## How it works

The script watches the page's `<title>`. Whenever Teams or Chat changes it, the script takes its
own `[Name] ` off, finds the rule for the current address and puts the right label on again. It
writes only when the title actually differs, so it never fights the page. Address changes
inside the app are checked once a second.

Stored in the script's own storage (shared by the sites above, not by websites):

| Key | What |
|---|---|
| `rules` | `[{ pattern, name }]`, in the order you see them |

## Development

```sh
node --test      # unit tests (Node 24, no dependencies)
```

**Releasing:** bump `@version` in the header of `tab-labels.user.js` and copy the header into
`tab-labels.meta.js`. That's the file userscript managers poll for updates, and `node --test`
fails if the two differ.

Design notes: [docs/specs](docs/specs) · build plan: [docs/plans](docs/plans).
