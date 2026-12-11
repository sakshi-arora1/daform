// Form Editor (tools/form-editor): form JSON in the live document, item edits and the
// component models. Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

let fm;
let cm;
let components;

const definition = {
  title: 'Event registration',
  items: [
    { name: 'name', fieldType: 'text-input', label: { value: 'Name' } },
    {
      name: 'attendee',
      fieldType: 'panel',
      label: { value: 'Attendee' },
      items: [
        { id: 'email', name: 'email', fieldType: 'email', label: { value: 'Email' } },
        { name: 'session', fieldType: 'drop-down', label: { value: 'Session' } },
      ],
    },
    { name: 'submit', fieldType: 'button', buttonType: 'submit', label: { value: 'Submit' } },
  ],
};

// A live document as DA sends it: instrumented, with a metadata block DA doesn't count.
const docHtml = (json) => `<body><main><div>
  <div class="metadata"><div><div>Title</div><div>Test</div></div></div>
  <p data-prose-index="3">Intro</p>
  <div class="accordion" data-block-index="20"><div><div>Q</div><div>A</div></div></div>
  <div class="form wide" data-block-index="40"><div><div><pre data-prose-index="41"><code>${json
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre></div></div></div>
</div></main></body>`;

before(async () => {
  const dom = new JSDOM('<!doctype html><body></body>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  globalThis.DOMParser = dom.window.DOMParser;
  // The component models come from this repository.
  globalThis.fetch = async (url) => {
    try {
      const text = await readFile(fileURLToPath(url), 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(text) };
    } catch {
      return { ok: false, status: 404 };
    }
  };
  fm = await import('../tools/form-editor/form-model.js');
  cm = await import('../tools/form-editor/components.js');
  components = await cm.loadComponents();
});

test('reads the form block DA points at, and writes it back clean and indented', () => {
  const json = JSON.stringify(definition, null, 2);
  assert.equal(fm.readFormBlock(docHtml(json), 0), null, 'the accordion is block 0');
  const form = fm.readFormBlock(docHtml(json), 1);
  assert.deepEqual(form.model, definition);

  form.model.items[0].label.value = 'Full <b>name</b> & more';
  const html = fm.blockHtml(form, form.model);
  assert.doesNotMatch(html, /data-/, 'no DA instrumentation');
  assert.match(html, /^<div class="form wide"><div><div><pre><code>\{\n {2}"title"/);
  const back = fm.readFormBlock(docHtml(new DOMParser()
    .parseFromString(html, 'text/html').querySelector('code').textContent), 1);
  assert.equal(back.model.items[0].label.value, 'Full <b>name</b> & more');

  const bad = fm.readFormBlock(docHtml('{ not json'), 1);
  assert.match(bad.error, /not valid JSON/);
});

test('moves items within and across containers, never into themselves', () => {
  const model = structuredClone(definition);
  // Last item to the front.
  assert.deepEqual(fm.moveItem(model, [2], [], 0), [0]);
  assert.deepEqual(model.items.map((i) => i.name), ['submit', 'name', 'attendee']);
  // Down by one (index is "before the item now at", so +2).
  assert.deepEqual(fm.moveItem(model, [0], [], 2), [1]);
  assert.deepEqual(model.items.map((i) => i.name), ['name', 'submit', 'attendee']);
  // Into the panel (which sits after the moved item, so its path shifts).
  assert.deepEqual(fm.moveItem(model, [1], [2], 0), [1, 0]);
  assert.deepEqual(model.items[1].items.map((i) => i.name), ['submit', 'email', 'session']);
  // Out of the panel.
  assert.deepEqual(fm.moveItem(model, [1, 2], [], 0), [0]);
  assert.equal(model.items[0].name, 'session');
  // A panel can't go into itself.
  assert.equal(fm.moveItem(model, [2], [2], 0), null);
});

test('maps item paths to the JSON pointers the Layout view selects by', async () => {
  const { formItemIds } = await import('../tools/form-editor/block-operator-sync.js');
  assert.equal(fm.pointerOf([1, 0]), '/items/1/items/0');
  assert.deepEqual(fm.pathOf('/items/1/items/0'), [1, 0]);
  assert.equal(fm.pathOf('/items/x'), null);
  assert.equal(fm.pathOf(undefined), null);
  // A canvas item id round-trips to the tree row it came from.
  const { idOf, pointerOf } = formItemIds(definition);
  const id = idOf.get(fm.pointerOf([1, 0]));
  assert.deepEqual(fm.pathOf(pointerOf.get(id)), [1, 0]);
});

test('duplicates with unique names and ids, deep', () => {
  const model = structuredClone(definition);
  const path = fm.duplicateItem(model, [1]);
  assert.deepEqual(path, [2]);
  const copy = model.items[2];
  assert.equal(copy.name, 'attendee1');
  assert.deepEqual(copy.items.map((i) => [i.id, i.name]), [['email1', 'email1'], [undefined, 'session1']]);
  assert.equal(fm.usedNames(model).size, 8);
});

test('loads every component model with its tabs', () => {
  const ids = components.map((c) => c.id);
  ['text-input', 'multiline-input', 'drop-down', 'panel', 'form-submit-button'].forEach((id) => {
    assert.ok(ids.includes(id), id);
  });
  const textInput = components.find((c) => c.id === 'text-input');
  assert.equal(textInput.title, 'Text Input');
  assert.deepEqual(cm.tabsOf(textInput.fields).map((t) => t.label), ['Basic', 'Validation', 'Help Content']);
  const basic = cm.tabsOf(textInput.fields)[0].fields.map((f) => f.name);
  ['name', 'jcr:title', 'dataRef', 'hideTitle', 'visible', 'enabled', 'readOnly', 'colspan',
    'placeholder', 'default', 'multiLine'].forEach((name) => assert.ok(basic.includes(name), name));
  assert.ok(!components.find((c) => c.id === 'form-fragment').insertable);
  assert.ok(!components.find((c) => c.id === 'multiline-input').insertable, 'no definition');
});

test('maps items to components and fields to AF JSON', () => {
  const byType = (item) => cm.componentFor(item, components).id;
  assert.equal(byType({ fieldType: 'text' }), 'text-input');
  assert.equal(byType({ fieldType: 'select' }), 'drop-down');
  assert.equal(byType({ fieldType: 'tel' }), 'telephone-input');
  assert.equal(byType({ fieldType: 'button', buttonType: 'submit' }), 'form-submit-button');
  assert.equal(byType({ fieldType: 'something-new' }), 'text-input');

  const fields = new Map(components.find((c) => c.id === 'text-input').fields
    .filter((f) => f.name).map((f) => [f.name, f]));
  let item = { name: 'n', fieldType: 'text-input', label: { value: 'Name' } };
  item = cm.writeField(item, fields.get('jcr:title'), 'Full name');
  item = cm.writeField(item, fields.get('hideTitle'), true);
  item = cm.writeField(item, fields.get('colspan'), '6');
  item = cm.writeField(item, fields.get('mandatoryMessage'), 'Needed');
  item = cm.writeField(item, fields.get('visible'), false);
  assert.deepEqual(item, {
    name: 'n',
    fieldType: 'text-input',
    label: { value: 'Full name', visible: false },
    properties: { colspan: '6' },
    constraintMessages: { required: 'Needed' },
    visible: false,
  });
  assert.equal(cm.readField(item, fields.get('hideTitle')), true);
  assert.equal(cm.readField({}, fields.get('enabled')), true, 'model default');
  item = cm.writeField(item, fields.get('mandatoryMessage'), '');
  assert.equal(item.constraintMessages, undefined, 'empty containers are dropped');
  assert.match(cm.validateField(fields.get('name'), '$x'), /\$/);
});

test('new items follow the component template and get a unique name', () => {
  const model = structuredClone(definition);
  const byId = (id) => components.find((c) => c.id === id);
  assert.deepEqual(cm.newItem(byId('text-input'), model), {
    fieldType: 'text-input', label: { value: 'Text Input' }, name: 'textInput',
  });
  const panel = cm.newItem(byId('panel'), model);
  assert.deepEqual(panel.items, []);
  assert.equal(panel.minOccur, 1);
  const checkbox = cm.newItem(byId('checkbox'), model);
  assert.deepEqual(checkbox.enum, ['on']);
  const radios = cm.newItem(byId('radio-group'), model);
  assert.equal(radios.properties['afs:layout'].orientation, 'horizontal');
  const submit = cm.newItem(byId('form-submit-button'), model);
  assert.equal(submit.buttonType, 'submit');
  model.items.push(cm.newItem(byId('text-input'), model));
  assert.equal(cm.newItem(byId('text-input'), model).name, 'textInput1');
});

test('inserts wallet buttons with their custom type and property sheet', () => {
  const wallet = components.find((c) => c.id === 'eudi-wallet-v1');
  assert.ok(wallet?.insertable);
  const model = { items: [] };
  const item = cm.newItem(wallet, model);
  assert.equal(item.fieldType, 'button');
  assert.equal(item[':type'], 'eudi-wallet-v1');
  assert.equal(item.properties?.['fd:viewType'], undefined);
  assert.equal(item.label.value, 'Fill from wallet');
  assert.equal(cm.componentFor(item, components), wallet);
  model.items.push(item);
  assert.notEqual(cm.newItem(wallet, model).name, item.name);
  assert.ok(!wallet.fields.some((f) => f.name === 'walletFieldMappings'));
  const field = wallet.fields.find((f) => f.name === 'walletEndpoint');
  const endpoint = 'https://verifier.example.test/';
  const edited = cm.writeField(item, field, endpoint);
  const roundTrip = fm.readFormBlock(docHtml(JSON.stringify({ items: [edited] })), 1);
  assert.equal(roundTrip.model.items[0].properties.walletEndpoint, endpoint);
  assert.equal(cm.componentFor(roundTrip.model.items[0], components), wallet);
  assert.equal(cm.componentFor({ fieldType: 'button' }, components).id, 'form-button');
  assert.equal(cm.componentFor({ fieldType: 'button', buttonType: 'reset' }, components).id, 'form-reset-button');
  const submit = { fieldType: 'button', ':type': 'form-button', buttonType: 'submit' };
  assert.equal(cm.componentFor(submit, components).id, 'form-submit-button');
});

test('offers conditional autofill settings on input components and retains explicit opt-outs', () => {
  const ids = ['text-input', 'multiline-input', 'email', 'telephone-input', 'number-input',
    'date-input', 'drop-down', 'radio-group', 'checkbox-group', 'checkbox'];
  ids.forEach((id) => {
    const component = components.find((c) => c.id === id);
    const enabled = component.fields.find((f) => f.name === 'autofillEnabled');
    const purpose = component.fields.find((f) => f.name === 'autofillFieldKeyword');
    assert.ok(enabled, `${id} has Enable Autofill`);
    assert.ok(purpose, `${id} has Autofill Attribute`);
    assert.equal(cm.isShown(purpose, {}, component.fields), false);
    let item = { fieldType: id, autoComplete: 'email', properties: { colspan: '6' } };
    item = cm.writeField(item, enabled, true);
    item = cm.writeField(item, purpose, 'given-name');
    assert.equal(cm.isShown(purpose, item, component.fields), true);
    item = cm.writeField(item, enabled, false);
    assert.equal(item.properties.autofillEnabled, false, `${id} preserves disabling legacy autofill`);
    assert.equal(item.properties.autofillFieldKeyword, 'given-name');
    assert.equal(item.properties.colspan, '6');
    assert.equal(cm.isShown(purpose, item, component.fields), false);
  });
  const button = components.find((c) => c.id === 'form-button');
  assert.ok(!button.fields.some((f) => f.name === 'autofillEnabled'));
});

test('panel fields follow their conditions', () => {
  const panel = components.find((c) => c.id === 'panel');
  const minOccur = panel.fields.find((f) => f.name === 'minOccur');
  assert.equal(cm.isShown(minOccur, { fieldType: 'panel' }, panel.fields), false);
  assert.equal(cm.isShown(minOccur, { fieldType: 'panel', repeatable: true }, panel.fields), true);
});

test('the form has its own component model (_form.json), which Insert does not offer', () => {
  const form = cm.formComponent(components);
  assert.equal(form.file, '_form.json');
  assert.equal(form.insertable, false);
  assert.ok(cm.tabsOf(form.fields)[0].fields.some((f) => f.name === 'title'));
  assert.ok(!components.filter((c) => c.insertable).some((c) => c.id === 'form'));
});

test('every insertable component gets an outline icon', async () => {
  const icons = await import('../tools/form-editor/icons.js');
  const names = new Set();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    names.add(String(url));
    return {
      ok: true,
      text: async () => '<svg id="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M0 0"/></svg>',
    };
  };
  await icons.loadIcons('https://example.test/icons/');
  globalThis.fetch = realFetch;
  components.filter((c) => c.insertable).forEach((c) => {
    const svg = icons.iconFor(c.id);
    assert.ok(svg, `${c.id} has an icon`);
    assert.equal(svg.getAttribute('id'), null);
  });
  assert.ok([...names].every((n) => /^https:\/\/example\.test\/icons\/(s2-icon-[a-z]+-20-n|S2_Icon_[A-Za-z]+_20_N)\.svg$/.test(n)));
  const mapped = components.filter((c) => c.insertable).map((c) => c.id);
  assert.ok(mapped.length > 10);
});

test('sidebar saves options, autofill and wallet settings through the DA document bridge', async () => {
  document.body.innerHTML = '<div id="app"></div><dialog id="insert-dialog"></dialog>';
  globalThis.CSS = { escape: (value) => value };
  // There is no parent DA frame in this test, so no broadcast transport is needed.
  globalThis.BroadcastChannel = undefined;
  const initial = {
    items: [{
      fieldType: 'drop-down',
      name: 'choice',
      enum: ['a', 'b'],
      enumNames: ['Alpha', 'Beta'],
      default: 'b',
    }],
  };
  let live = {
    html: docHtml(JSON.stringify(initial)),
    selection: { blockIndex: 1 },
    editable: true,
  };
  let receive;
  const saved = [];
  const uploads = [];
  const uploadedIcon = 'https://content.da.live/demo-org/demo-site/forms/.relocation/wallet.png';
  globalThis.formEditorTestSdk = {
    context: { org: 'demo-org', site: 'demo-site', path: '/forms/relocation' },
    capabilities: { liveDocument: 1 },
    actions: {
      daFetch: async (url, options) => {
        uploads.push({ url, options });
        return Response.json({ source: { contentUrl: uploadedIcon } });
      },
      subscribeLiveDocument: (callback) => { receive = callback; callback(live); },
      sendHTML: async (html, options) => {
        saved.push({ html, options });
        const code = new DOMParser().parseFromString(html, 'text/html').querySelector('code').textContent;
        live = { ...live, html: docHtml(code) };
        return { ok: true, ...live };
      },
    },
  };
  // Replace only the remote SDK import; exercise the real sidebar and local dependencies.
  const url = new URL('../tools/form-editor/form-editor.js', import.meta.url);
  const source = (await readFile(url, 'utf8'))
    .replace("import DA_SDK from 'https://da.live/nx/utils/sdk.js';", 'const DA_SDK = globalThis.formEditorTestSdk;')
    .replace(/from '(\.\.?\/[^']+)'/g, (match, relative) => `from '${new URL(relative, url).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  await settle();
  const row = document.querySelector('.fe-row[data-key="row:0"]');
  assert.ok(row);
  row.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(document.querySelectorAll('.option-row').length, 2);
  document.querySelector('[aria-label="Move option 2"]').dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'ArrowUp', bubbles: true, cancelable: true,
  }));
  await settle();
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].options.expected, {
    html: docHtml(JSON.stringify(initial)), blockIndex: 1,
  });
  const next = fm.readFormBlock(live.html, 1).model.items[0];
  assert.deepEqual(next.enum, ['b', 'a']);
  assert.deepEqual(next.enumNames, ['Beta', 'Alpha']);
  assert.equal(next.default, 'b');
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Move option 1');

  const change = async (selector, value) => {
    const control = document.querySelector(selector);
    assert.ok(control, selector);
    if (control.type === 'checkbox') control.checked = value;
    else control.value = value;
    control.dispatchEvent(new window.Event('change', { bubbles: true }));
    await settle();
  };
  assert.equal(document.querySelector('#fe-field-autofillFieldKeyword'), null);
  await change('#fe-field-autofillEnabled', true);
  await change('#fe-field-autofillFieldKeyword', 'country');
  assert.deepEqual(fm.readFormBlock(live.html, 1).model.items[0].properties, {
    autofillEnabled: true, autofillFieldKeyword: 'country',
  });
  await change('#fe-field-autofillEnabled', false);
  assert.equal(fm.readFormBlock(live.html, 1).model.items[0].properties.autofillEnabled, false);
  assert.equal(document.querySelector('#fe-field-autofillFieldKeyword'), null);

  document.querySelector('[aria-label="Form outline"]').click();
  const dialog = document.querySelector('#insert-dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  document.querySelector('.fe-row[data-key="row:0"] [aria-label="Insert after"]').click();
  const walletButton = [...dialog.querySelectorAll('.fe-component')]
    .find((button) => button.querySelector('.fe-component-id').textContent === 'eudi-wallet-v1');
  assert.ok(walletButton, 'wallet is available in Insert');
  walletButton.click();
  await settle();
  const wallet = fm.readFormBlock(live.html, 1).model.items[1];
  assert.equal(wallet[':type'], 'eudi-wallet-v1');
  document.querySelector('.fe-row[data-key="row:1"]').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(document.querySelector('#fe-field-walletFieldMappings'), null);
  assert.equal(document.querySelector('#fe-field-walletEndpoint').value, 'https://dev.verifier-backend.eudiw.dev/');
  await change('#fe-field-walletEndpoint', 'https://verifier.example.test/service/');
  const file = document.querySelector('input[type="file"]');
  assert.ok(file, 'wallet icon has a real upload control');
  Object.defineProperty(file, 'files', {
    value: [new File(['test image'], 'wallet.png', { type: 'image/png' })],
  });
  file.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle();
  const savedWallet = fm.readFormBlock(live.html, 1).model.items[1];
  assert.equal(savedWallet.properties.walletEndpoint, 'https://verifier.example.test/service/');
  assert.equal(savedWallet.properties.walletIcon, uploadedIcon);
  const savedDocument = new DOMParser().parseFromString(saved.at(-1).html, 'text/html');
  assert.equal(savedDocument.querySelector('img')?.getAttribute('src'), uploadedIcon);
  assert.equal(uploads.length, 1);
  assert.match(uploads[0].url, /^https:\/\/admin\.da\.live\/source\/demo-org\/demo-site\/forms\/\.relocation\/wallet-[\w-]+\.png$/);
  assert.equal(uploads[0].options.method, 'POST');

  document.querySelector('[aria-label="Form outline"]').click();
  document.querySelector('.fe-row[data-key="row:0"]').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  const saveCount = saved.length;
  live = { ...live, editable: false };
  receive(live);
  document.querySelector('.form-options-editor button').click();
  await settle();
  assert.equal(saved.length, saveCount, 'read-only does not save');
  assert.ok(document.querySelector('.form-options-editor').disabled);
  delete globalThis.formEditorTestSdk;
});
