import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  API_BASE_URL,
  SNIST_FALLBACK_LOCATION,
  evaluateTransfer,
  fetchHealth,
  fetchKillTest,
  fetchNetworkScan,
  fetchOsrmRoute,
  fetchPresets,
  fetchSimulation30d,
  findNearestHospital,
  invokeAgentTool,
  setApiActorHeaders,
} from '../api';
import {
  ENV_SUPABASE_ANON_KEY,
  ENV_SUPABASE_URL,
  loadOrSeedLocalDb,
  loadSavedSupabaseConfig,
  localAddDecisionLog,
  localClearDecisionLogs,
  localDeleteUnit,
  localUpsertUnit,
  mirrorToLocalDb,
  resetAndReseedLocalDb,
  saveSupabaseConfig,
  supabaseClearDecisionLogs,
  supabaseDeleteUnit,
  supabaseGetSession,
  supabaseInsertDecisionLog,
  supabaseResetAndReseed,
  supabaseSignIn,
  supabaseSignOut,
  supabaseUpsertUnit,
  testAndSyncSupabase,
} from '../db/dataStore';

export const WORKSPACE_PERSONAS = [
  {
    id: 'network_admin',
    role: 'network_admin',
    label: 'Network Administrator',
    shortLabel: 'Network Admin',
    fullName: 'Dr. Kavitha Rao (Network Admin)',
    hospitalId: null,
    scope: 'All 5 Hyderabad Centers',
  },
  {
    id: 'blood_bank_manager',
    role: 'blood_bank_manager',
    label: 'Blood Bank Manager (NIMS)',
    shortLabel: 'NIMS Manager',
    fullName: 'Dr. Arjun Reddy (NIMS Manager)',
    hospitalId: 'NIMS',
    scope: 'NIMS Only',
  },
  {
    id: 'blood_bank_staff',
    role: 'blood_bank_staff',
    label: 'Blood Bank Staff (CARE)',
    shortLabel: 'CARE Staff',
    fullName: 'Priya Sharma (CARE Staff)',
    hospitalId: 'CARE',
    scope: 'CARE Inventory / Prep',
  },
  {
    id: 'hospital_coordinator',
    role: 'hospital_coordinator',
    label: 'Hospital Coordinator (Yashoda)',
    shortLabel: 'Yashoda Coord',
    fullName: 'Suresh Kumar (Yashoda Coordinator)',
    hospitalId: 'YASHODA',
    scope: 'Requests & Receiving',
  },
];
import {
  computeExpiryTimestamp,
  getCompatibleAvailableUnits,
} from '../utils/bloodCompatibility';

const PlateletFlowContext = createContext(null);

export function PlateletFlowProvider({ children }) {
  const [health, setHealth] = useState(null);
  const [rawHospitals, setRawHospitals] = useState([]);
  const [presets, setPresets] = useState([]);
  const [apiError, setApiError] = useState('');

  // Data Source & Live Inventory Layer (Explicit DEMO MODE vs LIVE DATABASE MODE separation)
  const [dataSourceMode, setDataSourceMode] = useState('database'); // 'database' | 'manual'
  const [appMode, setAppMode] = useState('DEMO'); // 'DEMO' | 'LIVE'
  const [supabaseConfig, setSupabaseConfig] = useState(loadSavedSupabaseConfig);
  const [supabaseSession, setSupabaseSession] = useState(null);
  const [dbStatus, setDbStatus] = useState({ mode: 'local', label: 'DEMO MODE · Local IndexedDB' });
  const [dbModalOpen, setDbModalOpen] = useState(false);
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [runtimeToolTraces, setRuntimeToolTraces] = useState([]);
  const unitsRef = useRef([]);
  const evalRef = useRef(null);

  // Module 6: Role-Based Hospital Workspaces (synced to backend RBAC headers)
  const [activePersonaId, setActivePersonaId] = useState('network_admin');
  const activePersona = useMemo(
    () => WORKSPACE_PERSONAS.find((p) => p.id === activePersonaId) || WORKSPACE_PERSONAS[0],
    [activePersonaId]
  );

  useEffect(() => {
    setApiActorHeaders({
      appMode,
      role: activePersona.role,
      hospitalId: activePersona.hospitalId,
      fullName: activePersona.fullName,
      bearerToken: supabaseSession?.access_token || null,
    });
  }, [appMode, activePersona, supabaseSession]);

  const canModifyHospital = useCallback(
    (hospitalId) => {
      if (activePersona.role === 'network_admin') return true;
      if (
        (activePersona.role === 'blood_bank_manager' || activePersona.role === 'blood_bank_staff') &&
        activePersona.hospitalId === hospitalId
      ) {
        return true;
      }
      return false;
    },
    [activePersona]
  );

  const canApproveHospital = useCallback(
    (hospitalId) => {
      if (activePersona.role === 'network_admin') return true;
      return activePersona.role === 'blood_bank_manager' && activePersona.hospitalId === hospitalId;
    },
    [activePersona]
  );

  // Live platelet_units & decision_logs tables
  const [units, setUnits] = useState([]);
  const [auditLog, setAuditLog] = useState([]);
  const [selectedBloodGroup, setSelectedBloodGroup] = useState('All');

  // Shared scenario & policy state
  const [selectedPresetId, setSelectedPresetId] = useState('proof_trauma_keep');
  const [originId, setOriginId] = useState('NIMS');
  const [destinationId, setDestinationId] = useState('CARE');
  const [riskCeiling, setRiskCeiling] = useState(0.35);
  const [rateMultiplier, setRateMultiplier] = useState(1.0);
  const [confirmedEmergency, setConfirmedEmergency] = useState(false);

  // Editable eRaktKosh-style parameter overrides (demand lambdas / expiry override)
  const [presetOverrides, setPresetOverrides] = useState({
    origin_lambda_12h: 1.5,
    destination_lambda_12h: 0.35,
  });

  // Real device GPS location (auto-prompted on load with SNIST Ghatkesar / Secunderabad fallback)
  const [userLocation, setUserLocation] = useState(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const [userRoutes, setUserRoutes] = useState({});

  // Live OSRM road routes
  const [primaryOsrmRoute, setPrimaryOsrmRoute] = useState(null);
  const [rerouteOsrmRoute, setRerouteOsrmRoute] = useState(null);
  const [loadingOsrm, setLoadingOsrm] = useState(false);

  // Live results & cross-page state
  const [activeDemoStep, setActiveDemoStep] = useState(1);
  const [evaluation, setEvaluation] = useState(null);
  const [loadingEval, setLoadingEval] = useState(false);
  const [killTest, setKillTest] = useState(null);
  const [killTestLoading, setKillTestLoading] = useState(false);
  const [simulation30d, setSimulation30d] = useState(null);
  const [simulation30dLoading, setSimulation30dLoading] = useState(false);
  const [networkScan, setNetworkScan] = useState(null);
  const [networkScanLoading, setNetworkScanLoading] = useState(false);
  const [lastActionNotice, setLastActionNotice] = useState('');
  const [activeDispatch, setActiveDispatch] = useState(null);

  // Single authoritative Open Agentic Web discovery & Partner Hospital Network verification state
  const [oawDiscovery, setOawDiscovery] = useState({
    checking: true,
    centralStatus: 'checking', // 'checking' | 'verified' | 'unavailable'
    partnerSubpathStatus: 'checking',
    partnerStatus: 'checking', // 'checking' | 'verified' | 'reachable' | 'configured' | 'unavailable'
    partnerOrigin: 'https://plateletflow-partner-network.vercel.app',
    partnerNetworkUrl: 'https://plateletflow-partner-network.vercel.app/partner_hospital_network',
    partnerBrand: 'Partner Hospital Blood Bank Network (CARE & Yashoda)',
    centralManifest: null,
    partnerManifest: null,
    crossOriginPartner: null,
    lastCheckedAt: null,
  });

  const recheckOawDiscovery = useCallback(async () => {
    setOawDiscovery((prev) => ({
      ...prev,
      checking: true,
      centralStatus: prev.centralStatus === 'verified' ? 'verified' : 'checking',
      partnerStatus: prev.partnerStatus === 'verified' ? 'verified' : 'checking',
    }));

    const fetchJsonSafe = async (url) => {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return { ok: false, status: res.status };
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('json')) return { ok: false, status: res.status };
        const data = await res.json();
        return { ok: true, status: res.status, data };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    };

    const partnerOrigin = 'https://plateletflow-partner-network.vercel.app';
    // Only fetch same-origin endpoints on page load so the visitor's browser NEVER contacts
    // the external partner origin before explicit visitor consent (WWAW 0.3 §3.2 / P5).
    // Live partner verification runs server-side via Central's `/api/partner/health`.
    const [central, partnerSame, partnerServerHealth] = await Promise.all([
      fetchJsonSafe('/agent-manifest.json'),
      fetchJsonSafe('/partners/yashoda_care/agent-manifest.json'),
      fetchJsonSafe('/api/partner/health'),
    ]);

    const partnerAllowedInManifest = Boolean(
      central.ok &&
        Array.isArray(central.data?.allowed_peers) &&
        central.data.allowed_peers.length > 0
    );

    let partnerStatus = 'unavailable';
    let partnerVerified = false;
    let partnerReachable = false;
    let partnerBrand = 'Partner Hospital Blood Bank Network (CARE & Yashoda)';

    if (partnerServerHealth.ok && partnerServerHealth.data) {
      const h = partnerServerHealth.data;
      partnerStatus = h.status || (h.ok ? 'verified' : 'unavailable');
      partnerVerified = partnerStatus === 'verified';
      partnerReachable = Boolean(h.manifestOk);
      partnerBrand = h.brand || partnerBrand;
    } else if (partnerAllowedInManifest) {
      // Local dev without Vercel serverless /api/partner/health: partner is configured
      // in agent-manifest.json, awaiting server health or explicit visitor consent.
      partnerStatus = 'configured';
    }

    setOawDiscovery({
      checking: false,
      centralStatus: central.ok ? 'verified' : 'unavailable',
      partnerSubpathStatus: partnerSame.ok ? 'verified' : 'unavailable',
      partnerStatus,
      partnerOrigin,
      partnerNetworkUrl: `${partnerOrigin}/partner_hospital_network`,
      partnerBrand,
      centralManifest: central,
      partnerManifest: partnerSame,
      crossOriginPartner: {
        ok: partnerVerified,
        reachable: partnerReachable,
        networkVerified: Boolean(partnerServerHealth.data?.networkOk),
        status: partnerServerHealth.data?.manifestStatus || 0,
        via: partnerServerHealth.data?.via || 'manifest_only',
        data: partnerServerHealth.data || null,
      },
      lastCheckedAt: partnerServerHealth.data?.checkedAt || new Date().toISOString(),
    });
  }, []);

  useEffect(() => {
    recheckOawDiscovery();
  }, [recheckOawDiscovery]);

  const evalAbortRef = useRef(null);
  const scanAbortRef = useRef(null);
  const didAutoLocateRef = useRef(false);

  useEffect(() => {
    unitsRef.current = units;
  }, [units]);

  useEffect(() => {
    evalRef.current = evaluation;
  }, [evaluation]);

  // Expose live application state & FastAPI tool dispatcher to public/site-actions.js
  useEffect(() => {
    window.__PLATELETFLOW_BRIDGE__ = {
      getUnits: () => unitsRef.current,
      getEvaluation: () => evalRef.current,
      invokeTool: async (toolName, args) => {
        const res = await invokeAgentTool(toolName, args || {}, unitsRef.current);
        return res?.result;
      },
    };
    const onTrace = (ev) => {
      if (!ev?.detail) return;
      setRuntimeToolTraces((prev) => [ev.detail, ...prev].slice(0, 60));
    };
    window.addEventListener('plateletflow:tool-trace', onTrace);
    return () => {
      window.removeEventListener('plateletflow:tool-trace', onTrace);
    };
  }, []);

  // Bootstrap health + presets + auto-connect Supabase (falling back cleanly to IndexedDB)
  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const [healthRes, presetsRes] = await Promise.all([fetchHealth(), fetchPresets()]);
        if (!active) return;

        const apiHospitals = presetsRes.hospitals || [];
        setHealth(healthRes);
        setRawHospitals(apiHospitals);
        setPresets(presetsRes.presets || []);
        setApiError('');

        // Auto-connect to Supabase when real URL & anon key are configured; NEVER silently mislabel fallback as LIVE
        const initialCfg = loadSavedSupabaseConfig();
        const targetUrl = initialCfg.url || ENV_SUPABASE_URL;
        const targetKey = initialCfg.anonKey || ENV_SUPABASE_ANON_KEY;

        let loadedFromSupabase = false;
        if (targetUrl && targetKey && initialCfg.connected !== false) {
          try {
            const [synced, session] = await Promise.all([
              testAndSyncSupabase({ url: targetUrl, anonKey: targetKey }),
              supabaseGetSession({ url: targetUrl, anonKey: targetKey }),
            ]);
            if (!active) return;
            const liveCfg = { url: synced.url, anonKey: synced.anonKey, connected: true };
            setSupabaseConfig(liveCfg);
            saveSupabaseConfig(liveCfg);
            setSupabaseSession(session);
            setAppMode('LIVE');
            setDbStatus({
              mode: 'supabase',
              label: session
                ? 'LIVE DATABASE MODE · Supabase Auth'
                : 'LIVE DATABASE MODE · Supabase (Read-Only RLS)',
            });
            setUnits(synced.units);
            setAuditLog(synced.logs);
            await mirrorToLocalDb(synced.units, synced.logs);
            loadedFromSupabase = true;
          } catch {
            // Explicitly switch to DEMO MODE (never claim LIVE while using fallback)
            loadedFromSupabase = false;
          }
        }

        if (!loadedFromSupabase) {
          const { units: dbUnits, logs: dbLogs } = await loadOrSeedLocalDb(apiHospitals);
          if (!active) return;
          setAppMode('DEMO');
          setDbStatus({ mode: 'local', label: 'DEMO MODE · Local IndexedDB' });
          setUnits(dbUnits);
          setAuditLog(dbLogs);
        }

        const defaultPreset =
          (presetsRes.presets || []).find((p) => p.id === 'proof_trauma_keep') ||
          (presetsRes.presets || [])[0];

        if (defaultPreset?.payload) {
          const p = defaultPreset.payload;
          setSelectedPresetId(defaultPreset.id);
          setOriginId(p.origin_id);
          setDestinationId(p.destination_id);
          setRiskCeiling(p.risk_ceiling ?? 0.35);
          setRateMultiplier(p.rate_multiplier ?? 1.0);
          setConfirmedEmergency(Boolean(p.confirmed_emergency));
          setPresetOverrides({
            origin_lambda_12h: p.origin_lambda_12h,
            destination_lambda_12h: p.destination_lambda_12h,
          });
        }
      } catch (err) {
        if (!active) return;
        setApiError(
          `Unable to reach PlateletFlow API at ${API_BASE_URL}. Ensure FastAPI is running (${err.message}).`
        );
      }
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  // Derive hospitals enriched with live DB compatible unit counts & soonest expiry
  const compatibleCountsByHospital = useMemo(() => {
    const map = {};
    rawHospitals.forEach((h) => {
      const compat = getCompatibleAvailableUnits(units, h.hospital_id, selectedBloodGroup);
      map[h.hospital_id] = {
        count: compat.length,
        soonest: compat[0] || null,
      };
    });
    return map;
  }, [rawHospitals, units, selectedBloodGroup]);

  const hospitals = useMemo(() => {
    return rawHospitals.map((h) => {
      const totalAvail = getCompatibleAvailableUnits(units, h.hospital_id, 'All');
      const filteredAvail = getCompatibleAvailableUnits(units, h.hospital_id, selectedBloodGroup);
      return {
        ...h,
        current_units: filteredAvail.length,
        total_available_units: totalAvail.length,
        soonest_expiry_hours: filteredAvail[0] ? Number(filteredAvail[0].hours_to_expiry) : null,
      };
    });
  }, [rawHospitals, units, selectedBloodGroup]);

  const originHospital = useMemo(
    () => hospitals.find((h) => h.hospital_id === originId) || null,
    [hospitals, originId]
  );
  const destinationHospital = useMemo(
    () => hospitals.find((h) => h.hospital_id === destinationId) || null,
    [hospitals, destinationId]
  );

  // Request real device GPS geolocation with graceful SNIST Ghatkesar / Secunderabad fallback
  const requestUserLocation = useCallback(
    ({ selectNearestAsOrigin = false } = {}) => {
      if (!navigator.geolocation) {
        setUserLocation(SNIST_FALLBACK_LOCATION);
        setLocationNotice(
          'Browser GPS unavailable — using fallback coordinates (SNIST Ghatkesar / Secunderabad).'
        );
        return;
      }

      setDetectingLocation(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const liveLoc = {
            lat: Number(pos.coords.latitude.toFixed(5)),
            lng: Number(pos.coords.longitude.toFixed(5)),
            label: 'Your Live Device GPS',
            isFallback: false,
          };
          setUserLocation(liveLoc);
          const nearest = findNearestHospital(liveLoc.lat, liveLoc.lng, hospitals);
          if (nearest) {
            setLocationNotice(
              `Live device GPS locked (${liveLoc.lat.toFixed(4)}, ${liveLoc.lng.toFixed(
                4
              )}) — nearest center: ${nearest.hospital.short_name || nearest.hospital.name}.`
            );
            if (selectNearestAsOrigin) {
              const picked = nearest.hospital;
              setSelectedPresetId('custom');
              setPresetOverrides({});
              setOriginId(picked.hospital_id);
              if (picked.hospital_id === destinationId) {
                const alt = hospitals.find((h) => h.hospital_id !== picked.hospital_id);
                if (alt) setDestinationId(alt.hospital_id);
              }
            }
          }
          setDetectingLocation(false);
        },
        () => {
          setUserLocation(SNIST_FALLBACK_LOCATION);
          setLocationNotice(
            'GPS permission denied/unavailable — using SNIST Ghatkesar / Secunderabad fallback pin.'
          );
          setDetectingLocation(false);
        },
        { enableHighAccuracy: false, timeout: 4500, maximumAge: 60000 }
      );
    },
    [hospitals, destinationId]
  );

  // Auto-prompt browser GPS once after hospitals load
  useEffect(() => {
    if (hospitals.length > 0 && !didAutoLocateRef.current) {
      didAutoLocateRef.current = true;
      requestUserLocation({ selectNearestAsOrigin: false });
    }
  }, [hospitals, requestUserLocation]);

  // Compute REAL OSRM road distance & driving ETA from user's GPS pin to all 5 Hyderabad centers
  useEffect(() => {
    if (!userLocation || hospitals.length === 0) return undefined;
    let cancelled = false;

    Promise.all(
      hospitals.map(async (h) => {
        const route = await fetchOsrmRoute(userLocation.lat, userLocation.lng, h.lat, h.lng, {
          withGeometry: false,
        });
        return [h.hospital_id, route];
      })
    ).then((entries) => {
      if (cancelled) return;
      const map = {};
      entries.forEach(([hid, r]) => {
        map[hid] = r;
      });
      setUserRoutes(map);
    });

    return () => {
      cancelled = true;
    };
  }, [userLocation, hospitals]);

  // Compute REAL OSRM road route for active Origin -> Destination
  useEffect(() => {
    if (!originHospital || !destinationHospital) return undefined;
    let cancelled = false;
    setLoadingOsrm(true);

    fetchOsrmRoute(
      originHospital.lat,
      originHospital.lng,
      destinationHospital.lat,
      destinationHospital.lng,
      { withGeometry: true }
    )
      .then((route) => {
        if (!cancelled) setPrimaryOsrmRoute(route);
      })
      .finally(() => {
        if (!cancelled) setLoadingOsrm(false);
      });

    return () => {
      cancelled = true;
    };
  }, [originHospital, destinationHospital]);

  // Re-evaluate via POST /api/evaluate whenever live inventory, blood group filter, OSRM ETA, or sliders change!
  useEffect(() => {
    if (!originId || !destinationId || originId === destinationId) return undefined;
    if (rawHospitals.length === 0) return undefined;

    if (evalAbortRef.current) {
      evalAbortRef.current.abort();
    }
    const controller = new AbortController();
    evalAbortRef.current = controller;

    setLoadingEval(true);

    // Build live ABO/Rh-compatible available unit counts from our live DB / Manual Entry inventory
    const originCompat = getCompatibleAvailableUnits(units, originId, selectedBloodGroup);
    const destCompat = getCompatibleAvailableUnits(units, destinationId, selectedBloodGroup);
    const soonestOrigin = originCompat[0] || null;

    // Build filtered alternative donors snapshot for REROUTE calculation
    const altDonorsSnapshot = {};
    rawHospitals.forEach((h) => {
      if (h.hospital_id === originId || h.hospital_id === destinationId) return;
      const compat = getCompatibleAvailableUnits(units, h.hospital_id, selectedBloodGroup);
      altDonorsSnapshot[h.hospital_id] = {
        units: compat.length,
        unit_id: compat[0]?.unit_id || `NONE-${h.hospital_id}`,
        abo_type: compat[0]?.blood_group || 'O-',
        hours_to_expiry: compat[0] ? Number(compat[0].hours_to_expiry) : 0.0,
      };
    });

    const payload = {
      origin_id: originId,
      destination_id: destinationId,
      risk_ceiling: riskCeiling,
      rate_multiplier: rateMultiplier,
      confirmed_emergency: confirmedEmergency,
      origin_units: originCompat.length,
      destination_units: destCompat.length,
      alt_donors_snapshot: altDonorsSnapshot,
    };

    if (soonestOrigin) {
      payload.unit_id = soonestOrigin.unit_id;
      payload.unit_abo = soonestOrigin.blood_group;
      payload.unit_hours_to_expiry = Number(soonestOrigin.hours_to_expiry);
    } else {
      payload.unit_id = 'NO-COMPAT-UNIT';
      payload.unit_abo = 'AB+';
      payload.unit_hours_to_expiry = 0.01;
    }

    if (selectedBloodGroup !== 'All') {
      payload.dest_abo = selectedBloodGroup;
    }

    // Apply optional lambda or manual expiry overrides
    Object.entries(presetOverrides || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && !Number.isNaN(v)) {
        payload[k] = v;
      }
    });

    // Feed real OSRM road driving duration (in hours) directly into In-Transit Lockup & expiry check
    if (primaryOsrmRoute?.durationHours != null) {
      payload.transit_hours = primaryOsrmRoute.durationHours;
    }

    evaluateTransfer(payload, controller.signal)
      .then((res) => {
        setEvaluation(res);
        setApiError('');
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setApiError(`Evaluation failed: ${err.message}`);
      })
      .finally(() => {
        if (evalAbortRef.current === controller) {
          setLoadingEval(false);
        }
      });

    return () => controller.abort();
  }, [
    rawHospitals,
    units,
    selectedBloodGroup,
    originId,
    destinationId,
    riskCeiling,
    rateMultiplier,
    confirmedEmergency,
    presetOverrides,
    primaryOsrmRoute,
  ]);

  // Fetch REAL OSRM static route polyline for REROUTE Alternative Donor -> Destination
  const rerouteDonor = evaluation?.reroute_alternative || null;
  useEffect(() => {
    if (!rerouteDonor || !destinationHospital) {
      setRerouteOsrmRoute(null);
      return undefined;
    }
    let cancelled = false;
    fetchOsrmRoute(
      rerouteDonor.lat,
      rerouteDonor.lng,
      destinationHospital.lat,
      destinationHospital.lng,
      { withGeometry: true }
    ).then((route) => {
      if (!cancelled) setRerouteOsrmRoute(route);
    });
    return () => {
      cancelled = true;
    };
  }, [rerouteDonor, destinationHospital]);

  // Keep network scan fresh
  const refreshNetworkScan = useCallback(
    (overrideCeiling, overrideMultiplier) => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;

      const rc = overrideCeiling ?? riskCeiling;
      const rm = overrideMultiplier ?? rateMultiplier;

      setNetworkScanLoading(true);
      return fetchNetworkScan(rc, rm, controller.signal)
        .then((res) => {
          setNetworkScan(res);
          return res;
        })
        .catch((err) => {
          if (err.name === 'AbortError') return null;
          setApiError(`Network scan failed: ${err.message}`);
          return null;
        })
        .finally(() => {
          if (scanAbortRef.current === controller) {
            setNetworkScanLoading(false);
          }
        });
    },
    [riskCeiling, rateMultiplier]
  );

  useEffect(() => {
    refreshNetworkScan(riskCeiling, rateMultiplier);
  }, [riskCeiling, rateMultiplier, refreshNetworkScan]);

  // =========================================================================
  // Unified Audit Event Recorder (Real Operator & Clinician Actions Only)
  // =========================================================================

  const recordAuditEvent = useCallback(
    async ({ action, route, originId: evOriginId, destinationId: evDestId, unitId, bloodGroup, pfVerdict, reason }) => {
      const now = new Date();
      const entry = {
        id: `LOG-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        created_at: now.toISOString(),
        route: route || 'Hyderabad Network',
        origin_id: evOriginId || '—',
        destination_id: evDestId || '—',
        unit_id: unitId || '—',
        unitId: unitId || '—',
        blood_group: bloodGroup || '—',
        pf_verdict: pfVerdict || 'AUDIT',
        pfVerdict: pfVerdict || 'AUDIT',
        action: action || 'Recorded Event',
        reason: reason || '',
        data_source:
          dataSourceMode === 'manual'
            ? `Manual Entry (${appMode})`
            : dbStatus.mode === 'supabase'
            ? 'Supabase Live'
            : 'IndexedDB Demo',
        actor_id: activePersona.id,
        actor_name: activePersona.fullName,
        actor_role: activePersona.role,
        app_mode: appMode,
      };

      const nextLogs = await localAddDecisionLog(entry);
      setAuditLog(nextLogs);
      setLastActionNotice(`Logged "${entry.action}" at ${entry.timestamp}`);

      if (dbStatus.mode === 'supabase' && supabaseConfig?.connected) {
        try {
          await supabaseInsertDecisionLog(supabaseConfig, {
            id: entry.id,
            timestamp: entry.timestamp,
            route: entry.route,
            origin_id: entry.origin_id,
            destination_id: entry.destination_id,
            unit_id: entry.unit_id,
            blood_group: entry.blood_group,
            pf_verdict: entry.pf_verdict,
            action: entry.action,
            reason: entry.reason,
            data_source: entry.data_source,
            created_at: entry.created_at,
          });
        } catch {
          // persisted locally
        }
      }
      return entry;
    },
    [dataSourceMode, dbStatus.mode, supabaseConfig, activePersona, appMode]
  );

  // =========================================================================
  // Live Database / Manual Entry CRUD & Supabase Sync Handlers
  // =========================================================================

  const handleSaveUnit = useCallback(
    async (unitRecord) => {
      if (!canModifyHospital(unitRecord.hospital_id)) {
        setApiError(
          `Facility Isolation Guard: ${activePersona.label} cannot modify inventory at ${unitRecord.hospital_id}.`
        );
        return;
      }
      const existed = units.some((u) => u.unit_id === unitRecord.unit_id);
      if (appMode === 'LIVE' && dbStatus.mode === 'supabase') {
        if (!supabaseSession) {
          setApiError(
            'LIVE DATABASE MODE (RLS Active): Sign in via Database Settings to write to Supabase, or explicitly switch to DEMO MODE.'
          );
          setDbModalOpen(true);
          return;
        }
        await supabaseUpsertUnit(supabaseConfig, unitRecord);
        const updated = await localUpsertUnit(unitRecord);
        setUnits(updated);
      } else {
        const updated = await localUpsertUnit(unitRecord);
        setUnits(updated);
      }
      setApiError('');
      await recordAuditEvent({
        action: existed ? 'Unit Updated' : 'Unit Added',
        route: unitRecord.hospital_id,
        originId: unitRecord.hospital_id,
        destinationId: '—',
        unitId: unitRecord.unit_id,
        bloodGroup: unitRecord.blood_group,
        pfVerdict: unitRecord.status || 'AVAILABLE',
        reason: `${existed ? 'Updated' : 'Added'} ${unitRecord.unit_id} (${unitRecord.blood_group} ${unitRecord.component_type}, ${unitRecord.volume_ml} mL, ${unitRecord.hours_to_expiry}h shelf life) at ${unitRecord.hospital_id}.`,
      });
      setLastActionNotice(`Saved ${unitRecord.unit_id} (${unitRecord.blood_group} ${unitRecord.component_type}) — Poisson risk updated`);
    },
    [units, appMode, dbStatus.mode, supabaseConfig, supabaseSession, canModifyHospital, activePersona.label, recordAuditEvent]
  );

  const handleDeleteUnit = useCallback(
    async (unitId) => {
      const target = units.find((u) => u.unit_id === unitId);
      if (target && !canModifyHospital(target.hospital_id)) {
        setApiError(
          `Facility Isolation Guard: ${activePersona.label} cannot remove inventory at ${target.hospital_id}.`
        );
        return;
      }
      if (appMode === 'LIVE' && dbStatus.mode === 'supabase') {
        if (!supabaseSession) {
          setApiError(
            'LIVE DATABASE MODE (RLS Active): Sign in via Database Settings to delete from Supabase, or switch to DEMO MODE.'
          );
          setDbModalOpen(true);
          return;
        }
        await supabaseDeleteUnit(supabaseConfig, unitId);
        const updated = await localDeleteUnit(unitId);
        setUnits(updated);
      } else {
        const updated = await localDeleteUnit(unitId);
        setUnits(updated);
      }
      setApiError('');
      await recordAuditEvent({
        action: 'Unit Removed',
        route: target?.hospital_id || 'Inventory',
        originId: target?.hospital_id || '—',
        destinationId: '—',
        unitId,
        bloodGroup: target?.blood_group || '—',
        pfVerdict: 'REMOVED',
        reason: `Removed unit ${unitId}${target ? ` (${target.blood_group} ${target.component_type}, ${target.hours_to_expiry}h left)` : ''} from inventory.`,
      });
      setLastActionNotice(`Removed ${unitId} — Poisson risk updated`);
    },
    [units, appMode, dbStatus.mode, supabaseConfig, supabaseSession, canModifyHospital, activePersona.label, recordAuditEvent]
  );

  const transferUnitInDb = useCallback(
    async (unitId, newHospitalId, transitHours = 0.25) => {
      const target = units.find((u) => u.unit_id === unitId);
      if (!target) return;
      const nextHours = Math.max(0.5, Number((Number(target.hours_to_expiry) - transitHours).toFixed(1)));
      const movedUnit = {
        ...target,
        hospital_id: newHospitalId,
        hours_to_expiry: nextHours,
        expires_at: computeExpiryTimestamp(nextHours),
        status: 'AVAILABLE',
      };
      const updated = await localUpsertUnit(movedUnit);
      setUnits(updated);
      if (dbStatus.mode === 'supabase' && supabaseConfig?.connected) {
        try {
          await supabaseUpsertUnit(supabaseConfig, movedUnit);
        } catch {
          // local DB already updated
        }
      }
    },
    [units, dbStatus.mode, supabaseConfig]
  );

  const handleTestAndSyncSupabase = useCallback(async ({ url, anonKey }) => {
    const synced = await testAndSyncSupabase({ url, anonKey });
    const session = await supabaseGetSession({ url: synced.url, anonKey: synced.anonKey });
    const nextCfg = { url: synced.url, anonKey: synced.anonKey, connected: true };
    setSupabaseConfig(nextCfg);
    saveSupabaseConfig(nextCfg);
    setSupabaseSession(session);
    setAppMode('LIVE');
    setDbStatus({
      mode: 'supabase',
      label: session
        ? 'LIVE DATABASE MODE · Supabase Auth'
        : 'LIVE DATABASE MODE · Supabase (Read-Only RLS)',
    });
    setDataSourceMode('database');
    if (synced.units.length > 0) {
      setUnits(synced.units);
    }
    if (synced.logs.length > 0) {
      setAuditLog(synced.logs);
    }
    return `Connected to Supabase (LIVE MODE)! Synced ${synced.units.length} platelet units and ${synced.logs.length} decision logs.`;
  }, []);

  const handleSupabaseSignIn = useCallback(
    async ({ email, password }) => {
      const session = await supabaseSignIn(supabaseConfig, { email, password });
      setSupabaseSession(session);
      if (dbStatus.mode === 'supabase') {
        setAppMode('LIVE');
        setDbStatus({ mode: 'supabase', label: 'LIVE DATABASE MODE · Supabase Auth' });
      }
      setApiError('');
      return session;
    },
    [supabaseConfig, dbStatus.mode]
  );

  const handleSupabaseSignOut = useCallback(async () => {
    await supabaseSignOut(supabaseConfig);
    setSupabaseSession(null);
    if (dbStatus.mode === 'supabase') {
      setDbStatus({ mode: 'supabase', label: 'LIVE DATABASE MODE · Supabase (Read-Only RLS)' });
    }
  }, [supabaseConfig, dbStatus.mode]);

  const handleUseLocalDb = useCallback(async () => {
    const nextCfg = { ...supabaseConfig, connected: false };
    setSupabaseConfig(nextCfg);
    saveSupabaseConfig(nextCfg);
    setAppMode('DEMO');
    setDbStatus({ mode: 'local', label: 'DEMO MODE · Local IndexedDB' });
    const { units: localU, logs: localL } = await loadOrSeedLocalDb(rawHospitals);
    setUnits(localU);
    setAuditLog(localL);
    setApiError('');
  }, [supabaseConfig, rawHospitals]);

  const handleResetReseedDb = useCallback(async () => {
    let freshUnits = [];
    let freshLogs = [];

    if (dbStatus.mode === 'supabase' && supabaseConfig?.connected) {
      try {
        const res = await supabaseResetAndReseed(supabaseConfig);
        freshUnits = res.units;
        freshLogs = res.logs;
        await mirrorToLocalDb(freshUnits, freshLogs);
      } catch (err) {
        setApiError(`Supabase re-seed warning: ${err.message}`);
        const localRes = await resetAndReseedLocalDb(rawHospitals);
        freshUnits = localRes.units;
        freshLogs = localRes.logs;
      }
    } else {
      const localRes = await resetAndReseedLocalDb(rawHospitals);
      freshUnits = localRes.units;
      freshLogs = localRes.logs;
    }

    setUnits(freshUnits);
    setAuditLog(freshLogs);
    setSelectedBloodGroup('All');
    setSelectedPresetId('proof_trauma_keep');
    setOriginId('NIMS');
    setDestinationId('CARE');
    setRiskCeiling(0.35);
    setRateMultiplier(1.0);
    setConfirmedEmergency(false);
    setPresetOverrides({
      origin_lambda_12h: 1.5,
      destination_lambda_12h: 0.35,
    });
    setActiveDemoStep(1);
    setActiveDispatch(null);
    setLastActionNotice(
      dbStatus.mode === 'supabase'
        ? 'Re-seeded Supabase Postgres & restored default 21-unit Hyderabad Proof Case'
        : 'Re-seeded Test DB back to default 5-center Hyderabad Proof Case'
    );
  }, [rawHospitals, dbStatus.mode, supabaseConfig]);

  const updateEditableParam = useCallback((field, value) => {
    setSelectedPresetId('custom');
    setPresetOverrides((prev) => ({
      ...prev,
      [field]: value,
    }));
  }, []);

  const applyPresetById = useCallback(
    (presetId) => {
      setSelectedPresetId(presetId);
      setLastActionNotice('');
      if (presetId === 'custom') {
        setPresetOverrides({});
        return;
      }
      const chosen = presets.find((p) => p.id === presetId);
      if (!chosen?.payload) return;
      const p = chosen.payload;
      setOriginId(p.origin_id);
      setDestinationId(p.destination_id);
      setRiskCeiling(p.risk_ceiling ?? 0.35);
      setRateMultiplier(p.rate_multiplier ?? 1.0);
      setConfirmedEmergency(Boolean(p.confirmed_emergency));
      setPresetOverrides({
        origin_lambda_12h: p.origin_lambda_12h,
        destination_lambda_12h: p.destination_lambda_12h,
      });
    },
    [presets]
  );

  const handleSelectPreset = useCallback(
    (presetId) => {
      applyPresetById(presetId);
      if (presetId === 'proof_trauma_keep') setActiveDemoStep(1);
      else if (presetId === 'emergency_override') setActiveDemoStep(2);
    },
    [applyPresetById]
  );

  const handleResetDemo = useCallback(() => {
    handleResetReseedDb();
  }, [handleResetReseedDb]);

  const handleChangeOrigin = useCallback(
    (nextOrigin) => {
      setSelectedPresetId('custom');
      setPresetOverrides({});
      setOriginId(nextOrigin);
      if (nextOrigin === destinationId) {
        const alt = hospitals.find((h) => h.hospital_id !== nextOrigin);
        if (alt) setDestinationId(alt.hospital_id);
      }
    },
    [destinationId, hospitals]
  );

  const handleChangeDestination = useCallback(
    (nextDest) => {
      setSelectedPresetId('custom');
      setPresetOverrides({});
      setDestinationId(nextDest);
      if (nextDest === originId) {
        const alt = hospitals.find((h) => h.hospital_id !== nextDest);
        if (alt) setOriginId(alt.hospital_id);
      }
    },
    [originId, hospitals]
  );

  const handleSwapHospitals = useCallback(() => {
    setSelectedPresetId('custom');
    setPresetOverrides({});
    setOriginId(destinationId);
    setDestinationId(originId);
  }, [originId, destinationId]);

  const handleToggleEmergency = useCallback(() => {
    setConfirmedEmergency((prev) => {
      const next = !prev;
      setActiveDemoStep(next ? 2 : 1);
      return next;
    });
  }, []);

  const appendDecisionLog = useCallback(
    async (actionLabel, reasonText, customEval = null) => {
      const targetEval = customEval || evaluation;
      if (!targetEval) return;
      await recordAuditEvent({
        action: actionLabel,
        route: `${targetEval.origin_name} → ${targetEval.destination_name}`,
        originId: targetEval.origin_id,
        destinationId: targetEval.destination_id,
        unitId: targetEval.selected_unit?.unit_id || '—',
        bloodGroup: targetEval.selected_unit?.abo_type || '—',
        pfVerdict: targetEval.network_verdict || targetEval.plateletflow_verdict,
        reason: reasonText,
      });
    },
    [evaluation, recordAuditEvent]
  );

  const launchDispatch = useCallback(
    (customOrigin = null, customDest = null, customEval = null) => {
      const orig = customOrigin || originHospital;
      const dest = customDest || destinationHospital;
      const ev = customEval || evaluation;
      if (!orig || !dest || !ev) return;
      setActiveDispatch({
        id: Date.now(),
        originHospital: orig,
        destinationHospital: dest,
        evaluation: ev,
        startedAt: new Date().toISOString(),
      });
      setActiveDemoStep(3);
    },
    [originHospital, destinationHospital, evaluation]
  );

  const handleApproveDispatch = useCallback(async () => {
    if (!evaluation) return;
    const isEmergency = evaluation.plateletflow_verdict === 'PRIORITIZE';
    await transferUnitInDb(
      evaluation.selected_unit?.unit_id,
      evaluation.destination_id,
      evaluation.constraints?.transit_hours ?? 0.25
    );
    await appendDecisionLog(
      isEmergency ? 'Approved (Priority)' : 'Approved Recommendation',
      isEmergency
        ? `Confirmed emergency transfer executed for ${evaluation.destination_name} (${evaluation.constraints.transit_minutes} min OSRM ETA).`
        : `Approved safe transfer & synced inventory (net Δ ${evaluation.comparison.net_system_risk_delta_points.toFixed(
            1
          )} pts; ${evaluation.constraints.transit_minutes} min OSRM ETA).`
    );
    launchDispatch();
  }, [evaluation, transferUnitInDb, appendDecisionLog, launchDispatch]);

  const handleApproveReroute = useCallback(async () => {
    const rr = evaluation?.reroute_alternative;
    if (!rr) return;
    const donorHosp = hospitals.find((h) => h.hospital_id === rr.donor_id);
    await transferUnitInDb(
      rr.selected_unit?.unit_id,
      evaluation.destination_id,
      rr.transit_hours ?? 0.25
    );
    await appendDecisionLog(
      'Approved REROUTE',
      `Vetoed ${evaluation.origin_name}; transferred ${rr.selected_unit?.unit_id} from safe donor ${rr.donor_name} (${rr.transit_minutes} min ETA, net Δ ${rr.net_system_risk_delta_points.toFixed(
        1
      )} pts).`
    );
    if (donorHosp && destinationHospital) {
      setSelectedPresetId('custom');
      setPresetOverrides({});
      setOriginId(rr.donor_id);
      launchDispatch(donorHosp, destinationHospital, evaluation);
    }
  }, [evaluation, hospitals, destinationHospital, transferUnitInDb, appendDecisionLog, launchDispatch]);

  const handleKeepInPlace = useCallback(async () => {
    if (!evaluation) return;
    await appendDecisionLog(
      'Kept in Place',
      `Confirmed retention at ${evaluation.origin_name} (avoided +${evaluation.comparison.origin_risk_rise_points.toFixed(
        1
      )} pts origin risk rise).`
    );
  }, [evaluation, appendDecisionLog]);

  const handleSubmitOverride = useCallback(
    async (overrideType, reason) => {
      if (!evaluation) return false;
      if (overrideType === 'OVERRIDE_TRANSFER') {
        await transferUnitInDb(
          evaluation.selected_unit?.unit_id,
          evaluation.destination_id,
          evaluation.constraints?.transit_hours ?? 0.25
        );
        await appendDecisionLog('Override Decision → Dispatch', reason);
        launchDispatch();
        return true;
      }
      await appendDecisionLog('Override Decision → Keep', reason);
      return false;
    },
    [evaluation, transferUnitInDb, appendDecisionLog, launchDispatch]
  );

  const openPairInDispatch = useCallback(
    (pair) => {
      const orig = hospitals.find((h) => h.hospital_id === pair.origin_id);
      const dest = hospitals.find((h) => h.hospital_id === pair.destination_id);
      setSelectedPresetId('custom');
      setPresetOverrides({});
      setConfirmedEmergency(false);
      setOriginId(pair.origin_id);
      setDestinationId(pair.destination_id);
      if (pair.evaluation) {
        appendDecisionLog(
          pair.plateletflow_verdict === 'TRANSFER'
            ? 'Network Scan → Route Map'
            : 'Network Scan → Preview Route',
          `Opened from Network Scanner (${pair.origin_name} → ${pair.destination_name}, net Δ ${pair.net_system_risk_delta_points.toFixed(
            1
          )} pts).`,
          pair.evaluation
        );
      }
      if (orig && dest) {
        launchDispatch(orig, dest, pair.evaluation || evaluation);
      }
    },
    [hospitals, appendDecisionLog, launchDispatch, evaluation]
  );

  const inspectPairInCommand = useCallback((pair) => {
    setSelectedPresetId('custom');
    setPresetOverrides({});
    setConfirmedEmergency(false);
    setOriginId(pair.origin_id);
    setDestinationId(pair.destination_id);
  }, []);

  const handleRunKillTest = useCallback(async () => {
    setKillTestLoading(true);
    try {
      const data = await fetchKillTest(200, 42);
      setKillTest(data);
    } catch (err) {
      setApiError(`Kill-Test failed: ${err.message}`);
    } finally {
      setKillTestLoading(false);
    }
  }, []);

  const handleRunSimulation30d = useCallback(async () => {
    setSimulation30dLoading(true);
    try {
      const data = await fetchSimulation30d(riskCeiling, rateMultiplier, 42);
      setSimulation30d(data);
    } catch (err) {
      setApiError(`30-day simulation failed: ${err.message}`);
    } finally {
      setSimulation30dLoading(false);
    }
  }, [riskCeiling, rateMultiplier]);

  const clearAuditLog = useCallback(async () => {
    const empty = await localClearDecisionLogs();
    setAuditLog(empty);
    if (dbStatus.mode === 'supabase' && supabaseConfig?.connected) {
      try {
        await supabaseClearDecisionLogs(supabaseConfig);
      } catch (err) {
        setApiError(`Supabase clear logs warning: ${err.message}`);
      }
    }
  }, [dbStatus.mode, supabaseConfig]);

  const value = {
    health,
    hospitals,
    presets,
    apiError,
    // Data Source & Inventory Layer + RBAC & Mode Separation
    dataSourceMode,
    setDataSourceMode,
    appMode,
    setAppMode,
    activePersonaId,
    setActivePersonaId,
    activePersona,
    personas: WORKSPACE_PERSONAS,
    canModifyHospital,
    canApproveHospital,
    supabaseSession,
    handleSupabaseSignIn,
    handleSupabaseSignOut,
    dbStatus,
    supabaseConfig,
    dbModalOpen,
    setDbModalOpen,
    auditDrawerOpen,
    setAuditDrawerOpen,
    assistantOpen,
    setAssistantOpen,
    runtimeToolTraces,
    clearRuntimeToolTraces: () => setRuntimeToolTraces([]),
    units,
    selectedBloodGroup,
    setSelectedBloodGroup,
    compatibleCountsByHospital,
    handleSaveUnit,
    handleDeleteUnit,
    handleTestAndSyncSupabase,
    handleUseLocalDb,
    handleResetReseedDb,
    // Scenario & Controls
    selectedPresetId,
    originId,
    destinationId,
    originHospital,
    destinationHospital,
    riskCeiling,
    setRiskCeiling,
    rateMultiplier,
    setRateMultiplier,
    confirmedEmergency,
    setConfirmedEmergency,
    handleToggleEmergency,
    presetOverrides,
    updateEditableParam,
    userLocation,
    userRoutes,
    detectingLocation,
    locationNotice,
    requestUserLocation,
    primaryOsrmRoute,
    rerouteOsrmRoute,
    loadingOsrm,
    activeDemoStep,
    setActiveDemoStep,
    evaluation,
    loadingEval,
    killTest,
    killTestLoading,
    handleRunKillTest,
    simulation30d,
    simulation30dLoading,
    handleRunSimulation30d,
    networkScan,
    networkScanLoading,
    refreshNetworkScan,
    lastActionNotice,
    auditLog,
    clearAuditLog,
    recordAuditEvent,
    oawDiscovery,
    recheckOawDiscovery,
    activeDispatch,
    setActiveDispatch,
    applyPresetById,
    handleSelectPreset,
    handleResetDemo,
    handleChangeOrigin,
    handleChangeDestination,
    handleSwapHospitals,
    handleApproveDispatch,
    handleApproveReroute,
    handleKeepInPlace,
    handleSubmitOverride,
    launchDispatch,
    openPairInDispatch,
    inspectPairInCommand,
  };

  return (
    <PlateletFlowContext.Provider value={value}>
      {children}
    </PlateletFlowContext.Provider>
  );
}

export function usePlateletFlow() {
  const ctx = useContext(PlateletFlowContext);
  if (!ctx) {
    throw new Error('usePlateletFlow must be used within a PlateletFlowProvider');
  }
  return ctx;
}
