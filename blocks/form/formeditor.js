/*
 * Form editing support for DA's Layout view (the page loaded with `?quick-edit`). form.js only
 * renders; this module listens for its `form:rendered` event and:
 * - tags each rendered item with its id (`data-item-id`: the item's JSON pointer, e.g.
 *   `/items/2/items/0`) and its editable parts with the property they show (`data-item-prop`);
 * - syncs the selected item with the Form Editor extension: highlights it, and publishes clicks
 *   on items. The extension (tools/form-editor) defines the message format; this module is
 *   self-contained, as it ships in the site and the extension is hosted elsewhere.
 * scripts/scripts.js loads it only in Layout, so Preview and the published page never run it.
 */
import { loadCSS, toClassName } from '../../scripts/aem.js';

const SELECT_MESSAGE = 'block-operator-select';
const HELLO_MESSAGE = 'block-operator-hello';
const SITE_HOST = /^[a-z0-9-]+--([a-z0-9-]+)--([a-z0-9-]+)\.(?:preview\.da\.live|aem\.page|aem\.live)$/;

const SELECTED_CLASS = 'block-operator-selected';
const ITEM = '.field-wrapper[data-id]';
const PARTS = [
  [':scope > .field-label', 'label.value'],
  [':scope > .field-description', 'description'],
];
const TYPE_PARTS = {
  image: [':scope > picture', 'value'],
  'plain-text': [':scope > p', 'value'],
};

// The rendered items whose nearest enclosing item is `scope` (the form, or a panel instance).
function childItems(scope) {
  return [...scope.querySelectorAll(ITEM)]
    .filter((el) => el.parentElement.closest(`${ITEM}, form`) === scope);
}

// Rendered elements of an authored item among its siblings: by name (repeatable panels render
// one element per instance), else by authored id, else by position.
function findRendered(candidates, item, index) {
  const cls = item?.name ? `field-${toClassName(item.name)}` : null;
  const byName = cls ? candidates.filter((el) => el.classList.contains(cls)) : [];
  if (byName.length) return byName;
  const byId = item?.id ? candidates.filter((el) => el.dataset.id === item.id) : [];
  if (byId.length) return byId;
  return candidates[index] ? [candidates[index]] : [];
}

function tagElement(element, itemId, item) {
  element.dataset.itemId = itemId;
  [...PARTS, ...(TYPE_PARTS[item?.fieldType] ? [TYPE_PARTS[item.fieldType]] : [])]
    .forEach(([selector, prop]) => {
      element.querySelector(selector)?.setAttribute('data-item-prop', prop);
    });
}

/** Tag the rendered items of `form` (a <form>) from the authored `definition`. */
function tagItems(form, definition) {
  const walk = (items, scopes, base) => (Array.isArray(items) ? items : []).forEach((item, i) => {
    const pointer = `${base}/items/${i}`;
    const found = scopes.flatMap((scope) => findRendered(childItems(scope), item, i));
    // A repeatable panel renders a container whose items are its instances (same name).
    const elements = found.flatMap((el) => {
      const instances = childItems(el).filter((child) => child.dataset.repeatable === 'true'
        && child.className.split(' ').some((c) => c.startsWith('field-') && el.classList.contains(c)));
      return instances.length ? [el, ...instances] : [el];
    });
    elements.forEach((el) => tagElement(el, pointer, item));
    const scopesOfItems = elements.filter((el) => !elements.some((other) => other !== el
      && el.contains(other)));
    if (Array.isArray(item?.items)) walk(item.items, scopesOfItems, pointer);
  });
  walk(definition?.items, [form], '');
}

// Index of a block among the page's top-level blocks (DA counts the document's blocks the same
// way, except for auto-blocks; receivers also match by item id).
function blockOrdinal(block) {
  return [...document.querySelectorAll('main .block')]
    .filter((el) => !el.parentElement.closest('.block'))
    .indexOf(block);
}

function highlightItem(message, { scroll = true } = {}) {
  document.querySelectorAll(`main .form .${SELECTED_CLASS}`)
    .forEach((el) => el.classList.remove(SELECTED_CLASS));
  if (message?.itemId == null) return;
  const selector = `[data-item-id="${CSS.escape(message.itemId)}"]`;
  const blocks = [...document.querySelectorAll('main .form.block')]
    .filter((block) => block.querySelector(selector));
  const block = blocks.find((el) => blockOrdinal(el) === message.blockIndex) ?? blocks[0];
  const item = block?.querySelector(selector);
  if (!item) return;
  item.classList.add(SELECTED_CLASS);
  if (scroll) item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** `{ org, site }` of a site origin (`https://{ref}--{site}--{org}.preview.da.live`). */
function siteOf(origin) {
  try {
    const url = new URL(origin);
    const match = url.protocol === 'https:' && url.hostname.match(SITE_HOST);
    return match ? { org: match[2], site: match[1] } : null;
  } catch {
    return null;
  }
}

// The Form Editor extension is an iframe of the DA page, like this one: every other window in
// the page tree is a candidate.
function otherFrames() {
  const found = [];
  const walk = (win, depth) => {
    let count = 0;
    try {
      count = win.length;
    } catch {
      return;
    }
    for (let i = 0; i < count; i += 1) {
      let frame = null;
      try {
        frame = win[i];
      } catch { /* not reachable */ }
      if (frame) {
        if (frame !== window) found.push(frame);
        if (depth < 3) walk(frame, depth + 1);
      }
    }
  };
  try {
    walk(window.top, 0);
  } catch { /* no access to the top window */ }
  return found;
}

const lower = (value) => String(value ?? '').toLowerCase();

// On a local dev server the hostname doesn't name the site; take it from the extension's messages.
const state = { current: null, site: siteOf(window.location.origin), last: null };
const peers = new Map();

const sameSelection = (a, b) => !!a && !!b && a.blockIndex === b.blockIndex
  && (a.itemId ?? null) === (b.itemId ?? null);

function isSelectMessage(data) {
  if (data?.type !== SELECT_MESSAGE || lower(data.block) !== 'form') return false;
  const validId = data.itemId == null || typeof data.itemId === 'string';
  if (!Number.isInteger(data.blockIndex) || !validId) return false;
  return !state.site || (lower(data.org) === lower(state.site.org)
    && lower(data.site) === lower(state.site.site));
}

function send(target, message, origin) {
  try {
    target.postMessage(message, origin);
  } catch { /* the frame navigated away */ }
}

const hello = () => otherFrames().forEach((frame) => {
  if (frame !== window.parent) send(frame, { type: HELLO_MESSAGE }, '*');
});

window.addEventListener('message', ({ data, source, origin }) => {
  if (!source || source === window || !otherFrames().includes(source)) return;
  if (data?.type === HELLO_MESSAGE) {
    peers.set(source, origin);
    if (!data.reply) send(source, { type: HELLO_MESSAGE, reply: true }, origin);
    if (state.last) send(source, state.last, origin);
    return;
  }
  if (peers.get(source) !== origin || !isSelectMessage(data) || sameSelection(data, state.last)) {
    return;
  }
  state.site ??= data.org && data.site ? { org: data.org, site: data.site } : null;
  state.last = data;
  state.current = data;
  highlightItem(data);
});

function publish(message) {
  const full = {
    type: SELECT_MESSAGE, ...state.site, ...message,
  };
  if (sameSelection(full, state.last)) return;
  state.last = full;
  peers.forEach((origin, frame) => send(frame, full, origin));
}

// Capture, and no preventDefault: quick-edit keeps handling the same click.
document.addEventListener('click', (event) => {
  const item = event.target.closest?.('.form.block [data-item-id]');
  if (!item) return;
  const message = {
    path: window.location.pathname,
    blockIndex: blockOrdinal(item.closest('.form.block')),
    block: 'form',
    itemId: item.dataset.itemId,
    source: 'preview',
  };
  state.current = message;
  highlightItem(message);
  publish(message);
}, true);

const observed = new WeakSet();

function attach(form, definition) {
  tagItems(form, definition);
  highlightItem(state.current);
  if (observed.has(form)) return;
  observed.add(form);
  // Rules add and remove items (repeatable instances, fragments): tag what they render.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      tagItems(form, definition);
      highlightItem(state.current, { scroll: false });
    });
  }).observe(form, { childList: true, subtree: true });
}

// form.js fires `form:rendered` on its block, but a re-rendered block can be built off-page, and
// then the event never reaches the document. So catch it where it's dispatched.
const { dispatchEvent } = EventTarget.prototype;
EventTarget.prototype.dispatchEvent = function dispatchFormEvent(event) {
  const result = dispatchEvent.call(this, event);
  if (event?.type === 'form:rendered') {
    const { form, definition } = event.detail ?? {};
    if (form && definition) attach(form, definition);
  }
  return result;
};

// An off-page block is swapped in later: highlight the selection once it's in the page.
let swapPending = false;
new MutationObserver(() => {
  if (swapPending) return;
  swapPending = true;
  requestAnimationFrame(() => {
    swapPending = false;
    highlightItem(state.current, { scroll: false });
  });
}).observe(document.body, { childList: true, subtree: true });

loadCSS(`${window.hlx?.codeBasePath ?? ''}/blocks/form/formeditor.css`);
hello();
