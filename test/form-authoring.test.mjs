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
    {
      id: 'wallet',
      name: 'wallet',
      fieldType: 'button',
      ':type': 'eudi-wallet-v1',
      label: { value: 'Fill from wallet' },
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
  window.hlx = { codeBasePath: new URL('../', import.meta.url).href.replace(/\/$/, '') };
  const { default: decorate } = await import('../blocks/form/form.js');
  const block = document.querySelector('.form');
  const { form, afbForm } = await decorate(block);
  assert.equal(afbForm, undefined);
  assert.ok(form.classList.contains('edit-mode'));
  assert.equal(form.dataset.rules, 'false');
  assert.equal(form.querySelectorAll('input').length, 2);
  const wallet = form.querySelector('.eudi-wallet-v1-button');
  assert.ok(wallet);
  assert.equal(wallet.disabled, true, 'authoring does not connect to a wallet');
  wallet.click();
  assert.equal(form.querySelector('.eudi-wallet-v1-dialog').open, false);
});

test('runtime wallet subscriptions use the authored form id even when the action is empty', async () => {
  const definition = { ...structuredClone(model), id: 'runtime-wallet-form', action: '' };
  const { window } = new JSDOM(
    '<body><div class="form"><div><div><pre><code></code></pre></div></div></div></body>',
    { url: 'https://main--site--org.aem.page/' },
  );
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    CSSStyleSheet: window.CSSStyleSheet,
    HTMLElement: window.HTMLElement,
    File: window.File,
    FileList: window.FileList,
  });
  window.hlx = { codeBasePath: new URL('../', import.meta.url).href.replace(/\/$/, '') };
  document.querySelector('code').textContent = JSON.stringify(definition);
  const { default: decorate } = await import('../blocks/form/form.js');
  const { form, afbForm } = await decorate(document.querySelector('.form'));
  await new Promise((resolve) => { window.setTimeout(resolve, 0); });
  assert.ok(afbForm);
  assert.equal(form.dataset.id, definition.id);
  assert.equal(form.querySelector('.eudi-wallet-v1-button').disabled, false);
  assert.equal(form.dataset.rules, 'true');
});
