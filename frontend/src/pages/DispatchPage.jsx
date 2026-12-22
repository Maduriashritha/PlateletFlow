import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Crosshair, GitBranch, MapPin, Navigation, Siren } from 'lucide-react';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import BloodGroupFilterBar from '../components/BloodGroupFilterBar';
import HyderabadRouteMap from '../components/HyderabadRouteMap';

export default function DispatchPage() {
  const navigate = useNavigate();
  const {
    hospitals,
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
    handleToggleEmergency,
    confirmedEmergency,
    handleApproveReroute,
  } = usePlateletFlow();

  const rerouteAlt = evaluation?.reroute_alternative;

  return (
    <div className="space-y-4">
      {/* Action / Quick Corridor Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-sm sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-extrabold text-[#0F172A]">
            {evaluation?.origin_name || originId} → {evaluation?.destination_name || destinationId}
          </span>
          {primaryOsrmRoute && (
            <span className="rounded-full border border-cyan-200 bg-cyan-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-cyan-900">
              {primaryOsrmRoute.distanceKm} km · {Math.round(primaryOsrmRoute.durationMinutes)} min OSRM drive
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rerouteAlt && (
            <button
              type="button"
              onClick={handleApproveReroute}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-emerald-700"
            >
              <GitBranch className="h-3.5 w-3.5" />
              Switch to Safe REROUTE ({rerouteAlt.donor_id})
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleEmergency}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-extrabold transition ${
              confirmedEmergency
                ? 'bg-[#C8102E] text-white'
                : 'border border-rose-200 bg-rose-50 text-[#C8102E] hover:bg-rose-100'
            }`}
          >
            <Siren className="h-3.5 w-3.5" />
            {confirmedEmergency ? 'Emergency ON (PRIORITIZE)' : 'Toggle Emergency'}
          </button>
          <button
            type="button"
            onClick={() => navigate('/network')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-[#0F172A] hover:bg-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Network Scanner
          </button>
        </div>
      </div>

      {/* Blood Group Compatibility Filter Bar above Full-Screen Map */}
      <BloodGroupFilterBar
        selectedBloodGroup={selectedBloodGroup}
        onSelectBloodGroup={setSelectedBloodGroup}
        units={units}
        compact
      />

      {/* Dedicated Full-Screen Real Hyderabad Route Map (NO Fake Animated Ambulance!) */}
      <HyderabadRouteMap
        hospitals={hospitals}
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
        heightClass="h-[calc(100vh-24rem)] min-h-[420px]"
      />

      {/* Real Driving Distance & ETA Matrix from User's GPS Pin to all 5 Hyderabad Blood Centers */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#0F172A]">
              <Crosshair className="h-4 w-4 text-blue-600" />
              Real OSRM Driving Distance &amp; ETA from Your GPS Pin to All 5 Hyderabad Blood Centers
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {userLocation
                ? `${userLocation.label} (${userLocation.lat.toFixed(4)}, ${userLocation.lng.toFixed(4)})`
                : 'Detecting device location…'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => requestUserLocation({ selectNearestAsOrigin: false })}
            disabled={detectingLocation}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-bold text-cyan-900 hover:bg-cyan-100"
          >
            <Navigation className="h-3.5 w-3.5" />
            Refresh GPS ETAs
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {hospitals.map((h) => {
            const route = userRoutes[h.hospital_id];
            return (
              <div
                key={h.hospital_id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] font-extrabold text-[#06B6D4]">
                    {h.hospital_id}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">{h.current_units}u stock</span>
                </div>
                <div className="mt-0.5 truncate font-extrabold text-[#0F172A]">
                  {h.short_name || h.name}
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[10px] text-slate-500">
                  <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                  <span className="truncate">{h.area.split(',')[0]}</span>
                </div>
                <div className="mt-2 border-t border-slate-200 pt-1.5 font-mono text-xs font-extrabold tabular-nums text-[#0F172A]">
                  {route ? (
                    <>
                      {route.distanceKm} km ·{' '}
                      <span className="text-blue-700">{Math.round(route.durationMinutes)} min</span>
                    </>
                  ) : (
                    <span className="text-slate-400">Calculating…</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
