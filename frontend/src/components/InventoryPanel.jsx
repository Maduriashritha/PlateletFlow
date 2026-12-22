import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Edit3,
  Package,
  Plus,
  RotateCcw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  ALL_BLOOD_GROUPS,
  COMPONENT_TYPES,
  UNIT_STATUSES,
  computeExpiryTimestamp,
  formatExpiryTimestamp,
  isBloodGroupCompatible,
} from '../utils/bloodCompatibility';
import { validateShelfLifeHours, validateUnitInput } from '../utils/validation';

function UnitFormModal({ open, onClose, hospitals, initialUnit, onSave }) {
  const isEditing = Boolean(initialUnit);
  const [hospitalId, setHospitalId] = useState(
    initialUnit?.hospital_id || hospitals[0]?.hospital_id || 'NIMS'
  );
  const [bloodGroup, setBloodGroup] = useState(initialUnit?.blood_group || 'O-');
  const [componentType, setComponentType] = useState(initialUnit?.component_type || 'SDP');
  const [volumeMl, setVolumeMl] = useState(String(initialUnit?.volume_ml ?? 250));
  const [hoursToExpiryInput, setHoursToExpiryInput] = useState(
    String(initialUnit?.hours_to_expiry ?? 24)
  );
  const [status, setStatus] = useState(initialUnit?.status || 'AVAILABLE');
  const [validationError, setValidationError] = useState('');

  if (!open) return null;

  const shelfCheck = validateShelfLifeHours(hoursToExpiryInput);
  const sliderVal = shelfCheck.valid ? shelfCheck.value : 0;
  const autoExpiresAt = shelfCheck.valid ? computeExpiryTimestamp(shelfCheck.value) : null;

  const handleComponentChange = (nextComp) => {
    setComponentType(nextComp);
    const meta = COMPONENT_TYPES.find((c) => c.value === nextComp);
    if (meta) setVolumeMl(String(meta.defaultVolumeMl));
  };

  const handleHoursChange = (rawVal) => {
    setHoursToExpiryInput(rawVal);
    const check = validateShelfLifeHours(rawVal);
    setValidationError(check.valid ? '' : check.error);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const check = validateUnitInput({
      hospital_id: hospitalId,
      blood_group: bloodGroup,
      component_type: componentType,
      volume_ml: volumeMl,
      hours_to_expiry: hoursToExpiryInput,
    });
    if (!check.valid) {
      setValidationError(check.error);
      return;
    }
    setValidationError('');
    const unitId =
      initialUnit?.unit_id ||
      `PLT-${hospitalId}-${String(Math.floor(100 + Math.random() * 900))}`;
    onSave({
      unit_id: unitId,
      hospital_id: hospitalId,
      blood_group: bloodGroup,
      component_type: componentType,
      volume_ml: check.volume_ml,
      hours_to_expiry: check.hours_to_expiry,
      expires_at: computeExpiryTimestamp(check.hours_to_expiry),
      status,
      created_at: initialUnit?.created_at || new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Edit Platelet Unit' : 'Add Platelet Unit'}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <Package className="h-5 w-5 text-[#06B6D4]" />
            <div>
              <h3 className="text-sm font-extrabold">
                {isEditing ? `Edit Unit ${initialUnit.unit_id}` : 'Add Platelet Unit'}
              </h3>
              <p className="text-[11px] text-slate-300">
                Updates inventory &amp; re-runs Poisson stockout risk immediately
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close unit form"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="unit-hospital" className="mb-1 block font-bold text-[#0F172A]">
                Hyderabad Blood Center
              </label>
              <select
                id="unit-hospital"
                value={hospitalId}
                onChange={(e) => setHospitalId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-semibold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              >
                {hospitals.map((h) => (
                  <option key={h.hospital_id} value={h.hospital_id}>
                    {h.short_name || h.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="unit-blood-group" className="mb-1 block font-bold text-[#0F172A]">
                Blood Group (ABO / Rh)
              </label>
              <select
                id="unit-blood-group"
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono font-bold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              >
                {ALL_BLOOD_GROUPS.map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="unit-component" className="mb-1 block font-bold text-[#0F172A]">
                Component Type
              </label>
              <select
                id="unit-component"
                value={componentType}
                onChange={(e) => handleComponentChange(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-semibold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              >
                {COMPONENT_TYPES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="unit-volume" className="mb-1 block font-bold text-[#0F172A]">
                Volume (mL)
              </label>
              <input
                id="unit-volume"
                type="number"
                min={20}
                max={450}
                step={5}
                value={volumeMl}
                onChange={(e) => setVolumeMl(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono font-bold text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {/* Shelf Life Slider + Input + Auto Expiry Timestamp */}
          <div className={`rounded-xl border p-3.5 ${shelfCheck.valid ? 'border-slate-200 bg-slate-50' : 'border-rose-300 bg-rose-50/60'}`}>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="unit-expiry-input" className="font-bold text-[#0F172A]">
                Remaining Shelf Life (0–120 hours)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="unit-expiry-input"
                  type="text"
                  inputMode="decimal"
                  value={hoursToExpiryInput}
                  onChange={(e) => handleHoursChange(e.target.value)}
                  aria-label="Remaining Shelf Life Hours"
                  aria-invalid={!shelfCheck.valid}
                  className={`w-20 rounded-lg border bg-white px-2 py-0.5 font-mono font-bold text-[#0F172A] focus:outline-none ${
                    shelfCheck.valid ? 'border-slate-300 focus:border-[#06B6D4]' : 'border-[#C8102E] ring-1 ring-[#C8102E]/30'
                  }`}
                />
                <span className="font-mono font-semibold text-slate-500">hrs</span>
              </div>
            </div>
            <input
              id="unit-expiry-slider"
              type="range"
              min={0}
              max={120}
              step={0.5}
              value={sliderVal}
              onChange={(e) => handleHoursChange(e.target.value)}
              className="pf-slider w-full"
            />
            {validationError && (
              <div
                role="alert"
                className="mt-2 rounded-lg border border-rose-200 bg-rose-100/80 px-2.5 py-1.5 text-[11px] font-bold text-[#C8102E]"
              >
                {validationError}
              </div>
            )}
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5 text-[#D97706]" />
                Auto Expiry Timestamp:
              </span>
              <span className="font-mono font-bold text-[#0F172A]">
                {autoExpiresAt ? formatExpiryTimestamp(autoExpiresAt) : 'Invalid shelf life'}
              </span>
            </div>
          </div>

          {/* Status Selector */}
          <div>
            <span className="mb-1.5 block font-bold text-[#0F172A]">Unit Status</span>
            <div className="grid grid-cols-3 gap-2">
              {UNIT_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className={`rounded-xl border px-3 py-2 font-mono text-[11px] font-extrabold transition ${
                    status === st
                      ? st === 'AVAILABLE'
                        ? 'border-[#16A34A] bg-[#16A34A] text-white'
                        : st === 'RESERVED'
                        ? 'border-[#D97706] bg-[#D97706] text-white'
                        : 'border-[#06B6D4] bg-[#06B6D4] text-[#0F172A]'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#0F172A] px-5 py-2 font-extrabold uppercase tracking-wide text-white shadow-sm hover:bg-slate-800"
            >
              {isEditing ? 'Save Changes' : 'Add Platelet Unit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function InventoryPanel({
  hospitals = [],
  units = [],
  selectedBloodGroup = 'All',
  dataSourceMode,
  onSaveUnit,
  onDeleteUnit,
  onResetReseedDb,
}) {
  const [hospitalFilter, setHospitalFilter] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState(null);

  const hospitalNames = useMemo(() => {
    const map = {};
    hospitals.forEach((h) => {
      map[h.hospital_id] = h.short_name || h.name;
    });
    return map;
  }, [hospitals]);

  const displayedUnits = useMemo(() => {
    return units
      .filter((u) => {
        if (hospitalFilter !== 'ALL' && u.hospital_id !== hospitalFilter) return false;
        if (
          selectedBloodGroup !== 'All' &&
          !isBloodGroupCompatible(u.blood_group, selectedBloodGroup)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => Number(a.hours_to_expiry) - Number(b.hours_to_expiry));
  }, [units, hospitalFilter, selectedBloodGroup]);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-[#0F172A]">
              <Package className="h-4 w-4 text-[#06B6D4]" />
              Platelet Inventory Ledger ({displayedUnits.length} units)
            </h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-600">
              {dataSourceMode === 'manual' ? 'Manual Entry Mode' : 'Live DB Sync'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Add, edit, or remove RDP/SDP platelet units — Poisson stockout risk recalculates instantaneously.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter inventory by blood center"
            value={hospitalFilter}
            onChange={(e) => setHospitalFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-[#0F172A] focus:border-[#06B6D4] focus:outline-none"
          >
            <option value="ALL">All 5 Blood Centers</option>
            {hospitals.map((h) => (
              <option key={h.hospital_id} value={h.hospital_id}>
                {h.short_name || h.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setEditingUnit(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-extrabold text-white shadow-sm transition hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5 text-[#06B6D4]" />
            Add Platelet Unit
          </button>

          <button
            type="button"
            onClick={onResetReseedDb}
            title="Reset / Re-seed Test DB back to default Hyderabad Proof Case"
            className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-[#B45309] transition hover:bg-amber-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Re-seed DB
          </button>
        </div>
      </div>

      {/* Inventory Table */}
      <div className="max-h-80 overflow-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Unit ID</th>
              <th className="px-4 py-2.5">Blood Center</th>
              <th className="px-4 py-2.5">Blood Group</th>
              <th className="px-4 py-2.5">Component / Vol</th>
              <th className="px-4 py-2.5">Shelf Life &amp; Expiry</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {displayedUnits.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  No compatible platelet units match this filter. Click <strong>Add Platelet Unit</strong> to add stock.
                </td>
              </tr>
            ) : (
              displayedUnits.map((u) => {
                const isUrgent = Number(u.hours_to_expiry) <= 18;
                const statusBadge =
                  u.status === 'AVAILABLE'
                    ? 'bg-emerald-50 text-[#16A34A] border-emerald-200'
                    : u.status === 'RESERVED'
                    ? 'bg-amber-50 text-[#D97706] border-amber-200'
                    : 'bg-cyan-50 text-cyan-800 border-cyan-200';

                return (
                  <tr key={u.unit_id} className="hover:bg-slate-50/80">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono font-bold text-[#0F172A]">
                      {u.unit_id}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-semibold text-slate-700">
                      {hospitalNames[u.hospital_id] || u.hospital_id}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#0F172A] px-2 py-0.5 font-mono text-[11px] font-extrabold text-white">
                        {u.blood_group}
                      </span>
                      {selectedBloodGroup !== 'All' && (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] font-bold text-[#16A34A]">
                          <CheckCircle2 className="h-3 w-3" /> OK
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-slate-700">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-[#0F172A]">
                        {u.component_type}
                      </span>{' '}
                      <span className="text-slate-500">{u.volume_ml} mL</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] tabular-nums">
                      <span className={`font-extrabold ${isUrgent ? 'text-[#C8102E]' : 'text-[#0F172A]'}`}>
                        {Number(u.hours_to_expiry).toFixed(1)}h
                      </span>
                      <span className="ml-2 text-[10px] text-slate-400">
                        ({formatExpiryTimestamp(u.expires_at)})
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-extrabold ${statusBadge}`}
                      >
                        {u.status === 'AVAILABLE' ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : (
                          <XCircle className="h-2.5 w-2.5" />
                        )}
                        {u.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUnit(u);
                            setModalOpen(true);
                          }}
                          title="Edit platelet unit"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition hover:border-[#06B6D4] hover:bg-cyan-50 hover:text-[#0F172A]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteUnit(u.unit_id)}
                          title="Delete platelet unit"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-[#C8102E]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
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

      {/* Add / Edit Modal */}
      {modalOpen && (
        <UnitFormModal
          open={modalOpen}
          onClose={() => {
            setModalOpen(false);
            setEditingUnit(null);
          }}
          hospitals={hospitals}
          initialUnit={editingUnit}
          onSave={onSaveUnit}
        />
      )}
    </section>
  );
}
