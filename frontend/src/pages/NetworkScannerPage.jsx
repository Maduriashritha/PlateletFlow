import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  GitBranch,
  Map,
  MapPin,
  Radar,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import BloodGroupFilterBar from '../components/BloodGroupFilterBar';
import HyderabadRouteMap from '../components/HyderabadRouteMap';

function formatUnitsPer12h(lambdaVal) {
  const num = Number(lambdaVal);
  if (!Number.isFinite(num)) return '—';
  const text = num >= 1 ? num.toFixed(1) : num.toFixed(2);
  return `~${text} units / 12h`;
}

export default function NetworkScannerPage() {
  const navigate = useNavigate();
  const {
    hospitals: allHospitals,
    units,
    selectedBloodGroup,
    setSelectedBloodGroup,
    originId,
    destinationId,
    handleChangeOrigin,
    handleChangeDestination,
    evaluation,
    primaryOsrmRoute,
    rerouteOsrmRoute,
    loadingOsrm,
    userLocation,
    userRoutes,
    detectingLocation,
    requestUserLocation,
    networkScan,
    networkScanLoading,
    refreshNetworkScan,
    oawDiscovery,
    riskCeiling,
    rateMultiplier,
    openPairInDispatch,
    inspectPairInCommand,
  } = usePlateletFlow();

  const [filter, setFilter] = useState('ALL');

  const pairs = networkScan?.pairs || [];
  const scanHospitals = networkScan?.hospitals || [];
  const summary = networkScan?.summary;

  // Mutually exclusive, additive corridor counts summing strictly to total_pairs (20):
  // total_pairs = directTransferCount + rerouteCount + pureKeepCount
  // (where totalOriginVetoCount = rerouteCount + pureKeepCount)
  const directTransferCount = summary?.transfer_count ?? pairs.filter((p) => p.plateletflow_verdict === 'TRANSFER').length;
  const rerouteCount = summary?.reroute_count ?? pairs.filter((p) => p.network_verdict === 'REROUTE').length;
  const totalVetoCount = summary?.keep_count ?? pairs.filter((p) => p.plateletflow_verdict === 'KEEP').length;
  const pureKeepCount = Math.max(0, totalVetoCount - rerouteCount);

  const filteredPairs = useMemo(() => {
    if (filter === 'TRANSFER') return pairs.filter((p) => p.plateletflow_verdict === 'TRANSFER');
    if (filter === 'REROUTE') return pairs.filter((p) => p.network_verdict === 'REROUTE');
    if (filter === 'PURE_KEEP') return pairs.filter((p) => p.plateletflow_verdict === 'KEEP' && p.network_verdict !== 'REROUTE');
    if (filter === 'KEEP') return pairs.filter((p) => p.plateletflow_verdict === 'KEEP');
    if (filter === 'DIVERGED') return pairs.filter((p) => p.diverged);
    return pairs;
  }, [pairs, filter]);

  const handleOpenRouteMap = (pair) => {
    openPairInDispatch(pair);
    navigate('/dispatch');
  };

  const handleInspect = (pair) => {
    inspectPairInCommand(pair);
    navigate('/');
  };

  return (
    <div className="space-y-5">
      {/* Top Scanner Summary Bar */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F172A] text-[#06B6D4]">
            <Radar className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              5-Center Hyderabad All-Pairs Network Scanner
            </h3>
            <p className="text-xs text-slate-500">
              Evaluated all {summary?.total_pairs ?? 20} unique directed corridors ({directTransferCount} Direct TRANSFER + {rerouteCount} Vetoed → REROUTE + {pureKeepCount} Pure KEEP = {directTransferCount + rerouteCount + pureKeepCount}; {totalVetoCount} total origin vetoes) at{' '}
              <strong className="font-mono text-[#0F172A]">
                {Math.round(riskCeiling * 100)}% risk ceiling
              </strong>{' '}
              &amp;{' '}
              <strong className="font-mono text-[#0F172A]">{rateMultiplier.toFixed(2)}x demand</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold ${
              oawDiscovery?.partnerStatus === 'verified'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : oawDiscovery?.partnerStatus === 'configured' || oawDiscovery?.partnerStatus === 'checking'
                ? 'border-slate-200 bg-slate-50 text-slate-600'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            Partner Peer:{' '}
            {oawDiscovery?.partnerStatus === 'verified'
              ? 'Verified'
              : oawDiscovery?.partnerStatus === 'reachable'
              ? 'Reachable'
              : oawDiscovery?.partnerStatus === 'configured'
              ? 'Configured'
              : oawDiscovery?.partnerStatus === 'checking'
              ? 'Checking…'
              : 'Unavailable'}
          </span>
          {summary && (
            <>
              <span className="rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1 font-mono text-xs font-extrabold text-cyan-900">
                {directTransferCount} Direct TRANSFER
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-xs font-extrabold text-[#16A34A]">
                {rerouteCount} Vetoed → REROUTE
              </span>
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 font-mono text-xs font-extrabold text-[#D97706]">
                {pureKeepCount} Pure KEEP
              </span>
            </>
          )}
          <button
            type="button"
            onClick={() => refreshNetworkScan(riskCeiling, rateMultiplier)}
            disabled={networkScanLoading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#06B6D4] ${networkScanLoading ? 'animate-spin' : ''}`} />
            Re-Scan
          </button>
        </div>
      </section>

      {/* Blood Group Filter Bar syncing Map Compatible Donor Highlights */}
      <BloodGroupFilterBar
        selectedBloodGroup={selectedBloodGroup}
        onSelectBloodGroup={setSelectedBloodGroup}
        units={units}
        compact
      />

      {/* Real Interactive Hyderabad Map (Replaces any abstract network graph!) */}
      <HyderabadRouteMap
        hospitals={allHospitals}
        originId={originId}
        destinationId={destinationId}
        evaluation={evaluation}
        primaryOsrmRoute={primaryOsrmRoute}
        rerouteOsrmRoute={rerouteOsrmRoute}
        loadingOsrm={loadingOsrm}
        userLocation={userLocation}
        userRoutes={userRoutes}
        detectingLocation={detectingLocation}
        onUseMyLocation={requestUserLocation}
        onSelectOrigin={handleChangeOrigin}
        onSelectDestination={handleChangeDestination}
        selectedBloodGroup={selectedBloodGroup}
        heightClass="h-[360px]"
      />

      {/* 5 Real Hyderabad Blood Center Status Cards */}
      <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {scanHospitals.map((h) => {
          const urgentExpiry = h.soonest_expiry_hours != null && h.soonest_expiry_hours <= 24;
          const gpsRoute = userRoutes[h.hospital_id];
          return (
            <article
              key={h.hospital_id}
              className={`rounded-2xl border bg-white p-4 shadow-sm ${
                h.exceeds_risk_ceiling ? 'border-rose-300 ring-1 ring-rose-200' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#06B6D4]">
                    {h.hospital_id}
                  </span>
                  <h4 className="mt-0.5 truncate text-xs font-extrabold text-[#0F172A]" title={h.name}>
                    {h.short_name || h.name}
                  </h4>
                  <p className="mt-0.5 truncate text-[10px] text-slate-500">{h.tier}</p>
                </div>
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#0F172A]">
                  <Building2 className="h-3.5 w-3.5" />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5">
                <div>
                  <div className="text-[9px] font-bold uppercase text-slate-400">Stock</div>
                  <div className="font-mono text-sm font-extrabold tabular-nums text-[#0F172A]">
                    {h.current_units}u
                  </div>
                </div>
                <div>
                  <div className="text-[9px] font-bold uppercase text-slate-400">12h Risk</div>
                  <div
                    className={`font-mono text-sm font-extrabold tabular-nums ${
                      h.exceeds_risk_ceiling
                        ? 'text-[#C8102E]'
                        : h.current_stockout_risk_pct >= 15
                        ? 'text-[#D97706]'
                        : 'text-[#16A34A]'
                    }`}
                  >
                    {h.current_stockout_risk_pct.toFixed(1)}%
                  </div>
                </div>
              </div>

              <div className="mt-2 space-y-1 text-[10px] text-slate-600">
                <div className="flex items-center justify-between">
                  <span>{formatUnitsPer12h(h.effective_lambda_12h)}</span>
                  {h.soonest_expiry_hours != null && (
                    <span
                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                        urgentExpiry ? 'bg-amber-100 text-[#B45309]' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <Clock className="h-2.5 w-2.5" />
                      {h.soonest_expiry_hours}h
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 pt-1">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                    <Activity className="h-3 w-3 text-[#06B6D4]" />
                    Fragility: <strong className="text-[#0F172A]">{h.fragility_score ?? '—'}</strong>
                  </span>
                  {gpsRoute && (
                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-blue-700">
                      <MapPin className="h-2.5 w-2.5" />
                      {gpsRoute.distanceKm}km · {Math.round(gpsRoute.durationMinutes)}m
                    </span>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </section>

      {/* Ranked Table of Safe (TRANSFER) vs REROUTE vs Vetoed (KEEP) Pairs */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              Ranked Hyderabad Transfer Corridors (20 Pairs)
            </h3>
            <p className="text-xs text-slate-500">
              Sorted by PlateletFlow approval and net system stockout risk reduction
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter corridors">
            {[
              { id: 'ALL', label: `All (${pairs.length})` },
              { id: 'TRANSFER', label: `Direct TRANSFER (${directTransferCount})` },
              { id: 'REROUTE', label: `Vetoed → REROUTE (${rerouteCount})` },
              { id: 'PURE_KEEP', label: `Pure KEEP (${pureKeepCount})` },
              { id: 'KEEP', label: `All Origin Vetoes (${totalVetoCount})` },
              { id: 'DIVERGED', label: `Divergent (${summary?.divergent_count ?? 0})` },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                  filter === chip.id
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2.5">#</th>
                <th className="px-3 py-2.5">Corridor</th>
                <th className="px-3 py-2.5">Unit</th>
                <th className="px-3 py-2.5">Origin Risk</th>
                <th className="px-3 py-2.5">Dest Risk</th>
                <th className="px-3 py-2.5">Net Δ</th>
                <th className="px-3 py-2.5">Decision</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredPairs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    {networkScanLoading
                      ? 'Scanning all 20 Hyderabad blood-bank corridors…'
                      : 'No corridors match the active filter.'}
                  </td>
                </tr>
              ) : (
                filteredPairs.map((pair, idx) => {
                  const isSafe = pair.plateletflow_verdict === 'TRANSFER';
                  const hasReroute = pair.network_verdict === 'REROUTE' && pair.reroute_alternative;
                  return (
                    <tr
                      key={pair.pair_id}
                      className={isSafe ? 'bg-cyan-50/25 hover:bg-cyan-50/50' : 'hover:bg-slate-50/80'}
                    >
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex items-center gap-1 font-extrabold text-[#0F172A]">
                          <span>{pair.origin_id}</span>
                          <ArrowRight className="h-3 w-3 text-slate-400" />
                          <span>{pair.destination_id}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                          {pair.origin_units}u→{pair.destination_units}u · ~{Math.round(pair.transit_minutes ?? pair.transit_hours * 60)}m drive
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px]">
                        <span className="font-bold text-[#0F172A]">{pair.selected_unit.unit_id}</span>
                        <span className="ml-1 rounded bg-slate-100 px-1 py-0.5 text-[10px] font-bold">
                          {pair.selected_unit.abo_type}
                        </span>
                        <div className="text-[10px] text-slate-500">
                          {pair.selected_unit.hours_to_expiry}h left
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums">
                        <div className="font-bold text-[#0F172A]">
                          {pair.origin_risk_before_pct.toFixed(1)}%→{pair.origin_risk_after_pct.toFixed(1)}%
                        </div>
                        <div className="text-[10px] font-bold text-[#C8102E]">
                          +{pair.origin_risk_rise_points.toFixed(1)} pts
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] tabular-nums">
                        <div className="font-bold text-[#0F172A]">
                          {pair.dest_risk_before_pct.toFixed(1)}%→{pair.dest_risk_after_pct.toFixed(1)}%
                        </div>
                        <div className="text-[10px] font-bold text-[#16A34A]">
                          -{pair.dest_risk_drop_points.toFixed(1)} pts
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] font-extrabold tabular-nums">
                        <span
                          className={
                            pair.net_system_risk_delta_points <= 0
                              ? 'text-[#16A34A]'
                              : 'text-[#C8102E]'
                          }
                        >
                          {pair.net_system_risk_delta_points > 0 ? '+' : ''}
                          {pair.net_system_risk_delta_points.toFixed(1)} pts
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex flex-col items-start gap-0.5">
                          {isSafe ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#06B6D4] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#0F172A]">
                              <CheckCircle2 className="h-3 w-3" />
                              TRANSFER
                            </span>
                          ) : hasReroute ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#16A34A] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                              <GitBranch className="h-3 w-3" />
                              REROUTE ({pair.reroute_alternative.donor_id})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#D97706] px-2 py-0.5 font-mono text-[10px] font-extrabold text-white">
                              <ShieldAlert className="h-3 w-3" />
                              KEEP
                            </span>
                          )}
                          <span className="font-mono text-[9px] text-slate-400">
                            Base: {pair.baseline_verdict}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleInspect(pair)}
                            title="Inspect in Command Center"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 transition hover:border-[#0F172A] hover:text-[#0F172A]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenRouteMap(pair)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold text-white shadow-sm transition ${
                              isSafe
                                ? 'bg-[#06B6D4] text-[#0F172A] hover:bg-cyan-400'
                                : 'bg-[#0F172A] hover:bg-slate-800'
                            }`}
                          >
                            <Map className="h-3.5 w-3.5" />
                            Open Route Map
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
