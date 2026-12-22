import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  FileCode2,
  Printer,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchNetworkAnalytics, poissonStockoutRisk } from '../api';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import { BLOOD_GROUPS } from '../utils/bloodCompatibility';

function formatUnitsPer12h(lambdaVal) {
  const num = Number(lambdaVal);
  if (!Number.isFinite(num)) return '—';
  const text = num >= 1 ? num.toFixed(1) : num.toFixed(2);
  return `~${text} units / 12h`;
}

function CustomBarTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  return (
    <div className="rounded-xl border border-slate-200 bg-[#0F172A] px-3.5 py-2.5 text-xs text-white shadow-xl">
      <div className="mb-1.5 font-bold text-cyan-300">{label}</div>
      <div className="space-y-1 font-mono tabular-nums">
        <div className="flex justify-between gap-4">
          <span className="text-slate-300">Before ({row.unitsBefore}u):</span>
          <span className="font-bold">{row.before.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-slate-300">After ({row.unitsAfter}u):</span>
          <span className="font-bold text-amber-300">{row.after.toFixed(1)}%</span>
        </div>
        <div className="flex justify-between gap-4 border-t border-slate-700 pt-1">
          <span className="text-slate-400">Demand:</span>
          <span className="text-cyan-200">
            {formatUnitsPer12h(row.lambda)} (λ = {row.lambda.toFixed(2)})
          </span>
        </div>
      </div>
    </div>
  );
}

function CustomLineTooltip({ active, payload, label }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-[#0F172A] px-3.5 py-2.5 text-xs text-white shadow-xl">
      <div className="mb-1.5 font-mono font-bold text-cyan-300">
        Demand Surge Multiplier: {label}
      </div>
      <div className="space-y-1 font-mono tabular-nums">
        {payload.map((entry) => (
          <div key={entry.dataKey} className="flex items-center justify-between gap-4">
            <span style={{ color: entry.color }}>{entry.name}:</span>
            <span className="font-bold text-white">{Number(entry.value).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const { evaluation, riskCeiling, rateMultiplier, hospitals, units } = usePlateletFlow();
  const [sectionTab, setSectionTab] = useState('network'); // 'network' | 'corridor'
  const [filterHospital, setFilterHospital] = useState('ALL');
  const [filterBloodGroup, setFilterBloodGroup] = useState('All');
  const [filterComponent, setFilterComponent] = useState('All');
  const [filterDays, setFilterDays] = useState(14);
  const [networkIntel, setNetworkIntel] = useState(null);

  useEffect(() => {
    fetchNetworkAnalytics({
      units: units.length > 0 ? units : null,
      hospital_id: filterHospital,
      blood_group: filterBloodGroup,
      component_type: filterComponent,
      days: filterDays,
    })
      .then(setNetworkIntel)
      .catch(() => {});
  }, [units, filterHospital, filterBloodGroup, filterComponent, filterDays]);

  const handleExportNetworkCsv = () => {
    if (!networkIntel) return;
    const rows = [
      ['Metric', 'Value'],
      ['Participating Facilities', networkIntel.kpis.participating_facilities],
      ['Total Recorded Inventory', networkIntel.kpis.total_recorded_inventory],
      ['Approaching Expiry (<=24h)', networkIntel.kpis.approaching_expiry_24h],
      ['Actual Recorded Wastage', networkIntel.kpis.actual_recorded_wastage],
      ['Identified Shortage Events', networkIntel.kpis.identified_shortage_events],
      ['Transfer Recommendations', networkIntel.kpis.transfer_recommendations],
      ['Approved Transfers', networkIntel.kpis.approved_transfers],
      ['Completed Transfers', networkIntel.kpis.completed_transfers],
      ['Rejected Transfers', networkIntel.kpis.rejected_transfers],
      ['Avg Transfer Minutes', networkIntel.kpis.avg_transfer_minutes],
      ['Inventory Utilisation %', networkIntel.kpis.inventory_utilisation_pct],
      [],
      ['Hospital', 'Available Units', 'Reserved/In-Transit', 'Approaching Expiry (24h)', 'Predicted 24h Demand'],
      ...(networkIntel.hospital_distribution || []).map((h) => [
        h.name,
        h.available_units,
        h.reserved_or_transit,
        h.approaching_expiry_24h,
        h.predicted_24h_demand,
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plateletflow-network-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sensitivityData = useMemo(() => {
    if (!evaluation) return [];
    const baseOrigLam = evaluation.origin.ml_predicted_lambda_12h;
    const baseDestLam = evaluation.destination.ml_predicted_lambda_12h;
    const origBeforeUnits = evaluation.origin.units_before;
    const origAfterUnits = evaluation.origin.units_after;
    const destBeforeUnits = evaluation.destination.units_before;
    const destAfterUnits = evaluation.destination.units_after;

    const points = [];
    for (let mult = 0.5; mult <= 2.501; mult += 0.125) {
      const m = Number(mult.toFixed(3));
      const oLam = baseOrigLam * m;
      const dLam = baseDestLam * m;
      points.push({
        multiplier: m,
        label: `${m.toFixed(2)}x`,
        originBefore: Number((poissonStockoutRisk(origBeforeUnits, oLam) * 100).toFixed(1)),
        originAfter: Number((poissonStockoutRisk(origAfterUnits, oLam) * 100).toFixed(1)),
        destBefore: Number((poissonStockoutRisk(destBeforeUnits, dLam) * 100).toFixed(1)),
        destAfter: Number((poissonStockoutRisk(destAfterUnits, dLam) * 100).toFixed(1)),
      });
    }
    return points;
  }, [evaluation]);

  if (!evaluation) {
    return (
      <div className="flex h-64 items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
        Loading Risk &amp; Telemetry charts…
      </div>
    );
  }

  const { origin, destination, constraints, plateletflow_verdict, reasoning_trace } = evaluation;
  const ceilingPct = Math.round(riskCeiling * 100);

  const barData = [
    {
      shortName: `${evaluation.origin_name} (Origin)`,
      before: Number(origin.stockout_risk_before_pct.toFixed(1)),
      after: Number(origin.stockout_risk_after_pct.toFixed(1)),
      unitsBefore: origin.units_before,
      unitsAfter: origin.units_after,
      lambda: origin.effective_lambda_12h,
    },
    {
      shortName: `${evaluation.destination_name} (Dest)`,
      before: Number(destination.stockout_risk_before_pct.toFixed(1)),
      after: Number(destination.stockout_risk_after_pct.toFixed(1)),
      unitsBefore: destination.units_before,
      unitsAfter: destination.units_after,
      lambda: destination.effective_lambda_12h,
    },
  ];

  const barMax = Math.min(
    100,
    Math.ceil(
      Math.max(
        origin.stockout_risk_before_pct,
        origin.stockout_risk_after_pct,
        destination.stockout_risk_before_pct,
        destination.stockout_risk_after_pct,
        ceilingPct + 10,
        50
      ) / 10
    ) * 10
  );

  // Snap closest label for current rateMultiplier reference line
  const closestMultiplierLabel = sensitivityData.reduce((best, pt) =>
    Math.abs(pt.multiplier - rateMultiplier) < Math.abs(best.multiplier - rateMultiplier)
      ? pt
      : best
  , sensitivityData[0])?.label;

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation + Export Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm print:hidden">
        <div className="inline-flex rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setSectionTab('network')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-extrabold transition ${
              sectionTab === 'network'
                ? 'bg-[#0F172A] text-white shadow-sm'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            <Activity className="h-3.5 w-3.5 text-[#06B6D4]" />
            Network-Wide Intelligence
          </button>
          <button
            type="button"
            onClick={() => setSectionTab('corridor')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-extrabold transition ${
              sectionTab === 'corridor'
                ? 'bg-[#0F172A] text-white shadow-sm'
                : 'text-slate-600 hover:text-[#0F172A]'
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5 text-[#C8102E]" />
            Active Corridor &amp; Poisson Trace
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportNetworkCsv}
            disabled={!networkIntel}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A] hover:border-[#06B6D4] hover:bg-cyan-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#06B6D4]" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5 text-[#06B6D4]" />
            Print / Save PDF Report
          </button>
        </div>
      </div>

      {/* MODULE 5: NETWORK-WIDE INTELLIGENCE DASHBOARD */}
      {sectionTab === 'network' && networkIntel && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm print:hidden">
            <select
              value={filterHospital}
              onChange={(e) => setFilterHospital(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A]"
            >
              <option value="ALL">All 5 Facilities</option>
              {hospitals.map((h) => (
                <option key={h.hospital_id} value={h.hospital_id}>
                  {h.short_name || h.name}
                </option>
              ))}
            </select>
            <select
              value={filterDays}
              onChange={(e) => setFilterDays(Number(e.target.value))}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold text-[#0F172A]"
            >
              <option value={7}>Last 7 Days</option>
              <option value={14}>Last 14 Days</option>
              <option value={30}>Last 30 Days</option>
              <option value={90}>Last 90 Days</option>
            </select>
            <select
              value={filterBloodGroup}
              onChange={(e) => setFilterBloodGroup(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold text-[#0F172A]"
            >
              <option value="All">All Blood Groups</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
            <select
              value={filterComponent}
              onChange={(e) => setFilterComponent(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A]"
            >
              <option value="All">All Components</option>
              <option value="SDP">SDP (250mL)</option>
              <option value="RDP">RDP (50mL)</option>
            </select>
          </div>

          {/* Explicit Provenance Separation Bar */}
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3 text-[11px]">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2">
              <span className="font-bold uppercase text-slate-500">Historical Observations: </span>
              <span className="text-slate-700">{networkIntel.provenance_separation.historical_observations}</span>
            </div>
            <div className="rounded-xl border border-cyan-200 bg-cyan-50/70 px-3.5 py-2">
              <span className="font-bold uppercase text-cyan-800">Current Inventory: </span>
              <span className="text-cyan-950">{networkIntel.provenance_separation.current_inventory}</span>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2">
              <span className="font-bold uppercase text-amber-800">Forecast Projections: </span>
              <span className="text-amber-950">{networkIntel.provenance_separation.forecast_projections}</span>
            </div>
          </div>

          {/* Comprehensive Network KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'Facilities', value: networkIntel.kpis.participating_facilities, sub: 'Hyderabad reference' },
              { label: 'Recorded Stock', value: `${networkIntel.kpis.total_recorded_inventory}u`, sub: 'Filtered inventory' },
              { label: 'Approaching Expiry', value: networkIntel.kpis.approaching_expiry_24h, sub: '≤24h (not wastage)', tone: 'text-[#D97706]' },
              { label: 'Confirmed Wastage', value: networkIntel.kpis.actual_recorded_wastage, sub: 'Authorised disposals', tone: 'text-[#C8102E]' },
              { label: 'Shortage Alerts', value: networkIntel.kpis.identified_shortage_events, sub: '24h expected deficit', tone: 'text-[#C8102E]' },
              { label: 'Utilisation', value: `${networkIntel.kpis.inventory_utilisation_pct}%`, sub: `Transfers: ${networkIntel.kpis.completed_transfers}/${networkIntel.kpis.transfer_recommendations}`, tone: 'text-[#16A34A]' },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{k.label}</div>
                <div className={`mt-1 font-mono text-xl font-extrabold tabular-nums ${k.tone || 'text-[#0F172A]'}`}>
                  {k.value}
                </div>
                <div className="text-[10px] text-slate-500">{k.sub}</div>
              </div>
            ))}
          </div>

          {/* Transfer Activity Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: 'Recommendations', val: networkIntel.kpis.transfer_recommendations },
              { label: 'Approved Transfers', val: networkIntel.kpis.approved_transfers },
              { label: 'Completed Transfers', val: networkIntel.kpis.completed_transfers },
              { label: 'Rejected / Cancelled', val: networkIntel.kpis.rejected_transfers },
              { label: 'Avg Transfer ETA', val: `${networkIntel.kpis.avg_transfer_minutes} min` },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div className="text-[10px] font-bold uppercase text-slate-500">{item.label}</div>
                <div className="mt-0.5 font-mono text-sm font-extrabold text-[#0F172A]">{item.val}</div>
              </div>
            ))}
          </div>

          {/* Network Intelligence Charts Grid */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {/* Supply vs Historical Demand */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                Historical Daily Demand vs. Current Supply Reference ({filterDays}d)
              </h3>
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={networkIntel.historical_supply_vs_demand} margin={{ top: 8, right: 14, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="date" tick={{ fill: '#64748B', fontSize: 10 }} interval="preserveStartEnd" />
                    <YAxis tick={{ fill: '#64748B', fontSize: 10 }} width={36} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line type="monotone" dataKey="observed_demand" name="Historical Observed Demand" stroke="#C8102E" strokeWidth={2.5} dot={{ r: 2 }} />
                    <Line type="monotone" dataKey="current_supply_ref" name="Current Supply Snapshot" stroke="#06B6D4" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Hospital-Wise Inventory vs 24h Forecast Demand */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                Hospital-Wise Inventory vs. Predicted 24h Demand
              </h3>
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={networkIntel.hospital_distribution} margin={{ top: 8, right: 14, left: -12, bottom: 26 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="hospital_id"
                      tick={{ fill: '#0F172A', fontSize: 10, fontWeight: 600 }}
                      interval={0}
                      angle={-15}
                      textAnchor="end"
                      height={42}
                    />
                    <YAxis tick={{ fill: '#64748B', fontSize: 10 }} width={36} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="available_units" name="Available Units" fill="#0F172A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="predicted_24h_demand" name="Forecast 24h Demand" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="approaching_expiry_24h" name="Approaching Expiry (≤24h)" fill="#D97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Inventory by Blood Group */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                Current Inventory by ABO/Rh Blood Group
              </h3>
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={networkIntel.inventory_by_blood_group} margin={{ top: 8, right: 14, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="blood_group" tick={{ fill: '#0F172A', fontSize: 10, fontWeight: 700 }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fill: '#64748B', fontSize: 10 }} width={36} />
                    <Tooltip />
                    <Bar dataKey="units" name="Units" fill="#C8102E" radius={[5, 5, 0, 0]} maxBarSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Expiry Horizon Distribution */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
                Shelf-Life &amp; Expiry Horizon Distribution (Hours Remaining)
              </h3>
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={networkIntel.expiry_trend_buckets} margin={{ top: 8, right: 14, left: -12, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fill: '#0F172A', fontSize: 10, fontWeight: 600 }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fill: '#64748B', fontSize: 10 }} width={36} />
                    <Tooltip />
                    <Bar dataKey="units" name="Platelet Units" fill="#D97706" radius={[5, 5, 0, 0]} maxBarSize={48} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* PRESERVED CORRIDOR RISK & POISSON TRACE SECTION */}
      {sectionTab === 'corridor' && (
      <>
      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* Before / After Stockout Grouped Bar Chart */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
                <BarChart3 className="h-4 w-4 text-[#06B6D4]" />
                Before vs After Transfer Stockout Risk
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {evaluation.origin_name} ({formatUnitsPer12h(origin.effective_lambda_12h)}) →{' '}
                {evaluation.destination_name} ({formatUnitsPer12h(destination.effective_lambda_12h)})
              </p>
            </div>
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-xs font-bold text-[#D97706]">
              Ceiling: {ceilingPct}%
            </span>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 20, right: 20, left: 0, bottom: 8 }} barGap={12}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="shortName"
                  tick={{ fill: '#0F172A', fontSize: 12, fontWeight: 600 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, barMax]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<CustomBarTooltip />} cursor={{ fill: '#F1F5F9' }} />
                <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 600, paddingTop: '8px' }} />
                <ReferenceLine
                  y={ceilingPct}
                  stroke="#D97706"
                  strokeDasharray="6 4"
                  strokeWidth={2}
                  label={{
                    value: `Risk Ceiling (${ceilingPct}%)`,
                    position: 'insideTopRight',
                    fill: '#B45309',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                />
                <Bar dataKey="before" name="Before Transfer (%)" fill="#0F172A" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  <LabelList
                    dataKey="before"
                    position="top"
                    formatter={(v) => `${v}%`}
                    style={{ fill: '#0F172A', fontSize: 11, fontWeight: 700 }}
                  />
                </Bar>
                <Bar
                  dataKey="after"
                  name="After Transfer (%)"
                  fill={
                    plateletflow_verdict === 'KEEP'
                      ? '#C8102E'
                      : plateletflow_verdict === 'PRIORITIZE'
                      ? '#D97706'
                      : '#06B6D4'
                  }
                  radius={[6, 6, 0, 0]}
                  maxBarSize={56}
                >
                  <LabelList
                    dataKey="after"
                    position="top"
                    formatter={(v) => `${v}%`}
                    style={{ fill: '#0F172A', fontSize: 11, fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Demand Surge Sensitivity LineChart (0.5x -> 2.5x) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
                <TrendingUp className="h-4 w-4 text-[#C8102E]" />
                Demand Surge Sensitivity (0.5x → 2.5x)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Exact Poisson stockout trajectory across trauma surge regimes vs active {ceilingPct}% risk ceiling
              </p>
            </div>
            <span className="rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 font-mono text-xs font-bold text-cyan-900">
              Active: {rateMultiplier.toFixed(2)}x
            </span>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={sensitivityData} margin={{ top: 18, right: 20, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748B', fontSize: 11, fontWeight: 600 }}
                  interval={1}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: '#64748B', fontSize: 11 }}
                />
                <Tooltip content={<CustomLineTooltip />} />
                <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 600, paddingTop: '8px' }} />
                <ReferenceLine
                  y={ceilingPct}
                  stroke="#D97706"
                  strokeDasharray="6 4"
                  strokeWidth={2}
                  label={{
                    value: `Risk Ceiling (${ceilingPct}%)`,
                    position: 'insideTopRight',
                    fill: '#B45309',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                />
                {closestMultiplierLabel && (
                  <ReferenceLine
                    x={closestMultiplierLabel}
                    stroke="#06B6D4"
                    strokeDasharray="3 3"
                    strokeWidth={1.5}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="originAfter"
                  name="Origin After Transfer (%)"
                  stroke="#C8102E"
                  strokeWidth={3}
                  dot={{ r: 2.5 }}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="originBefore"
                  name="Origin Before (%)"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="destBefore"
                  name="Dest Before (%)"
                  stroke="#06B6D4"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="destAfter"
                  name="Dest After Transfer (%)"
                  stroke="#16A34A"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* 7-Step Exact Poisson Reasoning Trace */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              <FileCode2 className="h-4 w-4 text-[#06B6D4]" />
              7-Step Exact Poisson Reasoning Trace
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Full mathematical audit from scikit-learn PoissonRegressor forecast to{' '}
              <code className="font-mono text-[#0F172A]">scipy.stats.poisson</code> verdict
            </p>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700">
              Origin: <strong>{formatUnitsPer12h(origin.effective_lambda_12h)}</strong>{' '}
              <span className="font-mono text-[11px] text-slate-500">
                (λ = {origin.effective_lambda_12h.toFixed(2)})
              </span>
            </span>
            <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700">
              Dest: <strong>{formatUnitsPer12h(destination.effective_lambda_12h)}</strong>{' '}
              <span className="font-mono text-[11px] text-slate-500">
                (λ = {destination.effective_lambda_12h.toFixed(2)})
              </span>
            </span>
            <span className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 font-mono text-[11px] font-bold text-[#B45309]">
              Ceiling: {constraints.risk_ceiling_pct.toFixed(0)}%
            </span>
          </div>
        </div>

        <ol className="space-y-2 text-xs leading-relaxed text-slate-700">
          {(reasoning_trace || []).map((step, idx) => {
            const isFinal = idx === reasoning_trace.length - 1;
            return (
              <li
                key={idx}
                className={`flex items-start gap-3 rounded-xl border px-3.5 py-2.5 ${
                  isFinal
                    ? 'border-cyan-200 bg-cyan-50/70 font-semibold text-[#0F172A]'
                    : 'border-slate-100 bg-slate-50/70'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                    isFinal ? 'bg-[#0F172A] text-white' : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {idx + 1}
                </span>
                <span>{step}</span>
              </li>
            );
          })}
        </ol>
      </section>
      </>
      )}
    </div>
  );
}
