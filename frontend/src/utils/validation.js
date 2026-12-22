/**
 * Shared validation helpers for PlateletFlow inventory units & shelf-life constraints.
 *
 * Platelets have a clinical shelf life of 0–120 hours (up to 5 days in standard storage).
 * - 0 hours is allowed as a boundary value representing an expired unit requiring immediate review.
 * - Values < 0, > 120, NaN, Infinity, empty, or non-numeric are strictly rejected.
 */

export const MIN_SHELF_LIFE_HOURS = 0;
export const MAX_SHELF_LIFE_HOURS = 120;

export function validateShelfLifeHours(raw) {
  if (raw === null || raw === undefined) {
    return {
      valid: false,
      value: null,
      error: 'Remaining shelf life is required (enter a number between 0 and 120 hours).',
    };
  }
  const str = String(raw).trim();
  if (!str) {
    return {
      valid: false,
      value: null,
      error: 'Remaining shelf life is required (enter a number between 0 and 120 hours).',
    };
  }
  const num = Number(str);
  if (!Number.isFinite(num)) {
    return {
      valid: false,
      value: null,
      error: 'Remaining shelf life must be a valid number between 0 and 120 hours.',
    };
  }
  if (num < MIN_SHELF_LIFE_HOURS) {
    return {
      valid: false,
      value: null,
      error: `Remaining shelf life cannot be negative (entered ${num}h). Valid range is 0–120 hours.`,
    };
  }
  if (num > MAX_SHELF_LIFE_HOURS) {
    return {
      valid: false,
      value: null,
      error: `Remaining shelf life cannot exceed ${MAX_SHELF_LIFE_HOURS} hours (entered ${num}h). Valid platelet shelf life is 0–120 hours.`,
    };
  }
  return { valid: true, value: Number(num.toFixed(2)), error: '' };
}

export function validateUnitInput(record) {
  const shelf = validateShelfLifeHours(record?.hours_to_expiry);
  if (!shelf.valid) {
    return { valid: false, error: shelf.error };
  }
  const vol = Number(record?.volume_ml);
  if (!Number.isFinite(vol) || vol < 10 || vol > 500) {
    return { valid: false, error: 'Volume must be between 10 mL and 500 mL.' };
  }
  if (!record?.hospital_id || !record?.blood_group || !record?.component_type) {
    return { valid: false, error: 'Hospital, blood group, and component type are required.' };
  }
  return { valid: true, hours_to_expiry: shelf.value, volume_ml: vol, error: '' };
}

/**
 * Single authoritative expiry-in-transit check used across all cards and explanations.
 * Both arguments are strictly in HOURS.
 */
export function isShelfLifeSufficientForTransit(hoursToExpiry, transitHours) {
  const exp = Number(hoursToExpiry);
  const tr = Number(transitHours);
  if (!Number.isFinite(exp) || !Number.isFinite(tr)) return false;
  if (exp <= 0 || tr < 0) return false;
  return tr < exp;
}
