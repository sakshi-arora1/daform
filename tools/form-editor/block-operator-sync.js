/*
 * Form Editor selection sync: the iframe connection and its message/id helpers.
 * Outline registration and relaying remain in scripts/block-operator-sync.js.
 */
export const SELECT_MESSAGE = 'block-operator-select';
export const GET_SELECTION_MESSAGE = 'block-operator-get-selection';
export const CHANNEL_NAME = 'block-operators';

const DEV_HOST = /^(?:localhost|127\.0\.0\.1)$/;
const DA_HOST = /^(?:da\.live|[a-z0-9-]+--da-live--[a-z0-9-]+\.aem\.(?:page|live))$/;

function toUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

const lower = (value) => String(value ?? '').toLowerCase();

export function sameSite(a, b) {
  return lower(a?.org) === lower(b?.org) && lower(a?.site) === lower(b?.site);
}

/** Whether `origin` is DA: da.live, a da-live branch, or a local dev server. */
export function isDaOrigin(origin) {
  const url = toUrl(origin);
  if (!url) return false;
  if (DEV_HOST.test(url.hostname)) return true;
  return url.protocol === 'https:' && DA_HOST.test(url.hostname);
}

/** A select message for `scope` (`{ org, site }`; unknown on a local server: accept any). */
export function isSelectMessage(data, scope) {
  if (data?.type !== SELECT_MESSAGE || typeof data.block !== 'string') return false;
  if (data.itemId != null && typeof data.itemId !== 'string') return false;
  if (!Number.isInteger(data.blockIndex)) return false;
  return !scope?.org || !scope?.site || sameSite(data, scope);
}

export const normalizeBlock = (name) => lower(name).replace(/[\s_-]+/g, ' ').trim();

/** Whether two select messages select the same item (the source doesn't matter). */
export function sameSelection(a, b) {
  return !!a && !!b && normalizeBlock(a.block) === normalizeBlock(b.block)
    && a.blockIndex === b.blockIndex && (a.itemId ?? null) === (b.itemId ?? null)
    && lower(a.org) === lower(b.org) && lower(a.site) === lower(b.site);
}

// A runaway exchange (e.g. two senders echoing each other) is cut off after this many messages
// per second.
export const MAX_MESSAGES_PER_SECOND = 30;

export function rateLimiter(limit = MAX_MESSAGES_PER_SECOND, now = () => Date.now()) {
  let start = 0;
  let count = 0;
  let warned = false;
  return () => {
    const t = now();
    if (t - start >= 1000) {
      start = t;
      count = 0;
    }
    count += 1;
    if (count <= limit) return true;
    if (!warned) {
      warned = true;
      // eslint-disable-next-line no-console
      console.warn('[block-operators] too many selection messages; dropping some');
    }
    return false;
  };
}

/**
 * Stable ids for the items of a form model: the item's `id`, else its `name`, else its JSON
 * pointer (`/items/17/items/0`). An id already taken falls back to the pointer. Returns
 * `{ idOf: Map<pointer, id>, pointerOf: Map<id, pointer> }`.
 */
export function formItemIds(model) {
  const idOf = new Map();
  const pointerOf = new Map();
  const walk = (items, base) => (Array.isArray(items) ? items : []).forEach((item, index) => {
    const pointer = `${base}/items/${index}`;
    let id = [item?.id, item?.name].find((value) => typeof value === 'string' && value) ?? pointer;
    if (pointerOf.has(id)) id = pointer;
    idOf.set(pointer, id);
    pointerOf.set(id, pointer);
    walk(item?.items, pointer);
  });
  walk(model?.items, '');
  return { idOf, pointerOf };
}

/** The da.live origin this iframe is embedded in, or null. */
export function parentOrigin() {
  if (window.parent === window) return null;
  const candidates = [
    window.location.ancestorOrigins?.[0],
    document.referrer && toUrl(document.referrer)?.origin,
  ];
  return candidates.find((origin) => origin && isDaOrigin(origin)) ?? null;
}

/**
 * Join the sync from an iframe. `onSelect(message)` gets select messages for `scope` from the
 * parent (DA) or the channel. Returns `{ publish(message), requestSelection(), close() }`.
 */
export function connectFrame({ scope, onSelect }) {
  const parent = parentOrigin();
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  const allow = rateLimiter();
  let last = null;
  // The same selection arrives twice (channel and relay): apply it once.
  const accept = (data) => {
    if (!isSelectMessage(data, scope()) || sameSelection(data, last) || !allow()) return;
    last = data;
    onSelect(data);
  };
  const onMessage = (event) => {
    if (event.source !== window.parent || !isDaOrigin(event.origin)) return;
    accept(event.data);
  };
  const onChannel = (event) => accept(event.data);
  window.addEventListener('message', onMessage);
  channel?.addEventListener('message', onChannel);
  return {
    publish(message) {
      const full = { type: SELECT_MESSAGE, ...scope(), ...message };
      if (sameSelection(full, last) || !allow()) return;
      last = full;
      channel?.postMessage(full);
      if (parent) window.parent.postMessage(full, parent);
    },
    requestSelection() {
      if (parent) window.parent.postMessage({ type: GET_SELECTION_MESSAGE }, parent);
    },
    close() {
      window.removeEventListener('message', onMessage);
      channel?.removeEventListener('message', onChannel);
      channel?.close();
    },
  };
}
