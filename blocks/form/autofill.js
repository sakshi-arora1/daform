export function getAutofillPurpose(field) {
  const { autofillEnabled, autofillFieldKeyword } = field.properties || {};
  return autofillEnabled === true && typeof autofillFieldKeyword === 'string'
    && autofillFieldKeyword.trim() ? autofillFieldKeyword.trim() : 'off';
}

export default function getAutocomplete(field) {
  if (typeof field.properties?.autofillEnabled !== 'boolean') return field.autoComplete ?? 'off';
  return getAutofillPurpose(field);
}
