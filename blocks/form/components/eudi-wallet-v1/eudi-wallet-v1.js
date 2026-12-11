import { subscribe } from '../../rules/index.js';
import { collectWalletMappings, prefillWalletMappings } from './wallet-attributes.js';
import { createWalletRequest, readWalletResponse, waitForWallet } from './wallet-client.js';

const activeForms = new Map();

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

export default function decorate(element, field, container, formId) {
  const button = element.querySelector('button');
  element.classList.add('eudi-wallet-v1');
  const brand = createElement('img', 'eudi-wallet-v1-brand');
  brand.alt = '';
  brand.referrerPolicy = 'no-referrer';
  brand.setAttribute('aria-hidden', 'true');
  button.type = 'button';
  const label = createElement('span', 'eudi-wallet-v1-button-label', field.label?.value || 'Fill from wallet');
  button.replaceChildren(brand, label);
  button.classList.add('eudi-wallet-v1-button');
  button.disabled = true;
  const status = createElement('p', 'eudi-wallet-v1-status');
  status.id = `${button.id}-status`;
  status.setAttribute('role', 'status');
  const updateBrand = (value) => {
    const source = value || new URL('./wallet-logo.png', import.meta.url).href;
    try {
      const url = new URL(source, document.baseURI);
      if (value && (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)) {
        throw new Error('Wallet icon must be an HTTP(S) image URL without credentials.');
      }
      if (brand.src !== url.href) brand.src = url.href;
    } catch (error) {
      brand.removeAttribute('src');
      status.textContent = `Wallet icon could not be displayed: ${error.message}`;
    }
  };
  brand.addEventListener('error', () => {
    status.textContent = 'Wallet icon could not be loaded. Check the image in component properties.';
  });
  updateBrand(field.properties?.walletIcon);
  button.setAttribute('aria-describedby', status.id);
  const dialog = createElement('dialog', 'eudi-wallet-v1-dialog');
  dialog.setAttribute('aria-labelledby', `${button.id}-dialog-title`);
  const heading = createElement('h2', null, 'Fill from wallet');
  heading.id = `${button.id}-dialog-title`;
  const progress = createElement('p', 'eudi-wallet-v1-progress');
  progress.setAttribute('role', 'status');
  const sharing = createElement('div', 'eudi-wallet-v1-sharing');
  const close = createElement('button', 'eudi-wallet-v1-close', 'Cancel');
  close.type = 'button';
  close.autofocus = true;
  const retry = createElement('button', 'eudi-wallet-v1-retry', 'Try again');
  retry.type = 'button';
  retry.hidden = true;
  dialog.append(heading, progress, sharing, retry, close);
  element.replaceChildren(button, status, dialog);
  let model;
  let active;
  let qrUrl;
  let dismissed = false;
  const syncButton = () => {
    button.disabled = !model || model.enabled === false
      || model.readOnly === true || Boolean(active);
  };
  subscribe(element, formId, (_, fieldModel) => {
    model = fieldModel;
    updateBrand(model?.properties?.walletIcon);
    syncButton();
  }, { listenChanges: true });
  const cancel = () => {
    dismissed = true;
    active?.abort(new Error('Wallet request cancelled. No fields were changed.'));
    if (dialog.open) dialog.close();
  };
  close.addEventListener('click', cancel);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    cancel();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open && active) cancel();
  });
  retry.addEventListener('click', () => {
    if (active) return;
    dialog.close();
    button.click();
  });
  button.addEventListener('click', async () => {
    if (!model || active) return;
    if (element.closest('form')?.classList.contains('edit-mode')
      || (document.documentElement.classList.contains('adobe-ue-edit')
        && !document.documentElement.classList.contains('adobe-ue-preview'))) {
      status.textContent = 'Switch to Preview to use the wallet.';
      return;
    }
    if (activeForms.has(formId)) {
      status.textContent = 'A wallet request is already open for this form.';
      return;
    }
    const mappingConfiguration = model.properties?.walletFieldMappings;
    const walletEndpoint = model.properties?.walletEndpoint;
    const controller = new AbortController();
    active = controller;
    dismissed = false;
    activeForms.set(formId, controller);
    syncButton();
    status.textContent = '';
    element.removeAttribute('data-wallet-error');
    sharing.replaceChildren();
    retry.hidden = true;
    close.textContent = 'Cancel';
    progress.setAttribute('role', 'status');
    progress.textContent = 'Preparing your wallet request...';
    const timeout = window.setTimeout(() => {
      controller.abort(new Error('Wallet request expired. Please start again.'));
    }, 180000);
    const onPageHide = () => {
      dismissed = true;
      controller.abort(new Error('The form was closed.'));
    };
    window.addEventListener('pagehide', onPageHide, { once: true });
    const observer = new MutationObserver(() => {
      if (!element.isConnected) {
        dismissed = true;
        controller.abort(new Error('The form changed. Please start again.'));
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    let failed = false;
    try {
      dialog.showModal();
      const plan = collectWalletMappings(model.form, mappingConfiguration);
      const session = await createWalletRequest(plan.groups, controller.signal, walletEndpoint);
      controller.signal.throwIfAborted();
      qrUrl = URL.createObjectURL(session.qr);
      const qr = createElement('img', 'eudi-wallet-v1-qr');
      qr.src = qrUrl;
      qr.alt = 'Scan with your test wallet to review and share the requested attributes.';
      qr.width = 256;
      qr.height = 256;
      const link = createElement('a', 'eudi-wallet-v1-open', 'Open wallet');
      link.href = session.authorizationUri;
      sharing.append(qr, link);
      progress.textContent = 'Scan the QR code or open your wallet, then approve the details you want to share. Each requested attribute is optional.';
      let claims;
      /* eslint-disable no-await-in-loop */
      do {
        claims = await readWalletResponse(session, plan.groups, controller.signal);
        controller.signal.throwIfAborted();
        if (claims === null) await waitForWallet(controller.signal);
      } while (claims === null);
      /* eslint-enable no-await-in-loop */
      if (!element.isConnected) throw new Error('The form changed. No fields were changed.');
      if (model.properties?.walletFieldMappings !== mappingConfiguration
        || model.properties?.walletEndpoint !== walletEndpoint) {
        throw new Error('The wallet configuration changed. Please start again.');
      }
      const result = prefillWalletMappings(model.form, plan, claims);
      status.textContent = `${result.filled} ${result.filled === 1 ? 'field' : 'fields'} filled.`;
      element.dispatchEvent(new CustomEvent('wallet:prefill', {
        bubbles: true, detail: result,
      }));
    } catch (error) {
      failed = true;
      element.dataset.walletError = 'true';
      const message = controller.signal.aborted
        ? controller.signal.reason.message : `Wallet prefill failed: ${error.message}`;
      status.textContent = dismissed ? 'Wallet request cancelled.' : 'Wallet prefill failed.';
      if (!controller.signal.aborted) controller.abort(error);
      if (!dismissed) {
        progress.setAttribute('role', 'alert');
        progress.textContent = message;
        retry.hidden = false;
        close.textContent = 'Close';
      }
    } finally {
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', onPageHide);
      observer.disconnect();
      activeForms.delete(formId);
      active = undefined;
      if (dialog.open && (!failed || dismissed)) dialog.close();
      sharing.replaceChildren();
      if (qrUrl) URL.revokeObjectURL(qrUrl);
      qrUrl = undefined;
      syncButton();
    }
  });
  return element;
}
