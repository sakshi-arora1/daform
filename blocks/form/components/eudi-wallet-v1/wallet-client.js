const VERIFIER = 'https://dev.verifier-backend.eudiw.dev';

function verifierEndpoint(value = VERIFIER) {
  let url;
  try {
    if (typeof value !== 'string') throw new Error();
    url = new URL(value.trim() || VERIFIER);
  } catch {
    throw new Error('Wallet Endpoint must be an HTTPS base URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Wallet Endpoint must use HTTPS without credentials, a query or a fragment.');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

async function request(path, options, signal, endpoint) {
  return fetch(new URL(path.replace(/^\//, ''), verifierEndpoint(endpoint)).href, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
}

export function buildWalletRequest(groups) {
  if (!groups.length) throw new Error('No supported wallet attributes are enabled on this form.');
  const nonce = Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
  return {
    nonce,
    dcql_query: {
      credentials: groups.map((group) => ({
        id: group.id,
        format: group.format,
        meta: group.format === 'mso_mdoc' ? { doctype_value: group.type }
          : { vct_values: [group.type] },
        claims: [...new Map(group.mappings
          .map(({ claimPath }) => [JSON.stringify(claimPath), { path: claimPath }])).values()],
      })),
      credential_sets: groups.map(({ id }) => ({ options: [[id]], required: false })),
    },
    jar_mode: 'by_reference',
    request_uri_method: 'get',
    response_mode: 'direct_post.jwt',
    profile: 'openid4vp',
    intended_use_id: 'TEST-01',
  };
}

export async function createWalletRequest(groups, signal, walletEndpoint) {
  const endpoint = verifierEndpoint(walletEndpoint);
  const body = buildWalletRequest(groups);
  const response = await request('/ui/presentations/v2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'image/png' },
    body: JSON.stringify(body),
  }, signal, endpoint.href);
  if (!response.ok) {
    throw new Error(`The test verifier could not create the request (HTTP ${response.status}).`);
  }
  const transactionId = response.headers.get('Transaction-Id');
  const authorizationUri = response.headers.get('Authorization-Request-Uri');
  let uri;
  let requestUri;
  try {
    uri = new URL(authorizationUri);
    requestUri = new URL(uri.searchParams.get('request_uri'));
  } catch {
    throw new Error('The verifier returned an invalid wallet link.');
  }
  if (!transactionId || !['haip-vp:', 'openid4vp:', 'eudi-openid4vp:'].includes(uri.protocol)
    || !uri.searchParams.get('client_id') || requestUri.origin !== endpoint.origin
    || response.headers.get('Content-Type')?.split(';')[0] !== 'image/png') {
    throw new Error('The verifier did not return a valid transaction, wallet link and QR image.');
  }
  return {
    transactionId,
    walletEndpoint: endpoint.href,
    authorizationUri,
    nonce: body.nonce,
    clientId: uri.searchParams.get('client_id'),
    qr: await response.blob(),
  };
}

async function validatePresentation(presentation, group, session, signal) {
  if (typeof presentation !== 'string' || !presentation) {
    throw new Error('The wallet returned an unsupported presentation.');
  }
  const mdoc = group.format === 'mso_mdoc';
  const body = new URLSearchParams(mdoc ? { device_response: presentation } : {
    sd_jwt_vc: presentation, nonce: session.nonce, audience: session.clientId,
  });
  const response = await request(`/utilities/validations/${mdoc ? 'msoMdoc/deviceResponse' : 'sdJwtVc'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  }, signal, session.walletEndpoint);
  if (!response.ok) {
    throw new Error(`Credential validation failed (HTTP ${response.status}). No fields were changed.`);
  }
  const claims = await response.json();
  if (mdoc) {
    if (!Array.isArray(claims) || claims.length !== 1 || claims[0].docType !== group.type
      || !claims[0].attributes || typeof claims[0].attributes !== 'object') {
      throw new Error('The validated document does not match the requested credential type.');
    }
    return claims[0].attributes;
  }
  if (claims?.vct !== group.type) {
    throw new Error('The validated credential does not match the requested credential type.');
  }
  return claims;
}

async function checkWalletFailure(session, signal) {
  const response = await request(`/ui/presentations/${encodeURIComponent(session.transactionId)}/events`, {
    headers: { Accept: 'application/json' },
  }, signal, session.walletEndpoint);
  if (response.status === 404) throw new Error('The wallet request expired. Please start again.');
  if (!response.ok) {
    throw new Error(`The wallet request status could not be read (HTTP ${response.status}).`);
  }
  const result = await response.json();
  if (result?.transaction_id !== session.transactionId || !Array.isArray(result.events)) {
    throw new Error('The verifier returned an unexpected wallet request status.');
  }
  const failure = result.events.findLast((event) => (
    event?.event === 'Wallet failed to post response'
    || event?.event === 'FailedToRetrieve request'
    || event?.event === 'Presentation expired'
  ));
  if (!failure) return;
  if (failure.event === 'Presentation expired') {
    throw new Error('The wallet request expired. Please start again.');
  }
  if (failure.event === 'FailedToRetrieve request') {
    throw new Error('The wallet could not open the request. Please try again.');
  }
  if (typeof failure.cause === 'string'
    && /ContainsInvalidKeyBindingJwt/.test(failure.cause)
    && /'iat' is not with(?:in|ing) the acceptable time window/.test(failure.cause)) {
    throw new Error('The verifier rejected the wallet timestamp. Synchronize the wallet device clock, then try again. No fields were changed.');
  }
  throw new Error('The verifier rejected the wallet presentation. No fields were changed.');
}

export async function readWalletResponse(session, groups, signal) {
  const response = await request(`/ui/presentations/${encodeURIComponent(session.transactionId)}`, {
    headers: { Accept: 'application/json' },
  }, signal, session.walletEndpoint);
  if (response.status === 404) throw new Error('The wallet request expired. Please start again.');
  if (!response.ok && response.status !== 400) {
    throw new Error(`The wallet result could not be read (HTTP ${response.status}).`);
  }
  const result = await response.json();
  if (response.status === 400 && result.error === 'PresentationNotSubmitted') {
    await checkWalletFailure(session, signal);
    return null;
  }
  if (!response.ok) throw new Error('The verifier rejected the wallet result.');
  if (result.error) {
    throw new Error(result.error === 'access_denied'
      ? 'Wallet sharing was declined. No fields were changed.'
      : 'The wallet rejected the request. No fields were changed.');
  }
  const token = result.vp_token;
  if (!token || typeof token !== 'object' || Array.isArray(token)
    || Object.keys(token).some((id) => !groups.some((group) => group.id === id))) {
    throw new Error('The verifier returned an unexpected wallet response.');
  }
  // The transaction endpoint checks the presentation binding; utilities return validated claims.
  const claims = await Promise.all(groups.map(async (group) => {
    if (!Object.hasOwn(token, group.id)) return [group.id, undefined];
    const presentations = token[group.id];
    if (!Array.isArray(presentations) || presentations.length !== 1) {
      throw new Error('The wallet must share at most one credential per requested attribute.');
    }
    return [group.id, await validatePresentation(presentations[0], group, session, signal)];
  }));
  return new Map(claims);
}

export function waitForWallet(signal) {
  return new Promise((resolve, reject) => {
    let timer;
    const abort = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    signal.throwIfAborted();
    timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 2000);
    signal.addEventListener('abort', abort, { once: true });
  });
}
