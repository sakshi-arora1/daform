/*
 * Selection sync for block operators. Outline registration and relaying live here;
 * the iframe connection and shared message/id helpers live with the Form Editor.
 */
import {
  SELECT_MESSAGE, GET_SELECTION_MESSAGE, isSelectMessage, normalizeBlock, sameSelection,
  sameSite, rateLimiter,
} from '../tools/form-editor/block-operator-sync.js';

export {
  SELECT_MESSAGE, GET_SELECTION_MESSAGE, CHANNEL_NAME, MAX_MESSAGES_PER_SECOND,
  isDaOrigin, sameSite, isSelectMessage, normalizeBlock, sameSelection, rateLimiter,
  formItemIds, parentOrigin, connectFrame,
} from '../tools/form-editor/block-operator-sync.js';

const DEV_HOST = /^(?:localhost|127\.0\.0\.1)$/;
const SITE_HOST = /^[a-z0-9-]+--([a-z0-9-]+)--([a-z0-9-]+)\.(?:preview\.da\.live|aem\.page|aem\.live)$/;

function toUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export const isDevOrigin = (origin) => DEV_HOST.test(toUrl(origin)?.hostname ?? '');

/** `{ org, site }` of a site origin (`https://{ref}--{site}--{org}.preview.da.live`, aem.page, aem.live). */
export function siteOf(origin) {
  const url = toUrl(origin);
  const match = url?.protocol === 'https:' && url.hostname.match(SITE_HOST);
  return match ? { org: match[2], site: match[1] } : null;
}

/** Whether `origin` serves the site; local dev servers count when the page itself is local. */
export function isSiteOrigin(origin, scope, pageOrigin = window.location.origin) {
  const site = siteOf(origin);
  if (site) return sameSite(site, scope);
  return isDevOrigin(origin) && isDevOrigin(pageOrigin);
}

/** Every iframe in `root`, including inside open shadow roots. */
export function findFrames(root = document) {
  const frames = [];
  const walk = (node) => node.querySelectorAll('*').forEach((el) => {
    if (el.tagName === 'IFRAME') frames.push(el);
    if (el.shadowRoot) walk(el.shadowRoot);
  });
  walk(root);
  return frames;
}

function frameOrigin(frame) {
  const src = frame.getAttribute('src');
  return src ? toUrl(new URL(src, window.location.href).href)?.origin ?? null : null;
}

/** `{ org, site, path }` of the da.live page (`#/org/site/path…`). */
export function daPageScope(location = window.location) {
  const [, org, site, ...path] = location.hash.replace(/^#/, '').split('/');
  return org && site ? { org, site, path: path.length ? `/${path.join('/')}` : undefined } : null;
}

// One registry per page, shared by every copy of this module (an operator can be loaded from
// two URLs, e.g. a branch and main): one listener, one relay, one latest selection.
const outline = (() => {
  const key = Symbol.for('block-operators.outline-sync');
  window[key] ??= {
    instances: new Set(),
    latest: null,
    listening: false,
    allow: rateLimiter(),
  };
  return window[key];
})();

function postToFrames(message, except) {
  const scope = daPageScope();
  if (!scope) return;
  findFrames().forEach((frame) => {
    const origin = frameOrigin(frame);
    const target = frame.contentWindow;
    if (!origin || !target || target === except || !isSiteOrigin(origin, scope)) return;
    try {
      target.postMessage(message, origin);
    } catch { /* the frame navigated away */ }
  });
}

// Instances whose block the message targets: the same block index, else any that has the item
// (the Layout page can't count blocks exactly as DA does; auto-blocks shift its count).
function targets(message) {
  const named = [...outline.instances]
    .filter((entry) => normalizeBlock(entry.block()) === normalizeBlock(message.block));
  const exact = named.filter((entry) => entry.blockIndex() === message.blockIndex);
  if (exact.length) return exact;
  return message.itemId == null ? [] : named.filter((entry) => entry.hasItem(message.itemId));
}

function onOutlineMessage(event) {
  const scope = daPageScope();
  if (!scope || !isSiteOrigin(event.origin, scope)) return;
  const { data } = event;
  if (data?.type === GET_SELECTION_MESSAGE) {
    if (outline.latest) event.source?.postMessage(outline.latest, event.origin);
    return;
  }
  // Known selections are neither applied nor relayed again; that ends any echo.
  if (!isSelectMessage(data, scope) || sameSelection(data, outline.latest)) return;
  if (!outline.allow()) return;
  outline.latest = data;
  targets(data).forEach((entry) => entry.onSelect(data.itemId ?? null));
  postToFrames(data, event.source);
}

/**
 * Register an operator instance in the da.live page. `entry`: `{ block(), blockIndex(),
 * hasItem(itemId), onSelect(itemId) }`. Returns `{ publish(itemId), unregister() }`.
 */
export function registerOutline(entry) {
  if (!outline.listening) {
    window.addEventListener('message', onOutlineMessage);
    outline.listening = true;
  }
  outline.instances.add(entry);
  return {
    publish(itemId) {
      const scope = daPageScope();
      if (!scope) return;
      const message = {
        type: SELECT_MESSAGE,
        ...scope,
        blockIndex: entry.blockIndex(),
        block: entry.block(),
        itemId: itemId ?? null,
        source: 'outline',
      };
      if (sameSelection(message, outline.latest) || !outline.allow()) return;
      outline.latest = message;
      postToFrames(message);
    },
    unregister() {
      outline.instances.delete(entry);
    },
  };
}
