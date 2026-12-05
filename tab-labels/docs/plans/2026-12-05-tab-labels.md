# Tab Labels Implementation Plan

**Goal:** a userscript that puts a company name in front of Teams and Google Chat tab titles,
using rules the user writes (an address regex plus a name). The rules are edited in a small
dialog that opens from the `#tab-labels` address marker.

**Architecture:** one file, laid out like the other scripts in this repo.
- **Pure core:** rules, matching, the title prefix and the marker. Node loads it through
  `module.exports` when `typeof window === 'undefined'`.
- **Browser part:**
  - keeps the label on the title (a `MutationObserver` on `<head>`, plus a 1 s address check
    for in-app navigation),
  - reads and saves the rules in the script's storage (`GM.getValue` / `GM.setValue`),
  - shows the editor dialog.

**Tech stack:** plain JavaScript userscript, `node:test` on Node 24, Playwright for live checks
against fake pages served at the real addresses. No dependencies, no build.

**Spec:** `tab-labels/docs/specs/2026-12-05-tab-labels-design.md`

## Global Constraints

- **Folder:** `tab-labels/`. Script `tab-labels.user.js`, with `tab-labels.meta.js` holding
  exactly its header.
- **Header:**
  - `@name Tab Labels`, `@namespace halal-userscripts`, `@version 0.1.0`
  - `@description Name Teams and Google Chat tabs after the company they belong to, with
    address rules you write.`
  - `@match https://teams.microsoft.com/*`, `https://teams.cloud.microsoft/*`,
    `https://teams.live.com/*`, `https://chat.google.com/*` and `https://mail.google.com/*`
  - `@grant GM.getValue`, `@grant GM.setValue`, `@inject-into content`, `@noframes`,
    `@run-at document-idle`
  - `@updateURL` / `@downloadURL` on raw GitHub `…/main/tab-labels/tab-labels.meta.js|.user.js`
- **No dependencies.** Tests run with `cd tab-labels && node --test`.
- **DOM:** built only with an `el()` helper. Never `innerHTML`.
- **Storage:** the GM key `rules` holds `[{ pattern, name }]`. Everything read from it goes
  through `cleanRules`.
- **Label:** the prefix is `[Name] `. Matching is case-insensitive, first match wins, and is
  tested against `location.href` with the marker removed.
- **Copy, exact:**
  - the dialog title `Tab labels`
  - the buttons `＋ Add rule` and `Use this tab`
  - the status lines `This tab: [<name>] (rule <n>)` and `No rule matches this tab.`
- **Commits:** minimal messages, no attribution lines. Commit locally after each task; push only
  after the user says "y".

## Review Focus

1. **The site resets its title in a loop.** Teams changes its title on every unread count. The
   label must never stack (`[Acme] [Acme] …`), and the script must not fight the site in an
   endless observer loop. Pinned in Task 1's `labelTitle` tests and Task 2's live check
   (20 title changes leave exactly one prefix).
2. **In-app navigation to an address no rule matches.** The old prefix must go away. Pinned in
   Task 2's live check (`pushState` to an unmatched address).
3. **Gmail's own hash.** `#inbox#tab-labels` must open the editor and give Gmail back `#inbox`.
   Pinned in Task 1's `markerHash` tests and Task 3's live check.
4. **A broken regex while typing.** `(` must mark the row red and skip the rule, without errors
   or freezing. Pinned in Task 1's `compileRule` test and Task 3's live check.
5. **Rule changes in another tab.** They reach this tab when it becomes visible again. Pinned in
   Task 2's live check (`visibilitychange`).

---

### Task 1: Scaffold and core

**Files:** create `tab-labels/tab-labels.user.js`, `tab-labels/tab-labels.meta.js`,
`tab-labels/tests/meta.test.js` and `tab-labels/tests/core.test.js`.

**Interfaces (produces):**
- `MARKER = 'tab-labels'`
- `cleanRules(raw): { pattern: string, name: string }[]`
  - Keeps only objects with string fields.
  - Trims the name to 60 characters and the pattern to 500.
  - At most 100 rules.
  - Keeps rows that are still empty, because the editor saves them.
- `compileRule(rule): RegExp | null`
  - Returns `new RegExp(pattern, 'i')`.
  - Returns `null` when the pattern is empty or invalid.
- `findRule(rules, url): { index, rule } | null`
  - The first rule with a valid regex and a non-empty name that matches.
- `labelTitle(title, oldPrefix, name): { title, prefix }`
  - Removes `oldPrefix` if the title starts with it, then adds `[name] ` (if a name is given).
- `escapeRegex(text): string`
- `markerHash(hash): { open: boolean, rest: string }`
- `withoutMarker(href): string`

- [ ] **Step 1: Write the failing tests**

  `meta.test.js` is the Subscriptions Filter's `tests/meta.test.js` with the folder and file
  names changed. Drop the document-start test and add one that asserts all five `@match` lines
  and `@inject-into content`.

  `core.test.js`:
```js
test('cleanRules keeps string pairs, trims, caps', () => {
  assert.deepEqual(core.cleanRules([{ pattern: ' tenantId=a ', name: ' Acme ' }, { pattern: 5, name: 'x' }, null, { pattern: '', name: '' }]),
    [{ pattern: 'tenantId=a', name: 'Acme' }, { pattern: '', name: '' }]);
  assert.deepEqual(core.cleanRules('junk'), []);
  assert.equal(core.cleanRules(Array.from({ length: 150 }, () => ({ pattern: 'a', name: 'b' }))).length, 100);
});
test('compileRule is case-insensitive and null for empty or broken patterns', () => {
  assert.equal(core.compileRule({ pattern: 'TENANTID=a', name: 'A' }).test('https://x/?tenantid=a'), true);
  assert.equal(core.compileRule({ pattern: '(', name: 'A' }), null);
  assert.equal(core.compileRule({ pattern: '', name: 'A' }), null);
});
test('findRule: first valid match with a name wins', () => {
  const rules = [{ pattern: '(', name: 'Broken' }, { pattern: 'u/1/', name: '' }, { pattern: 'u/1/', name: 'Acme' }, { pattern: 'chat', name: 'Other' }];
  assert.deepEqual(core.findRule(rules, 'https://chat.google.com/u/1/app'), { index: 2, rule: rules[2] });
  assert.equal(core.findRule(rules, 'https://teams.microsoft.com/v2/'), null);
});
test('labelTitle adds, keeps, swaps and removes the prefix without stacking', () => {
  assert.deepEqual(core.labelTitle('Chat | Microsoft Teams', '', 'Acme'), { title: '[Acme] Chat | Microsoft Teams', prefix: '[Acme] ' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme] ', 'Acme'), { title: '[Acme] Chat', prefix: '[Acme] ' });
  assert.deepEqual(core.labelTitle('(2) Chat', '[Acme] ', 'Acme'), { title: '[Acme] (2) Chat', prefix: '[Acme] ' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme] ', 'Beta'), { title: '[Beta] Chat', prefix: '[Beta] ' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme] ', null), { title: 'Chat', prefix: '' });
  assert.deepEqual(core.labelTitle('[Own] Chat', '', null), { title: '[Own] Chat', prefix: '' });
});
test('escapeRegex makes an address match itself literally', () => {
  const url = 'https://teams.microsoft.com/v2/?tenantId=a.b&x=(1)';
  assert.equal(new RegExp(core.escapeRegex(url)).test(url), true);
  assert.equal(new RegExp(core.escapeRegex('a.b')).test('axb'), false);
});
test('markerHash finds the marker alone or after Gmail’s own hash', () => {
  assert.deepEqual(core.markerHash('#tab-labels'), { open: true, rest: '' });
  assert.deepEqual(core.markerHash('#inbox#tab-labels'), { open: true, rest: '#inbox' });
  assert.deepEqual(core.markerHash('#inbox'), { open: false, rest: '#inbox' });
  assert.deepEqual(core.markerHash(''), { open: false, rest: '' });
});
test('withoutMarker strips only the marker', () => {
  assert.equal(core.withoutMarker('https://chat.google.com/u/1/#tab-labels'), 'https://chat.google.com/u/1/');
  assert.equal(core.withoutMarker('https://mail.google.com/mail/u/0/#inbox#tab-labels'), 'https://mail.google.com/mail/u/0/#inbox');
  assert.equal(core.withoutMarker('https://x/#inbox'), 'https://x/#inbox');
});
```
- [ ] **Step 2: Run, expect failure.** `cd tab-labels && node --test`: it fails because the file
  is missing.
- [ ] **Step 3: Implement.** The file has the same shape as the Subscriptions Filter's: an IIFE,
  the core, `module.exports` plus `return` under node, then `if (window.top !== window) return;`.
  Write `.meta.js` as the header copied verbatim.
- [ ] **Step 4: Run, expect all tests to pass.**
- [ ] **Step 5: Commit:** `tab labels: core`

### Task 2: Keeping the label on the title

**Files:** modify `tab-labels.user.js` (browser part); create the git-ignored helper
`tl-title.js`.

**Interfaces:**
- Consumes everything from Task 1.
- Produces:
  - `state = { rules, prefix }`
  - `loadRules()`, which reads `GM.getValue('rules', [])` through `cleanRules`
  - `saveRules()`
  - `applyLabel()`
  - `el()`

- [ ] **Step 1: Implement.**
  - **`applyLabel`:** compute `labelTitle(document.title, state.prefix, findRule(...)?.rule.name ?? null)`
    against `withoutMarker(location.href)`, and write `document.title` only when it differs.
  - **Title changes:** a `MutationObserver` on `document.head` (childList, subtree,
    characterData) calls `applyLabel`. The script's own write leaves the title equal to its
    computed value, so the next pass changes nothing and there's no loop.
  - **In-app navigation:** a 1 s interval calls `applyLabel` when `location.href` has changed.
  - **Other tabs:** on `visibilitychange` to visible, call `loadRules()` and then `applyLabel()`.
  - **Start:** `loadRules().then(applyLabel)`.
  - **Missing GM:** if `GM` is undefined, log once and do nothing.
- [ ] **Step 2: Live-check with `tl-title.js`.**
  - Set up Playwright routes that serve a fake page at
    `https://teams.microsoft.com/v2/?tenantId=aaa`. Its `<title>` is `Chat | Microsoft Teams`,
    and its own script swaps the title for `(N) Chat | Microsoft Teams` every 100 ms, 20 times.
  - An init script provides a GM shim (`getValue` / `setValue` on localStorage), seeded with
    rules `[{ pattern: 'tenantId=aaa', name: 'Acme' }]`. Then load `tab-labels.user.js`.
  - Expected:
    - after load the title is `[Acme] Chat | Microsoft Teams`
    - after the 20 swaps the title starts with exactly one `[Acme] ` and ends with the page's
      latest title
    - after `history.pushState` to `?tenantId=bbb`, within 1.5 s the title is the page's own
      title, with no prefix
    - after setting the shim's rules to `Beta` for `bbb` and firing `visibilitychange`, the
      title is `[Beta] …`
- [ ] **Step 3: Commit:** `tab labels: keep the label on the title`

### Task 3: Editor from the address marker

**Files:** modify `tab-labels.user.js`; create the git-ignored helper `tl-editor.js`.

- [ ] **Step 1: Implement.**
  - **Marker:** on start and on `hashchange`, if `markerHash(location.hash).open`, call
    `history.replaceState(null, '', location.pathname + location.search + rest)`, then
    `openEditor()`.
  - **Dialog:** `#tl-editor`, an overlay with `.tl-dialog` (`role=dialog`, `aria-modal`). It
    follows `prefers-color-scheme`, and its z-index sits above the site.
    - **Header:** `Tab labels` and ✕.
    - **Status line:** `This tab: [Acme] (rule 2)` or `No rule matches this tab.`
    - **Rows:** a pattern input (monospace), a name input and ✕. A pattern that doesn't compile
      gets class `tl-bad` and a title showing the error.
    - **Buttons:** `＋ Add rule` adds an empty row. `Use this tab` adds a row whose pattern is
      `escapeRegex(withoutMarker(location.href))`; it focuses that row's name.
    - **Hint:** `Regex, case-insensitive, matched against the full address. First match wins.`
  - **Typing:** updates `state.rules`, saves 300 ms after the last change, calls `applyLabel()`
    and refreshes the status line. Rows are not redrawn while you type, so focus stays put.
  - **Closing:** Esc (capture phase), ✕ or a click outside the dialog.
  - **Keys:** key events inside the dialog are stopped, so they don't reach the site's shortcuts.
- [ ] **Step 2: Live-check with `tl-editor.js`.** Use the same fake Teams page with no rules,
  plus a fake `https://mail.google.com/mail/u/0/#inbox`. Expected:
  - setting `location.hash = 'tab-labels'` opens the editor without a reload, and the address no
    longer contains `tab-labels`
  - `Use this tab` adds a row whose pattern matches the current address; typing `Acme` as its
    name gives the title `[Acme] …` and the status `This tab: [Acme] (rule 1)`
  - typing `(` into a second row's pattern gives that row `tl-bad`, causes no errors, and leaves
    rule 1 working
  - after a reload the rules are still there
  - Esc closes the dialog
  - on the Gmail page, `#inbox#tab-labels` opens the editor and the hash goes back to `#inbox`
  - a screenshot of the dialog with sample rules goes to `tab-labels/screenshots/editor.png`,
    with made-up company names only
- [ ] **Step 3: Commit:** `tab labels: editor`

### Task 4: README

**Files:** create `tab-labels/README.md`; modify the root `README.md`.

- [ ] **Step 1: Write the README**, in the style of the other two:
  - an intro,
  - the install link and version 0.1.0,
  - the tip line,
  - "How to use it": add `#tab-labels` to the address, how to write a rule, and example
    patterns:
    - `/u/1/` for Google Chat's second account
    - `tenantId=<id>` for a Teams organization
  - "Good to know": the site list, Gmail's `#inbox#tab-labels`, case-insensitive matching,
    first match wins, other tabs update when you switch to them,
  - "How it works",
  - "Development".
- [ ] **Step 2: Root README:** add one bullet for Tab Labels.
- [ ] **Step 3: Run all tests, then commit.** `cd tab-labels && node --test` passes. Commit:
  `tab labels: readme`

### Finish
- [ ] **Review:** one fresh reviewer goes over the whole diff since `e00cac2`, kept to about
  15 minutes. Fix Critical and Important findings test-first, and note the minor ones.
- [ ] **Push:** ask the user "push?" and push only after "y". Then check that the raw `.meta.js`
  shows 0.1.0.
