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

  function saveRules() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => storage.setValue('rules', state.rules).catch((err) => log('saving rules failed', err)), 300);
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
      if (!document.hidden) loadRules().then(applyLabel);
    });
  }));
})();
