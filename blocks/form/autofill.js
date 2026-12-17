export function getAutofillPurpose(field) {
  const { autofillEnabled, autofillFieldKeyword } = field.properties || {};
  return autofillEnabled === true && typeof autofillFieldKeyword === 'string'
    && autofillFieldKeyword.trim() ? autofillFieldKeyword.trim() : 'off';
}

export default function getAutocomplete(field) {
  const { autofillEnabled, autofillFieldKeyword } = field.properties || {};
  if (typeof autofillEnabled !== 'boolean') return field.autoComplete ?? 'off';
  if (!autofillEnabled) return 'off';
  return typeof autofillFieldKeyword === 'string' && autofillFieldKeyword.trim()
    ? autofillFieldKeyword.trim() : 'on';
}
