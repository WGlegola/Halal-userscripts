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
})();
