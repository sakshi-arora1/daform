/*
 * Form Editor: the component icons of the outline. They are the Spectrum 2 icons DA serves
 * (https://da.live/img/icons), the set da-live's form editor uses; fetched once, inlined so they
 * take the text color, and cloned per row.
 */

export const ICONS_URL = 'https://da.live/img/icons/';

// Component id → S2 icon file name (s2-icon-{name}-20-n.svg).
const NAMES = {
  'text-input': 'abc',
  'multiline-input': 'textparagraph',
  email: 'email',
  'telephone-input': 'devicephone',
  'date-input': 'calendar',
  'drop-down': 'viewlist',
  'radio-group': 'radiobutton',
  'checkbox-group': 'checkbox',
  checkbox: 'checkbox',
  'file-input': 'attach',
  'plain-text': 'text',
  'form-image': 'image',
  panel: 'layout',
  'form-button': 'checkmark',
  'eudi-wallet-v1': 'lock',
  'form-submit-button': 'send',
  'form-reset-button': 'refresh',
  captcha: 'lock',
  'form-fragment': 'link',
  outline: 'treeview', // back to the outline (home)
  chevron: 'chevronright', // the open/close arrow of a panel row
};

// S2 has no "123" icon: drawn like the ABC one.
const CUSTOM = {
  'number-input': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><text x="10" y="13.5" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="9" font-weight="700">123</text></svg>',
};
const FALLBACK = 'abc';

const markup = new Map();

// A name with an extension is a file name as is.
const fileOf = (name) => (name.endsWith('.svg') ? name : `s2-icon-${name}-20-n.svg`);

/** Fetch the icons of every component (a failed icon is skipped: the row shows its type). */
export async function loadIcons(base = ICONS_URL) {
  const names = [...new Set([...Object.values(NAMES), FALLBACK])];
  await Promise.all(names.filter((name) => !markup.has(name)).map(async (name) => {
    try {
      const resp = await fetch(new URL(fileOf(name), base));
      if (!resp.ok) return;
      const svg = new DOMParser().parseFromString(await resp.text(), 'image/svg+xml')
        .querySelector('svg');
      if (svg) markup.set(name, svg.outerHTML);
    } catch {
      // The row falls back to the component's name.
    }
  }));
}

/** The icon of a component as an <svg> element, or null when it isn't loaded. */
export function iconFor(componentId) {
  const html = CUSTOM[componentId] ?? markup.get(NAMES[componentId] ?? FALLBACK);
  if (!html) return null;
  const template = document.createElement('template');
  template.innerHTML = html;
  const svg = template.content.firstElementChild;
  svg?.removeAttribute('id');
  svg?.setAttribute('aria-hidden', 'true');
  return svg;
}
