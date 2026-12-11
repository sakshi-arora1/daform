import getAutocomplete, { getAutofillPurpose } from '../../autofill.js';

const AUTOCOMPLETE_MAPPINGS = {
  'given-name': 'pid.given_name',
  'family-name': 'pid.family_name',
  bday: 'pid.birth_date',
  email: 'pid.email_address',
  tel: 'pid.mobile_phone_number',
  'street-address': 'pid.address.street_address',
  'address-level1': 'pid.resident_state',
  'address-level2': 'pid.resident_city',
  'postal-code': 'pid.resident_postal_code',
  country: 'pid.resident_country',
  organization: 'employee.employer_name',
  'organization-title': 'employee.business_title',
  'birth-place': 'pid.birth_place',
  'birth-country': 'pid.place_of_birth.country',
  nationality: 'pid.nationality',
  'passport-number': 'passport.document_number',
  'passport-issuing-country': 'passport.issuing_country',
  'passport-issue-date': 'passport.issue_date',
  'passport-expiry-date': 'passport.expiry_date',
  'passport-issuing-authority': 'passport.issuing_authority',
  'residence-since': 'residence.address_start_date',
  'employee-id': 'employee.employee_id',
  'work-location': 'employee.work_location',
  'employment-start-date': 'employee.employment_start_date',
  'employment-type': 'employee.employment_type',
  qualification: 'learning.achievement_title',
  'graduation-year': 'learning.graduation_year',
  'qualification-country': 'learning.qualification_country',
  'driving-licence-number': 'mdl.document_number',
  'driving-licence-issuing-country': 'mdl.issuing_country',
  'driving-licence-issuing-authority': 'mdl.issuing_authority',
  'driving-licence-categories': 'mdl.driving_privileges',
  'driving-licence-issue-date': 'mdl.issue_date',
  'driving-licence-expiry-date': 'mdl.expiry_date',
};

const FIELD_NAME_MAPPINGS = { institution: 'learning.awarding_institution' };

const PROFILES = {
  pid: { format: 'dc+sd-jwt', type: 'urn:eudi:pid:1' },
  employee: {
    format: 'mso_mdoc',
    type: 'eu.europa.ec.eudi.employee.1',
    namespace: 'eu.europa.ec.eudi.employee.1',
  },
  learning: { format: 'dc+sd-jwt', type: 'urn:eu.europa.ec.eudi:learning:credential:1' },
  mdl: {
    format: 'mso_mdoc',
    type: 'org.iso.18013.5.1.mDL',
    namespace: 'org.iso.18013.5.1',
  },
};

const PID_PATHS = {
  family_name: ['family_name'],
  given_name: ['given_name'],
  birth_date: ['birthdate'],
  birth_place: ['place_of_birth'],
  'place_of_birth.country': ['place_of_birth'],
  nationality: ['nationalities'],
  resident_address: ['address', 'formatted'],
  'address.street_address': ['address', 'street_address'],
  resident_country: ['address', 'country'],
  resident_state: ['address', 'region'],
  resident_city: ['address', 'locality'],
  resident_postal_code: ['address', 'postal_code'],
  resident_house_number: ['address', 'house_number'],
  personal_administrative_number: ['personal_administrative_number'],
  portrait: ['picture'],
  family_name_birth: ['birth_family_name'],
  given_name_birth: ['birth_given_name'],
  sex: ['sex'],
  email_address: ['email'],
  mobile_phone_number: ['phone_number'],
  'metadata.issuing_authority': ['issuing_authority'],
  'metadata.issuing_country': ['issuing_country'],
  'metadata.expiry_date': ['date_of_expiry'],
  'metadata.issuance_date': ['date_of_issuance'],
  'metadata.document_number': ['document_number'],
  'metadata.issuing_jurisdiction': ['issuing_jurisdiction'],
};

const CLAIMS = {
  pid: PID_PATHS,
  employee: Object.fromEntries([
    'employer_name', 'employee_id', 'employment_start_date', 'employment_type',
  ].map((name) => [name, [name]])),
  learning: { achievement_title: ['achievement_title'] },
  mdl: Object.fromEntries([
    'document_number', 'issuing_country', 'issuing_authority',
    'driving_privileges', 'issue_date', 'expiry_date',
  ].map((name) => [name, [name]])),
};

const INPUT_TYPES = new Set([
  'text-input', 'email', 'tel', 'telephone-input', 'multiline', 'multiline-input',
  'number-input', 'date-input', 'drop-down', 'radio-group', 'checkbox-group', 'checkbox',
]);

function visitFields(model, callback) {
  callback(model);
  model.items?.forEach((item) => visitFields(item, callback));
}

function empty(value) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

function editable(target) {
  return INPUT_TYPES.has(target.fieldType) && !target.readOnly
    && target.enabled !== false && target.visible !== false;
}

function parseFieldMappings(configuration) {
  if (configuration == null || configuration === '') return {};
  let mappings;
  try {
    mappings = JSON.parse(configuration);
  } catch {
    throw new Error('Additional wallet field mappings must be a valid JSON object.');
  }
  if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)
    || Object.entries(mappings).some(([name, key]) => !name.trim()
      || typeof key !== 'string' || !/^[a-z_]+\.[a-z_.]+$/.test(key))) {
    throw new Error('Additional wallet field mappings must map field names to wallet attribute names.');
  }
  return mappings;
}

export function collectWalletMappings(form, configuration) {
  const groups = new Map();
  const manual = [];
  const bindings = { ...parseFieldMappings(configuration), ...FIELD_NAME_MAPPINGS };
  const boundNames = new Set();
  visitFields(form, (target) => {
    const autocomplete = getAutocomplete(target);
    if (autocomplete.toLowerCase() === 'off' || !editable(target)) return;
    const purpose = getAutofillPurpose(target);
    const token = purpose.toLowerCase().split(/\s+/).filter((value) => value !== 'webauthn').at(-1);
    const bound = Object.hasOwn(bindings, target.name);
    if (bound && boundNames.has(target.name)) {
      throw new Error('Additional wallet field mappings require unique form field names.');
    }
    if (bound) boundNames.add(target.name);
    let key = Object.hasOwn(AUTOCOMPLETE_MAPPINGS, token)
      ? AUTOCOMPLETE_MAPPINGS[token] : undefined;
    if (bound) key = bindings[target.name];
    const profileId = typeof key === 'string' ? key.split('.')[0] : '';
    const attribute = typeof key === 'string' ? key.slice(profileId.length + 1) : '';
    const profile = Object.hasOwn(PROFILES, profileId) ? PROFILES[profileId] : undefined;
    const path = profile && Object.hasOwn(CLAIMS[profileId], attribute)
      ? CLAIMS[profileId][attribute] : undefined;
    if (!path) {
      manual.push(target.label?.value || target.name || 'Unnamed field');
      return;
    }
    const claimPath = profile.namespace ? [profile.namespace, ...path] : path;
    // One independently optional query per claim, shared by fields using the same path.
    const queryKey = JSON.stringify([profileId, claimPath]);
    if (!groups.has(queryKey)) {
      groups.set(queryKey, { id: `${profileId}_${groups.size}`, ...profile, mappings: [] });
    }
    groups.get(queryKey).mappings.push({
      target, key, claimPath, autocomplete, purpose, name: target.name,
    });
  });
  return { groups: [...groups.values()], manual };
}

function readPath(value, path) {
  return path.reduce((current, key) => (
    current && typeof current === 'object' && Object.hasOwn(current, key)
      ? current[key] : undefined
  ), value);
}

function scalar(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function formatAttribute(key, value, target) {
  if (key === 'pid.place_of_birth.country') return scalar(value?.country);
  if (key === 'pid.birth_place' && value && typeof value === 'object' && !Array.isArray(value)) {
    return [...new Set([value.locality, value.region, value.country]
      .map(scalar).filter(Boolean))].join(', ') || undefined;
  }
  if (key === 'pid.nationality' && Array.isArray(value)) {
    if (!value.every((item) => typeof item === 'string' && item.trim())) return undefined;
    const nationalities = [...new Set(value.map((item) => item.trim()))];
    return target.fieldType === 'checkbox-group' ? nationalities : nationalities.join(', ');
  }
  if (key === 'mdl.driving_privileges' && Array.isArray(value)) {
    const categories = value.map((item) => scalar(item?.vehicle_category_code));
    if (!categories.length || !categories.every(Boolean)) return undefined;
    const unique = [...new Set(categories)];
    return target.fieldType === 'checkbox-group' ? unique : unique.join(', ');
  }
  return value;
}

function convertValue(target, value) {
  if (empty(value)) return undefined;
  if (target.fieldType === 'checkbox') return typeof value === 'boolean' ? value : undefined;
  if (Array.isArray(target.enum) && target.enum.length) {
    const values = target.fieldType === 'checkbox-group' ? value : [value];
    if (!Array.isArray(values)) return undefined;
    const matched = values.map((item) => {
      const text = scalar(item)?.toLowerCase();
      const matches = target.enum.filter((option, index) => option === item
        || (text != null && (scalar(option)?.toLowerCase() === text
          || scalar(target.enumNames?.[index])?.toLowerCase() === text)));
      return matches.length === 1 ? matches[0] : undefined;
    });
    if (matched.some((item) => item === undefined)) return undefined;
    return target.fieldType === 'checkbox-group' ? matched : matched[0];
  }
  if (target.fieldType === 'date-input') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
      ? value : undefined;
  }
  if (target.type === 'number' || target.fieldType === 'number-input') {
    const text = scalar(value);
    return text != null && /^-?(?:\d+\.?\d*|\.\d+)$/.test(text)
      && Number.isFinite(Number(text)) ? Number(text) : undefined;
  }
  return scalar(value);
}

export function prefillWalletMappings(form, plan, claimsByGroup) {
  const assignments = [];
  let unchanged = 0;
  let missing = plan.manual.length;
  const currentTargets = new Map();
  visitFields(form, (target) => currentTargets.set(target.id, target));
  plan.groups.forEach((group) => {
    const claims = claimsByGroup.get(group.id);
    group.mappings.forEach(({
      target, key, claimPath, autocomplete, purpose, name,
    }) => {
      if (currentTargets.get(target.id) !== target || !editable(target)
        || getAutocomplete(target) !== autocomplete || getAutofillPurpose(target) !== purpose
        || target.name !== name) {
        unchanged += 1;
      } else if (!empty(target.value)) {
        unchanged += 1;
      } else {
        const attribute = formatAttribute(key, readPath(claims, claimPath), target);
        const value = convertValue(target, attribute);
        if (value === undefined) missing += 1;
        else assignments.push({ target, value });
      }
    });
  });
  assignments.forEach(({ target, value }) => { target.value = value; });
  return { filled: assignments.length, unchanged, missing };
}
