/**
 * Full 8-Blood-Group ABO/Rh Compatibility Matrix & Platelet Shelf Helpers.
 */

export const ALL_BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];
export const BLOOD_GROUPS = ALL_BLOOD_GROUPS;

export const COMPONENT_TYPES = [
  { value: 'RDP', label: 'RDP — Random Donor Platelet', defaultVolumeMl: 50 },
  { value: 'SDP', label: 'SDP — Single Donor Apheresis', defaultVolumeMl: 250 },
];

export const UNIT_STATUSES = ['AVAILABLE', 'RESERVED', 'IN_TRANSIT'];

const ABO_COMPAT = {
  O: new Set(['O', 'A', 'B', 'AB']),
  A: new Set(['A', 'AB']),
  B: new Set(['B', 'AB']),
  AB: new Set(['AB']),
};

export function parseBloodGroup(bg) {
  if (!bg || bg === 'All' || bg === 'ANY') return { abo: null, rh: null };
  const raw = String(bg).trim().toUpperCase();
  const rh = raw.endsWith('+') ? '+' : raw.endsWith('-') ? '-' : null;
  const abo = rh ? raw.slice(0, -1) : raw;
  return { abo, rh };
}

/**
 * Exact ABO + Rh donor->recipient compatibility check.
 * - O is universal ABO donor; Rh-negative (-) can donate to both (-) and (+).
 * - Rh-positive (+) can only donate to Rh-positive (+).
 */
export function isBloodGroupCompatible(donorBg, recipientBg) {
  if (!recipientBg || recipientBg === 'All' || recipientBg === 'ANY') return true;
  const d = parseBloodGroup(donorBg);
  const r = parseBloodGroup(recipientBg);
  if (!d.abo || !ABO_COMPAT[d.abo]) return false;
  if (!r.abo) return true;
  if (!ABO_COMPAT[d.abo].has(r.abo)) return false;
  if (d.rh && r.rh && d.rh === '+' && r.rh === '-') return false;
  return true;
}

/**
 * Return AVAILABLE units at a given hospital that are ABO/Rh-compatible with
 * `requestedBloodGroup`, sorted by soonest-expiring first.
 */
export function getCompatibleAvailableUnits(units, hospitalId, requestedBloodGroup = 'All') {
  return (units || [])
    .filter(
      (u) =>
        u.hospital_id === hospitalId &&
        u.status === 'AVAILABLE' &&
        isBloodGroupCompatible(u.blood_group, requestedBloodGroup)
    )
    .sort((a, b) => Number(a.hours_to_expiry) - Number(b.hours_to_expiry));
}

export function computeExpiryTimestamp(hoursToExpiry) {
  const hrs = Math.max(0, Number(hoursToExpiry) || 0);
  return new Date(Date.now() + hrs * 3600 * 1000).toISOString();
}

export function formatExpiryTimestamp(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
