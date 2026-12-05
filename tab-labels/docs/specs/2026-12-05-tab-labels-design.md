# Tab Labels — design

## Intent
Several Teams and Google Chat tabs are open at once, each belonging to a different company, and
they all look the same in the tab bar. The user writes rules: an address regex plus a company
name. A matching tab's title becomes `[Acme] <original title>`.

## Goals
- Rules are a regex matched against the tab's address, plus a name. The first rule that matches
  wins.
- The label stays even when Teams or Chat changes its own title (unread counts, a new
  conversation).
- Runs only on Teams and Google Chat, never on other sites.
- Rules survive script updates and are shared by all of those sites.

## Non-goals
- Other sites (adding one means a new `@match` line and a release).
- Colours, favicons, tab grouping.
- Renaming a single tab by hand without a rule.

## Approaches
The user decided each of these:
- **Where it runs:** the script runs only on the listed sites, not on every site. The cost is
  that a rule for another site does nothing until that site is added to the header.
- **How rules are set:** in an editor on the page, not in the code. The user turned down rules
  in the code, because updates would overwrite them in a shared copy.
- **How the editor opens:** with the `#tab-labels` address marker. The user turned down a
  keyboard shortcut and a badge on the page. Safari's Userscripts has no script menu, so that
  option doesn't exist.

## Design
- **Files:** a `tab-labels/` folder laid out like the other scripts:
  - `tab-labels.user.js` and `tab-labels.meta.js` (header only, checked by a meta test)
  - `README.md`, `tests/` and `docs/`
  - one line in the root README
- **Header:**
  - `@match` for `https://teams.microsoft.com/*`, `https://teams.cloud.microsoft/*`,
    `https://teams.live.com/*`, `https://chat.google.com/*` and `https://mail.google.com/*`
  - `@grant GM.getValue` and `@grant GM.setValue`
  - `@inject-into content` (Safari's Userscripts provides GM functions only there)
  - `@noframes`, `@version 0.1.0`, update and download URLs like the other scripts
- **Rules:** `[{ pattern, name }]`, stored in the script's own storage under the key `rules`.
  - A pattern is compiled with `new RegExp(pattern, 'i')` and tested against the full address
    (`location.href` without the marker).
  - A rule with an invalid regex or an empty name is skipped.
- **Title:**
  - When a rule matches, the title becomes `[Name] <title>`.
  - A `MutationObserver` on `<title>` (and its text) puts the label back whenever the site
    changes the title. The script remembers the prefix it added, so it never stacks prefixes.
    When the rule or name changes, the old prefix is swapped for the new one.
  - When no rule matches, the site's own title is left alone, and a prefix the script added
    earlier is removed.
- **Editor:**
  - **Opening:** the address ending in `#tab-labels` opens it, on load or after editing the
    address (`hashchange`). The marker is then removed with `history.replaceState`. In Gmail
    the marker goes after Gmail's own part: `…#inbox#tab-labels`.
  - **Contents:** a small dialog on top of the page:
    - one row per rule: regex, name, ✕
    - **＋ Add rule**
    - **Use this tab**: adds a row whose regex is this tab's address, escaped, for the user to
      trim
    - a line saying which rule matches this tab, or that none does
    - a red mark on a regex that doesn't parse
  - **Saving:** changes save as you type and apply to this tab at once. Esc or ✕ closes the
    dialog.
- **Other tabs:** they pick up rule changes when they become visible again (`visibilitychange`).
  Safari's Userscripts can't report storage changes from other tabs.
- **Theme:** follows the system light/dark setting (`prefers-color-scheme`).

## Calls made without asking (correct any)
- **Label format:** `[Name] ` in front of the title. The original title stays readable.
- **Matching:** case-insensitive, first match wins, rules applied in list order. Reordering isn't
  in v1; delete and re-add instead.
- **Saving:** as you type, with no Save button.

## Testing
- **Unit tests** (`node --test`, no dependencies):
  - choosing a rule (invalid ones skipped)
  - the title prefix: applying it, swapping it, removing it, never doubling it
  - escaping an address for "Use this tab"
  - reading the marker, including Gmail's double hash
  - cleaning stored rules
- **Live check:** in Playwright, fake Teams and Chat pages are served at their real addresses
  (no sign-in), with a storage shim standing in for GM. The page changes its own title to
  simulate unread counts. The editor and its marker are checked the same way.
