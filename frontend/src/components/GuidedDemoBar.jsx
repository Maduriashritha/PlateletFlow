import React from 'react';
import { ChevronRight, Map, ShieldAlert, Siren, Sparkles } from 'lucide-react';

const STEPS = [
  {
    step: 1,
    title: '1. Proof Case',
    subtitle: 'NIMS → CARE (Veto + REROUTE)',
    icon: ShieldAlert,
    activeCls: 'border-[#D97706] bg-amber-50 text-[#92400E] ring-2 ring-amber-200/70',
    badgeCls: 'bg-[#D97706] text-white',
  },
  {
    step: 2,
    title: '2. Emergency Override',
    subtitle: 'Flip to PRIORITIZE',
    icon: Siren,
    activeCls: 'border-[#C8102E] bg-rose-50 text-[#991B1B] ring-2 ring-rose-200/70',
    badgeCls: 'bg-[#C8102E] text-white',
  },
  {
    step: 3,
    title: '3. Hyderabad Route Map',
    subtitle: 'Live OSRM Road ETAs',
    icon: Map,
    activeCls: 'border-[#06B6D4] bg-cyan-50 text-[#0F172A] ring-2 ring-cyan-200/70',
    badgeCls: 'bg-[#0F172A] text-[#06B6D4]',
  },
];

export default function GuidedDemoBar({ activeStep, onSelectStep }) {
  return (
    <section
      aria-label="3-Step Guided Demo"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F172A] text-[#06B6D4]">
          <Sparkles className="h-3.5 w-3.5" />
        </span>
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F172A]">
            Guided Judge Demo
          </div>
          <div className="text-[11px] text-slate-500">
            Click 1 → 2 → 3 for the full Hyderabad clinical walkthrough
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-start gap-1.5 sm:gap-2 lg:justify-end">
        {STEPS.map((item, idx) => {
          const Icon = item.icon;
          const isActive = activeStep === item.step;
          return (
            <React.Fragment key={item.step}>
              <button
                type="button"
                onClick={() => onSelectStep(item.step)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-left transition ${
                  isActive
                    ? item.activeCls
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
                    isActive ? item.badgeCls : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="leading-tight">
                  <span className="block text-xs font-extrabold">{item.title}</span>
                  <span className="hidden text-[10px] font-medium opacity-80 sm:block">
                    {item.subtitle}
                  </span>
                </span>
              </button>
              {idx < STEPS.length - 1 && (
                <ChevronRight className="hidden h-4 w-4 shrink-0 text-slate-300 sm:block" />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}
