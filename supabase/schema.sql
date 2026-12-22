-- =============================================================================
-- PLATELETFLOW — Production Supabase / Postgres Schema, Atomic RPCs & RLS
-- =============================================================================
-- Tables (8):
--   1. public.hospitals         (5 reference Hyderabad blood centers)
--   2. public.platelet_units    (ABO/Rh platelet units: RDP 50mL / SDP 250mL)
--   3. public.decision_logs     (append-only clinician approval & override log)
--   4. public.user_profiles     (4-role hospital workspace RBAC assignments)
--   5. public.wastage_events    (confirmed authorised disposals — actual wastage)
--   6. public.transfers         (10-stage transfer lifecycle + anti-double-allocation lock)
--   7. public.transfer_events   (immutable stage transition & cold-chain telemetry log)
--   8. public.saved_scenarios   (isolated Scenario Lab snapshots for reproducible replay)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.hospitals (
  hospital_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT,
  tier TEXT,
  area TEXT,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  hard_floor INTEGER NOT NULL DEFAULT 2,
  risk_ceiling DOUBLE PRECISION NOT NULL DEFAULT 0.35,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.platelet_units (
  unit_id TEXT PRIMARY KEY,
  hospital_id TEXT NOT NULL REFERENCES public.hospitals(hospital_id) ON DELETE CASCADE,
  blood_group TEXT NOT NULL CHECK (blood_group IN ('O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-')),
  component_type TEXT NOT NULL DEFAULT 'SDP' CHECK (component_type IN ('RDP', 'SDP')),
  volume_ml INTEGER NOT NULL DEFAULT 250,
  hours_to_expiry DOUBLE PRECISION NOT NULL CHECK (hours_to_expiry >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'RESERVED', 'IN_TRANSIT', 'DISPOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.decision_logs (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  route TEXT NOT NULL,
  origin_id TEXT,
  destination_id TEXT,
  unit_id TEXT,
  blood_group TEXT,
  pf_verdict TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  data_source TEXT NOT NULL DEFAULT 'Supabase Live',
  actor_id TEXT,
  actor_name TEXT,
  actor_role TEXT,
  app_mode TEXT DEFAULT 'LIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id TEXT PRIMARY KEY,
  auth_uid UUID UNIQUE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('network_admin', 'blood_bank_manager', 'blood_bank_staff', 'hospital_coordinator')),
  hospital_id TEXT REFERENCES public.hospitals(hospital_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.wastage_events (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  hospital_id TEXT NOT NULL REFERENCES public.hospitals(hospital_id) ON DELETE CASCADE,
  blood_group TEXT NOT NULL,
  component_type TEXT NOT NULL,
  volume_ml INTEGER NOT NULL,
  disposal_reason TEXT NOT NULL,
  authorised_by TEXT NOT NULL,
  authorised_role TEXT NOT NULL,
  disposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.transfers (
  transfer_id TEXT PRIMARY KEY,
  source_hospital_id TEXT NOT NULL REFERENCES public.hospitals(hospital_id),
  destination_hospital_id TEXT NOT NULL REFERENCES public.hospitals(hospital_id),
  unit_id TEXT NOT NULL REFERENCES public.platelet_units(unit_id),
  blood_group TEXT NOT NULL,
  component_type TEXT NOT NULL,
  volume_ml INTEGER NOT NULL,
  hours_to_expiry DOUBLE PRECISION NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN (
    'RECOMMENDATION_GENERATED',
    'SOURCE_REVIEW',
    'DESTINATION_CONFIRMATION',
    'AUTHORISED_APPROVAL',
    'DISPATCH_PREPARATION',
    'DISPATCHED',
    'IN_TRANSIT',
    'DELIVERY_CONFIRMATION',
    'INVENTORY_RECONCILIATION',
    'TRANSFER_COMPLETED',
    'REJECTED',
    'CANCELLED'
  )),
  feasibility_status TEXT NOT NULL DEFAULT 'REQUIRES_VERIFICATION'
    CHECK (feasibility_status IN ('FEASIBLE', 'REQUIRES_VERIFICATION', 'INFEASIBLE')),
  dispatch_prep_minutes DOUBLE PRECISION NOT NULL DEFAULT 20.0,
  estimated_transit_minutes DOUBLE PRECISION NOT NULL DEFAULT 15.0,
  packaging_verified BOOLEAN NOT NULL DEFAULT FALSE,
  storage_validated BOOLEAN NOT NULL DEFAULT FALSE,
  destination_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  temperature_c DOUBLE PRECISION,
  delivery_condition TEXT,
  dispatch_timestamp TIMESTAMPTZ,
  estimated_arrival TIMESTAMPTZ,
  actual_arrival TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  received_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Atomic database-level guard preventing double allocation of the same unit
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_transfer_per_unit
  ON public.transfers (unit_id)
  WHERE stage NOT IN ('TRANSFER_COMPLETED', 'REJECTED', 'CANCELLED');

CREATE TABLE IF NOT EXISTS public.transfer_events (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES public.transfers(transfer_id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  notes TEXT,
  temperature_c DOUBLE PRECISION,
  delivery_condition TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.saved_scenarios (
  scenario_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  input_snapshot JSONB NOT NULL,
  result_summary JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- Atomic Transfer Lifecycle RPCs (Row-Level Locking via SELECT ... FOR UPDATE)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_transfer_atomic(
  p_transfer_id TEXT,
  p_source_hospital_id TEXT,
  p_destination_hospital_id TEXT,
  p_unit_id TEXT,
  p_dispatch_prep_minutes DOUBLE PRECISION,
  p_estimated_transit_minutes DOUBLE PRECISION,
  p_feasibility_status TEXT,
  p_actor_id TEXT,
  p_actor_name TEXT,
  p_actor_role TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.transfers
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_unit public.platelet_units%ROWTYPE;
  v_transfer public.transfers%ROWTYPE;
BEGIN
  SELECT * INTO v_unit
  FROM public.platelet_units
  WHERE unit_id = p_unit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unit % not found', p_unit_id;
  END IF;
  IF v_unit.hospital_id <> p_source_hospital_id THEN
    RAISE EXCEPTION 'Unit % belongs to %, not %', p_unit_id, v_unit.hospital_id, p_source_hospital_id;
  END IF;
  IF v_unit.status <> 'AVAILABLE' THEN
    RAISE EXCEPTION 'Unit % is % (must be AVAILABLE)', p_unit_id, v_unit.status;
  END IF;

  UPDATE public.platelet_units
  SET status = 'RESERVED'
  WHERE unit_id = p_unit_id;

  INSERT INTO public.transfers (
    transfer_id, source_hospital_id, destination_hospital_id, unit_id,
    blood_group, component_type, volume_ml, hours_to_expiry,
    stage, feasibility_status, dispatch_prep_minutes, estimated_transit_minutes,
    created_by
  )
  VALUES (
    p_transfer_id, p_source_hospital_id, p_destination_hospital_id, p_unit_id,
    v_unit.blood_group, v_unit.component_type, v_unit.volume_ml, v_unit.hours_to_expiry,
    'RECOMMENDATION_GENERATED', p_feasibility_status, p_dispatch_prep_minutes, p_estimated_transit_minutes,
    p_actor_name
  )
  RETURNING * INTO v_transfer;

  INSERT INTO public.transfer_events (
    id, transfer_id, from_stage, to_stage, actor_id, actor_name, actor_role, notes
  )
  VALUES (
    'TEV-' || substr(md5(random()::text), 1, 10),
    p_transfer_id, NULL, 'RECOMMENDATION_GENERATED',
    p_actor_id, p_actor_name, p_actor_role,
    COALESCE(p_notes, 'Unit atomically reserved and transfer initiated.')
  );

  RETURN v_transfer;
END;
$$;

CREATE OR REPLACE FUNCTION public.advance_transfer_stage_atomic(
  p_transfer_id TEXT,
  p_target_stage TEXT,
  p_actor_id TEXT,
  p_actor_name TEXT,
  p_actor_role TEXT,
  p_notes TEXT DEFAULT NULL,
  p_temperature_c DOUBLE PRECISION DEFAULT NULL,
  p_delivery_condition TEXT DEFAULT NULL,
  p_packaging_verified BOOLEAN DEFAULT NULL,
  p_storage_validated BOOLEAN DEFAULT NULL,
  p_destination_accepted BOOLEAN DEFAULT NULL,
  p_feasibility_status TEXT DEFAULT NULL
)
RETURNS public.transfers
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_trf public.transfers%ROWTYPE;
BEGIN
  SELECT * INTO v_trf
  FROM public.transfers
  WHERE transfer_id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer % not found', p_transfer_id;
  END IF;

  IF v_trf.stage IN ('TRANSFER_COMPLETED', 'REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Transfer % is already terminal (%)', p_transfer_id, v_trf.stage;
  END IF;

  UPDATE public.transfers
  SET
    stage = p_target_stage,
    feasibility_status = COALESCE(p_feasibility_status, feasibility_status),
    temperature_c = COALESCE(p_temperature_c, temperature_c),
    delivery_condition = COALESCE(p_delivery_condition, delivery_condition),
    packaging_verified = COALESCE(p_packaging_verified, packaging_verified),
    storage_validated = COALESCE(p_storage_validated, storage_validated),
    destination_accepted = COALESCE(p_destination_accepted, destination_accepted),
    approved_by = CASE WHEN p_target_stage = 'AUTHORISED_APPROVAL' THEN p_actor_name ELSE approved_by END,
    dispatch_timestamp = CASE WHEN p_target_stage = 'DISPATCHED' THEN NOW() ELSE dispatch_timestamp END,
    estimated_arrival = CASE WHEN p_target_stage = 'DISPATCHED' THEN NOW() + (estimated_transit_minutes || ' minutes')::interval ELSE estimated_arrival END,
    actual_arrival = CASE WHEN p_target_stage = 'DELIVERY_CONFIRMATION' THEN NOW() ELSE actual_arrival END,
    received_by = CASE WHEN p_target_stage IN ('DELIVERY_CONFIRMATION', 'INVENTORY_RECONCILIATION') THEN p_actor_name ELSE received_by END,
    updated_at = NOW()
  WHERE transfer_id = p_transfer_id
  RETURNING * INTO v_trf;

  IF p_target_stage IN ('DISPATCHED', 'IN_TRANSIT') THEN
    UPDATE public.platelet_units SET status = 'IN_TRANSIT' WHERE unit_id = v_trf.unit_id;
  ELSIF p_target_stage = 'TRANSFER_COMPLETED' THEN
    UPDATE public.platelet_units
    SET
      hospital_id = v_trf.destination_hospital_id,
      status = 'AVAILABLE',
      hours_to_expiry = GREATEST(0.5, hours_to_expiry - (v_trf.estimated_transit_minutes / 60.0))
    WHERE unit_id = v_trf.unit_id;
  ELSIF p_target_stage IN ('REJECTED', 'CANCELLED') THEN
    UPDATE public.platelet_units SET status = 'AVAILABLE' WHERE unit_id = v_trf.unit_id;
  END IF;

  INSERT INTO public.transfer_events (
    id, transfer_id, from_stage, to_stage, actor_id, actor_name, actor_role, notes, temperature_c, delivery_condition
  )
  VALUES (
    'TEV-' || substr(md5(random()::text), 1, 10),
    p_transfer_id, v_trf.stage, p_target_stage,
    p_actor_id, p_actor_name, p_actor_role, p_notes, p_temperature_c, p_delivery_condition
  );

  RETURN v_trf;
END;
$$;

-- =============================================================================
-- Row Level Security (Facility-Level Isolation & Append-Only Audit Trails)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT LANGUAGE SQL STABLE SECURITY DEFINER AS $$
  SELECT role FROM public.user_profiles WHERE auth_uid = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_hospital()
RETURNS TEXT LANGUAGE SQL STABLE SECURITY DEFINER AS $$
  SELECT hospital_id FROM public.user_profiles WHERE auth_uid = auth.uid() LIMIT 1;
$$;

ALTER TABLE public.hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platelet_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.decision_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wastage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfer_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_scenarios ENABLE ROW LEVEL SECURITY;

-- Revoke unauthenticated anon writes (read-only public reference queries allowed; writes require auth)
REVOKE INSERT, UPDATE, DELETE ON public.hospitals FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.platelet_units FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.decision_logs FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.user_profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.wastage_events FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.transfers FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.transfer_events FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.saved_scenarios FROM anon;

-- Network read visibility for clinical decision support
CREATE POLICY "read_hospitals" ON public.hospitals FOR SELECT USING (true);
CREATE POLICY "read_platelet_units" ON public.platelet_units FOR SELECT USING (true);
CREATE POLICY "read_decision_logs" ON public.decision_logs FOR SELECT USING (true);
CREATE POLICY "read_transfers" ON public.transfers FOR SELECT USING (true);
CREATE POLICY "read_transfer_events" ON public.transfer_events FOR SELECT USING (true);
CREATE POLICY "read_wastage_events" ON public.wastage_events FOR SELECT USING (true);
CREATE POLICY "read_saved_scenarios" ON public.saved_scenarios FOR SELECT USING (true);
CREATE POLICY "read_own_profile" ON public.user_profiles FOR SELECT USING (auth_uid = auth.uid() OR public.current_user_role() = 'network_admin');

-- Facility-isolated inventory writes (network_admin OR own-facility manager/staff)
CREATE POLICY "facility_insert_units" ON public.platelet_units
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() = 'network_admin'
    OR (public.current_user_role() IN ('blood_bank_manager', 'blood_bank_staff') AND hospital_id = public.current_user_hospital())
  );

CREATE POLICY "facility_update_units" ON public.platelet_units
  FOR UPDATE TO authenticated
  USING (
    public.current_user_role() = 'network_admin'
    OR (public.current_user_role() IN ('blood_bank_manager', 'blood_bank_staff') AND hospital_id = public.current_user_hospital())
  );

CREATE POLICY "facility_delete_units" ON public.platelet_units
  FOR DELETE TO authenticated
  USING (
    public.current_user_role() = 'network_admin'
    OR (public.current_user_role() = 'blood_bank_manager' AND hospital_id = public.current_user_hospital())
  );

-- Append-only audit logs (authenticated users can insert; no UPDATE/DELETE policies)
CREATE POLICY "append_decision_logs" ON public.decision_logs
  FOR INSERT TO authenticated WITH CHECK (true);

-- Confirmed wastage disposal (network_admin OR own-facility manager)
CREATE POLICY "authorised_wastage_insert" ON public.wastage_events
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_role() = 'network_admin'
    OR (public.current_user_role() = 'blood_bank_manager' AND hospital_id = public.current_user_hospital())
  );

-- Saved scenarios (authenticated insert)
CREATE POLICY "authenticated_insert_scenarios" ON public.saved_scenarios
  FOR INSERT TO authenticated WITH CHECK (true);

-- =============================================================================
-- Seed 5 Real Hyderabad Reference Blood Centers (Accurate WGS84 Coordinates)
-- =============================================================================

INSERT INTO public.hospitals (hospital_id, name, short_name, tier, area, lat, lng, hard_floor, risk_ceiling)
VALUES
  ('NIMS', 'NIMS Blood Bank, Punjagutta', 'NIMS Punjagutta', 'Level 1 Trauma / Govt', 'Punjagutta, Hyderabad', 17.4222, 78.4519, 2, 0.35),
  ('OSMANIA', 'Osmania General Hospital Blood Bank, Afzalgunj', 'Osmania Afzalgunj', 'Major Govt Trauma', 'Afzalgunj, Hyderabad', 17.3738, 78.4744, 2, 0.35),
  ('GANDHI', 'Gandhi Hospital Blood Centre, Musheerabad', 'Gandhi Musheerabad', 'Govt Tertiary', 'Musheerabad, Hyderabad', 17.4243, 78.5045, 2, 0.35),
  ('CARE', 'CARE Hospitals Blood Centre, Banjara Hills', 'CARE Banjara Hills', 'Private Multi-Specialty', 'Banjara Hills, Hyderabad', 17.4126, 78.4482, 2, 0.35),
  ('YASHODA', 'Yashoda Hospitals Blood Centre, Somajiguda', 'Yashoda Somajiguda', 'Private High-Volume', 'Somajiguda, Hyderabad', 17.4267, 78.4567, 2, 0.35)
ON CONFLICT (hospital_id) DO UPDATE SET
  name = EXCLUDED.name,
  short_name = EXCLUDED.short_name,
  tier = EXCLUDED.tier,
  area = EXCLUDED.area,
  lat = EXCLUDED.lat,
  lng = EXCLUDED.lng,
  hard_floor = EXCLUDED.hard_floor,
  risk_ceiling = EXCLUDED.risk_ceiling;
