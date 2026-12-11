import { uploadDaImage } from './da-image-upload.js';

export default function createImageReference(doc, {
  id, value, disabled, commit, isCurrent, onError, upload = uploadDaImage,
}) {
  const control = doc.createElement('div');
  const input = doc.createElement('input');
  input.id = id;
  input.type = 'text';
  input.className = 'nx-input';
  input.value = value || '';
  input.placeholder = 'Image URL, or upload an image';
  input.disabled = disabled;
  input.addEventListener('change', () => commit(input.value.trim()));
  const file = doc.createElement('input');
  file.type = 'file';
  file.accept = 'image/png,image/jpeg,image/gif,image/svg+xml';
  file.hidden = true;
  file.disabled = disabled;
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'nx-action-btn';
  button.textContent = 'Upload image';
  button.disabled = disabled;
  button.addEventListener('click', () => file.click());
  const error = doc.createElement('p');
  error.className = 'field-error fe-error';
  error.setAttribute('role', 'alert');
  const assertCurrent = () => {
    if (!control.isConnected || !isCurrent()) {
      throw new Error('The document or selected field changed. Choose the intended image again.');
    }
  };
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    file.value = '';
    if (!selected) return;
    try {
      assertCurrent();
      input.disabled = true;
      file.disabled = true;
      button.disabled = true;
      button.textContent = 'Uploading...';
      error.textContent = '';
      const { src } = await upload(selected);
      assertCurrent();
      await commit(src);
    } catch (failure) {
      error.textContent = failure.message;
      onError(failure);
    } finally {
      input.disabled = disabled;
      file.disabled = disabled;
      button.disabled = disabled;
      button.textContent = 'Upload image';
    }
  });
  control.append(input, button, file, error);
  return control;
}
