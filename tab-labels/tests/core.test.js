'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../tab-labels.user.js');

test('cleanRules keeps string pairs, trims, caps', () => {
  assert.deepEqual(core.cleanRules([{ pattern: ' tenantId=a ', name: ' Acme ' }, { pattern: 5, name: 'x' }, null, { pattern: '', name: '' }]), [
    { pattern: 'tenantId=a', name: 'Acme' },
    { pattern: '', name: '' },
  ]);
  assert.deepEqual(core.cleanRules('junk'), []);
  assert.equal(core.cleanRules(Array.from({ length: 150 }, () => ({ pattern: 'a', name: 'b' }))).length, 100);
});

test('compileRule is case-insensitive and null for empty or broken patterns', () => {
  assert.equal(core.compileRule({ pattern: 'TENANTID=a', name: 'A' }).test('https://x/?tenantid=a'), true);
  assert.equal(core.compileRule({ pattern: '(', name: 'A' }), null);
  assert.equal(core.compileRule({ pattern: '', name: 'A' }), null);
});

test('findRule: first valid match with a name wins', () => {
  const rules = [
    { pattern: '(', name: 'Broken' },
    { pattern: 'u/1/', name: '' },
    { pattern: 'u/1/', name: 'Acme' },
    { pattern: 'chat', name: 'Other' },
  ];
  assert.deepEqual(core.findRule(rules, 'https://chat.google.com/u/1/app'), { index: 2, rule: rules[2] });
  assert.equal(core.findRule(rules, 'https://teams.microsoft.com/v2/'), null);
});

test('labelTitle adds, keeps, swaps and removes the prefix without stacking', () => {
  assert.deepEqual(core.labelTitle('Chat | Microsoft Teams', '', 'Acme'), { title: '[Acme] Chat | Microsoft Teams', prefix: '[Acme]' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme]', 'Acme'), { title: '[Acme] Chat', prefix: '[Acme]' });
  assert.deepEqual(core.labelTitle('(2) Chat', '[Acme]', 'Acme'), { title: '[Acme] (2) Chat', prefix: '[Acme]' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme]', 'Beta'), { title: '[Beta] Chat', prefix: '[Beta]' });
  assert.deepEqual(core.labelTitle('[Acme] Chat', '[Acme]', null), { title: 'Chat', prefix: '' });
  assert.deepEqual(core.labelTitle('[Own] Chat', '', null), { title: '[Own] Chat', prefix: '' });
});

// Browsers read document.title back with whitespace collapsed and trimmed. The label must survive
// that round trip unchanged, or the observer keeps re-adding it (a frozen tab).
const browserTitle = (s) => s.replace(/[\t\n\f\r ]+/g, ' ').trim();

test('labelTitle is stable after the browser tidies the title (double spaces, tabs, empty title)', () => {
  for (const [title, name] of [['Chat', 'Acme  Corp'], ['Chat', 'Acme\tCorp'], ['', 'Acme'], ['  Chat  ', ' Acme ']]) {
    const first = core.labelTitle(title, '', name);
    assert.equal(browserTitle(first.title), first.title, `written title is already tidy for ${JSON.stringify([title, name])}`);
    const again = core.labelTitle(browserTitle(first.title), first.prefix, name);
    assert.deepEqual(again, first, `second pass changes nothing for ${JSON.stringify([title, name])}`);
  }
  assert.deepEqual(core.labelTitle('[Acme]', '[Acme]', null), { title: '', prefix: '' });
});

test('cleanRules tidies whitespace inside names', () => {
  assert.deepEqual(core.cleanRules([{ pattern: 'a', name: ' Acme \t  Corp ' }]), [{ pattern: 'a', name: 'Acme Corp' }]);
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
