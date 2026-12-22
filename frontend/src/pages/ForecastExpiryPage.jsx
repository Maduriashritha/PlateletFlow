import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  FlaskConical,
  Info,
  RefreshCw,
  ShieldAlert,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchDemandForecast,
  fetchExpiryIntelligence,
  recordConfirmedWastage,
} from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import { BLOOD_GROUPS } from '../utils/bloodCompatibility';

const CLASS_BADGES = {
  AUTHORISED_REVIEW_REQUIRED: {
    label: 'Authorised Review Required',
    cls: 'border-rose-200 bg-rose-50 text-[#C8102E]',
  },
  HIGH_EXPIRY_RISK: {
    label: 'High Expiry Risk',
    cls: 'border-amber-200 bg-amber-50 text-[#B45309]',
  },
  REDISTRIBUTION_ELIGIBLE: {
    label: 'Redistribution Eligible',
    cls: 'border-cyan-200 bg-cyan-50 text-cyan-900',
  },
  LOCAL_UTILISATION: {
    label: 'Local Utilisation',
    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  UNSUITABLE_FOR_TRANSFER: {
    label: 'Unsuitable for Transfer',
    cls: 'border-slate-200 bg-slate-100 text-slate-600',
  },
};

export default function ForecastExpiryPage() {
  const {
    hospitals,
    units,
    riskCeiling,
    rateMultiplier,
    activePersona,
    handleDeleteUnit,
  } = usePlateletFlow();

  const [activeTab, setActiveTab] = useState('forecast'); // 'forecast' | 'expiry'

  // Module 1 state
  const [horizon, setHorizon] = useState('24h');
  const [hospitalFilter, setHospitalFilter] = useState('ALL');
  const [bloodGroupFilter, setBloodGroupFilter] = useState('All');
  const [componentFilter, setComponentFilter] = useState('All');
  const [selectedChartHospital, setSelectedChartHospital] = useState('NIMS');
  const [forecastData, setForecastData] = useState(null);
  const [loadingForecast, setLoadingForecast] = useState(false);

  // Module 2 state
  const [expiryData, setExpiryData] = useState(null);
  const [loadingExpiry, setLoadingExpiry] = useState(false);
  const [disposeTarget, setDisposeTarget] = useState(null);
  const [disposalReason, setDisposalReason] = useState('');
  const [disposeFeedback, setDisposeFeedback] = useState(null);

  const liveCounts = useMemo(() => {
    const map = {};
    hospitals.forEach((h) => {
      map[h.hospital_id] = units.filter(
        (u) =>
          u.hospital_id === h.hospital_id &&
          u.status === 'AVAILABLE' &&
          (bloodGroupFilter === 'All' || u.blood_group === bloodGroupFilter) &&
          (componentFilter === 'All' || u.component_type === componentFilter)
      ).length;
    });
    return map;
  }, [hospitals, units, bloodGroupFilter, componentFilter]);

  const loadForecast = useCallback(async () => {
    setLoadingForecast(true);
    try {
      const res = await fetchDemandForecast({
        horizon,
        hospital_id: hospitalFilter === 'ALL' ? null : hospitalFilter,
        blood_group: bloodGroupFilter === 'All' ? null : bloodGroupFilter,
        component_type: componentFilter === 'All' ? null : componentFilter,
        live_inventory_counts: liveCounts,
      });
      setForecastData(res);
      if (res.hospitals?.length > 0 && !res.hospitals.some((h) => h.hospital_id === selectedChartHospital)) {
        setSelectedChartHospital(res.hospitals[0].hospital_id);
      }
    } catch {
      // handled gracefully
    } finally {
      setLoadingForecast(false);
    }
  }, [horizon, hospitalFilter, bloodGroupFilter, componentFilter, liveCounts, selectedChartHospital]);

  const loadExpiry = useCallback(async () => {
    setLoadingExpiry(true);
    try {
      const res = await fetchExpiryIntelligence({
        units: units.length > 0 ? units : null,
        risk_ceiling: riskCeiling,
        rate_multiplier: rateMultiplier,
      });
      setExpiryData(res);
    } catch {
      // handled gracefully
    } finally {
      setLoadingExpiry(false);
    }
  }, [units, riskCeiling, rateMultiplier]);

  useEffect(() => {
    loadForecast();
  }, [loadForecast]);

  useEffect(() => {
    loadExpiry();
  }, [loadExpiry]);

  const activeHospitalChart = useMemo(() => {
    if (!forecastData?.hospitals?.length) return null;
    return (
      forecastData.hospitals.find((h) => h.hospital_id === selectedChartHospital) ||
      forecastData.hospitals[0]
    );
  }, [forecastData, selectedChartHospital]);

  const handleConfirmDisposal = async (e) => {
    e.preventDefault();
    if (!disposeTarget || !disposalReason.trim()) return;
    setDisposeFeedback(null);
    try {
      const ev = await recordConfirmedWastage({
        unit_id: disposeTarget.unit_id,
        hospital_id: disposeTarget.hospital_id,
        blood_group: disposeTarget.blood_group,
        component_type: disposeTarget.component_type,
        volume_ml: disposeTarget.volume_ml,
        disposal_reason: disposalReason.trim(),
      });
      await handleDeleteUnit(disposeTarget.unit_id);
      setDisposeFeedback({
        ok: true,
        message: `Confirmed wastage ${ev.id} recorded for ${ev.unit_id} by ${ev.authorised_by}.`,
      });
      setDisposeTarget(null);
      setDisposalReason('');
      await loadExpiry();
    } catch (err) {
      setDisposeFeedback({
        ok: false,
        message: `Disposal blocked by RBAC / policy: ${err.message}`,
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Sub-Module Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="inline-flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('forecast')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition ${
              activeTab === 'forecast'
                ? 'bg-[#0F172A] text-white shadow-sm'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            <TrendingUp className="h-4 w-4 text-[#06B6D4]" />
            Demand Forecasting (24h / 72h / 7d)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('expiry')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-extrabold transition ${
              activeTab === 'expiry'
                ? 'bg-[#0F172A] text-white shadow-sm'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            <CalendarClock className="h-4 w-4 text-[#D97706]" />
            Expiry Intelligence &amp; Wastage Ledger
          </button>
        </div>

        <button
          type="button"
          onClick={() => (activeTab === 'forecast' ? loadForecast() : loadExpiry())}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-slate-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#06B6D4] ${loadingForecast || loadingExpiry ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* ================================================================= */}
      {/* MODULE 1: DEMAND FORECASTING                                      */}
      {/* ================================================================= */}
      {activeTab === 'forecast' && (
        <div className="space-y-4">
          {/* Transparent Experimental Demo Provenance Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs text-amber-950">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 shrink-0 text-[#D97706]" />
              <span>
                <strong>{forecastData?.mode_label || 'EXPERIMENTAL DEMO FORECASTING'}</strong> — Statistical forecasts compare a 7-day Moving Average baseline against a fitted Poisson GLM on held-out shifts without fabricating real hospital LIS feeds.
              </span>
            </div>
          </div>

          {/* Forecast Controls */}
          <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              {['24h', '72h', '7d'].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={`rounded-lg px-3.5 py-1.5 font-mono text-xs font-extrabold transition ${
                    horizon === h ? 'bg-[#0F172A] text-white' : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Next {h}
                </button>
              ))}
            </div>

            <select
              value={hospitalFilter}
              onChange={(e) => setHospitalFilter(e.target.value)}
              aria-label="Filter hospital"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0F172A]"
            >
              <option value="ALL">All 5 Hyderabad Centers</option>
              {hospitals.map((h) => (
                <option key={h.hospital_id} value={h.hospital_id}>
                  {h.short_name || h.name}
                </option>
              ))}
            </select>

            <select
              value={bloodGroupFilter}
              onChange={(e) => setBloodGroupFilter(e.target.value)}
              aria-label="Filter blood group"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-bold text-[#0F172A]"
            >
              <option value="All">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>

            <select
              value={componentFilter}
              onChange={(e) => setComponentFilter(e.target.value)}
              aria-label="Filter component"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-[#0F172A]"
            >
              <option value="All">All Components (SDP + RDP)</option>
              <option value="SDP">SDP (Apheresis 250mL)</option>
              <option value="RDP">RDP (Random Donor 50mL)</option>
            </select>
          </section>

          {/* Statistical Model Comparison (Simple Baseline vs Poisson GLM) */}
          {forecastData?.model_comparison && (
            <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Simple Statistical Baseline
                </div>
                <div className="mt-1 text-xs font-extrabold text-[#0F172A]">
                  {forecastData.model_comparison.simple_baseline.model}
                </div>
                <div className="mt-2 flex gap-4 font-mono text-xs tabular-nums text-slate-600">
                  <span>MAE: <strong>{forecastData.model_comparison.simple_baseline.mae}</strong></span>
                  <span>RMSE: <strong>{forecastData.model_comparison.simple_baseline.rmse}</strong></span>
                </div>
              </div>

              <div className="rounded-2xl border border-cyan-200 bg-cyan-50/50 p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-800">
                  Active Production Model
                </div>
                <div className="mt-1 text-xs font-extrabold text-[#0F172A]">
                  {forecastData.model_comparison.poisson_glm.model}
                </div>
                <div className="mt-2 flex gap-4 font-mono text-xs tabular-nums text-cyan-950">
                  <span>MAE: <strong>{forecastData.model_comparison.poisson_glm.mae}</strong></span>
                  <span>RMSE: <strong>{forecastData.model_comparison.poisson_glm.rmse}</strong></span>
                </div>
              </div>

              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                  Held-Out Validation Gain
                </div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-[#16A34A] tabular-nums">
                  {forecastData.model_comparison.rmse_improvement_pct >= 0 ? '+' : ''}
                  {forecastData.model_comparison.rmse_improvement_pct}% RMSE
                </div>
                <div className="mt-0.5 text-[11px] text-emerald-900/80">
                  {forecastData.model_comparison.evaluation_split}
                </div>
              </div>
            </section>
          )}

          {/* Hospital Forecast Cards */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(forecastData?.hospitals || []).map((h) => {
              const isSelected = activeHospitalChart?.hospital_id === h.hospital_id;
              const isHighRisk = h.shortage_risk_pct >= 35;
              return (
                <button
                  key={h.hospital_id}
                  type="button"
                  onClick={() => setSelectedChartHospital(h.hospital_id)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-[#06B6D4] bg-white ring-2 ring-[#06B6D4]/25 shadow-md'
                      : 'border-slate-200 bg-white hover:border-slate-300 shadow-sm'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-extrabold text-[#0F172A]">{h.short_name}</div>
                      <div className="text-[10px] text-slate-500">{h.tier}</div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-extrabold ${
                        isHighRisk
                          ? 'bg-rose-100 text-[#C8102E]'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {h.shortage_risk_pct}% risk
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="text-[9px] font-sans font-bold uppercase text-slate-400">
                        Predicted ({horizon})
                      </div>
                      <div className="font-extrabold text-[#0F172A]">{h.predicted_demand}u</div>
                      <div className="text-[10px] text-slate-500">
                        90% PI: [{h.uncertainty_interval_90.low}, {h.uncertainty_interval_90.high}]
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2">
                      <div className="text-[9px] font-sans font-bold uppercase text-slate-400">
                        Live Stock / Reserve
                      </div>
                      <div className="font-extrabold text-[#0F172A]">
                        {h.current_available_inventory}u / {h.recommended_safety_reserve}u
                      </div>
                      <div className="text-[10px] text-[#C8102E]">
                        Exp. shortage: {h.expected_shortage}u
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Historical vs Predicted Demand Chart */}
          {activeHospitalChart && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[#0F172A]">
                    Historical Observed vs. Forecast Trajectory — {activeHospitalChart.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Last 14 synthetic historical days (solid) vs. upcoming {horizon} forecast with 90% Poisson uncertainty bounds
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 font-mono text-[10px] font-bold text-slate-600">
                  Rec. Safety Reserve: {activeHospitalChart.recommended_safety_reserve} units
                </span>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={activeHospitalChart.chart_series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600 }} />
                    <Area
                      type="monotone"
                      dataKey="ci_high"
                      name="90% Forecast Upper Bound"
                      fill="#06B6D4"
                      fillOpacity={0.14}
                      stroke="none"
                    />
                    <Line
                      type="monotone"
                      dataKey="actual"
                      name="Historical Observed Demand"
                      stroke="#0F172A"
                      strokeWidth={2.5}
                      dot={{ r: 2.5 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="predicted"
                      name="Poisson GLM Predicted Demand"
                      stroke="#06B6D4"
                      strokeWidth={2.5}
                      strokeDasharray="5 4"
                      dot={{ r: 2.5 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODULE 2: EXPIRY INTELLIGENCE & CONFIRMED WASTAGE LEDGER          */}
      {/* ================================================================= */}
      {activeTab === 'expiry' && (
        <div className="space-y-4">
          <div className="flex items-start gap-2 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-2.5 text-xs text-cyan-950">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#06B6D4]" />
            <span>
              <strong>Clinical Wastage Governance:</strong> Approaching-expiry inventory (≤24h) is tracked for proactive local issue or safe redistribution and is{' '}
              <strong>NEVER</strong> counted as actual wastage. Wastage is recorded only after confirmed authorised disposal by a Blood Bank Manager or Network Administrator.
            </span>
          </div>

          {/* Summary KPI Row */}
          {expiryData?.summary && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase text-slate-400">Units Analyzed</div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-[#0F172A]">
                  {expiryData.summary.total_units_analyzed}
                </div>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase text-amber-800">Approaching Expiry (≤24h)</div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-[#D97706]">
                  {expiryData.summary.approaching_expiry_24h}
                </div>
                <div className="text-[10px] text-amber-800/80">Not counted as wastage</div>
              </div>
              <div className="rounded-2xl border border-cyan-200 bg-cyan-50/60 p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase text-cyan-900">Redistribution Eligible</div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-[#0F172A]">
                  {expiryData.summary.by_classification?.REDISTRIBUTION_ELIGIBLE ?? 0}
                </div>
              </div>
              <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4 shadow-sm">
                <div className="text-[10px] font-bold uppercase text-rose-800">Authorised Review Needed</div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-[#C8102E]">
                  {expiryData.summary.by_classification?.AUTHORISED_REVIEW_REQUIRED ?? 0}
                </div>
              </div>
              <div className="rounded-2xl border border-slate-300 bg-slate-900 p-4 text-white shadow-sm">
                <div className="text-[10px] font-bold uppercase text-slate-400">Confirmed Wastage</div>
                <div className="mt-1 font-mono text-2xl font-extrabold text-cyan-300">
                  {expiryData.summary.confirmed_wastage_count}
                </div>
                <div className="text-[10px] text-slate-400">Authorised disposals only</div>
              </div>
            </div>
          )}

          {disposeFeedback && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                disposeFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-[#C8102E]'
              }`}
            >
              {disposeFeedback.ok ? <CheckCircle2 className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
              <span>{disposeFeedback.message}</span>
            </div>
          )}

          {/* Confirmed Disposal Modal / Inline Form */}
          {disposeTarget && (
            <form
              onSubmit={handleConfirmDisposal}
              className="space-y-3 rounded-2xl border-2 border-rose-300 bg-rose-50/70 p-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-[#C8102E]">
                  Confirm Authorised Biomedical Disposal — {disposeTarget.unit_id} ({disposeTarget.hospital_name}, {disposeTarget.blood_group} {disposeTarget.component_type})
                </div>
                <button
                  type="button"
                  onClick={() => setDisposeTarget(null)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  required
                  minLength={4}
                  value={disposalReason}
                  onChange={(e) => setDisposalReason(e.target.value)}
                  placeholder="Enter clinical disposal rationale (e.g. Expired / swirling absent / visual clumping)…"
                  className="flex-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs text-[#0F172A]"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-[#C8102E] px-4 py-2 text-xs font-extrabold text-white hover:bg-rose-800"
                >
                  Record Wastage ({activePersona?.shortLabel})
                </button>
              </div>
            </form>
          )}

          {/* Unit-Level Classification Table */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-5 py-3.5">
              <h3 className="text-sm font-extrabold text-[#0F172A]">
                Unit-Level Expiry Classification &amp; Rationale
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Unit / Facility</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Shelf Left</th>
                    <th className="px-4 py-3">Local Use Prob.</th>
                    <th className="px-4 py-3">Classification</th>
                    <th className="px-4 py-3">Clinical Rationale</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {(expiryData?.units || []).map((u) => {
                    const badge = CLASS_BADGES[u.classification] || CLASS_BADGES.LOCAL_UTILISATION;
                    return (
                      <tr key={u.unit_id} className="hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="font-mono font-bold text-[#0F172A]">{u.unit_id}</div>
                          <div className="text-[11px] text-slate-500">{u.hospital_name}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-bold">
                          {u.blood_group} · {u.component_type}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-extrabold tabular-nums">
                          <span className={u.hours_to_expiry <= 12 ? 'text-[#C8102E]' : 'text-[#0F172A]'}>
                            {u.hours_to_expiry}h
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-slate-700">
                          {u.local_utilisation_prob_pct}%
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="max-w-md px-4 py-3 text-[11px] leading-relaxed text-slate-600">
                          {u.reason}
                          {u.recommended_destination && (
                            <span className="ml-1 inline-flex items-center gap-1 font-semibold text-cyan-800">
                              <ArrowRightLeft className="h-3 w-3" />
                              Target: {u.recommended_destination.destination_name}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setDisposeTarget(u);
                              setDisposalReason('');
                              setDisposeFeedback(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-[#C8102E] hover:bg-rose-100"
                          >
                            <Trash2 className="h-3 w-3" />
                            Dispose
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Confirmed Authorised Wastage Events Ledger */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
              <AlertTriangle className="h-4 w-4 text-[#C8102E]" />
              Confirmed Authorised Wastage Ledger ({expiryData?.confirmed_wastage_events?.length || 0})
            </h3>
            {!expiryData?.confirmed_wastage_events?.length ? (
              <p className="text-xs text-slate-400">
                Zero confirmed wastage disposals recorded. Approaching-expiry stock remains active until formal disposal sign-off.
              </p>
            ) : (
              <div className="space-y-2">
                {expiryData.confirmed_wastage_events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0F172A]">{ev.id}</span> ·{' '}
                      <strong>{ev.unit_id}</strong> ({ev.blood_group} {ev.component_type}) at {ev.hospital_name}
                      <div className="text-[11px] text-slate-600">{ev.disposal_reason}</div>
                    </div>
                    <div className="text-right font-mono text-[10px] text-slate-500">
                      <div>Authorised by: {ev.authorised_by}</div>
                      <div>{ev.authorised_role}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
