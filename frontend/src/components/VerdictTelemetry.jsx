import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  GitBranch,
  Info,
  Lock,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  Siren,
  UserCheck,
  XCircle,
} from 'lucide-react';

function VerdictBadge({ verdict }) {
  if (verdict === 'PRIORITIZE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-[#C8102E] px-4 py-1 text-xs font-extrabold tracking-wider text-white shadow-sm">
        <Siren className="h-3.5 w-3.5" />
        PRIORITIZE
      </span>
    );
  }
  if (verdict === 'REROUTE') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-[#16A34A] px-4 py-1 text-xs font-extrabold tracking-wider text-white shadow-sm">
        <GitBranch className="h-3.5 w-3.5" />
        REROUTE
      </span>
    );
  }
  if (verdict === 'TRANSFER') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300 bg-[#06B6D4] px-4 py-1 text-xs font-extrabold tracking-wider text-[#0F172A] shadow-sm">
        <CheckCircle2 className="h-3.5 w-3.5" />
        TRANSFER
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-[#D97706] px-4 py-1 text-xs font-extrabold tracking-wider text-white shadow-sm">
      <ShieldAlert className="h-3.5 w-3.5" />
      KEEP
    </span>
  );
}

function ConstraintPill({ ok, label }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
        ok
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-rose-200 bg-rose-50 text-rose-800'
      }`}
    >
      {ok ? (
        <CheckCircle2 className="h-3 w-3 text-[#16A34A]" />
      ) : (
        <XCircle className="h-3 w-3 text-[#C8102E]" />
      )}
      {label}
    </span>
  );
}

function formatUnitsPer12h(lambdaVal) {
  const num = Number(lambdaVal);
  if (!Number.isFinite(num)) return '—';
  const text = num >= 1 ? num.toFixed(1) : num.toFixed(2);
  return `~${text} units / 12h`;
}

export default function VerdictTelemetry({
  evaluation,
  primaryOsrmRoute,
  onApproveDispatch,
  onApproveReroute,
  onKeepInPlace,
  onSubmitOverride,
  lastActionNotice,
}) {
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [overrideAction, setOverrideAction] = useState('OVERRIDE_TRANSFER');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState('');

  if (!evaluation) {
    return (
      <div className="flex h-48 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm font-medium text-slate-500">
        Loading Poisson risk evaluation…
      </div>
    );
  }

  const {
    origin,
    destination,
    comparison,
    constraints,
    selected_unit,
    fragility,
    in_transit_lockup,
    reroute_alternative,
    baseline_verdict,
    baseline_reason,
    plateletflow_verdict,
    plateletflow_reason,
    network_verdict,
    diverged,
  } = evaluation;

  const displayVerdict = network_verdict || plateletflow_verdict;
  const canDispatch =
    plateletflow_verdict === 'TRANSFER' || plateletflow_verdict === 'PRIORITIZE';

  const pfCardStyle =
    displayVerdict === 'PRIORITIZE'
      ? 'border-[#C8102E] ring-2 ring-[#C8102E]/15'
      : displayVerdict === 'REROUTE'
      ? 'border-[#16A34A] ring-2 ring-[#16A34A]/15'
      : displayVerdict === 'TRANSFER'
      ? 'border-[#06B6D4] ring-2 ring-[#06B6D4]/20'
      : 'border-[#D97706] ring-2 ring-[#D97706]/15';

  const risePts = comparison.origin_risk_rise_points.toFixed(1);
  const dropPts = comparison.destination_risk_drop_points.toFixed(1);
  const transitHours = Number(constraints.transit_hours ?? 0);
  const transitMin = Math.round(constraints.transit_minutes ?? transitHours * 60);
  const unitExpiryHours = Number(selected_unit.hours_to_expiry ?? 0);

  // Single authoritative expiry & floor booleans shared across all cards, pills, and banners
  const shelfLifeOk = Boolean(
    constraints.shelf_life_sufficient ??
      constraints.expiry_in_transit_ok ??
      in_transit_lockup?.expiry_in_transit_ok ??
      (unitExpiryHours > 0 && transitHours < unitExpiryHours)
  );
  const floorOk = Boolean(
    constraints.origin_stays_above_hard_floor ??
      origin.units_after >= constraints.hard_floor
  );
  const arrivalRemainingHrs = shelfLifeOk
    ? Number(
        in_transit_lockup?.arrival_remaining_shelf_hours ??
          Math.max(0, unitExpiryHours - transitHours).toFixed(1)
      )
    : 0;
  const originExceedsCeiling = Boolean(
    origin.exceeds_risk_ceiling ??
      origin.stockout_risk_after_pct > constraints.risk_ceiling_pct
  );

  const takeawayTone =
    displayVerdict === 'PRIORITIZE'
      ? 'border-rose-200 bg-rose-50 text-[#881337]'
      : displayVerdict === 'REROUTE' || displayVerdict === 'TRANSFER'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
      : 'border-amber-200 bg-amber-50 text-amber-950';

  const takeawayText =
    !constraints.abo_compatible
      ? `Transfer blocked: donor unit (${selected_unit.abo_type}) is ABO-incompatible with destination (${constraints.dest_abo || 'recipient'}).`
      : !shelfLifeOk
      ? unitExpiryHours <= 0
        ? `Expired unit block: ${selected_unit.unit_id} has 0h remaining shelf life and cannot be transferred.`
        : `Expiry-in-transit block: OSRM driving time (${transitMin} min / ${transitHours.toFixed(2)}h) meets or exceeds unit expiry (${unitExpiryHours}h).`
      : !floorOk
      ? `Transfer blocked: ${evaluation.origin_name} must keep at least ${constraints.hard_floor} units on shelf (hard safety floor).`
      : plateletflow_verdict === 'PRIORITIZE'
      ? `Confirmed emergency at ${evaluation.destination_name}: dispatch immediately (${transitMin} min road ETA) while keeping ${evaluation.origin_name}'s ${constraints.hard_floor}-unit floor.`
      : reroute_alternative
      ? `Moving from ${evaluation.origin_name} raises its stockout risk by +${risePts} pts to save -${dropPts} pts — VETOED. Safe REROUTE available via ${reroute_alternative.donor_short_name} (net ${reroute_alternative.net_system_risk_delta_points.toFixed(1)} pts).`
      : `Moving this unit increases ${evaluation.origin_name} stockout risk by +${risePts} pts to reduce ${evaluation.destination_name} risk by -${dropPts} pts.`;

  const takeawayTag =
    displayVerdict === 'PRIORITIZE'
      ? 'Emergency Override'
      : displayVerdict === 'REROUTE'
      ? `Origin Veto → REROUTE via ${reroute_alternative?.donor_id}`
      : displayVerdict === 'TRANSFER'
      ? `Net risk reduced (-${Math.abs(comparison.net_system_risk_delta_points).toFixed(1)} pts)`
      : !shelfLifeOk
      ? 'Shelf-Life Block — Vetoed'
      : !floorOk
      ? 'Hard Safety Floor — Vetoed'
      : originExceedsCeiling
      ? `Exceeds ${constraints.risk_ceiling_pct.toFixed(0)}% ceiling — Vetoed`
      : 'Risk trade-off unfavorable — Vetoed';

  const fragAfter = fragility?.after_score ?? 50;
  const fragTier = fragility?.after_tier ?? 'Watch';
  const fragBarColor =
    fragAfter >= 80
      ? 'bg-[#C8102E]'
      : fragAfter >= 60
      ? 'bg-[#D97706]'
      : fragAfter >= 35
      ? 'bg-[#06B6D4]'
      : 'bg-[#16A34A]';

  const handleOverrideSubmit = (e) => {
    e.preventDefault();
    const trimmed = overrideReason.trim();
    if (trimmed.length < 4) {
      setOverrideError('Please enter a short clinical reason (at least 4 characters) to log an override.');
      return;
    }
    setOverrideError('');
    onSubmitOverride(overrideAction, trimmed);
    setOverrideReason('');
    setShowOverrideForm(false);
  };

  return (
    <section className="space-y-3.5">
      {/* Side-by-Side Verdict Comparison Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Baseline Expiry-First+ */}
        <article className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Legacy Static Rule
                </span>
                <h2 className="mt-0.5 text-lg font-extrabold text-[#0F172A]">
                  Baseline &ldquo;Expiry-First+&rdquo;
                </h2>
              </div>
              <VerdictBadge verdict={baseline_verdict} />
            </div>

            <p className="mt-3 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 sm:text-sm">
              {baseline_reason}
            </p>

            <div className="mt-3.5 flex flex-wrap gap-1.5">
              <ConstraintPill ok={constraints.abo_compatible} label={`ABO ${selected_unit.abo_type} OK`} />
              <ConstraintPill
                ok={shelfLifeOk}
                label={
                  shelfLifeOk
                    ? `${transitMin}m (${transitHours.toFixed(2)}h) ETA < ${unitExpiryHours}h expiry`
                    : `${transitMin}m (${transitHours.toFixed(2)}h) ETA >= ${unitExpiryHours}h expiry`
                }
              />
              <ConstraintPill
                ok={floorOk}
                label={
                  floorOk
                    ? `Keeps ${origin.units_after} >= ${constraints.hard_floor}u floor`
                    : `Breaches ${constraints.hard_floor}u floor (${origin.units_after}u left)`
                }
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              Unit <strong className="font-mono text-[#0F172A]">{selected_unit.unit_id}</strong> ({selected_unit.hours_to_expiry}h shelf life)
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              {primaryOsrmRoute ? `${primaryOsrmRoute.distanceKm} km · ${transitMin} min` : `${transitMin} min ETA`}
            </span>
          </div>
        </article>

        {/* PlateletFlow Advisory Engine */}
        <article
          className={`flex flex-col justify-between rounded-2xl border-2 bg-white p-5 shadow-md transition ${pfCardStyle}`}
        >
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#06B6D4]">
                    ML Forecast + Exact Poisson + OSRM
                  </span>
                  {diverged && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[#B45309]">
                      <AlertTriangle className="h-3 w-3" />
                      Diverges from Baseline
                    </span>
                  )}
                </div>
                <h2 className="mt-0.5 text-lg font-extrabold text-[#0F172A]">
                  PlateletFlow Advisory Engine
                </h2>
              </div>
              <VerdictBadge verdict={displayVerdict} />
            </div>

            {/* Clean Before -> After Risk Tiles with Plain-English Demand Helper */}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <span className="truncate">Origin: {evaluation.origin_id}</span>
                  <span className="font-mono">{origin.units_before}u → {origin.units_after}u</span>
                </div>
                <div className="mt-1 flex items-baseline gap-1 font-mono text-base font-extrabold tabular-nums text-[#0F172A]">
                  <span>{origin.stockout_risk_before_pct.toFixed(1)}%</span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className={origin.exceeds_risk_ceiling ? 'text-[#C8102E]' : 'text-[#0F172A]'}>
                    {origin.stockout_risk_after_pct.toFixed(1)}%
                  </span>
                  <span className="ml-auto text-xs font-bold text-[#C8102E]">
                    +{risePts} pts
                  </span>
                </div>
                <div className="mt-1 text-[11px] font-medium text-slate-500">
                  Demand:{' '}
                  <strong className="text-slate-700">{formatUnitsPer12h(origin.effective_lambda_12h)}</strong>{' '}
                  <span className="font-mono text-[10px] text-slate-400">
                    (λ={origin.effective_lambda_12h.toFixed(2)})
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <span className="truncate">Dest: {evaluation.destination_id}</span>
                  <span className="font-mono">{destination.units_before}u → {destination.units_after}u</span>
                </div>
                <div className="mt-1 flex items-baseline gap-1 font-mono text-base font-extrabold tabular-nums text-[#0F172A]">
                  <span>{destination.stockout_risk_before_pct.toFixed(1)}%</span>
                  <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-[#16A34A]">
                    {destination.stockout_risk_after_pct.toFixed(1)}%
                  </span>
                  <span className="ml-auto text-xs font-bold text-[#16A34A]">
                    -{dropPts} pts
                  </span>
                </div>
                <div className="mt-1 text-[11px] font-medium text-slate-500">
                  Demand:{' '}
                  <strong className="text-slate-700">{formatUnitsPer12h(destination.effective_lambda_12h)}</strong>{' '}
                  <span className="font-mono text-[10px] text-slate-400">
                    (λ={destination.effective_lambda_12h.toFixed(2)})
                  </span>
                </div>
              </div>
            </div>

            {/* Origin Fragility Meter */}
            {fragility && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-700">
                    <Activity className="h-3.5 w-3.5 text-[#06B6D4]" />
                    Origin Post-Transfer Fragility Meter
                  </span>
                  <span className="font-mono font-extrabold tabular-nums text-[#0F172A]">
                    {fragility.before_score} → {fragility.after_score}/100{' '}
                    <span
                      className={`ml-1 rounded px-1.5 py-0.5 text-[10px] uppercase text-white ${fragBarColor}`}
                    >
                      {fragTier}
                    </span>
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${fragBarColor}`}
                    style={{ width: `${fragAfter}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {originExceedsCeiling ? (
                <>
                  <ShieldAlert className="h-4 w-4 text-[#C8102E]" />
                  <span className="text-[#C8102E]">
                    Origin exceeds {constraints.risk_ceiling_pct.toFixed(0)}% ceiling
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                  <span className="text-emerald-700">
                    Origin under {constraints.risk_ceiling_pct.toFixed(0)}% ceiling
                  </span>
                </>
              )}
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              Lockup: {in_transit_lockup?.transit_minutes ?? transitMin} min ({shelfLifeOk ? `${arrivalRemainingHrs}h arrival shelf` : 'UNSAFE — expires in transit'})
            </span>
          </div>
        </article>
      </div>

      {/* One-Line Plain-English Takeaway Banner */}
      <div
        role="status"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-semibold shadow-sm ${takeawayTone}`}
      >
        <div className="flex items-center gap-2.5">
          <Info className="h-4 w-4 shrink-0 opacity-80" />
          <span>{takeawayText}</span>
        </div>
        <span className="shrink-0 rounded-full bg-white/85 px-3 py-0.5 font-mono text-[11px] font-extrabold text-[#0F172A] shadow-sm">
          {takeawayTag}
        </span>
      </div>

      {/* Prominent Above-the-Fold Clinician Action Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-sm sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {reroute_alternative && !canDispatch && onApproveReroute ? (
              <button
                type="button"
                onClick={onApproveReroute}
                className="inline-flex items-center gap-2 rounded-xl bg-[#16A34A] px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm transition hover:bg-emerald-700"
              >
                <GitBranch className="h-4 w-4" />
                Approve REROUTE ({reroute_alternative.donor_id})
              </button>
            ) : (
              <button
                type="button"
                disabled={!canDispatch}
                onClick={onApproveDispatch}
                title={
                  canDispatch
                    ? 'Approve and inspect road corridor on Hyderabad Route Map'
                    : 'PlateletFlow verdict is KEEP — use Override if clinical judgment requires dispatch'
                }
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm transition ${
                  canDispatch
                    ? plateletflow_verdict === 'PRIORITIZE'
                      ? 'bg-[#C8102E] hover:bg-rose-700'
                      : 'bg-[#06B6D4] text-[#0F172A] hover:bg-cyan-400'
                    : 'cursor-not-allowed bg-slate-200 text-slate-500'
                }`}
              >
                <Navigation className="h-4 w-4" />
                Approve &amp; Dispatch
              </button>
            )}

            <button
              type="button"
              onClick={onKeepInPlace}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm transition hover:bg-slate-800"
            >
              <Lock className="h-3.5 w-3.5 text-[#06B6D4]" />
              Keep in Place
            </button>

            <button
              type="button"
              onClick={() => {
                setShowOverrideForm((prev) => !prev);
                setOverrideError('');
                setOverrideAction(
                  plateletflow_verdict === 'KEEP' ? 'OVERRIDE_TRANSFER' : 'OVERRIDE_KEEP'
                );
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-[#B45309] transition hover:bg-amber-100"
            >
              <ShieldAlert className="h-4 w-4" />
              Override
            </button>
          </div>

          {lastActionNotice ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#16A34A]" />
              {lastActionNotice}
            </span>
          ) : (
            <span className="text-xs text-slate-500">
              Every clinician sign-off is logged in <strong>Validation &amp; Audit</strong>.
            </span>
          )}
        </div>

        {/* Inline Required Clinical Override Form */}
        {showOverrideForm && (
          <form
            onSubmit={handleOverrideSubmit}
            className="mt-3.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#B45309]">
                Clinician Override Justification (Required)
              </span>
              <div className="flex items-center gap-3 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                  <input
                    type="radio"
                    name="overrideAction"
                    value="OVERRIDE_TRANSFER"
                    checked={overrideAction === 'OVERRIDE_TRANSFER'}
                    onChange={(e) => setOverrideAction(e.target.value)}
                    className="accent-[#C8102E]"
                  />
                  Force Dispatch
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-slate-700">
                  <input
                    type="radio"
                    name="overrideAction"
                    value="OVERRIDE_KEEP"
                    checked={overrideAction === 'OVERRIDE_KEEP'}
                    onChange={(e) => setOverrideAction(e.target.value)}
                    className="accent-[#0F172A]"
                  />
                  Force Keep
                </label>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={overrideReason}
                onChange={(e) => {
                  setOverrideReason(e.target.value);
                  if (overrideError) setOverrideError('');
                }}
                placeholder="e.g., Attending hematologist approved dispatch for incoming trauma surgery…"
                className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#D97706] focus:outline-none focus:ring-2 focus:ring-amber-200"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#D97706] px-4 py-2 text-xs font-extrabold uppercase text-white shadow-sm hover:bg-amber-700"
              >
                <UserCheck className="h-3.5 w-3.5" />
                Log Override
              </button>
            </div>
            {overrideError && (
              <p className="mt-1.5 text-xs font-semibold text-[#C8102E]">{overrideError}</p>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
