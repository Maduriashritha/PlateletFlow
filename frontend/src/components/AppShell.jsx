import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  BarChart3,
  Bot,
  Building2,
  ClipboardCheck,
  ClipboardList,
  Cpu,
  Database,
  Droplets,
  Edit3,
  FlaskConical,
  LayoutDashboard,
  Map,
  Menu,
  PackageCheck,
  Radar,
  RotateCcw,
  ShieldCheck,
  Siren,
  Sparkles,
  TrendingUp,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { usePlateletFlow } from '../context/PlateletFlowContext';
import DatabaseModal from './DatabaseModal';
import AuditLogDrawer from './AuditLogDrawer';
import AssistantDrawer from './AssistantDrawer';

const PAGE_META = {
  '/': {
    title: 'Command Center',
    subtitle: 'Real-time Hyderabad transfer risk veto, inventory layer & safe reroute engine',
  },
  '/agents': {
    title: 'Agent Control Center',
    subtitle: 'Open Agentic Web (WWAW 0.3) · 5 specialised agents · 11 validated tools · Cross-hospital coordination',
  },
  '/forecast': {
    title: 'Demand & Expiry Intelligence',
    subtitle: '24h / 72h / 7d demand forecasting, model validation & unit-level expiry classification',
  },
  '/transfers': {
    title: 'Cold-Chain & Transfer Lifecycle',
    subtitle: '3-state cold-chain feasibility (20–24°C) & 10-stage atomic inter-hospital transfers',
  },
  '/analytics': {
    title: 'Network Intelligence & Telemetry',
    subtitle: 'Network-wide KPIs, CSV/PDF reports, sensitivity curves & exact Poisson trace',
  },
  '/network': {
    title: 'Network Scanner',
    subtitle: 'All 20 reference Hyderabad blood-center corridors ranked by net stockout risk impact',
  },
  '/dispatch': {
    title: 'Hyderabad Route Map',
    subtitle: 'Interactive OpenStreetMap + OSRM real road distances, driving ETAs & live GPS pin',
  },
  '/scenario-lab': {
    title: 'Isolated Scenario Lab',
    subtitle: 'What-if sandbox with ±σ% uncertainty bands & reproducible replay (zero live impact)',
  },
  '/audit': {
    title: 'Validation & Audit',
    subtitle: '30-day seeded simulation scoreboard, 200-scenario kill-test & human override log',
  },
};

export default function AppShell() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const {
    health,
    apiError,
    evaluation,
    confirmedEmergency,
    networkScan,
    primaryOsrmRoute,
    auditLog,
    clearAuditLog,
    units,
    dataSourceMode,
    setDataSourceMode,
    appMode,
    activePersonaId,
    setActivePersonaId,
    activePersona,
    personas,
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
    handleTestAndSyncSupabase,
    handleUseLocalDb,
    handleResetReseedDb,
  } = usePlateletFlow();

  const isOperational = health?.status === 'ok' && !apiError;
  const hospitalCount = health?.hospitals_loaded ?? 5;
  const mae = health?.model_metrics?.mae;
  const safeTransferCount = networkScan?.summary?.transfer_count;
  const currentMeta = PAGE_META[location.pathname] || PAGE_META['/'];
  const activeVerdict = evaluation?.network_verdict || evaluation?.plateletflow_verdict || null;

  const navItems = [
    {
      to: '/',
      label: 'Command Center',
      icon: LayoutDashboard,
      end: true,
      badge: activeVerdict,
      badgeTone:
        activeVerdict === 'PRIORITIZE'
          ? 'bg-[#C8102E] text-white'
          : activeVerdict === 'REROUTE'
          ? 'bg-[#16A34A] text-white'
          : activeVerdict === 'TRANSFER'
          ? 'bg-[#06B6D4] text-[#0F172A]'
          : 'bg-[#D97706] text-white',
    },
    {
      to: '/agents',
      label: 'Agent Control Center',
      icon: Bot,
      badge: 'OAW 0.3',
      badgeTone: 'bg-cyan-500/25 text-cyan-200',
    },
    {
      to: '/forecast',
      label: 'Forecast & Expiry',
      icon: TrendingUp,
      badge: '7d',
      badgeTone: 'bg-amber-500/20 text-amber-200',
    },
    {
      to: '/transfers',
      label: 'Transfer Lifecycle',
      icon: PackageCheck,
      badge: '10-stage',
      badgeTone: 'bg-cyan-500/20 text-cyan-200',
    },
    {
      to: '/analytics',
      label: 'Network Analytics',
      icon: BarChart3,
      badge: 'PDF/CSV',
      badgeTone: 'bg-slate-700 text-slate-200',
    },
    {
      to: '/network',
      label: 'Network Scanner',
      icon: Radar,
      badge: safeTransferCount != null ? `${safeTransferCount} safe` : '20 pairs',
      badgeTone: 'bg-cyan-500/20 text-cyan-200',
    },
    {
      to: '/dispatch',
      label: 'Hyderabad Route Map',
      icon: Map,
      badge: primaryOsrmRoute ? `${Math.round(primaryOsrmRoute.durationMinutes)}m` : 'OSRM',
      badgeTone: 'bg-emerald-500/20 text-emerald-300',
    },
    {
      to: '/scenario-lab',
      label: 'Scenario Lab',
      icon: FlaskConical,
      badge: 'Sandbox',
      badgeTone: 'bg-indigo-500/25 text-indigo-200',
    },
    {
      to: '/audit',
      label: 'Validation & Audit',
      icon: ClipboardCheck,
      badge: auditLog.length > 0 ? String(auditLog.length) : null,
      badgeTone: 'bg-slate-700 text-slate-200',
    },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#0F172A] text-white">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#C8102E] to-[#991B1B] shadow-lg ring-1 ring-white/15">
            <Droplets className="h-5 w-5 text-white" strokeWidth={2.3} />
            <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#06B6D4] ring-2 ring-[#0F172A]">
              <ShieldCheck className="h-2.5 w-2.5 text-[#0F172A]" strokeWidth={3} />
            </span>
          </div>
          <div>
            <h1 className="text-base font-extrabold tracking-tight text-white">
              PlateletFlow
            </h1>
            <p className="text-[11px] font-medium text-[#06B6D4]">
              Hyderabad Real-Road Veto
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Live Clinical Status Pills */}
      <div className="space-y-2 border-b border-slate-800/80 px-4 py-3.5">
        <div
          className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold tracking-wide ${
            isOperational
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {isOperational ? (
            <>
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#16A34A] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#22C55E]" />
              </span>
              <span>SYSTEM: OPERATIONAL</span>
            </>
          ) : (
            <>
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
              <span>SYSTEM: OFFLINE</span>
            </>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] font-semibold">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-slate-300">
            <Building2 className="h-3 w-3 text-[#06B6D4]" />
            <span>{hospitalCount} CENTERS</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1.5 text-cyan-200">
            <Cpu className="h-3 w-3 text-[#06B6D4]" />
            <span>MAE: {mae != null ? mae.toFixed(2) : '0.78'}</span>
          </div>
        </div>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Primary clinical navigation" className="flex-1 space-y-1 px-3 py-4">
        <div className="mb-2 px-2.5 text-[10px] font-bold uppercase tracking-widest text-slate-500">
          Clinical Workspace
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                `group flex items-center justify-between rounded-xl px-3 py-2.5 text-xs font-bold transition ${
                  isActive
                    ? 'bg-slate-800/95 text-white shadow-sm ring-1 ring-cyan-500/30'
                    : 'text-slate-300 hover:bg-slate-800/50 hover:text-white'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={`h-4 w-4 ${
                        isActive ? 'text-[#06B6D4]' : 'text-slate-400 group-hover:text-slate-200'
                      }`}
                    />
                    <span>{item.label}</span>
                  </span>
                  {item.badge && (
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-extrabold uppercase ${
                        item.badgeTone || 'bg-slate-700 text-slate-200'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Bottom Active Corridor Summary & Reset / Re-seed Test DB */}
      <div className="border-t border-slate-800 p-4">
        {evaluation && (
          <div className="mb-3 rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-[11px]">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <span>Active Corridor</span>
              <span className="font-mono text-[#06B6D4]">{evaluation.selected_unit?.unit_id}</span>
            </div>
            <div className="mt-1 truncate font-bold text-white">
              {evaluation.origin_id} → {evaluation.destination_id}
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums">
              <span>Origin: {evaluation.origin.stockout_risk_after_pct.toFixed(1)}%</span>
              <span>OSRM: {Math.round(evaluation.constraints.transit_minutes)}m</span>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            handleResetReseedDb();
            setMobileNavOpen(false);
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-bold text-slate-200 transition hover:border-[#06B6D4] hover:bg-slate-800 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5 text-[#06B6D4]" />
          Reset / Re-seed Test DB
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Persistent Left Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-slate-800 lg:sticky lg:top-0 lg:block lg:h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[82vw] shadow-2xl">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-md sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#0F172A] hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-extrabold tracking-tight text-[#0F172A] sm:text-lg">
                {currentMeta.title}
              </h2>
              <p className="hidden truncate text-xs text-slate-500 md:block">{currentMeta.subtitle}</p>
            </div>
          </div>

          {/* Right Top Header: Mode Pill + Role Switcher + Data Source + AI Assistant + Audit */}
          <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:gap-2 print:hidden">
            {confirmedEmergency && (
              <span className="pf-emergency-active inline-flex items-center gap-1.5 rounded-full bg-[#C8102E] px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wide text-white shadow-sm">
                <Siren className="h-3.5 w-3.5" />
                Emergency
              </span>
            )}

            {/* Explicit DEMO MODE vs LIVE DATABASE MODE Badge */}
            <button
              type="button"
              onClick={() => setDbModalOpen(true)}
              title="Click to inspect or switch database mode & Supabase Auth"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-extrabold uppercase tracking-wide shadow-xs ${
                appMode === 'LIVE'
                  ? supabaseSession
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-cyan-300 bg-cyan-50 text-cyan-950'
                  : 'border-amber-300 bg-amber-50 text-amber-950'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  appMode === 'LIVE' ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                }`}
              />
              {appMode === 'LIVE'
                ? supabaseSession
                  ? 'LIVE DB (AUTH)'
                  : 'LIVE DB (READ-ONLY)'
                : 'DEMO MODE'}
            </button>

            {/* Module 6: Role-Based Hospital Workspace Switcher */}
            <div className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px]">
              <UserCheck className="h-3.5 w-3.5 text-[#06B6D4]" />
              <select
                value={activePersonaId}
                onChange={(e) => setActivePersonaId(e.target.value)}
                aria-label="Active hospital workspace role"
                className="bg-transparent font-bold text-[#0F172A] focus:outline-none"
              >
                {(personas || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortLabel}
                  </option>
                ))}
              </select>
            </div>

            {/* Data Source Switcher Pill (Live Database | Manual Entry) */}
            <div
              className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-0.5 text-xs shadow-xs"
              role="group"
              aria-label="Data Source Switcher"
            >
              <button
                type="button"
                onClick={() => {
                  setDataSourceMode('database');
                  setDbModalOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold transition ${
                  dataSourceMode === 'database'
                    ? 'bg-[#0F172A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <Database className="h-3.5 w-3.5 text-[#06B6D4]" />
                <span>Live DB</span>
              </button>

              <button
                type="button"
                onClick={() => setDataSourceMode('manual')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold transition ${
                  dataSourceMode === 'manual'
                    ? 'bg-[#0F172A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                <Edit3 className="h-3.5 w-3.5 text-[#D97706]" />
                <span>Manual</span>
              </button>
            </div>

            {/* Part 5: Open Agentic Web / Clinical Assistant Trigger */}
            <button
              type="button"
              onClick={() => {
                if (location.pathname === '/') {
                  const el = document.getElementById('oaw-assistant-section');
                  if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    return;
                  }
                }
                setAssistantOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0F172A] px-3 py-1.5 text-[11px] font-extrabold text-white shadow-xs transition hover:bg-slate-800"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#06B6D4]" />
              <span>AI Assistant</span>
            </button>

            {/* Searchable Audit Log Drawer Trigger */}
            <button
              type="button"
              onClick={() => setAuditDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-extrabold text-[#0F172A] shadow-xs transition hover:border-[#06B6D4] hover:bg-cyan-50/60"
            >
              <ClipboardList className="h-3.5 w-3.5 text-[#06B6D4]" />
              <span>Audit</span>
              <span className="rounded-full bg-[#0F172A] px-1.5 py-0.5 font-mono text-[9px] text-white">
                {auditLog.length}
              </span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 space-y-4 px-4 py-4 sm:px-6 lg:px-8">
          {apiError && (
            <div className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-[#C8102E] shadow-sm">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{apiError}</span>
            </div>
          )}
          <Outlet />
        </main>
      </div>

      {/* Live Supabase / Local IndexedDB Connection Modal */}
      <DatabaseModal
        open={dbModalOpen}
        onClose={() => setDbModalOpen(false)}
        dbStatus={dbStatus}
        appMode={appMode}
        supabaseConfig={supabaseConfig}
        supabaseSession={supabaseSession}
        unitCount={units.length}
        logCount={auditLog.length}
        onTestAndSyncSupabase={handleTestAndSyncSupabase}
        onUseLocalDb={handleUseLocalDb}
        onResetReseedDb={handleResetReseedDb}
        onSignInSupabase={handleSupabaseSignIn}
        onSignOutSupabase={handleSupabaseSignOut}
      />

      {/* Searchable Decision Logs Audit Drawer */}
      <AuditLogDrawer
        open={auditDrawerOpen}
        onClose={() => setAuditDrawerOpen(false)}
        logs={auditLog}
        onClearLogs={clearAuditLog}
        onResetReseedDb={handleResetReseedDb}
      />

      {/* Part 5: Grounded Read-Only Gemini AI & OAW Drawer (mounted on non-home routes so #agent-app is never duplicated) */}
      {location.pathname !== '/' && (
        <AssistantDrawer
          open={assistantOpen}
          onClose={() => setAssistantOpen(false)}
        />
      )}
    </div>
  );
}
