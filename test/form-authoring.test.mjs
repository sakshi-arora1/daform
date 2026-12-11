// Layout view: the form block renders as authored, without the rule engine.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { writeWalletIconAssets } from '../scripts/form-wallet-assets.js';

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
  const definition = structuredClone(model);
  const source = '/org/site/.demo/wallet.png';
  definition.items[2].properties = { walletIcon: source };
  const { window } = new JSDOM(
    `<body><div class="form"><div><div><pre><code>${JSON.stringify(definition)}</code></pre></div></div></div></body>`,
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
  writeWalletIconAssets(block, definition);
  // Preview processing rewrites the native source image, not the URL inside JSON.
  block.querySelector('img').setAttribute('src', './media_wallet.png');
  let authored;
  block.addEventListener('form:rendered', (event) => { authored = event.detail.definition; });
  const { form, afbForm } = await decorate(block);
  assert.equal(afbForm, undefined);
  assert.ok(form.classList.contains('edit-mode'));
  assert.equal(form.dataset.rules, 'false');
  assert.equal(form.querySelectorAll('input').length, 2);
  const wallet = form.querySelector('.eudi-wallet-v1-button');
  assert.ok(wallet);
  assert.equal(wallet.disabled, true, 'authoring does not connect to a wallet');
  assert.equal(wallet.querySelector('img').src, 'https://main--site--org.aem.page/media_wallet.png');
  assert.equal(authored.items[2].properties.walletIcon, source, 'the authored URL is not overwritten');
  assert.equal(block.querySelectorAll('img').length, 1, 'asset metadata is not shown beside the form');
  wallet.click();
  assert.equal(form.querySelector('.eudi-wallet-v1-dialog').open, false);
});

test('runtime wallet subscriptions use the authored form id, verifier and icon even when the action is empty', async (t) => {
  const definition = { ...structuredClone(model), id: 'runtime-wallet-form', action: '' };
  const endpoint = 'https://verifier.example.test/service/';
  const icon = 'https://images.example.test/wallet.png';
  definition.items[0].properties = { autofillEnabled: true, autofillFieldKeyword: 'given-name' };
  definition.items[2].properties = { walletEndpoint: endpoint, walletIcon: icon };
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
    MutationObserver: window.MutationObserver,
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
  assert.equal(form.querySelector('.eudi-wallet-v1-brand').src, icon);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url);
    if (url === `${endpoint}ui/presentations/v2`) {
      return new Response('QR', {
        headers: {
          'Content-Type': 'image/png',
          'Transaction-Id': 'demo-transaction',
          'Authorization-Request-Uri': `haip-vp://?client_id=demo-client&request_uri=${encodeURIComponent(`${endpoint}wallet/request`)}`,
        },
      });
    }
    if (url === `${endpoint}ui/presentations/demo-transaction`) {
      return Response.json({ vp_token: { pid_0: ['test-presentation'] } });
    }
    assert.equal(url, `${endpoint}utilities/validations/sdJwtVc`);
    return Response.json({ vct: 'urn:eudi:pid:1', given_name: 'Demo' });
  });
  const dialog = form.querySelector('dialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const results = [];
  form.addEventListener('wallet:prefill', (event) => results.push(event.detail));
  try {
    form.querySelector('.eudi-wallet-v1-button').click();
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(form.querySelector('#a').value, 'Demo');
    assert.equal(results[0]?.filled, 1);
    assert.equal(calls.length, 3);
  } finally {
    dialog.querySelector('.eudi-wallet-v1-close').click();
  }
});
