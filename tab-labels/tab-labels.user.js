// ==UserScript==
// @name         Tab Labels
// @namespace    halal-userscripts
// @version      0.1.0
// @description  Name Teams and Google Chat tabs after the company they belong to, with address rules you write.
// @match        https://teams.microsoft.com/*
// @match        https://teams.cloud.microsoft/*
// @match        https://teams.live.com/*
// @match        https://chat.google.com/*
// @match        https://mail.google.com/*
// @grant        GM.getValue
// @grant        GM.setValue
// @inject-into  content
// @noframes
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/tab-labels.meta.js
// @downloadURL  https://raw.githubusercontent.com/WGlegola/Halal-userscripts/main/tab-labels/tab-labels.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ───────────────────────── core (pure) ─────────────────────────

  // Adding "#tab-labels" to the address opens the editor (after Gmail's own "#inbox" too).
  const MARKER = 'tab-labels';
  const MAX = { rules: 100, name: 60, pattern: 500 };

  // Rules as saved: [{ pattern, name }]. Rows still being filled in (empty) are kept for the editor.
  function cleanRules(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((r) => r && typeof r === 'object' && typeof r.pattern === 'string' && typeof r.name === 'string')
      .map((r) => ({ pattern: r.pattern.trim().slice(0, MAX.pattern), name: r.name.trim().slice(0, MAX.name) }))
      .slice(0, MAX.rules);
  }

  function compileRule(rule) {
    if (!rule.pattern) return null;
    try {
      return new RegExp(rule.pattern, 'i');
    } catch {
      return null;
    }
  }

  // The first rule that has a name and a working regex matching the address.
  function findRule(rules, url) {
    for (let index = 0; index < rules.length; index++) {
      const rule = rules[index];
      if (rule.name && compileRule(rule)?.test(url)) return { index, rule };
    }
    return null;
  }

  // The site sets its own title (often, e.g. unread counts); the label goes in front of it. The
  // prefix added last time is taken off first, so labels never stack and a new name replaces it.
  function labelTitle(title, oldPrefix, name) {
    const base = oldPrefix && title.startsWith(oldPrefix) ? title.slice(oldPrefix.length) : title;
    if (!name) return { title: base, prefix: '' };
    const prefix = `[${name}] `;
    return { title: prefix + base, prefix };
  }

  const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

  function markerHash(hash) {
    const suffix = `#${MARKER}`;
    return hash.endsWith(suffix) ? { open: true, rest: hash.slice(0, -suffix.length) } : { open: false, rest: hash };
  }

  function withoutMarker(href) {
    const i = href.indexOf('#');
    if (i === -1) return href;
    return href.slice(0, i) + markerHash(href.slice(i)).rest;
  }

  if (typeof window === 'undefined') {
    module.exports = { MARKER, cleanRules, compileRule, findRule, labelTitle, escapeRegex, markerHash, withoutMarker };
    return;
  }

  // ───────────────────────── browser ─────────────────────────

  if (window.top !== window) return;

  const log = (...args) => console.warn('[tab-labels]', ...args);
  // The rules live in the script's own storage (GM), shared by every site it runs on and kept
  // across updates. Safari's Userscripts provides GM only in the content world (@inject-into).
  const storage = typeof GM !== 'undefined' && GM?.getValue ? GM : null;
  const state = { rules: [], prefix: '' };

  async function loadRules() {
    try {
      state.rules = cleanRules(await storage.getValue('rules', []));
    } catch (err) {
      log('reading rules failed', err);
    }
  }

  let saveTimer = 0;

  // Saved shortly after the last keystroke; closing the editor saves at once.
  function saveRules(now = false) {
    clearTimeout(saveTimer);
    const write = () => storage.setValue('rules', state.rules).catch((err) => log('saving rules failed', err));
    if (now) write();
    else saveTimer = setTimeout(write, 300);
  }

  const currentMatch = () => findRule(state.rules, withoutMarker(location.href));

  // Writes the title only when it differs, so the observer's next call (caused by this write)
  // changes nothing: the script never fights the site in a loop.
  function applyLabel() {
    const next = labelTitle(document.title, state.prefix, currentMatch()?.rule.name ?? null);
    state.prefix = next.prefix;
    if (document.title !== next.title) document.title = next.title;
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const child of children) node.append(child);
    return node;
  }

  // ── editor ──
  // Opened by adding #tab-labels to the address; nothing is added to the page otherwise.

  const STYLE = `
    #tl-editor { --tl-text: #1f1f1f; --tl-text-2: #5f6368; --tl-bg: #fff; --tl-chip: rgba(0, 0, 0, .06);
      --tl-hover: rgba(0, 0, 0, .12); --tl-line: rgba(0, 0, 0, .18); --tl-bad: #c5221f; --tl-on-bg: #1f1f1f; --tl-on-text: #fff;
      position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center;
      background: rgba(0, 0, 0, .45); font: 400 14px/20px -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: var(--tl-text); }
    @media (prefers-color-scheme: dark) {
      #tl-editor { --tl-text: #f1f1f1; --tl-text-2: #aaa; --tl-bg: #2b2b2b; --tl-chip: rgba(255, 255, 255, .1);
        --tl-hover: rgba(255, 255, 255, .18); --tl-line: rgba(255, 255, 255, .22); --tl-bad: #ff8a80; --tl-on-bg: #f1f1f1; --tl-on-text: #1f1f1f; }
    }
    #tl-editor * { box-sizing: border-box; }
    #tl-editor .tl-dialog { width: min(640px, 92vw); max-height: 82vh; overflow: auto; display: flex; flex-direction: column; gap: 12px;
      padding: 16px 20px 18px; border-radius: 12px; background: var(--tl-bg); box-shadow: 0 8px 32px rgba(0, 0, 0, .35); }
    #tl-editor header { display: flex; align-items: center; gap: 8px; }
    #tl-editor h2 { flex: 1; margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; color: var(--tl-text); }
    #tl-editor .tl-status { font-weight: 500; }
    #tl-editor .tl-rows { display: flex; flex-direction: column; gap: 8px; }
    #tl-editor .tl-row { display: grid; grid-template-columns: 1fr 170px auto; gap: 8px; align-items: center; }
    #tl-editor input { min-width: 0; margin: 0; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--tl-line);
      font: inherit; color: var(--tl-text); background: var(--tl-bg); }
    #tl-editor input.tl-pattern { font: 13px/20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    #tl-editor input.tl-bad { border-color: var(--tl-bad); color: var(--tl-bad); }
    #tl-editor button { border: 0; border-radius: 16px; padding: 6px 14px; font: 500 14px/20px -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      cursor: pointer; color: var(--tl-text); background: var(--tl-chip); }
    #tl-editor button:hover { background: var(--tl-hover); }
    #tl-editor button.tl-icon { width: 32px; height: 32px; padding: 0; border-radius: 50%; background: transparent; }
    #tl-editor button.tl-icon:hover { background: var(--tl-hover); }
    #tl-editor .tl-actions { display: flex; gap: 8px; }
    #tl-editor .tl-hint, #tl-editor .tl-empty { margin: 0; color: var(--tl-text-2); font-size: 13px; }
  `;

  let editorEl = null;

  function injectStyle() {
    if (!document.getElementById('tl-style')) document.head.append(el('style', { id: 'tl-style', text: STYLE }));
  }

  function regexError(pattern) {
    try {
      new RegExp(pattern, 'i');
      return '';
    } catch (err) {
      return err.message;
    }
  }

  function markPattern(input) {
    const error = input.value.trim() ? regexError(input.value.trim()) : '';
    input.classList.toggle('tl-bad', !!error);
    if (error) input.title = error;
    else input.removeAttribute('title');
  }

  function refreshStatus() {
    const status = editorEl?.querySelector('.tl-status');
    if (!status) return;
    const m = currentMatch();
    status.textContent = m ? `This tab: [${m.rule.name}] (rule ${m.index + 1})` : 'No rule matches this tab.';
  }

  // Each change saves (shortly after), relabels this tab and updates the status line.
  function changed() {
    saveRules();
    applyLabel();
    refreshStatus();
  }

  // Rows are redrawn only when one is added or removed, never while typing, so focus stays put.
  function renderRows() {
    const box = editorEl.querySelector('.tl-rows');
    if (!state.rules.length) return box.replaceChildren(el('p', { className: 'tl-empty', text: 'No rules yet. Use this tab to start from this address.' }));
    box.replaceChildren(
      ...state.rules.map((rule, i) => {
        const pattern = el('input', { type: 'text', className: 'tl-pattern', placeholder: 'regex, e.g. tenantId=…', 'aria-label': `Rule ${i + 1} address regex`, spellcheck: 'false' });
        const name = el('input', { type: 'text', className: 'tl-name', placeholder: 'Company', 'aria-label': `Rule ${i + 1} name`, maxlength: '60' });
        pattern.value = rule.pattern;
        name.value = rule.name;
        markPattern(pattern);
        pattern.addEventListener('input', () => {
          state.rules[i] = { ...state.rules[i], pattern: pattern.value.trim() };
          markPattern(pattern);
          changed();
        });
        name.addEventListener('input', () => {
          state.rules[i] = { ...state.rules[i], name: name.value.trim() };
          changed();
        });
        const remove = el('button', {
          type: 'button',
          className: 'tl-icon',
          text: '✕',
          title: 'Remove rule',
          'aria-label': `Remove rule ${i + 1}`,
          onclick: () => {
            state.rules.splice(i, 1);
            renderRows();
            changed();
          },
        });
        return el('div', { className: 'tl-row' }, [pattern, name, remove]);
      }),
    );
  }

  function addRule(rule, focus) {
    state.rules.push(rule);
    renderRows();
    changed();
    const rows = editorEl.querySelectorAll('.tl-row');
    rows[rows.length - 1]?.querySelector(focus === 'name' ? '.tl-name' : '.tl-pattern')?.focus();
  }

  function openEditor() {
    if (editorEl) return;
    injectStyle();
    const button = (text, onclick) => el('button', { type: 'button', text, onclick });
    const close = el('button', { type: 'button', className: 'tl-icon', text: '✕', title: 'Close', 'aria-label': 'Close', onclick: closeEditor });
    const dialog = el('div', { className: 'tl-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tl-title' }, [
      el('header', {}, [el('h2', { id: 'tl-title', text: 'Tab labels' }), close]),
      el('div', { className: 'tl-status', role: 'status' }),
      el('div', { className: 'tl-rows' }),
      el('div', { className: 'tl-actions' }, [
        button('＋ Add rule', () => addRule({ pattern: '', name: '' }, 'pattern')),
        button('Use this tab', () => addRule({ pattern: escapeRegex(withoutMarker(location.href)), name: '' }, 'name')),
      ]),
      el('p', { className: 'tl-hint', text: 'Regex, case-insensitive, matched against the full address. First match wins.' }),
    ]);
    // Typing in the editor must not trigger Teams' or Gmail's keyboard shortcuts.
    for (const type of ['keydown', 'keyup', 'keypress']) dialog.addEventListener(type, (e) => e.key !== 'Escape' && e.stopPropagation());
    editorEl = el('div', { id: 'tl-editor' }, [dialog]);
    editorEl.addEventListener('mousedown', (e) => e.target === editorEl && closeEditor());
    document.addEventListener('keydown', onEditorKey, true);
    document.body.append(editorEl);
    renderRows();
    refreshStatus();
    (editorEl.querySelector('.tl-rows input') || close).focus();
  }

  function closeEditor() {
    if (!editorEl) return;
    saveRules(true);
    editorEl.remove();
    editorEl = null;
    document.removeEventListener('keydown', onEditorKey, true);
  }

  function onEditorKey(e) {
    if (e.key !== 'Escape' || !editorEl) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    closeEditor();
  }

  // "#tab-labels" at the end of the address (after Gmail's own "#inbox" too): open the editor and
  // hand the site its address back without the marker.
  function checkMarker() {
    const { open, rest } = markerHash(location.hash);
    if (!open) return;
    history.replaceState(history.state, '', location.pathname + location.search + rest);
    openEditor();
  }

  // ── start ──

  if (!storage) {
    log('GM storage is not available; grant GM.getValue / GM.setValue.');
    return;
  }

  // Managers may inject before <head> exists; everything below needs the page.
  const whenReady = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());

  loadRules().then(() => whenReady(() => {
    applyLabel();
    // Teams and Chat retitle the tab often (unread counts, another conversation).
    new MutationObserver(applyLabel).observe(document.head, { childList: true, subtree: true, characterData: true });
    // In-app navigation changes the address without a title change at times.
    let lastHref = location.href;
    setInterval(() => {
      if (location.href === lastHref) return;
      lastHref = location.href;
      applyLabel();
    }, 1000);
    // Rules edited in another tab arrive when this one is shown again.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !editorEl) loadRules().then(applyLabel);
    });
    window.addEventListener('hashchange', checkMarker);
    checkMarker();
  }));
})();
