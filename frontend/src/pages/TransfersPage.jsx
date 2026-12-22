import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Truck,
  XCircle,
} from 'lucide-react';
import {
  advanceTransferStage,
  createTransfer,
  evaluateColdChain,
  fetchTransfers,
} from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';

const FEASIBILITY_STYLES = {
  FEASIBLE: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  REQUIRES_VERIFICATION: 'border-amber-200 bg-amber-50 text-amber-950',
  INFEASIBLE: 'border-rose-200 bg-rose-50 text-[#C8102E]',
};

const STAGE_LABELS = {
  RECOMMENDATION_GENERATED: '1. Recommendation',
  SOURCE_REVIEW: '2. Source Review',
  DESTINATION_CONFIRMATION: '3. Dest. Confirm',
  AUTHORISED_APPROVAL: '4. Approval',
  DISPATCH_PREPARATION: '5. Dispatch Prep',
  DISPATCHED: '6. Dispatched',
  IN_TRANSIT: '7. In Transit',
  DELIVERY_CONFIRMATION: '8. Delivery',
  INVENTORY_RECONCILIATION: '9. Reconcile',
  TRANSFER_COMPLETED: '10. Completed',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export default function TransfersPage() {
  const {
    hospitals,
    units,
    originId,
    destinationId,
    primaryOsrmRoute,
    activePersona,
  } = usePlateletFlow();

  // Cold-Chain Feasibility Form State (Module 3)
  const [srcId, setSrcId] = useState(originId || 'GANDHI');
  const [dstId, setDstId] = useState(destinationId || 'CARE');
  const [selectedUnitId, setSelectedUnitId] = useState('');
  const [prepMinutes, setPrepMinutes] = useState(20);
  const [transitMinutes, setTransitMinutes] = useState(
    primaryOsrmRoute ? Math.round(primaryOsrmRoute.durationMinutes) : 16
  );
  const [temperatureC, setTemperatureC] = useState('');
  const [packagingApproved, setPackagingApproved] = useState(false);
  const [storageValidated, setStorageValidated] = useState(false);
  const [receivingAccepted, setReceivingAccepted] = useState(false);
  const [coldChainResult, setColdChainResult] = useState(null);

  // Transfer Lifecycle State (Module 4)
  const [transfersData, setTransfersData] = useState({ stages: [], metrics: null, transfers: [] });
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [stageTelemetry, setStageTelemetry] = useState({});

  const sourceAvailableUnits = useMemo(
    () => units.filter((u) => u.hospital_id === srcId && u.status === 'AVAILABLE'),
    [units, srcId]
  );

  useEffect(() => {
    if (sourceAvailableUnits.length > 0 && !sourceAvailableUnits.some((u) => u.unit_id === selectedUnitId)) {
      setSelectedUnitId(sourceAvailableUnits[0].unit_id);
    }
  }, [sourceAvailableUnits, selectedUnitId]);

  const activeUnit = useMemo(
    () => sourceAvailableUnits.find((u) => u.unit_id === selectedUnitId) || null,
    [sourceAvailableUnits, selectedUnitId]
  );

  // Live Cold-Chain Evaluation
  useEffect(() => {
    const hrs = activeUnit ? Number(activeUnit.hours_to_expiry) : 16;
    const comp = activeUnit?.component_type || 'SDP';
    evaluateColdChain({
      hours_to_expiry: hrs,
      estimated_transit_minutes: Number(transitMinutes) || 0,
      dispatch_prep_minutes: Number(prepMinutes) || 0,
      component_type: comp,
      receiving_hospital_accepted: receivingAccepted,
      packaging_approved: packagingApproved,
      storage_conditions_validated: storageValidated,
      temperature_c: temperatureC === '' ? null : Number(temperatureC),
    })
      .then(setColdChainResult)
      .catch(() => {});
  }, [activeUnit, transitMinutes, prepMinutes, receivingAccepted, packagingApproved, storageValidated, temperatureC]);

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchTransfers();
      setTransfersData(res);
    } catch (err) {
      setFeedback({ ok: false, message: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTransfers();
  }, [loadTransfers]);

  const handleInitiateTransfer = async () => {
    if (!activeUnit) return;
    setFeedback(null);
    try {
      const trf = await createTransfer({
        source_hospital_id: srcId,
        destination_hospital_id: dstId,
        unit_id: activeUnit.unit_id,
        blood_group: activeUnit.blood_group,
        component_type: activeUnit.component_type || 'SDP',
        volume_ml: Number(activeUnit.volume_ml) || 250,
        hours_to_expiry: Number(activeUnit.hours_to_expiry),
        unit_status: activeUnit.status,
        dispatch_prep_minutes: Number(prepMinutes) || 20,
        estimated_transit_minutes: Number(transitMinutes) || 15,
        packaging_verified: packagingApproved,
        storage_validated: storageValidated,
        destination_accepted: receivingAccepted,
        temperature_c: temperatureC === '' ? null : Number(temperatureC),
        notes: `Initiated by ${activePersona?.fullName} via Cold-Chain & Transfer Console.`,
      });
      setFeedback({
        ok: true,
        message: `Atomic transfer ${trf.transfer_id} created! Unit ${trf.unit_id} is now locked against double allocation.`,
      });
      await loadTransfers();
    } catch (err) {
      setFeedback({ ok: false, message: err.message });
    }
  };

  const handleAdvance = async (trf, targetStage) => {
    setFeedback(null);
    const t = stageTelemetry[trf.transfer_id] || {};
    try {
      const updated = await advanceTransferStage(trf.transfer_id, {
        target_stage: targetStage,
        notes: t.notes || undefined,
        temperature_c: t.temperature_c !== undefined && t.temperature_c !== '' ? Number(t.temperature_c) : undefined,
        delivery_condition: t.delivery_condition || undefined,
        packaging_verified: targetStage === 'DISPATCH_PREPARATION' ? true : undefined,
        storage_validated: targetStage === 'SOURCE_REVIEW' ? true : undefined,
        destination_accepted: targetStage === 'DESTINATION_CONFIRMATION' ? true : undefined,
      });
      setFeedback({
        ok: true,
        message: `${updated.transfer_id} advanced to ${updated.stage} (${updated.feasibility_status}).`,
      });
      await loadTransfers();
    } catch (err) {
      setFeedback({ ok: false, message: `Transition blocked: ${err.message}` });
    }
  };

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-[#C8102E]'
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODULE 3: COLD-CHAIN & TRANSPORT FEASIBILITY ASSESSOR             */}
      {/* ================================================================= */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              <Thermometer className="h-4 w-4 text-[#06B6D4]" />
              Cold-Chain &amp; Transport Feasibility Gate (20–24°C Platelet Standard)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Driving time alone never constitutes cold-chain compliance. Verify prep lockup, packaging, storage logs, temperature (20–24°C), and receiving acceptance.
            </p>
          </div>
          {coldChainResult && (
            <span
              className={`rounded-full border px-3 py-1 font-mono text-xs font-extrabold ${
                FEASIBILITY_STYLES[coldChainResult.status] || ''
              }`}
            >
              {coldChainResult.status}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Inputs */}
          <div className="space-y-3 lg:col-span-7">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Source Center</label>
                <select
                  value={srcId}
                  onChange={(e) => setSrcId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0F172A]"
                >
                  {hospitals.map((h) => (
                    <option key={h.hospital_id} value={h.hospital_id}>
                      {h.short_name || h.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Destination Center</label>
                <select
                  value={dstId}
                  onChange={(e) => setDstId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0F172A]"
                >
                  {hospitals
                    .filter((h) => h.hospital_id !== srcId)
                    .map((h) => (
                      <option key={h.hospital_id} value={h.hospital_id}>
                        {h.short_name || h.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Available Unit</label>
                <select
                  value={selectedUnitId}
                  onChange={(e) => setSelectedUnitId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-bold text-[#0F172A]"
                >
                  {sourceAvailableUnits.length === 0 ? (
                    <option value="">No AVAILABLE units</option>
                  ) : (
                    sourceAvailableUnits.map((u) => (
                      <option key={u.unit_id} value={u.unit_id}>
                        {u.unit_id} ({u.blood_group} {u.component_type}, {u.hours_to_expiry}h)
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Dispatch Prep (min)</label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  value={prepMinutes}
                  onChange={(e) => setPrepMinutes(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-bold text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">OSRM Road ETA (min)</label>
                <input
                  type="number"
                  min={1}
                  max={600}
                  value={transitMinutes}
                  onChange={(e) => setTransitMinutes(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-bold text-[#0F172A]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">
                  Recorded Temp °C (20–24°C)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={temperatureC}
                  onChange={(e) => setTemperatureC(e.target.value)}
                  placeholder="e.g. 22.0 (blank = unverified)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-bold text-[#0F172A]"
                />
              </div>
            </div>

            {/* Cold-chain checklists */}
            <div className="flex flex-wrap gap-3 pt-1 text-xs font-semibold text-slate-700">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <input
                  type="checkbox"
                  checked={packagingApproved}
                  onChange={(e) => setPackagingApproved(e.target.checked)}
                />
                20–24°C Approved Packaging
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <input
                  type="checkbox"
                  checked={storageValidated}
                  onChange={(e) => setStorageValidated(e.target.checked)}
                />
                Storage &amp; Agitation Validated
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <input
                  type="checkbox"
                  checked={receivingAccepted}
                  onChange={(e) => setReceivingAccepted(e.target.checked)}
                />
                Receiving Hospital Accepted
              </label>
            </div>

            <button
              type="button"
              disabled={!activeUnit || srcId === dstId}
              onClick={handleInitiateTransfer}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
            >
              <Truck className="h-4 w-4 text-[#06B6D4]" />
              Initiate 10-Stage Atomic Transfer ({activeUnit?.unit_id || 'Select Unit'})
            </button>
          </div>

          {/* Right Cold-Chain Assessment Breakdown */}
          {coldChainResult && (
            <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs lg:col-span-5">
              <div className="font-bold text-[#0F172A]">{coldChainResult.summary}</div>
              <div className="rounded-lg bg-white px-3 py-2 font-mono text-[11px] text-slate-600">
                Total Lockup: <strong>{coldChainResult.timing.total_lockup_minutes} min</strong> · Post-Arrival Shelf:{' '}
                <strong>{coldChainResult.timing.arrival_remaining_shelf_hours}h</strong>
              </div>
              {coldChainResult.hard_failures.map((f, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11px] font-semibold text-[#C8102E]">
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{f}</span>
                </div>
              ))}
              {coldChainResult.verifications_needed.map((v, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11px] font-semibold text-[#B45309]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{v}</span>
                </div>
              ))}
              {coldChainResult.passed_checks.map((p, i) => (
                <div key={i} className="flex items-start gap-1.5 text-[11px] text-emerald-800">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
                  <span>{p}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ================================================================= */}
      {/* MODULE 4: 10-STAGE ATOMIC TRANSFER LIFECYCLE BOARD                */}
      {/* ================================================================= */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              <PackageCheck className="h-4 w-4 text-[#06B6D4]" />
              10-Stage Atomic Transfer Lifecycle Console ({transfersData.transfers.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Active Role: <strong>{activePersona?.label}</strong> — backend enforces stage-by-stage role permissions, anti-double-allocation locks, and cold-chain dispatch gates.
            </p>
          </div>
          <button
            type="button"
            onClick={loadTransfers}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A]"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#06B6D4] ${loading ? 'animate-spin' : ''}`} />
            Refresh Board
          </button>
        </div>

        {transfersData.transfers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-10 text-center text-xs text-slate-500">
            No transfers initiated yet. Use the Cold-Chain &amp; Transport panel above to lock an available unit and begin Stage 1 (Recommendation Generated).
          </div>
        ) : (
          <div className="space-y-4">
            {transfersData.transfers.map((trf) => {
              const isTerminal = ['TRANSFER_COMPLETED', 'REJECTED', 'CANCELLED'].includes(trf.stage);
              const tInput = stageTelemetry[trf.transfer_id] || {};
              return (
                <div
                  key={trf.transfer_id}
                  className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/50 p-4"
                >
                  {/* Top Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-[#0F172A] px-2.5 py-1 font-mono text-xs font-extrabold text-[#06B6D4]">
                        {trf.transfer_id}
                      </span>
                      <span className="text-xs font-extrabold text-[#0F172A]">
                        {trf.source_hospital_id} → {trf.destination_hospital_id}
                      </span>
                      <span className="rounded bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 ring-1 ring-slate-200">
                        {trf.unit_id} · {trf.blood_group} {trf.component_type} ({trf.hours_to_expiry}h)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                          FEASIBILITY_STYLES[trf.feasibility_status] || ''
                        }`}
                      >
                        {trf.feasibility_status}
                      </span>
                      <span className="rounded-full bg-[#0F172A] px-2.5 py-0.5 font-mono text-[10px] font-extrabold text-white">
                        {STAGE_LABELS[trf.stage] || trf.stage}
                      </span>
                    </div>
                  </div>

                  {/* 10-Stage Visual Progress Strip */}
                  <div className="grid grid-cols-5 gap-1 sm:grid-cols-10">
                    {(transfersData.stages || []).map((st, idx) => {
                      const done = trf.stage_index > idx + 1 || trf.stage === 'TRANSFER_COMPLETED';
                      const current = trf.stage === st;
                      return (
                        <div
                          key={st}
                          className={`rounded-md px-1.5 py-1 text-center font-mono text-[9px] font-bold ${
                            done
                              ? 'bg-emerald-600 text-white'
                              : current
                              ? 'bg-[#06B6D4] text-[#0F172A] ring-2 ring-[#0F172A]/20'
                              : 'bg-slate-200 text-slate-500'
                          }`}
                          title={st}
                        >
                          {idx + 1}
                        </div>
                      );
                    })}
                  </div>

                  {/* Telemetry Inputs + Stage Transition Controls */}
                  {!isTerminal && trf.next_stage && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
                      <input
                        type="number"
                        step="0.1"
                        placeholder="Temp °C (20–24)"
                        value={tInput.temperature_c ?? ''}
                        onChange={(e) =>
                          setStageTelemetry((prev) => ({
                            ...prev,
                            [trf.transfer_id]: { ...tInput, temperature_c: e.target.value },
                          }))
                        }
                        className="w-32 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
                      />
                      <select
                        value={tInput.delivery_condition ?? ''}
                        onChange={(e) =>
                          setStageTelemetry((prev) => ({
                            ...prev,
                            [trf.transfer_id]: { ...tInput, delivery_condition: e.target.value },
                          }))
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        <option value="">Condition (Optional)</option>
                        <option value="INTACT">INTACT (Swirling Present)</option>
                        <option value="COMPROMISED">COMPROMISED / CLUMPED</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Stage audit note…"
                        value={tInput.notes ?? ''}
                        onChange={(e) =>
                          setStageTelemetry((prev) => ({
                            ...prev,
                            [trf.transfer_id]: { ...tInput, notes: e.target.value },
                          }))
                        }
                        className="min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAdvance(trf, trf.next_stage)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800"
                      >
                        <ArrowRight className="h-3.5 w-3.5 text-[#06B6D4]" />
                        Advance → {STAGE_LABELS[trf.next_stage] || trf.next_stage}
                      </button>
                      {trf.stage_index <= 5 && (
                        <button
                          type="button"
                          onClick={() => handleAdvance(trf, 'CANCELLED')}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-[#C8102E] hover:bg-rose-100"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  )}

                  {/* Immutable Audit History */}
                  <details className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px]">
                    <summary className="cursor-pointer font-bold text-slate-700">
                      <ClipboardCheck className="mr-1 inline h-3.5 w-3.5 text-[#06B6D4]" />
                      Audit Trail ({trf.audit_history?.length || 0} events) · Temp:{' '}
                      {trf.temperature_c != null ? `${trf.temperature_c}°C` : 'Unrecorded'} · Approved by:{' '}
                      {trf.approved_by || 'Pending'}
                    </summary>
                    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2">
                      {(trf.audit_history || []).map((ev) => (
                        <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span>
                            <strong className="font-mono text-[#0F172A]">{ev.to_stage}</strong> — {ev.notes}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {ev.actor_name} ({ev.actor_role})
                            {ev.temperature_c != null ? ` · ${ev.temperature_c}°C` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
