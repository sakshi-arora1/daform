// Shared by the form's Block Inspector and standalone sidebar property sheet.
export function hasOptionFields(fields) {
  return ['enum', 'enumNames'].every((name) => fields.some((field) => field.name === name && field.multi));
}

export const OPTIONS_EDITOR_CSS = `
.form-options-editor { min-width: 0; margin: 0; padding: 0; border: 0; }
.form-options-editor legend { margin-bottom: 8px; font-size: 12px; }
.form-options-editor .option-row { margin-bottom: 12px; padding: 8px; border: 1px solid var(--s2-gray-300, #dadada); border-radius: 8px; }
.form-options-editor .option-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.form-options-editor label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; }
.form-options-editor input { min-width: 0; }
.form-options-editor .option-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
.form-options-editor button { min-height: 28px; font: inherit; font-size: 12px; cursor: pointer; }
.form-options-editor button:disabled { cursor: default; }
.form-options-editor :focus-visible { outline: 2px solid var(--s2-blue-800, #3b63fb); outline-offset: 2px; }
.form-options-editor .option-message { margin: 8px 0; font-size: 12px; }
`;

const labelValue = (label) => (label && typeof label === 'object' ? label.value : label);
const scalar = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);

/**
 * Commits both arrays in one update. Unequal legacy arrays are left intact: normalizing them
 * would change the runtime's fallback from data values to display labels.
 */
export function createOptionsEditor(doc, item, { disabled = false, commit }) {
  const el = (tag, text, className) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const root = el('fieldset', undefined, 'form-options-editor field fe-field');
  root.dataset.key = 'options';
  root.disabled = disabled;
  root.append(el('legend', 'Options'));
  const values = item.enum ?? [];
  const names = item.enumNames;
  const valid = (item.enum === undefined || Array.isArray(item.enum))
    && Array.isArray(values) && values.every(scalar)
    && (names === undefined || (Array.isArray(names) && names.length === values.length
      && names.every((name) => name === null || typeof labelValue(name) === 'string')));
  if (!valid) {
    root.append(el('p', 'Existing options have unsupported values or mismatched arrays. Edit enum and enumNames in the JSON tab; no data has been changed.', 'option-message'));
    return root;
  }

  const rows = values.map((value, index) => ({ value, label: names?.[index] }));
  const list = el('div');
  const message = el('p', 'Leave Display label empty to use the Data value. Changes save automatically.', 'option-message');
  message.setAttribute('role', 'status');
  const add = el('button', 'Add option', 'nx-action-btn');
  add.type = 'button';
  add.disabled = disabled;
  let saving = false;
  let hasLabels = names !== undefined;
  const canEdit = () => {
    if (saving || disabled || !root.isConnected) return false;
    const invalid = root.querySelector('input:invalid');
    if (!invalid) return true;
    invalid.reportValidity();
    return false;
  };

  const save = async (focusKey) => {
    const tree = root.getRootNode();
    saving = true;
    root.disabled = true;
    const patch = { enum: rows.map((row) => row.value) };
    if (hasLabels) patch.enumNames = rows.map((row) => row.label);
    let result;
    try {
      result = await commit(patch);
    } catch (error) {
      result = { ok: false, message: error.message };
    }
    if (result === false || result?.ok === false) {
      const notice = tree.querySelector('.form-options-editor .option-message') ?? message;
      notice.textContent = `Could not save options: ${result?.message || result?.error || 'save cancelled'}. Reselect the field before trying again.`;
      notice.setAttribute('role', 'alert');
      const current = notice.closest('fieldset');
      if (current) current.disabled = true;
      saving = false;
      return;
    }
    saving = false;
    root.disabled = disabled;
    const target = tree.querySelector(`.form-options-editor [data-option-focus="${focusKey}"]`);
    target?.focus();
  };

  const render = () => {
    list.replaceChildren(...rows.map((row, index) => {
      const wrapper = el('div', undefined, 'option-row');
      const fields = el('div', undefined, 'option-fields');
      const actions = el('div', undefined, 'option-actions');
      const input = (title, key, value, change) => {
        const label = el('label', title);
        const control = el('input', undefined, 'nx-input');
        control.type = 'text';
        control.value = value ?? '';
        control.dataset.optionFocus = `${index}-${key}`;
        control.setAttribute('aria-label', `${title} ${index + 1}`);
        control.addEventListener('input', () => control.setCustomValidity(''));
        control.addEventListener('change', () => {
          if (saving || disabled || !change(control)) return;
          save(`${index}-${key}`);
        });
        label.append(control);
        fields.append(label);
        return control;
      };
      input('Data value', 'value', row.value === null ? 'null' : row.value, (control) => {
        let next = control.value;
        if (typeof row.value !== 'string') {
          try {
            next = JSON.parse(next);
          } catch {
            next = undefined;
          }
          if (!scalar(next) || typeof next !== typeof row.value
            || (row.value === null) !== (next === null)) {
            control.setCustomValidity('Keep the existing value type (number, boolean or null).');
            control.reportValidity();
            return false;
          }
        }
        row.value = next;
        return true;
      });
      input('Display label', 'label', labelValue(row.label), (control) => {
        if (!hasLabels) {
          rows.forEach((entry) => { entry.label = null; });
          hasLabels = true;
        }
        const text = control.value || null;
        row.label = row.label && typeof row.label === 'object'
          ? { ...row.label, value: text ?? String(row.value) } : text;
        return true;
      }).placeholder = String(row.value);
      const button = (text, key, unavailable, act) => {
        const control = el('button', text, 'nx-action-btn');
        control.type = 'button';
        control.disabled = disabled || unavailable;
        control.dataset.optionFocus = `${index}-${key}`;
        control.setAttribute('aria-label', `${text} option ${index + 1}`);
        control.addEventListener('click', () => {
          if (!canEdit()) return;
          const focus = act();
          render();
          save(focus);
        });
        actions.append(control);
      };
      button('Move up', 'up', index === 0, () => {
        [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
        return `${index - 1}-value`;
      });
      button('Move down', 'down', index === rows.length - 1, () => {
        [rows[index], rows[index + 1]] = [rows[index + 1], rows[index]];
        return `${index + 1}-value`;
      });
      button('Remove', 'remove', false, () => {
        rows.splice(index, 1);
        return rows.length ? `${Math.min(index, rows.length - 1)}-value` : 'add';
      });
      wrapper.append(fields, actions);
      return wrapper;
    }));
  };
  add.dataset.optionFocus = 'add';
  add.addEventListener('click', () => {
    if (!canEdit()) return;
    rows.push({ value: '', label: hasLabels ? null : undefined });
    render();
    save(`${rows.length - 1}-value`);
  });
  render();
  root.append(list, add, message);
  return root;
}
