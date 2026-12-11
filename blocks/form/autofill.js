const ADDITIONAL_PURPOSES = new Set([
  'birth-place', 'birth-country', 'nationality',
  'passport-number', 'passport-issuing-country', 'passport-issue-date',
  'passport-expiry-date', 'passport-issuing-authority', 'residence-since',
  'employee-id', 'work-location', 'employment-start-date', 'employment-type',
  'qualification', 'graduation-year', 'qualification-country',
  'driving-licence-number', 'driving-licence-issuing-country',
  'driving-licence-issuing-authority', 'driving-licence-categories',
  'driving-licence-issue-date', 'driving-licence-expiry-date',
]);

export function getAutofillPurpose(field) {
  const { autofillEnabled, autofillFieldKeyword } = field.properties || {};
  if (typeof autofillEnabled === 'boolean') {
    if (!autofillEnabled) return 'off';
    return typeof autofillFieldKeyword === 'string' && autofillFieldKeyword.trim()
      ? autofillFieldKeyword.trim() : 'on';
  }
  return field.autoComplete ?? 'off';
}

export default function getAutocomplete(field) {
  const purpose = getAutofillPurpose(field);
  return ADDITIONAL_PURPOSES.has(purpose.toLowerCase()) ? 'on' : purpose;
}
