import { test } from 'node:test';
import assert from 'node:assert/strict';
import getAutocomplete, { getAutofillPurpose } from '../blocks/form/autofill.js';
import {
  collectWalletMappings, prefillWalletMappings,
} from '../blocks/form/components/eudi-wallet-v1/wallet-attributes.js';
import {
  buildWalletRequest, createWalletRequest, readWalletResponse,
} from '../blocks/form/components/eudi-wallet-v1/wallet-client.js';

const field = (id, purpose, overrides = {}) => ({
  id,
  name: id,
  fieldType: 'text-input',
  type: 'string',
  value: '',
  properties: { autofillEnabled: true, autofillFieldKeyword: purpose },
  ...overrides,
});
const verifier = 'https://dev.verifier-backend.eudiw.dev';
const session = { transactionId: 'demo-transaction', nonce: 'demo-nonce', clientId: 'demo-client' };
const signal = () => new AbortController().signal;
const json = (value, status = 200) => Response.json(value, { status });

test('autofill settings override legacy tokens and keep custom purposes out of native autocomplete', () => {
  assert.equal(getAutocomplete({ autoComplete: 'email' }), 'email');
  const place = field('place', 'birth-place', { autoComplete: 'off' });
  assert.equal(getAutofillPurpose(place), 'birth-place');
  assert.equal(getAutocomplete(place), 'on');
  place.properties.autofillEnabled = false;
  assert.equal(getAutocomplete(place), 'off');
  place.autoComplete = 'email';
  assert.equal(getAutocomplete(place), 'off');
  place.properties = { autofillEnabled: true };
  assert.equal(getAutocomplete(place), 'on');
});

test('wallet plans deduplicate claims, respect opt-outs, and leave unsupported attributes manual', () => {
  const form = {
    items: [
      field('given', 'section-personal given-name'),
      field('givenAgain', 'given-name'),
      field('hidden', 'email', { visible: false }),
      field('locked', 'email', { readOnly: true }),
      field('disabled', 'email', { enabled: false }),
      field('optedOut', 'email', {
        autoComplete: 'email', properties: { autofillEnabled: false },
      }),
      field('passport', 'passport-number'),
      field('employee', 'employee-id'),
    ],
  };
  const plan = collectWalletMappings(form);
  assert.equal(plan.groups.length, 2);
  assert.equal(plan.groups[0].mappings.length, 2);
  assert.deepEqual(plan.groups[0].mappings[0].claimPath, ['given_name']);
  assert.deepEqual(plan.groups[1].mappings[0].claimPath, [
    'eu.europa.ec.eudi.employee.1', 'employee_id',
  ]);
  assert.deepEqual(plan.manual, ['passport']);
  const request = buildWalletRequest(plan.groups);
  assert.ok(request.dcql_query.credential_sets.every((set) => set.required === false));
  assert.equal(request.dcql_query.credentials[0].claims.length, 1);
  assert.notEqual(request.nonce, buildWalletRequest(plan.groups).nonce);
});

test('wallet mappings reject malformed configuration and ambiguous field names', () => {
  const form = { items: [field('custom', 'on')] };
  assert.throws(() => collectWalletMappings(form, '{'), /valid JSON object/);
  assert.throws(() => collectWalletMappings(form, '[]'), /map field names/);
  const plan = collectWalletMappings(form, '{"custom":"pid.given_name"}');
  assert.deepEqual(plan.groups[0].mappings[0].claimPath, ['given_name']);
  form.items.push(field('another-id', 'on', { name: 'custom' }));
  assert.throws(() => collectWalletMappings(form, '{"custom":"pid.given_name"}'), /unique/);
});

test('institution is not mistaken for an employer when mappings are not authored', () => {
  const form = {
    items: [field('institution', 'organization'), field('employer', 'organization')],
  };
  const plan = collectWalletMappings(form);
  assert.deepEqual(plan.manual, ['institution']);
  assert.equal(plan.groups.length, 1);
  assert.equal(plan.groups[0].mappings.length, 1);
  assert.equal(plan.groups[0].mappings[0].target, form.items[1]);
  assert.deepEqual(plan.groups[0].mappings[0].claimPath, [
    'eu.europa.ec.eudi.employee.1', 'employer_name',
  ]);
});

test('prefill preserves existing and changed fields, converts enums, and rejects invalid dates', () => {
  const form = {
    items: [
      field('given', 'given-name'),
      field('family', 'family-name', { value: 'Keep this name' }),
      field('birth', 'bday', { fieldType: 'date-input' }),
      field('country', 'country', {
        fieldType: 'drop-down', enum: ['FI', 'SE'], enumNames: ['Finland', 'Sweden'],
      }),
      field('nationalities', 'nationality', {
        fieldType: 'checkbox-group', type: 'string[]', enum: ['FI', 'SE'],
      }),
      field('email', 'email'),
      field('passport', 'passport-number'),
    ],
  };
  const plan = collectWalletMappings(form);
  form.items[5].properties.autofillEnabled = false;
  const claims = {
    given_name: 'Emilia',
    family_name: 'Do not overwrite',
    birthdate: '1991-02-31',
    address: { country: 'Finland' },
    nationalities: ['FI', 'SE'],
    email: 'fictional@example.test',
  };
  const result = prefillWalletMappings(form, plan, new Map(plan.groups.map((g) => [g.id, claims])));
  assert.deepEqual(result, { filled: 3, unchanged: 2, missing: 2 });
  assert.deepEqual(form.items.map((item) => item.value), [
    'Emilia', 'Keep this name', '', 'FI', ['FI', 'SE'], '', '',
  ]);
});

test('creates verifier requests without credentials and rejects unsafe wallet links', async (t) => {
  const { groups } = collectWalletMappings({ items: [field('given', 'given-name')] });
  let link = `haip-vp://?client_id=demo-client&request_uri=${encodeURIComponent(`${verifier}/wallet/request`)}`;
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent = { url, options };
    return new Response(new Blob(['demo QR'], { type: 'image/png' }), {
      headers: {
        'Content-Type': 'image/png',
        'Transaction-Id': session.transactionId,
        'Authorization-Request-Uri': link,
      },
    });
  });
  const result = await createWalletRequest(groups, signal());
  assert.equal(sent.url, `${verifier}/ui/presentations/v2`);
  assert.equal(sent.options.credentials, 'omit');
  assert.equal(sent.options.cache, 'no-store');
  assert.equal(result.nonce, JSON.parse(sent.options.body).nonce);
  assert.equal(result.transactionId, session.transactionId);
  link = `https://example.test/?client_id=demo-client&request_uri=${encodeURIComponent(`${verifier}/wallet/request`)}`;
  await assert.rejects(createWalletRequest(groups, signal()), /valid transaction/);
});

test('validates SD-JWT and mdoc responses before returning typed claims', async (t) => {
  const { groups } = collectWalletMappings({
    items: [field('given', 'given-name'), field('employee', 'employee-id')],
  });
  const validated = [];
  let wrongType = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith(`/ui/presentations/${session.transactionId}`)) {
      return json({ vp_token: Object.fromEntries(groups.map((g) => [g.id, ['test-presentation']])) });
    }
    const body = new URLSearchParams(options.body);
    validated.push({ url, body });
    if (url.endsWith('/sdJwtVc')) {
      return json({ vct: wrongType ? 'wrong-type' : groups[0].type, given_name: 'Emilia' });
    }
    return json([{
      docType: groups[1].type,
      attributes: { 'eu.europa.ec.eudi.employee.1': { employee_id: 'DEMO-123' } },
    }]);
  });
  const result = await readWalletResponse(session, groups, signal());
  assert.equal(result.get(groups[0].id).given_name, 'Emilia');
  assert.equal(result.get(groups[1].id)['eu.europa.ec.eudi.employee.1'].employee_id, 'DEMO-123');
  const sd = validated.find((request) => request.url.endsWith('/sdJwtVc'));
  assert.equal(sd.body.get('nonce'), session.nonce);
  assert.equal(sd.body.get('audience'), session.clientId);
  const mdoc = validated.find((request) => request.url.endsWith('/msoMdoc/deviceResponse'));
  assert.equal(mdoc.body.get('device_response'), 'test-presentation');
  wrongType = true;
  await assert.rejects(readWalletResponse(session, groups, signal()), /requested credential type/);
});

test('distinguishes pending, declined, expired and invalid verifier responses', async (t) => {
  let mode = 'pending';
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/events')) return json({ transaction_id: session.transactionId, events: [] });
    if (mode === 'pending') return json({ error: 'PresentationNotSubmitted' }, 400);
    if (mode === 'declined') return json({ error: 'access_denied' });
    if (mode === 'expired') return json({}, 404);
    return json({ vp_token: { unrequested: ['presentation'] } });
  });
  assert.equal(await readWalletResponse(session, [], signal()), null);
  mode = 'declined';
  await assert.rejects(readWalletResponse(session, [], signal()), /declined/);
  mode = 'expired';
  await assert.rejects(readWalletResponse(session, [], signal()), /expired/);
  mode = 'invalid';
  await assert.rejects(readWalletResponse(session, [], signal()), /unexpected wallet response/);
});

test('keeps create, polling, events and both validation formats on the configured verifier base', async (t) => {
  const base = 'https://wallet-verifier.example.test/service/';
  const { groups } = collectWalletMappings({
    items: [field('given', 'given-name'), field('employee', 'employee-id')],
  });
  const calls = [];
  let pending = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.ok(url.startsWith(base));
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/v2')) {
      return new Response('QR', {
        headers: {
          'Content-Type': 'image/png',
          'Transaction-Id': session.transactionId,
          'Authorization-Request-Uri': `haip-vp://?client_id=demo-client&request_uri=${encodeURIComponent(`${base}wallet/request`)}`,
        },
      });
    }
    if (url.endsWith('/events')) return json({ transaction_id: session.transactionId, events: [] });
    if (url.endsWith(session.transactionId)) {
      return pending ? json({ error: 'PresentationNotSubmitted' }, 400)
        : json({ vp_token: Object.fromEntries(groups.map((g) => [g.id, ['test-presentation']])) });
    }
    if (url.endsWith('/sdJwtVc')) return json({ vct: groups[0].type, given_name: 'Demo' });
    return json([{ docType: groups[1].type, attributes: {} }]);
  });
  const transaction = await createWalletRequest(groups, signal(), base.slice(0, -1));
  assert.equal(transaction.walletEndpoint, base);
  assert.equal(await readWalletResponse(transaction, groups, signal()), null);
  pending = false;
  const claims = await readWalletResponse(transaction, groups, signal());
  assert.equal(claims.get(groups[0].id).given_name, 'Demo');
  assert.deepEqual(calls, [
    `${base}ui/presentations/v2`,
    `${base}ui/presentations/${session.transactionId}`,
    `${base}ui/presentations/${session.transactionId}/events`,
    `${base}ui/presentations/${session.transactionId}`,
    `${base}utilities/validations/sdJwtVc`,
    `${base}utilities/validations/msoMdoc/deviceResponse`,
  ]);
});

test('rejects invalid verifier endpoints before fetching and foreign request URI origins', async (t) => {
  const { groups } = collectWalletMappings({ items: [field('given', 'given-name')] });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('QR', {
    headers: {
      'Content-Type': 'image/png',
      'Transaction-Id': session.transactionId,
      'Authorization-Request-Uri': `haip-vp://?client_id=demo-client&request_uri=${encodeURIComponent(`${verifier}/wallet/request`)}`,
    },
  }));
  for (const endpoint of [
    'http://example.test', 'not a URL', 'https://user:secret@example.test',
    'https://example.test?unexpected=true', 'https://example.test#fragment', {},
  ]) {
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(createWalletRequest(groups, signal(), endpoint), /Wallet Endpoint/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(
    createWalletRequest(groups, signal(), 'https://other-verifier.example.test/'),
    /valid transaction/,
  );
  await createWalletRequest(groups, signal(), `${verifier}/`);
});
