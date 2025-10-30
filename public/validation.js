export function validateAddress(fields) {
  const errors = {};

  if (!fields.fullName || fields.fullName.trim().length < 2) {
    errors.fullName = 'Enter your full name';
  }
  if (!fields.phone || !/^[0-9+()\-.\s]{7,}$/.test(fields.phone)) {
    errors.phone = 'Enter a valid phone number';
  }
  if (!fields.address1 || fields.address1.trim().length < 3) {
    errors.address1 = 'Enter address line 1';
  }
  if (!fields.city || fields.city.trim().length < 2) {
    errors.city = 'Enter your city';
  }
  if (!fields.postcode || !/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(fields.postcode.trim())) {
    errors.postcode = 'Enter a valid postcode (e.g., N17 9ZS)';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
