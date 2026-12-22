/**
 * PlateletFlow Dual-Mode Data Store:
 *  1. Live Supabase / Postgres via @supabase/supabase-js (auto-wired from .env.local
 *     VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY, or configurable in Connection Modal)
 *  2. Local Pre-Seeded IndexedDB Mock Database (offline fallback matching the exact
 *     `hospitals`, `platelet_units`, and `decision_logs` schema).
 */

import { createClient } from '@supabase/supabase-js';
import { computeExpiryTimestamp } from '../utils/bloodCompatibility';
import { validateShelfLifeHours } from '../utils/validation';

const IDB_NAME = 'plateletflow_local_db_v1';
const IDB_VERSION = 1;
const SUPABASE_CONFIG_KEY = 'plateletflow_supabase_config_v2';

export const ENV_SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const ENV_SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const SUPABASE_SCHEMA_SQL = `-- PlateletFlow Supabase / Postgres Schema
create table if not exists public.hospitals (
  hospital_id text primary key,
  name text not null,
  short_name text,
  tier text,
  area text,
  lat double precision not null,
  lng double precision not null,
  hard_floor integer not null default 2,
  risk_ceiling double precision not null default 0.35,
  created_at timestamptz not null default now()
);

create table if not exists public.platelet_units (
  unit_id text primary key,
  hospital_id text not null references public.hospitals(hospital_id) on delete cascade,
  blood_group text not null,
  component_type text not null default 'SDP',
  volume_ml integer not null default 250,
  hours_to_expiry double precision not null,
  expires_at timestamptz not null,
  status text not null default 'AVAILABLE',
  created_at timestamptz not null default now()
);

create table if not exists public.decision_logs (
  id text primary key,
  timestamp text not null,
  route text not null,
  origin_id text,
  destination_id text,
  unit_id text,
  blood_group text,
  pf_verdict text not null,
  action text not null,
  reason text not null,
  data_source text not null default 'Supabase Live',
  created_at timestamptz not null default now()
);

-- Row Level Security is ENABLED in production schema (supabase/schema.sql)
-- Direct anon writes are revoked; authenticated facility roles & atomic RPCs enforce isolation.`;

/**
 * Default realistic eRaktKosh-style platelet unit seed (21 units) across the 5 real
 * Hyderabad blood centers, covering all 8 blood groups (O+, O-, A+, A-, B+, B-, AB+, AB-),
 * RDP (50 mL) & SDP (250 mL), while preserving the exact Proof Case AVAILABLE counts
 * (NIMS=3, OSMANIA=4, GANDHI=5, CARE=2, YASHODA=6 + 1 RESERVED).
 */
export function buildDefaultSeedUnits() {
  const nowIso = new Date().toISOString();
  const raw = [
    // NIMS Blood Bank, Punjagutta (3 AVAILABLE — Proof Case origin, 1 expiring in 10h)
    { unit_id: 'PLT-NIMS-01', hospital_id: 'NIMS', blood_group: 'O-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 10.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-NIMS-02', hospital_id: 'NIMS', blood_group: 'A+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 62.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-NIMS-03', hospital_id: 'NIMS', blood_group: 'O+', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 98.0, status: 'AVAILABLE' },

    // Osmania General Hospital Blood Bank, Afzalgunj (4 AVAILABLE)
    { unit_id: 'PLT-OGH-01', hospital_id: 'OSMANIA', blood_group: 'O+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 14.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-OGH-02', hospital_id: 'OSMANIA', blood_group: 'B+', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 48.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-OGH-03', hospital_id: 'OSMANIA', blood_group: 'A-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 84.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-OGH-04', hospital_id: 'OSMANIA', blood_group: 'O-', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 112.0, status: 'AVAILABLE' },

    // Gandhi Hospital Blood Centre, Musheerabad (5 AVAILABLE)
    { unit_id: 'PLT-GND-01', hospital_id: 'GANDHI', blood_group: 'O-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 16.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-GND-02', hospital_id: 'GANDHI', blood_group: 'A+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 42.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-GND-03', hospital_id: 'GANDHI', blood_group: 'B-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 74.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-GND-04', hospital_id: 'GANDHI', blood_group: 'AB+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 96.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-GND-05', hospital_id: 'GANDHI', blood_group: 'O+', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 116.0, status: 'AVAILABLE' },

    // CARE Hospitals Blood Centre, Banjara Hills (2 AVAILABLE — Proof Case destination)
    { unit_id: 'PLT-CARE-01', hospital_id: 'CARE', blood_group: 'O+', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 54.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-CARE-02', hospital_id: 'CARE', blood_group: 'B+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 102.0, status: 'AVAILABLE' },

    // Yashoda Hospitals Blood Centre, Somajiguda (6 AVAILABLE + 1 RESERVED = 7 -> 21 total)
    { unit_id: 'PLT-YSH-01', hospital_id: 'YASHODA', blood_group: 'O-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 12.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-02', hospital_id: 'YASHODA', blood_group: 'A-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 36.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-03', hospital_id: 'YASHODA', blood_group: 'O+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 68.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-04', hospital_id: 'YASHODA', blood_group: 'B-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 88.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-05', hospital_id: 'YASHODA', blood_group: 'AB-', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 104.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-06', hospital_id: 'YASHODA', blood_group: 'A+', component_type: 'RDP', volume_ml: 50, hours_to_expiry: 118.0, status: 'AVAILABLE' },
    { unit_id: 'PLT-YSH-07', hospital_id: 'YASHODA', blood_group: 'AB+', component_type: 'SDP', volume_ml: 250, hours_to_expiry: 72.0, status: 'RESERVED' },
  ];

  return raw.map((u) => ({
    ...u,
    expires_at: computeExpiryTimestamp(u.hours_to_expiry),
    created_at: nowIso,
  }));
}

// =========================================================================
// IndexedDB Local Demo DB (Offline Fallback)
// =========================================================================

const memoryFallback = {
  hospitals: [],
  platelet_units: [],
  decision_logs: [],
};

function hasIndexedDb() {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('hospitals')) {
        db.createObjectStore('hospitals', { keyPath: 'hospital_id' });
      }
      if (!db.objectStoreNames.contains('platelet_units')) {
        db.createObjectStore('platelet_units', { keyPath: 'unit_id' });
      }
      if (!db.objectStoreNames.contains('decision_logs')) {
        db.createObjectStore('decision_logs', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll(storeName) {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [...memoryFallback[storeName]];
  }
}

async function idbPut(storeName, record) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const key = storeName === 'hospitals' ? 'hospital_id' : storeName === 'platelet_units' ? 'unit_id' : 'id';
    const idx = memoryFallback[storeName].findIndex((r) => r[key] === record[key]);
    if (idx >= 0) memoryFallback[storeName][idx] = record;
    else memoryFallback[storeName].push(record);
  }
}

async function idbDelete(storeName, keyValue) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(keyValue);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const key = storeName === 'hospitals' ? 'hospital_id' : storeName === 'platelet_units' ? 'unit_id' : 'id';
    memoryFallback[storeName] = memoryFallback[storeName].filter((r) => r[key] !== keyValue);
  }
}

async function idbReplaceAll(storeName, records) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.clear();
      records.forEach((rec) => store.put(rec));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    memoryFallback[storeName] = [...records];
  }
}

export async function loadOrSeedLocalDb(hospitalsFromApi = []) {
  if (hospitalsFromApi.length > 0) {
    await idbReplaceAll('hospitals', hospitalsFromApi);
  }
  let units = await idbGetAll('platelet_units');
  if (!units || units.length === 0) {
    units = buildDefaultSeedUnits();
    await idbReplaceAll('platelet_units', units);
  }
  const logs = await idbGetAll('decision_logs');
  logs.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  return { units, logs };
}

export async function resetAndReseedLocalDb(hospitalsFromApi = []) {
  if (hospitalsFromApi.length > 0) {
    await idbReplaceAll('hospitals', hospitalsFromApi);
  }
  const freshUnits = buildDefaultSeedUnits();
  await idbReplaceAll('platelet_units', freshUnits);
  await idbReplaceAll('decision_logs', []);
  return { units: freshUnits, logs: [] };
}

export async function mirrorToLocalDb(units = [], logs = []) {
  await idbReplaceAll('platelet_units', units);
  await idbReplaceAll('decision_logs', logs);
}

export async function localUpsertUnit(unit) {
  const shelf = validateShelfLifeHours(unit?.hours_to_expiry);
  if (!shelf.valid) {
    throw new Error(shelf.error);
  }
  await idbPut('platelet_units', { ...unit, hours_to_expiry: shelf.value });
  return idbGetAll('platelet_units');
}

export async function localDeleteUnit(unitId) {
  await idbDelete('platelet_units', unitId);
  return idbGetAll('platelet_units');
}

export async function localAddDecisionLog(entry) {
  await idbPut('decision_logs', entry);
  const logs = await idbGetAll('decision_logs');
  logs.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  return logs;
}

export async function localClearDecisionLogs() {
  await idbReplaceAll('decision_logs', []);
  return [];
}

// =========================================================================
// Live Supabase Adapter powered by @supabase/supabase-js
// =========================================================================

const clientCache = new Map();

export function getSupabaseClient(url, anonKey) {
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey || '').trim();
  if (!cleanUrl || !cleanKey) return null;

  const cacheKey = `${cleanUrl}::${cleanKey.slice(0, 16)}`;
  if (!clientCache.has(cacheKey)) {
    clientCache.set(
      cacheKey,
      createClient(cleanUrl, cleanKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
        },
      })
    );
  }
  return clientCache.get(cacheKey);
}

export async function supabaseGetSession(config) {
  const supabase = getSupabaseClient(config?.url, config?.anonKey);
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session || null;
}

export async function supabaseSignIn(config, { email, password }) {
  const supabase = getSupabaseClient(config?.url, config?.anonKey);
  if (!supabase) throw new Error('Configure Supabase URL & Anon Key first.');
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  return data?.session || null;
}

export async function supabaseSignOut(config) {
  const supabase = getSupabaseClient(config?.url, config?.anonKey);
  if (!supabase) return;
  await supabase.auth.signOut();
}

export function loadSavedSupabaseConfig() {
  try {
    const raw = localStorage.getItem(SUPABASE_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.url && parsed?.anonKey) {
        return parsed;
      }
    }
  } catch {
    // fall through to env defaults
  }
  return {
    url: ENV_SUPABASE_URL,
    anonKey: ENV_SUPABASE_ANON_KEY,
    connected: Boolean(ENV_SUPABASE_URL && ENV_SUPABASE_ANON_KEY),
  };
}

export function saveSupabaseConfig(cfg) {
  try {
    localStorage.setItem(SUPABASE_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

function sanitizeUnitForDb(unit) {
  return {
    unit_id: unit.unit_id,
    hospital_id: unit.hospital_id,
    blood_group: unit.blood_group,
    component_type: unit.component_type || 'SDP',
    volume_ml: Number(unit.volume_ml) || 250,
    hours_to_expiry: Number(unit.hours_to_expiry) || 10,
    expires_at: unit.expires_at || computeExpiryTimestamp(unit.hours_to_expiry),
    status: unit.status || 'AVAILABLE',
    created_at: unit.created_at || new Date().toISOString(),
  };
}

function sanitizeLogForDb(entry) {
  return {
    id: entry.id,
    timestamp: entry.timestamp,
    route: entry.route,
    origin_id: entry.origin_id || null,
    destination_id: entry.destination_id || null,
    unit_id: entry.unit_id || entry.unitId || null,
    blood_group: entry.blood_group || null,
    pf_verdict: entry.pf_verdict || entry.pfVerdict || 'KEEP',
    action: entry.action,
    reason: entry.reason,
    data_source: entry.data_source || 'Supabase Live',
    created_at: entry.created_at || new Date().toISOString(),
  };
}

export async function testAndSyncSupabase({ url, anonKey }) {
  const cleanUrl = (url || '').trim().replace(/\/+$/, '');
  const cleanKey = (anonKey || '').trim();
  if (!cleanUrl || !cleanKey) {
    throw new Error('Please enter both your Supabase Project URL and Anon Key.');
  }

  const supabase = getSupabaseClient(cleanUrl, cleanKey);
  const [hospRes, unitsRes, logsRes] = await Promise.all([
    supabase.from('hospitals').select('*'),
    supabase.from('platelet_units').select('*').order('hours_to_expiry', { ascending: true }),
    supabase.from('decision_logs').select('*').order('created_at', { ascending: false }).limit(50),
  ]);

  if (hospRes.error) {
    throw new Error(`hospitals query failed: ${hospRes.error.message}`);
  }
  if (unitsRes.error) {
    throw new Error(`platelet_units query failed: ${unitsRes.error.message}`);
  }
  if (logsRes.error) {
    throw new Error(`decision_logs query failed: ${logsRes.error.message}`);
  }

  return {
    url: cleanUrl,
    anonKey: cleanKey,
    hospitals: hospRes.data || [],
    units: unitsRes.data || [],
    logs: logsRes.data || [],
  };
}

export async function supabaseUpsertUnit(config, unit) {
  const supabase = getSupabaseClient(config.url, config.anonKey);
  if (!supabase) throw new Error('Supabase client not configured');
  const { error } = await supabase
    .from('platelet_units')
    .upsert(sanitizeUnitForDb(unit), { onConflict: 'unit_id' });
  if (error) throw new Error(`Supabase upsert failed: ${error.message}`);
}

export async function supabaseDeleteUnit(config, unitId) {
  const supabase = getSupabaseClient(config.url, config.anonKey);
  if (!supabase) throw new Error('Supabase client not configured');
  const { error } = await supabase.from('platelet_units').delete().eq('unit_id', unitId);
  if (error) throw new Error(`Supabase delete failed: ${error.message}`);
}

export async function supabaseInsertDecisionLog(config, entry) {
  const supabase = getSupabaseClient(config.url, config.anonKey);
  if (!supabase) throw new Error('Supabase client not configured');
  const { error } = await supabase.from('decision_logs').insert(sanitizeLogForDb(entry));
  if (error) throw new Error(`Supabase decision_logs insert failed: ${error.message}`);
}

export async function supabaseClearDecisionLogs(config) {
  const supabase = getSupabaseClient(config.url, config.anonKey);
  if (!supabase) throw new Error('Supabase client not configured');
  const { error } = await supabase.from('decision_logs').delete().neq('id', '');
  if (error) throw new Error(`Supabase clear logs failed: ${error.message}`);
}

export async function supabaseResetAndReseed(config) {
  const supabase = getSupabaseClient(config.url, config.anonKey);
  if (!supabase) throw new Error('Supabase client not configured');

  const delLogs = await supabase.from('decision_logs').delete().neq('id', '');
  if (delLogs.error) throw new Error(`Reset decision_logs failed: ${delLogs.error.message}`);

  const delUnits = await supabase.from('platelet_units').delete().neq('unit_id', '');
  if (delUnits.error) throw new Error(`Reset platelet_units failed: ${delUnits.error.message}`);

  const freshUnits = buildDefaultSeedUnits().map(sanitizeUnitForDb);
  const ins = await supabase.from('platelet_units').insert(freshUnits);
  if (ins.error) throw new Error(`Reseed platelet_units failed: ${ins.error.message}`);

  return { units: freshUnits, logs: [] };
}
