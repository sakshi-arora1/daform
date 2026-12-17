const ROW_LABEL = 'Wallet icon assets';
const ICON_LABEL = 'Wallet icon ';

function visitWallets(model, callback, path = []) {
  if (model[':type'] === 'eudi-wallet-v1') callback(model, path.join('.'));
  model.items?.forEach((item, index) => visitWallets(item, callback, [...path, index]));
}

function assetRows(block) {
  return [...block.children].filter((row) => row.children.length === 2
    && row.firstElementChild.textContent.trim() === ROW_LABEL);
}

function sourceUrl(value) {
  // DA stores its source-host URLs as /org/site/... in authored content.
  return /^\/[^/]+\/[^/]+\/(?:[^/]+\/)*\.[^/]+\//.test(value)
    ? new URL(value, 'https://content.da.live').href : value;
}

function canvasUrl(src, doc) {
  const site = doc.location?.hostname.match(/^[a-z0-9-]+--([a-z0-9-]+)--([a-z0-9-]+)\.(?:stage-)?preview\.da\.live$/);
  if (!site) return src;
  const prefix = `/${site[2]}/${site[1]}/`;
  const path = src.replace(/^https:\/\/(?:stage-)?content\.da\.live\//, '/');
  // Match DA's native image routing, but only for this canvas's own source files.
  return path.startsWith(prefix) ? path.slice(prefix.length - 1) : src;
}

export function writeWalletIconAssets(block, model) {
  assetRows(block).forEach((row) => row.remove());
  const doc = block.ownerDocument;
  const images = doc.createElement('div');
  visitWallets(model, (item, key) => {
    const src = item.properties?.walletIcon;
    if (!src || typeof src !== 'string') return;
    const image = doc.createElement('img');
    image.setAttribute('src', sourceUrl(src));
    image.alt = `${ICON_LABEL}${key}`;
    images.append(image);
  });
  if (!images.children.length) return;
  const label = doc.createElement('div');
  label.textContent = ROW_LABEL;
  const row = doc.createElement('div');
  row.append(label, images);
  // Native image markup lets DA/EDS ingest private source files into the media bus.
  block.append(row);
}

export function resolveWalletIconAssets(block, model) {
  const rows = assetRows(block);
  const images = new Map(rows.flatMap((row) => [...row.querySelectorAll('img')]
    .map((image) => [image.alt, image.getAttribute('src')])));
  visitWallets(model, (item, key) => {
    const src = images.get(`${ICON_LABEL}${key}`) || item.properties?.walletIcon;
    if (item.properties?.walletIcon && src) {
      item.properties.walletIcon = canvasUrl(src, block.ownerDocument);
    }
  });
  rows.forEach((row) => row.remove());
}
