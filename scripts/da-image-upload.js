const fail = (code, message) => Object.assign(new Error(message), { code });

export const IMAGE_FILE_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};
export const MAX_IMAGE_BYTES = 20_000_000;

export function validateImageUrl(src) {
  if (typeof src !== 'string' || !/^(https?:\/\/|\.\/media_)/.test(src)) {
    throw fail('INVALID_IMAGE', 'The image must have an HTTP(S) or media-bus URL.');
  }
  let url;
  try { url = new URL(src, 'https://example.invalid/'); } catch {
    throw fail('INVALID_IMAGE', 'The upload did not return a valid image URL.');
  }
  if (url.username || url.password) throw fail('INVALID_IMAGE', 'Image URLs cannot contain credentials.');
}

async function connectSdk() {
  let timer;
  try {
    return await Promise.race([
      // eslint-disable-next-line import/no-unresolved
      import('https://da.live/nx/utils/sdk.js').then((module) => module.default),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(fail('NO_DOCUMENT', 'Open this editor in DA to upload an image.')), 15000);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

export async function uploadDaImage(file, { sdk, admin = 'https://admin.da.live', context } = {}) {
  if (!(file instanceof File) || !file.size) throw fail('INVALID_FILE', 'Choose a non-empty image file.');
  const extension = file.name.split('.').pop();
  const type = IMAGE_FILE_TYPES[extension.toLowerCase()];
  if (typeof type !== 'string' || (file.type && file.type !== type) || /[/\\]/.test(file.name)
    || [...file.name].some((character) => character.charCodeAt(0) < 32)) {
    throw fail('INVALID_FILE', 'Choose a PNG, JPEG, GIF or SVG image.');
  }
  if (file.size > MAX_IMAGE_BYTES) throw fail('IMAGE_TOO_LARGE', 'Max image size allowed is 20 MB.');
  const connection = sdk || await connectSdk();
  const {
    org, site, repo, path,
  } = context || { ...connection.project, ...connection.context };
  const siteName = site || repo;
  if (!org || !siteName || !path) throw fail('NO_DOCUMENT', 'The SDK did not supply org, site and document path.');
  const pathname = `/${path.replace(/^\/+/, '')}`;
  if (!pathname.endsWith('.html') && /\.[^/]+$/.test(pathname)) throw fail('NO_DOCUMENT', 'Only HTML documents can be edited.');
  const folder = pathname.slice(0, pathname.lastIndexOf('/'));
  const name = pathname.slice(pathname.lastIndexOf('/') + 1).replace(/\.html$/, '');
  // Never overwrite an asset that another component may still use.
  const filename = `${file.name.slice(0, -extension.length - 1)}-${crypto.randomUUID()}.${extension}`;
  const url = `${admin}/source/${org}/${siteName}${folder}/.${name}/${encodeURIComponent(filename)}`;
  const body = new FormData();
  body.append('data', new Blob([file], { type }), filename);
  const response = await connection.actions.daFetch(url, { method: 'POST', body });
  if (!response.ok) throw fail('UPLOAD_FAILED', `Unable to upload image: ${response.status}`);
  const result = await response.json();
  const src = result?.source?.contentUrl;
  validateImageUrl(src);
  return { src };
}
