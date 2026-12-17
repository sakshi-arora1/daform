import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import getAutocomplete from '../blocks/form/autofill.js';
import {
  collectWalletMappings, prefillWalletMappings,
} from '../blocks/form/components/eudi-wallet-v1/wallet-attributes.js';
import {
  buildWalletRequest, createWalletRequest, readWalletResponse,
} from '../blocks/form/components/eudi-wallet-v1/wallet-client.js';

const field = (name, purpose, overrides = {}) => ({
  id: name,
  name,
  fieldType: 'text-input',
  type: 'string',
  value: '',
  properties: { autofillEnabled: true, autofillFieldKeyword: purpose },
  ...overrides,
});
const verifier = 'https://verifier.example.test/tenant';
const session = {
  transactionId: 'demo', nonce: 'nonce', clientId: 'client', walletEndpoint: verifier,
};
const signal = () => new AbortController().signal;
const claims = {
  vct: 'urn:eudi:pid:1',
  given_name: 'Emilia',
  family_name: 'Lehtinen',
  email: 'emilia@example.test',
  phone_number: '+358000000000',
};

test('the three bid fields request PID claims, composing a complete name from one credential', () => {
  const form = { items: [
    { fieldType: 'panel', items: [
      field('fullName', 'name'), field('email', 'email'),
      field('contactNumber', 'tel', { fieldType: 'tel' }),
      field('bidAmount', 'off'), field('smsMarketing', 'tel', { fieldType: 'checkbox' }),
    ] },
  ] };
  const plan = collectWalletMappings(form);
  const request = buildWalletRequest(plan.groups);
  assert.deepEqual(request.dcql_query.credentials.map((credential) => credential.claims), [
    [{ path: ['given_name'] }, { path: ['family_name'] }],
    [{ path: ['email'] }],
    [{ path: ['phone_number'] }],
  ]);
  assert.ok(request.dcql_query.credential_sets.every((set) => set.required === false));
  assert.notEqual(request.nonce, buildWalletRequest(plan.groups).nonce);
  const result = prefillWalletMappings(form, plan, new Map(plan.groups.map((g) => [g.id, claims])));
  assert.equal(result.filled, 3);
  assert.deepEqual(form.items[0].items.map((item) => item.value), [
    'Emilia Lehtinen', 'emilia@example.test', '+358000000000', '', '',
  ]);
  const nameForm = { items: [field('fullName', 'name')] };
  const namePlan = collectWalletMappings(nameForm);
  prefillWalletMappings(nameForm, namePlan, new Map([[namePlan.groups[0].id, { given_name: 'Emilia' }]]));
  assert.equal(nameForm.items[0].value, '', 'do not fill a partial name');
});

test('wallet DCQL requires an explicit opt-in and selected attribute, never native autocomplete', async (t) => {
  const form = { items: [
    field('fullName', undefined, { autoComplete: 'name', properties: undefined }),
    field('email', undefined, { autoComplete: 'email', properties: {} }),
    field('phone', undefined, { autoComplete: 'tel', properties: { autofillFieldKeyword: 'tel' } }),
    field('missingAttribute', undefined, { autoComplete: 'name' }),
    field('blankAttribute', '   ', { autoComplete: 'email' }),
    field('invalidFlag', 'email', { properties: { autofillEnabled: 'true', autofillFieldKeyword: 'email' } }),
  ] };
  const emptyPlan = collectWalletMappings(form);
  assert.equal(emptyPlan.groups.length, 0);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unconfigured fields must not cause a verifier request.');
  });
  await assert.rejects(createWalletRequest(emptyPlan.groups, signal(), verifier), /No supported wallet attributes/);
  assert.equal(fetchMock.mock.callCount(), 0);
  const explicit = field('explicit', 'email', { autoComplete: 'tel' });
  const removed = field('removedFlag', 'email', { autoComplete: 'email' });
  form.items.push(explicit, removed);
  const plan = collectWalletMappings(form);
  assert.equal(plan.groups.length, 1);
  assert.deepEqual(plan.groups[0].mappings.map((mapping) => mapping.target.name), ['explicit', 'removedFlag']);
  assert.deepEqual(buildWalletRequest(plan.groups).dcql_query.credentials[0].claims, [{ path: ['email'] }]);
  explicit.properties.autofillEnabled = false;
  delete removed.properties.autofillEnabled;
  const result = prefillWalletMappings(form, plan, new Map([[plan.groups[0].id, claims]]));
  assert.equal(result.filled, 0);
  assert.equal(result.unchanged, 2);
});

test('opt-outs, entered values, hidden or locked fields and pending form edits are preserved', () => {
  assert.equal(getAutocomplete({ autoComplete: 'email' }), 'email');
  assert.equal(getAutocomplete(field('email', 'email', {
    autoComplete: 'email', properties: { autofillEnabled: false },
  })), 'off');
  const form = { items: [
    field('existing', 'email', { value: 'keep@example.test' }),
    field('hidden', 'email', { visible: false }),
    field('locked', 'email', { readOnly: true }),
    field('disabled', 'email', { enabled: false }),
    field('optedOut', 'email', {
      autoComplete: 'email', properties: { autofillEnabled: false },
    }),
    { fieldType: 'panel', visible: false, items: [field('hiddenChild', 'email')] },
    field('typedWhileWaiting', 'email'),
    field('changedMapping', 'email'),
    field('removed', 'email'),
    field('changedName', 'email'),
  ] };
  const plan = collectWalletMappings(form);
  assert.equal(plan.groups[0].mappings.length, 4);
  form.items[6].value = 'typed@example.test';
  form.items[7].properties.autofillFieldKeyword = 'tel';
  form.items[8] = field('replacement', 'email');
  form.items[9].name = 'renamed';
  const result = prefillWalletMappings(form, plan, new Map([[plan.groups[0].id, claims]]));
  assert.equal(result.filled, 0);
  assert.equal(result.unchanged, 4);
  assert.equal(form.items[6].value, 'typed@example.test');
  assert.equal(form.items[0].value, 'keep@example.test');
});

test('verifier requests omit credentials, validate endpoints and reject unsafe wallet links', async (t) => {
  const { groups } = collectWalletMappings({ items: [field('fullName', 'name')] });
  let link = `haip-vp://?client_id=client&request_uri=${encodeURIComponent(`${verifier}/wallet/request`)}`;
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = { url, options };
    return new Response(new Blob(['QR'], { type: 'image/png' }), { headers: {
      'Content-Type': 'image/png',
      'Transaction-Id': 'demo',
      'Authorization-Request-Uri': link,
    } });
  });
  const created = await createWalletRequest(groups, signal(), verifier);
  assert.equal(created.walletEndpoint, `${verifier}/`);
  assert.equal(sent.url, `${verifier}/ui/presentations/v2`);
  assert.equal(sent.options.credentials, 'omit');
  assert.equal(sent.options.redirect, 'error');
  link = 'javascript:alert(1)';
  await assert.rejects(createWalletRequest(groups, signal(), verifier), /wallet link/);
  await assert.rejects(createWalletRequest(groups, signal(), 'http://example.test'), /HTTPS/);
});

test('missing or blank endpoints fall back to the development verifier', async (t) => {
  const { groups } = collectWalletMappings({ items: [field('fullName', 'name')] });
  const developmentVerifier = 'https://dev.verifier-backend.eudiw.dev';
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, `${developmentVerifier}/ui/presentations/v2`);
    return new Response(new Blob(['QR']), { headers: {
      'Content-Type': 'image/png',
      'Transaction-Id': 'demo',
      'Authorization-Request-Uri': `haip-vp://?client_id=client&request_uri=${encodeURIComponent(`${developmentVerifier}/request`)}`,
    } });
  });
  for (const endpoint of [undefined, '', '   ']) {
    const created = await createWalletRequest(groups, signal(), endpoint);
    assert.equal(created.walletEndpoint, `${developmentVerifier}/`);
  }
});

test('failed or ambiguous verifier validation never changes form data', async (t) => {
  const form = { items: [field('fullName', 'name'), field('email', 'email')] };
  const plan = collectWalletMappings(form);
  let status = 400;
  let count = 1;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('/ui/presentations/')) {
      return Response.json({ vp_token: Object.fromEntries(plan.groups
        .map((g) => [g.id, Array(count).fill('signed-presentation')])) });
    }
    return Response.json(claims, { status });
  });
  await assert.rejects(readWalletResponse(session, plan.groups, signal()), /validation failed/);
  assert.ok(form.items.every((item) => !item.value));
  status = 200;
  const verified = await readWalletResponse(session, plan.groups, signal());
  assert.deepEqual(verified.get(plan.groups[0].id), claims);
  count = 2;
  await assert.rejects(readWalletResponse(session, plan.groups, signal()), /at most one/);
});

test('wallet button only displays an authored image and reports invalid image URLs', async (t) => {
  const { window } = new JSDOM('<body></body>', { url: 'https://demo.aem.page/' });
  Object.assign(globalThis, { window, document: window.document });
  t.after(() => window.close());
  const { default: decorate } = await import('../blocks/form/components/eudi-wallet-v1/eudi-wallet-v1.js');
  for (const [index, icon] of [undefined, '/media_wallet.png', 'javascript:alert(1)'].entries()) {
    const element = document.createElement('div');
    element.innerHTML = `<button id="image-${index}">Fill from wallet</button>`;
    decorate(element, { properties: { walletIcon: icon } }, null, `image-form-${index}`);
    const image = element.querySelector('.eudi-wallet-v1-brand');
    if (icon === undefined) {
      assert.equal(image.hidden, true);
      assert.equal(image.hasAttribute('src'), false);
    } else if (index === 1) {
      assert.equal(image.src, 'https://demo.aem.page/media_wallet.png');
      assert.equal(image.hidden, false);
    }
    else {
      assert.equal(image.hasAttribute('src'), false);
      assert.match(element.textContent, /Wallet icon could not be displayed/);
    }
  }
});

test('wallet UI binds to its form, handles cancellation and errors, and only fills in preview', { timeout: 5000 }, async (t) => {
  const { window } = new JSDOM('<body></body>', { url: 'https://demo.aem.page/' });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    HTMLElement: window.HTMLElement,
    MutationObserver: window.MutationObserver,
  });
  t.after(() => window.close());
  window.hlx = { codeBasePath: '' };
  window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  window.HTMLDialogElement.prototype.close = function close() { this.open = false; };
  t.mock.method(URL, 'createObjectURL', () => 'blob:demo');
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const { createForm } = await import('../blocks/form/form.js');
  const { loadRuleEngine } = await import('../blocks/form/rules/index.js');
  const { default: decorate } = await import('../blocks/form/components/eudi-wallet-v1/eudi-wallet-v1.js');
  const runtime = await import('../blocks/form/rules/model/afb-runtime.min.js');
  const model = {
    id: 'authored-bid-form',
    action: '/api/submit',
    items: [
      field('fullName', 'name'), field('email', 'email'),
      field('contactNumber', 'tel', { fieldType: 'tel' }),
      {
        id: 'wallet',
        name: 'wallet',
        fieldType: 'button',
        label: { value: 'Fill from wallet' },
        properties: { walletEndpoint: verifier },
      },
    ],
  };
  const state = runtime.createFormInstance(model).getState(true);
  const { form, generateFormRendition, captcha } = await createForm(state, null, model.id);
  document.body.append(form);
  assert.equal(form.dataset.id, model.id);
  const element = form.querySelector('[data-id="wallet"]');
  decorate(element, state.items[3], form, model.id);
  await loadRuleEngine(state, form, captcha, generateFormRendition);
  const button = element.querySelector('button');
  assert.equal(button.disabled, false, 'subscription resolves the live wallet model');
  let requests = 0;
  let validationStatus = 400;
  let pause = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests += 1;
    assert.ok(url.startsWith(`${verifier}/`), 'all stages use the configured field endpoint');
    if (pause) {
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    }
    if (url.endsWith('/ui/presentations/v2')) {
      assert.equal(JSON.parse(options.body).dcql_query.credentials.length, 3);
      return new Response(new Blob(['QR']), { headers: {
        'Content-Type': 'image/png',
        'Transaction-Id': 'demo',
        'Authorization-Request-Uri': `haip-vp://?client_id=client&request_uri=${encodeURIComponent(`${verifier}/request`)}`,
      } });
    }
    if (url.includes('/ui/presentations/')) {
      return Response.json({ vp_token: { pid_0: ['signed-name'], pid_1: ['signed-email'], pid_2: ['signed-tel'] } });
    }
    return Response.json(claims, { status: validationStatus });
  });
  form.classList.add('edit-mode');
  button.click();
  assert.equal(requests, 0);
  assert.match(element.textContent, /Switch to Preview/);
  form.classList.remove('edit-mode');
  button.click();
  await new Promise(setImmediate);
  assert.match(element.querySelector('[role="alert"]').textContent, /validation failed/);
  assert.ok([...form.querySelectorAll('input')].every((input) => !input.value));
  pause = true;
  element.querySelector('.eudi-wallet-v1-retry').click();
  element.querySelector('.eudi-wallet-v1-close').click();
  await new Promise(setImmediate);
  assert.match(element.querySelector('.eudi-wallet-v1-status').textContent, /cancelled/);
  assert.equal(button.disabled, false);
  assert.ok([...form.querySelectorAll('input')].every((input) => !input.value));
  pause = false;
  validationStatus = 200;
  const filled = new Promise((resolve) => element.addEventListener('wallet:prefill', resolve, { once: true }));
  button.click();
  await filled;
  assert.equal(form.querySelector('#fullName').value, 'Emilia Lehtinen');
  assert.equal(form.querySelector('#email').value, 'emilia@example.test');
  assert.equal(form.querySelector('#contactNumber').value, '+358000000000');
});

test('a published DA form without authored form or wallet IDs enables its wallet after worker restoration', { timeout: 5000 }, async (t) => {
  const { window } = new JSDOM('<body><div class="form"><div><div><pre><code></code></pre></div></div></div></body>', {
    url: 'https://add-form-editor--daform--sakshi-arora1.aem.page/jetdemo/bid-for-a-break',
  });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    HTMLElement: window.HTMLElement,
    MutationObserver: window.MutationObserver,
  });
  window.hlx = { codeBasePath: new URL('../', import.meta.url).href.replace(/\/$/, '') };
  const previousWorker = globalThis.Worker;
  t.after(() => {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    window.close();
  });
  const runtime = await import('../blocks/form/rules/model/afb-runtime.min.js');
  let workerDefinition;
  globalThis.Worker = class {
    addEventListener(type, listener) { this.listener = listener; }

    postMessage(message) {
      if (message.name === 'createFormInstance') {
        workerDefinition = message.payload;
        this.state = runtime.createFormInstance(message.payload).getState(true);
        queueMicrotask(() => this.listener({ data: { name: 'renderForm', payload: this.state } }));
      } else if (message.name === 'decorated') {
        queueMicrotask(() => this.listener({ data: { name: 'restoreState', payload: { state: this.state } } }));
      }
    }
  };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Enabling the wallet button must not make a verifier request.');
  });
  const model = {
    action: '/api/submit',
    properties: { 'fd:submit': { actionName: 'spreadsheet', configUrl: '/forms/test-drive-submit' } },
    items: [
      field('fullName', 'name'), field('email', 'email'), field('contactNumber', 'tel'),
      {
        name: 'wallet',
        fieldType: 'button',
        ':type': 'eudi-wallet-v1',
        enabled: true,
        label: { value: 'Fill from wallet' },
      },
    ],
  };
  const block = document.querySelector('.form');
  block.querySelector('code').textContent = JSON.stringify(model);
  let authored;
  block.addEventListener('form:rendered', (event) => { authored = event.detail.definition; });
  const { default: decorate } = await import('../blocks/form/form.js');
  const { form } = await decorate(block);
  await new Promise(setImmediate);
  assert.equal(form.querySelector('.eudi-wallet-v1-button').disabled, false);
  assert.ok(workerDefinition.id, 'a runtime form ID exists before worker initialization');
  assert.equal(form.dataset.id, workerDefinition.id);
  assert.equal(authored.id, undefined, 'the authored definition is not changed');
  assert.equal(fetchMock.mock.callCount(), 0);
});
