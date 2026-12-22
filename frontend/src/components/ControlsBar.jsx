import React from 'react';
import {
  AlertOctagon,
  ArrowLeftRight,
  Clock,
  Crosshair,
  Gauge,
  MapPin,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';

const RISK_CEILING_PRESETS = [
  { label: 'Strict 25%', value: 0.25 },
  { label: 'Default 35%', value: 0.35 },
  { label: 'Relaxed 50%', value: 0.50 },
];

export default function ControlsBar({
  hospitals,
  presets,
  selectedPresetId,
  onSelectPreset,
  originId,
  destinationId,
  onChangeOrigin,
  onChangeDestination,
  onSwapHospitals,
  onUseMyLocation,
  userLocation,
  detectingLocation,
  locationNotice,
  confirmedEmergency,
  onToggleEmergency,
  riskCeiling,
  onChangeRiskCeiling,
  rateMultiplier,
  onChangeRateMultiplier,
  evaluation,
  onUpdateEditableParam,
  loadingEval,
}) {
  const riskCeilingPct = Math.round(riskCeiling * 100);

  const stressLabel =
    rateMultiplier < 0.85
      ? { text: 'Calm', cls: 'bg-cyan-50 text-cyan-700 border-cyan-200' }
      : rateMultiplier <= 1.15
      ? { text: 'Normal', cls: 'bg-slate-100 text-slate-700 border-slate-200' }
      : rateMultiplier <= 1.65
      ? { text: 'Busy Shift', cls: 'bg-amber-50 text-[#D97706] border-amber-200' }
      : { text: 'Trauma Surge', cls: 'bg-rose-50 text-[#C8102E] border-rose-200' };

  const currentExpiry = evaluation?.selected_unit?.hours_to_expiry ?? 10.0;
  const currentOrigLam = evaluation?.origin?.ml_predicted_lambda_12h ?? 1.5;
  const currentDestLam = evaluation?.destination?.ml_predicted_lambda_12h ?? 0.35;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Row 1: Preset + Real Hyderabad Centers + Emergency Toggle */}
      <div className="border-b border-slate-100 px-4 py-3.5 sm:px-5">
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12 lg:items-end">
          {/* Scenario Selector */}
          <div className="lg:col-span-3">
            <label
              htmlFor="preset-select"
              className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#06B6D4]" />
              Scenario Preset
            </label>
            <select
              id="preset-select"
              value={selectedPresetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#0F172A] shadow-sm transition focus:border-[#06B6D4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
            >
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">Custom eRaktKosh Snapshot</option>
            </select>
          </div>

          {/* Origin & Destination Dropdowns */}
          <div className="lg:col-span-6">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <MapPin className="h-3.5 w-3.5 text-[#0F172A]" />
                Real Hyderabad Blood Centers
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {userLocation?.isFallback && (
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                    Fallback: SNIST / Secunderabad
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onUseMyLocation({ selectNearestAsOrigin: true })}
                  disabled={detectingLocation || hospitals.length === 0}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-0.5 text-[11px] font-bold text-cyan-800 transition hover:border-[#06B6D4] hover:bg-cyan-100 disabled:opacity-50"
                >
                  <Crosshair className={`h-3 w-3 ${detectingLocation ? 'animate-spin' : ''}`} />
                  {detectingLocation ? 'Locating…' : 'Use My Location'}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                aria-label="Origin Blood Center"
                value={originId}
                onChange={(e) => onChangeOrigin(e.target.value)}
                className="w-full flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] shadow-sm transition focus:border-[#06B6D4] focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
              >
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id} disabled={h.hospital_id === destinationId}>
                    From: {h.short_name || h.name} ({h.current_units}u · ~{h.ml_predicted_lambda_12h.toFixed(1)}/12h)
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={onSwapHospitals}
                title="Swap Origin and Destination"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center self-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition hover:border-[#06B6D4] hover:bg-cyan-50 hover:text-[#0F172A]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
              </button>

              <select
                aria-label="Destination Blood Center"
                value={destinationId}
                onChange={(e) => onChangeDestination(e.target.value)}
                className="w-full flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] shadow-sm transition focus:border-[#06B6D4] focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
              >
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id} disabled={h.hospital_id === originId}>
                    To: {h.short_name || h.name} ({h.current_units}u · ~{h.ml_predicted_lambda_12h.toFixed(1)}/12h)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Confirmed Emergency Toggle */}
          <div className="lg:col-span-3">
            <span className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <AlertOctagon className="h-3.5 w-3.5 text-[#C8102E]" />
              Emergency Override
            </span>
            <button
              type="button"
              onClick={onToggleEmergency}
              aria-pressed={confirmedEmergency}
              className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                confirmedEmergency
                  ? 'pf-emergency-active border-[#C8102E] bg-[#C8102E] text-white shadow-md'
                  : 'border-rose-200 bg-rose-50/70 text-[#991B1B] hover:border-[#C8102E] hover:bg-rose-100/80'
              }`}
            >
              <span className="flex items-center gap-2 text-left">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    confirmedEmergency ? 'bg-white animate-ping' : 'bg-[#C8102E]'
                  }`}
                />
                <span>Confirmed Emergency at Dest</span>
              </span>
              <span
                className={`ml-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-extrabold uppercase ${
                  confirmedEmergency
                    ? 'bg-white/20 text-white'
                    : 'bg-white text-[#C8102E] ring-1 ring-rose-200'
                }`}
              >
                {confirmedEmergency ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
        </div>

        {locationNotice && (
          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-cyan-200 bg-cyan-50/80 px-3 py-1.5 text-xs font-medium text-cyan-900">
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-[#06B6D4]" />
            <span>{locationNotice}</span>
          </div>
        )}
      </div>

      {/* Row 2: Policy Sliders + Risk Ceiling Preset Chips */}
      <div className="grid grid-cols-1 gap-4 border-b border-slate-100 bg-slate-50/60 px-4 py-3 sm:px-5 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="risk-ceiling-slider"
              className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-[#D97706]" />
              Max Allowed Origin Stockout Risk
              <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-extrabold tabular-nums text-[#D97706]">
                {riskCeilingPct}%
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Risk Ceiling Presets">
              {RISK_CEILING_PRESETS.map((preset) => {
                const active = Math.abs(riskCeiling - preset.value) < 0.005;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onChangeRiskCeiling(preset.value)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition ${
                      active
                        ? 'border-[#0F172A] bg-[#0F172A] text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:text-[#0F172A]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            id="risk-ceiling-slider"
            type="range"
            min={10}
            max={60}
            step={1}
            value={riskCeilingPct}
            onChange={(e) => onChangeRiskCeiling(Number(e.target.value) / 100)}
            className="pf-slider w-full"
          />
        </div>

        <div className="lg:col-span-5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label
              htmlFor="rate-multiplier-slider"
              className="flex items-center gap-1.5 text-xs font-bold text-slate-700"
            >
              <Gauge className="h-3.5 w-3.5 text-[#06B6D4]" />
              Demand Stress Level
            </label>
            <div className="flex items-center gap-1.5">
              <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${stressLabel.cls}`}>
                {stressLabel.text}
              </span>
              <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-[#0F172A]">
                {rateMultiplier.toFixed(2)}x
              </span>
              {loadingEval && (
                <span className="font-mono text-[10px] font-semibold text-cyan-700">…</span>
              )}
            </div>
          </div>

          <input
            id="rate-multiplier-slider"
            type="range"
            min={0.5}
            max={2.5}
            step={0.05}
            value={rateMultiplier}
            onChange={(e) => onChangeRateMultiplier(Number(e.target.value))}
            className="pf-slider w-full"
          />
        </div>
      </div>

      {/* Row 3: Editable eRaktKosh-style Unit Expiry & Demand Parameters */}
      {onUpdateEditableParam && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs sm:px-5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#06B6D4]" />
            Editable eRaktKosh Parameters
          </span>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <Clock className="h-3.5 w-3.5 text-[#D97706]" />
              Unit Expiry (h):
              <input
                type="number"
                min={0.1}
                max={168}
                step={0.5}
                value={currentExpiry}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val) && val > 0) {
                    onUpdateEditableParam('unit_hours_to_expiry', val);
                  }
                }}
                className="w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-xs font-bold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              Origin λ (12h):
              <input
                type="number"
                min={0.05}
                max={10}
                step={0.05}
                value={Number(currentOrigLam.toFixed(2))}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val) && val >= 0) {
                    onUpdateEditableParam('origin_lambda_12h', val);
                  }
                }}
                className="w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-xs font-bold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              Dest λ (12h):
              <input
                type="number"
                min={0.05}
                max={10}
                step={0.05}
                value={Number(currentDestLam.toFixed(2))}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (Number.isFinite(val) && val >= 0) {
                    onUpdateEditableParam('destination_lambda_12h', val);
                  }
                }}
                className="w-16 rounded-lg border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-xs font-bold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              />
            </label>
          </div>
        </div>
      )}
    </section>
  );
}
