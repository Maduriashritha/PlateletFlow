import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateShelfLifeHours,
  validateUnitInput,
  isShelfLifeSufficientForTransit,
} from '../src/utils/validation.js';
import { handleOfflineFallback } from '../src/utils/offlineEngineFallback.js';

test('Priority 1: Expiry & lockup consistency on Proof Case (4 min vs 10h)', async () => {
  const ev = await handleOfflineFallback('/api/evaluate', {
    method: 'POST',
    body: JSON.stringify({
      origin_id: 'NIMS',
      destination_id: 'CARE',
      origin_units: 3,
      destination_units: 2,
      origin_lambda_12h: 1.5,
      destination_lambda_12h: 0.35,
      unit_hours_to_expiry: 10.0,
      transit_hours: 4 / 60,
      risk_ceiling: 0.35,
    }),
  });

  assert.equal(ev.constraints.shelf_life_sufficient, true);
  assert.equal(ev.constraints.expiry_in_transit_ok, true);
  assert.equal(ev.in_transit_lockup.expiry_in_transit_ok, true);
  assert.equal(ev.constraints.origin_stays_above_hard_floor, true);
  assert.equal(ev.origin.exceeds_risk_ceiling, true);
  assert.equal(ev.plateletflow_verdict, 'KEEP');
  assert.equal(ev.network_verdict, 'REROUTE');
});

test('Priority 1: Expiry boundary conditions (0h, transit==expiry, transit>expiry)', async () => {
  assert.equal(isShelfLifeSufficientForTransit(10, 0.067), true);
  assert.equal(isShelfLifeSufficientForTransit(10, 10), false);
  assert.equal(isShelfLifeSufficientForTransit(2, 2.5), false);
  assert.equal(isShelfLifeSufficientForTransit(0, 0), false);
  assert.equal(isShelfLifeSufficientForTransit(0, 0.2), false);

  const expiredEv = await handleOfflineFallback('/api/evaluate', {
    method: 'POST',
    body: JSON.stringify({
      origin_id: 'YASHODA',
      destination_id: 'CARE',
      unit_hours_to_expiry: 0,
      transit_hours: 0.14,
    }),
  });
  assert.equal(expiredEv.constraints.shelf_life_sufficient, false);
  assert.equal(expiredEv.in_transit_lockup.expiry_in_transit_ok, false);
  assert.equal(expiredEv.in_transit_lockup.arrival_remaining_shelf_hours, 0);
  assert.equal(expiredEv.plateletflow_verdict, 'KEEP');
});

test('Priority 2: Add Unit shelf-life validation enforces strict 0–120h range', () => {
  for (const okVal of [0, '0', 0.5, 24, 120, '120']) {
    const r = validateShelfLifeHours(okVal);
    assert.equal(r.valid, true, `Expected ${okVal} to be valid`);
  }

  for (const badVal of [-1, -0.5, '-5', 120.1, 121, '121', 200, '200', '', '   ', 'abc', null, undefined, NaN]) {
    const r = validateShelfLifeHours(badVal);
    assert.equal(r.valid, false, `Expected ${String(badVal)} to be rejected`);
    assert.ok(r.error.length > 10, 'Expected clear validation error message');
  }

  const unitBad = validateUnitInput({
    hospital_id: 'NIMS',
    blood_group: 'O-',
    component_type: 'SDP',
    volume_ml: 250,
    hours_to_expiry: 200,
  });
  assert.equal(unitBad.valid, false);
});

test('Priority 3: Shortage-risk assistant query ranks all 5 hospitals with real Poisson numbers', async () => {
  const res = await handleOfflineFallback('/api/assistant/ask', {
    method: 'POST',
    body: JSON.stringify({
      question: 'Which hospitals have the greatest predicted shortage risk?',
      risk_ceiling: 0.35,
      rate_multiplier: 1.0,
    }),
  });
  assert.equal(res.blocked_by_guardrail, false);
  assert.match(res.answer, /Hospital Shortage-Risk Ranking/i);
  assert.match(res.answer, /1\..*\n2\..*\n3\..*\n4\..*\n5\./s);
  assert.match(res.answer, /NIMS/);
  assert.match(res.answer, /YASHODA/);
});

test('Priority 4: Network Scanner corridor counts are mathematically consistent & additive', async () => {
  const scan = await handleOfflineFallback('/api/network-scan?risk_ceiling=0.35&rate_multiplier=1.0');
  const { total_pairs, transfer_count, reroute_count, keep_count } = scan.summary;
  const pureKeep = keep_count - reroute_count;
  assert.equal(total_pairs, 20);
  assert.ok(pureKeep >= 0);
  assert.equal(transfer_count + reroute_count + pureKeep, total_pairs);
});
