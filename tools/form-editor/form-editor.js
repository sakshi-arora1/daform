/*
 * Form Editor: a DA sidebar extension for the form block. It follows the caret's block in DA's
 * live document and, inside a form block, shows the form's outline and the property sheet of
 * its items. Changes are written back to the block's form JSON with sendHTML replace.
 */
// eslint-disable-next-line import/no-unresolved
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { connectFrame, formItemIds, normalizeBlock } from './block-operator-sync.js';
import {
  blockHtml, duplicateItem, insertItem, isContainer, isWithin, itemAt, moveItem, pathOf,
  plainText, pointerOf, readFormBlock, removeItem, samePath,
} from './form-model.js';
import {
  componentFor, describeItem, formComponent, isShown, loadComponents, newItem, readField, tabsOf,
  validateField, writeField,
} from './components.js';
import { iconFor, loadIcons } from './icons.js';
import { createOptionsEditor, hasOptionFields, OPTIONS_EDITOR_CSS } from './form-options-editor.js';

const ICONS = {
  add: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>',
  copy: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  wrench: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.7 3.3a4 4 0 0 0-4.9 5.2l-4.4 4.4a1.6 1.6 0 0 0 2.3 2.3l4.4-4.4a4 4 0 0 0 5.2-4.9l-2.5 2.5-2.2-.4-.4-2.2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  rules: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 6.2v7.6M5 10h5.5a3 3 0 0 1 3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="5" cy="4.6" r="1.7" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="5" cy="15.4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="13.5" cy="15.4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  delete: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6M8.5 8.5v4.5M11.5 8.5v4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12 5l-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// The Rule Editor plugin is opened by its panel id: the title of its library row, lower-cased,
// with spaces as dashes. Name the row "Rule Editor".
const RULE_EDITOR_PANEL = 'rule-editor';

const ERRORS = {
  WRONG_SELECTION: 'The caret left the form block. Click in the form and try again.',
  STALE_LIVE: 'The document changed while saving. Try again.',
  READ_ONLY: 'The document is read-only.',
  NO_EDITOR: 'No document is open.',
  unsupported: 'This version of DA can’t replace blocks from an extension.',
};

const state = {
  sdk: null,
  live: null, // { html, blockIndex, editable }
  form: null, // readFormBlock() result for the selected block
  components: [],
  view: 'outline', // 'outline' | 'properties'
  selected: null, // path of the selected item
  tab: 0,
  fieldErrors: new Map(),
  jsonDraft: undefined,
  message: '',
  busy: false,
  drag: null, // { from: path }
  expanded: new Set(), // keys of the open panels; several can be open at once
  scope: null, // { org, site } of the document
  sync: null, // connectFrame(): selection shared with the Layout view
  canvasSelection: null, // the last item selected in the Layout view, until applied
};

const app = document.getElementById('app');
const dialog = document.getElementById('insert-dialog');
const optionsStyle = document.createElement('style');
optionsStyle.textContent = OPTIONS_EDITOR_CSS;
document.head.append(optionsStyle);

/* ---------- DOM helper ---------- */

function h(tag, props = {}, children = []) {
  const el = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'tip') el.setAttribute('data-tip', value);
    else if (key === 'icon') el.innerHTML = ICONS[value];
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && !key.includes('-')) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  });
  el.append(...[children].flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const pathKey = (path) => path.join('.');

// Stable across moves and inserts when the item is named; else its position.
const expandKey = (item, path) => (item?.id || item?.name ? `id:${item.id || item.name}` : `path:${pathKey(path)}`);

function expandAncestors(path) {
  const { model } = state.form;
  path.slice(0, -1).forEach((_, depth) => {
    const at = path.slice(0, depth + 1);
    state.expanded.add(expandKey(itemAt(model, at), at));
  });
}

/* ---------- Selection sync with the Layout view ---------- */

// Tell the Layout view (blocks/form/formeditor.js) which item is selected; [] is the form.
function triggerSelectionEvent() {
  const {
    form, live, sync, selected,
  } = state;
  if (!sync || !form?.model || !selected || !Number.isInteger(live?.blockIndex)) return;
  const itemId = selected.length
    ? formItemIds(form.model).idOf.get(pointerOf(selected)) ?? null : null;
  sync.publish({
    blockIndex: live.blockIndex, block: 'form', itemId, source: 'form-editor',
  });
}

function selectPath(path) {
  state.selected = path;
  state.canvasSelection = null;
  // eslint-disable-next-line no-use-before-define
  render();
  triggerSelectionEvent();
}

// Select the item last clicked in the Layout view, if it's in the form shown here.
function applyCanvasSelection() {
  const message = state.canvasSelection;
  const { form, live } = state;
  if (!message || !form?.model) return;
  // The Layout view counts blocks a bit differently (auto-blocks): match by item id first.
  let path;
  if (message.itemId != null) {
    path = pathOf(formItemIds(form.model).pointerOf.get(message.itemId));
  } else if (message.blockIndex === live?.blockIndex) path = [];
  if (!path) return;
  state.canvasSelection = null;
  if (samePath(state.selected, path)) return;
  state.selected = path;
  if (state.view === 'properties') {
    state.tab = 0;
    state.fieldErrors = new Map();
    state.jsonDraft = undefined;
  }
  // eslint-disable-next-line no-use-before-define
  render();
  app.querySelector('.fe-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
}

/* ---------- Writing ---------- */

let queue = Promise.resolve();

function setMessage(message) {
  state.message = message;
  // eslint-disable-next-line no-use-before-define
  render();
}

/**
 * Apply `change(model)` to the current form JSON and write the block back. `change` returns the
 * path to select afterwards, undefined to keep the selection, or false to cancel.
 */
function edit(change) {
  queue = queue.then(async () => {
    const { form, live, sdk } = state;
    if (!form?.model || !live?.editable) return { ok: false, error: 'READ_ONLY' };
    const model = structuredClone(form.model);
    const next = change(model);
    if (next === false) return { ok: false, error: 'CANCELLED' };
    state.busy = true;
    let result;
    try {
      result = await sdk.actions.sendHTML(blockHtml(form, model), {
        replace: true,
        expected: { html: live.html, blockIndex: live.blockIndex },
      });
    } catch (error) {
      result = { ok: false, error: error?.code, message: error?.message };
    }
    state.busy = false;
    if (!result?.ok) {
      setMessage(`Could not save: ${ERRORS[result?.error] ?? result?.message ?? result?.error ?? 'unknown error'}`);
      return result ?? { ok: false, error: 'unknown error' };
    }
    state.message = '';
    if (next !== undefined) state.selected = next;
    if (Array.isArray(next)) expandAncestors(next);
    if (typeof result.html === 'string') {
      // eslint-disable-next-line no-use-before-define
      receive({ html: result.html, selection: result.selection, editable: result.editable });
    }
    if (next !== undefined) triggerSelectionEvent();
    return result;
  });
  return queue;
}

/* ---------- Insert dialog ---------- */

function openInsert(parentPath, index) {
  const list = state.components.filter((c) => c.insertable)
    .sort((a, b) => a.title.localeCompare(b.title));
  const search = h('input', {
    class: 'nx-input fe-search', type: 'search', placeholder: 'Search components', 'aria-label': 'Search components',
  });
  const choose = (component) => {
    dialog.close();
    edit((model) => insertItem(model, parentPath, newItem(component, model), index));
  };
  const items = list.map((component) => h('li', {}, h('button', {
    type: 'button', class: 'fe-component', onclick: () => choose(component),
  }, [h('span', { class: 'fe-component-title', text: component.title }),
    h('span', { class: 'fe-component-id', text: component.id })])));
  const ul = h('ul', { class: 'fe-components' }, items);
  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase();
    items.forEach((li, i) => {
      li.hidden = !!q && !`${list[i].title} ${list[i].id}`.toLowerCase().includes(q);
    });
  });
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const first = items.find((li) => !li.hidden);
    if (first) first.querySelector('button').click();
  });
  const target = parentPath.length ? describeItem(itemAt(state.form.model, parentPath), state.components).label : 'the form';
  dialog.replaceChildren(h('form', { method: 'dialog', class: 'fe-dialog' }, [
    h('div', { class: 'fe-dialog-head' }, [
      h('h2', { text: 'Insert component' }),
      h('p', { class: 'fe-muted', text: index === undefined ? `At the end of ${target}` : 'After the selected item' }),
    ]),
    search,
    ul,
    h('div', { class: 'fe-dialog-actions' }, h('button', { class: 'nx-action-btn', value: 'cancel', text: 'Cancel' })),
  ]));
  dialog.showModal();
  search.focus();
}

/* ---------- Outline ---------- */

// Selects the item and opens the Rule Editor plugin. The plugin cannot be told which item this
// is yet (showPanel carries only the panel id), so the author picks it there.
function openRuleEditor(path) {
  state.selected = path;
  if (typeof state.sdk?.actions?.showPanel === 'function') {
    state.sdk.actions.showPanel(RULE_EDITOR_PANEL);
    // eslint-disable-next-line no-use-before-define
    render();
  } else {
    setMessage('This version of DA can’t open the Rule Editor from an extension.');
  }
}

function actions(path, item) {
  const disabled = !state.live?.editable || state.busy;
  const button = (icon, label, onclick, off = disabled) => h('button', {
    type: 'button', class: `fe-action fe-action-${icon}`, tip: label, 'aria-label': label, disabled: off, tabIndex: -1, icon, onclick: (e) => { e.stopPropagation(); onclick(); },
  });
  const container = isContainer(item);
  return h('span', { class: 'fe-actions' }, [
    button('add', container ? 'Insert inside' : 'Insert after', () => (container
      ? openInsert(path) : openInsert(path.slice(0, -1), path.at(-1) + 1))),
    button('copy', 'Duplicate', () => edit((model) => duplicateItem(model, path))),
    button('wrench', 'Properties', () => {
      // eslint-disable-next-line no-use-before-define
      openProperties(path);
    }),
    // Opening the Rule Editor changes nothing here, so it works on a read-only page too.
    button('rules', 'Rules', () => openRuleEditor(path), false),
    button('delete', 'Delete', () => edit((model) => {
      removeItem(model, path);
      return null;
    })),
  ]);
}

// Where a drop over `row` (for the item at `path`) puts the dragged item.
function dropTarget(event, row, path, item) {
  const rect = row.getBoundingClientRect();
  const y = (event.clientY - rect.top) / Math.max(rect.height, 1);
  if (!path.length) return { parent: [], index: undefined, zone: 'inside' };
  if (isContainer(item) && y > 0.3 && y < 0.7) return { parent: path, index: undefined, zone: 'inside' };
  return y < 0.5
    ? { parent: path.slice(0, -1), index: path.at(-1), zone: 'before' }
    : { parent: path.slice(0, -1), index: path.at(-1) + 1, zone: 'after' };
}

function clearDropMarks() {
  app.querySelectorAll('.is-drop-before, .is-drop-after, .is-drop-inside')
    .forEach((el) => el.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-inside'));
}

function dragHandlers(row, path, item) {
  const editable = state.live?.editable;
  row.draggable = !!editable && path.length > 0;
  row.addEventListener('dragstart', (e) => {
    state.drag = { from: path };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-form-editor-item', pathKey(path));
    row.classList.add('is-dragging');
  });
  row.addEventListener('dragend', () => {
    state.drag = null;
    row.classList.remove('is-dragging');
    clearDropMarks();
  });
  row.addEventListener('dragover', (e) => {
    const from = state.drag?.from;
    if (!from) return;
    const target = dropTarget(e, row, path, item);
    clearDropMarks();
    if (isWithin(target.parent, from)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    row.classList.add(`is-drop-${target.zone}`);
  });
  row.addEventListener('dragleave', () => row.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-inside'));
  row.addEventListener('drop', (e) => {
    const from = state.drag?.from;
    state.drag = null;
    clearDropMarks();
    if (!from) return;
    const target = dropTarget(e, row, path, item);
    if (isWithin(target.parent, from)) return;
    e.preventDefault();
    edit((model) => moveItem(model, from, target.parent, target.index) ?? false);
  });
}

function onRowKey(e, path) {
  const rows = [...app.querySelectorAll('.fe-row')];
  const index = rows.indexOf(e.currentTarget);
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && path.length) {
    e.preventDefault();
    const up = e.key === 'ArrowUp';
    const siblings = itemAt(state.form.model, path.slice(0, -1)).items;
    const to = path.at(-1) + (up ? -1 : 2);
    if (to < 0 || to > siblings.length) return;
    edit((model) => moveItem(model, path, path.slice(0, -1), to));
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    rows[index + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    // eslint-disable-next-line no-use-before-define
    openProperties(path);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && path.length && state.live?.editable) {
    e.preventDefault();
    edit((model) => {
      removeItem(model, path);
      return null;
    });
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    const toggleBtn = e.currentTarget.querySelector('.fe-toggle');
    if (!toggleBtn) return;
    e.preventDefault();
    const isOpen = toggleBtn.classList.contains('is-open');
    if (isOpen === (e.key === 'ArrowLeft')) toggleBtn.click();
  } else if (e.key === ' ') {
    e.preventDefault();
    selectPath(path);
  }
}

function renderRow(path, item) {
  const { type, label } = describeItem(item, state.components);
  const icon = iconFor(componentFor(item, state.components)?.id);
  const selected = samePath(state.selected, path);
  const hasChildren = isContainer(item) && item.items?.length > 0;
  const key = expandKey(item, path);
  const open = hasChildren && state.expanded.has(key);
  const flip = () => {
    if (state.expanded.has(key)) state.expanded.delete(key);
    else state.expanded.add(key);
    // eslint-disable-next-line no-use-before-define
    render();
  };
  const toggle = hasChildren
    ? h('button', {
      type: 'button',
      class: `fe-toggle${open ? ' is-open' : ''}`,
      tip: open ? 'Collapse' : 'Expand',
      'aria-label': open ? 'Collapse' : 'Expand',
      'aria-expanded': String(open),
      tabIndex: -1,
      onmousedown: (e) => e.preventDefault(),
      onclick: (e) => { e.stopPropagation(); flip(); },
    }, iconFor('chevron') ?? '▸')
    : null;
  const row = h('div', {
    class: `fe-row${selected ? ' is-selected' : ''}`,
    role: 'treeitem',
    tabIndex: 0,
    'aria-selected': String(selected),
    ...(hasChildren ? { 'aria-expanded': String(open) } : {}),
    'data-key': `row:${pathKey(path)}`,
    onclick: () => selectPath(path),
    ondblclick: () => {
      // eslint-disable-next-line no-use-before-define
      openProperties(path);
    },
    onkeydown: (e) => onRowKey(e, path),
  }, [
    h('span', { class: 'fe-toggle-spacer', 'aria-hidden': 'true' }),
    toggle,
    icon
      ? h('span', {
        class: 'fe-icon', tip: type, role: 'img', 'aria-label': type,
      }, icon)
      : h('span', { class: 'fe-type', text: type }),
    h('span', { class: 'fe-label', text: label || '(untitled)', title: label }),
    actions(path, item),
  ]);
  dragHandlers(row, path, item);
  const children = open
    // eslint-disable-next-line no-use-before-define
    ? renderItems(item.items, path) : null;
  return h('li', { role: 'none' }, [row, children]);
}

function renderItems(items, base) {
  return h('ul', { class: 'fe-tree', role: base.length ? 'group' : 'tree' }, items.map((item, i) => renderRow([...base, i], item)));
}

function renderOutline() {
  const { model } = state.form;
  const root = h('div', {
    class: `fe-row fe-root${state.selected?.length === 0 ? ' is-selected' : ''}`,
    tabIndex: 0,
    'data-key': 'row:',
    onclick: () => selectPath([]),
    ondblclick: () => {
      // eslint-disable-next-line no-use-before-define
      openProperties([]);
    },
    onkeydown: (e) => onRowKey(e, []),
  }, [
    h('span', { class: 'fe-label fe-form-title', text: plainText(model.title) || model.name || 'Untitled form' }),
    h('span', { class: 'fe-actions' }, h('button', {
      type: 'button',
      class: 'fe-action fe-action-wrench',
      tip: 'Form properties',
      'aria-label': 'Form properties',
      icon: 'wrench',
      tabIndex: -1,
      onclick: (e) => {
        e.stopPropagation();
        // eslint-disable-next-line no-use-before-define
        openProperties([]);
      },
    })),
  ]);
  dragHandlers(root, [], model);
  const items = model.items.length
    ? renderItems(model.items, [])
    : h('div', { class: 'fe-empty' }, [
      h('p', { class: 'fe-muted', text: 'This form has no items yet.' }),
      h('button', {
        type: 'button', class: 'nx-btn-primary', text: 'Add a component', disabled: !state.live?.editable || state.busy, onclick: () => openInsert([]),
      }),
    ]);
  return h('div', { class: 'fe-outline' }, [root, items]);
}

/* ---------- Property sheet ---------- */

function openProperties(path) {
  state.view = 'properties';
  state.fieldErrors = new Map();
  state.jsonDraft = undefined;
  selectPath(path);
}

// Replace the item at `path` with `next`; for the form ([]), its settings (its items stay).
function replaceAt(model, path, next) {
  if (!path.length) {
    const { items } = model;
    Object.keys(model).forEach((key) => { delete model[key]; });
    Object.assign(model, next, { items });
    return;
  }
  removeItem(model, path);
  insertItem(model, path.slice(0, -1), next, path.at(-1));
}

// What a property sheet edits: an item, or the form's settings (without its items).
function sheetValue(model, path) {
  if (path.length) return itemAt(model, path);
  const { items, ...settings } = model;
  return settings;
}

function commitField(path, field, value) {
  const error = validateField(field, value);
  if (error) {
    state.fieldErrors.set(field.name, { message: error, value });
    // eslint-disable-next-line no-use-before-define
    render();
    return;
  }
  state.fieldErrors.delete(field.name);
  edit((model) => {
    const item = sheetValue(model, path);
    const next = writeField(item, field, value);
    if (JSON.stringify(next) === JSON.stringify(item)) return false;
    replaceAt(model, path, next);
    return undefined;
  });
}

function fieldControl(field, value, id, commit, disabled) {
  const options = (field.options || []).map((o) => (typeof o === 'object' ? o : { name: o, value: o }));
  if (field.component === 'select' || field.component === 'radio-group') {
    const known = options.some((o) => String(o.value) === String(value ?? ''));
    const select = h('select', {
      id, class: 'nx-input', disabled, onchange: () => commit(select.value),
    }, [
      options.some((o) => o.value === '') ? null : h('option', { value: '', text: '—' }),
      ...options.map((o) => h('option', { value: o.value, text: o.name ?? o.value })),
      known || value === undefined || value === '' ? null : h('option', { value, text: String(value) }),
    ]);
    select.value = value === undefined || value === null ? '' : String(value);
    return select;
  }
  if (field.multi && !['number', 'boolean'].includes(field.component)) {
    return h('textarea', {
      id, class: 'nx-input', rows: 4, disabled, placeholder: 'One value per line', value: [value ?? []].flat().join('\n'), onchange: (e) => commit(e.target.value.split('\n').map((v) => v.trim()).filter(Boolean)),
    });
  }
  if (field.component === 'richtext') {
    return h('textarea', {
      id, class: 'nx-input', rows: 3, disabled, value: value ?? '', onchange: (e) => commit(e.target.value),
    });
  }
  if (field.component === 'number') {
    return h('input', {
      id,
      type: 'number',
      class: 'nx-input',
      disabled,
      value: value ?? '',
      placeholder: field.placeholder,
      onchange: (e) => {
        const raw = e.target.value;
        if (raw === '') commit('');
        else commit(field.valueType === 'string' ? raw : Number(raw));
      },
    });
  }
  return h('input', {
    id,
    type: field.component === 'date-time' ? 'date' : 'text',
    class: 'nx-input',
    disabled,
    value: value === undefined || value === null ? '' : String(value),
    placeholder: field.placeholder,
    onchange: (e) => commit(e.target.value.trim()),
  });
}

function renderField(field, item, path, disabled) {
  const id = `fe-field-${field.name.replace(/[^\w-]/g, '_')}`;
  const value = readField(item, field);
  const commit = (next) => commitField(path, field, next);
  const help = field.description ? h('p', { class: 'fe-help', text: plainText(field.description) }) : null;
  if (field.component === 'boolean') {
    const input = h('input', {
      id, type: 'checkbox', checked: value === true, disabled, onchange: () => commit(input.checked),
    });
    return h('div', { class: 'fe-field fe-check', 'data-key': `field:${field.name}` }, [
      h('label', { class: 'nx-checkbox' }, [input, h('span', { text: field.label || field.name })]),
      help,
    ]);
  }
  if (field.component === 'container') {
    return h('p', { class: 'fe-help', text: plainText(field.label || field.description) });
  }
  const error = state.fieldErrors.get(field.name);
  const control = fieldControl(field, error ? error.value : value, id, commit, disabled);
  if (error) control.setAttribute('aria-invalid', 'true');
  return h('div', { class: `fe-field${error ? ' has-error' : ''}`, 'data-key': `field:${field.name}` }, [
    h('label', { for: id, class: 'fe-field-label' }, [
      field.label || field.name,
      field.required ? h('span', { class: 'fe-required', text: '*', 'aria-hidden': 'true' }) : null,
    ]),
    control,
    error ? h('p', { class: 'fe-error', text: error.message }) : null,
    help,
  ]);
}

function renderJson(item, path, disabled) {
  const textarea = h('textarea', {
    id: 'fe-json',
    class: 'nx-input fe-code',
    spellcheck: false,
    disabled,
    value: state.jsonDraft ?? JSON.stringify(item, null, 2),
    oninput: (e) => { state.jsonDraft = e.target.value; },
  });
  const apply = () => {
    let next;
    try {
      next = JSON.parse(textarea.value);
      if (!next || typeof next !== 'object' || Array.isArray(next)) throw new Error('The JSON must be an object.');
    } catch (error) {
      setMessage(`Invalid JSON: ${error.message}`);
      return;
    }
    state.jsonDraft = undefined;
    edit((model) => {
      replaceAt(model, path, next);
      return undefined;
    });
  };
  return h('div', { class: 'fe-field', 'data-key': 'field::json' }, [
    h('label', { for: 'fe-json', class: 'fe-field-label', text: path.length ? 'JSON of this item' : 'JSON of the form (including its items)' }),
    textarea,
    disabled ? null : h('div', { class: 'fe-buttons' }, [
      h('button', {
        type: 'button',
        class: 'nx-action-btn',
        text: 'Reset',
        onclick: () => {
          state.jsonDraft = undefined;
          // eslint-disable-next-line no-use-before-define
          render();
        },
      }),
      h('button', {
        type: 'button', class: 'nx-btn-accent', text: 'Apply', onclick: apply,
      }),
    ]),
  ]);
}

// Form › Panel › … › this item: each ancestor opens its own property sheet.
function renderBreadcrumb(path) {
  const { model } = state.form;
  const crumbs = [{ path: [], label: plainText(model.title) || 'Form' }];
  path.forEach((index, depth) => {
    const at = path.slice(0, depth + 1);
    crumbs.push({ path: at, label: describeItem(itemAt(model, at), state.components).label || '(untitled)' });
  });
  const items = crumbs.map((crumb, i) => {
    const current = i === crumbs.length - 1;
    return h('li', {}, current
      ? h('span', { class: 'fe-crumb-current', 'aria-current': 'location', text: crumb.label })
      : h('button', {
        type: 'button',
        class: 'fe-crumb',
        text: crumb.label,
        title: crumb.label,
        onclick: () => openProperties(crumb.path),
      }));
  });
  const back = h('button', {
    type: 'button',
    class: 'fe-back',
    tip: 'Form outline',
    'aria-label': 'Form outline',
    onclick: () => {
      state.view = 'outline';
      // eslint-disable-next-line no-use-before-define
      render();
    },
  }, iconFor('outline'));
  if (!back.firstChild) back.innerHTML = ICONS.back;
  return h('div', { class: 'fe-crumbbar' }, [
    back,
    h('nav', { class: 'fe-breadcrumb', 'aria-label': 'Hierarchy' }, h('ol', {}, items)),
  ]);
}

function renderProperties() {
  const path = state.selected;
  const item = path ? itemAt(state.form.model, path) : null;
  if (!item) {
    state.view = 'outline';
    return renderOutline();
  }
  const component = path.length
    ? componentFor(item, state.components) : formComponent(state.components);
  const fields = component?.fields ?? [];
  const tabs = [...tabsOf(fields), { label: 'JSON', json: true }];
  state.tab = Math.min(state.tab, tabs.length - 1);
  const tab = tabs[state.tab];
  const disabled = !state.live?.editable || state.busy;
  const pairedOptions = hasOptionFields(tab.fields ?? []);
  const body = tab.json
    ? [renderJson(item, path, disabled)]
    : tab.fields.filter((field) => field?.name && field.component !== 'edit-fragment')
      .filter((field) => isShown(field, item, fields))
      .filter((field) => !pairedOptions || field.name !== 'enumNames')
      .map((field) => (pairedOptions && field.name === 'enum'
        ? createOptionsEditor(document, item, {
          disabled,
          commit: (patch) => edit((model) => {
            const current = sheetValue(model, path);
            replaceAt(model, path, { ...current, ...patch });
          }),
        }) : renderField(field, item, path, disabled)));
  return h('div', { class: 'fe-properties' }, [
    // eslint-disable-next-line no-use-before-define
    renderBreadcrumb(path),
    h('div', { class: 'fe-props-head' }, [
      h('h2', { text: component?.title ?? item.fieldType ?? 'Item' }),
    ]),
    h('div', { class: 'fe-tabs', role: 'tablist' }, tabs.map((t, i) => h('button', {
      type: 'button',
      role: 'tab',
      class: `fe-tab${i === state.tab ? ' is-selected' : ''}`,
      'aria-selected': String(i === state.tab),
      text: t.label,
      onclick: () => {
        state.tab = i;
        // eslint-disable-next-line no-use-before-define
        render();
      },
    }))),
    h('div', { class: 'fe-props-body', role: 'tabpanel' }, body),
  ]);
}

/* ---------- Rendering ---------- */

function render() {
  const focused = document.activeElement?.closest?.('[data-key]')?.dataset.key;
  const scroll = app.scrollTop;
  let content;
  if (!state.sdk) content = h('p', { class: 'fe-muted fe-empty', text: 'Connecting to DA…' });
  else if (state.form?.error) content = h('p', { class: 'fe-error fe-empty', text: state.form.error });
  else if (!state.form) {
    content = h('div', { class: 'fe-hint' }, [
      h('h2', { text: 'Form Editor' }),
      h('p', { class: 'fe-muted', text: 'Place the cursor in a form block to edit its form.' }),
    ]);
  } else {
    content = state.view === 'properties' ? renderProperties() : renderOutline();
  }
  const status = state.message ? h('p', { class: 'fe-status', role: 'alert', text: state.message }) : null;
  const readOnly = state.form && state.live && !state.live.editable
    ? h('p', { class: 'fe-status fe-info', text: 'The document is read-only.' }) : null;
  app.replaceChildren(...[readOnly, status, content].filter(Boolean));
  app.scrollTop = scroll;
  if (focused) {
    const target = app.querySelector(`[data-key="${CSS.escape(focused)}"]`);
    (target?.matches('input, select, textarea, [tabindex]') ? target : target?.querySelector('input, select, textarea'))?.focus();
  }
}

/* ---------- Live document ---------- */

function receive({ html, selection, editable }) {
  const blockIndex = selection?.blockIndex ?? null;
  const previous = state.form;
  const blockChanged = blockIndex !== state.live?.blockIndex;
  // A save error is about the document it failed on.
  if (html !== state.live?.html) state.message = '';
  state.live = { html, blockIndex, editable: editable !== false };
  const form = blockIndex === null ? null : readFormBlock(html, blockIndex);
  state.form = form;
  if (!form?.model) {
    state.view = 'outline';
    state.selected = null;
  } else if (previous?.model && state.selected && !itemAt(form.model, state.selected)) {
    state.selected = null;
    state.view = 'outline';
  }
  render();
  // A click in the Layout view moves DA's caret too; that block may arrive after the click.
  if (blockChanged) applyCanvasSelection();
}

/* ---------- Tooltips ---------- */

// The browser's title tooltip waits about a second; icon buttons show theirs at once.
function setupTooltips() {
  const tip = h('div', { class: 'fe-tooltip', role: 'tooltip', hidden: true });
  document.body.append(tip);
  const hide = () => { tip.hidden = true; };
  const show = (event) => {
    const target = event.target.closest?.('[data-tip]');
    if (!target) {
      hide();
      return;
    }
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    const rect = target.getBoundingClientRect();
    const width = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 4))}px`;
    tip.style.top = `${rect.bottom + 4}px`;
  };
  app.addEventListener('mouseover', show);
  app.addEventListener('focusin', show);
  ['mouseleave', 'focusout', 'mousedown', 'scroll', 'dragstart'].forEach((type) => {
    app.addEventListener(type, hide, true);
  });
}

async function init() {
  render();
  let sdk;
  try {
    sdk = await DA_SDK;
  } catch (error) {
    app.replaceChildren(h('p', { class: 'fe-error fe-empty', text: `Could not connect to DA: ${error.message}` }));
    return;
  }
  if (sdk.capabilities?.liveDocument !== 1 || typeof sdk.actions?.subscribeLiveDocument !== 'function') {
    app.replaceChildren(h('p', { class: 'fe-error fe-empty', text: 'This version of DA doesn’t share the live document with extensions.' }));
    return;
  }
  state.sdk = sdk;
  setupTooltips();
  const context = sdk.context || {};
  const org = context.org || context.owner;
  const site = context.site || context.repo;
  state.scope = org && site ? { org, site } : null;
  state.sync = connectFrame({
    scope: () => state.scope,
    onSelect: (message) => {
      if (normalizeBlock(message.block) !== 'form') return;
      state.canvasSelection = message;
      applyCanvasSelection();
    },
  });
  [state.components] = await Promise.all([loadComponents(), loadIcons()]);
  sdk.actions.subscribeLiveDocument(receive);
  render();
  state.sync.requestSelection();
}

init();
