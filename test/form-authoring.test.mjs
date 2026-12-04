// Layout view (?quick-edit): formeditor.js makes the generic form block render without rules.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const model = {
  id: 'f1',
  items: [
    {
      id: 'a', name: 'a', fieldType: 'text-input', label: { value: 'A' },
    },
    {
      id: 'b', name: 'b', fieldType: 'text-input', label: { value: 'B' }, visible: false,
    },
  ],
};

test('quick-edit renders every field without starting the rule engine', async () => {
  const { window } = new JSDOM(
    `<body><main><div class="form block"><div><div><pre><code>${JSON.stringify(model)}</code></pre></div></div></div></main></body>`,
    { url: 'https://main--site--org.aem.page/?quick-edit' },
  );
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    CSSStyleSheet: window.CSSStyleSheet ?? class {},
    HTMLElement: window.HTMLElement,
    MutationObserver: window.MutationObserver,
    BroadcastChannel: undefined,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
  });
  await import('../blocks/form/formeditor.js');
  const { default: decorate } = await import('../blocks/form/form.js');
  const block = document.querySelector('.form');
  assert.ok(block.classList.contains('edit-mode'));
  const { afbForm } = await decorate(block);
  const form = block.querySelector('form');
  assert.equal(afbForm, undefined);
  assert.equal(form.dataset.rules, 'true');
  // form.css only hides `data-visible="false"` fields in a form without this class.
  assert.ok(form.classList.contains('edit-mode'));
  assert.equal(form.querySelectorAll('input').length, 2);
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.equal(form.querySelector('[data-id="b"]').dataset.itemId, 'b');
});

test('a block re-rendered from the editor document (JSON in a paragraph) is prepared too', async () => {
  const block = document.createElement('div');
  block.className = 'form';
  block.innerHTML = `<div><div><p>${JSON.stringify(model)}</p></div></div>`;
  document.querySelector('main').append(block);
  block.classList.add('block');
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.ok(block.classList.contains('edit-mode'));
  assert.ok(JSON.parse(block.querySelector('p').textContent)[':items'].a);
});
