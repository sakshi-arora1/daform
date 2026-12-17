import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { uploadDaImage } from '../scripts/da-image-upload.js';
import createImageReference from '../scripts/form-image-reference.js';
import { writeWalletIconAssets, resolveWalletIconAssets } from '../scripts/form-wallet-assets.js';

test('DA image uploads use the existing source API and reject unsafe files and failed responses', async () => {
  const calls = [];
  let status = 200;
  let src = 'https://images.example.test/logo.png';
  const sdk = {
    context: { org: 'demo-org', site: 'demo-site', path: '/forms/demo.html' },
    actions: {
      daFetch: async (url, options) => {
        calls.push({ url, options });
        return Response.json({ source: { contentUrl: src } }, { status });
      },
    },
  };
  const file = new File(['image'], 'logo.png', { type: 'image/png' });
  const first = await uploadDaImage(file, { sdk });
  await uploadDaImage(file, { sdk });
  assert.deepEqual(first, { src });
  assert.notEqual(calls[0].url, calls[1].url, 'uploads never overwrite another icon');
  assert.match(calls[0].url, /\/source\/demo-org\/demo-site\/forms\/\.demo\/logo-[\w-]+\.png$/);
  assert.equal(calls[0].options.body.get('data').type, 'image/png');
  await assert.rejects(uploadDaImage(new File(['x'], 'icon.html'), { sdk }), /PNG, JPEG/);
  await assert.rejects(uploadDaImage(new File(['x'], 'icon.png', { type: 'text/html' }), { sdk }), /PNG, JPEG/);
  await assert.rejects(uploadDaImage(new File([], 'icon.png'), { sdk }), /non-empty/);
  assert.equal(calls.length, 2, 'invalid files never reach the source API');
  status = 403;
  await assert.rejects(uploadDaImage(file, { sdk }), /403/);
  status = 200;
  src = 'javascript:alert(1)';
  await assert.rejects(uploadDaImage(file, { sdk }), /HTTP/);
});

test('an image upload cannot overwrite a field after its selection or document changes', async () => {
  const { window } = new JSDOM('<body></body>');
  let current = true;
  let complete;
  const commits = [];
  const errors = [];
  const control = createImageReference(window.document, {
    id: 'wallet-icon',
    value: '',
    disabled: false,
    commit: (value) => commits.push(value),
    isCurrent: () => current,
    onError: (error) => errors.push(error.message),
    upload: () => new Promise((resolve) => { complete = resolve; }),
  });
  window.document.body.append(control);
  const input = control.querySelector('[type="file"]');
  Object.defineProperty(input, 'files', {
    value: [new File(['image'], 'logo.png', { type: 'image/png' })],
  });
  input.dispatchEvent(new window.Event('change'));
  assert.ok(control.querySelector('button').disabled);
  current = false;
  complete({ src: 'https://images.example.test/logo.png' });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(commits, []);
  assert.match(errors[0], /selected field changed/);
  assert.match(control.querySelector('[role="alert"]').textContent, /selected field changed/);
});

test('form saves expose private logos to native image processing and rebuild bindings on edits', async () => {
  const { window } = new JSDOM('<body><main><div><div class="form"><div><div><pre><code></code></pre></div></div></div></div></main></body>');
  Object.assign(globalThis, {
    window, document: window.document, Node: window.Node, DOMParser: window.DOMParser,
  });
  const { readFormBlock, blockHtml } = await import('../tools/form-editor/form-model.js');
  const source = '/demo-org/demo-site/forms/.demo/wallet.png';
  const wallet = {
    name: 'wallet', fieldType: 'button', ':type': 'eudi-wallet-v1', properties: { walletIcon: source },
  };
  const model = { items: [{ fieldType: 'panel', items: [wallet] }] };
  const block = window.document.querySelector('.form');
  block.querySelector('code').textContent = JSON.stringify(model);
  const parsed = readFormBlock(window.document.body.innerHTML, 0);
  const html = blockHtml(parsed, model);
  const written = new JSDOM(html).window.document;
  assert.equal(written.querySelector('img').getAttribute('src'),
    `https://content.da.live${source}`);
  assert.equal(JSON.parse(written.querySelector('code').textContent).items[0].items[0].properties.walletIcon, source);
  const changed = structuredClone(model);
  changed.items[0].items[0] = {
    ...wallet, properties: { walletIcon: 'https://images.example.test/other.png' },
  };
  const updated = blockHtml(readFormBlock(`<main><div>${html}</div></main>`, 0), changed);
  const updatedBlock = new JSDOM(updated).window.document.querySelector('.form');
  assert.equal(updatedBlock.querySelectorAll('img').length, 1, 'the old asset is replaced');
  assert.equal(updatedBlock.querySelector('img').getAttribute('src'), 'https://images.example.test/other.png');

  const runtime = structuredClone(model);
  const runtimeBlock = written.querySelector('.form');
  runtimeBlock.querySelector('img').setAttribute('src', './media_processed.png');
  resolveWalletIconAssets(runtimeBlock, runtime);
  assert.equal(runtime.items[0].items[0].properties.walletIcon, './media_processed.png');
  assert.equal(runtimeBlock.querySelectorAll('img').length, 0);
  assert.equal(model.items[0].items[0].properties.walletIcon, source);

  changed.items[0].items[0].properties = {};
  const cleared = blockHtml(readFormBlock(`<main><div>${updated}</div></main>`, 0), changed);
  assert.equal(new JSDOM(cleared).window.document.querySelectorAll('img').length, 0);
  const noAssets = structuredClone(model);
  writeWalletIconAssets(block, noAssets);
  writeWalletIconAssets(block, noAssets);
  assert.equal(block.querySelectorAll('img').length, 1, 'saving twice does not duplicate metadata');
});

test('DA canvas resolves only its own source-storage icons through the native site-relative route', () => {
  const source = '/demo-org/demo-site/.demo/wallet.png';
  const model = {
    items: [{ ':type': 'eudi-wallet-v1', properties: { walletIcon: source } }],
  };
  for (const nativeSource of [source, `https://content.da.live${source}`, null]) {
    const { window } = new JSDOM('<div class="form"></div>', {
      url: 'https://eu-wallet--demo-site--demo-org.preview.da.live/demo?quick-edit',
    });
    const block = window.document.querySelector('.form');
    if (nativeSource) {
      writeWalletIconAssets(block, model);
      block.querySelector('img').setAttribute('src', nativeSource);
    }
    const rendered = structuredClone(model);
    resolveWalletIconAssets(block, rendered);
    assert.equal(rendered.items[0].properties.walletIcon, '/.demo/wallet.png');
    assert.equal(model.items[0].properties.walletIcon, source, 'the saved property is unchanged');
    assert.equal(block.children.length, 0, 'metadata is not rendered');
  }
  for (const [url, src] of [
    ['https://eu-wallet--demo-site--demo-org.aem.page/demo', source],
    ['https://eu-wallet--other-site--demo-org.preview.da.live/demo', source],
    ['https://eu-wallet--demo-site--demo-org.preview.da.live/demo', '/other-org/demo-site/.demo/wallet.png'],
    ['https://eu-wallet--demo-site--demo-org.preview.da.live/demo', `https://images.example.test${source}`],
    ['https://eu-wallet--demo-site--demo-org.preview.da.live/demo', './media_processed.png'],
  ]) {
    const { window } = new JSDOM('<div class="form"></div>', { url });
    const rendered = { items: [{ ':type': 'eudi-wallet-v1', properties: { walletIcon: src } }] };
    const block = window.document.querySelector('.form');
    resolveWalletIconAssets(block, rendered);
    assert.equal(rendered.items[0].properties.walletIcon, src);
  }
});
