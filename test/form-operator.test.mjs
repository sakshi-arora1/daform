// Form operator hooks: chat context (setChatContext) and edit (Layout pencil).
// Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

let operator;
let INSPECTOR_PANEL;

const model = { items: [{ id: 'email', name: 'email', fieldType: 'email', required: true, label: { value: 'Email' } }] };
const html = `<div class="form"><div><div><pre><code>${JSON.stringify(model)}</code></pre></div></div></div>`;
const ctx = (extra = {}) => ({
  name: 'form', variant: '', blockIndex: 0, html, editable: true, styles: [], surface: 'inspector',
  commit: async () => ({ ok: true }), select: () => ({ ok: true }), onEditorSelect: () => () => {}, ...extra,
});

before(async () => {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://main--site--org.preview.da.live/' });
  Object.assign(globalThis, {
    window, document: window.document, Node: window.Node, CSSStyleSheet: window.CSSStyleSheet ?? class {},
  });
  ({ default: operator, INSPECTOR_PANEL } = await import('../tools/block-operators/form.js'));
});

test('sets the selected field as chat context and clears it', () => {
  const chat = [];
  let report;
  const instance = operator.create(ctx({
    surface: undefined,
    setChatContext: (item) => { chat.push(item); return true; },
    onEditorSelect: (cb) => { report = cb; return () => {}; },
  }));
  report('email');
  report('email');
  assert.equal(chat.length, 1);
  assert.equal(chat[0].label, 'form: Email');
  assert.match(chat[0].innerText, /type email, name email, required/);
  assert.ok(chat[0].innerText.includes(JSON.stringify(model.items[0])));
  report(null);
  assert.deepEqual(chat.slice(1), [null]);
  instance.destroy();
});

test('edit opens the Block Inspector, and falls back without openPanel', () => {
  const opened = [];
  const withPanel = operator.create(ctx({ openPanel: (name) => { opened.push(name); return true; } }));
  assert.equal(withPanel.edit(), true);
  assert.deepEqual(opened, [INSPECTOR_PANEL]);
  assert.equal(operator.create(ctx()).edit(), false);
  assert.equal(operator.create(ctx({ openPanel: () => false })).edit(), false);
});

test('outline renders directly into the container, without a shadow root', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const instance = operator.create(ctx({ surface: undefined }));
  const handle = instance.outline.mount(container);
  const mount = container.querySelector(':scope > .block-operator');
  assert.ok(mount);
  assert.equal(mount.shadowRoot, null);
  assert.ok(mount.querySelector('[data-id="email"]'));
  handle.unmount();
  assert.equal(container.children.length, 0);
  instance.destroy();
});

['drop-down', 'checkbox-group', 'radio-group', 'checkbox', 'file-input'].forEach((fieldType) => {
  test(`model inspector renders and saves ${fieldType} controls`, async () => {
    const { createModelInspector, loadModel, modelFileFor } = await import('../tools/block-operators/form-inspector.js');
    globalThis.CSS = { escape: (value) => value };
    globalThis.fetch = async (url) => ({
      ok: true,
      json: async () => JSON.parse(await readFile(fileURLToPath(url), 'utf8')),
    });

    let item = {
      fieldType, name: 'choice', enum: ['a', 'b'], enumNames: ['Alpha', 'Beta'], default: 'b',
    };
    const root = document.createElement('div');
    document.body.append(root);
    await loadModel(modelFileFor(item));
    let saves = 0;
    const inspector = createModelInspector(root, {
      getItem: () => ({ item, pointer: '/items/0' }),
      editable: () => true,
      commitItem: async (pointer, next) => {
        assert.equal(pointer, '/items/0');
        saves += 1;
        item = next;
        inspector.render();
        return { ok: true };
      },
    });
    inspector.render();
    await new Promise((resolve) => { setImmediate(resolve); });
    if (fieldType === 'checkbox') {
      assert.equal(root.querySelector('.form-options-editor'), null);
      assert.ok(root.querySelector('[data-key="checkedValue"] input'));
    } else if (fieldType === 'file-input') {
      assert.equal(root.querySelector('.form-options-editor'), null);
      [...root.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === 'Validation').click();
      assert.ok(root.querySelector('[data-key="accept"] textarea'), 'unrelated multi-text field unchanged');
    } else {
      assert.equal(root.querySelectorAll('.option-row').length, 2);
      assert.equal(root.querySelector('[data-key="enumNames"]'), null);
      root.querySelector('[aria-label="Move option 2"]').dispatchEvent(new window.KeyboardEvent('keydown', {
        key: 'ArrowUp', bubbles: true, cancelable: true,
      }));
      await new Promise((resolve) => { setImmediate(resolve); });
      assert.equal(saves, 1, 'one atomic update for both arrays');
      assert.deepEqual(item.enum, ['b', 'a']);
      assert.deepEqual(item.enumNames, ['Beta', 'Alpha']);
      assert.equal(item.default, 'b');
      assert.equal(document.activeElement.getAttribute('aria-label'), 'Move option 1');
    }
    root.remove();
  });
});

test('the wallet inspector saves its verifier endpoint and uploaded icon without a mapping textarea', async (t) => {
  const { createModelInspector, loadModel, modelFileFor } = await import('../tools/block-operators/form-inspector.js');
  t.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true,
    json: async () => JSON.parse(await readFile(fileURLToPath(url), 'utf8')),
  }));
  let item = { fieldType: 'button', ':type': 'eudi-wallet-v1', name: 'wallet' };
  await loadModel(modelFileFor(item));
  const root = document.createElement('div');
  document.body.append(root);
  let uploaded;
  const inspector = createModelInspector(root, {
    getItem: () => ({ item, pointer: '/items/0' }),
    editable: () => true,
    uploadImage: async (file) => {
      uploaded = file.name;
      return { src: 'https://images.example.test/wallet.png' };
    },
    commitItem: async (pointer, next) => {
      item = next;
      inspector.render();
      return { ok: true };
    },
  });
  inspector.render();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(root.querySelector('[data-key="walletFieldMappings"]'), null);
  const endpoint = root.querySelector('#bo-f-walletEndpoint');
  assert.ok(endpoint);
  endpoint.value = 'https://verifier.example.test/';
  endpoint.dispatchEvent(new window.Event('change'));
  const file = root.querySelector('[type="file"]');
  assert.ok(file);
  Object.defineProperty(file, 'files', {
    value: [new File(['test image'], 'wallet.png', { type: 'image/png' })],
  });
  file.dispatchEvent(new window.Event('change'));
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(uploaded, 'wallet.png');
  assert.equal(item.properties.walletEndpoint, 'https://verifier.example.test/');
  assert.equal(item.properties.walletIcon, 'https://images.example.test/wallet.png');
  root.remove();
});
