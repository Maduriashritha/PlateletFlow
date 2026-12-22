import React, { useCallback, useEffect, useState } from 'react';
import {
  BookmarkPlus,
  FlaskConical,
  History,
  Play,
  ShieldAlert,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import {
  fetchSavedScenarios,
  replaySavedScenario,
  runScenarioLab,
  saveScenarioLab,
} from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';

const INITIAL_SCENARIO = {
  origin_id: 'NIMS',
  destination_id: 'CARE',
  origin_units: 3,
  destination_units: 2,
  origin_lambda_12h: 1.5,
  destination_lambda_12h: 0.35,
  unit_hours_to_expiry: 10.0,
  transit_hours: 0.25,
  hard_floor: 2,
  risk_ceiling: 0.35,
  confirmed_emergency: false,
  uncertainty_pct: 20.0,
  unit_abo: 'O-',
};

function verdictBadge(verdict) {
  if (verdict === 'PRIORITIZE') return 'bg-[#C8102E] text-white';
  if (verdict === 'TRANSFER') return 'bg-[#06B6D4] text-[#0F172A]';
  if (verdict === 'REROUTE') return 'bg-[#16A34A] text-white';
  return 'bg-[#D97706] text-white';
}

export default function ScenarioLabPage() {
  const { hospitals } = usePlateletFlow();
  const [params, setParams] = useState(INITIAL_SCENARIO);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [savedList, setSavedList] = useState([]);
  const [saveName, setSaveName] = useState('');
  const [saveDesc, setSaveDesc] = useState('');
  const [notice, setNotice] = useState('');

  const executeSandbox = useCallback(async (payload) => {
    setLoading(true);
    try {
      const res = await runScenarioLab(payload);
      setResult(res);
    } catch (err) {
      setNotice(`Sandbox error: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshSaved = useCallback(async () => {
    try {
      const res = await fetchSavedScenarios();
      setSavedList(res.scenarios || []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    executeSandbox(params);
  }, [params, executeSandbox]);

  useEffect(() => {
    refreshSaved();
  }, [refreshSaved]);

  const updateField = (k, v) => {
    setParams((prev) => ({ ...prev, [k]: v }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!saveName.trim()) return;
    try {
      const res = await saveScenarioLab({
        name: saveName.trim(),
        description: saveDesc.trim(),
        scenario: params,
      });
      setNotice(`Saved reproducible scenario ${res.saved.scenario_id} ("${res.saved.name}").`);
      setSaveName('');
      setSaveDesc('');
      await refreshSaved();
    } catch (err) {
      setNotice(`Save failed: ${err.message}`);
    }
  };

  const handleReplay = async (scenarioId) => {
    try {
      const replayed = await replaySavedScenario(scenarioId);
      setParams(replayed.input_snapshot);
      setResult(replayed);
      setNotice(`Replayed scenario ${scenarioId} ("${replayed.replayed_name}") deterministically.`);
    } catch (err) {
      setNotice(`Replay failed: ${err.message}`);
    }
  };

  const nom = result?.nominal;
  const bands = result?.uncertainty_bands;

  return (
    <div className="space-y-5">
      {/* Strict Isolation Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2.5 text-xs text-indigo-950">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 shrink-0 text-indigo-600" />
          <span>
            <strong>ISOLATED SCENARIO LAB:</strong> Modify inventory, demand, expiry, reserves, transit, emergency, and ±σ% demand uncertainty safely. Sandbox edits{' '}
            <strong>NEVER</strong> touch live or local production inventory.
          </span>
        </div>
        {result?.replayed_scenario_id && (
          <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 font-mono text-[10px] font-bold text-white">
            REPLAY: {result.replayed_scenario_id}
          </span>
        )}
      </div>

      {notice && (
        <div className="rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-2.5 text-xs font-semibold text-cyan-950">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Parameter Sliders */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-extrabold text-[#0F172A]">Sandbox Parameters</h3>
            <button
              type="button"
              onClick={() => setParams(INITIAL_SCENARIO)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
            >
              Reset Proof Case
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Origin</label>
              <select
                value={params.origin_id}
                onChange={(e) => updateField('origin_id', e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold"
              >
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id}>
                    {h.short_name || h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Destination</label>
              <select
                value={params.destination_id}
                onChange={(e) => updateField('destination_id', e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-bold"
              >
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id}>
                    {h.short_name || h.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="block">
              <span className="font-bold text-slate-600">Source Stock: <strong className="font-mono text-[#0F172A]">{params.origin_units}u</strong></span>
              <input
                type="range"
                min={0}
                max={12}
                value={params.origin_units}
                onChange={(e) => updateField('origin_units', Number(e.target.value))}
                className="mt-1 w-full accent-[#0F172A]"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-600">Dest Stock: <strong className="font-mono text-[#0F172A]">{params.destination_units}u</strong></span>
              <input
                type="range"
                min={0}
                max={12}
                value={params.destination_units}
                onChange={(e) => updateField('destination_units', Number(e.target.value))}
                className="mt-1 w-full accent-[#06B6D4]"
              />
            </label>

            <label className="block">
              <span className="font-bold text-slate-600">Origin λ/12h: <strong className="font-mono text-[#0F172A]">{params.origin_lambda_12h.toFixed(2)}</strong></span>
              <input
                type="range"
                min={0.1}
                max={4.5}
                step={0.05}
                value={params.origin_lambda_12h}
                onChange={(e) => updateField('origin_lambda_12h', Number(e.target.value))}
                className="mt-1 w-full accent-[#C8102E]"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-600">Dest λ/12h: <strong className="font-mono text-[#0F172A]">{params.destination_lambda_12h.toFixed(2)}</strong></span>
              <input
                type="range"
                min={0.1}
                max={4.5}
                step={0.05}
                value={params.destination_lambda_12h}
                onChange={(e) => updateField('destination_lambda_12h', Number(e.target.value))}
                className="mt-1 w-full accent-[#06B6D4]"
              />
            </label>

            <label className="block">
              <span className="font-bold text-slate-600">Expiry Left: <strong className="font-mono text-[#0F172A]">{params.unit_hours_to_expiry}h</strong></span>
              <input
                type="range"
                min={1}
                max={120}
                value={params.unit_hours_to_expiry}
                onChange={(e) => updateField('unit_hours_to_expiry', Number(e.target.value))}
                className="mt-1 w-full accent-[#D97706]"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-600">Travel Time: <strong className="font-mono text-[#0F172A]">{Math.round(params.transit_hours * 60)} min</strong></span>
              <input
                type="range"
                min={5}
                max={240}
                step={5}
                value={Math.round(params.transit_hours * 60)}
                onChange={(e) => updateField('transit_hours', Number(e.target.value) / 60)}
                className="mt-1 w-full accent-[#0F172A]"
              />
            </label>

            <label className="block">
              <span className="font-bold text-slate-600">Hard Floor: <strong className="font-mono text-[#0F172A]">{params.hard_floor}u</strong></span>
              <input
                type="range"
                min={0}
                max={5}
                value={params.hard_floor}
                onChange={(e) => updateField('hard_floor', Number(e.target.value))}
                className="mt-1 w-full accent-[#0F172A]"
              />
            </label>
            <label className="block">
              <span className="font-bold text-slate-600">Risk Ceiling: <strong className="font-mono text-[#0F172A]">{Math.round(params.risk_ceiling * 100)}%</strong></span>
              <input
                type="range"
                min={10}
                max={65}
                step={5}
                value={Math.round(params.risk_ceiling * 100)}
                onChange={(e) => updateField('risk_ceiling', Number(e.target.value) / 100)}
                className="mt-1 w-full accent-[#D97706]"
              />
            </label>
          </div>

          <label className="block text-xs">
            <span className="font-bold text-slate-600">
              Demand Uncertainty Band (±σ%): <strong className="font-mono text-indigo-700">±{params.uncertainty_pct}%</strong>
            </span>
            <input
              type="range"
              min={0}
              max={60}
              step={5}
              value={params.uncertainty_pct}
              onChange={(e) => updateField('uncertainty_pct', Number(e.target.value))}
              className="mt-1 w-full accent-indigo-600"
            />
          </label>

          <button
            type="button"
            onClick={() => updateField('confirmed_emergency', !params.confirmed_emergency)}
            className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-extrabold uppercase tracking-wide transition ${
              params.confirmed_emergency
                ? 'border-[#C8102E] bg-[#C8102E] text-white'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Siren className="h-4 w-4" />
            {params.confirmed_emergency ? 'Confirmed Emergency: ACTIVE' : 'Inject Confirmed Emergency'}
          </button>
        </section>

        {/* Right Side-by-Side Comparison + Uncertainty Bands + Save */}
        <div className="space-y-4 lg:col-span-7">
          {nom && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Baseline Expiry-First+
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${verdictBadge(nom.baseline_verdict)}`}>
                      {nom.baseline_verdict}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">{nom.baseline_reason}</p>
                </div>

                <div className="rounded-2xl border-2 border-[#0F172A] bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#06B6D4]">
                      PLATELETFLOW Advisory Engine
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${verdictBadge(nom.plateletflow_verdict)}`}>
                      {nom.plateletflow_verdict}
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-medium text-[#0F172A]">{nom.plateletflow_reason}</p>
                </div>
              </div>

              {/* Risk Delta & Uncertainty Sensitivity Band */}
              {bands && (
                <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                      ±{bands.uncertainty_pct}% Demand Uncertainty Band
                    </h4>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold ${
                        bands.stability === 'ROBUST'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {bands.stability === 'ROBUST' ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                      {bands.stability}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs">
                    {[
                      { label: `Low (-${bands.uncertainty_pct}%)`, data: bands.low },
                      { label: 'Nominal', data: bands.nominal },
                      { label: `High (+${bands.uncertainty_pct}%)`, data: bands.high },
                    ].map((col) => (
                      <div key={col.label} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <div className="font-sans text-[10px] font-bold text-slate-500">{col.label}</div>
                        <div className="mt-1">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${verdictBadge(col.data.verdict)}`}>
                            {col.data.verdict}
                          </span>
                        </div>
                        <div className="mt-1.5 text-[11px] text-slate-700">
                          Orig: <strong>{col.data.origin_risk_after_pct}%</strong>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Dest: <strong>{col.data.dest_risk_after_pct}%</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                  <ul className="mt-3 space-y-1 text-xs text-slate-700">
                    {(result.decision_explanation || []).map((line, i) => (
                      <li key={i} className="rounded-lg bg-slate-50 px-3 py-1.5">
                        {line}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Save Reproducible Scenario */}
              <form
                onSubmit={handleSave}
                className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                  Save Reproducible Scenario Snapshot
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    placeholder="Scenario name (e.g. NIMS Weekend Trauma Surge)"
                    className="min-w-[200px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={saveDesc}
                    onChange={(e) => setSaveDesc(e.target.value)}
                    placeholder="Optional clinical notes…"
                    className="min-w-[160px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-extrabold text-white hover:bg-slate-800"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5 text-[#06B6D4]" />
                    Save Snapshot
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Saved Scenarios Replay Repository */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
          <History className="h-4 w-4 text-[#06B6D4]" />
          Saved Reproducible Scenarios ({savedList.length})
        </h3>
        {savedList.length === 0 ? (
          <p className="text-xs text-slate-400">
            No scenarios saved in this session yet. Configure parameters above and click <strong>Save Snapshot</strong> to generate a reproducible Scenario ID (`SCN-...`).
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Scenario ID</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Base vs PF</th>
                  <th className="px-3 py-2.5">Origin Risk</th>
                  <th className="px-3 py-2.5">Stability</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {savedList.map((s) => (
                  <tr key={s.scenario_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 font-mono font-bold text-indigo-700">{s.scenario_id}</td>
                    <td className="px-3 py-2.5 font-semibold text-[#0F172A]">
                      {s.name}
                      {s.description && <div className="text-[10px] font-normal text-slate-500">{s.description}</div>}
                    </td>
                    <td className="px-3 py-2.5 font-mono font-bold">
                      {s.baseline_verdict} → {s.plateletflow_verdict}
                    </td>
                    <td className="px-3 py-2.5 font-mono">
                      {s.origin_risk_before_pct}% → {s.origin_risk_after_pct}%
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px]">{s.stability}</td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleReplay(s.scenario_id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0F172A] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-slate-800"
                      >
                        <Play className="h-3 w-3 text-[#06B6D4]" />
                        Replay
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
