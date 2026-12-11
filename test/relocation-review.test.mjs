import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

test('review follows live values and validates local completion without submitting', async (t) => {
  const definition = {
    id: 'relocation-review-test',
    action: '',
    items: [{
      id: 'journey',
      name: 'relocationJourney',
      fieldType: 'panel',
      ':type': 'wizard',
      items: [
        {
          id: 'personal',
          name: 'personal',
          fieldType: 'panel',
          label: { value: 'Personal details' },
          items: [
            {
              id: 'given',
              name: 'given',
              fieldType: 'text-input',
              type: 'string',
              label: { value: 'Given name' },
              required: true,
            },
            {
              id: 'phone',
              name: 'phone',
              fieldType: 'telephone-input',
              type: 'string',
              label: { value: 'Telephone' },
            },
          ],
        },
        {
          id: 'review',
          name: 'review',
          fieldType: 'panel',
          label: { value: 'Review' },
          items: [
            {
              id: 'applicationReview',
              name: 'applicationReview',
              fieldType: 'plain-text',
              ':type': 'relocation-review',
              value: '',
            },
            {
              id: 'accuracy',
              name: 'accuracy',
              fieldType: 'checkbox',
              type: 'string',
              enum: ['true'],
              required: true,
              label: { value: 'The details are accurate' },
            },
          ],
        },
      ],
    }],
  };
  const { window } = new JSDOM(
    '<body><main><div class="form"><div><div><pre><code></code></pre></div></div></div></main></body>',
    { url: 'https://main--site--org.aem.page/', pretendToBeVisual: true },
  );
  t.after(() => window.close());
  Object.assign(globalThis, {
    window,
    document: window.document,
    Node: window.Node,
    CustomEvent: window.CustomEvent,
    CSSStyleSheet: window.CSSStyleSheet,
    HTMLElement: window.HTMLElement,
    File: window.File,
    FileList: window.FileList,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Review must not make network requests');
  });
  window.hlx = { codeBasePath: new URL('../', import.meta.url).href.replace(/\/$/, '') };
  document.querySelector('code').textContent = JSON.stringify(definition);
  const { default: decorate } = await import('../blocks/form/form.js');
  const { form } = await decorate(document.querySelector('.form'));
  await new Promise((resolve) => { window.setTimeout(resolve, 0); });
  const review = form.querySelector('.relocation-review');
  assert.equal(review.querySelectorAll('details').length, 1);
  const given = form.querySelector('#given');
  given.value = '<img src=x onerror=alert(1)>';
  given.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((resolve) => { window.requestAnimationFrame(resolve); });
  assert.equal(review.querySelector('.relocation-review-count').textContent, '1 / 2 filled');
  assert.equal(review.querySelector('dd').textContent, given.value);
  assert.equal(review.querySelector('img'), null, 'field values render as text, not markup');
  assert.equal(review.querySelector('.relocation-review-empty').textContent, 'Not provided');

  const submit = t.mock.fn((event) => event.preventDefault());
  form.addEventListener('submit', submit);
  const button = review.querySelector('button');
  button.click();
  assert.match(review.querySelector('[role="status"]').textContent, /required details and declaration/);

  const phone = form.querySelector('#phone');
  phone.value = '+358 40 123 4567';
  phone.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise((resolve) => { window.requestAnimationFrame(resolve); });
  assert.equal(review.querySelector('.relocation-review-count').textContent, '2 / 2 filled');
  assert.equal(review.querySelectorAll('dd')[1].textContent, phone.value);
  assert.equal(review.querySelector('[role="status"]').textContent, '');

  const accuracy = form.querySelector('#accuracy');
  accuracy.checked = true;
  accuracy.dispatchEvent(new window.Event('change', { bubbles: true }));
  button.click();
  assert.match(review.querySelector('[role="status"]').textContent, /has not been submitted or saved/);
  assert.equal(submit.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});
