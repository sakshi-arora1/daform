// Layout view: the form block renders as authored, without the rule engine.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

class StubStyleSheet {}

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
    CSSStyleSheet: window.CSSStyleSheet ?? StubStyleSheet,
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

test('Layout view: the author moves between wizard steps freely', async () => {
  const field = (name) => ({
    id: name, name, fieldType: 'text-input', label: { value: name }, required: true,
  });
  const step = (name, items) => ({
    id: name, name, fieldType: 'panel', label: { value: name }, items,
  });
  const wizardModel = {
    id: 'f2',
    items: [{
      id: 'wiz',
      name: 'wiz',
      fieldType: 'panel',
      ':type': 'wizard',
      items: [step('s1', [field('a')]), step('s2', [field('b')]), step('s3', [field('c')])],
    }],
  };
  const { window } = new JSDOM(
    `<body><main><div class="form block"><div><div><pre><code>${JSON.stringify(wizardModel)}</code></pre></div></div></div></main></body>`,
    { url: 'https://main--site--org.aem.page/?quick-edit' },
  );
  window.hlx = { codeBasePath: new URL('..', import.meta.url).href.replace(/\/$/, '') };
  window.HTMLElement.prototype.scrollIntoView = () => {};
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    EventTarget: window.EventTarget,
    MutationObserver: window.MutationObserver,
    CSS: { escape: (value) => value },
    CSSStyleSheet: window.CSSStyleSheet ?? StubStyleSheet,
    HTMLElement: window.HTMLElement,
    BroadcastChannel: undefined,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
  });
  await import('../blocks/form/formeditor.js');
  const { default: decorate } = await import('../blocks/form/form.js');
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  const { form } = await decorate(document.querySelector('.form'));
  await settle();
  const current = () => form.querySelector('.wizard > .current-wizard-step')?.dataset.itemId;
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(current(), 's1');

  // Next moves on although the required field of step 1 is empty; Back moves back.
  click(form.querySelector('.wizard-button-next button'));
  await settle();
  assert.equal(current(), 's2');
  click(form.querySelector('.wizard-button-prev button'));
  await settle();
  assert.equal(current(), 's1');

  // A step name opens its step.
  click(form.querySelector('.wizard-menu-item[data-index="2"]'));
  await settle();
  assert.equal(current(), 's3');
  assert.ok(form.querySelector('.wizard-menu-item[data-index="2"]')
    .classList.contains('wizard-menu-active-item'));

  // Selecting an item of another step (from the Form Editor's outline) shows its step.
  window.dispatchEvent(new window.MessageEvent('message', {
    source: window.parent,
    origin: 'http://localhost:3000',
    data: {
      type: 'block-operator-select', org: 'org', site: 'site', block: 'form', blockIndex: 0, itemId: 'b',
    },
  }));
  await settle();
  assert.equal(current(), 's2');
  assert.ok(form.querySelector('[data-item-id="b"]').classList.contains('block-operator-selected'));
});
