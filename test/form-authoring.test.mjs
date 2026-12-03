// Layout view: the form block renders as authored, without the rule engine.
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
    `<body><div class="form"><div><div><pre><code>${JSON.stringify(model)}</code></pre></div></div></div></body>`,
    { url: 'https://main--site--org.aem.page/?quick-edit' },
  );
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    CSSStyleSheet: window.CSSStyleSheet ?? class {},
    HTMLElement: window.HTMLElement,
  });
  const { default: decorate } = await import('../blocks/form/form.js');
  const block = document.querySelector('.form');
  const { form, afbForm } = await decorate(block);
  assert.equal(afbForm, undefined);
  assert.ok(form.classList.contains('edit-mode'));
  assert.equal(form.dataset.rules, 'false');
  assert.equal(form.querySelectorAll('input').length, 2);
});
