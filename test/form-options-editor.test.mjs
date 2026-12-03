import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createOptionsEditor } from '../tools/form-editor/form-options-editor.js';

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function mount(initial, options = {}) {
  const { window } = new JSDOM('<!doctype html><body><main></main></body>');
  const { document } = window;
  const host = document.querySelector('main');
  let item = structuredClone(initial);
  const commits = [];
  const render = () => host.replaceChildren(createOptionsEditor(document, item, {
    ...options,
    commit: async (patch) => {
      commits.push(patch);
      if (options.commit) return options.commit(patch);
      item = { ...item, ...patch };
      render();
      return { ok: true };
    },
  }));
  render();
  return {
    host,
    commits,
    item: () => item,
    async click(label) {
      const button = [...host.querySelectorAll('button')]
        .find((el) => (el.getAttribute('aria-label') ?? el.textContent) === label);
      assert.ok(button, label);
      button.click();
      await settle();
    },
    async move(index, key) {
      const handle = host.querySelector(`[aria-label="Move option ${index}"]`);
      assert.ok(handle);
      handle.dispatchEvent(new window.KeyboardEvent('keydown', {
        key, bubbles: true, cancelable: true,
      }));
      await settle();
    },
    async drag(from, to, after = false) {
      const dataTransfer = { setData: () => {} };
      const dispatch = (target, type, clientY = 0) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperties(event, {
          dataTransfer: { value: dataTransfer }, clientY: { value: clientY },
        });
        target.dispatchEvent(event);
        return event;
      };
      const handle = host.querySelector(`[aria-label="Move option ${from}"]`);
      const target = host.querySelectorAll('.option-row')[to - 1];
      target.getBoundingClientRect = () => ({ top: 0, height: 40 });
      dispatch(handle, 'dragstart');
      dispatch(target, 'dragover', after ? 30 : 10);
      dispatch(target, 'drop', after ? 30 : 10);
      dispatch(handle, 'dragend');
      await settle();
    },
    async change(label, value) {
      const control = host.querySelector(`[aria-label="${label}"]`);
      assert.ok(control, label);
      control.value = value;
      control.dispatchEvent(new window.Event('change', { bubbles: true }));
      await settle();
      return control;
    },
  };
}

test('moves paired labels and typed data together, retaining defaults and unrelated properties', async () => {
  const initial = {
    fieldType: 'drop-down',
    enum: [0, false, ' third ', null],
    enumNames: [{ value: 'Zero', richText: false }, 'False', '', null],
    default: false,
    value: [0, false],
    properties: { custom: 'kept' },
  };
  const editor = mount(initial);
  await editor.move(1, 'ArrowDown');
  assert.deepEqual(editor.item(), {
    ...initial,
    enum: [false, 0, ' third ', null],
    enumNames: ['False', { value: 'Zero', richText: false }, '', null],
  });
  assert.equal(editor.host.ownerDocument.activeElement.getAttribute('aria-label'), 'Move option 2');
  await editor.move(2, 'ArrowUp');
  assert.deepEqual(editor.item(), initial);
  await editor.move(1, 'ArrowUp');
  await editor.move(4, 'ArrowDown');
  assert.equal(editor.commits.length, 2, 'boundary moves do not save');
  assert.deepEqual(initial.enum, [0, false, ' third ', null], 'does not mutate the source');
});

test('adds, edits and removes complete pairs without trimming or dropping empty entries', async () => {
  const editor = mount({ enum: ['a'], enumNames: ['Alpha'], default: 'a' });
  await editor.click('Add option');
  assert.deepEqual(editor.item().enum, ['a', '']);
  await editor.change('Data value 2', ' b ');
  assert.deepEqual(editor.item().enum, ['a', ' b ']);
  assert.deepEqual(editor.item().enumNames, ['Alpha', null], 'blank display label falls back');
  await editor.change('Display label 2', 'Beta');
  await editor.move(2, 'ArrowUp');
  assert.deepEqual(editor.item().enum, [' b ', 'a']);
  assert.deepEqual(editor.item().enumNames, ['Beta', 'Alpha']);
  await editor.click('Remove option 1');
  assert.deepEqual(editor.item(), { enum: ['a'], enumNames: ['Alpha'], default: 'a' });
  await editor.click('Remove option 1');
  assert.deepEqual(editor.item().enum, []);
  assert.deepEqual(editor.item().enumNames, []);
  assert.equal(editor.host.ownerDocument.activeElement.textContent, 'Add option');
  await editor.click('Add option');
  assert.deepEqual(editor.item().enum, ['']);
});

test('keeps absent optional labels absent until edited, then uses per-option fallback', async () => {
  const editor = mount({ enum: ['a', 'b'], default: ['b'] });
  await editor.move(2, 'ArrowUp');
  assert.deepEqual(editor.item(), { enum: ['b', 'a'], default: ['b'] });
  await editor.change('Display label 2', 'Alpha');
  assert.deepEqual(editor.item().enumNames, [null, 'Alpha']);
  await editor.change('Display label 2', '');
  assert.deepEqual(editor.item().enumNames, [null, null]);
  await editor.change('Data value 2', 'updated');
  assert.deepEqual(editor.item().enumNames, [null, null]);
});

test('typed edits preserve number and boolean types and reject invalid conversions', async () => {
  const editor = mount({ enum: [1, false] });
  await editor.change('Data value 1', '2');
  await editor.change('Data value 2', 'true');
  assert.deepEqual(editor.item().enum, [2, true]);
  const control = await editor.change('Data value 1', 'not a number');
  assert.match(control.validationMessage, /existing value type/);
  assert.deepEqual(editor.item().enum, [2, true]);
  assert.equal(editor.commits.length, 2);
  await editor.move(1, 'ArrowDown');
  assert.equal(editor.commits.length, 2, 'invalid edits cannot be silently discarded by reordering');
});

test('preserves rich label metadata when editing its text', async () => {
  const editor = mount({ enum: ['a'], enumNames: [{ value: 'Alpha', richText: true }] });
  await editor.change('Display label 1', 'New label');
  assert.deepEqual(editor.item().enumNames, [{ value: 'New label', richText: true }]);
});

test('does not silently normalize mismatched arrays or malformed legacy data', () => {
  [
    { enum: ['a', 'b'], enumNames: ['Alpha'] },
    { enum: ['a'], enumNames: ['Alpha', 'Orphan'] },
    { enum: 'a' },
    { enum: null },
    { enum: ['a'], enumNames: 'Alpha' },
    { enum: [{ value: 'a' }] },
    { enum: ['a'], enumNames: [{ unsupported: true }] },
  ].forEach((item) => {
    const editor = mount(item);
    assert.match(editor.host.textContent, /JSON tab/);
    assert.equal(editor.host.querySelector('input, button'), null);
    assert.deepEqual(editor.item(), item);
    assert.equal(editor.commits.length, 0);
  });
});

test('read-only options cannot be changed and failed saves are reported', async () => {
  const readOnly = mount({ enum: ['a', 'b'] }, { disabled: true });
  await readOnly.click('Add option');
  await readOnly.move(1, 'ArrowDown');
  await readOnly.drag(1, 2, true);
  await readOnly.change('Data value 1', 'edited');
  assert.equal(readOnly.commits.length, 0);
  assert.ok(readOnly.host.querySelector('input').matches(':disabled'));

  const failed = mount({ enum: ['a', 'b'] }, {
    commit: async () => { throw new Error('Document changed'); },
  });
  await failed.move(1, 'ArrowDown');
  assert.match(failed.host.querySelector('[role="alert"]').textContent, /Document changed/);
  assert.deepEqual(failed.item().enum, ['a', 'b']);
  assert.ok(failed.host.querySelector('fieldset').disabled);
});

test('right-hand actions are icon-only, labelled and reorder complete pairs by dragging', async () => {
  const editor = mount({
    enum: ['a', 'b', 'c'], enumNames: ['Alpha', 'Beta', 'Gamma'], default: 'b',
  });
  const row = editor.host.querySelector('.option-row');
  const actions = row.lastElementChild;
  assert.equal(actions.className, 'option-actions');
  assert.equal(actions.querySelectorAll('button').length, 2);
  [...actions.querySelectorAll('button')].forEach((button) => {
    assert.equal(button.textContent, '');
    assert.ok(button.getAttribute('aria-label'));
    assert.ok(button.title);
    assert.equal(button.querySelector('svg').getAttribute('aria-hidden'), 'true');
  });
  assert.ok(actions.querySelector('.option-move').draggable);
  await editor.drag(1, 3, true);
  assert.deepEqual(editor.item(), {
    enum: ['b', 'c', 'a'], enumNames: ['Beta', 'Gamma', 'Alpha'], default: 'b',
  });
  assert.equal(editor.host.ownerDocument.activeElement.getAttribute('aria-label'), 'Move option 3');
  await editor.drag(3, 1);
  assert.deepEqual(editor.item().enum, ['a', 'b', 'c']);
  assert.deepEqual(editor.item().enumNames, ['Alpha', 'Beta', 'Gamma']);
  await editor.drag(1, 1);
  assert.equal(editor.commits.length, 2, 'dropping in the original position does not save');
  assert.equal(editor.host.querySelector('.is-dragging, .is-drop-before, .is-drop-after'), null);
});
