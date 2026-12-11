import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { uploadDaImage } from '../scripts/da-image-upload.js';
import createImageReference from '../scripts/form-image-reference.js';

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
