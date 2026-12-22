import React, { useEffect, useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import {
  Clock,
  Crosshair,
  GitBranch,
  Info,
  MapPin,
  Navigation,
  Route,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

// Decision state polyline colors
const ROUTE_COLORS = {
  TRANSFER: '#06B6D4',    // Blue / Cyan
  KEEP: '#D97706',        // Amber / Orange (Origin Veto)
  REROUTE: '#16A34A',     // Emerald Green (Safe Alternative)
  PRIORITIZE: '#C8102E',  // Red / Crimson (Emergency)
};

function createHospitalPinIcon({ code, role, units, verdict, bloodGroupFilter }) {
  const hasCompatStock = units > 0;
  let bg = hasCompatStock ? '#334155' : '#94A3B8';
  let ring = hasCompatStock ? 'rgba(22,163,74,0.32)' : 'rgba(148,163,184,0.22)';
  let size = 34;
  let badgeText = code;

  if (role === 'origin') {
    bg = verdict === 'KEEP' ? '#D97706' : '#0F172A';
    ring = verdict === 'KEEP' ? 'rgba(217,119,6,0.35)' : 'rgba(15,23,42,0.34)';
    size = 40;
    badgeText = 'ORG';
  } else if (role === 'destination') {
    if (verdict === 'PRIORITIZE') {
      bg = '#C8102E';
      ring = 'rgba(200,16,46,0.38)';
    } else if (verdict === 'TRANSFER') {
      bg = '#06B6D4';
      ring = 'rgba(6,182,212,0.38)';
    } else {
      bg = '#0F172A';
      ring = 'rgba(15,23,42,0.32)';
    }
    size = 40;
    badgeText = 'DST';
  } else if (role === 'reroute') {
    bg = '#16A34A';
    ring = 'rgba(22,163,74,0.42)';
    size = 40;
    badgeText = 'ALT';
  } else if (bloodGroupFilter && bloodGroupFilter !== 'All' && hasCompatStock) {
    // Highlight compatible donor centers when a specific blood group filter is active
    bg = '#16A34A';
    ring = 'rgba(22,163,74,0.40)';
    size = 36;
  }

  const unitLabel =
    bloodGroupFilter && bloodGroupFilter !== 'All'
      ? `${code} · ${units}u ${bloodGroupFilter}`
      : `${code} · ${units}u`;

  return L.divIcon({
    className: 'pf-leaflet-icon',
    iconSize: [112, size + 24],
    iconAnchor: [56, size / 2 + 4],
    popupAnchor: [0, -(size / 2)],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;opacity:${hasCompatStock || role ? 1 : 0.6};">
        <div style="
          width:${size}px;height:${size}px;border-radius:9999px;
          background:${bg};border:3px solid #FFFFFF;
          box-shadow:0 4px 12px rgba(15,23,42,0.32),0 0 0 4px ${ring};
          display:flex;align-items:center;justify-content:center;
          color:#FFFFFF;font-weight:800;font-size:10px;
          font-family:Inter,sans-serif;letter-spacing:0.03em;
        ">${badgeText}</div>
        <div style="
          margin-top:3px;padding:1px 7px;border-radius:9999px;
          background:#0F172A;color:#F8FAFC;border:1px solid rgba(255,255,255,0.28);
          font-family:'JetBrains Mono',monospace;font-size:9px;font-weight:700;
          white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.25);
        ">${unitLabel}</div>
      </div>
    `,
  });
}

function createUserGpsIcon(isFallback) {
  const color = isFallback ? '#6366F1' : '#2563EB';
  const label = isFallback ? 'SNIST / Fallback' : 'Your Device GPS';
  return L.divIcon({
    className: 'pf-leaflet-icon',
    iconSize: [120, 48],
    iconAnchor: [60, 18],
    popupAnchor: [0, -18],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div style="
          width:22px;height:22px;border-radius:9999px;
          background:${color};border:3px solid #FFFFFF;
          box-shadow:0 0 0 6px rgba(37,99,235,0.28),0 3px 10px rgba(15,23,42,0.35);
        "></div>
        <div style="
          margin-top:4px;padding:1px 7px;border-radius:9999px;
          background:${color};color:#FFFFFF;
          font-family:Inter,sans-serif;font-size:9px;font-weight:800;
          white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.25);
        ">${label}</div>
      </div>
    `,
  });
}

function FitHyderabadBounds({ hospitals, primaryCoords, rerouteCoords, userLocation }) {
  const map = useMap();

  useEffect(() => {
    const pts = [];
    (hospitals || []).forEach((h) => pts.push([h.lat, h.lng]));
    (primaryCoords || []).forEach((p) => pts.push(p));
    (rerouteCoords || []).forEach((p) => pts.push(p));
    // Include userLocation only if within ~40km of Hyderabad center so map stays crisp on Hyderabad
    if (
      userLocation &&
      Math.abs(userLocation.lat - 17.41) < 0.35 &&
      Math.abs(userLocation.lng - 78.48) < 0.35
    ) {
      pts.push([userLocation.lat, userLocation.lng]);
    }
    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [46, 46], maxZoom: 14 });
    }
  }, [hospitals, primaryCoords, rerouteCoords, userLocation, map]);

  return null;
}

export default function HyderabadRouteMap({
  hospitals = [],
  originId,
  destinationId,
  evaluation,
  primaryOsrmRoute,
  rerouteOsrmRoute,
  loadingOsrm,
  userLocation,
  userRoutes = {},
  detectingLocation,
  onUseMyLocation,
  onSelectOrigin,
  onSelectDestination,
  selectedBloodGroup = 'All',
  heightClass = 'h-[470px]',
  showHeader = true,
}) {
  const originHospital = useMemo(
    () => hospitals.find((h) => h.hospital_id === originId) || null,
    [hospitals, originId]
  );
  const destHospital = useMemo(
    () => hospitals.find((h) => h.hospital_id === destinationId) || null,
    [hospitals, destinationId]
  );

  const rerouteAlt = evaluation?.reroute_alternative || null;
  const primaryVerdict = evaluation?.plateletflow_verdict || 'KEEP';
  const primaryColor = ROUTE_COLORS[primaryVerdict] || ROUTE_COLORS.KEEP;

  const primaryCoords = useMemo(() => {
    if (primaryOsrmRoute?.coords?.length >= 2) return primaryOsrmRoute.coords;
    if (originHospital && destHospital) {
      return [
        [originHospital.lat, originHospital.lng],
        [destHospital.lat, destHospital.lng],
      ];
    }
    return [];
  }, [primaryOsrmRoute, originHospital, destHospital]);

  const rerouteCoords = useMemo(() => {
    if (!rerouteAlt || !destHospital) return [];
    if (rerouteOsrmRoute?.coords?.length >= 2) return rerouteOsrmRoute.coords;
    return [
      [rerouteAlt.lat, rerouteAlt.lng],
      [destHospital.lat, destHospital.lng],
    ];
  }, [rerouteOsrmRoute, rerouteAlt, destHospital]);

  const userGpsIcon = useMemo(
    () => createUserGpsIcon(Boolean(userLocation?.isFallback)),
    [userLocation?.isFallback]
  );

  const lockup = evaluation?.in_transit_lockup;
  const userToOrigin = originId ? userRoutes[originId] : null;
  const userToDest = destinationId ? userRoutes[destinationId] : null;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Top Map Header + Geolocation Button + Decision Color Legend */}
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-[#0F172A] px-4 py-3.5 text-white sm:px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#06B6D4]/20 text-[#06B6D4] ring-1 ring-[#06B6D4]/30">
              <Route className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-extrabold tracking-tight">
                  Hyderabad Real-Road Blood Network Map (OSRM)
                </h3>
                <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                  {primaryOsrmRoute?.source === 'osrm'
                    ? 'Live OSRM Road Routing'
                    : loadingOsrm
                    ? 'Querying OSRM…'
                    : 'Haversine Offline Fallback'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                5 real Hyderabad blood centers · Real road km &amp; driving ETAs · Static decision corridors
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {userLocation?.isFallback && (
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-semibold text-indigo-200">
                <MapPin className="h-3 w-3" />
                Fallback GPS: SNIST Ghatkesar / Secunderabad
              </span>
            )}
            <button
              type="button"
              onClick={() => onUseMyLocation?.({ selectNearestAsOrigin: false })}
              disabled={detectingLocation}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-bold text-cyan-200 transition hover:bg-cyan-500/25 disabled:opacity-50"
            >
              <Crosshair className={`h-3.5 w-3.5 ${detectingLocation ? 'animate-spin' : ''}`} />
              {detectingLocation ? 'Locating…' : 'Use My Location'}
            </button>
          </div>
        </div>
      )}

      {/* Decision Color Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-600 sm:px-5">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-5 rounded-full bg-[#06B6D4]" />
            TRANSFER (Safe)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-5 border-t-[3px] border-dashed border-[#D97706]" />
            KEEP (Origin Veto)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-5 rounded-full bg-[#16A34A]" />
            REROUTE (Safe Alt Donor)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-5 rounded-full bg-[#C8102E]" />
            PRIORITIZE (Emergency)
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-400">
          OpenStreetMap · Static Real Road Geometry
        </span>
      </div>

      {/* Interactive Leaflet Map (NO fake animated ambulance!) */}
      <div className={`relative w-full bg-slate-100 ${heightClass}`}>
        <MapContainer
          center={[17.412, 78.468]}
          zoom={12}
          scrollWheelZoom
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          <FitHyderabadBounds
            hospitals={hospitals}
            primaryCoords={primaryCoords}
            rerouteCoords={rerouteCoords}
            userLocation={userLocation}
          />

          {/* Primary Corridor Static Polyline (Origin -> Destination) */}
          {primaryCoords.length >= 2 && (
            <Polyline
              positions={primaryCoords}
              pathOptions={{
                color: primaryColor,
                weight: 5,
                opacity: 0.92,
                dashArray: primaryVerdict === 'KEEP' ? '10 8' : undefined,
              }}
            />
          )}

          {/* REROUTE Safe Alternative Donor -> Destination Static Polyline (Emerald Green) */}
          {rerouteCoords.length >= 2 && (
            <Polyline
              positions={rerouteCoords}
              pathOptions={{
                color: ROUTE_COLORS.REROUTE,
                weight: 5,
                opacity: 0.95,
              }}
            />
          )}

          {/* 5 Real Hyderabad Blood Center Pins */}
          {hospitals.map((h) => {
            const role =
              h.hospital_id === originId
                ? 'origin'
                : h.hospital_id === destinationId
                ? 'destination'
                : rerouteAlt?.donor_id === h.hospital_id
                ? 'reroute'
                : null;
            const userEta = userRoutes[h.hospital_id];

            return (
              <Marker
                key={`${h.hospital_id}-${role || 'idle'}-${primaryVerdict}-${selectedBloodGroup}-${h.current_units}`}
                position={[h.lat, h.lng]}
                icon={createHospitalPinIcon({
                  code: h.hospital_id,
                  role,
                  units: h.current_units,
                  verdict: primaryVerdict,
                  bloodGroupFilter: selectedBloodGroup,
                })}
                zIndexOffset={role ? 600 : 100}
              >
                <Popup>
                  <div className="min-w-[205px] space-y-1.5 text-xs">
                    <div className="font-extrabold text-[#0F172A]">{h.name}</div>
                    <div className="text-[11px] text-slate-500">{h.tier}</div>
                    <div className="flex justify-between border-t border-slate-100 pt-1 font-mono text-[11px]">
                      <span>
                        Stock: <strong>{h.current_units}u</strong>
                      </span>
                      <span>
                        λ: <strong>{h.ml_predicted_lambda_12h.toFixed(2)}</strong>/12h
                      </span>
                    </div>
                    {userEta && (
                      <div className="rounded bg-blue-50 px-2 py-1 font-mono text-[10px] font-semibold text-blue-800">
                        From GPS pin: {userEta.distanceKm} km · ~{Math.round(userEta.durationMinutes)} min drive
                      </div>
                    )}
                    {onSelectOrigin && onSelectDestination && (
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onSelectOrigin(h.hospital_id)}
                          disabled={h.hospital_id === originId}
                          className="flex-1 rounded bg-[#0F172A] px-2 py-1 text-[10px] font-bold text-white disabled:opacity-40"
                        >
                          Set Origin
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectDestination(h.hospital_id)}
                          disabled={h.hospital_id === destinationId}
                          className="flex-1 rounded bg-[#06B6D4] px-2 py-1 text-[10px] font-bold text-[#0F172A] disabled:opacity-40"
                        >
                          Set Dest
                        </button>
                      </div>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Live User Device GPS Pin (or SNIST Ghatkesar / Secunderabad Fallback Pin) */}
          {userLocation && (
            <Marker
              position={[userLocation.lat, userLocation.lng]}
              icon={userGpsIcon}
              zIndexOffset={900}
            >
              <Popup>
                <div className="text-xs">
                  <div className="font-extrabold text-[#0F172A]">{userLocation.label}</div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                    {userLocation.lat.toFixed(4)}, {userLocation.lng.toFixed(4)}
                  </div>
                  {userToOrigin && originHospital && (
                    <div className="mt-1 text-[11px] text-slate-700">
                      To {originHospital.short_name}:{' '}
                      <strong className="font-mono">
                        {userToOrigin.distanceKm} km (~{Math.round(userToOrigin.durationMinutes)} min)
                      </strong>
                    </div>
                  )}
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>
      </div>

      {/* Real Distance, OSRM Driving ETA & In-Transit Lockup Telemetry Panel */}
      <div className="space-y-3 border-t border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Primary Corridor OSRM Card */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Navigation className="h-3.5 w-3.5 text-[#0F172A]" />
                Primary Road Route
              </span>
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-white"
                style={{ backgroundColor: primaryColor }}
              >
                {primaryVerdict}
              </span>
            </div>
            <div className="mt-1 truncate text-xs font-extrabold text-[#0F172A]">
              {originHospital?.short_name || originId} → {destHospital?.short_name || destinationId}
            </div>
            <div className="mt-1.5 flex items-baseline gap-2 font-mono text-base font-extrabold tabular-nums text-[#0F172A]">
              <span>{primaryOsrmRoute ? `${primaryOsrmRoute.distanceKm} km` : '—'}</span>
              <span className="text-slate-300">·</span>
              <span className="text-[#06B6D4]">
                {primaryOsrmRoute ? `${Math.round(primaryOsrmRoute.durationMinutes)} min` : '—'}
              </span>
              <span className="text-[11px] font-medium text-slate-500">
                ({primaryOsrmRoute ? `${primaryOsrmRoute.durationHours.toFixed(2)}h` : '—'})
              </span>
            </div>
          </div>

          {/* In-Transit Lockup & Expiry-in-Transit Check */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-[#D97706]" />
                In-Transit Lockup Check
              </span>
              {lockup && (
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[9px] font-extrabold ${
                    lockup.expiry_in_transit_ok
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-[#C8102E]'
                  }`}
                >
                  {lockup.expiry_in_transit_ok ? (
                    <>
                      <ShieldCheck className="h-3 w-3" /> SAFE
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-3 w-3" /> EXPIRES IN TRANSIT
                    </>
                  )}
                </span>
              )}
            </div>
            <div className="mt-1 text-xs font-bold text-[#0F172A]">
              {lockup
                ? `Lockup: ${lockup.transit_minutes} min (${lockup.lockup_window_fraction_pct}% of 12h shift)`
                : 'Calculating OSRM lockup…'}
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-600 tabular-nums">
              {lockup
                ? `Arrival shelf left: ${lockup.arrival_remaining_shelf_hours}h · Lockup exposure: ${lockup.dest_lockup_exposure_pct}%`
                : '—'}
            </div>
          </div>

          {/* REROUTE Alternative OR User GPS Distance Card */}
          {rerouteAlt ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="h-3.5 w-3.5 text-[#16A34A]" />
                  Safe REROUTE Donor
                </span>
                <span className="rounded bg-[#16A34A] px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-white">
                  REROUTE
                </span>
              </div>
              <div className="mt-1 truncate text-xs font-extrabold text-emerald-950">
                {rerouteAlt.donor_short_name} → {destHospital?.short_name || destinationId}
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 font-mono text-sm font-extrabold tabular-nums text-emerald-900">
                <span>
                  {rerouteOsrmRoute ? `${rerouteOsrmRoute.distanceKm} km` : '—'}
                </span>
                <span className="text-emerald-300">·</span>
                <span>
                  {rerouteOsrmRoute
                    ? `${Math.round(rerouteOsrmRoute.durationMinutes)} min`
                    : `${Math.round(rerouteAlt.transit_minutes)} min`}
                </span>
                <span className="ml-auto text-[11px] font-bold text-[#16A34A]">
                  Net {rerouteAlt.net_system_risk_delta_points.toFixed(1)} pts
                </span>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Crosshair className="h-3.5 w-3.5 text-blue-600" />
                  From Your GPS Pin
                </span>
                <span className="font-mono text-[9px] text-slate-400">
                  {userLocation?.isFallback ? 'SNIST Fallback' : 'Live GPS'}
                </span>
              </div>
              <div className="mt-1 text-xs font-bold text-[#0F172A]">
                To {originHospital?.short_name}:{' '}
                <span className="font-mono">
                  {userToOrigin
                    ? `${userToOrigin.distanceKm} km (${Math.round(userToOrigin.durationMinutes)} min)`
                    : '—'}
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-600">
                To {destHospital?.short_name}:{' '}
                <span className="font-mono font-semibold text-[#0F172A]">
                  {userToDest
                    ? `${userToDest.distanceKm} km (${Math.round(userToDest.durationMinutes)} min)`
                    : '—'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Required Calibration, Reference Facility & Transparency Badge */}
        <div className="flex items-start gap-2 rounded-xl border border-cyan-200/80 bg-cyan-50/70 px-3.5 py-2.5 text-xs font-medium text-cyan-950">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#06B6D4]" />
          <span>
            Calibrated with real Hyderabad coordinates &amp; OSRM road ETAs; unit expiry/demand rates
            are editable parameters (eRaktKosh-style stock snapshot).{' '}
            <strong>Reference Network Notice:</strong> The 5 mapped Hyderabad blood centers are
            geospatial reference nodes for operational simulation and are not live-connected clinical
            customer feeds without formal hospital verification.
          </span>
        </div>
      </div>
    </section>
  );
}
