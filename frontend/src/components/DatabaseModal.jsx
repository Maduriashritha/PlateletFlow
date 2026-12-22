import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Copy,
  Database,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { SUPABASE_SCHEMA_SQL } from '../db/dataStore';

export default function DatabaseModal({
  open,
  onClose,
  dbStatus,
  appMode,
  supabaseConfig,
  supabaseSession,
  unitCount,
  logCount,
  onTestAndSyncSupabase,
  onUseLocalDb,
  onResetReseedDb,
  onSignInSupabase,
  onSignOutSupabase,
}) {
  const [url, setUrl] = useState(supabaseConfig?.url || '');
  const [anonKey, setAnonKey] = useState(supabaseConfig?.anonKey || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [showSchema, setShowSchema] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setUrl(supabaseConfig?.url || '');
      setAnonKey(supabaseConfig?.anonKey || '');
    }
  }, [open, supabaseConfig?.url, supabaseConfig?.anonKey]);

  if (!open) return null;

  const isSupabaseLive = dbStatus?.mode === 'supabase';

  const handleTestSync = async (e) => {
    e.preventDefault();
    setTesting(true);
    setFeedback(null);
    try {
      const msg = await onTestAndSyncSupabase({ url, anonKey });
      setFeedback({ ok: true, message: msg });
    } catch (err) {
      setFeedback({ ok: false, message: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleCopySql = () => {
    navigator.clipboard?.writeText(SUPABASE_SCHEMA_SQL);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Live Database Connection Settings"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/20 text-[#06B6D4] ring-1 ring-cyan-400/30">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold tracking-tight">
                Live Database Connection (Supabase / Postgres)
              </h2>
              <p className="text-xs text-slate-300">
                Syncs <code className="text-cyan-300">hospitals</code>,{' '}
                <code className="text-cyan-300">platelet_units</code> &amp;{' '}
                <code className="text-cyan-300">decision_logs</code> in real time
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close database modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[80vh] space-y-4 overflow-y-auto p-5">
          {/* Active Connection Status Card */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
              isSupabaseLive
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-cyan-200 bg-cyan-50/70 text-cyan-950'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {isSupabaseLive ? (
                <ShieldCheck className="h-5 w-5 text-[#16A34A]" />
              ) : (
                <HardDrive className="h-5 w-5 text-[#06B6D4]" />
              )}
              <div>
                <div className="font-extrabold">
                  {isSupabaseLive
                    ? supabaseSession
                      ? `LIVE DATABASE MODE — Authenticated (${supabaseSession.user?.email})`
                      : 'LIVE DATABASE MODE — Read-Only (RLS Active, Sign In for Writes)'
                    : 'DEMO MODE — Pre-Seeded Local IndexedDB (Isolated from Live DB)'}
                </div>
                <div className="text-[11px] opacity-80">
                  {unitCount} platelet units · {logCount} decision logs · Mode:{' '}
                  <strong>{appMode || (isSupabaseLive ? 'LIVE' : 'DEMO')}</strong>
                </div>
              </div>
            </div>

            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-extrabold uppercase ${
                isSupabaseLive ? 'bg-[#16A34A] text-white' : 'bg-[#0F172A] text-[#06B6D4]'
              }`}
            >
              {isSupabaseLive ? 'LIVE SYNC' : 'INDEXEDDB'}
            </span>
          </div>

          {/* Supabase Credentials Form */}
          <form onSubmit={handleTestSync} className="space-y-3">
            <div>
              <label
                htmlFor="supabase-url"
                className="mb-1 block text-xs font-bold text-[#0F172A]"
              >
                Supabase Project URL
              </label>
              <input
                id="supabase-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://your-project-ref.supabase.co"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
              />
            </div>

            <div>
              <label
                htmlFor="supabase-anon-key"
                className="mb-1 block text-xs font-bold text-[#0F172A]"
              >
                Supabase Anon / Public Key
              </label>
              <input
                id="supabase-anon-key"
                type="password"
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#06B6D4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#06B6D4]/25"
              />
            </div>

            {feedback && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                  feedback.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-rose-200 bg-rose-50 text-[#C8102E]'
                }`}
              >
                {feedback.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#C8102E]" />
                )}
                <span>{feedback.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={testing}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-[#06B6D4] ${testing ? 'animate-spin' : ''}`} />
                {testing ? 'Testing & Syncing…' : 'Test & Sync'}
              </button>

              {isSupabaseLive && (
                <button
                  type="button"
                  onClick={() => {
                    onUseLocalDb();
                    setFeedback({ ok: true, message: 'Switched back to Pre-Seeded Local IndexedDB Demo DB.' });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  Use Local Demo DB
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await onResetReseedDb();
                  setFeedback({
                    ok: true,
                    message: 'Re-seeded Local Test DB with default 5-center Hyderabad platelet snapshot.',
                  });
                }}
                className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-[#B45309] hover:bg-amber-100"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset / Re-seed Test DB
              </button>
            </div>
          </form>

          {/* Supabase Auth Sign-In for Production RLS Writes */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-extrabold text-[#0F172A]">
                Supabase Auth (Required for LIVE Mode Writes under RLS)
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-extrabold uppercase ${
                  supabaseSession
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {supabaseSession ? 'SIGNED IN' : 'ANON READ-ONLY'}
              </span>
            </div>
            {supabaseSession ? (
              <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
                <span>
                  Authenticated as <strong className="font-mono">{supabaseSession.user?.email}</strong>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await onSignOutSupabase?.();
                    setFeedback({ ok: true, message: 'Signed out of Supabase Auth session.' });
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="clinician@hospital.org"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                />
                <button
                  type="button"
                  disabled={authBusy || !email || !password}
                  onClick={async () => {
                    setAuthBusy(true);
                    setFeedback(null);
                    try {
                      await onSignInSupabase?.({ email, password });
                      setPassword('');
                      setFeedback({ ok: true, message: `Signed in as ${email}. Live RLS writes enabled.` });
                    } catch (err) {
                      setFeedback({ ok: false, message: `Auth error: ${err.message}` });
                    } finally {
                      setAuthBusy(false);
                    }
                  }}
                  className="rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {authBusy ? 'Signing In…' : 'Sign In (LIVE)'}
                </button>
              </div>
            )}
          </div>

          {/* Collapsible Postgres Schema Reference */}
          <div className="rounded-xl border border-slate-200 bg-slate-50">
            <button
              type="button"
              onClick={() => setShowSchema((s) => !s)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-bold text-[#0F172A]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Code2 className="h-4 w-4 text-[#06B6D4]" />
                View Supabase SQL Schema (hospitals, platelet_units, decision_logs)
              </span>
              <span className="text-[11px] text-slate-500">{showSchema ? 'Hide' : 'Show'}</span>
            </button>
            {showSchema && (
              <div className="border-t border-slate-200 p-3">
                <div className="mb-2 flex justify-end">
                  <button
                    type="button"
                    onClick={handleCopySql}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    <Copy className="h-3 w-3" />
                    {copied ? 'Copied!' : 'Copy SQL'}
                  </button>
                </div>
                <pre className="max-h-48 overflow-auto rounded-lg bg-[#0F172A] p-3 font-mono text-[10px] leading-relaxed text-cyan-200">
                  {SUPABASE_SCHEMA_SQL}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
