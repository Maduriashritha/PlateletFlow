import React from 'react';
import { Droplets, Filter } from 'lucide-react';
import { ALL_BLOOD_GROUPS, isBloodGroupCompatible } from '../utils/bloodCompatibility';

const FILTER_OPTIONS = ['All', ...ALL_BLOOD_GROUPS];

export default function BloodGroupFilterBar({
  selectedBloodGroup,
  onSelectBloodGroup,
  units = [],
  compact = false,
}) {
  const availableUnits = units.filter((u) => u.status === 'AVAILABLE');
  const compatibleCount = availableUnits.filter((u) =>
    isBloodGroupCompatible(u.blood_group, selectedBloodGroup)
  ).length;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white shadow-sm ${
        compact ? 'px-4 py-2.5' : 'px-4 py-3 sm:px-5'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
          <Filter className="h-3.5 w-3.5 text-[#C8102E]" />
          Blood Group Filter
        </span>

        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label="Filter compatible donor units by blood group"
        >
          {FILTER_OPTIONS.map((bg) => {
            const active = selectedBloodGroup === bg;
            const count = availableUnits.filter((u) =>
              isBloodGroupCompatible(u.blood_group, bg)
            ).length;

            return (
              <button
                key={bg}
                type="button"
                onClick={() => onSelectBloodGroup(bg)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-xs font-extrabold transition ${
                  active
                    ? bg === 'All'
                      ? 'border-[#0F172A] bg-[#0F172A] text-white shadow-sm'
                      : 'border-[#C8102E] bg-[#C8102E] text-white shadow-sm'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-rose-300 hover:bg-rose-50/60 hover:text-[#0F172A]'
                }`}
              >
                <span>{bg}</span>
                <span
                  className={`rounded-full px-1.5 text-[9px] ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-cyan-50/70 px-2.5 py-1 text-[11px] font-semibold text-cyan-950">
        <Droplets className="h-3.5 w-3.5 text-[#C8102E]" />
        {selectedBloodGroup === 'All' ? (
          <span>
            All 8 groups active · <strong className="font-mono">{compatibleCount}</strong> available units
          </span>
        ) : (
          <span>
            ABO/Rh match for <strong className="font-mono text-[#C8102E]">{selectedBloodGroup}</strong> ·{' '}
            <strong className="font-mono">{compatibleCount}</strong> compatible available units
          </span>
        )}
      </div>
    </div>
  );
}
