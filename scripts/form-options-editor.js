// Shared by the form's Block Inspector and standalone sidebar property sheet.
export function hasOptionFields(fields) {
  return ['enum', 'enumNames'].every((name) => fields.some((field) => field.name === name && field.multi));
}

export const OPTIONS_EDITOR_CSS = `
.form-options-editor { min-width: 0; margin: 0; padding: 0; border: 0; }
.form-options-editor legend { margin-bottom: 8px; font-size: 12px; }
.form-options-editor .option-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; margin-bottom: 12px; padding: 8px; border: 1px solid var(--s2-gray-300, #dadada); border-radius: 8px; }
.form-options-editor .option-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.form-options-editor label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; }
.form-options-editor input { min-width: 0; }
.form-options-editor .option-actions { display: flex; align-items: center; gap: 2px; }
.form-options-editor button { min-height: 28px; font: inherit; font-size: 12px; cursor: pointer; }
.form-options-editor .option-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; min-width: 28px; height: 32px; padding: 4px; border: 0; border-radius: 4px; background: transparent; color: inherit; }
.form-options-editor .option-icon svg { width: 20px; height: 20px; pointer-events: none; }
.form-options-editor .option-icon:hover:not(:disabled) { background: var(--s2-gray-100, #e9e9e9); }
.form-options-editor .option-remove:hover:not(:disabled) { color: var(--s2-red-900, #b40000); }
.form-options-editor .option-move { cursor: grab; }
.form-options-editor .option-icon:disabled { opacity: 0.4; }
.form-options-editor button:disabled { cursor: default; }
.form-options-editor .option-row.is-dragging { opacity: 0.5; }
.form-options-editor .option-row.is-drop-before { box-shadow: 0 -2px var(--s2-blue-800, #3b63fb); }
.form-options-editor .option-row.is-drop-after { box-shadow: 0 2px var(--s2-blue-800, #3b63fb); }
.form-options-editor :focus-visible { outline: 2px solid var(--s2-blue-800, #3b63fb); outline-offset: 2px; }
.form-options-editor .option-message { margin: 8px 0; font-size: 12px; }
`;

const ICONS = {
  move: '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><g fill="currentColor"><circle cx="7" cy="5" r="1.5"/><circle cx="13" cy="5" r="1.5"/><circle cx="7" cy="10" r="1.5"/><circle cx="13" cy="10" r="1.5"/><circle cx="7" cy="15" r="1.5"/><circle cx="13" cy="15" r="1.5"/></g></svg>',
  remove: '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 6h12M8 6V4.5h4V6M6 6l.7 9.5h6.6L14 6M8.5 8.5v4.5M11.5 8.5v4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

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
  let dragFrom = null;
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
    const clearDrag = () => list.querySelectorAll('.option-row').forEach((row) => {
      row.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
    });
    const move = (from, to) => {
      if (!canEdit() || from === to || to < 0 || to >= rows.length) return;
      rows.splice(to, 0, ...rows.splice(from, 1));
      render();
      save(`${to}-move`);
    };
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
      const button = (text, key) => {
        const control = el('button', undefined, `option-icon option-${key}`);
        control.type = 'button';
        control.disabled = disabled;
        control.innerHTML = ICONS[key];
        control.dataset.optionFocus = `${index}-${key}`;
        control.setAttribute('aria-label', `${text} option ${index + 1}`);
        control.title = `${text} option ${index + 1}`;
        actions.append(control);
        return control;
      };
      const handle = button('Move', 'move');
      handle.title = 'Drag to reorder, or use the Up and Down arrow keys';
      handle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
      handle.disabled = disabled || rows.length < 2;
      handle.draggable = !handle.disabled;
      handle.addEventListener('keydown', (event) => {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
      });
      handle.addEventListener('dragstart', (event) => {
        event.stopPropagation();
        if (!canEdit() || handle.disabled) {
          event.preventDefault();
          return;
        }
        dragFrom = index;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-form-option', String(index));
        wrapper.classList.add('is-dragging');
      });
      handle.addEventListener('dragend', () => {
        dragFrom = null;
        clearDrag();
      });
      const dropAfter = (event) => {
        const rect = wrapper.getBoundingClientRect();
        return event.clientY > rect.top + rect.height / 2;
      };
      wrapper.addEventListener('dragover', (event) => {
        if (dragFrom === null || !canEdit()) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        list.querySelectorAll('.is-drop-before, .is-drop-after').forEach((entry) => {
          entry.classList.remove('is-drop-before', 'is-drop-after');
        });
        wrapper.classList.add(dropAfter(event) ? 'is-drop-after' : 'is-drop-before');
      });
      wrapper.addEventListener('dragleave', (event) => {
        if (!wrapper.contains(event.relatedTarget)) wrapper.classList.remove('is-drop-before', 'is-drop-after');
      });
      wrapper.addEventListener('drop', (event) => {
        if (dragFrom === null) return;
        event.preventDefault();
        event.stopPropagation();
        const from = dragFrom;
        dragFrom = null;
        clearDrag();
        const insertion = index + (dropAfter(event) ? 1 : 0);
        move(from, insertion > from ? insertion - 1 : insertion);
      });
      button('Remove', 'remove').addEventListener('click', () => {
        if (!canEdit()) return;
        rows.splice(index, 1);
        render();
        save(rows.length ? `${Math.min(index, rows.length - 1)}-value` : 'add');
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
