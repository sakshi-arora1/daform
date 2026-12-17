import getAutocomplete from '../../autofill.js';

const CLAIM_PATHS = {
  name: [['given_name'], ['family_name']],
  email: [['email']],
  tel: [['phone_number']],
};
const INPUT_TYPES = new Set(['text-input', 'email', 'tel', 'telephone-input']);

function visitFields(model, callback) {
  if (model.readOnly || model.enabled === false || model.visible === false) return;
  callback(model);
  model.items?.forEach((item) => visitFields(item, callback));
}

function editable(target) {
  return INPUT_TYPES.has(target.fieldType) && !target.readOnly
    && target.enabled !== false && target.visible !== false;
}

function empty(value) {
  return value == null || value === '';
}

export function collectWalletMappings(form) {
  const groups = new Map();
  visitFields(form, (target) => {
    if (!editable(target) || !empty(target.value)) return;
    const autocomplete = getAutocomplete(target);
    const purpose = autocomplete.toLowerCase().split(/\s+/).filter((part) => part !== 'webauthn').at(-1);
    if (!Object.hasOwn(CLAIM_PATHS, purpose)) return;
    const claimPaths = CLAIM_PATHS[purpose];
    // Both name parts must come from the same credential, never separate PID selections.
    const key = JSON.stringify(claimPaths);
    if (!groups.has(key)) {
      groups.set(key, {
        id: `pid_${groups.size}`,
        format: 'dc+sd-jwt',
        type: 'urn:eudi:pid:1',
        mappings: [],
      });
    }
    claimPaths.forEach((claimPath) => groups.get(key).mappings.push({
      target, claimPath, claimPaths, autocomplete, name: target.name,
    }));
  });
  return { groups: [...groups.values()] };
}

export function prefillWalletMappings(form, plan, claimsByGroup) {
  const currentTargets = new Set();
  visitFields(form, (target) => currentTargets.add(target));
  const assignments = [];
  let unchanged = 0;
  let missing = 0;
  plan.groups.forEach((group) => {
    const claims = claimsByGroup.get(group.id);
    const seen = new Set();
    group.mappings.forEach(({
      target, claimPaths, autocomplete, name,
    }) => {
      if (seen.has(target)) return;
      seen.add(target);
      if (!currentTargets.has(target) || !editable(target) || !empty(target.value)
        || getAutocomplete(target) !== autocomplete || target.name !== name) {
        unchanged += 1;
        return;
      }
      const parts = claimPaths.map(([claim]) => claims?.[claim]);
      if (parts.some((part) => typeof part !== 'string' || !part.trim())) {
        missing += 1;
        return;
      }
      const value = parts.map((part) => part.trim()).join(' ');
      assignments.push({ target, value });
    });
  });
  assignments.forEach(({ target, value }) => { target.value = value; });
  return { filled: assignments.length, unchanged, missing };
}
